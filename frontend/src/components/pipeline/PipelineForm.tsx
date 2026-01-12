// frontend/src/components/pipeline/PipelineForm.tsx
import React, { useState, useEffect } from 'react';
import { useWebSocket } from '../../hooks/useWebSocket';
import { submitPipeline, getPipelineTypes } from '../../services/api';
import { PipelineType, JobSubmission } from '../../types/pipeline';

interface PipelineFormProps {
  onSubmitSuccess?: (jobId: string) => void;
}

export const PipelineForm: React.FC<PipelineFormProps> = ({ onSubmitSuccess }) => {
  const [pipelineTypes, setPipelineTypes] = useState<PipelineType[]>([]);
  const [selectedType, setSelectedType] = useState<string>('');
  const [inputData, setInputData] = useState<string>('{}');
  const [parameters, setParameters] = useState<string>('{}');
  const [priority, setPriority] = useState<string>('normal');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadPipelineTypes();
  }, []);

  const loadPipelineTypes = async () => {
    try {
      const types = await getPipelineTypes();
      setPipelineTypes(types);
      if (types.length > 0) {
        setSelectedType(types[0].type);
      }
    } catch (err) {
      setError('Failed to load pipeline types');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      const submission: JobSubmission = {
        pipeline_type: selectedType,
        input_data: JSON.parse(inputData),
        parameters: JSON.parse(parameters),
        priority,
      };

      const result = await submitPipeline(submission);
      
      if (onSubmitSuccess) {
        onSubmitSuccess(result.job_id);
      }

      // Reset form
      setInputData('{}');
      setParameters('{}');
      setPriority('normal');
      
      alert(`Job submitted successfully! Job ID: ${result.job_id}`);
    } catch (err: any) {
      setError(err.message || 'Failed to submit pipeline');
    } finally {
      setIsSubmitting(false);
    }
  };

  const selectedPipelineType = pipelineTypes.find(p => p.type === selectedType);

  return (
    <div className="pipeline-form">
      <h2>Submit Pipeline Job</h2>
      
      {error && (
        <div className="alert alert-danger" role="alert">
          {error}
        </div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label htmlFor="pipeline-type">Pipeline Type</label>
          <select
            id="pipeline-type"
            className="form-control"
            value={selectedType}
            onChange={(e) => setSelectedType(e.target.value)}
            disabled={isSubmitting}
          >
            {pipelineTypes.map(type => (
              <option key={type.type} value={type.type}>
                {type.name} (v{type.version})
              </option>
            ))}
          </select>
          {selectedPipelineType && (
            <small className="form-text text-muted">
              {selectedPipelineType.description}
              <br />
              Max concurrent jobs: {selectedPipelineType.max_concurrent_jobs}
            </small>
          )}
        </div>

        <div className="form-group">
          <label htmlFor="priority">Priority</label>
          <select
            id="priority"
            className="form-control"
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
            disabled={isSubmitting}
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
            <option value="critical">Critical</option>
          </select>
        </div>

        <div className="form-group">
          <label htmlFor="input-data">Input Data (JSON)</label>
          <textarea
            id="input-data"
            className="form-control"
            rows={4}
            value={inputData}
            onChange={(e) => setInputData(e.target.value)}
            disabled={isSubmitting}
            placeholder='{"source_file": "data.csv"}'
          />
        </div>

        <div className="form-group">
          <label htmlFor="parameters">Parameters (JSON)</label>
          <textarea
            id="parameters"
            className="form-control"
            rows={4}
            value={parameters}
            onChange={(e) => setParameters(e.target.value)}
            disabled={isSubmitting}
            placeholder='{"processing_steps": ["clean", "transform"]}'
          />
        </div>

        <button
          type="submit"
          className="btn btn-primary"
          disabled={isSubmitting || !selectedType}
        >
          {isSubmitting ? 'Submitting...' : 'Submit Job'}
        </button>
      </form>
    </div>
  );
};
