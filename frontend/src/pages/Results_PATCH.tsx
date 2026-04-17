// ============================================================
// PATCH for frontend/src/pages/Results.tsx
// Apply these changes to add wf-vera results.json support
// ============================================================

// ── CHANGE 1: Update FolderInfo interface ──────────────────────────
// Find this:
//   interface FolderInfo {
//     name: string;
//     path: string;
//     has_report: boolean;
//     has_lca: boolean;
//     size?: number;
//     last_modified?: string;
//   }
//
// Replace with:

interface FolderInfo {
  name: string;
  path: string;
  has_report: boolean;
  has_lca: boolean;
  has_results_json: boolean;
  file_count: number;
  size?: number;
  last_modified?: string;
}


// ── CHANGE 2: Add this converter function ──────────────────────────
// Add it after the existing calculateSummary function and before
// the API_BASE_URL section.

/**
 * Convert wf-vera results.json into the KrakenReportEntry[] and
 * LcaEntry[] format that the visualization components expect.
 */
function parseWfVeraResults(data: any): {
  krakenReport: KrakenReportEntry[];
  lcaResults: LcaEntry[];
} {
  const krakenReport: KrakenReportEntry[] = [];
  const lcaResults: LcaEntry[] = [];

  // ── Extract Kraken2 report entries ───────────────────────────
  const k2reports = data.kraken2?.reports || {};
  for (const sampleEntries of Object.values(k2reports) as any[][]) {
    for (const entry of sampleEntries) {
      if (entry.parse_error) continue;
      krakenReport.push({
        percentage: entry.percentage ?? 0,
        cladeCounts: entry.reads_clade ?? 0,
        taxonCounts: entry.reads_taxon ?? 0,
        rank: mapRankCode(entry.rank ?? ''),
        taxId: entry.taxid ?? 0,
        name: entry.name ?? 'Unknown',
        depth: rankToDepth(entry.rank ?? ''),
      });
    }
  }

  // If no Kraken2 reports, try MMseqs2 nucleotide reports (same format)
  if (krakenReport.length === 0) {
    const mmReports = data.mmseqs2_nucleotide?.reports || {};
    for (const sampleEntries of Object.values(mmReports) as any[][]) {
      for (const entry of sampleEntries) {
        if (entry.parse_error) continue;
        krakenReport.push({
          percentage: entry.percentage ?? 0,
          cladeCounts: entry.reads_clade ?? 0,
          taxonCounts: entry.reads_taxon ?? 0,
          rank: mapRankCode(entry.rank ?? ''),
          taxId: entry.taxid ?? 0,
          name: entry.name ?? 'Unknown',
          depth: rankToDepth(entry.rank ?? ''),
        });
      }
    }
  }

  // ── Extract LCA entries from Kraken2 LCA summaries ───────────
  const k2lca = data.kraken2?.lca_summaries || {};
  for (const [sample, summary] of Object.entries(k2lca) as [string, any][]) {
    if (summary.parse_error) continue;
    // Create an LCA entry per top taxid
    const topTaxids = summary.top_taxids || {};
    for (const [taxid, count] of Object.entries(topTaxids)) {
      lcaResults.push({
        sequenceId: `${sample}_taxid_${taxid}`,
        taxId: parseInt(taxid),
        rank: '',
        taxonName: `TaxID ${taxid}`,
        lineage: `${count} reads`,
      });
    }
  }

  // Also try mmseqs2 LCA entries
  const mmLca = data.mmseqs2_nucleotide?.lca || {};
  for (const sampleEntries of Object.values(mmLca) as any[][]) {
    for (const entry of sampleEntries) {
      if (entry.parse_error) continue;
      lcaResults.push({
        sequenceId: entry.query ?? '',
        taxId: parseInt(entry.taxid ?? '0'),
        rank: entry.rank ?? '',
        taxonName: entry.name ?? `TaxID ${entry.taxid}`,
        lineage: '',
      });
    }
  }

  return { krakenReport, lcaResults };
}

/** Map single-letter Kraken2 rank codes to full names */
function mapRankCode(code: string): string {
  const map: Record<string, string> = {
    'U': 'unclassified', 'R': 'root', 'D': 'domain', 'K': 'kingdom',
    'P': 'phylum', 'C': 'class', 'O': 'order', 'F': 'family',
    'G': 'genus', 'S': 'species', 'S1': 'subspecies', 'S2': 'strain',
    '-': 'no rank',
  };
  return map[code] || code.toLowerCase() || 'no rank';
}

/** Estimate tree depth from rank code */
function rankToDepth(code: string): number {
  const depths: Record<string, number> = {
    'U': 0, 'R': 0, 'D': 1, 'K': 2, 'P': 3, 'C': 4,
    'O': 5, 'F': 6, 'G': 7, 'S': 8, 'S1': 9, 'S2': 10,
  };
  return depths[code] ?? 6;
}


// ── CHANGE 3: Update MinioFolderSelector folder rendering ──────────
// In the folder list rendering, add a badge for wf-vera results.
// Find the line:
//   {folder.has_report && <span className="text-green-600 mr-2">✓ Report</span>}
//   {folder.has_lca && <span className="text-blue-600">✓ LCA</span>}
//   {!folder.has_report && !folder.has_lca && <span className="text-gray-400">No results</span>}
//
// Replace with:

//   {folder.has_results_json && <span className="text-purple-600 mr-2">✓ wf-vera</span>}
//   {folder.has_report && <span className="text-green-600 mr-2">✓ Report</span>}
//   {folder.has_lca && <span className="text-blue-600 mr-2">✓ LCA</span>}
//   {!folder.has_results_json && !folder.has_report && !folder.has_lca && (
//     <span className="text-gray-400">No results</span>
//   )}


// ── CHANGE 4: Update handleFolderSelect to handle both formats ─────
// Replace the entire handleFolderSelect callback with this:

const handleFolderSelect = useCallback(async (bucket: string, folder: string) => {
  setLoading(true);
  setError(null);
  
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/v1/storage/vera-results/${bucket}/${folder}`
    );
    
    if (!response.ok) {
      const errorData = await response.json();
      throw new Error(errorData.detail || 'Failed to fetch results');
    }
    
    const data = await response.json();
    
    let krakenReport: KrakenReportEntry[] = [];
    let lcaResults: LcaEntry[] = [];
    
    if (data.format === 'wf-vera' && data.results_json) {
      // ── New wf-vera format ─────────────────────────────────
      const parsed = parseWfVeraResults(data.results_json);
      krakenReport = parsed.krakenReport;
      lcaResults = parsed.lcaResults;
    } else {
      // ── Legacy format ──────────────────────────────────────
      if (data.report_content) {
        krakenReport = parseKrakenReport(data.report_content);
      }
      if (data.lca_content) {
        lcaResults = parseLcaResults(data.lca_content);
      }
    }
    
    if (krakenReport.length === 0 && lcaResults.length === 0) {
      throw new Error('No valid data found in the selected folder');
    }
    
    const taxonomyTree = buildTaxonomyTree(krakenReport);
    const summary = calculateSummary(krakenReport, lcaResults);
    
    setResults({
      krakenReport,
      lcaResults,
      taxonomyTree,
      summary
    });
    
    setCurrentFolder({ bucket, folder });
    
  } catch (err: any) {
    setError(err.message || 'Failed to load results');
    setResults(null);
  } finally {
    setLoading(false);
  }
}, []);


// ── CHANGE 5: Update "No Folders" message ──────────────────────────
// Find:
//   <p className="text-sm mt-1">Results should contain sample1_report and sample1_lca.tsv files</p>
// Replace with:
//   <p className="text-sm mt-1">Run a pipeline first — results will appear here automatically</p>
