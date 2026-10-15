# mailer.py
# ──────────────────────────────────────────────────────────────────────────────
# Minimal SMTP transport shared by backend and workers (stdlib only).
#
# Copy this file verbatim to BOTH:
#   backend/app/core/mailer.py
#   workers/app/utils/mailer.py
#
# Configuration (env):
#   MAIL_ENABLED     true|false            (default: true)
#   SMTP_HOST        e.g. host.docker.internal
#   SMTP_PORT        25 / 587 / 465         (default: 25)
#   SMTP_SECURITY    none | starttls | ssl  (default: none)
#   SMTP_USER        optional (SASL auth)
#   SMTP_PASSWORD    optional
#   SMTP_TIMEOUT     seconds                (default: 15)
#   MAIL_FROM        admin@pandoradb.org
#   MAIL_FROM_NAME   Pandora
#   PUBLIC_BASE_URL  https://pandoradb.org
#
# send_email() never raises: mail is best-effort and must not break
# registration, approval or a pipeline run. It returns True/False.
# ──────────────────────────────────────────────────────────────────────────────
import logging
import os
import smtplib
import ssl
from dataclasses import dataclass
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid
from html import escape
from typing import Iterable, List, Optional, Sequence, Tuple, Union

logger = logging.getLogger(__name__)


def _env_bool(name: str, default: bool) -> bool:
    v = os.getenv(name)
    if v is None or v == "":
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class SMTPConfig:
    enabled: bool
    host: str
    port: int
    security: str
    user: Optional[str]
    password: Optional[str]
    timeout: int
    from_addr: str
    from_name: str

    @classmethod
    def from_env(cls) -> "SMTPConfig":
        return cls(
            enabled=_env_bool("MAIL_ENABLED", True),
            host=os.getenv("SMTP_HOST", "localhost"),
            port=int(os.getenv("SMTP_PORT", "25")),
            security=os.getenv("SMTP_SECURITY", "none").strip().lower(),
            user=os.getenv("SMTP_USER") or None,
            password=os.getenv("SMTP_PASSWORD") or None,
            timeout=int(os.getenv("SMTP_TIMEOUT", "15")),
            from_addr=os.getenv("MAIL_FROM", "admin@pandoradb.org"),
            from_name=os.getenv("MAIL_FROM_NAME", "Pandora"),
        )


def public_url() -> str:
    return os.getenv("PUBLIC_BASE_URL", "https://pandoradb.org").rstrip("/")


def _connect(cfg: SMTPConfig) -> smtplib.SMTP:
    if cfg.security == "ssl":
        return smtplib.SMTP_SSL(
            cfg.host, cfg.port, timeout=cfg.timeout,
            context=ssl.create_default_context(),
        )
    smtp = smtplib.SMTP(cfg.host, cfg.port, timeout=cfg.timeout)
    smtp.ehlo()
    if cfg.security == "starttls":
        smtp.starttls(context=ssl.create_default_context())
        smtp.ehlo()
    return smtp


def send_email(
    to: Union[str, Sequence[str]],
    subject: str,
    text: str,
    html: Optional[str] = None,
    reply_to: Optional[str] = None,
) -> bool:
    cfg = SMTPConfig.from_env()
    recipients: List[str] = [to] if isinstance(to, str) else [r for r in to if r]
    if not recipients:
        logger.warning("send_email: no recipients for %r", subject)
        return False
    if not cfg.enabled:
        logger.info("MAIL_ENABLED=false — skipping %r to %s", subject, recipients)
        return False

    msg = EmailMessage()
    msg["From"] = formataddr((cfg.from_name, cfg.from_addr))
    msg["To"] = ", ".join(recipients)
    msg["Subject"] = subject
    msg["Date"] = formatdate(localtime=False)
    # Message-ID on the sender's own domain helps deliverability (SPF/DKIM align)
    msg["Message-ID"] = make_msgid(domain=cfg.from_addr.split("@")[-1])
    msg["Auto-Submitted"] = "auto-generated"
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(text)
    if html:
        msg.add_alternative(html, subtype="html")

    try:
        with _connect(cfg) as smtp:
            if cfg.user and cfg.password:
                smtp.login(cfg.user, cfg.password)
            smtp.send_message(msg)
        logger.info("Mail sent: %r -> %s", subject, recipients)
        return True
    except Exception as e:  # noqa: BLE001 — mail must never break the caller
        logger.error("Mail FAILED: %r -> %s: %s", subject, recipients, e)
        return False


# ── Rendering ────────────────────────────────────────────────────────────────
# Users' UI language lives only in the browser (localStorage), so messages
# are bilingual: Russian block first, then English.

def _html_paragraph(p: str) -> str:
    s = p.strip()
    if s.startswith(("http://", "https://")):
        e = escape(s)
        return f'<p><a href="{e}">{e}</a></p>'
    return "<p>" + escape(s).replace("\n", "<br>") + "</p>"


def render_bilingual(ru: Iterable[str], en: Iterable[str]) -> Tuple[str, str]:
    ru, en = list(ru), list(en)
    footer_ru = "Это автоматическое сообщение платформы Pandora."
    footer_en = "This is an automated message from the Pandora platform."

    text = (
        "\n\n".join(ru + [footer_ru])
        + "\n\n" + "─" * 40 + "\n\n"
        + "\n\n".join(en + [footer_en])
        + "\n"
    )

    style = "font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#1f2937;"
    muted = "color:#6b7280;font-size:12px;"
    html = (
        f'<div style="{style}max-width:600px">'
        + "".join(_html_paragraph(p) for p in ru)
        + f'<p style="{muted}">{escape(footer_ru)}</p>'
        + '<hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0">'
        + "".join(_html_paragraph(p) for p in en)
        + f'<p style="{muted}">{escape(footer_en)}</p>'
        + "</div>"
    )
    return text, html
