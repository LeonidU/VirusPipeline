# backend/app/core/notifications.py
"""
Account-related e-mails sent by the API:

  * notify_admins_new_registration — to admins when someone registers
  * notify_user_approved           — to the user when an admin approves them

Both take plain dicts/strings (not ORM objects) because they run in
FastAPI BackgroundTasks after the request's DB session is closed.
"""
import logging
import os
from typing import Dict, List

from sqlalchemy.orm import Session

from app.core.mailer import public_url, render_bilingual, send_email
from app.models.user import User

logger = logging.getLogger(__name__)

# Placeholder addresses that must never receive mail (e.g. the bootstrap
# admin created with ADMIN_EMAIL=you@example.org / admin@localhost).
_BOGUS_SUFFIXES = ("@localhost", "@example.org", "@example.com")


def _usable(addr: str) -> bool:
    a = (addr or "").strip().lower()
    return "@" in a and not a.endswith(_BOGUS_SUFFIXES)


def admin_recipients(db: Session) -> List[str]:
    """
    Active admins' e-mails from the DB, plus ADMIN_NOTIFY_EMAILS
    (comma-separated) from the environment. De-duplicated, order kept.
    """
    emails: List[str] = []
    rows = (
        db.query(User.email)
        .filter(User.is_admin == True, User.is_active == True)  # noqa: E712
        .all()
    )
    emails += [r[0] for r in rows]
    emails += [e.strip() for e in os.getenv("ADMIN_NOTIFY_EMAILS", "").split(",")]

    seen, out = set(), []
    for e in emails:
        k = (e or "").strip().lower()
        if _usable(k) and k not in seen:
            seen.add(k)
            out.append(e.strip())
    return out


def notify_admins_new_registration(user: Dict[str, str], recipients: List[str]) -> None:
    if not recipients:
        logger.warning(
            "New registration %s: no admin e-mail to notify "
            "(set a real admin e-mail or ADMIN_NOTIFY_EMAILS)",
            user.get("username"),
        )
        return

    admin_link = f"{public_url()}/"
    who = (
        f"{user['first_name']} {user['last_name']} ({user['username']})\n"
        f"E-mail: {user['email']}\n"
        f"Affiliation: {user['affiliation']}"
    )
    text, html = render_bilingual(
        ru=[
            "Новый пользователь ожидает подтверждения регистрации:",
            who,
            "Подтвердить или отклонить заявку можно в разделе администрирования:",
            admin_link,
        ],
        en=[
            "A new user is waiting for registration approval:",
            who,
            "Approve or reject the request in the Admin section:",
            admin_link,
        ],
    )
    send_email(
        recipients,
        f"[Pandora] Новая регистрация / New registration: {user['username']}",
        text,
        html,
        reply_to=user["email"],
    )


def notify_user_approved(email: str, first_name: str, username: str) -> None:
    if not _usable(email):
        return
    login_link = f"{public_url()}/"
    text, html = render_bilingual(
        ru=[
            f"Здравствуйте, {first_name}!",
            f"Администратор подтвердил вашу регистрацию на платформе Pandora. "
            f"Теперь вы можете войти под логином «{username}»:",
            login_link,
        ],
        en=[
            f"Hello {first_name},",
            f"An administrator has approved your Pandora account. "
            f"You can now sign in as \"{username}\":",
            login_link,
        ],
    )
    send_email(
        email,
        "[Pandora] Регистрация подтверждена / Account approved",
        text,
        html,
    )
