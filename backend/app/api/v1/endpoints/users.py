# backend/app/api/v1/endpoints/users.py
"""
Admin-only user management: list users, list pending, approve, delete.

Deleting a user optionally purges all of their jobs (DB rows) and their
MinIO data, since ownership is keyed on Job.submitted_by == username.
All routes require an authenticated admin (require_admin).
"""
import logging
from typing import List

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session

from app.core.auth import require_admin
from app.core.config import settings
from app.db.session import get_db
from app.models.job import Job
from app.models.user import User
from app.schemas.user import UserAdminUpdate, UserOut

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/users", tags=["users"])
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from app.core.notifications import notify_user_approved

@router.get("", response_model=List[UserOut])
def list_users(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    return db.query(User).order_by(User.created_at.desc()).all()


@router.get("/pending", response_model=List[UserOut])
def list_pending_users(
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    return (
        db.query(User)
        .filter(User.is_active == False)  # noqa: E712
        .order_by(User.created_at.asc())
        .all()
    )


@router.post("/{user_id}/approve", response_model=UserOut)
def approve_user(
    user_id: int,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    _admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    was_active = user.is_active
    user.is_active = True
    db.commit()
    db.refresh(user)
    logger.info("Approved user %s", user.username)
    if not was_active:  # no mail on a repeated click
        background_tasks.add_task(
            notify_user_approved, user.email, user.first_name, user.username
        )
    return user


@router.put("/{user_id}/admin", response_model=UserOut)
def set_admin(
    user_id: int,
    payload: UserAdminUpdate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    """Grant or revoke administrator rights. Admins cannot change their own
    flag, which also guarantees at least one admin (the caller) remains."""
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(
            status_code=400, detail="You cannot change your own admin status"
        )
    if payload.is_admin and not user.is_active:
        raise HTTPException(
            status_code=400, detail="Approve the user before making them an admin"
        )

    user.is_admin = payload.is_admin
    db.commit()
    db.refresh(user)
    logger.info(
        "%s %s admin rights for user %s",
        admin.username, "granted" if payload.is_admin else "revoked", user.username,
    )
    return user


def _purge_user_data(db: Session, username: str) -> dict:
    """Delete a user's job rows and their MinIO objects."""
    from minio.deleteobjects import DeleteObject
    from app.api.v1.endpoints.storage import get_minio_client

    deleted_objects = 0
    jobs = db.query(Job).filter(Job.submitted_by == username).all()
    job_ids = [j.job_id for j in jobs]

    if job_ids:
        client = get_minio_client()
        buckets = [
            getattr(settings, "MINIO_INPUT_BUCKET", "pipeline-data"),
            getattr(settings, "MINIO_OUTPUT_BUCKET", "pipeline-data"),
        ]
        for bucket in set(buckets):
            try:
                if not client.bucket_exists(bucket):
                    continue
            except Exception:
                continue
            for job_id in job_ids:
                try:
                    # outputs are nested at outputs/JOB-xxx/ — match the JOB-
                    # segment anywhere by listing both common prefixes.
                    for prefix in (f"{job_id}/", f"outputs/{job_id}/"):
                        objs = list(client.list_objects(bucket, prefix=prefix, recursive=True))
                        if not objs:
                            continue
                        list(client.remove_objects(
                            bucket, [DeleteObject(o.object_name) for o in objs]
                        ))
                        deleted_objects += len(objs)
                except Exception as e:
                    logger.warning("MinIO purge error for %s/%s: %s", bucket, job_id, e)

    for job in jobs:
        db.delete(job)

    return {"deleted_jobs": len(jobs), "deleted_objects": deleted_objects}


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    purge_data: bool = Query(True, description="Also delete the user's jobs and MinIO data"),
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    if user.id == admin.id:
        raise HTTPException(status_code=400, detail="You cannot delete your own account")

    summary = {"deleted_jobs": 0, "deleted_objects": 0}
    if purge_data:
        summary = _purge_user_data(db, user.username)

    db.delete(user)
    db.commit()
    logger.info(
        "Deleted user %s (purged %s jobs, %s objects)",
        user.username, summary["deleted_jobs"], summary["deleted_objects"],
    )
    return {
        "message": f"User '{user.username}' deleted",
        **summary,
    }
