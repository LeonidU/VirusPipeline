// frontend/src/components/pipeline/FileUploader.tsx
import React, { useRef } from 'react';
import { Upload, FileText, X, Archive } from 'lucide-react';
import { useI18n } from '../../i18n';

interface FileUploaderProps {
  onFileSelect: (file: File) => void;
  file: File | null;
  onRemove: () => void;
  disabled?: boolean;
  label?: string;
  hint?: string;
  acceptedFormats?: string[];
}

const DEFAULT_HINT = '.fastq, .fasta, .fastq.gz, .tar.gz, .zip';

export const FileUploader: React.FC<FileUploaderProps> = ({
  onFileSelect,
  file,
  onRemove,
  disabled = false,
  label,
  hint = DEFAULT_HINT,
  acceptedFormats = [
    '.fasta', '.fastq', '.fa', '.fq',
    '.fasta.gz', '.fastq.gz', '.fa.gz', '.fq.gz',
    '.gz', '.gzip', '.tar.gz', '.tgz', '.zip',
  ],
}) => {
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const resolvedLabel = label ?? t('uploader.defaultLabel');

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    if (disabled) return;
    const droppedFile = e.dataTransfer.files[0];
    if (droppedFile) onFileSelect(droppedFile);
  };

  const handleDragOver = (e: React.DragEvent) => e.preventDefault();

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFile = e.target.files?.[0];
    if (selectedFile) onFileSelect(selectedFile);
  };

  const formatFileSize = (bytes: number): string => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1024 * 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  };

  const isCompressed = (filename: string): boolean => {
    const l = filename.toLowerCase();
    return l.endsWith('.gz') || l.endsWith('.tgz') || l.endsWith('.zip');
  };

  const FileIcon = file && isCompressed(file.name) ? Archive : FileText;

  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-2">{resolvedLabel}</label>
      <div
        className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
          disabled
            ? 'border-gray-200 bg-gray-50'
            : file
              ? 'border-green-400 bg-green-50'
              : 'border-gray-300 hover:border-green-400'
        }`}
        onDrop={handleDrop}
        onDragOver={handleDragOver}
      >
        {!file ? (
          <>
            <Upload className="w-10 h-10 mx-auto text-gray-400 mb-3" />
            <p className="text-gray-600 text-sm mb-1">{t('uploader.dragDrop')}</p>
            <p className="text-gray-400 text-xs mb-3">{hint}</p>
            <input
              ref={fileInputRef}
              type="file"
              accept={acceptedFormats.join(',')}
              onChange={handleFileChange}
              disabled={disabled}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={disabled}
              className={`px-4 py-1.5 text-sm rounded ${
                disabled
                  ? 'bg-gray-200 text-gray-400 cursor-not-allowed'
                  : 'bg-green-600 text-white hover:bg-green-700'
              }`}
            >
              {t('uploader.select')}
            </button>
          </>
        ) : (
          <div className="flex items-center justify-between">
            <div className="flex items-center min-w-0">
              <FileIcon className="w-7 h-7 text-green-600 mr-3 flex-shrink-0" />
              <div className="text-left min-w-0">
                <p className="font-medium text-gray-900 truncate">{file.name}</p>
                <p className="text-xs text-gray-500">{formatFileSize(file.size)}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRemove}
              disabled={disabled}
              className="text-gray-400 hover:text-red-500 transition-colors ml-3 flex-shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
