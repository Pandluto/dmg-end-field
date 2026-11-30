import { parseArgs } from 'node:util';
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildAiTimelineRoutes } from '../server/ai-timeline-reference-server.mjs';

// Use a clean site staging directory. Existing assets are never overwritten.
const { values } = parseArgs({ options: { 'out-dir': { type: 'string' } } });
if (!values['out-dir']) throw new Error('缺少静态站构建目录 --out-dir');
const routes = await buildAiTimelineRoutes();
const parent = path.resolve(values['out-dir'], 'api', 'ai');
await mkdir(parent, { recursive: true });
const stage = await mkdtemp(path.join(parent, '.v1-'));
try {
  for (const [href, body] of routes) {
    const filename = path.join(stage, href.slice('/api/ai/v1/'.length));
    await mkdir(path.dirname(filename), { recursive: true });
    await writeFile(filename, JSON.stringify(body), { flag: 'wx' });
  }
  await rename(stage, path.join(parent, 'v1'));
} finally {
  await rm(stage, { recursive: true, force: true });
}
console.log(`已生成 ${routes.size} 份静态资料，入口 /api/ai/v1/manifest.json`);
