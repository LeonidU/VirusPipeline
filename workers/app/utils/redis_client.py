# workers/app/utils/redis_client.py
"""Redis client for caching and real-time updates."""

import json
import os
from typing import Any, Optional

import redis

from app.utils.logger import get_logger

logger = get_logger(__name__)

REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")


class RedisClient:
    """Redis client for caching and pub/sub."""
    
    def __init__(self):
        self.client = redis.from_url(REDIS_URL, decode_responses=True)
    
    # Cache operations
    def set(self, key: str, value: Any, expire: Optional[int] = None) -> bool:
        """Set a cache value."""
        try:
            serialized = json.dumps(value) if not isinstance(value, str) else value
            self.client.set(key, serialized, ex=expire)
            return True
        except Exception as e:
            logger.error(f"Redis set error: {e}")
            return False
    
    def get(self, key: str) -> Optional[Any]:
        """Get a cache value."""
        try:
            value = self.client.get(key)
            if value:
                try:
                    return json.loads(value)
                except json.JSONDecodeError:
                    return value
            return None
        except Exception as e:
            logger.error(f"Redis get error: {e}")
            return None
    
    def delete(self, key: str) -> bool:
        """Delete a cache value."""
        try:
            self.client.delete(key)
            return True
        except Exception as e:
            logger.error(f"Redis delete error: {e}")
            return False
    
    # Pub/Sub operations
    def publish_job_update(self, job_id: str, data: dict) -> int:
        """Publish a job status update."""
        channel = f"job:{job_id}"
        try:
            message = json.dumps(data)
            subscribers = self.client.publish(channel, message)
            logger.debug(f"Published update to {channel}: {subscribers} subscribers")
            return subscribers
        except Exception as e:
            logger.error(f"Redis publish error: {e}")
            return 0
    
    def publish_global_update(self, event_type: str, data: dict) -> int:
        """Publish a global event (e.g., queue status change)."""
        channel = "pipeline:events"
        try:
            message = json.dumps({"type": event_type, "data": data})
            return self.client.publish(channel, message)
        except Exception as e:
            logger.error(f"Redis publish error: {e}")
            return 0
    
    # Counter operations for concurrency tracking
    def incr_running_jobs(self, pipeline_type: str) -> int:
        """Increment running job counter."""
        key = f"running:{pipeline_type}"
        return self.client.incr(key)
    
    def decr_running_jobs(self, pipeline_type: str) -> int:
        """Decrement running job counter."""
        key = f"running:{pipeline_type}"
        count = self.client.decr(key)
        # Ensure we don't go negative
        if count < 0:
            self.client.set(key, 0)
            return 0
        return count
    
    def get_running_jobs_count(self, pipeline_type: str) -> int:
        """Get running job count for a pipeline type."""
        key = f"running:{pipeline_type}"
        count = self.client.get(key)
        return int(count) if count else 0
    
    # Lock operations
    def acquire_lock(self, name: str, timeout: int = 60) -> bool:
        """Acquire a distributed lock."""
        key = f"lock:{name}"
        return bool(self.client.set(key, "1", nx=True, ex=timeout))
    
    def release_lock(self, name: str) -> bool:
        """Release a distributed lock."""
        key = f"lock:{name}"
        return bool(self.client.delete(key))


# Export client instance
redis_client = RedisClient()
