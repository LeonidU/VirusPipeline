// frontend/src/components/monitoring/JobHistory.tsx
import React from 'react';
import { Job } from '../../types/job';
import { formatDistanceToNow } from '../../utils/formatters';

interface JobHistoryProps {
  jobs: Job[];
  onSelectJob: (job: Job) => void;
}

export const JobHistory: React.FC<JobHistoryProps> = ({ jobs, onSelectJob }) => {
  const getStatusBadge = (status: Job['status']) => {
    const statusClasses = {
      queued: 'bg-yellow-100 text-yellow-800',
      processing: 'bg-blue-100 text-blue-800',
      completed: 'bg-green-100 text-green-800',
      error: 'bg-red-100 text-red-800',
      cancelled: 'bg-gray-100 text-gray-800'
    };

    return statusClasses[status] || 'bg-gray-100 text-gray-800';
  };

  return (
    <div className="bg-white rounded-lg shadow overflow-hidden">
      <div className="px-6 py-4 border-b border-gray-200">
        <h3 className="text-lg font-semibold text-gray-900">Job History</h3>
      </div>
      <div className="divide-y divide-gray-200">
        {jobs.map((job) => (
          <div
            key={job.taskId}
            onClick={() => onSelectJob(job)}
            className="px-6 py-4 hover:bg-gray-50 cursor-pointer transition-colors"
          >
            <div className="flex items-center justify-between">
              <div>
                <p className="font-medium text-gray-900">{job.taskId}</p>
                <p className="text-sm text-gray-500">
                  {job.startTime && formatDistanceToNow(job.startTime)}
                </p>
              </div>
              <span className={`px-2 py-1 text-xs font-semibold rounded-full ${getStatusBadge(job.status)}`}>
                {job.status}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
