import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAiTimelineReference, fact } from '../scripts/build-ai-timeline-reference.mjs';

const prefix = '/api/ai/v1';
const defaultPublicDirectory = fileURLToPath(new URL('../public/', import.meta.url));
const aliasPath = new URL('../src/data/gameKnowledge.json', import.meta.url);
const types = [
  ['operators', 'operators', 'def.operator-editor.library.v1'],
  ['weapons', 'weapons', 'def.weapon-sheet.library.v1'],
  ['gear-sets', 'gearSets', 'def.equipment-sheet.library.v1'],
];

function response(request, reply, status, body) {
  reply.statusCode = status;
  reply.setHeader('Content-Type', 'application/json; charset=utf-8');
  reply.setHeader('Cache-Control', 'no-store');
  reply.end(request.method === 'HEAD' ? undefined : JSON.stringify(body));
}

function checkResponse(value, location) {
  if (typeof value === 'string') {
    if (fact(value, location) !== value) throw new Error(`${location} 含未经清理的标记。`);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (key === 'officialResourceVersion' && /^\d{8}\.\d{6}\.[a-f0-9]+$/.test(child)) continue;
      if (key === 'href') {
        if (!/^\/api\/ai\/v1\/(?:operators|weapons|gear-sets|workbench\/ui)(?:\/[\w.-]+)?\.json$/.test(child)) {
          throw new Error(`${location} 含非资料链接。`);
        }
      } else {
        checkResponse(child, `${location}.${key}`);
      }
    }
  }
}

export async function buildAiTimelineRoutes(publicDirectory = defaultPublicDirectory) {
  const catalogPath = resolve(publicDirectory, 'data/default-local-data.json');
  const stableChannel = resolve(publicDirectory, 'resources/stable.json');
  const [reference, raw, dictionary] = await Promise.all([
    buildAiTimelineReference(undefined, stableChannel), readFile(catalogPath, 'utf8'), readFile(aliasPath, 'utf8'),
  ]);
  const aliases = new Map(JSON.parse(dictionary).operatorAliases.map(({ name, terms }) =>
    [name, terms.map(term => fact(term, name))]));
  const libraries = JSON.parse(raw).storage.local;
  const routes = new Map();
  const collections = {};

  for (const [collection, key, catalogKey] of types) {
    const library = libraries[catalogKey];
    const entries = Object.entries(key === 'gearSets' ? library.gearSets : library);
    const byName = new Map(entries.map(([id, row]) => [row.name, id]));
    const path = `${prefix}/${collection}`;
    const items = reference[key].map(resource => {
      const id = byName.get(resource.name);
      if (!id || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(id)) throw new Error(`无法定位工作台资源 ${resource.name}`);
      const href = `${path}/${id}.json`;
      routes.set(href, { id, ...resource });
      return { id, name: resource.name, ...(key === 'operators' && { aliases: aliases.get(resource.name) ?? [] }), href };
    });
    if (items.length !== entries.length) throw new Error(`${collection} 资料未覆盖完整工作台目录。`);
    routes.set(`${path}.json`, { items });
    collections[collection] = { href: `${path}.json`, available: items.length, catalogCount: entries.length };
  }

  const ui = `${prefix}/workbench/ui.json`;
  routes.set(ui, { controls: reference.workbenchUi });
  const version = createHash('sha256').update(JSON.stringify([reference.officialResourceVersion, ...routes])).digest('hex').slice(0, 16);
  routes.set(`${prefix}/manifest.json`, {
    version,
    generatedAt: new Date().toISOString(),
    officialResourceVersion: reference.officialResourceVersion,
    resources: collections,
    workbenchUi: { href: ui },
  });
  for (const [href, body] of routes) checkResponse(body, href);
  return routes;
}

export async function createAiTimelineReferenceMiddleware(publicDirectory = defaultPublicDirectory) {
  const routes = await buildAiTimelineRoutes(publicDirectory);
  return (request, reply, next) => {
    const pathname = request.url?.split('?', 1)[0].replace(/\/+$/, '') ?? '';
    // Vite can also serve source files through /@fs/ and ?raw.
    let normalized;
    try {
      normalized = new URL(decodeURIComponent(pathname).replaceAll('\\', '/'), 'http://localhost').pathname;
    } catch {
      return response(request, reply, 400, { error: 'invalid_path' });
    }
    if (/\/docs\/(?:agents(?:\/|$)|specs\/ai-timeline-build-pack(?:\/|$))/i.test(normalized)) {
      return response(request, reply, 404, { error: 'not_found' });
    }
    if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return next();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      reply.setHeader('Allow', 'GET, HEAD');
      return response(request, reply, 405, { error: 'method_not_allowed' });
    }
    const body = routes.get(pathname.endsWith('.json') ? pathname : `${pathname}.json`);
    return body ? response(request, reply, 200, body) : response(request, reply, 404, { error: 'not_found' });
  };
}

// For the domestic Vite build. Each href names a real UTF-8 JSON asset.
/** @returns {import('vite').Plugin} */
export function aiTimelineReferenceBuildPlugin() {
  let publicDirectory = defaultPublicDirectory;
  return {
    name: 'def-ai-timeline-reference-static',
    apply: 'build',
    configResolved(config) { publicDirectory = config.publicDir; },
    async generateBundle() {
      for (const [href, body] of await buildAiTimelineRoutes(publicDirectory)) {
        this.emitFile({ type: 'asset', fileName: href.slice(1), source: JSON.stringify(body) });
      }
    },
  };
}
