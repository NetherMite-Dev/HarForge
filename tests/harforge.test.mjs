import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  normalizePath,
  parseCurl,
  parseFetch,
  parseInput,
  generateTs,
  generatePy,
  generateOpenApi,
  generateMcp
} from '../cli/harforge.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'cli', 'harforge.mjs');
const HTML = path.join(ROOT, 'index.html');

const SAMPLE_HAR = JSON.stringify({
  log: {
    version: '1.2',
    entries: [
      {
        request: {
          method: 'GET',
          url: 'https://api.shop.example/v1/orgs/10/users/20?role=admin',
          headers: [
            { name: 'Accept', value: 'application/json' },
            { name: 'Authorization', value: 'Bearer demo-token' }
          ]
        },
        response: {
          status: 200,
          content: { text: JSON.stringify({ id: 20, role: 'admin' }) }
        }
      },
      {
        request: {
          method: 'GET',
          url: 'https://api.shop.example/v1/orgs/11/users/21?active=true',
          headers: [{ name: 'Cookie', value: 'sid=abc' }]
        },
        response: { status: 200, content: { text: '' } }
      },
      {
        request: {
          method: 'GET',
          url: 'https://api.shop.example/v1/products?limit=10',
          headers: []
        },
        response: {
          status: 200,
          content: { text: JSON.stringify({ items: [{ sku: 'A1', price: 19.5 }] }) }
        }
      },
      {
        request: {
          method: 'GET',
          url: 'https://cdn.shop.example/static/app.bundle.js',
          headers: []
        },
        response: { status: 200, content: { text: '' } }
      }
    ]
  }
});

test('HAR parsing filters static assets, scrubs auth headers, disambiguates IDs, and merges duplicates', () => {
  assert.equal(normalizePath('/orgs/10/users/20', true), '/orgs/{id}/users/{id2}');
  const res = parseInput(SAMPLE_HAR, { stripAuth: true });
  assert.equal(res.filteredStatic, 1);
  assert.equal(res.scrubbedHeaders, 2);
  assert.equal(res.endpoints.length, 2);

  const orgUsers = res.endpoints[0];
  assert.equal(orgUsers.path, '/v1/orgs/{id}/users/{id2}');
  assert.deepEqual(orgUsers.pathParams, ['id', 'id2']);
  assert.deepEqual(orgUsers.queryParams.map((q) => q.name), ['role', 'active']);
  assert.deepEqual(orgUsers.responseBody, { id: 20, role: 'admin' });
});

test('cURL and fetch() parsers handle flags, cookies, ANSI-C quoting, and JSON bodies', () => {
  const curl = `curl -X POST --url 'https://api.demo.example/v1/items' -b 'sid=123' -H 'Content-Type: application/json' --data-raw $'{"name":"Board","qty":2}'`;
  const curlEntries = parseCurl(curl);
  assert.equal(curlEntries.length, 1);
  assert.equal(curlEntries[0].method, 'POST');
  assert.deepEqual(curlEntries[0].requestBody, { name: 'Board', qty: 2 });
  assert.ok(curlEntries[0].headers.some((h) => h.name === 'Cookie'));

  const fetchSnippet = `fetch("https://api.demo.example/v1/alerts/42", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "X-API-Key": "demo-key" },
    body: JSON.stringify({ enabled: true })
  });`;
  const fetchEntries = parseFetch(fetchSnippet);
  assert.equal(fetchEntries.length, 1);
  assert.equal(fetchEntries[0].method, 'PATCH');
  assert.deepEqual(fetchEntries[0].requestBody, { enabled: true });
});

test('generators emit valid TypeScript, Python httpx, OpenAPI 3.1, and MCP tools', () => {
  const { endpoints } = parseInput(SAMPLE_HAR, { stripAuth: true });

  const ts = generateTs(endpoints);
  assert.match(ts, /async getV1Products\(params: \{ query\?: \{ limit\?: string \} \} = \{\}\)/);
  assert.match(ts, /id: string \| number; id2: string \| number/);

  const py = generatePy(endpoints);
  assert.match(py, /def get_v1_orgs_by_id_users_by_id2\(self, id: str, id2: str, params: dict\[str, str\] \| None = None\)/);

  const openapi = JSON.parse(generateOpenApi(endpoints));
  assert.equal(openapi.openapi, '3.1.0');
  assert.ok(openapi.paths['/v1/orgs/{id}/users/{id2}'].get);

  const mcp = JSON.parse(generateMcp(endpoints));
  assert.equal(mcp.tools.length, 2);
  assert.deepEqual(mcp.tools[0].inputSchema.required, ['id', 'id2']);
});

test('CLI supports --list, --filter, --format, and --out end-to-end', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'harforge-test-'));
  const harFile = path.join(tmpDir, 'sample.har');
  const outFile = path.join(tmpDir, 'tools.json');
  fs.writeFileSync(harFile, SAMPLE_HAR, 'utf8');

  const listOut = execFileSync(process.execPath, [CLI, harFile, '--list', '--filter', 'products'], { encoding: 'utf8' });
  assert.match(listOut, /^GET\thttps:\/\/api\.shop\.example\/v1\/products\t\(getV1Products\)\n$/);

  execFileSync(process.execPath, [CLI, harFile, '--format', 'mcp', '--strip-auth', '--filter', 'orgs', '--out', outFile]);
  const written = JSON.parse(fs.readFileSync(outFile, 'utf8'));
  assert.equal(written.tools.length, 1);
  assert.equal(written.tools[0].name, 'get_v1_orgs_by_id_users_by_id2');

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('index.html has zero external asset links, zero transition:all, tokenized CSS, and valid inline JS', () => {
  const html = fs.readFileSync(HTML, 'utf8');
  assert.doesNotMatch(html, /<(?:script|link)\b[^>]+(?:src|href)=["']https?:\/\//i);
  assert.doesNotMatch(html, /@import\s+url\(/i);
  assert.doesNotMatch(html, /transition\s*:\s*all\b/i);

  const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
  assert.ok(styleMatch, 'Expected inline <style> block');
  const cssWithoutRoot = styleMatch[1].replace(/:root\s*\{[\s\S]*?\}/, '');
  assert.doesNotMatch(cssWithoutRoot, /#[0-9a-f]{3,8}\b/i, 'Unexpected hardcoded hex color outside :root');
  assert.doesNotMatch(cssWithoutRoot, /rgba?\(/i, 'Unexpected hardcoded rgb/rgba color outside :root');

  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> block');
  const tmpJs = path.join(os.tmpdir(), 'harforge-inline-check.js');
  fs.writeFileSync(tmpJs, scriptMatch[1], 'utf8');
  try {
    execFileSync(process.execPath, ['--check', tmpJs]);
  } finally {
    fs.rmSync(tmpJs, { force: true });
  }
});
