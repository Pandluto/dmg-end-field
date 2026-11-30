import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import test from 'node:test';
import { aiTimelineReferenceBuildPlugin, createAiTimelineReferenceMiddleware } from './ai-timeline-reference-server.mjs';

test('the reference API links to factual resources for the local replay case', async t => {
  const middleware = await createAiTimelineReferenceMiddleware();
  const server = createServer((request, response) => middleware(request, response, () => {
    response.writeHead(418).end();
  }));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const get = (path, options) => fetch(`http://127.0.0.1:${server.address().port}${path}`, options);
  const manifestPath = '/api/ai/v1/manifest';
  const manifest = await (await get(manifestPath)).json();
  assert.deepEqual(manifest, await (await get(manifestPath + '.json')).json());
  const assets = new Map();
  await aiTimelineReferenceBuildPlugin().generateBundle.call({
    emitFile({ fileName, source }) { assets.set('/' + fileName, JSON.parse(source)); },
  });
  const publicPaths = new Set([manifestPath + '.json', manifest.workbenchUi.href]);
  for (const { href } of Object.values(manifest.resources)) {
    publicPaths.add(href);
    for (const item of (await (await get(href)).json()).items) publicPaths.add(item.href);
  }
  assert.equal(publicPaths.size, 146);
  assert.deepEqual(new Set(assets.keys()), publicPaths);
  for (const href of publicPaths) {
    const result = await get(href);
    assert.match(result.headers.get('content-type'), /^application\/json/);
    const raw = await result.text();
    assert.doesNotMatch(raw, /<!--|[a-z]:[\\/]|https?:\/\/|localhost|(?:\d{1,3}\.){3}\d{1,3}|\/(?:Users|home|tmp|var)\//i, href);
    const live = JSON.parse(raw);
    const asset = assets.get(href);
    // Two independent builds may have different timestamps.
    if (href === manifestPath + '.json') asset.generatedAt = live.generatedAt;
    assert.deepEqual(asset, live, href);
  }
  for (const path of ['/docs/agents/workbench-computer-use.md', '/docs/agents/workbench-computer-use/operators/明河.md?raw']) {
    assert.equal((await get(path)).status, 404);
  }
  assert.match(manifest.version, /^[a-f0-9]{16}$/);
  const loadouts = [];
  const weapons = new Set();
  const pieces = new Set();

  for (const [kind, collection] of Object.entries(manifest.resources)) {
    const list = await (await get(collection.href)).json();
    assert.equal(list.items.length, collection.available);
    assert.equal(collection.available, collection.catalogCount);
    assert.equal(collection.available, { operators: 36, weapons: 86, 'gear-sets': 19 }[kind]);
    for (const item of list.items) {
      const result = await get(item.href);
      assert.equal(result.status, 200);
      assert.match(result.headers.get('content-type'), /^application\/json/);
      const raw = await result.text();
      assert.doesNotMatch(raw, /<!--|SkillPatchTable:|workbench\/actions|minghe-axis/);
      const body = JSON.parse(raw);
      assert.equal(body.id, item.id);
      assert.equal(body.name, item.name);
      if (kind === 'operators') loadouts.push(body.exampleLoadout);
      if (kind === 'weapons') weapons.add(body.name);
      if (kind === 'gear-sets') for (const piece of body.pieces) pieces.add(piece.name);
    }
  }
  assert.ok(loadouts.filter(Boolean).length >= 4);
  for (const setup of loadouts.filter(Boolean)) {
    assert.ok(weapons.has(setup.weapon.name), setup.weapon.name);
    for (const piece of setup.equipment) assert.ok(pieces.has(piece.name), piece.name);
  }

  const ui = await (await get(manifest.workbenchUi.href)).json();
  for (const name of ['排轴画布', '搜索 Buff', '选择配件2', '创建快照']) {
    assert.ok(ui.controls.some(control => control.name === name), name);
  }
  for (const name of ['一键更新', '看报表', '导出', '保存到浏览器', '我的存档', '下载可再次导入的排轴文件', '导入为新排轴']) {
    assert.ok(ui.controls.some(control => control.name === name), name);
  }
  assert.equal(ui.controls.find(control => control.name === '排轴操作与资料')?.role, 'link');
  assert.ok(!ui.controls.some(control => ['计算伤害', '导出本地存档'].includes(control.name)));
  const specialConductive = ui.controls.find(control => control.name === '特殊导电（物理与法术易伤）');
  assert.equal(specialConductive?.role, 'checkbox');
  assert.match(specialConductive.behavior, /明河时，复选框默认已勾选/);
  const head = await get(manifestPath, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal((await get(manifestPath, { method: 'POST' })).status, 405);
  const unknown = await get('/api/ai/v1/workbench/actions');
  assert.equal(unknown.status, 404);
  assert.deepEqual(await unknown.json(), { error: 'not_found' });
  assert.equal((await get('/api/mobile-shares/health')).status, 418);
});
