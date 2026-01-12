// frontend/src/pages/SubmitPipeline.tsx
import React, { useState } from 'react';
import { PipelineForm } from '../components/pipeline/PipelineForm';
import { FileUploader } from '../components/pipeline/FileUploader';
import { ParameterInput } from '../components/pipeline/ParameterInput';
import { ProgressBar } from '../components/monitoring/ProgressBar';
import api from '../services/api';
import { validators } from '../services/validation';
import { PipelineParameters } from '../types/pipeline';
import { CheckCircle } from 'lucide-react';

interface SubmitPipelineProps {
  setCurrentPage: (page: string) => void;
  setGlobalTaskId: (taskId: string) => void;
}

const SubmitPipeline: React.FC<SubmitPipelineProps> = ({ setCurrentPage, setGlobalTaskId }) => {
  const [file, setFile] = useState<File | null>(null);
  const [parameters, setParameters] = useState<PipelineParameters>({
    qualityThreshold: 30,
    minimumCoverage: 80,
    analysisType: 'full',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [status, setStatus] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);

  const handleFileSelect = (selectedFile: File) => {
    if (validators.isValidSequenceFile(selectedFile)) {
      setFile(selectedFile);
      setErrors([]);
    } else {
      setErrors(['Please select a valid FASTA or FASTQ file']);
    }
  };

  const handleParameterChange = (key: string, value: any) => {
    setParameters(prev => ({ ...prev, [key]: value }));
  };

  const handleSubmit = async () => {
    if (!file) {
      setErrors(['Please select a file first']);
      return;
    }

    const validationErrors = validators.validatePipelineParameters(parameters);
    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }

    setIsSubmitting(true);
    setStatus('uploading');
    setErrors([]);
    
    // Simulate file upload progress
    for (let i = 0; i <= 100; i += 10) {
      setProgress(i);
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    try {
      const result = await api.submitPipeline(file, parameters);
      setTaskId(result.taskId);
      setGlobalTaskId(result.taskId);
      setStatus('submitted');
      
      // Redirect to monitoring page after 2 seconds
      setTimeout(() => {
        setCurrentPage('monitor');
      }, 2000);
    } catch (error: any) {
      setStatus('error');
      setErrors([error.message || 'Submission failed']);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-12">
      <div className="max-w-3xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-6">Submit Virus Genome Analysis</h2>
          
          <div className="space-y-6">
            <FileUploader
              onFileSelect={handleFileSelect}
              file={file}
              onRemove={() => setFile(null)}
              disabled={isSubmitting}
            />

            {isSubmitting && (
              <ProgressBar
                progress={progress}
                label={status === 'uploading' ? 'Uploading file...' : 'Submitting to pipeline...'}
              />
            )}

            {taskId && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <div className="flex items-center">
                  <CheckCircle className="w-5 h-5 text-green-600 mr-2" />
                  <div>
                    <p className="font-medium text-green-900">Pipeline submitted successfully!</p>
                    <p className="text-sm text-green-700">Task ID: {taskId}</p>
                  </div>
                </div>
              </div>
            )}

            {errors.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                <p className="font-medium text-red-900 mb-2">Please fix the following errors:</p>
                <ul className="list-disc list-inside text-sm text-red-700">
                  {errors.map((error, index) => (
                    <li key={index}>{error}</li>
                  ))}
                </ul>
              </div>
            )}

            <ParameterInput
              parameters={parameters}
              onChange={handleParameterChange}
              disabled={isSubmitting}
            />

            <button
              onClick={handleSubmit}
              disabled={!file || isSubmitting}
              className={`w-full py-3 px-4 rounded font-medium transition-colors ${
                !file || isSubmitting
                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  : 'bg-green-600 text-white hover:bg-green-700'
              }`}
            >
              {isSubmitting ? 'Processing...' : 'Submit Pipeline'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SubmitPipeline;