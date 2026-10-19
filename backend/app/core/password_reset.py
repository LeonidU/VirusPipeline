# backend/app/core/password_reset.py
"""
Self-service password reset.

Flow
  1. request_reset(db, email)
       If a NON-protected user with this e-mail exists -> create a single-use
       token and return a ResetMail to be sent; otherwise return None.
       The API answers identically in both cases (no account enumeration).
  2. check_token(db, raw_token)  -> True if the link is still usable.
  3. consume_token(db, raw_token, new_password) -> User | None

PROTECTED ACCOUNTS — can NEVER be reset through this flow:
  * any user with is_admin=True
  * username "admin" (case-insensitive), whatever ADMIN_USERNAME is set to,
    and any name listed in PASSWORD_RESET_PROTECTED_USERS (comma-separated)
The check runs when a token is issued AND again when it is consumed, so even
a token that somehow exists for such an account is useless.

Env:
  PASSWORD_RESET_TTL_MINUTES        link lifetime            (default 60)
  PASSWORD_RESET_COOLDOWN_SECONDS   min gap between e-mails  (default 60)
  PASSWORD_RESET_PROTECTED_USERS    extra protected usernames
"""
import hashlib
import logging
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Optional, Set, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.core.auth import hash_password
from app.core.mailer import public_url, render_bilingual, send_email
from app.models.password_reset import PasswordResetToken
from app.models.user import User

logger = logging.getLogger(__name__)

TTL_MINUTES = int(os.getenv("PASSWORD_RESET_TTL_MINUTES", "60"))
COOLDOWN_SECONDS = int(os.getenv("PASSWORD_RESET_COOLDOWN_SECONDS", "60"))
_PURGE_AFTER = timedelta(days=7)
_MAX_TOKEN_LEN = 256


# ── helpers ─────────────────────────────────────────────────────────────────
def _now() -> datetime:
    return datetime.now(timezone.utc)


def _aware(dt: datetime) -> datetime:
    # Postgres returns tz-aware values for DateTime(timezone=True); SQLite
    # (tests) returns naive ones. Normalise so comparisons never blow up.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _protected_usernames() -> Set[str]:
    names = {"admin", os.getenv("ADMIN_USERNAME", "")}
    names |= set(os.getenv("PASSWORD_RESET_PROTECTED_USERS", "").split(","))
    return {n.strip().lower() for n in names if n and n.strip()}


def is_reset_protected(user: User) -> bool:
    """True if this account must never be reset via e-mail."""
    if user.is_admin:
        return True
    return (user.username or "").strip().lower() in _protected_usernames()


def _invalidate_open_tokens(db: Session, user_id: int, now: datetime) -> None:
    db.query(PasswordResetToken).filter(
        PasswordResetToken.user_id == user_id,
        PasswordResetToken.used_at.is_(None),
    ).update({PasswordResetToken.used_at: now}, synchronize_session=False)


# ── step 1: request ─────────────────────────────────────────────────────────
@dataclass(frozen=True)
class ResetMail:
    email: str
    first_name: str
    username: str
    link: str


def request_reset(db: Session, email: str) -> Optional[ResetMail]:
    addr = (email or "").strip().lower()
    if not addr:
        return None

    user = db.query(User).filter(func.lower(User.email) == addr).first()
    if user is None:
        logger.info("Password reset requested for an unknown e-mail")
        return None
    if is_reset_protected(user):
        logger.warning(
            "Password reset requested for PROTECTED account %r — refused, no e-mail sent",
            user.username,
        )
        return None

    now = _now()

    # Throttle: don't let anyone flood a mailbox.
    last = (
        db.query(func.max(PasswordResetToken.created_at))
        .filter(PasswordResetToken.user_id == user.id)
        .scalar()
    )
    if last is not None and now - _aware(last) < timedelta(seconds=COOLDOWN_SECONDS):
        logger.info("Password reset for %r throttled (cooldown)", user.username)
        return None

    # Housekeeping: drop stale rows (the table stays tiny).
    db.query(PasswordResetToken).filter(
        PasswordResetToken.created_at < now - _PURGE_AFTER
    ).delete(synchronize_session=False)

    # Only the newest link is valid.
    _invalidate_open_tokens(db, user.id, now)

    raw = secrets.token_urlsafe(32)
    db.add(
        PasswordResetToken(
            user_id=user.id,
            token_hash=_hash(raw),
            created_at=now,
            expires_at=now + timedelta(minutes=TTL_MINUTES),
        )
    )
    db.commit()
    logger.info("Password reset link issued for %r", user.username)

    return ResetMail(
        email=user.email,
        first_name=user.first_name,
        username=user.username,
        link=f"{public_url()}/reset-password?token={raw}",
    )


# ── step 2/3: verify & consume ──────────────────────────────────────────────
def _lookup(db: Session, raw: str) -> Optional[Tuple[PasswordResetToken, User]]:
    if not raw or len(raw) > _MAX_TOKEN_LEN:
        return None
    row = (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.token_hash == _hash(raw))
        .first()
    )
    if row is None or row.used_at is not None or _aware(row.expires_at) <= _now():
        return None
    user = db.query(User).filter(User.id == row.user_id).first()
    if user is None:
        return None
    if is_reset_protected(user):
        logger.warning("Reset token presented for PROTECTED account %r — rejected", user.username)
        return None
    return row, user


def check_token(db: Session, raw: str) -> bool:
    return _lookup(db, raw) is not None


def consume_token(db: Session, raw: str, new_password: str) -> Optional[User]:
    found = _lookup(db, raw)
    if found is None:
        return None
    row, user = found
    now = _now()

    # Atomic claim: of two concurrent requests with the same token only one
    # gets rowcount == 1.
    claimed = (
        db.query(PasswordResetToken)
        .filter(PasswordResetToken.id == row.id, PasswordResetToken.used_at.is_(None))
        .update({PasswordResetToken.used_at: now}, synchronize_session=False)
    )
    if claimed != 1:
        db.rollback()
        return None

    # Belt and braces — re-check right before writing the hash.
    if is_reset_protected(user):
        db.rollback()
        return None

    user.hashed_password = hash_password(new_password)
    _invalidate_open_tokens(db, user.id, now)
    db.commit()
    logger.info("Password reset completed for %r", user.username)
    return user


# ── e-mails (run in BackgroundTasks, take plain data only) ──────────────────
def send_reset_email(mail: ResetMail) -> None:
    text, html = render_bilingual(
        ru=[
            f"Здравствуйте, {mail.first_name}!",
            f"Мы получили запрос на сброс пароля для аккаунта «{mail.username}» "
            f"на платформе Pandora. Чтобы задать новый пароль, перейдите по ссылке:",
            mail.link,
            f"Ссылка одноразовая и действует {TTL_MINUTES} мин. "
            f"Если вы не запрашивали сброс пароля, просто проигнорируйте это письмо — "
            f"ваш текущий пароль останется прежним.",
        ],
        en=[
            f"Hello {mail.first_name},",
            f"We received a request to reset the password for the Pandora account "
            f"\"{mail.username}\". To set a new password, open this link:",
            mail.link,
            f"The link can be used once and expires in {TTL_MINUTES} minutes. "
            f"If you did not request a reset, just ignore this e-mail — "
            f"your current password stays unchanged.",
        ],
    )
    send_email(mail.email, "[Pandora] Сброс пароля / Password reset", text, html)


def send_password_changed_email(email: str, first_name: str, username: str) -> None:
    text, html = render_bilingual(
        ru=[
            f"Здравствуйте, {first_name}!",
            f"Пароль для аккаунта «{username}» на платформе Pandora был изменён.",
            "Если это были не вы, срочно ответьте на это письмо.",
            f"{public_url()}/",
        ],
        en=[
            f"Hello {first_name},",
            f"The password for the Pandora account \"{username}\" has been changed.",
            "If this wasn't you, reply to this e-mail immediately.",
            f"{public_url()}/",
        ],
    )
    send_email(
        email,
        "[Pandora] Пароль изменён / Password changed",
        text,
        html,
        reply_to=os.getenv("MAIL_REPLY_TO") or None,
    )
