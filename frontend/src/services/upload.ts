// frontend/src/services/upload.ts
/**
 * Chunked, resumable upload of one input file.
 *
 * Mirrors the backend API in backend/app/api/v1/endpoints/uploads.py:
 *
 *   POST   /uploads                    {filename, size, content_type} -> {upload_id, chunk_size, total_parts}
 *   PUT    /uploads/{id}/parts/{n}     raw bytes of part n
 *   GET    /uploads/{id}               {received_parts, status, ...}
 *   POST   /uploads/{id}/complete
 *   DELETE /uploads/{id}
 *
 * The browser never holds the file in memory: File.slice() hands each part to
 * the request lazily. Parts go up a few at a time; a failed part is retried
 * with backoff; if the page is reloaded mid-upload, the session id is kept in
 * localStorage so the next attempt for the same file skips the parts that
 * already arrived.
 */
import { AxiosError } from 'axios';
import http from './axiosClient';

export interface UploadProgress {
  /** bytes confirmed or in flight (monotonic within one attempt) */
  loaded: number;
  total: number;
}

export interface UploadOptions {
  onProgress?: (p: UploadProgress) => void;
  signal?: AbortSignal;
  /** parts uploaded concurrently (default 3) */
  concurrency?: number;
  /** attempts per part before giving up (default 5) */
  maxAttempts?: number;
}

export interface UploadSessionInfo {
  upload_id: string;
  chunk_size: number;
  total_parts: number;
}

export interface UploadState {
  upload_id: string;
  filename: string;
  size: number;
  chunk_size: number;
  total_parts: number;
  received_parts: number[];
  received_bytes: number;
  status: 'pending' | 'completed' | 'attached';
}

const RESUME_KEY_PREFIX = 'pandora.upload.';

/** Identifies "the same file" across page loads well enough for resuming. */
function fingerprint(file: File): string {
  return `${RESUME_KEY_PREFIX}${file.name}|${file.size}|${file.lastModified}`;
}

function rememberSession(file: File, uploadId: string) {
  try { localStorage.setItem(fingerprint(file), uploadId); } catch { /* storage unavailable: no resume */ }
}

function forgetSession(file: File) {
  try { localStorage.removeItem(fingerprint(file)); } catch { /* ignore */ }
}

function rememberedSession(file: File): string | null {
  try { return localStorage.getItem(fingerprint(file)); } catch { return null; }
}

export class UploadAborted extends Error {
  constructor() { super('Upload cancelled'); this.name = 'UploadAborted'; }
}

/** Error message from a FastAPI `detail`, or the generic axios message. */
function errorMessage(e: unknown): string {
  const ax = e as AxiosError<any>;
  const detail = ax?.response?.data?.detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) return detail.map((d: any) => d.msg || JSON.stringify(d)).join('; ');
  return (e as Error)?.message || 'Upload failed';
}

/** Retry only what can plausibly succeed on a second try. */
function isRetryable(e: unknown): boolean {
  const ax = e as AxiosError;
  if (ax?.code === 'ERR_CANCELED') return false;
  const status = ax?.response?.status;
  if (status === undefined) return true;                 // network error / timeout
  return status === 408 || status === 429 || status >= 500;
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(new UploadAborted()); }, { once: true });
  });

// ── API calls ───────────────────────────────────────────────────────────────

async function createSession(file: File): Promise<UploadSessionInfo> {
  const r = await http.post('/uploads', {
    filename: file.name,
    size: file.size,
    content_type: file.type || undefined,
  });
  return r.data;
}

export async function getUploadState(uploadId: string): Promise<UploadState | null> {
  try {
    const r = await http.get(`/uploads/${uploadId}`);
    return r.data;
  } catch (e) {
    if ((e as AxiosError)?.response?.status === 404) return null;
    throw e;
  }
}

export async function abortUpload(uploadId: string): Promise<void> {
  try { await http.delete(`/uploads/${uploadId}`); } catch { /* best effort */ }
}

// ── the upload itself ───────────────────────────────────────────────────────

/**
 * Upload `file` and return the completed session's upload_id, ready to be
 * passed to /pipeline/submit. Throws UploadAborted when `signal` fires
 * (the session is deleted on the server), or an Error with the backend's
 * message otherwise.
 */
export async function uploadFileChunked(file: File, opts: UploadOptions = {}): Promise<string> {
  const { onProgress, signal, concurrency = 3, maxAttempts = 5 } = opts;
  const checkAborted = () => { if (signal?.aborted) throw new UploadAborted(); };

  // 1. Session: resume a remembered one if the server still has it pending,
  //    otherwise open a new one (this is where a too-large file gets its 413).
  let session: UploadSessionInfo | null = null;
  let done = new Set<number>();
  const remembered = rememberedSession(file);
  if (remembered) {
    const state = await getUploadState(remembered);
    if (state && state.status === 'pending' && state.size === file.size) {
      session = { upload_id: state.upload_id, chunk_size: state.chunk_size, total_parts: state.total_parts };
      done = new Set(state.received_parts);
    } else {
      forgetSession(file);
    }
  }
  if (!session) {
    try {
      session = await createSession(file);
    } catch (e) {
      // e.g. 413 "File ... is too large" or 400 "Invalid file type": surface the backend's text
      throw new Error(errorMessage(e));
    }
    rememberSession(file, session.upload_id);
  }
  checkAborted();

  const { upload_id, chunk_size, total_parts } = session;
  const partBytes = (n: number) =>
    n < total_parts ? chunk_size : file.size - chunk_size * (total_parts - 1);

  // 2. Progress: confirmed bytes + the live progress of in-flight parts.
  let confirmed = 0;
  for (const n of done) confirmed += partBytes(n);
  const inflight = new Map<number, number>();
  const report = () => {
    if (!onProgress) return;
    let live = 0;
    for (const v of inflight.values()) live += v;
    onProgress({ loaded: Math.min(file.size, confirmed + live), total: file.size });
  };
  report();

  // 3. Parts, `concurrency` at a time, each retried with backoff.
  const queue: number[] = [];
  for (let n = 1; n <= total_parts; n++) if (!done.has(n)) queue.push(n);

  const putPart = async (n: number) => {
    const start = (n - 1) * chunk_size;
    const blob = file.slice(start, start + partBytes(n));
    for (let attempt = 1; ; attempt++) {
      checkAborted();
      try {
        await http.put(`/uploads/${upload_id}/parts/${n}`, blob, {
          headers: { 'Content-Type': 'application/octet-stream' },
          timeout: 0,          // a 64 MB part on a slow link can legitimately take minutes
          signal,
          onUploadProgress: (ev) => { inflight.set(n, ev.loaded); report(); },
        });
        inflight.delete(n);
        confirmed += partBytes(n);
        done.add(n);
        report();
        return;
      } catch (e) {
        inflight.delete(n);
        report();
        if (signal?.aborted || (e as AxiosError)?.code === 'ERR_CANCELED') throw new UploadAborted();
        if (!isRetryable(e) || attempt >= maxAttempts) throw new Error(errorMessage(e));
        await sleep(Math.min(30_000, 1000 * 2 ** (attempt - 1)), signal);
      }
    }
  };

  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, async () => {
    while (queue.length > 0) {
      const n = queue.shift()!;
      await putPart(n);
    }
  });

  try {
    await Promise.all(workers);
    checkAborted();
    // 4. Assemble on the server; it verifies the final size.
    try {
      await http.post(`/uploads/${upload_id}/complete`, null, { timeout: 10 * 60_000, signal });
    } catch (e) {
      if (signal?.aborted || (e as AxiosError)?.code === 'ERR_CANCELED') throw new UploadAborted();
      throw new Error(errorMessage(e));
    }
  } catch (e) {
    if (e instanceof UploadAborted) {
      forgetSession(file);
      await abortUpload(upload_id);
    }
    throw e;
  }

  forgetSession(file);
  onProgress?.({ loaded: file.size, total: file.size });
  return upload_id;
}

export default { uploadFileChunked, getUploadState, abortUpload, UploadAborted };
