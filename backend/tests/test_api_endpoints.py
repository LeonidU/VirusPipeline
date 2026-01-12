# backend/tests/test_api_endpoints.py
import pytest
from fastapi.testclient import TestClient
from unittest.mock import Mock, patch
from app.main import app
from app.models.job import Job, JobStatus, JobPriority
from app.models.pipeline import Pipeline


@pytest.fixture
def client():
    """Create test client"""
    return TestClient(app)


@pytest.fixture
def mock_db_session():
    """Mock database session"""
    with patch('app.api.v1.endpoints.pipeline.get_db') as mock_get_db:
        mock_session = Mock()
        mock_get_db.return_value = mock_session
        yield mock_session


class TestPipelineEndpoints:
    """Test pipeline API endpoints"""
    
    def test_submit_pipeline_success(self, client, mock_db_session):
        """Test successful pipeline submission"""
        with patch('app.api.v1.endpoints.pipeline.JobService') as MockJobService:
            # Setup
            mock_service = MockJobService.return_value
            mock_job = Job(
                id=1,
                job_id="test_job_123",
                pipeline_type="data_processing",
                pipeline_name="Data Processing",
                status=JobStatus.RUNNING,
                priority=JobPriority.NORMAL,
                queue_name="default",
                created_at=datetime.utcnow()
            )
            mock_service.submit_job.return_value = mock_job
            
            # Execute
            response = client.post(
                "/api/v1/pipelines/submit",
                json={
                    "pipeline_type": "data_processing",
                    "input_data": {"test": "data"},
                    "parameters": {"steps": ["clean"]},
                    "priority": "normal"
                }
            )
            
            # Assert
            assert response.status_code == 200
            data = response.json()
            assert data["job_id"] == "test_job_123"
            assert data["status"] == "running"
    
    def test_get_pipeline_types(self, client, mock_db_session):
        """Test getting available pipeline types"""
        # Setup
        pipelines = [
            Pipeline(
                id=1,
                type="data_processing",
                name="Data Processing",
                version="1.0.0",
                is_active=True,
                max_concurrent_jobs=5,
                queue_name="default"
            ),
            Pipeline(
                id=2,
                type="ml_training",
                name="ML Training",
                version="1.0.0",
                is_active=True,
                max_concurrent_jobs=2,
                queue_name="ml_heavy"
            )
        ]
        
        mock_db_session.query().filter().all.return_value = pipelines
        
        # Execute
        response = client.get("/api/v1/pipelines/types")
        
        # Assert
        assert response.status_code == 200
        data = response.json()
        assert len(data) == 2
        assert data[0]["type"] == "data_processing"
        assert data[1]["type"] == "ml_training"


class TestJobEndpoints:
    """Test job API endpoints"""
    
    def test_get_job(self, client):
        """Test getting job details"""
        with patch('app.api.v1.endpoints.jobs.JobService') as MockJobService:
            # Setup
            mock_service = MockJobService.return_value
            mock_job = Job(
                id=1,
                job_id="test_job_123",
                pipeline_type="data_processing",
                pipeline_name="Data Processing",
                status=JobStatus.COMPLETED,
                priority=JobPriority.NORMAL,
                queue_name="default",
                created_at=datetime.utcnow(),
                completed_at=datetime.utcnow(),
                execution_time_seconds=60
            )
            mock_service.get_job.return_value = mock_job
            
            # Execute
            response = client.get("/api/v1/jobs/test_job_123")
            
            # Assert
            assert response.status_code == 200
            data = response.json()
            assert data["job_id"] == "test_job_123"
            assert data["status"] == "completed"
            assert data["execution_time_seconds"] == 60
    
    def test_cancel_job(self, client):
        """Test cancelling a job"""
        with patch('app.api.v1.endpoints.jobs.JobService') as MockJobService:
            # Setup
            mock_service = MockJobService.return_value
            mock_job = Job(
                id=1,
                job_id="test_job_123",
                pipeline_type="data_processing",
                pipeline_name="Data Processing",
                status=JobStatus.CANCELLED,
                priority=JobPriority.NORMAL,
                queue_name="default",
                created_at=datetime.utcnow(),
                completed_at=datetime.utcnow()
            )
            mock_service.cancel_job.return_value = mock_job
            
            # Execute
            response = client.post("/api/v1/jobs/test_job_123/cancel")
            
            # Assert
            assert response.status_code == 200
            data = response.json()
            assert data["job_id"] == "test_job_123"
            assert data["status"] == "cancelled"
