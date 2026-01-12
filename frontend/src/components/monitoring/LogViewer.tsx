// frontend/src/components/monitoring/LogViewer.tsx
import React, { useEffect, useRef } from 'react';

interface LogViewerProps {
  logs: string[];
  autoScroll?: boolean;
}

export const LogViewer: React.FC<LogViewerProps> = ({ logs, autoScroll = true }) => {
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (autoScroll) {
      logsEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll]);

  return (
    <div className="bg-gray-900 rounded-lg p-4">
      <div className="font-mono text-sm text-green-400 space-y-1 max-h-96 overflow-y-auto">
        {logs.map((log, index) => (
          <div key={index} className="whitespace-pre-wrap">
            <span className="text-gray-500">[{new Date().toLocaleTimeString()}]</span> {log}
          </div>
        ))}
        <div ref={logsEndRef} />
      </div>
    </div>
  );
};
