import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(projectRoot, 'public');
const manifestPath = path.join(publicRoot, 'web-image-manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const configuredOrigins = (
  process.env.DMG_RESOURCE_ORIGINS
  || process.env.DMG_RESOURCE_ORIGIN
  || 'https://dmgendfield.cloud,http://150.158.133.176'
);
const resourceOrigins = [...new Set(
  configuredOrigins
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean),
)];
if (resourceOrigins.length === 0) {
  throw new Error('没有可用的服务器资源源站。');
}

function hash(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

const releasesRoot = path.join(publicRoot, 'resources', 'releases');
const olderPartPaths = new Map();
for (const version of fs.readdirSync(releasesRoot).sort().reverse()) {
  if (version >= manifest.releaseVersion) continue;
  const previousPath = path.join(releasesRoot, version, 'web-image-manifest.json');
  if (!fs.existsSync(previousPath)) continue;
  const previous = JSON.parse(fs.readFileSync(previousPath, 'utf8'));
  for (const part of previous.archive?.parts ?? []) {
    const key = `${part.sha256}:${part.size}`;
    const aliases = olderPartPaths.get(key) ?? new Set();
    aliases.add(part.path);
    olderPartPaths.set(key, aliases);
  }
}

async function ensurePart(part) {
  const outputPath = path.join(publicRoot, part.path);
  const alternates = [...(olderPartPaths.get(`${part.sha256}:${part.size}`) ?? [])];
  const paths = [part.path, ...alternates];
  const valid = (bytes) => bytes.byteLength === part.size && hash(bytes) === part.sha256;
  const save = (bytes) => {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, bytes);
    return bytes;
  };
  for (const relativePath of paths) {
    const file = path.join(publicRoot, relativePath);
    if (!fs.existsSync(file)) continue;
    const bytes = fs.readFileSync(file);
    if (valid(bytes)) return file === outputPath ? bytes : save(bytes);
  }
  const failures = [];
  for (const resourceOrigin of resourceOrigins) {
    for (const relativePath of paths) {
      const resourceUrl = new URL(relativePath, `${resourceOrigin}/`).href;
      try {
        const response = await fetch(resourceUrl, { cache: 'no-store', redirect: 'follow' });
        if (!response.ok) {
          failures.push(`${relativePath} HTTP ${response.status}`);
          continue;
        }
        const bytes = Buffer.from(await response.arrayBuffer());
        if (valid(bytes)) return save(bytes);
        failures.push(`${relativePath} 校验失败`);
      } catch (error) {
        failures.push(`${relativePath} ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
  throw new Error(`服务器资源分片下载失败：${part.path}（${failures.join('；')}）`);
}

if (!Array.isArray(manifest.archive?.parts) || manifest.archive.parts.length === 0) {
  throw new Error('图片清单没有服务器分片；请先 materialize-resource-release。');
}
const parts = [];
for (const part of manifest.archive.parts) parts.push(await ensurePart(part));
const archive = Buffer.concat(parts);
if (archive.byteLength !== manifest.archive.size || hash(archive) !== manifest.archive.sha256) {
  throw new Error('服务器图片压缩包校验失败。');
}

const extracted = unzipSync(new Uint8Array(archive));
let extractedBytes = 0;
for (const entry of manifest.files) {
  const archivePath = entry.path.replace(/^assets\//, '');
  const bytes = extracted[archivePath];
  if (!bytes || bytes.byteLength !== entry.size || hash(bytes) !== entry.sha256) {
    throw new Error(`服务器图片文件校验失败：${entry.path}`);
  }
  const outputPath = path.resolve(publicRoot, entry.path);
  const imageRoot = path.resolve(publicRoot, 'assets', 'images');
  if (!outputPath.startsWith(`${imageRoot}${path.sep}`)) {
    throw new Error(`拒绝写入图片目录外：${entry.path}`);
  }
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  fs.writeFileSync(outputPath, bytes);
  extractedBytes += bytes.byteLength;
}

console.log(
  `Server resource package prepared: ${parts.length} parts, ${archive.byteLength} archive bytes; `
  + `${manifest.files.length} images, ${extractedBytes} extracted bytes.`,
);
