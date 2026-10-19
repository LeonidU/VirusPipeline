// frontend/src/pages/SubmitPipeline.tsx
import React, { useState, useEffect, useRef } from 'react';
import { FileUploader } from '../components/pipeline/FileUploader';
import { ParameterInput } from '../components/pipeline/ParameterInput';
import { ProgressBar } from '../components/monitoring/ProgressBar';
import api from '../services/api';
import { getHostGenomes, HostGenome } from '../services/api';
import { validators } from '../services/validation';
import { useUploadLimits } from '../hooks/useUploadLimits';
import { formatBytes } from '../utils/helpers';
import { UploadAborted } from '../services/upload';
import { PipelineParameters } from '../types/pipeline';
import { CheckCircle, AlertTriangle } from 'lucide-react';
import { useI18n } from '../i18n';

interface SubmitPipelineProps {
  setCurrentPage: (page: string) => void;
  setGlobalTaskId: (taskId: string) => void;
}

type ReadMode = 'paired' | 'single';

const SubmitPipeline: React.FC<SubmitPipelineProps> = ({ setCurrentPage, setGlobalTaskId }) => {
  const { t } = useI18n();
  // Per-file size limit from the server (MAX_UPLOAD_SIZE in the root .env).
  const { limits, exceedsLimit } = useUploadLimits();

  const [readMode, setReadMode] = useState<ReadMode>('paired');
  const [fileR1, setFileR1] = useState<File | null>(null);
  const [fileR2, setFileR2] = useState<File | null>(null);
  const [singleFile, setSingleFile] = useState<File | null>(null);
  const [parameters, setParameters] = useState<PipelineParameters>({
    qualityThreshold: 30,
    minimumCoverage: 80,
    analysisType: 'full',
    pipeline_type: 'virus_annotation',
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const [uploaded, setUploaded] = useState<{ loaded: number; total: number } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  // Lets the Cancel button stop an upload in flight (the server-side session is dropped too).
  const abortRef = useRef<AbortController | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [hostGenomes, setHostGenomes] = useState<HostGenome[]>([]);
  const [selectedHost, setSelectedHost] = useState<string>('');

  useEffect(() => {
    getHostGenomes()
      .then(setHostGenomes)
      .catch(() => setHostGenomes([]));
  }, []);

  // ── File size (limit comes from the server; null while loading) ─────
  const tooLargeError = (file: File): string =>
    t('submit.err.tooLarge', {
      name: file.name,
      size: formatBytes(file.size, 1),
      max: limits?.maxUploadSizeHuman ?? '',
    });

  // ── Paired-end validation ──────────────────────────────────────────
  const validatePairedFiles = (r1: File | null, r2: File | null): string[] => {
    const errs: string[] = [];
    if (!r1) errs.push(t('submit.err.r1Required'));
    if (!r2) errs.push(t('submit.err.r2Required'));
    if (r1 && !validators.isValidSequenceFile(r1)) errs.push(t('submit.err.r1Invalid'));
    if (r2 && !validators.isValidSequenceFile(r2)) errs.push(t('submit.err.r2Invalid'));
    if (r1 && exceedsLimit(r1)) errs.push(tooLargeError(r1));
    if (r2 && exceedsLimit(r2)) errs.push(tooLargeError(r2));

    if (r1 && r2) {
      const n1 = r1.name.toLowerCase();
      const n2 = r2.name.toLowerCase();

      // Check that R1 contains a R1/1 marker and R2 contains R2/2
      const r1Markers = ['_r1', '_1.', '.r1', '_r1.'];
      const r2Markers = ['_r2', '_2.', '.r2', '_r2.'];
      const hasR1 = r1Markers.some((m) => n1.includes(m));
      const hasR2 = r2Markers.some((m) => n2.includes(m));

      if (!hasR1) errs.push(t('submit.err.r1Marker', { name: r1.name }));
      if (!hasR2) errs.push(t('submit.err.r2Marker', { name: r2.name }));

      // Check that the sample prefix matches
      if (hasR1 && hasR2) {
        const stripPair = (name: string) =>
          name.replace(/_r[12]/i, '').replace(/[._]r[12]/i, '').replace(/[._][12]\./, '.');
        if (stripPair(n1) !== stripPair(n2)) {
          errs.push(t('submit.err.sampleMismatch'));
        }
      }
    }
    return errs;
  };

  const handleR1Select = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors([t('submit.err.r1Select')]);
      return;
    }
    if (exceedsLimit(file)) {
      setErrors([tooLargeError(file)]);
      return;
    }
    setFileR1(file);
    setErrors([]);
  };

  const handleR2Select = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors([t('submit.err.r2Select')]);
      return;
    }
    if (exceedsLimit(file)) {
      setErrors([tooLargeError(file)]);
      return;
    }
    setFileR2(file);
    setErrors([]);
  };

  const handleSingleSelect = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors([t('submit.err.singleSelect')]);
      return;
    }
    if (exceedsLimit(file)) {
      setErrors([tooLargeError(file)]);
      return;
    }
    setSingleFile(file);
    setErrors([]);
  };

  const handleParameterChange = (key: string, value: any) => {
    setParameters((prev) => ({ ...prev, [key]: value }));
  };

  const isReady = readMode === 'paired' ? fileR1 && fileR2 : singleFile;

  const handleSubmit = async () => {
    // Validate
    let validationErrors: string[] = [];

    if (readMode === 'paired') {
      validationErrors = validatePairedFiles(fileR1, fileR2);
    } else {
      if (!singleFile) validationErrors.push(t('submit.err.noFile'));
      else if (!validators.isValidSequenceFile(singleFile))
        validationErrors.push(t('submit.err.invalidType'));
      else if (exceedsLimit(singleFile)) validationErrors.push(tooLargeError(singleFile));
    }

    // validators.* messages come from services/validation and stay English.
    const paramErrors = validators.validatePipelineParameters(parameters);
    if (paramErrors.length > 0) validationErrors.push(...paramErrors);

    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }

    setIsSubmitting(true);
    setStatus('uploading');
    setErrors([]);
    setProgress(0);
    setUploaded(null);

    const controller = new AbortController();
    abortRef.current = controller;
    const uploadOpts = {
      signal: controller.signal,
      onProgress: (p: { loaded: number; total: number }) => {
        setUploaded(p);
        setProgress(p.total > 0 ? Math.round((p.loaded / p.total) * 100) : 0);
        if (p.loaded >= p.total) setStatus('submitting');
      },
    };

    try {
      let result;
      if (readMode === 'paired' && fileR1 && fileR2) {
        result = await api.submitPipelinePaired(fileR1, fileR2, parameters, uploadOpts);
      } else if (singleFile) {
        result = await api.submitPipeline(singleFile, parameters, uploadOpts);
      } else {
        throw new Error(t('submit.err.noFiles'));
      }

      setTaskId(result.taskId);
      setGlobalTaskId(result.taskId);
      setStatus('submitted');

      setTimeout(() => setCurrentPage('monitor'), 2000);
    } catch (error: any) {
      if (error instanceof UploadAborted) {
        setStatus(null);
        setErrors([]);
      } else {
        setStatus('error');
        // Backend `detail` passes through as-is (English by design).
        setErrors([error.message || t('submit.err.failed')]);
      }
    } finally {
      abortRef.current = null;
      setIsSubmitting(false);
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const modeButtonClass = (active: boolean) =>
    `p-4 rounded-lg border-2 text-left transition-all ${
      active
        ? 'border-green-500 bg-green-50 ring-2 ring-green-200'
        : 'border-gray-200 hover:border-gray-300'
    }`;

  return (
    <div className="min-h-screen bg-gradient-to-br from-green-50 to-green-100 py-12">
      <div className="max-w-3xl mx-auto px-4">
        <div className="bg-white rounded-lg shadow-lg p-8">
          <h2 className="text-3xl font-bold text-gray-900 mb-6">{t('submit.title')}</h2>

          <div className="space-y-6">
            {/* ── Read mode selector ──────────────────────────────── */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-3">
                {t('submit.readType')}
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => { setReadMode('paired'); setErrors([]); }}
                  className={modeButtonClass(readMode === 'paired')}
                >
                  <p className="font-semibold text-gray-900">{t('submit.paired.title')}</p>
                  <p className="text-xs text-gray-500 mt-1">{t('submit.paired.text')}</p>
                </button>
                <button
                  type="button"
                  onClick={() => { setReadMode('single'); setErrors([]); }}
                  className={modeButtonClass(readMode === 'single')}
                >
                  <p className="font-semibold text-gray-900">{t('submit.single.title')}</p>
                  <p className="text-xs text-gray-500 mt-1">{t('submit.single.text')}</p>
                </button>
              </div>
              {limits && (
                <p className="text-xs text-gray-500 mt-2">
                  {t('submit.maxSize', { max: limits.maxUploadSizeHuman })}
                </p>
              )}
            </div>

            {/* ── Paired-end upload ───────────────────────────────── */}
            {readMode === 'paired' && (
              <div className="space-y-4">
                <FileUploader
                  label={t('submit.r1.label')}
                  hint={t('submit.r1.hint')}
                  onFileSelect={handleR1Select}
                  file={fileR1}
                  onRemove={() => setFileR1(null)}
                  disabled={isSubmitting}
                />
                <FileUploader
                  label={t('submit.r2.label')}
                  hint={t('submit.r2.hint')}
                  onFileSelect={handleR2Select}
                  file={fileR2}
                  onRemove={() => setFileR2(null)}
                  disabled={isSubmitting}
                />
                {fileR1 && fileR2 && validatePairedFiles(fileR1, fileR2).length === 0 && (
                  <div className="flex items-center text-sm text-green-700 bg-green-50 rounded p-2">
                    <CheckCircle className="w-4 h-4 mr-2 flex-shrink-0" />
                    {t('submit.pairedValidated')}
                  </div>
                )}
              </div>
            )}

            {/* ── Single file upload ─────────────────────────────── */}
            {readMode === 'single' && (
              <FileUploader
                onFileSelect={handleSingleSelect}
                file={singleFile}
                onRemove={() => setSingleFile(null)}
                disabled={isSubmitting}
              />
            )}

            {/* ── Progress ───────────────────────────────────────── */}
            {isSubmitting && (
              <div className="space-y-2">
                <ProgressBar
                  progress={progress}
                  label={
                    status === 'uploading'
                      ? t('submit.uploading', {
                          what: t(readMode === 'paired' ? 'submit.uploading.twoFiles' : 'submit.uploading.oneFile'),
                        })
                      : t('submit.submitting')
                  }
                />
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>
                    {uploaded
                      ? t('submit.uploadedBytes', {
                          loaded: formatBytes(uploaded.loaded, 1),
                          total: formatBytes(uploaded.total, 1),
                        })
                      : ''}
                  </span>
                  {status === 'uploading' && (
                    <button
                      type="button"
                      onClick={handleCancel}
                      className="text-red-600 hover:text-red-700 underline"
                    >
                      {t('submit.cancelUpload')}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* ── Success ────────────────────────────────────────── */}
            {taskId && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <div className="flex items-center">
                  <CheckCircle className="w-5 h-5 text-green-600 mr-2" />
                  <div>
                    <p className="font-medium text-green-900">{t('submit.success')}</p>
                    <p className="text-sm text-green-700">{t('submit.taskId', { id: taskId })}</p>
                  </div>
                </div>
              </div>
            )}

            {/* ── Errors ─────────────────────────────────────────── */}
            {errors.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-lg p-4">
                <div className="flex items-start">
                  <AlertTriangle className="w-5 h-5 text-red-500 mr-2 mt-0.5 flex-shrink-0" />
                  <div>
                    <p className="font-medium text-red-900 mb-1">{t('submit.fixFollowing')}</p>
                    <ul className="list-disc list-inside text-sm text-red-700 space-y-0.5">
                      {errors.map((error, i) => (
                        <li key={i}>{error}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}

            {/* ── Host genome removal (optional) ─────────────────── */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('submit.host.label')}{' '}
                <span className="text-gray-400 font-normal">{t('submit.host.optional')}</span>
              </label>
              <select
                value={selectedHost}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedHost(id);
                  const g = hostGenomes.find((h) => h.id === id);
                  if (g && g.ready) {
                    handleParameterChange('host_index', g.host_index);
                    handleParameterChange('host_fasta', g.host_fasta);
                  } else {
                    handleParameterChange('host_index', '');
                    handleParameterChange('host_fasta', '');
                  }
                }}
                disabled={isSubmitting}
                className="w-full border border-gray-300 rounded px-3 py-2 text-sm focus:outline-none focus:border-green-500 disabled:bg-gray-100"
              >
                <option value="">{t('submit.host.none')}</option>
                {hostGenomes.map((h) => (
                  <option key={h.id} value={h.id} disabled={!h.ready}>
                    {h.ready ? h.name : t('submit.host.notReady', { name: h.name })}
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-500 mt-1">
                {hostGenomes.length === 0 ? t('submit.host.noIndexes') : t('submit.host.help')}
              </p>
            </div>

            {/* ── Parameters ─────────────────────────────────────── */}
            <ParameterInput
              parameters={parameters}
              onChange={handleParameterChange}
              disabled={isSubmitting}
            />

            {/* ── Submit ──────────────────────────────────────────── */}
            <button
              onClick={handleSubmit}
              disabled={!isReady || isSubmitting}
              className={`w-full py-3 px-4 rounded font-medium transition-colors ${
                !isReady || isSubmitting
                  ? 'bg-gray-300 text-gray-500 cursor-not-allowed'
                  : 'bg-green-600 text-white hover:bg-green-700'
              }`}
            >
              {isSubmitting
                ? t('submit.btn.processing')
                : readMode === 'paired'
                  ? t('submit.btn.paired')
                  : t('submit.btn.single')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SubmitPipeline;
