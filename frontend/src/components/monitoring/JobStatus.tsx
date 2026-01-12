import React from 'react';
import { Clock, Loader2, CheckCircle, AlertCircle, XCircle } from 'lucide-react';
import { JobStatus as JobStatusType } from '../../types/job';

interface JobStatusProps {
  status: JobStatusType;
  message: string;
  progress: number;
}

export const JobStatus: React.FC<JobStatusProps> = ({ status, message, progress }) => {
  const getStatusColor = (status: JobStatusType) => {
    switch (status) {
      case 'queued': return 'text-yellow-600 bg-yellow-50';
      case 'processing': return 'text-blue-600 bg-blue-50';
      case 'completed': return 'text-green-600 bg-green-50';
      case 'error': return 'text-red-600 bg-red-50';
      case 'cancelled': return 'text-gray-600 bg-gray-50';
      default: return 'text-gray-600 bg-gray-50';
    }
  };

  const getStatusIcon = (status: JobStatusType) => {
    switch (status) {
      case 'queued': return <Clock className="w-6 h-6" />;
      case 'processing': return <Loader2 className="w-6 h-6 animate-spin" />;
      case 'completed': return <CheckCircle className="w-6 h-6" />;
      case 'error': return <AlertCircle className="w-6 h-6" />;
      case 'cancelled': return <XCircle className="w-6 h-6" />;
      default: return <Clock className="w-6 h-6" />;
    }
  };

  const colorClasses = getStatusColor(status);
  const bgColor = colorClasses.split(' ')[1];
  const textColor = colorClasses.split(' ')[0];

  return (
    <div className={`rounded-lg p-4 ${bgColor}`}>
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-3">
          <div className={textColor}>
            {getStatusIcon(status)}
          </div>
          <div>
            <p className="font-semibold text-gray-900">
              Status: {status.charAt(0).toUpperCase() + status.slice(1)}
            </p>
            <p className="text-sm text-gray-600">{message}</p>
          </div>
        </div>
        <div className="text-right">
          <p className="text-2xl font-bold text-gray-900">{progress}%</p>
          <p className="text-xs text-gray-500">Complete</p>
        </div>
      </div>
    </div>
  );
};