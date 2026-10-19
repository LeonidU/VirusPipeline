# backend/app/api/v1/endpoints/auth.py
"""
Public auth endpoints: register (creates a pending account), login, me,
and self-service password reset (request / verify / confirm).
"""
import logging

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.user import User
from app.schemas.user import UserCreate, UserOut, LoginRequest, Token
from app.schemas.password_reset import (
    PasswordResetConfirm,
    PasswordResetRequest,
    PasswordResetVerify,
)
from app.core.auth import (
    hash_password,
    verify_password,
    create_access_token,
    get_current_user,
)
from app.core.notifications import admin_recipients, notify_admins_new_registration
from app.core.password_reset import (
    check_token,
    consume_token,
    request_reset,
    send_password_changed_email,
    send_reset_email,
)

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

_RESET_INVALID = "Reset link is invalid or has expired"


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register(
    payload: UserCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Register a new user. The account is created inactive and must be approved
    by an administrator before the user can log in. Admins are notified by
    e-mail (after the response is sent, so SMTP latency never blocks the UI).
    """
    if db.query(User).filter(User.username == payload.username).first():
        raise HTTPException(status_code=409, detail="Username is already taken")
    if db.query(User).filter(User.email == payload.email).first():
        raise HTTPException(status_code=409, detail="Email is already registered")

    user = User(
        username=payload.username,
        email=payload.email,
        first_name=payload.first_name,
        last_name=payload.last_name,
        affiliation=payload.affiliation,
        hashed_password=hash_password(payload.password),
        is_active=False,
        is_admin=False,
    )
    db.add(user)
    db.commit()
    logger.info("New registration pending approval: %s", payload.username)

    background_tasks.add_task(
        notify_admins_new_registration,
        {
            "username": payload.username,
            "email": payload.email,
            "first_name": payload.first_name,
            "last_name": payload.last_name,
            "affiliation": payload.affiliation,
        },
        admin_recipients(db),
    )

    return {
        "message": (
            "Registration submitted. An administrator must approve your "
            "account before you can log in."
        )
    }


@router.post("/login", response_model=Token)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.query(User).filter(User.username == payload.username).first()
    if not user or not verify_password(payload.password, user.hashed_password):
        raise HTTPException(status_code=401, detail="Invalid username or password")
    if not user.is_active:
        raise HTTPException(
            status_code=403,
            detail="Your account is pending administrator approval",
        )

    token = create_access_token(user.username, extra={"admin": user.is_admin})
    return Token(access_token=token, user=user)


@router.get("/me", response_model=UserOut)
def me(current_user: User = Depends(get_current_user)):
    return current_user


# ── Password reset ──────────────────────────────────────────────────────────
@router.post("/password-reset/request")
def password_reset_request(
    payload: PasswordResetRequest,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    """
    Always returns the same response. A mail is sent only if the e-mail
    belongs to an existing, non-protected (non-admin) account.
    """
    mail = request_reset(db, payload.email)
    if mail is not None:
        background_tasks.add_task(send_reset_email, mail)
    return {
        "message": (
            "If an account with this e-mail exists, a password reset link "
            "has been sent to it."
        )
    }


@router.post("/password-reset/verify")
def password_reset_verify(payload: PasswordResetVerify, db: Session = Depends(get_db)):
    """Lets the form tell the user the link is dead before they type a password."""
    if not check_token(db, payload.token):
        raise HTTPException(status_code=400, detail=_RESET_INVALID)
    return {"valid": True}


@router.post("/password-reset/confirm")
def password_reset_confirm(
    payload: PasswordResetConfirm,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
):
    user = consume_token(db, payload.token, payload.new_password)
    if user is None:
        raise HTTPException(status_code=400, detail=_RESET_INVALID)
    background_tasks.add_task(
        send_password_changed_email, user.email, user.first_name, user.username
    )
    return {"message": "Password has been changed. You can now sign in."}
