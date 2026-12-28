---
name: harforge-reverse-api
description: Convert local Chrome DevTools HAR captures, cURL commands, or fetch() calls into typed TypeScript clients, Python httpx clients, OpenAPI 3.1 specs, and MCP tool definitions offline using HarForge.
version: 1.0.0
license: MIT
---

# HarForge Reverse API Skill

Use this skill when a user provides a `.har` network capture, a Chrome DevTools "Copy as cURL" command, or a `fetch()` snippet and wants a clean, typed API client, an OpenAPI 3.1 spec, or MCP tool schemas.

## Workflow

1. **Sanitize auth headers by default**: Always pass `--strip-auth` when generating public specs or committing generated clients so `Authorization`, `Cookie`, and `X-API-Key` values are never hardcoded.
2. **Generate target outputs with the zero-dependency CLI**:
   - Typed TypeScript client:
     `node cli/harforge.mjs capture.har --format ts --strip-auth > client.ts`
   - Typed Python `httpx` client:
     `node cli/harforge.mjs capture.har --format py --strip-auth > client.py`
   - OpenAPI 3.1 specification:
     `node cli/harforge.mjs capture.har --format openapi --strip-auth > openapi.json`
   - MCP (Model Context Protocol) tool definitions:
     `node cli/harforge.mjs capture.har --format mcp --strip-auth > mcp-tools.json`
3. **Verify generated code**:
   - Confirm parameterized paths (`/items/{id}`) match expected resource IDs.
   - Check inferred types and schemas for optional or nullable fields across multiple captured responses.
   - Replace default `baseUrl` / `base_url` values or auth header wiring with the target project's environment variables.
