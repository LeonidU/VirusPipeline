# backend/app/services/job_service.py
import logging
from datetime import datetime
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from sqlalchemy import desc, func
from app.models.job import Job, JobStatus, JobPriority
from app.core.exceptions import JobNotFoundException, JobAlreadyExistsException

logger = logging.getLogger(__name__)


class JobService:
    """Service for managing pipeline jobs"""
    
    def __init__(self, db: Session):
        self.db = db
    
    def create_job(
        self,
        job_id: str,
        pipeline_type: str,
        pipeline_name: str,
        parameters: Optional[Dict[str, Any]] = None,
        input_data: Optional[Dict[str, Any]] = None,
        priority: JobPriority = JobPriority.NORMAL,
        submitted_by: Optional[str] = None,
        source_ip: Optional[str] = None,
        input_file_path: Optional[str] = None
    ) -> Job:
        """Create a new job in the database"""
        
        # Check if job already exists
        existing = self.db.query(Job).filter(Job.job_id == job_id).first()
        if existing:
            raise JobAlreadyExistsException(job_id)
        
        job = Job(
            job_id=job_id,
            pipeline_type=pipeline_type,
            pipeline_name=pipeline_name,
            pipeline_version="1.0.0",
            status=JobStatus.PENDING,
            priority=priority,
            parameters=parameters or {},
            input_data=input_data or {},
            submitted_by=submitted_by,
            source_ip=source_ip,
            input_file_path=input_file_path
        )
        
        self.db.add(job)
        self.db.commit()
        self.db.refresh(job)
        
        logger.info(f"Created job: {job_id}")
        return job
    
    def submit_job(
        self,
        pipeline_type: str,
        input_data: Optional[Dict[str, Any]] = None,
        parameters: Optional[Dict[str, Any]] = None,
        priority: JobPriority = JobPriority.NORMAL,
        submitted_by: Optional[str] = None,
        source_ip: Optional[str] = None
    ) -> Job:
        """Submit a new job (legacy method for JSON-only submission)"""
        import uuid
        
        job_id = f"JOB-{uuid.uuid4().hex[:12].upper()}"
        pipeline_name = f"{pipeline_type.replace('_', ' ').title()} Pipeline"
        
        job = self.create_job(
            job_id=job_id,
            pipeline_type=pipeline_type,
            pipeline_name=pipeline_name,
            parameters=parameters,
            input_data=input_data,
            priority=priority,
            submitted_by=submitted_by,
            source_ip=source_ip
        )
        
        # Queue the job
        self.queue_job(job)
        
        return job
    
    def queue_job(self, job: Job) -> None:
        """Add job to Celery queue for processing"""
        from app.services.queue_service import QueueService
        
        try:
            # Update status to queued
            job.status = JobStatus.QUEUED
            job.queued_at = datetime.utcnow()
            self.db.commit()
            
            # Submit to Celery
            queue_service = QueueService()
            celery_task_id = queue_service.submit_task(
                job_id=job.job_id,
                pipeline_type=job.pipeline_type,
                input_file_path=job.input_file_path,
                parameters=job.parameters
            )
            
            # Update with Celery task ID
            job.celery_task_id = celery_task_id
            self.db.commit()
            
            logger.info(f"Queued job {job.job_id} with Celery task {celery_task_id}")
            
        except Exception as e:
            logger.error(f"Failed to queue job {job.job_id}: {e}")
            job.status = JobStatus.FAILED
            job.error_message = f"Failed to queue: {str(e)}"
            self.db.commit()
            raise
    
    def get_job(self, job_id: str) -> Optional[Job]:
        """Get job by job_id"""
        return self.db.query(Job).filter(Job.job_id == job_id).first()
    
    def get_job_by_id(self, id: int) -> Optional[Job]:
        """Get job by internal ID"""
        return self.db.query(Job).filter(Job.id == id).first()
    
    def get_jobs(
        self,
        pipeline_type: Optional[str] = None,
        status: Optional[JobStatus] = None,
        limit: int = 100,
        offset: int = 0
    ) -> List[Job]:
        """Get list of jobs with optional filters"""
        query = self.db.query(Job)
        
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        if status:
            query = query.filter(Job.status == status)
        
        return query.order_by(desc(Job.created_at)).offset(offset).limit(limit).all()
    
    def get_running_jobs(self, pipeline_type: Optional[str] = None) -> List[Job]:
        """Get currently running jobs"""
        query = self.db.query(Job).filter(Job.status == JobStatus.RUNNING)
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        return query.all()
    
    def get_queued_jobs(self, pipeline_type: Optional[str] = None) -> List[Job]:
        """Get queued jobs ordered by priority and creation time"""
        query = self.db.query(Job).filter(Job.status == JobStatus.QUEUED)
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        return query.order_by(desc(Job.priority), Job.created_at).all()
    
    def update_job_status(
        self,
        job_id: str,
        status: JobStatus,
        error_message: Optional[str] = None,
        output_data: Optional[Dict[str, Any]] = None,
        output_file_path: Optional[str] = None
    ) -> Job:
        """Update job status"""
        job = self.get_job(job_id)
        if not job:
            raise JobNotFoundException(job_id)
        
        job.status = status
        
        if status == JobStatus.RUNNING and not job.started_at:
            job.started_at = datetime.utcnow()
        elif status in [JobStatus.COMPLETED, JobStatus.FAILED]:
            job.completed_at = datetime.utcnow()
            if job.started_at:
                job.execution_time_seconds = int(
                    (job.completed_at - job.started_at).total_seconds()
                )
        
        if error_message:
            job.error_message = error_message
        if output_data:
            job.output_data = output_data
        if output_file_path:
            job.output_file_path = output_file_path
        
        self.db.commit()
        self.db.refresh(job)
        
        logger.info(f"Updated job {job_id} status to {status.value}")
        return job
    
    def cancel_job(self, job_id: str) -> Job:
        """Cancel a pending, queued, or running job"""
        job = self.get_job(job_id)
        if not job:
            raise JobNotFoundException(job_id)
        
        if job.status in [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED]:
            raise ValueError(f"Cannot cancel job in status: {job.status.value}")
        
        # If running, try to revoke Celery task
        if job.celery_task_id:
            from app.services.queue_service import QueueService
            queue_service = QueueService()
            queue_service.revoke_task(job.celery_task_id)
        
        job.status = JobStatus.CANCELLED
        job.completed_at = datetime.utcnow()
        self.db.commit()
        self.db.refresh(job)
        
        logger.info(f"Cancelled job {job_id}")
        return job
    
    def get_job_statistics(self, pipeline_type: Optional[str] = None) -> Dict[str, Any]:
        """Get job execution statistics"""
        query = self.db.query(Job)
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        
        total = query.count()
        pending = query.filter(Job.status == JobStatus.PENDING).count()
        queued = query.filter(Job.status == JobStatus.QUEUED).count()
        running = query.filter(Job.status == JobStatus.RUNNING).count()
        completed = query.filter(Job.status == JobStatus.COMPLETED).count()
        failed = query.filter(Job.status == JobStatus.FAILED).count()
        
        # Calculate average execution time
        avg_time = self.db.query(func.avg(Job.execution_time_seconds)).filter(
            Job.status == JobStatus.COMPLETED,
            Job.execution_time_seconds.isnot(None)
        )
        if pipeline_type:
            avg_time = avg_time.filter(Job.pipeline_type == pipeline_type)
        avg_time = avg_time.scalar()
        
        # Calculate success rate
        finished = completed + failed
        success_rate = (completed / finished * 100) if finished > 0 else None
        
        return {
            "total_jobs": total,
            "pending_jobs": pending,
            "queued_jobs": queued,
            "running_jobs": running,
            "completed_jobs": completed,
            "failed_jobs": failed,
            "average_execution_time": round(avg_time, 2) if avg_time else None,
            "success_rate": round(success_rate, 2) if success_rate else None
        }
