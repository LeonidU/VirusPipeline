// frontend/src/hooks/useUploadLimits.ts
/**
 * Fetches the server's upload limits once and shares them across components.
 *
 * The source of truth is MAX_UPLOAD_SIZE in the project-root .env; the backend
 * exposes it at GET /pipeline/limits. Nothing in the frontend bundle carries a
 * copy of the number, so changing .env + recreating the containers is enough.
 *
 * Until the request resolves `limits` is null — callers should treat that as
 * "unknown" and skip the size check rather than block the UI (the backend
 * enforces the limit anyway).
 */
import { useEffect, useState } from 'react';
import { getUploadLimits, UploadLimits } from '../services/api';

// Module-level cache: one request per page load, shared by every caller.
let cached: UploadLimits | null = null;
let inflight: Promise<UploadLimits> | null = null;

function loadUploadLimits(): Promise<UploadLimits> {
  if (cached) return Promise.resolve(cached);
  if (!inflight) {
    inflight = getUploadLimits()
      .then((limits) => {
        cached = limits;
        return limits;
      })
      .finally(() => {
        inflight = null;
      });
  }
  return inflight;
}

export interface UseUploadLimits {
  limits: UploadLimits | null;
  error: string | null;
  /** True when the file is larger than the per-file limit (false while limits are unknown). */
  exceedsLimit: (file: File) => boolean;
}

export function useUploadLimits(): UseUploadLimits {
  const [limits, setLimits] = useState<UploadLimits | null>(cached);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadUploadLimits()
      .then((l) => { if (!cancelled) setLimits(l); })
      .catch((e: any) => { if (!cancelled) setError(e?.message || 'Failed to load upload limits'); });
    return () => { cancelled = true; };
  }, []);

  const exceedsLimit = (file: File): boolean =>
    limits !== null && file.size > limits.maxUploadSize;

  return { limits, error, exceedsLimit };
}

export default useUploadLimits;
