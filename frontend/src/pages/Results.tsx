// frontend/src/pages/Results.tsx
import React, { useState } from 'react';
import { VirusTable } from '../components/monitoring/VirusTable';
import { PhylogeneticTree } from '../components/monitoring/PhylogeneticTree';
import api from '../services/api';
import { validators } from '../services/validation';
import { GetResultsResponse } from '../types/api';
import { Loader2, Download } from 'lucide-react';

const Results: React.FC = () => {
  const [taskId, setTaskId] = useState('');
  const [results, setResults] = useState<GetResultsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'table' | 'tree'>('table');
  const [error, setError] = useState<string | null>(null);

  const fetchResults = async () => {
    if (!taskId) return;

    if (!validators.validateTaskId(taskId)) {
      setError('Invalid task ID format');
      return;
    }
    
    setLoading(true);
    setError(null);
    try {
      const data = await api.getResults(taskId);
      setResults(data);
    } catch (error: any) {
      setError(error.message || 'Failed to fetch results');
    } finally {
      setLoading(false);
    }
  };

  const handleDownload = async (format: 'csv' | 'json' | 'pdf') => {
    if (!taskId || !results) return;

    try {
      const blob = await api.downloadResults(taskId, format);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `results-${taskId}.${format}`;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (error) {
      console.error('Download failed:', error);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-12">
      <div className="max-w-6xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-6">Analysis Results</h2>
          
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                Enter Task ID to View Results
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
                  onClick={fetchResults}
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
                    'Load Results'
                  )}
                </button>
              </div>
              {error && (
                <p className="mt-2 text-sm text-red-600">{error}</p>
              )}
            </div>

            {results && (
              <>
                <div className="border-b border-gray-200">
                  <nav className="flex space-x-8">
                    <button
                      onClick={() => setActiveTab('table')}
                      className={`py-2 px-1 border-b-2 font-medium text-sm transition-colors ${
                        activeTab === 'table'
                          ? 'border-green-600 text-green-600'
                          : 'border-transparent text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      Species Table
                    </button>
                    <button
                      onClick={() => setActiveTab('tree')}
                      className={`py-2 px-1 border-b-2 font-medium text-sm transition-colors ${
                        activeTab === 'tree'
                          ? 'border-green-600 text-green-600'
                          : 'border-transparent text-gray-500 hover:text-gray-700'
                      }`}
                    >
                      Phylogenetic Tree
                    </button>
                  </nav>
                </div>

                {activeTab === 'table' && <VirusTable viruses={results.viruses} />}
                {activeTab === 'tree' && <PhylogeneticTree data={results.phylogeneticData} />}

                <div className="flex justify-end space-x-4 pt-4 border-t">
                  <button
                    onClick={() => handleDownload('csv')}
                    className="flex items-center px-4 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Export CSV
                  </button>
                  <button
                    onClick={() => handleDownload('json')}
                    className="flex items-center px-4 py-2 border border-gray-300 rounded text-gray-700 hover:bg-gray-50"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Export JSON
                  </button>
                  <button
                    onClick={() => handleDownload('pdf')}
                    className="flex items-center px-4 py-2 bg-green-600 text-white rounded hover:bg-green-700"
                  >
                    <Download className="w-4 h-4 mr-2" />
                    Download Full Report
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Results;
