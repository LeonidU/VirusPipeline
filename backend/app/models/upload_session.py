# backend/app/models/upload_session.py
"""
Chunked upload sessions.

A client uploads a large input file (up to MAX_UPLOAD_SIZE) as a sequence of
parts, each one a short PUT of UPLOAD_CHUNK_SIZE bytes. On the storage side
every session is an S3 multipart upload in the input bucket; the backend
records which parts have arrived so an interrupted upload can be resumed, and
/pipeline/submit later references completed sessions instead of carrying the
file bytes itself.

Lifecycle:  pending ──(all parts + complete)──▶ completed ──(submit)──▶ attached
               └──(abort / stale)──▶ row deleted      └──(stale)──▶ row deleted

The tables are created by Base.metadata.create_all() on startup (imported in
app/db/base.py).
"""
from enum import Enum as PyEnum

from sqlalchemy import (
    BigInteger, Column, DateTime, Enum, ForeignKey, Integer, String,
)
from sqlalchemy.orm import relationship
from sqlalchemy.sql import func

from .base import Base


class UploadStatus(PyEnum):
    PENDING = "pending"        # multipart upload open, parts arriving
    COMPLETED = "completed"    # object assembled and size-verified, not yet used by a job
    ATTACHED = "attached"      # referenced by a job (input_data.files[])


class UploadSession(Base):
    __tablename__ = "upload_sessions"

    # Opaque id handed to the client; also the object-key prefix in storage.
    id = Column(String(32), primary_key=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), index=True, nullable=False
    )

    # What the client declared when opening the session. The final object is
    # verified against `size` on completion.
    filename = Column(String(255), nullable=False)
    size = Column(BigInteger, nullable=False)
    content_type = Column(String(255), nullable=True)
    chunk_size = Column(Integer, nullable=False)
    total_parts = Column(Integer, nullable=False)

    # Where the bytes live.
    bucket = Column(String(255), nullable=False)
    object_name = Column(String(500), nullable=False)
    s3_upload_id = Column(String(512), nullable=True)   # cleared once completed/aborted

    status = Column(Enum(UploadStatus), default=UploadStatus.PENDING, nullable=False, index=True)

    # Set by /pipeline/submit. Deleting the job (retention, failed-cleanup)
    # removes the session row with it; the object itself is removed by the
    # same code that removes the job's other input objects.
    job_id = Column(
        String(255), ForeignKey("jobs.job_id", ondelete="CASCADE"), index=True, nullable=True
    )

    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)
    completed_at = Column(DateTime(timezone=True), nullable=True)

    parts = relationship(
        "UploadPart", back_populates="session", cascade="all, delete-orphan", passive_deletes=True
    )

    def __repr__(self) -> str:
        return f"<UploadSession(id={self.id}, file={self.filename}, status={self.status.value})>"


class UploadPart(Base):
    """
    One received part. A separate table (not a JSON column on the session) so
    that parts uploaded in parallel are recorded with independent inserts and
    never overwrite each other.
    """
    __tablename__ = "upload_parts"

    upload_id = Column(
        String(32), ForeignKey("upload_sessions.id", ondelete="CASCADE"), primary_key=True
    )
    part_number = Column(Integer, primary_key=True)
    size = Column(Integer, nullable=False)
    etag = Column(String(255), nullable=False)
    received_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    session = relationship("UploadSession", back_populates="parts")
