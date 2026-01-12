// frontend/src/components/pipeline/ParameterInput.tsx
import React from 'react';
import { PipelineParameters } from '../../types/pipeline';

interface ParameterInputProps {
  parameters: PipelineParameters;
  onChange: (key: string, value: any) => void;
  disabled?: boolean;
}

export const ParameterInput: React.FC<ParameterInputProps> = ({
  parameters,
  onChange,
  disabled = false
}) => {
  return (
    <div className="bg-gray-50 rounded-lg p-4">
      <h3 className="font-medium text-gray-900 mb-3">Pipeline Parameters</h3>
      <div className="space-y-3">
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Quality Score Threshold
          </label>
          <input
            type="number"
            value={parameters.qualityThreshold || 30}
            onChange={(e) => onChange('qualityThreshold', parseInt(e.target.value))}
            min="0"
            max="100"
            disabled={disabled}
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:border-green-500"
          />
          <p className="text-xs text-gray-500 mt-1">
            Minimum quality score for sequence reads (0-100)
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Minimum Coverage
          </label>
          <input
            type="number"
            value={parameters.minimumCoverage || 80}
            onChange={(e) => onChange('minimumCoverage', parseInt(e.target.value))}
            min="0"
            max="100"
            disabled={disabled}
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:border-green-500"
          />
          <p className="text-xs text-gray-500 mt-1">
            Minimum genome coverage percentage required
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Analysis Type
          </label>
          <select
            value={parameters.analysisType || 'full'}
            onChange={(e) => onChange('analysisType', e.target.value)}
            disabled={disabled}
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:border-green-500"
          >
            <option value="full">Full Analysis</option>
            <option value="quick">Quick Scan</option>
            <option value="deep">Deep Sequencing</option>
          </select>
          <p className="text-xs text-gray-500 mt-1">
            Choose the depth of analysis to perform
          </p>
        </div>

        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">
            Reference Database
          </label>
          <select
            value={parameters.referenceDatabase || 'ncbi'}
            onChange={(e) => onChange('referenceDatabase', e.target.value)}
            disabled={disabled}
            className="w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:border-green-500"
          >
            <option value="ncbi">NCBI Virus Database</option>
            <option value="vipr">ViPR Database</option>
            <option value="custom">Custom Database</option>
          </select>
        </div>

        <div>
          <label className="flex items-center space-x-2">
            <input
              type="checkbox"
              checked={parameters.enablePhylogenetic || false}
              onChange={(e) => onChange('enablePhylogenetic', e.target.checked)}
              disabled={disabled}
              className="rounded border-gray-300 text-green-600 focus:ring-green-500"
            />
            <span className="text-sm font-medium text-gray-700">
              Generate Phylogenetic Tree
            </span>
          </label>
        </div>
      </div>
    </div>
  );
};
