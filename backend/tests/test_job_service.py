# backend/tests/test_job_service.py
import pytest
from datetime import datetime
from unittest.mock import Mock, patch
from sqlalchemy.orm import Session
from app.services.job_service import JobService
from app.models.job import Job, JobStatus, JobPriority
from app.models.pipeline import Pipeline
from app.core.exceptions import PipelineNotFoundException


class TestJobService:
    """Test cases for JobService"""
    
    @pytest.fixture
    def db_session(self):
        """Mock database session"""
        return Mock(spec=Session)
    
    @pytest.fixture
    def job_service(self, db_session):
        """Create JobService instance with mocked dependencies"""
        service = JobService(db_session)
        service.queue_service = Mock()
        return service
    
    def test_submit_job_success(self, job_service, db_session):
        """Test successful job submission"""
        # Setup
        pipeline = Pipeline(
            type="test_pipeline",
            name="Test Pipeline",
            version="1.0.0",
            queue_name="test_queue",
            max_concurrent_jobs=2
        )
        
        db_session.query().filter().first.return_value = pipeline
        db_session.query().filter().scalar.return_value = 0  # No running jobs
        
        # Execute
        result = job_service.submit_job(
            pipeline_type="test_pipeline",
            input_data={"test": "data"},
            parameters={"param": "value"},
            priority=JobPriority.NORMAL
        )
        
        # Assert
        assert result is not None
        assert result.pipeline_type == "test_pipeline"
        assert result.status == JobStatus.RUNNING
        db_session.add.assert_called_once()
        db_session.commit.assert_called()
    
    def test_submit_job_pipeline_not_found(self, job_service, db_session):
        """Test job submission with non-existent pipeline"""
        # Setup
        db_session.query().filter().first.return_value = None
        
        # Execute & Assert
        with pytest.raises(PipelineNotFoundException):
            job_service.submit_job(
                pipeline_type="non_existent",
                input_data={},
                parameters={}
            )
    
    def test_job_queuing_when_limit_reached(self, job_service, db_session):
        """Test that job is queued when concurrent limit is reached"""
        # Setup
        pipeline = Pipeline(
            type="test_pipeline",
            name="Test Pipeline",
            version="1.0.0",
            queue_name="test_queue",
            max_concurrent_jobs=1
        )
        
        db_session.query().filter().first.return_value = pipeline
        db_session.query().filter().scalar.return_value = 1  # Max jobs running
        
        # Execute
        result = job_service.submit_job(
            pipeline_type="test_pipeline",
            input_data={"test": "data"},
            parameters={}
        )
        
        # Assert
        assert result.status == JobStatus.QUEUED
        assert result.queued_at is not None
    
    def test_process_queued_jobs(self, job_service, db_session):
        """Test processing of queued jobs"""
        # Setup
        pipeline = Mock(
            type="test_pipeline",
            queue_name="test_queue",
            max_concurrent_jobs=2
        )
        
        queued_job = Mock(
            job_id="test_job_123",
            pipeline_type="test_pipeline",
            input_data={},
            parameters={},
            priority=JobPriority.NORMAL
        )
        
        db_session.query().filter().all.return_value = [pipeline]
        db_session.query().filter().scalar.return_value = 0  # No running jobs
        db_session.query().filter().order_by().first.return_value = queued_job
        
        job_service.queue_service.submit_pipeline_task.return_value = Mock(id="task_123")
        
        # Execute
        jobs_started = job_service.process_queued_jobs()
        
        # Assert
        assert jobs_started == 1
        job_service.queue_service.submit_pipeline_task.assert_called_once()
    
    def test_update_job_status_completed(self, job_service, db_session):
        """Test updating job status to completed"""
        # Setup
        job = Job(
            job_id="test_job_123",
            pipeline_type="test_pipeline",
            status=JobStatus.RUNNING,
            started_at=datetime.utcnow()
        )
        
        db_session.query().filter().first.return_value = job
        
        # Execute
        result = job_service.update_job_status(
            job_id="test_job_123",
            status=JobStatus.COMPLETED,
            output_data={"result": "success"}
        )
        
        # Assert
        assert result.status == JobStatus.COMPLETED
        assert result.completed_at is not None
        assert result.output_data == {"result": "success"}
        db_session.commit.assert_called()
    
    def test_cancel_queued_job(self, job_service, db_session):
        """Test cancelling a queued job"""
        # Setup
        job = Job(
            job_id="test_job_123",
            pipeline_type="test_pipeline",
            status=JobStatus.QUEUED
        )
        
        job_service.get_job = Mock(return_value=job)
        
        # Execute
        result = job_service.cancel_job("test_job_123")
        
        # Assert
        assert result.status == JobStatus.CANCELLED
        assert result.completed_at is not None
        db_session.commit.assert_called()

