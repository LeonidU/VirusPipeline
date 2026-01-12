# backend/tests/test_queue_service.py
import pytest
from unittest.mock import Mock, patch, MagicMock
from app.services.queue_service import QueueService
from celery.result import AsyncResult


class TestQueueService:
    """Test cases for QueueService"""
    
    @pytest.fixture
    def queue_service(self):
        """Create QueueService instance with mocked Celery app"""
        with patch('app.services.queue_service.Celery') as mock_celery:
            service = QueueService()
            service.celery_app = mock_celery.return_value
            return service
    
    def test_submit_pipeline_task(self, queue_service):
        """Test submitting a pipeline task to Celery"""
        # Setup
        mock_result = Mock(spec=AsyncResult)
        mock_result.id = "test_task_123"
        queue_service.celery_app.send_task.return_value = mock_result
        
        # Execute
        result = queue_service.submit_pipeline_task(
            job_id="job_123",
            pipeline_type="test_pipeline",
            input_data={"test": "data"},
            parameters={"param": "value"},
            queue_name="test_queue",
            priority=2
        )
        
        # Assert
        assert result.id == "test_task_123"
        queue_service.celery_app.send_task.assert_called_once()
        call_args = queue_service.celery_app.send_task.call_args
        assert call_args[0][0] == "workers.tasks.pipeline_task.execute_pipeline"
        assert call_args[1]["queue"] == "test_queue"
        assert call_args[1]["priority"] == 2
    
    def test_get_task_status(self, queue_service):
        """Test getting task status from Celery"""
        # Setup
        mock_result = Mock(spec=AsyncResult)
        mock_result.status = "SUCCESS"
        mock_result.ready.return_value = True
        mock_result.successful.return_value = True
        mock_result.result = {"output": "data"}
        
        with patch('app.services.queue_service.AsyncResult', return_value=mock_result):
            # Execute
            status = queue_service.get_task_status("task_123")
        
        # Assert
        assert status["task_id"] == "task_123"
        assert status["status"] == "SUCCESS"
        assert status["ready"] is True
        assert status["successful"] is True
        assert status["result"] == {"output": "data"}
    
    def test_revoke_task(self, queue_service):
        """Test revoking a Celery task"""
        # Setup
        mock_control = Mock()
        queue_service.celery_app.control = mock_control
        
        # Execute
        result = queue_service.revoke_task("task_123", terminate=True)
        
        # Assert
        assert result is True
        mock_control.revoke.assert_called_once_with(
            "task_123",
            terminate=True,
            signal='SIGTERM'
        )
    
    def test_get_worker_stats(self, queue_service):
        """Test getting worker statistics"""
        # Setup
        mock_inspect = Mock()
        mock_inspect.active.return_value = {
            "worker1": [{"id": "task1"}, {"id": "task2"}],
            "worker2": [{"id": "task3"}]
        }
        mock_inspect.reserved.return_value = {
            "worker1": [{"id": "task4"}],
            "worker2": []
        }
        mock_inspect.scheduled.return_value = {}
        
        queue_service.celery_app.control.inspect.return_value = mock_inspect
        
        # Execute
        stats = queue_service.get_worker_stats()
        
        # Assert
        assert stats["active_workers"] == ["worker1", "worker2"]
        assert stats["total_active_tasks"] == 3
        assert stats["total_reserved_tasks"] == 1
        assert stats["total_scheduled_tasks"] == 0

