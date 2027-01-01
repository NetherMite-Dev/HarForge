# HarForge

[![GitHub Stars](https://img.shields.io/github/stars/NetherMite-Dev/HarForge?style=for-the-badge&color=0ea5e9)](https://github.com/NetherMite-Dev/HarForge/stargazers)
[![Live App](https://img.shields.io/badge/Live_Demo-GitHub_Pages-0ea5e9?style=for-the-badge&logo=githubpages)](https://nethermite-dev.github.io/HarForge/)
[![Zero Dependencies](https://img.shields.io/badge/Zero_Dependencies-Offline_HTML_%2B_Node_CLI-10b981?style=for-the-badge)](https://github.com/NetherMite-Dev/HarForge)
[![AI Agent Skill](https://img.shields.io/badge/AI_Agent-SKILL.md-64748b?style=for-the-badge)](SKILL.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=for-the-badge)](LICENSE)

> 100% offline reverse-API workbench and zero-dependency Node.js CLI. Turn Chrome DevTools HAR captures, cURL commands, or `fetch()` calls into typed TypeScript SDKs, Python `httpx` clients, OpenAPI 3.1 JSON specs, and MCP tool schemas.

## Why it exists

Inspecting undocumented web APIs in Chrome DevTools usually means exporting a `.har` file or copying a `cURL` command, then hand-writing TypeScript types, `httpx` wrappers, OpenAPI 3.1 JSON, or Model Context Protocol (MCP) tool schemas. Uploading `.har` captures to third-party converters risks leaking session cookies and bearer tokens. **HarForge** runs locally in your browser or terminal with no network calls, strips auth headers, filters static assets, and generates client code offline.

```mermaid
flowchart LR
    A[HAR 1.2 / cURL / fetch Snippet] --> B[HarForge Local Parser]
    B --> C[Static Asset Filter & Path Parameterizer]
    C --> D[JSON Schema & Type Inferrer]
    C --> E[Auth & Cookie Header Scrubber]
    D --> F[TypeScript SDK]
    D --> G[Python httpx Client]
    D --> H[OpenAPI 3.1 Spec]
    D --> I[MCP Tool Definitions]
```

## Features

| Capability | Details |
| --- | --- |
| **Multi-format parser** | Auto-detects Chrome DevTools HAR 1.2 JSON, `curl` commands (`-X`, `--url`, `-H`, `-b`/`--cookie`, `-d`, `--data-raw`, `$'...'`), and browser `fetch()` snippets |
| **Endpoint cleanup & filtering** | Drops static asset extensions (`.js`, `.css`, `.png`, `.svg`, `.woff2`, media, PDFs), disambiguates repeated path IDs (`{id}`, `{id2}`, `{uuid}`, `{objectId}`), merges duplicate HAR calls, and supports live search + All/None selection in the browser |
| **Schema inference** | Infers nested TypeScript types and JSON Schema definitions from captured request and response bodies |
| **4 code generators** | Exports typed TypeScript `fetch` clients, Python `httpx` clients, OpenAPI 3.1 JSON specs, and MCP `tools` JSON schemas |
| **Privacy scrubber** | Optionally strips `Authorization`, `Cookie`, `Set-Cookie`, and `X-API-Key` headers (including cURL `-b`/`--cookie` flags) before export |
| **Offline browser + Node CLI** | Single self-contained `index.html` (zero CDNs) plus `cli/harforge.mjs` for terminal and CI pipelines |

## Quick start

### 1. Browser workbench (zero build, zero CDN)

Open **[https://nethermite-dev.github.io/HarForge/](https://nethermite-dev.github.io/HarForge/)** or run locally:

```bash
git clone https://github.com/NetherMite-Dev/HarForge.git
cd HarForge
# Open index.html directly in any browser, or:
python3 -m http.server 8080
```

### 2. Zero-dependency Node.js CLI

```bash
# Generate a typed TypeScript client from a Chrome HAR capture
node cli/harforge.mjs capture.har --format ts --strip-auth --out client.ts

# Generate MCP tool definitions for Claude Code, Cursor, or Gemini CLI
node cli/harforge.mjs capture.har --format mcp --strip-auth > mcp-tools.json

# Convert a copied cURL command from stdin to an OpenAPI 3.1 spec
pbpaste | node cli/harforge.mjs --format openapi --strip-auth > openapi.json

# Generate a Python httpx client
node cli/harforge.mjs capture.har --format py --strip-auth --out client.py

# List discovered endpoints or filter to a specific API prefix before generating
node cli/harforge.mjs capture.har --list
node cli/harforge.mjs capture.har --filter /v1/orders --format ts --strip-auth --out orders.ts
```

## Tests

```bash
npm run check
npm test
```

## Keyboard shortcuts

- `Ctrl / Cmd + Shift + C`: Copy active generated output
- `Ctrl / Cmd + K`: Clear input capture
- `ArrowLeft / ArrowRight`: Switch between output format tabs

## License

MIT © 2026 [NetherMite-Dev](https://github.com/NetherMite-Dev)
