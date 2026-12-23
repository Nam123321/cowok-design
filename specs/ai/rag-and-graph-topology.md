---
id: "spoke:rag-and-graph-topology"
title: "Tenant-Scoped FTS5 RAG & Context Compiler Topology"
type: "spoke"
hub: "AI_AND_AGENTS.md"
status: "ACTIVE"
defines_anchors:
  - "[@spoke:rag-and-graph-topology]"
summary: "Local SQLite FTS5 RAG over .cowok-design/inputs/*, 3-zone skill router, and IDPI untrusted data framing"
applies_when: "Working on document retrieval, skill discovery, or context slicing"
tags: ["rag", "fts5", "context-compiler", "idpi"]
links_to:
  - "[@hub:AI]"
---
# RAG & Graph Topology (`[@spoke:rag-and-graph-topology]`)

- **Tenant-Scoped FTS5 RAG (`V57 project_input_chunks`):** Indexes project-local `.cowok-design/inputs/*` chunks with strict tenant/project scoping and lexical BM25 fallback (zero mandatory external vector server).
- **3-Zone `CachePreservingSkillRouter` (`crates/context-compiler`):** `<15ms` deterministic + semantic routing over `UnifiedSkillCatalog` (24 `design-craft` runtime skills + 24 lessons + `host-skills` + SQLite `ACTIVE`/`LEARN` cards).
- **CJK-Safe Tokenization:** Preserves CJK queries without stripping characters (`EPIC-18` Wave 2).
- **IDPI Untrusted Content Framing:** All retrieved input chunks, planned `cowok_web_research` outputs, planned `cowok_workspace_files` snippets, and external MCP results are wrapped in `<untrusted_data label="..." nonce="...">...</untrusted_data>`.
