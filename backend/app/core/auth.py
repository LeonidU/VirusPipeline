# backend/app/core/auth.py
"""
Authentication core: password hashing, JWT issue/verify, and the
get_current_user / require_admin dependencies used to protect routes.

Self-contained on purpose — it does not touch the existing core/security.py,
so nothing that already imports from there is affected.

Hashing uses the `bcrypt` package directly. We deliberately avoid passlib's
CryptContext: passlib 1.7.4 is incompatible with bcrypt >= 4.1 (it probes the
removed bcrypt.__about__ attribute and its self-test passes a >72-byte secret,
which newer bcrypt rejects with a hard ValueError). Calling bcrypt directly
sidesteps both and works regardless of the installed bcrypt version.

Config via env (with safe-ish defaults for dev):
  JWT_SECRET_KEY      - signing secret (CHANGE IN PRODUCTION)
  JWT_EXPIRE_MINUTES  - access token lifetime (default 720 = 12h)
  ADMIN_USERNAME / ADMIN_PASSWORD / ADMIN_EMAIL - bootstrap the first admin
"""
import os
import logging
from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt
from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jose import jwt, JWTError
from sqlalchemy.orm import Session

from app.db.session import get_db
from app.models.user import User

logger = logging.getLogger(__name__)

SECRET_KEY = os.getenv("JWT_SECRET_KEY", "dev-insecure-change-me-please")
ALGORITHM = "HS256"
ACCESS_TOKEN_EXPIRE_MINUTES = int(os.getenv("JWT_EXPIRE_MINUTES", "720"))

# tokenUrl is only used for the OpenAPI "Authorize" button; the real path is
# /api/v1/auth/login.
oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/v1/auth/login")


# ── Password helpers ────────────────────────────────────────────────────────
# bcrypt operates on raw bytes and only considers the first 72 bytes, so we
# truncate explicitly (slicing bytes is safe even mid-multibyte-char, since
# bcrypt never decodes them back to text).
def _pw_bytes(password: str) -> bytes:
    return password.encode("utf-8")[:72]


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(_pw_bytes(plain), bcrypt.gensalt()).decode("utf-8")


def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(_pw_bytes(plain), hashed.encode("utf-8"))
    except Exception:
        return False


# ── Token helpers ───────────────────────────────────────────────────────────
def create_access_token(subject: str, extra: Optional[dict] = None,
                        expires_minutes: Optional[int] = None) -> str:
    expire = datetime.now(timezone.utc) + timedelta(
        minutes=expires_minutes or ACCESS_TOKEN_EXPIRE_MINUTES
    )
    payload = {"sub": str(subject), "exp": expire}
    if extra:
        payload.update(extra)
    return jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)


# ── Dependencies ────────────────────────────────────────────────────────────
def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
        username: Optional[str] = payload.get("sub")
        if not username:
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    user = db.query(User).filter(User.username == username).first()
    if user is None:
        raise credentials_exception
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account is pending administrator approval",
        )
    return user


def require_admin(current_user: User = Depends(get_current_user)) -> User:
    if not current_user.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator privileges required",
        )
    return current_user


# ── First-admin bootstrap ───────────────────────────────────────────────────
def ensure_default_admin(db: Session) -> None:
    """
    Solve the chicken-and-egg problem: registration requires admin approval,
    but there is no admin yet. On startup, if there are zero users and
    ADMIN_USERNAME/ADMIN_PASSWORD are set, create an approved admin.
    """
    if db.query(User).count() > 0:
        return

    username = os.getenv("ADMIN_USERNAME")
    password = os.getenv("ADMIN_PASSWORD")
    email = os.getenv("ADMIN_EMAIL", "admin@localhost")
    if not username or not password:
        logger.warning(
            "No users exist and ADMIN_USERNAME/ADMIN_PASSWORD are unset; "
            "skipping admin bootstrap. Set them to create the first admin."
        )
        return

    admin = User(
        username=username,
        email=email,
        first_name="Site",
        last_name="Administrator",
        affiliation="System",
        hashed_password=hash_password(password),
        is_active=True,
        is_admin=True,
    )
    db.add(admin)
    db.commit()
    logger.info("Bootstrapped default admin user '%s'", username)