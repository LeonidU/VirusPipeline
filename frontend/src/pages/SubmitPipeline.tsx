// frontend/src/pages/SubmitPipeline.tsx
import React, { useState, useEffect } from 'react';
import { FileUploader } from '../components/pipeline/FileUploader';
import { ParameterInput } from '../components/pipeline/ParameterInput';
import { ProgressBar } from '../components/monitoring/ProgressBar';
import api from '../services/api';
import { getHostGenomes, HostGenome } from '../services/api';
import { validators } from '../services/validation';
import { PipelineParameters } from '../types/pipeline';
import { CheckCircle, AlertTriangle } from 'lucide-react';

interface SubmitPipelineProps {
  setCurrentPage: (page: string) => void;
  setGlobalTaskId: (taskId: string) => void;
}

type ReadMode = 'paired' | 'single';

const SubmitPipeline: React.FC<SubmitPipelineProps> = ({ setCurrentPage, setGlobalTaskId }) => {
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
  const [status, setStatus] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [hostGenomes, setHostGenomes] = useState<HostGenome[]>([]);
  const [selectedHost, setSelectedHost] = useState<string>('');

  useEffect(() => {
    getHostGenomes()
      .then(setHostGenomes)
      .catch(() => setHostGenomes([]));
  }, []);
  // ── Paired-end validation ──────────────────────────────────────────
  const validatePairedFiles = (r1: File | null, r2: File | null): string[] => {
    const errs: string[] = [];
    if (!r1) errs.push('Forward reads (R1) file is required');
    if (!r2) errs.push('Reverse reads (R2) file is required');
    if (r1 && !validators.isValidSequenceFile(r1))
      errs.push('R1 file must be a valid FASTQ/FASTA file');
    if (r2 && !validators.isValidSequenceFile(r2))
      errs.push('R2 file must be a valid FASTQ/FASTA file');

    if (r1 && r2) {
      const n1 = r1.name.toLowerCase();
      const n2 = r2.name.toLowerCase();

      // Check that R1 contains a R1/1 marker and R2 contains R2/2
      const r1Markers = ['_r1', '_1.', '.r1', '_r1.'];
      const r2Markers = ['_r2', '_2.', '.r2', '_r2.'];
      const hasR1 = r1Markers.some(m => n1.includes(m));
      const hasR2 = r2Markers.some(m => n2.includes(m));

      if (!hasR1) errs.push(`R1 file "${r1.name}" should contain _R1 or _1 in its name`);
      if (!hasR2) errs.push(`R2 file "${r2.name}" should contain _R2 or _2 in its name`);

      // Check that the sample prefix matches
      if (hasR1 && hasR2) {
        const stripPair = (name: string) =>
          name.replace(/_r[12]/i, '').replace(/[._]r[12]/i, '').replace(/[._][12]\./, '.');
        if (stripPair(n1) !== stripPair(n2)) {
          errs.push('R1 and R2 files appear to be from different samples');
        }
      }
    }
    return errs;
  };

  const handleR1Select = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors(['R1: Please select a valid FASTQ/FASTA file (.fastq.gz, .fq.gz, etc.)']);
      return;
    }
    setFileR1(file);
    setErrors([]);

    // Auto-suggest R2 filename
    if (!fileR2) {
      const suggestedR2 = file.name
        .replace(/_R1/i, '_R2')
        .replace(/_1\./, '_2.')
        .replace(/\.R1\./i, '.R2.');
      if (suggestedR2 !== file.name) {
        // R2 hint stored but not auto-loaded — user picks their own file
      }
    }
  };

  const handleR2Select = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors(['R2: Please select a valid FASTQ/FASTA file (.fastq.gz, .fq.gz, etc.)']);
      return;
    }
    setFileR2(file);
    setErrors([]);
  };

  const handleSingleSelect = (file: File) => {
    if (!validators.isValidSequenceFile(file)) {
      setErrors(['Please select a valid sequence file (.fastq.gz, .tar.gz, .zip, etc.)']);
      return;
    }
    setSingleFile(file);
    setErrors([]);
  };

  const handleParameterChange = (key: string, value: any) => {
    setParameters(prev => ({ ...prev, [key]: value }));
  };

  const isReady = readMode === 'paired' ? (fileR1 && fileR2) : singleFile;

  const handleSubmit = async () => {
    // Validate
    let validationErrors: string[] = [];

    if (readMode === 'paired') {
      validationErrors = validatePairedFiles(fileR1, fileR2);
    } else {
      if (!singleFile) validationErrors.push('Please select a file');
      else if (!validators.isValidSequenceFile(singleFile))
        validationErrors.push('Invalid file type');
    }

    const paramErrors = validators.validatePipelineParameters(parameters);
    if (paramErrors.length > 0) validationErrors.push(...paramErrors);

    if (validationErrors.length > 0) {
      setErrors(validationErrors);
      return;
    }

    setIsSubmitting(true);
    setStatus('uploading');
    setErrors([]);

    for (let i = 0; i <= 100; i += 10) {
      setProgress(i);
      await new Promise(resolve => setTimeout(resolve, 80));
    }

    try {
      let result;
      if (readMode === 'paired' && fileR1 && fileR2) {
        result = await api.submitPipelinePaired(fileR1, fileR2, parameters);
      } else if (singleFile) {
        result = await api.submitPipeline(singleFile, parameters);
      } else {
        throw new Error('No files selected');
      }

      setTaskId(result.taskId);
      setGlobalTaskId(result.taskId);
      setStatus('submitted');

      setTimeout(() => setCurrentPage('monitor'), 2000);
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
          <h2 className="text-3xl font-bold text-gray-900 mb-6">
            Submit Virus Genome Analysis
          </h2>

          <div className="space-y-6">
            {/* ── Read mode selector ──────────────────────────────── */}
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-3">
                Sequencing Read Type
              </label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => { setReadMode('paired'); setErrors([]); }}
                  className={`p-4 rounded-lg border-2 text-left transition-all ${
                    readMode === 'paired'
                      ? 'border-green-500 bg-green-50 ring-2 ring-green-200'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <p className="font-semibold text-gray-900">Paired-End Reads</p>
                  <p className="text-xs text-gray-500 mt-1">
                    Two files: R1 (forward) + R2 (reverse)
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => { setReadMode('single'); setErrors([]); }}
                  className={`p-4 rounded-lg border-2 text-left transition-all ${
                    readMode === 'single'
                      ? 'border-green-500 bg-green-50 ring-2 ring-green-200'
                      : 'border-gray-200 hover:border-gray-300'
                  }`}
                >
                  <p className="font-semibold text-gray-900">Single / Archive</p>
                  <p className="text-xs text-gray-500 mt-1">
                    One file or .tar.gz / .zip archive
                  </p>
                </button>
              </div>
            </div>

            {/* ── Paired-end upload ───────────────────────────────── */}
            {readMode === 'paired' && (
              <div className="space-y-4">
                <FileUploader
                  label="Forward Reads (R1)"
                  hint="e.g. sample_R1.fastq.gz"
                  onFileSelect={handleR1Select}
                  file={fileR1}
                  onRemove={() => setFileR1(null)}
                  disabled={isSubmitting}
                />
                <FileUploader
                  label="Reverse Reads (R2)"
                  hint="e.g. sample_R2.fastq.gz"
                  onFileSelect={handleR2Select}
                  file={fileR2}
                  onRemove={() => setFileR2(null)}
                  disabled={isSubmitting}
                />
                {fileR1 && fileR2 && validatePairedFiles(fileR1, fileR2).length === 0 && (
                  <div className="flex items-center text-sm text-green-700 bg-green-50 rounded p-2">
                    <CheckCircle className="w-4 h-4 mr-2 flex-shrink-0" />
                    Paired files validated — samples match
                  </div>
                )}
              </div>
            )}

            {/* ── Single file upload ─────────────────────────────── */}
            {readMode === 'single' && (
              <FileUploader
                label="Upload Genome Sequence File"
                hint=".fastq, .fasta, .fastq.gz, .tar.gz, .zip"
                onFileSelect={handleSingleSelect}
                file={singleFile}
                onRemove={() => setSingleFile(null)}
                disabled={isSubmitting}
              />
            )}

            {/* ── Progress ───────────────────────────────────────── */}
            {isSubmitting && (
              <ProgressBar
                progress={progress}
                label={
                  status === 'uploading'
                    ? `Uploading ${readMode === 'paired' ? '2 files' : 'file'}...`
                    : 'Submitting to pipeline...'
                }
              />
            )}

            {/* ── Success ────────────────────────────────────────── */}
            {taskId && (
              <div className="bg-green-50 border border-green-200 rounded-lg p-4">
                <div className="flex items-center">
                  <CheckCircle className="w-5 h-5 text-green-600 mr-2" />
                  <div>
                    <p className="font-medium text-green-900">
                      Pipeline submitted successfully!
                    </p>
                    <p className="text-sm text-green-700">Task ID: {taskId}</p>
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
                    <p className="font-medium text-red-900 mb-1">
                      Please fix the following:
                    </p>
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
                Host Genome Removal <span className="text-gray-400 font-normal">(optional)</span>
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
                <option value="">None — skip host removal</option>
                {hostGenomes.map((h) => (
                  <option key={h.id} value={h.id} disabled={!h.ready}>
                    {h.ready ? h.name : `${h.name} (add a FASTA to enable)`}
                  </option>
                ))}
              </select>
              <p className="text-xs text-gray-500 mt-1">
                {hostGenomes.length === 0
                  ? 'No host indexes found. Add bowtie2 indexes to the server\u2019s host/ folder to enable this.'
                  : 'Reads aligning to the selected host are removed before assembly.'}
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
                ? 'Processing...'
                : readMode === 'paired'
                  ? 'Submit Paired-End Pipeline'
                  : 'Submit Pipeline'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default SubmitPipeline;
