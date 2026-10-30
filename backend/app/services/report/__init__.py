"""
Per-job HTML report: the server side.

The browser already holds the parsed results (taxonomy, coverage, host removal);
this package adds what the browser cannot produce on its own and returns it as one
JSON payload (see `builder.build_report_payload`):

  tiers      per-contig consensus tiers from the nucleotide + protein LCA signals
  variants   the variant-calling tables under variants/ (summary, all calls)
  findings   rule-based divergence classes and QC flags (no LLM involved)
  analysis   the LLM interpretation, as strict JSON, grounded in `findings`
  generation provenance: model, prompt version, input hash, language

The frontend merges this payload with its own data and injects everything into the
self-contained report template (frontend/report.html).
"""
