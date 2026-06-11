# backend/app/models/user.py
"""
Authenticated application user.

Note: this replaces the old IP-tracking stub. The table is `users` and is
created automatically by Base.metadata.create_all() on startup — no migration
needed on the existing `jobs` table.

Ownership of jobs is tracked via Job.submitted_by == User.username (string),
so there is intentionally no ForeignKey from jobs -> users here.
"""
from sqlalchemy import Column, Integer, String, Boolean, DateTime
from sqlalchemy.sql import func

from .base import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)

    # Login / identity
    username = Column(String(64), unique=True, index=True, nullable=False)
    email = Column(String(255), unique=True, index=True, nullable=False)

    # Profile (collected at registration)
    first_name = Column(String(128), nullable=False)   # "name"
    last_name = Column(String(128), nullable=False)    # "surname"
    affiliation = Column(String(255), nullable=False)

    # Credentials
    hashed_password = Column(String(255), nullable=False)

    # State
    is_active = Column(Boolean, default=False, nullable=False)  # approved by admin
    is_admin = Column(Boolean, default=False, nullable=False)

    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    def __repr__(self) -> str:
        return f"<User(username={self.username}, active={self.is_active}, admin={self.is_admin})>"
