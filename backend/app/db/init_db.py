# backend/app/db/init_db.py
import logging
from sqlalchemy.orm import Session
from app.db.session import engine
from app.db.base import Base, Pipeline
#from app.models.pipeline import Pipeline

logger = logging.getLogger(__name__)


def init_db(db: Session) -> None:
    """Initialize database with default data"""
    # Create all tables
    Base.metadata.create_all(bind=engine)
    
    # Check if we need to create default pipelines
    existing_pipelines = db.query(Pipeline).count()
    
    if existing_pipelines == 0:
        logger.info("Creating default pipelines...")
        
        default_pipelines = [
            {
                "type": "data_processing",
                "name": "Data Processing Pipeline",
                "description": "General purpose data processing pipeline",
                "version": "1.0.0",
                "queue_name": "data_processing",
                "max_concurrent_jobs": 5,
                "parameter_schema": {
                    "type": "object",
                    "properties": {
                        "input_format": {"type": "string", "enum": ["csv", "json", "parquet"]},
                        "processing_steps": {"type": "array", "items": {"type": "string"}}
                    },
                    "required": ["input_format"]
                }
            },
            {
                "type": "machine_learning",
                "name": "Machine Learning Pipeline",
                "description": "ML model training and inference pipeline",
                "version": "1.0.0",
                "queue_name": "ml_heavy",
                "max_concurrent_jobs": 2,
                "parameter_schema": {
                    "type": "object",
                    "properties": {
                        "model_type": {"type": "string"},
                        "training_params": {"type": "object"}
                    },
                    "required": ["model_type"]
                }
            },
            {
                "type": "etl",
                "name": "ETL Pipeline",
                "description": "Extract, Transform, Load pipeline",
                "version": "1.0.0",
                "queue_name": "etl",
                "max_concurrent_jobs": 3,
                "parameter_schema": {
                    "type": "object",
                    "properties": {
                        "source": {"type": "object"},
                        "destination": {"type": "object"},
                        "transformations": {"type": "array"}
                    },
                    "required": ["source", "destination"]
                }
            }
        ]
        
        for pipeline_data in default_pipelines:
            pipeline = Pipeline(**pipeline_data)
            db.add(pipeline)
        
        db.commit()
        logger.info(f"Created {len(default_pipelines)} default pipelines")


def reset_db() -> None:
    """Reset database - DANGER: This will delete all data!"""
    Base.metadata.drop_all(bind=engine)
    Base.metadata.create_all(bind=engine)
