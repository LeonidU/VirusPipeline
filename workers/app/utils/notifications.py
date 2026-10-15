# workers/app/utils/notifications.py
"""
Job lifecycle e-mails sent by the Celery worker:

    notify_job(job_id, "started")
    notify_job(job_id, "completed")
    notify_job(job_id, "failed", error="...")

Owner lookup: jobs.submitted_by == users.username (no FK, see backend
models/user.py), so we join on that with a raw query — the worker has no
User ORM model.

Idempotency: execute_pipeline can be redelivered (visibility_timeout,
retries), so each (job, event) is sent at most once, guarded by a Redis
SET NX key. If Redis is unreachable we still send (duplicate > silence).
"""
import os
from datetime import datetime
from typing import Any, Dict, Optional

from sqlalchemy import text

from app.utils.db_client import get_db
from app.utils.logger import get_logger
from app.utils.mailer import public_url, render_bilingual, send_email

logger = get_logger(__name__)

# Keep dedupe keys a bit longer than the 14-day run retention.
_DEDUPE_TTL_S = 15 * 24 * 3600
_EVENTS = ("started", "completed", "failed")

_redis = None


def _get_redis():
    global _redis
    if _redis is None:
        import redis  # lazy: never touch the network at import time

        url = os.getenv("REDIS_URL") or os.getenv(
            "CELERY_BROKER_URL", "redis://redis:6379/0"
        )
        _redis = redis.Redis.from_url(url, socket_timeout=5)
    return _redis


def _claim(job_id: str, event: str) -> bool:
    """True if this process should send the mail (first claim wins)."""
    try:
        return bool(
            _get_redis().set(f"mail:{job_id}:{event}", "1", nx=True, ex=_DEDUPE_TTL_S)
        )
    except Exception as e:  # noqa: BLE001
        logger.warning(f"Mail dedupe unavailable ({e}); sending anyway")
        return True


def _job_owner(job_id: str) -> Optional[Dict[str, Any]]:
    q = text(
        """
        SELECT u.email, u.first_name, u.username,
               j.pipeline_name, j.pipeline_type, j.input_data,
               j.created_at, j.started_at, j.completed_at
        FROM jobs j
        JOIN users u ON u.username = j.submitted_by
        WHERE j.job_id = :job_id
        """
    )
    with get_db() as db:
        row = db.execute(q, {"job_id": job_id}).mappings().first()
        return dict(row) if row else None


def _input_names(input_data: Any) -> str:
    if not isinstance(input_data, dict):
        return "—"
    files = input_data.get("files") or []
    names = [f.get("filename") for f in files if isinstance(f, dict) and f.get("filename")]
    if not names and input_data.get("filename"):
        names = [input_data["filename"]]
    return ", ".join(names) if names else "—"


def _duration(start: Optional[datetime], end: Optional[datetime]) -> Optional[str]:
    if not start or not end:
        return None
    try:
        # started_at/completed_at are naive UTC in the jobs table
        s = int((end.replace(tzinfo=None) - start.replace(tzinfo=None)).total_seconds())
    except Exception:  # noqa: BLE001
        return None
    if s < 0:
        return None
    h, rem = divmod(s, 3600)
    m, _ = divmod(rem, 60)
    return f"{h} h {m:02d} min" if h else f"{m} min"


def _trim(err: Optional[str], limit: int = 800) -> str:
    err = (err or "").strip()
    return err if len(err) <= limit else err[:limit] + " …"


def notify_job(job_id: str, event: str, error: Optional[str] = None) -> None:
    """Best-effort; never raises into the pipeline task."""
    if event not in _EVENTS:
        raise ValueError(f"unknown job event: {event}")
    try:
        owner = _job_owner(job_id)
        if not owner or not owner.get("email"):
            logger.info(f"No owner e-mail for {job_id}; skipping '{event}' mail")
            return
        if not _claim(job_id, event):
            logger.info(f"'{event}' mail for {job_id} already sent; skipping")
            return

        name = owner.get("first_name") or owner.get("username")
        pipeline = owner.get("pipeline_name") or owner.get("pipeline_type") or "wf-vera"
        files = _input_names(owner.get("input_data"))
        link = f"{public_url()}/"
        facts_ru = f"Задача: {job_id}\nПайплайн: {pipeline}\nВходные файлы: {files}"
        facts_en = f"Job: {job_id}\nPipeline: {pipeline}\nInput files: {files}"

        if event == "started":
            subject = f"[Pandora] Анализ запущен / Analysis started: {job_id}"
            ru = [f"Здравствуйте, {name}!",
                  "Анализ вирома запущен.", facts_ru,
                  "Мы пришлём письмо, когда он завершится. Ход выполнения "
                  "можно отслеживать в разделе мониторинга:", link]
            en = [f"Hello {name},",
                  "Your virome analysis has started.", facts_en,
                  "We will e-mail you when it finishes. You can follow its "
                  "progress on the Monitoring page:", link]

        elif event == "completed":
            dur = _duration(owner.get("started_at"), owner.get("completed_at"))
            subject = f"[Pandora] Анализ завершён / Analysis completed: {job_id}"
            ru = [f"Здравствуйте, {name}!",
                  "Анализ вирома успешно завершён.",
                  facts_ru + (f"\nВремя выполнения: {dur}" if dur else ""),
                  "Результаты доступны в разделе «Результаты». Обратите "
                  "внимание: результаты хранятся 14 дней, затем удаляются.", link]
            en = [f"Hello {name},",
                  "Your virome analysis has completed successfully.",
                  facts_en + (f"\nRun time: {dur}" if dur else ""),
                  "Results are available on the Results page. Please note "
                  "that results are kept for 14 days and then deleted.", link]

        else:  # failed
            err = _trim(error)
            subject = f"[Pandora] Ошибка анализа / Analysis failed: {job_id}"
            ru = [f"Здравствуйте, {name}!",
                  "К сожалению, анализ вирома завершился с ошибкой.", facts_ru]
            en = [f"Hello {name},",
                  "Unfortunately, your virome analysis has failed.", facts_en]
            if err:
                ru.append(f"Сообщение об ошибке:\n{err}")
                en.append(f"Error message:\n{err}")
            ru += ["Если ошибка повторяется, ответьте на это письмо — "
                   "мы посмотрим.", link]
            en += ["If the problem persists, reply to this e-mail and we "
                   "will look into it.", link]

        body_text, body_html = render_bilingual(ru, en)
        ok = send_email(
            owner["email"], subject, body_text, body_html,
            reply_to=os.getenv("MAIL_REPLY_TO") or None,
        )
        if not ok:
            # release the claim so a redelivered task can try again
            try:
                _get_redis().delete(f"mail:{job_id}:{event}")
            except Exception:  # noqa: BLE001
                pass
    except Exception as e:  # noqa: BLE001
        logger.error(f"notify_job({job_id}, {event}) failed: {e}")
