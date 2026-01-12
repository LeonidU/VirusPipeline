import React, { useState, useEffect } from 'react';
import { useWebSocket } from '../../hooks/useWebSocket';
import { getJob, getQueueStatus } from '../../services/api';
import { Job, QueueStatus } from '../../types/job';

interface JobMonitorProps {
  jobId?: string;
}

export const JobMonitor: React.FC<JobMonitorProps> = ({ jobId }) => {
  const [job, setJob] = useState<Job | null>(null);
  const [queueStatus, setQueueStatus] = useState<QueueStatus | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { subscribe, unsubscribe, lastMessage } = useWebSocket();

  useEffect(() => {
    if (jobId) {
      loadJobDetails(jobId);
      subscribe('job', jobId);

      return () => {
        unsubscribe('job', jobId);
      };
    }
  }, [jobId]);

  useEffect(() => {
    loadQueueStatus();
    const interval = setInterval(loadQueueStatus, 5000);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    // Handle WebSocket messages
    if (lastMessage?.type === 'job_update' && lastMessage.job_id === jobId) {
      setJob(lastMessage.data);
    } else if (lastMessage?.type === 'queue_update') {
      setQueueStatus(lastMessage.data);
    }
  }, [lastMessage, jobId]);

  const loadJobDetails = async (id: string) => {
    setIsLoading(true);
    try {
      const jobData = await getJob(id);
      setJob(jobData);
    } catch (err) {
      console.error('Failed to load job details:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const loadQueueStatus = async () => {
    try {
      const status = await getQueueStatus();
      setQueueStatus(status);
    } catch (err) {
      console.error('Failed to load queue status:', err);
    }
  };

  const getStatusBadgeClass = (status: string) => {
    switch (status) {
      case 'pending': return 'badge-secondary';
      case 'queued': return 'badge-warning';
      case 'running': return 'badge-primary';
      case 'completed': return 'badge-success';
      case 'failed': return 'badge-danger';
      case 'cancelled': return 'badge-dark';
      default: return 'badge-light';
    }
  };

  const formatDuration = (seconds: number | null) => {
    if (!seconds) return 'N/A';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}m ${secs}s`;
  };

  return (
    <div className="job-monitor">
      <div className="row">
        <div className="col-md-8">
          <h3>Job Details</h3>
          {isLoading ? (
            <div className="spinner-border" role="status">
              <span className="sr-only">Loading...</span>
            </div>
          ) : job ? (
            <div className="card">
              <div className="card-body">
                <h5 className="card-title">
                  Job ID: {job.job_id}
                  <span className={`badge ${getStatusBadgeClass(job.status)} ml-2`}>
                    {job.status}
                  </span>
                </h5>
                
                <div className="row mt-3">
                  <div className="col-md-6">
                    <p><strong>Pipeline:</strong> {job.pipeline_name}</p>
                    <p><strong>Type:</strong> {job.pipeline_type}</p>
                    <p><strong>Priority:</strong> {job.priority}</p>
                    <p><strong>Queue:</strong> {job.queue_name}</p>
                  </div>
                  <div className="col-md-6">
                    <p><strong>Created:</strong> {new Date(job.created_at).toLocaleString()}</p>
                    {job.started_at && (
                      <p><strong>Started:</strong> {new Date(job.started_at).toLocaleString()}</p>
                    )}
                    {job.completed_at && (
                      <p><strong>Completed:</strong> {new Date(job.completed_at).toLocaleString()}</p>
                    )}
                    <p><strong>Duration:</strong> {formatDuration(job.execution_time_seconds)}</p>
                  </div>
                </div>

                {job.error_message && (
                  <div className="alert alert-danger mt-3">
                    <strong>Error:</strong> {job.error_message}
                  </div>
                )}

                {job.output_data && (
                  <div className="mt-3">
                    <h6>Output Data:</h6>
                    <pre className="bg-light p-2">
                      {JSON.stringify(job.output_data, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p>No job selected</p>
          )}
        </div>

        <div className="col-md-4">
          <h3>Queue Status</h3>
          {queueStatus && (
            <div className="card">
              <div className="card-body">
                <div className="d-flex justify-content-between mb-3">
                  <div className="text-center">
                    <h4 className="text-primary">{queueStatus.running_jobs}</h4>
                    <small>Running</small>
                  </div>
                  <div className="text-center">
                    <h4 className="text-warning">{queueStatus.queued_jobs}</h4>
                    <small>Queued</small>
                  </div>
                </div>

                {queueStatus.queue.length > 0 && (
                  <>
                    <h6>Queue Order:</h6>
                    <ol className="queue-list">
                      {queueStatus.queue.slice(0, 10).map((item, idx) => (
                        <li key={item.job_id}>
                          <small>
                            {item.job_id.substring(0, 20)}...
                            <span className="badge badge-info ml-1">
                              {item.priority}
                            </span>
                          </small>
                        </li>
                      ))}
                    </ol>
                    {queueStatus.queue.length > 10 && (
                      <small className="text-muted">
                        ...and {queueStatus.queue.length - 10} more
                      </small>
                    )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};


