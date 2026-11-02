// frontend/src/report/types.ts
// Data model of the downloadable HTML report.
//
// A report is ONE self-contained HTML file: the React bundle built from
// report.html plus a <script type="application/json" id="pandora-report-data">
// block holding a ReportData object. The browser-side part (taxonomy, coverage,
// host removal) is what the Results page already shows; the server-side part
// (tiers, variants, findings, LLM analysis, provenance) comes from
// POST /api/v1/reports/{bucket}/{folder} — see backend/app/services/report/.

import type { VeraPipelineResults } from '../utils/veraResults';

export type ReportLang = 'en' | 'ru' | 'zh';

export type Tier = 'HIGH' | 'MEDIUM' | 'NOVEL' | 'LOW' | 'UNCLASSIFIED';
export const TIERS: Tier[] = ['HIGH', 'MEDIUM', 'NOVEL', 'LOW', 'UNCLASSIFIED'];

export type DivergenceClass =
  | 'same_strain'
  | 'variant'
  | 'divergent_lineage'
  | 'highly_divergent'
  | 'insufficient_data';

// ---------------------------------------------------------------- job / provenance

export interface ReportJob {
  job_id?: string;
  pipeline_type?: string;
  pipeline_name?: string;
  pipeline_version?: string;
  status?: string;
  submitted_by?: string;
  created_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  execution_time_seconds?: number | null;
  parameters?: Record<string, unknown>;
  input_files?: string[];
  samples?: string[];
}

export interface ReportGeneration {
  generated_at: string;
  language: ReportLang;
  model: string | null;
  llm_endpoint_host: string | null;
  prompt_version: string;
  input_sha256: string | null;
  tier_rule_version: string;
}

// ---------------------------------------------------------------- tiers

export interface TierContig {
  contig: string;
  tier: Tier;
  nuc_taxid?: string | null;
  nuc_rank?: string | null;
  nuc_name?: string | null;
  prot_taxid?: string | null;
  prot_rank?: string | null;
  prot_name?: string | null;
  prot_conclusion?: string | null; // clean / mixed / unstable lineage (from *_selected.tsv)
}

export interface TiersBlock {
  rule_version: string;
  per_sample: Record<string, {
    counts: Record<Tier, number>;
    n_scope?: number;              // viral-candidate contigs that were tiered
    n_assembled?: number | null;   // all assembled contigs (UNCLASSIFIED = n_assembled − classified)
    contigs: TierContig[];
  }>;
}

// ---------------------------------------------------------------- variants

export interface VariantCall {
  sample?: string;
  reference: string;
  taxon_name?: string | null;
  pos: number;
  ref: string;
  alt: string;
  type: 'SNV' | 'MNV' | 'INS' | 'DEL' | string;
  class: 'consensus' | 'minor' | string;
  af: number | null;
  depth: number | null;
  alt_depth?: number | null;
  ref_fwd?: number | null;
  ref_rev?: number | null;
  alt_fwd?: number | null;
  alt_rev?: number | null;
  homopolymer?: number | null;
  caller_qual?: number | null;
  caller_filter?: string | null;
  filter?: string | null; // "PASS" or ";"-joined reasons
  // Reserved for CDS annotation (needs GenBank references in the pipeline):
  gene?: string | null;
  effect?: string | null;
  aa_change?: string | null;
}

export interface ReferenceSummary {
  reference: string;
  reference_description?: string;
  taxid?: string | number | null;
  taxon_name?: string | null;
  lineage?: string | null;
  ref_length?: number | null;
  n_contigs?: number | null;
  contig_aln_bp?: number | null;
  contig_fident?: number | null;
  collapsed_refs?: string;
  mapped_reads?: number | null;
  breadth_pct?: number | null;
  mean_depth?: number | null;
  mean_mapq?: number | null;
  callable_bases?: number | null;
  callable_pct?: number | null;
  n_consensus_snv?: number | null;
  n_consensus_indel?: number | null;
  n_minor_snv?: number | null;
  n_minor_indel?: number | null;
  consensus_snv_per_kb?: number | null;
  minor_snv_per_kb?: number | null;
  consensus_identity_est?: number | null;
  max_minor_af?: number | null;
  mean_minor_af?: number | null;
  status?: 'ok' | 'low_coverage' | 'no_reads' | string;
  variants?: Partial<VariantCall>[];
  variants_not_shown?: number;
}

export interface VariantSample {
  sample: string;
  n_variants_total?: number | null;
  n_variants_pass?: number | null;
  references: ReferenceSummary[];
  calls: VariantCall[];
}

export interface VariantsBlock {
  available: boolean;
  caller: 'lofreq' | 'ivar' | string | null;
  platform: string | null;
  thresholds: Record<string, number>;
  definitions: Record<string, string>;
  samples: VariantSample[];
  files?: string[];
}

// ---------------------------------------------------------------- findings (rule-based)

export interface ReferenceFinding {
  sample?: string;
  reference: string;
  taxon_name?: string | null;
  divergence_class: DivergenceClass;
  flags: string[];
  hotspots: { start: number; end: number; n_variants: number }[];
  metrics: Record<string, number | string | null>;
}

export interface ToolEvidence {
  count: number;       // what the tool classified to the taxon (clade count)
  percentage: number;  // of that tool's own denominator — not comparable across tools
  unit: 'reads' | 'contigs' | 'ORFs' | string;
}

export interface TopVirus {
  sample?: string;
  virus_name?: string;
  taxid?: number | string | null;
  rank?: string;
  confidence?: number;
  num_tools_detected?: number;
  tools?: string[];
  evidence?: Record<string, ToolEvidence>; // kraken2 / mmseqs2_nucleotide / mmseqs2_protein
}

export interface FindingsBlock {
  thresholds: Record<string, number>;
  per_reference: ReferenceFinding[];
  divergence_class_counts: Partial<Record<DivergenceClass, number>>;
  global_flags: string[];
  top_viruses: TopVirus[];
}

// ---------------------------------------------------------------- LLM analysis

export interface LlmVirus {
  name: string;
  reference: string | null;
  divergence_class: DivergenceClass | null;
  assessment: string;
  evidence: string[];
}

export interface LlmFinding {
  text: string;
  evidence: string[];
  confidence: 'high' | 'medium' | 'low' | null;
}

export interface LlmAnalysis {
  summary: string;
  viruses: LlmVirus[];
  key_findings: LlmFinding[];
  caveats: string[];
  suggested_followup: string[];
}

// ---------------------------------------------------------------- server payload

// Field names as written by pipelines/wf-vera/parse_vera_results.py::contig_stats
export interface AssemblyStats {
  num_contigs?: number;
  total_bases?: number;
  n50?: number;
  longest?: number;
  shortest?: number;
  mean_length?: number;
  [k: string]: unknown;
}

export interface ReportServerPayload {
  job: ReportJob;
  platform: { name: string; api_name?: string; api_version?: string };
  tools_run: string[];
  // 'archive' = re-parsed from wf_vera_results.tar.gz with vera_parse; 'results.json' = stored file
  results_source?: 'archive' | 'results.json' | string;
  // Re-parsed results.json (ORF-level protein LCA and raw Kraken2 reports stripped)
  results_json?: Record<string, unknown> | null;
  assembly: Record<string, AssemblyStats>;
  execution_trace: Record<string, string>[];
  tiers: TiersBlock;
  variants: VariantsBlock;
  findings: FindingsBlock;
  analysis: LlmAnalysis | null;
  analysis_error: string | null;
  generation: ReportGeneration;
}

// ---------------------------------------------------------------- the whole report

export interface ReportData extends ReportServerPayload {
  schema_version: 1;
  // What the Results page had on screen when the report was made.
  results: VeraPipelineResults;
  // Raw results.json of wf-vera (for the virus list and anything not parsed above).
  results_json: Record<string, unknown> | null;
  source: { bucket: string; folder: string; lca_path?: string | null };
}

declare global {
  interface Window {
    __PANDORA_REPORT__?: ReportData;
  }
}
