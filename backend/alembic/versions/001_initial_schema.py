# backend/alembic/versions/001_initial_schema.py
"""Initial schema

Revision ID: 001
Revises: 
Create Date: 2024-01-01 00:00:00.000000

"""
from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

# revision identifiers
revision = '001'
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    """Create initial database schema"""
    
    # Create pipelines table
    op.create_table(
        'pipelines',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('type', sa.String(100), nullable=False),
        sa.Column('name', sa.String(255), nullable=False),
        sa.Column('description', sa.Text(), nullable=True),
        sa.Column('version', sa.String(50), nullable=False),
        sa.Column('default_config', sa.JSON(), nullable=True),
        sa.Column('parameter_schema', sa.JSON(), nullable=True),
        sa.Column('max_execution_time', sa.Integer(), default=3600),
        sa.Column('queue_name', sa.String(100), default='default'),
        sa.Column('priority', sa.Integer(), default=2),
        sa.Column('max_concurrent_jobs', sa.Integer(), default=1),
        sa.Column('is_active', sa.Boolean(), default=True),
        sa.Column('is_deprecated', sa.Boolean(), default=False),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('updated_at', sa.DateTime(timezone=True), onupdate=sa.func.now()),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('type')
    )
    
    op.create_index('ix_pipelines_type', 'pipelines', ['type'])
    
    # Create jobs table
    op.create_table(
        'jobs',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('job_id', sa.String(255), nullable=False),
        sa.Column('pipeline_type', sa.String(100), nullable=False),
        sa.Column('pipeline_name', sa.String(255), nullable=False),
        sa.Column('pipeline_version', sa.String(50), nullable=True),
        sa.Column('status', sa.Enum(
            'PENDING', 'QUEUED', 'RUNNING', 'COMPLETED', 
            'FAILED', 'CANCELLED', 'RETRYING',
            name='jobstatus'
        ), nullable=False, default='PENDING'),
        sa.Column('priority', sa.Enum(
            'LOW', 'NORMAL', 'HIGH', 'CRITICAL',
            name='jobpriority'
        ), nullable=False, default='NORMAL'),
        sa.Column('celery_task_id', sa.String(255), nullable=True),
        sa.Column('worker_name', sa.String(255), nullable=True),
        sa.Column('queue_name', sa.String(100), default='default'),
        sa.Column('created_at', sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column('queued_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('started_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('completed_at', sa.DateTime(timezone=True), nullable=True),
        sa.Column('input_data', sa.JSON(), nullable=True),
        sa.Column('parameters', sa.JSON(), nullable=True),
        sa.Column('output_data', sa.JSON(), nullable=True),
        sa.Column('error_message', sa.Text(), nullable=True),
        sa.Column('execution_time_seconds', sa.Integer(), nullable=True),
        sa.Column('retry_count', sa.Integer(), default=0),
        sa.Column('max_retries', sa.Integer(), default=3),
        sa.Column('submitted_by', sa.String(255), nullable=True),
        sa.Column('source_ip', sa.String(45), nullable=True),
        sa.Column('input_file_path', sa.String(500), nullable=True),
        sa.Column('output_file_path', sa.String(500), nullable=True),
        sa.Column('log_file_path', sa.String(500), nullable=True),
        sa.Column('parent_job_id', sa.Integer(), nullable=True),
        sa.Column('is_test', sa.Boolean(), default=False),
        sa.Column('is_scheduled', sa.Boolean(), default=False),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('job_id'),
        sa.ForeignKeyConstraint(['parent_job_id'], ['jobs.id']),
    )
    
    # Create indexes
    op.create_index('ix_jobs_job_id', 'jobs', ['job_id'])
    op.create_index('ix_jobs_celery_task_id', 'jobs', ['celery_task_id'])
    op.create_index('ix_jobs_status', 'jobs', ['status'])
    op.create_index('ix_jobs_pipeline_type', 'jobs', ['pipeline_type'])
    op.create_index('ix_jobs_created_at', 'jobs', ['created_at'])
    op.create_index('idx_status_priority_created', 'jobs', ['status', 'priority', 'created_at'])
    op.create_index('idx_pipeline_type_status', 'jobs', ['pipeline_type', 'status'])


def downgrade() -> None:
    """Drop all tables"""
    op.drop_index('idx_pipeline_type_status', 'jobs')
    op.drop_index('idx_status_priority_created', 'jobs')
    op.drop_index('ix_jobs_created_at', 'jobs')
    op.drop_index('ix_jobs_pipeline_type', 'jobs')
    op.drop_index('ix_jobs_status', 'jobs')
    op.drop_index('ix_jobs_celery_task_id', 'jobs')
    op.drop_index('ix_jobs_job_id', 'jobs')
    op.drop_table('jobs')
    
    op.drop_index('ix_pipelines_type', 'pipelines')
    op.drop_table('pipelines')
    
    # Drop enums
    sa.Enum(name='jobstatus').drop(op.get_bind())
    sa.Enum(name='jobpriority').drop(op.get_bind())

