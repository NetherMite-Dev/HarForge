#!/usr/bin/env node
/**
 * HarForge CLI — Zero-dependency HAR 1.2 / cURL / fetch() to TypeScript, Python, OpenAPI 3.1, and MCP generator.
 * Usage:
 *   node cli/harforge.mjs <file> [--format ts|py|openapi|mcp] [--filter <substr>] [--list] [--strip-auth] [--keep-static] [--raw-paths] [--out <path>]
 *   cat capture.har | node cli/harforge.mjs --format mcp --strip-auth
 */

import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const STATIC_EXT_RE = /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|eot|mp4|webm|mp3|wav|pdf)(?:$|\?)/i;
const SENSITIVE_HEADER_RE = /^(?:authorization|cookie|set-cookie|x-api-key|api-key|x-auth-token|proxy-authorization)$/i;
const SKIP_HEADER_RE = /^(?::.*|host|content-length|connection|accept-encoding|sec-.*|user-agent|origin|referer)$/i;
const PY_STD_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);

export function normalizePath(pathname, parameterize) {
  if (!parameterize) return pathname || '/';
  const counts = { uuid: 0, id: 0, objectId: 0 };
  const nextParam = (base) => {
    counts[base] += 1;
    return counts[base] === 1 ? `{${base}}` : `{${base}${counts[base]}}`;
  };
  return (pathname || '/')
    .split('/')
    .map((seg) => {
      if (!seg) return seg;
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(seg)) return nextParam('uuid');
      if (/^\d+$/.test(seg)) return nextParam('id');
      if (/^[0-9a-f]{24}$/i.test(seg)) return nextParam('objectId');
      return seg;
    })
    .join('/') || '/';
}

function toCamel(str) {
  return str
    .replace(/[^a-zA-Z0-9]+(.)/g, (_, c) => c.toUpperCase())
    .replace(/[^a-zA-Z0-9]/g, '')
    .replace(/^[A-Z]/, (c) => c.toLowerCase()) || 'callEndpoint';
}

function toPascal(str) {
  const c = toCamel(str);
  return c.charAt(0).toUpperCase() + c.slice(1);
}

function toSnake(str) {
  return str
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLowerCase() || 'call_endpoint';
}

function tsKey(key) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function makeOpName(method, normPath) {
  const parts = normPath.split('/').filter(Boolean).map((p) => (p.startsWith('{') ? 'by_' + p.slice(1, -1) : p));
  return toCamel([method.toLowerCase(), ...parts].join('_'));
}

function tryJson(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function parseCurl(raw) {
  const cleaned = raw.replace(/\\\r?\n/g, ' ').trim();
  const tokens = [];
  let cur = '';
  let quote = null;
  let ansiQuote = false;
  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (quote) {
      if (ch === '\\' && (quote === '"' || ansiQuote) && i + 1 < cleaned.length) {
        const next = cleaned[++i];
        cur += ansiQuote && next === 'n' ? '\n' : ansiQuote && next === 't' ? '\t' : next;
      } else if (ch === quote) {
        quote = null;
        ansiQuote = false;
      } else {
        cur += ch;
      }
    } else if (ch === '$' && cleaned[i + 1] === "'") {
      quote = "'";
      ansiQuote = true;
      i++;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      ansiQuote = false;
    } else if (/\s/.test(ch)) {
      if (cur) { tokens.push(cur); cur = ''; }
    } else {
      cur += ch;
    }
  }
  if (cur) tokens.push(cur);

  let method = '';
  let url = '';
  const headers = [];
  let body = '';

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'curl') continue;
    if (t === '-X' || t === '--request') { method = (tokens[++i] || 'GET').toUpperCase(); continue; }
    if (t === '--url') { url = tokens[++i] || url; continue; }
    if (t === '-b' || t === '--cookie') {
      const cookieVal = tokens[++i] || '';
      if (cookieVal) headers.push({ name: 'Cookie', value: cookieVal });
      continue;
    }
    if (t === '-H' || t === '--header') {
      const h = tokens[++i] || '';
      const idx = h.indexOf(':');
      if (idx > 0) headers.push({ name: h.slice(0, idx).trim(), value: h.slice(idx + 1).trim() });
      continue;
    }
    if (t === '-d' || t === '--data' || t === '--data-raw' || t === '--data-binary') {
      body = tokens[++i] || '';
      if (!method) method = 'POST';
      continue;
    }
    if (/^https?:\/\//i.test(t) && !url) url = t;
  }
  if (!url) return [];
  return [{ method: method || 'GET', url, headers, requestBody: tryJson(body), responseBody: null }];
}

export function parseFetch(raw) {
  const urlMatch = raw.match(/fetch\s*\(\s*['"`](https?:\/\/[^'"`]+)['"`]/i);
  if (!urlMatch) return [];
  const url = urlMatch[1];
  const methodMatch = raw.match(/method\s*:\s*['"`]([A-Za-z]+)['"`]/i);
  const method = methodMatch ? methodMatch[1].toUpperCase() : 'GET';
  const headers = [];
  const headersBlock = raw.match(/headers\s*:\s*\{([\s\S]*?)\}/i);
  if (headersBlock) {
    const pairRe = /['"`]?([A-Za-z0-9_-]+)['"`]?\s*:\s*['"`]([^'"`]+)['"`]/g;
    let m;
    while ((m = pairRe.exec(headersBlock[1])) !== null) {
      headers.push({ name: m[1], value: m[2] });
    }
  }
  let requestBody = null;
  const bodyStrMatch = raw.match(/body\s*:\s*JSON\.stringify\s*\(([\s\S]*?)\)\s*(?:,|\})/i);
  if (bodyStrMatch) {
    requestBody = tryJson(bodyStrMatch[1].replace(/([{,]\s*)([A-Za-z0-9_]+)\s*:/g, '$1"$2":').replace(/'/g, '"'));
  } else {
    const rawBody = raw.match(/body\s*:\s*['"`]([\s\S]*?)['"`]/i);
    if (rawBody) requestBody = tryJson(rawBody[1].replace(/\\"/g, '"'));
  }
  return [{ method, url, headers, requestBody, responseBody: null }];
}

export function parseInput(raw, opts = {}) {
  const trimmed = raw.trim();
  let entries = [];
  if (trimmed.startsWith('{')) {
    const parsed = tryJson(trimmed);
    if (parsed && parsed.log && Array.isArray(parsed.log.entries)) {
      entries = parsed.log.entries.map((e) => ({
        method: (e.request?.method || 'GET').toUpperCase(),
        url: e.request?.url || '',
        headers: e.request?.headers || [],
        requestBody: tryJson(e.request?.postData?.text || ''),
        responseBody: tryJson(e.response?.content?.text || '')
      }));
    }
  } else if (/^\s*curl\b/im.test(trimmed)) {
    entries = parseCurl(trimmed);
  } else if (/fetch\s*\(/i.test(trimmed)) {
    entries = parseFetch(trimmed);
  }

  const dedup = new Map();
  const usedOpNames = new Set();
  let filteredStatic = 0;
  let scrubbedHeaders = 0;

  for (const item of entries) {
    if (!item.url) continue;
    let u;
    try { u = new URL(item.url); } catch { continue; }
    if (!opts.keepStatic && STATIC_EXT_RE.test(u.pathname)) {
      filteredStatic++;
      continue;
    }
    const normPath = normalizePath(u.pathname, !opts.rawPaths);
    const key = `${item.method} ${u.origin}${normPath}`;
    const cleanHeaders = [];
    for (const h of item.headers || []) {
      if (SKIP_HEADER_RE.test(h.name)) continue;
      if (opts.stripAuth && SENSITIVE_HEADER_RE.test(h.name)) {
        scrubbedHeaders++;
        continue;
      }
      cleanHeaders.push({ name: h.name, value: h.value });
    }
    const queryMap = new Map();
    u.searchParams.forEach((v, k) => {
      if (!queryMap.has(k)) queryMap.set(k, v);
    });

    if (!dedup.has(key)) {
      const baseOp = makeOpName(item.method, normPath);
      let opName = baseOp;
      let suffix = 2;
      while (usedOpNames.has(opName)) opName = `${baseOp}${suffix++}`;
      usedOpNames.add(opName);

      dedup.set(key, {
        key,
        method: item.method,
        origin: u.origin,
        path: normPath,
        opName,
        pathParams: (normPath.match(/\{([^}]+)\}/g) || []).map((p) => p.slice(1, -1)),
        queryParams: Array.from(queryMap, ([name, sample]) => ({ name, sample })),
        headers: cleanHeaders,
        requestBody: item.requestBody,
        responseBody: item.responseBody
      });
    } else {
      const existing = dedup.get(key);
      const seenQuery = new Set(existing.queryParams.map((q) => q.name));
      for (const [name, sample] of queryMap) {
        if (!seenQuery.has(name)) {
          existing.queryParams.push({ name, sample });
          seenQuery.add(name);
        }
      }
      if (existing.requestBody === null && item.requestBody !== null) existing.requestBody = item.requestBody;
      if (existing.responseBody === null && item.responseBody !== null) existing.responseBody = item.responseBody;
    }
  }

  let endpoints = Array.from(dedup.values());
  if (opts.filter) {
    const needle = String(opts.filter).trim().toLowerCase();
    if (needle) {
      endpoints = endpoints.filter((ep) => `${ep.method} ${ep.origin}${ep.path}`.toLowerCase().includes(needle));
    }
  }

  return { endpoints, filteredStatic, scrubbedHeaders };
}

export function inferJsonSchema(val) {
  if (val === null) return { type: 'null' };
  if (Array.isArray(val)) {
    return { type: 'array', items: val.length ? inferJsonSchema(val[0]) : {} };
  }
  const t = typeof val;
  if (t === 'string') return { type: 'string' };
  if (t === 'number') return { type: Number.isInteger(val) ? 'integer' : 'number' };
  if (t === 'boolean') return { type: 'boolean' };
  if (t === 'object') {
    const props = {};
    const req = [];
    for (const [k, v] of Object.entries(val)) {
      props[k] = inferJsonSchema(v);
      if (v !== null && v !== undefined) req.push(k);
    }
    return { type: 'object', properties: props, ...(req.length ? { required: req } : {}) };
  }
  return {};
}

function schemaToTs(schema, indent = '  ') {
  if (!schema || !schema.type) return 'unknown';
  if (schema.type === 'string') return 'string';
  if (schema.type === 'integer' || schema.type === 'number') return 'number';
  if (schema.type === 'boolean') return 'boolean';
  if (schema.type === 'null') return 'null';
  if (schema.type === 'array') return `${schemaToTs(schema.items, indent)}[]`;
  if (schema.type === 'object') {
    const entries = Object.entries(schema.properties || {});
    if (!entries.length) return 'Record<string, unknown>';
    const lines = entries.map(([k, v]) => `${indent}  ${tsKey(k)}: ${schemaToTs(v, indent + '  ')};`);
    return `{\n${lines.join('\n')}\n${indent}}`;
  }
  return 'unknown';
}

export function generateTs(endpoints) {
  const baseUrl = endpoints[0]?.origin || 'https://api.example.com';
  const types = [];
  const methods = [];

  for (const ep of endpoints) {
    const pascal = toPascal(ep.opName);
    const reqType = ep.requestBody ? `${pascal}Request` : null;
    const resType = ep.responseBody ? `${pascal}Response` : 'unknown';
    if (reqType) types.push(`export type ${reqType} = ${schemaToTs(inferJsonSchema(ep.requestBody), '')};`);
    if (ep.responseBody) types.push(`export type ${resType} = ${schemaToTs(inferJsonSchema(ep.responseBody), '')};`);

    const argFields = [];
    for (const p of ep.pathParams) argFields.push(`${p}: string | number`);
    if (ep.queryParams.length) {
      argFields.push(`query?: { ${ep.queryParams.map((q) => `${tsKey(q.name)}?: string`).join('; ')} }`);
    }
    if (reqType) argFields.push(`body: ${reqType}`);
    const optionalParams = !ep.pathParams.length && !reqType;
    const sig = argFields.length ? `params: { ${argFields.join('; ')} }${optionalParams ? ' = {}' : ''}` : '';
    const pathSeg = ep.path.replace(/\{([^}]+)\}/g, '${encodeURIComponent(String(params.$1))}');
    const qsLine = ep.queryParams.length
      ? `\n    const q = params.query ? new URLSearchParams(Object.entries(params.query).filter(([, v]) => v !== undefined) as [string, string][]).toString() : '';\n    const qs = q ? '?' + q : '';`
      : '';
    const urlExpr = ep.queryParams.length ? `\${this.baseUrl}${pathSeg}\${qs}` : `\${this.baseUrl}${pathSeg}`;
    const headersExpr = reqType
      ? `{ 'Content-Type': 'application/json', ...this.defaultHeaders }`
      : `{ ...this.defaultHeaders }`;

    methods.push(`  async ${ep.opName}(${sig}): Promise<${resType}> {${qsLine}
    const res = await fetch(\`${urlExpr}\`, {
      method: '${ep.method}',
      headers: ${headersExpr},${reqType ? '\n      body: JSON.stringify(params.body),' : ''}
    });
    if (!res.ok) throw new Error(\`${ep.method} ${ep.path} failed: \${res.status}\`);
    return res.json() as Promise<${resType}>;
  }`);
  }

  return `// Generated by HarForge (offline)\n\n${types.join('\n\n')}${types.length ? '\n\n' : ''}export class ApiClient {\n  constructor(\n    private readonly baseUrl = ${JSON.stringify(baseUrl)},\n    private readonly defaultHeaders: Record<string, string> = {}\n  ) {}\n\n${methods.join('\n\n')}\n}\n`;
}

export function generatePy(endpoints) {
  const baseUrl = endpoints[0]?.origin || 'https://api.example.com';
  const methods = endpoints.map((ep) => {
    const fn = toSnake(ep.opName);
    const args = ['self', ...ep.pathParams.map((p) => `${toSnake(p)}: str`)];
    if (ep.queryParams.length) args.push('params: dict[str, str] | None = None');
    if (ep.requestBody) args.push('payload: dict[str, Any] | None = None');
    const pathFmt = ep.path.replace(/\{([^}]+)\}/g, (_, p) => `{${toSnake(p)}}`);
    const callArgs = [`f"{self.base_url}${pathFmt}"`];
    if (ep.queryParams.length) callArgs.push('params=params');
    if (ep.requestBody) callArgs.push('json=payload');
    const mLower = ep.method.toLowerCase();
    const callExpr = PY_STD_METHODS.has(mLower)
      ? `self.client.${mLower}(${callArgs.join(', ')})`
      : `self.client.request(${JSON.stringify(ep.method)}, ${callArgs.join(', ')})`;
    return `    def ${fn}(${args.join(', ')}) -> Any:\n        res = ${callExpr}\n        res.raise_for_status()\n        return res.json()`;
  });

  return `# Generated by HarForge (offline)\nfrom typing import Any\nimport httpx\n\n\nclass ApiClient:\n    def __init__(self, base_url: str = ${JSON.stringify(baseUrl)}, headers: dict[str, str] | None = None) -> None:\n        self.base_url = base_url.rstrip("/")\n        self.client = httpx.Client(headers=headers or {}, timeout=15.0)\n\n${methods.join('\n\n')}\n`;
}

export function generateOpenApi(endpoints) {
  const baseUrl = endpoints[0]?.origin || 'https://api.example.com';
  const paths = {};
  for (const ep of endpoints) {
    if (!paths[ep.path]) paths[ep.path] = {};
    const parameters = [
      ...ep.pathParams.map((p) => ({ name: p, in: 'path', required: true, schema: { type: 'string' } })),
      ...ep.queryParams.map((q) => ({ name: q.name, in: 'query', required: false, schema: { type: 'string' }, example: q.sample }))
    ];
    const op = { operationId: ep.opName, responses: { '200': { description: 'OK' } } };
    if (parameters.length) op.parameters = parameters;
    if (ep.requestBody) {
      op.requestBody = { required: true, content: { 'application/json': { schema: inferJsonSchema(ep.requestBody) } } };
    }
    if (ep.responseBody) {
      op.responses['200'].content = { 'application/json': { schema: inferJsonSchema(ep.responseBody) } };
    }
    paths[ep.path][ep.method.toLowerCase()] = op;
  }
  return JSON.stringify({
    openapi: '3.1.0',
    info: { title: 'HarForge Inferred API', version: '1.0.0' },
    servers: [{ url: baseUrl }],
    paths
  }, null, 2) + '\n';
}

export function generateMcp(endpoints) {
  const tools = endpoints.map((ep) => {
    const properties = {};
    const required = [];
    for (const p of ep.pathParams) {
      properties[p] = { type: 'string', description: `Path parameter ${p}` };
      required.push(p);
    }
    for (const q of ep.queryParams) {
      properties[q.name] = { type: 'string', description: `Query parameter ${q.name}` };
    }
    if (ep.requestBody) {
      properties.body = inferJsonSchema(ep.requestBody);
      required.push('body');
    }
    return {
      name: toSnake(ep.opName),
      description: `${ep.method} ${ep.origin}${ep.path}`,
      inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}) }
    };
  });
  return JSON.stringify({ tools }, null, 2) + '\n';
}

const GENERATORS = {
  ts: generateTs,
  py: generatePy,
  openapi: generateOpenApi,
  mcp: generateMcp
};

const USAGE = `HarForge CLI — Offline HAR 1.2 / cURL / fetch() to TypeScript, Python, OpenAPI 3.1, and MCP generator

Usage:
  node cli/harforge.mjs <file> [--format ts|py|openapi|mcp] [--filter <substr>] [--list] [--strip-auth] [--keep-static] [--raw-paths] [--out <path>]
  cat capture.har | node cli/harforge.mjs --format mcp --strip-auth

Options:
  -f, --format <fmt>  Output format: ts (default), py, openapi, mcp
  --filter <substr>   Include only endpoints whose method/URL contains <substr> (case-insensitive)
  --list              List discovered endpoints instead of generating code
  --strip-auth        Scrub Authorization, Cookie, Set-Cookie, and API key headers
  --keep-static       Keep static asset URLs (.js, .css, images, fonts, media)
  --raw-paths         Disable automatic {id}/{uuid}/{objectId} path parameterization
  -o, --out <path>    Write output to file instead of stdout
  -h, --help          Show this help message
`;

function main() {
  const args = process.argv.slice(2);
  let format = 'ts';
  let outFile = '';
  let fileArg = '';
  let filter = '';
  const flags = new Set();

  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--help' || a === '-h') {
      process.stdout.write(USAGE);
      process.exit(0);
    }
    if (a === '--format' || a === '-f') { format = (args[++i] || 'ts').toLowerCase(); continue; }
    if (a === '--out' || a === '-o') { outFile = args[++i] || ''; continue; }
    if (a === '--filter') { filter = args[++i] || ''; continue; }
    if (a.startsWith('--')) { flags.add(a); continue; }
    if (!fileArg) fileArg = a;
  }

  if (!flags.has('--list') && !Object.prototype.hasOwnProperty.call(GENERATORS, format)) {
    process.stderr.write(`HarForge: unsupported --format "${format}". Use ts, py, openapi, or mcp.\n`);
    process.exit(2);
  }

  let raw;
  try {
    raw = fileArg ? fs.readFileSync(fileArg, 'utf8') : fs.readFileSync(0, 'utf8');
  } catch (err) {
    process.stderr.write(`HarForge: unable to read ${fileArg || 'stdin'} (${err.code || err.message}).\n`);
    process.exit(2);
  }

  const { endpoints } = parseInput(raw, {
    stripAuth: flags.has('--strip-auth'),
    keepStatic: flags.has('--keep-static'),
    rawPaths: flags.has('--raw-paths'),
    filter
  });

  if (!endpoints.length) {
    process.stderr.write('HarForge: no API endpoints found in input.\n');
    process.exit(2);
  }

  const output = flags.has('--list')
    ? endpoints.map((ep) => `${ep.method}\t${ep.origin}${ep.path}\t(${ep.opName})`).join('\n') + '\n'
    : GENERATORS[format](endpoints);

  if (outFile) {
    try {
      fs.writeFileSync(outFile, output, 'utf8');
    } catch (err) {
      process.stderr.write(`HarForge: unable to write ${outFile} (${err.code || err.message}).\n`);
      process.exit(2);
    }
    process.stdout.write(`HarForge: wrote ${endpoints.length} endpoint(s) (${flags.has('--list') ? 'list' : format}) to ${outFile}\n`);
  } else {
    process.stdout.write(output);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
