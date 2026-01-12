// frontend/src/pages/JobMonitoring.tsx
import React, { useState, useEffect } from 'react';
import { JobStatus } from '../components/monitoring/JobStatus';
import { ProgressBar } from '../components/monitoring/ProgressBar';
import api from '../services/api';
import websocket from '../services/websocket';
import { validators } from '../services/validation';
import { TaskStatusResponse } from '../types/api';
import { Search, Loader2 } from 'lucide-react';

interface JobMonitoringProps {
  globalTaskId?: string;
}

const JobMonitoring: React.FC<JobMonitoringProps> = ({ globalTaskId }) => {
  const [taskId, setTaskId] = useState(globalTaskId || '');
  const [taskStatus, setTaskStatus] = useState<TaskStatusResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (globalTaskId) {
      setTaskId(globalTaskId);
      checkStatus(globalTaskId);
    }
  }, [globalTaskId]);

  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (polling && taskStatus && taskStatus.status !== 'completed') {
      interval = setInterval(() => {
        checkStatus(taskId);
      }, 2000);
    }
    return () => clearInterval(interval);
  }, [polling, taskStatus, taskId]);

  useEffect(() => {
    // Setup WebSocket connection for real-time updates
    if (taskId && validators.validateTaskId(taskId)) {
      websocket.connect(taskId);
      websocket.on('status_update', handleStatusUpdate);
      websocket.on('progress_update', handleProgressUpdate);

      return () => {
        websocket.off('status_update', handleStatusUpdate);
        websocket.off('progress_update', handleProgressUpdate);
        websocket.disconnect();
      };
    }
  }, [taskId]);

  const handleStatusUpdate = (data: any) => {
    setTaskStatus(prev => prev ? { ...prev, ...data } : data);
  };

  const handleProgressUpdate = (data: any) => {
    setTaskStatus(prev => prev ? { ...prev, progress: data.progress } : null);
  };

  const checkStatus = async (id: string) => {
    if (!id) return;

    if (!validators.validateTaskId(id)) {
      setError('Invalid task ID format');
      return;
    }
    
    setLoading(true);
    setError(null);
    try {
      const status = await api.getTaskStatus(id);
      setTaskStatus(status);
      setPolling(true);
    } catch (error: any) {
      setError(error.message || 'Failed to fetch task status');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-12">
      <div className="max-w-3xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-6">Task Monitoring</h2>
          
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Enter Task ID
              </label>
              <div className="flex space-x-2">
                <input
                  type="text"
                  value={taskId}
                  onChange={(e) => setTaskId(e.target.value.toUpperCase())}
                  placeholder="e.g., TASK-ABC123XYZ"
                  className="flex-1 border border-gray-300 rounded px-4 py-2 focus:border-green-500 focus:outline-none"
                />
                <button
                  onClick={() => checkStatus(taskId)}
                  disabled={!taskId || loading}
                  className={`px-6 py-2 rounded font-medium transition-colors ${
                    !taskId || loading
                      ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                      : 'bg-green-600 text-white hover:bg-green-700'
                  }`}
                >
                  {loading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : (
                    <Search className="w-5 h-5" />
                  )}
                </button>
              </div>
              {error && (
                <p className="mt-2 text-sm text-red-600">{error}</p>
              )}
            </div>

            {taskStatus && (
              <>
                <JobStatus
                  status={taskStatus.status}
                  message={taskStatus.message}
                  progress={taskStatus.progress}
                />
                
                <div className="bg-gray-50 rounded-lg p-4">
                  <h3 className="font-medium text-gray-900 mb-3">Progress Details</h3>
                  <ProgressBar
                    progress={taskStatus.progress}
                    label="Overall Progress"
                  />
                  
                  {taskStatus.status === 'processing' && taskStatus.sequencesProcessed && (
                    <div className="mt-4 grid grid-cols-3 gap-4 text-sm">
                      <div>
                        <p className="text-gray-500">Stage</p>
                        <p className="font-medium">{taskStatus.stage || 'Processing'}</p>
                      </div>
                      <div>
                        <p className="text-gray-500">Sequences Processed</p>
                        <p className="font-medium">
                          {taskStatus.sequencesProcessed} / {taskStatus.totalSequences || '?'}
                        </p>
                      </div>
                      <div>
                        <p className="text-gray-500">Time Elapsed</p>
                        <p className="font-medium">
                          {taskStatus.timeElapsed ? `${Math.floor(taskStatus.timeElapsed / 60)}m ${taskStatus.timeElapsed % 60}s` : 'N/A'}
                        </p>
                      </div>
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default JobMonitoring;