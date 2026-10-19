# backend/app/db/base.py
from app.models.base import Base, Pipeline
from app.models.job import Job
from app.models.user import User  # noqa: F401  (must be imported so create_all() sees `users`)
from app.models.password_reset import PasswordResetToken  # noqa: F401  (`password_reset_tokens`)
from app.models.upload_session import UploadSession, UploadPart  # noqa: F401  (`upload_sessions`, `upload_parts`)
#from app.models.pipeline import

# Import all models here for create_all()/Alembic to detect
