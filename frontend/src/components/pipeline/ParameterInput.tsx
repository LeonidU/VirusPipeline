// frontend/src/components/pipeline/ParameterInput.tsx
import React from 'react';
import { PipelineParameters } from '../../types/pipeline';
import { useI18n } from '../../i18n';

interface ParameterInputProps {
  parameters: PipelineParameters;
  onChange: (key: string, value: any) => void;
  disabled?: boolean;
}

const inputClass =
  'w-full border border-gray-300 rounded px-3 py-2 focus:outline-none focus:border-green-500';
const labelClass = 'block text-sm font-medium text-gray-700 mb-1';
const helpClass = 'text-xs text-gray-500 mt-1';

export const ParameterInput: React.FC<ParameterInputProps> = ({
  parameters,
  onChange,
  disabled = false,
}) => {
  const { t } = useI18n();

  return (
    <div className="bg-gray-50 rounded-lg p-4">
      <h3 className="font-medium text-gray-900 mb-3">{t('params.title')}</h3>
      <div className="space-y-3">
        <div>
          <label className={labelClass}>{t('params.quality.label')}</label>
          <input
            type="number"
            value={parameters.qualityThreshold || 30}
            onChange={(e) => onChange('qualityThreshold', parseInt(e.target.value))}
            min="0"
            max="100"
            disabled={disabled}
            className={inputClass}
          />
          <p className={helpClass}>{t('params.quality.help')}</p>
        </div>

        <div>
          <label className={labelClass}>{t('params.coverage.label')}</label>
          <input
            type="number"
            value={parameters.minimumCoverage || 80}
            onChange={(e) => onChange('minimumCoverage', parseInt(e.target.value))}
            min="0"
            max="100"
            disabled={disabled}
            className={inputClass}
          />
          <p className={helpClass}>{t('params.coverage.help')}</p>
        </div>

        <div>
          <label className={labelClass}>{t('params.analysis.label')}</label>
          <select
            value={parameters.analysisType || 'full'}
            onChange={(e) => onChange('analysisType', e.target.value)}
            disabled={disabled}
            className={inputClass}
          >
            <option value="full">{t('params.analysis.full')}</option>
            <option value="quick">{t('params.analysis.quick')}</option>
            <option value="deep">{t('params.analysis.deep')}</option>
          </select>
          <p className={helpClass}>{t('params.analysis.help')}</p>
        </div>

        <div>
          <label className={labelClass}>{t('params.db.label')}</label>
          <select
            value={parameters.referenceDatabase || 'ncbi'}
            onChange={(e) => onChange('referenceDatabase', e.target.value)}
            disabled={disabled}
            className={inputClass}
          >
            <option value="ncbi">{t('params.db.ncbi')}</option>
            <option value="vipr">{t('params.db.vipr')}</option>
            <option value="custom">{t('params.db.custom')}</option>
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
            <span className="text-sm font-medium text-gray-700">{t('params.phylo')}</span>
          </label>
        </div>
      </div>
    </div>
  );
};
