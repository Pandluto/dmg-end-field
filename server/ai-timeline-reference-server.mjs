import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildAiTimelineReference } from '../scripts/build-ai-timeline-reference.mjs';

const prefix = '/api/ai/v1';
const catalogPath = new URL('../public/data/default-local-data.json', import.meta.url);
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

async function buildRoutes(publicDir) {
  const [reference, raw] = await Promise.all([
    buildAiTimelineReference(undefined, publicDir ? path.join(publicDir, 'resources/stable.json') : undefined),
    readFile(publicDir ? path.join(publicDir, 'data/default-local-data.json') : catalogPath, 'utf8'),
  ]);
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
      if (!id || !/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error(`无法定位工作台资源 ${resource.name}`);
      const href = `${path}/${id}`;
      routes.set(href, { id, ...resource });
      return { id, name: resource.name, href };
    });
    routes.set(path, { items });
    collections[collection] = { href: path, available: items.length, catalogCount: entries.length };
  }

  const ui = `${prefix}/workbench/ui`;
  routes.set(ui, { controls: reference.workbenchUi });
  const version = createHash('sha256').update(JSON.stringify([...routes])).digest('hex').slice(0, 16);
  routes.set(`${prefix}/manifest`, {
    version,
    generatedAt: new Date().toISOString(),
    officialResourceVersion: reference.officialResourceVersion,
    resources: collections,
    workbenchUi: { href: ui },
  });
  return routes;
}

export async function createAiTimelineReferenceMiddleware(publicDir) {
  const routes = await buildRoutes(publicDir);
  return (request, reply, next) => {
    const pathname = request.url?.split('?', 1)[0].replace(/\/+$/, '') ?? '';
    if (pathname !== prefix && !pathname.startsWith(`${prefix}/`)) return next();
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      reply.setHeader('Allow', 'GET, HEAD');
      return response(request, reply, 405, { error: 'method_not_allowed' });
    }
    const body = routes.get(pathname);
    return body ? response(request, reply, 200, body) : response(request, reply, 404, { error: 'not_found' });
  };
}
