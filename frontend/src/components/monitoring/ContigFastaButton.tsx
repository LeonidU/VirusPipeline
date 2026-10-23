// frontend/src/components/monitoring/ContigFastaButton.tsx
// "Copy as FASTA" for a row of the LCA table: fetches the contig from the job's
// stored assembly (POST /api/v1/storage/contig-sequences/{bucket}/{folder}) and
// puts a FASTA record on the clipboard. ORF rows (..._frame=1_begin=..._end=...)
// copy their whole parent contig.
import React, { useState } from 'react';
import { Dna, Check, Loader2, AlertCircle } from 'lucide-react';
import type { LcaEntry } from './LcaResultsTable';

export interface ContigSource {
  bucket: string;
  folder: string;
  /** LCA file the table was built from — tells the backend which sample's assembly to use. */
  hint?: string;
}

export interface ContigRecord {
  id: string;
  sample: string;
  sequence: string;
}

const API_BASE_URL =
  (typeof import.meta !== 'undefined' && (import.meta as any).env?.VITE_API_URL) || '';

const FASTA_WIDTH = 60;

// Fetched contigs, per job; repeated copies (and other ORFs of the same contig) are instant.
const cache = new Map<string, ContigRecord>();
const cacheKey = (s: ContigSource, id: string) => `${s.bucket}/${s.folder}/${id}`;

/** Contig an LCA sequence id belongs to (same rule as parse_mmseqs_proteins_taxonomy.py). */
export const contigIdOf = (sequenceId: string): string => sequenceId.split('_frame')[0];

/** Kraken2 summary rows (`<sample>_taxid_<n>`) are not sequences. */
export const hasContig = (sequenceId: string): boolean =>
  sequenceId.length > 0 && !/_taxid_\d+$/.test(sequenceId);

export async function fetchContigs(
  source: ContigSource,
  ids: string[],
): Promise<Map<string, ContigRecord>> {
  const out = new Map<string, ContigRecord>();
  const todo: string[] = [];
  for (const id of Array.from(new Set(ids))) {
    const hit = cache.get(cacheKey(source, id));
    if (hit) out.set(id, hit);
    else todo.push(id);
  }
  if (todo.length === 0) return out;

  const url =
    `${API_BASE_URL}/api/v1/storage/contig-sequences/` +
    `${encodeURIComponent(source.bucket)}/${encodeURIComponent(source.folder)}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: todo, hint: source.hint ?? null }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(typeof err.detail === 'string' ? err.detail : `HTTP ${res.status}`);
  }
  const data = await res.json();
  for (const [id, rec] of Object.entries(data.records ?? {}) as [string, ContigRecord][]) {
    cache.set(cacheKey(source, id), rec);
    out.set(id, rec);
  }
  return out;
}

/** `>NODE_3_length_5771_cov_3.98 sample=S1 taxid=12059 Enterovirus A` + wrapped sequence. */
export function toFasta(rec: ContigRecord, entry?: LcaEntry): string {
  const header = [rec.id, `sample=${rec.sample}`];
  if (entry && entry.taxId !== 0) {
    header.push(`taxid=${entry.taxId}`);
    if (entry.taxonName) header.push(entry.taxonName);
  }
  const lines = [`>${header.join(' ')}`];
  for (let i = 0; i < rec.sequence.length; i += FASTA_WIDTH) {
    lines.push(rec.sequence.slice(i, i + FASTA_WIDTH));
  }
  return lines.join('\n') + '\n';
}

type State = 'idle' | 'loading' | 'done' | 'error';

export const ContigFastaButton: React.FC<{ source: ContigSource; entry: LcaEntry }> = ({
  source,
  entry,
}) => {
  const [state, setState] = useState<State>('idle');
  const [error, setError] = useState('');
  const contigId = contigIdOf(entry.sequenceId);

  const flash = (s: State, ms: number) => {
    setState(s);
    setTimeout(() => setState('idle'), ms);
  };

  const buildText = async (): Promise<string> => {
    const rec = (await fetchContigs(source, [contigId])).get(contigId);
    if (!rec) throw new Error(`Contig ${contigId} not found in the stored assembly`);
    return toFasta(rec, entry);
  };

  const handleCopy = async () => {
    if (state === 'loading') return;
    setState('loading');
    try {
      const cached = cache.get(cacheKey(source, contigId));
      if (cached) {
        await navigator.clipboard.writeText(toFasta(cached, entry));
      } else {
        try {
          // Safari only accepts clipboard writes started inside the click handler,
          // so hand it a pending blob instead of awaiting the fetch first.
          const blob = buildText().then((t) => new Blob([t], { type: 'text/plain' }));
          await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
        } catch {
          // No promise-based ClipboardItem (or the fetch failed): plain path;
          // a real fetch error is thrown again here and reported below.
          await navigator.clipboard.writeText(await buildText());
        }
      }
      flash('done', 2000);
    } catch (e: any) {
      setError(e?.message || 'Copy failed');
      flash('error', 4000);
    }
  };

  const title =
    state === 'error'
      ? error
      : entry.sequenceId !== contigId
      ? `Copy contig ${contigId} as FASTA`
      : 'Copy contig as FASTA';

  return (
    <button
      onClick={handleCopy}
      disabled={state === 'loading'}
      className="p-1 text-gray-400 hover:text-gray-600 transition-colors"
      title={title}
    >
      {state === 'loading' && <Loader2 className="w-4 h-4 animate-spin" />}
      {state === 'done' && <Check className="w-4 h-4 text-green-500" />}
      {state === 'error' && <AlertCircle className="w-4 h-4 text-red-500" />}
      {state === 'idle' && <Dna className="w-4 h-4" />}
    </button>
  );
};

export default ContigFastaButton;
