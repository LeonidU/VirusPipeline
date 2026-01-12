# backend/app/core/exceptions.py


class PipelineSystemException(Exception):
    """Base exception for pipeline system"""
    pass


class PipelineNotFoundException(PipelineSystemException):
    """Raised when a pipeline type is not found"""
    def __init__(self, pipeline_type: str):
        self.pipeline_type = pipeline_type
        super().__init__(f"Pipeline type '{pipeline_type}' not found")


class JobNotFoundException(PipelineSystemException):
    """Raised when a job is not found"""
    def __init__(self, job_id: str):
        self.job_id = job_id
        super().__init__(f"Job '{job_id}' not found")


class JobAlreadyExistsException(PipelineSystemException):
    """Raised when trying to create a job that already exists"""
    def __init__(self, job_id: str):
        self.job_id = job_id
        super().__init__(f"Job '{job_id}' already exists")


class InvalidInputException(PipelineSystemException):
    """Raised when input validation fails"""
    pass


class StorageException(PipelineSystemException):
    """Raised when storage operations fail"""
    pass


class QueueException(PipelineSystemException):
    """Raised when queue operations fail"""
    pass


class ExecutionException(PipelineSystemException):
    """Raised when pipeline execution fails"""
    pass
