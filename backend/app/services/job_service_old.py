# backend/app/services/job_service.py
import uuid
import logging
from datetime import datetime
from typing import Optional, List, Dict, Any
from sqlalchemy.orm import Session
from sqlalchemy import and_, or_, func
from app.models.job import Job, JobStatus, JobPriority
from app.models.base import Pipeline
from app.services.queue_service import QueueService
from app.schemas.job import JobCreate, JobUpdate
from app.core.exceptions import JobNotFoundException, PipelineNotFoundException

logger = logging.getLogger(__name__)


class JobService:
    """Service for managing job lifecycle and queue operations"""
    
    def __init__(self, db: Session):
        self.db = db
        self.queue_service = QueueService()
    
    def submit_job(
        self,
        pipeline_type: str,
        input_data: Dict[str, Any],
        parameters: Optional[Dict[str, Any]] = None,
        priority: JobPriority = JobPriority.NORMAL,
        submitted_by: Optional[str] = None,
        source_ip: Optional[str] = None
    ) -> Job:
        """
        Submit a new job for execution.
        Checks if pipeline can run immediately or needs to be queued.
        """
        # Validate pipeline exists and is active
        pipeline = self.db.query(Pipeline).filter(
            and_(
                Pipeline.type == pipeline_type,
                Pipeline.is_active == True
            )
        ).first()
        
        if not pipeline:
            raise PipelineNotFoundException(f"Pipeline type '{pipeline_type}' not found or inactive")
        
        # Generate unique job ID
        job_id = f"{pipeline_type}_{uuid.uuid4().hex[:8]}_{int(datetime.utcnow().timestamp())}"
        
        # Create job record
        job = Job(
            job_id=job_id,
            pipeline_type=pipeline_type,
            pipeline_name=pipeline.name,
            pipeline_version=pipeline.version,
            status=JobStatus.PENDING,
            priority=priority,
            queue_name=pipeline.queue_name,
            input_data=input_data,
            parameters=parameters or {},
            submitted_by=submitted_by,
            source_ip=source_ip,
            max_retries=3
        )
        
        self.db.add(job)
        self.db.commit()
        self.db.refresh(job)
        
        logger.info(f"Created job {job.job_id} for pipeline {pipeline_type}")
        
        # Check if we can execute immediately or need to queue
        can_execute = self._check_can_execute(pipeline)
        
        if can_execute:
            # Execute immediately
            self._execute_job(job, pipeline)
        else:
            # Add to queue
            self._queue_job(job, pipeline)
        
        return job
    
    def _check_can_execute(self, pipeline: Pipeline) -> bool:
        """
        Check if a pipeline can execute immediately based on concurrent job limits
        """
        # Count currently running jobs for this pipeline type
        running_jobs_count = self.db.query(func.count(Job.id)).filter(
            and_(
                Job.pipeline_type == pipeline.type,
                Job.status == JobStatus.RUNNING
            )
        ).scalar()
        
        return running_jobs_count < pipeline.max_concurrent_jobs
    
    def _execute_job(self, job: Job, pipeline: Pipeline) -> None:
        """
        Execute job immediately by sending to Celery
        """
        try:
            # Send task to Celery
            task_result = self.queue_service.submit_pipeline_task(
                job_id=job.job_id,
                pipeline_type=job.pipeline_type,
                input_data=job.input_data,
                parameters=job.parameters,
                queue_name=pipeline.queue_name,
                priority=job.priority.value
            )
            
            # Update job with Celery task ID
            job.celery_task_id = task_result.id
            job.status = JobStatus.RUNNING
            job.started_at = datetime.utcnow()
            
            self.db.commit()
            logger.info(f"Job {job.job_id} sent for immediate execution with task ID {task_result.id}")
            
        except Exception as e:
            logger.error(f"Failed to execute job {job.job_id}: {str(e)}")
            job.status = JobStatus.FAILED
            job.error_message = str(e)
            self.db.commit()
            raise
    
    def _queue_job(self, job: Job, pipeline: Pipeline) -> None:
        """
        Queue job for later execution
        """
        job.status = JobStatus.QUEUED
        job.queued_at = datetime.utcnow()
        self.db.commit()
        
        logger.info(f"Job {job.job_id} added to queue (position: {self._get_queue_position(job)})")
    
    def process_queued_jobs(self) -> int:
        """
        Process queued jobs and execute those that can run.
        This should be called periodically (e.g., by a Celery beat task).
        Returns the number of jobs started.
        """
        jobs_started = 0
        
        # Get all active pipeline types
        pipelines = self.db.query(Pipeline).filter(
            Pipeline.is_active == True
        ).all()
        
        for pipeline in pipelines:
            # Check if we can run more jobs for this pipeline
            if not self._check_can_execute(pipeline):
                continue
            
            # Get next queued job for this pipeline (ordered by priority and creation time)
            next_job = self.db.query(Job).filter(
                and_(
                    Job.pipeline_type == pipeline.type,
                    Job.status == JobStatus.QUEUED
                )
            ).order_by(
                Job.priority.desc(),
                Job.created_at.asc()
            ).first()
            
            if next_job:
                self._execute_job(next_job, pipeline)
                jobs_started += 1
                logger.info(f"Started queued job {next_job.job_id}")
        
        return jobs_started
    
    def update_job_status(
        self,
        job_id: str,
        status: JobStatus,
        output_data: Optional[Dict[str, Any]] = None,
        error_message: Optional[str] = None
    ) -> Job:
        """
        Update job status (called by Celery workers)
        """
        job = self.db.query(Job).filter(Job.job_id == job_id).first()
        
        if not job:
            raise JobNotFoundException(f"Job {job_id} not found")
        
        job.status = status
        
        if status == JobStatus.COMPLETED:
            job.completed_at = datetime.utcnow()
            if job.started_at:
                job.execution_time_seconds = int(
                    (job.completed_at - job.started_at).total_seconds()
                )
            if output_data:
                job.output_data = output_data
        
        elif status == JobStatus.FAILED:
            job.completed_at = datetime.utcnow()
            if error_message:
                job.error_message = error_message
        
        elif status == JobStatus.RUNNING:
            job.started_at = datetime.utcnow()
        
        self.db.commit()
        self.db.refresh(job)
        
        # If job completed or failed, process next queued job
        if status in [JobStatus.COMPLETED, JobStatus.FAILED, JobStatus.CANCELLED]:
            self.process_queued_jobs()
        
        return job
    
    def get_job(self, job_id: str) -> Optional[Job]:
        """Get job by ID"""
        return self.db.query(Job).filter(Job.job_id == job_id).first()
    
    def get_jobs(
        self,
        pipeline_type: Optional[str] = None,
        status: Optional[JobStatus] = None,
        limit: int = 100,
        offset: int = 0
    ) -> List[Job]:
        """Get jobs with optional filters"""
        query = self.db.query(Job)
        
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        
        if status:
            query = query.filter(Job.status == status)
        
        return query.order_by(Job.created_at.desc()).offset(offset).limit(limit).all()
    
    def get_running_jobs(self) -> List[Job]:
        """Get all currently running jobs"""
        return self.db.query(Job).filter(Job.status == JobStatus.RUNNING).all()
    
    def get_queued_jobs(self, pipeline_type: Optional[str] = None) -> List[Job]:
        """Get queued jobs ordered by priority and creation time"""
        query = self.db.query(Job).filter(Job.status == JobStatus.QUEUED)
        
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        
        return query.order_by(
            Job.priority.desc(),
            Job.created_at.asc()
        ).all()
    
    def _get_queue_position(self, job: Job) -> int:
        """Get position of job in queue"""
        position = self.db.query(func.count(Job.id)).filter(
            and_(
                Job.pipeline_type == job.pipeline_type,
                Job.status == JobStatus.QUEUED,
                or_(
                    Job.priority > job.priority,
                    and_(
                        Job.priority == job.priority,
                        Job.created_at < job.created_at
                    )
                )
            )
        ).scalar()
        
        return position + 1
    
    def cancel_job(self, job_id: str) -> Job:
        """Cancel a pending or queued job"""
        job = self.get_job(job_id)
        
        if not job:
            raise JobNotFoundException(f"Job {job_id} not found")
        
        if job.status in [JobStatus.PENDING, JobStatus.QUEUED]:
            job.status = JobStatus.CANCELLED
            job.completed_at = datetime.utcnow()
            self.db.commit()
            
            # Process next queued job if available
            self.process_queued_jobs()
        
        elif job.status == JobStatus.RUNNING and job.celery_task_id:
            # Revoke Celery task
            self.queue_service.revoke_task(job.celery_task_id)
            job.status = JobStatus.CANCELLED
            job.completed_at = datetime.utcnow()
            self.db.commit()
            
            # Process next queued job
            self.process_queued_jobs()
        
        return job
    
    def get_job_statistics(self, pipeline_type: Optional[str] = None) -> Dict[str, Any]:
        """Get job statistics"""
        query = self.db.query(Job)
        
        if pipeline_type:
            query = query.filter(Job.pipeline_type == pipeline_type)
        
        total_jobs = query.count()
        
        status_counts = {}
        for status in JobStatus:
            count = query.filter(Job.status == status).count()
            status_counts[status.value] = count
        
        # Average execution time for completed jobs
        avg_execution_time = self.db.query(
            func.avg(Job.execution_time_seconds)
        ).filter(
            Job.status == JobStatus.COMPLETED
        ).scalar() or 0
        
        return {
            "total_jobs": total_jobs,
            "status_counts": status_counts,
            "average_execution_time_seconds": round(avg_execution_time, 2),
            "currently_running": status_counts.get(JobStatus.RUNNING.value, 0),
            "in_queue": status_counts.get(JobStatus.QUEUED.value, 0)
        }