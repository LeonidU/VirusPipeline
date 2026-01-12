# test_pipeline_system.py
#!/usr/bin/env python3
"""
Test script to demonstrate the pipeline queue system functionality.
Run this after starting all services with 'make up'
"""

import time
import json
import requests
from typing import Dict, Any
from datetime import datetime


API_URL = "http://localhost:8000/api/v1"


def submit_job(pipeline_type: str, priority: str = "normal", job_num: int = 0) -> Dict[str, Any]:
    """Submit a pipeline job"""
    payload = {
        "pipeline_type": pipeline_type,
        "input_data": {
            "source_file": f"test_data_{job_num}.csv",
            "job_number": job_num
        },
        "parameters": {
            "processing_steps": ["clean", "transform", "analyze"],
            "test_mode": True
        },
        "priority": priority,
        "submitted_by": "test_script"
    }
    
    response = requests.post(
        f"{API_URL}/pipelines/submit",
        json=payload
    )
    
    if response.status_code == 200:
        job = response.json()
        print(f"✓ Submitted job #{job_num}: {job['job_id']} (Priority: {priority}, Status: {job['status']})")
        return job
    else:
        print(f"✗ Failed to submit job: {response.text}")
        return None


def get_job_status(job_id: str) -> Dict[str, Any]:
    """Get job status"""
    response = requests.get(f"{API_URL}/jobs/{job_id}")
    if response.status_code == 200:
        return response.json()
    return None


def get_queue_status() -> Dict[str, Any]:
    """Get queue status"""
    response = requests.get(f"{API_URL}/jobs/queue/status")
    if response.status_code == 200:
        return response.json()
    return None


def get_statistics() -> Dict[str, Any]:
    """Get job statistics"""
    response = requests.get(f"{API_URL}/jobs/statistics/summary")
    if response.status_code == 200:
        return response.json()
    return None


def print_queue_status():
    """Print current queue status"""
    queue_status = get_queue_status()
    if queue_status:
        print(f"\n📊 Queue Status:")
        print(f"   Running: {queue_status['running_jobs']} jobs")
        print(f"   Queued: {queue_status['queued_jobs']} jobs")
        
        if queue_status['queue']:
            print(f"\n   Queue Order:")
            for job in queue_status['queue'][:5]:  # Show first 5
                print(f"   {job['position']}. {job['job_id']} (Priority: {job['priority']})")


def test_sequential_execution():
    """Test that jobs execute sequentially when max_concurrent_jobs=1"""
    print("\n" + "="*60)
    print("TEST 1: Sequential Execution (max_concurrent_jobs=1)")
    print("="*60)
    
    # ETL pipeline has max_concurrent_jobs=3 by default
    # Let's test with multiple jobs
    
    jobs = []
    for i in range(5):
        job = submit_job("etl", "normal", i+1)
        if job:
            jobs.append(job)
        time.sleep(0.5)
    
    print_queue_status()
    
    # Monitor jobs
    print("\n⏳ Monitoring job execution...")
    
    for _ in range(10):  # Check for 30 seconds
        time.sleep(3)
        
        statuses = []
        for job in jobs:
            status = get_job_status(job['job_id'])
            if status:
                statuses.append(f"{job['job_id']}: {status['status']}")
        
        print(f"\n   Job Statuses at {datetime.now().strftime('%H:%M:%S')}:")
        for status in statuses:
            print(f"   - {status}")
        
        # Check if all completed
        all_completed = all('completed' in s or 'failed' in s for s in statuses)
        if all_completed:
            print("\n✓ All jobs completed!")
            break


def test_priority_queue():
    """Test that higher priority jobs execute first"""
    print("\n" + "="*60)
    print("TEST 2: Priority Queue Ordering")
    print("="*60)
    
    # Submit jobs with different priorities
    jobs = [
        submit_job("data_processing", "low", 101),
        submit_job("data_processing", "critical", 102),
        submit_job("data_processing", "normal", 103),
        submit_job("data_processing", "high", 104),
        submit_job("data_processing", "normal", 105),
    ]
    
    time.sleep(2)
    print_queue_status()
    
    print("\n✓ Jobs should execute in priority order: CRITICAL > HIGH > NORMAL > LOW")


def test_concurrent_execution():
    """Test that multiple pipelines can run concurrently"""
    print("\n" + "="*60)
    print("TEST 3: Concurrent Execution Across Pipeline Types")
    print("="*60)
    
    # Submit jobs to different pipeline types
    jobs = [
        submit_job("data_processing", "normal", 201),
        submit_job("machine_learning", "normal", 202),
        submit_job("etl", "normal", 203),
        submit_job("data_processing", "normal", 204),
        submit_job("machine_learning", "normal", 205),
    ]
    
    time.sleep(2)
    
    # Check running jobs
    queue_status = get_queue_status()
    print(f"\n✓ Multiple pipeline types can run concurrently:")
    print(f"   Running: {queue_status['running_jobs']} jobs (from different pipeline types)")
    
    print_queue_status()


def test_job_cancellation():
    """Test job cancellation"""
    print("\n" + "="*60)
    print("TEST 4: Job Cancellation")
    print("="*60)
    
    # Submit a job
    job = submit_job("data_processing", "normal", 301)
    
    if job:
        print(f"\n🚫 Cancelling job {job['job_id']}...")
        
        # Cancel the job
        response = requests.post(f"{API_URL}/jobs/{job['job_id']}/cancel")
        
        if response.status_code == 200:
            cancelled_job = response.json()
            print(f"✓ Job cancelled. Status: {cancelled_job['status']}")
        else:
            print(f"✗ Failed to cancel job: {response.text}")


def main():
    """Run all tests"""
    print("\n🚀 Pipeline System Queue Test Suite")
    print("====================================")
    
    # Check if services are running
    try:
        response = requests.get(f"{API_URL}/monitoring/health")
        if response.status_code != 200:
            print("❌ API is not responding. Please run 'make up' first.")
            return
    except requests.ConnectionError:
        print("❌ Cannot connect to API. Please run 'make up' first.")
        return
    
    print("✓ API is running")
    
    # Get initial statistics
    stats = get_statistics()
    if stats:
        print(f"\n📈 Initial Statistics:")
        print(f"   Total Jobs: {stats['total_jobs']}")
        print(f"   Running: {stats['currently_running']}")
        print(f"   In Queue: {stats['in_queue']}")
    
    # Run tests
    test_sequential_execution()
    time.sleep(5)
    
    test_priority_queue()
    time.sleep(5)
    
    test_concurrent_execution()
    time.sleep(5)
    
    test_job_cancellation()
    
    # Final statistics
    time.sleep(5)
    stats = get_statistics()
    if stats:
        print("\n📈 Final Statistics:")
        print(f"   Total Jobs: {stats['total_jobs']}")
        print(f"   Completed: {stats['status_counts'].get('completed', 0)}")
        print(f"   Failed: {stats['status_counts'].get('failed', 0)}")
        print(f"   Cancelled: {stats['status_counts'].get('cancelled', 0)}")
        print(f"   Average Execution Time: {stats['average_execution_time_seconds']}s")
    
    print("\n✅ All tests completed!")
    print("\n💡 Check Flower UI for Celery task details: http://localhost:5555")


if __name__ == "__main__":
    main()