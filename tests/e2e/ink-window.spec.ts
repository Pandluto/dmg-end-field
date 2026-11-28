import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';

const opener = '河山共影·直接伤害';
const allyName = '佩丽卡';
const allySkill = '协议ε·70.41κ';
const fixedValue = 1234;

const inkDetail = (page: Page) => page.locator('[data-ink-settlement-detail]:visible');
const hits = (page: Page) => inkDetail(page).getByRole('group', { name: '选择笔意记录命中' });
const hitRows = (page: Page) => inkDetail(page).getByRole('table', { name: '笔意记录清单' }).locator('tbody tr');

async function readColumns(page: Page, kind: 'output' | 'recorded'): Promise<number[]> {
  return (await inkDetail(page).locator('[data-ink-' + kind + '] td').allTextContents())
    .map((value) => Number(value.replaceAll(',', '')));
}

const board = (page: Page) => page.locator('.canvas-container');
const desktopButton = (page: Page, id: string) => board(page).locator('[data-skill-button-id="' + id + '"]');
const detailDialog = (page: Page) => page.getByRole('dialog', { name: '技能排轴详情', exact: true });
const boardIds = (page: Page) => board(page).locator('[data-skill-button-id]').evaluateAll(
  nodes => nodes.flatMap(node => node.getAttribute('data-skill-button-id') || []),
);

async function newDesktopAxis(page: Page) {
  await page.goto('/');
  await page.getByRole('button', { name: '下载完整资料并开始', exact: true }).click();
  await expect(page.getByRole('heading', { name: '建立第一份排轴', exact: true })).toBeVisible({ timeout: 150_000 });
  await page.goto('/#/timeline');
  await expect(page.getByRole('heading', { name: '选择干员', exact: true })).toBeVisible();
  const operators = ['祀', allyName, '艾尔黛拉', '明河'];
  for (const actor of operators) {
    await page.locator('.selection-character-card').filter({ hasText: actor }).click();
  }
  await page.getByRole('button', { name: '开始排轴', exact: true }).click();
  await expect(board(page)).toBeVisible();
  await page.locator('.workbench-bottom-nav-button').filter({ hasText: '干员配置' }).click();
  const avatars = page.locator('.config-avatar-strip');
  for (const actor of operators) {
    const avatar = avatars.getByRole('button', { name: actor, exact: true });
    await avatar.click();
    await expect(avatar).toHaveClass(/is-active/);
  }
  await page.goto('/#/timeline');
  await expect(board(page)).toBeVisible();
}

async function skillCandidate(page: Page, actor: string, skill: string) {
  const selector = page.locator('.sandbox-skill-button[title="' + actor + ' - ' + skill + '"]');
  if (!(await selector.isVisible())) {
    await page.locator('.sandbox-character-header').filter({ hasText: actor }).click();
  }
  await expect(selector).toBeVisible();
  return selector;
}

async function place(page: Page, actor: string, skill: string, x: number) {
  const before = await boardIds(page);
  const source = await skillCandidate(page, actor, skill);
  await source.dragTo(board(page), { targetPosition: { x, y: 180 } });
  await expect.poll(async () => (await boardIds(page)).length).toBe(before.length + 1);
  const id = (await boardIds(page)).find(candidate => !before.includes(candidate));
  if (!id) throw new Error('没有在排轴上找到 ' + skill);
  return id;
}

async function openSkill(page: Page, id: string) {
  const dialog = detailDialog(page);
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await desktopButton(page, id).dblclick();
  await expect(dialog).toBeVisible();
  return dialog;
}

async function closeSkill(page: Page) {
  const dialog = detailDialog(page);
  if (await dialog.isVisible()) await dialog.getByRole('button', { name: '关闭', exact: true }).click();
}

test('026/028/032 桌面笔意结算，区间框选、三列真实伤害和存档分享', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const proofDirectory = process.env.E2E_INK_SCREENSHOT_DIR;
  if (proofDirectory) await mkdir(proofDirectory, { recursive: true });
  const writeScreenshot = async (source: Page | Locator, file: string) => {
    const path = proofDirectory ? resolve(proofDirectory, file) : testInfo.outputPath(file);
    await source.screenshot({ path, animations: 'disabled' });
  };
  await newDesktopAxis(page);

  const earlyOpener = await place(page, '祀', opener, 160);
  await place(page, '祀', opener, 285);
  await place(page, '祀', '起墨', 390);
  const first = await place(page, allyName, allySkill, 510);
  const settlementId = await place(page, '祀', '笔意结算', 610);
  await place(page, '祀', '收笔', 720);
  const later = await place(page, allyName, allySkill, 838);
  await expect(inkDetail(page)).toHaveCount(0);
  await expect(desktopButton(page, settlementId)).toContainText('笔意结算');
  await expect(desktopButton(page, settlementId)).toHaveAttribute('data-ink-settlement-node', 'true');
  await writeScreenshot(page, '01-放下笔意结算.png');

  const openSettlement = async () => {
    await openSkill(page, settlementId);
    await expect(inkDetail(page)).toBeVisible();
  };
  await openSettlement();
  await expect(inkDetail(page)).toContainText('笔意结算为真实伤害，不受 Buff 影响');
  expect(await readColumns(page, 'output')).toEqual([0, 0, 0]);
  const sameSkillHits = () => hits(page).getByRole('checkbox', { name: /佩丽卡.*70.41κ/ });
  await expect(sameSkillHits()).toHaveCount(2);
  const actorSwitch = (name: string) => inkDetail(page).getByRole('switch', { name: `记录${name}的命中` });
  await expect(hits(page).getByRole('combobox', { name: '起点' })).toHaveValue('3');
  await expect(hits(page).getByRole('combobox', { name: '终点' })).toHaveValue('6');
  await actorSwitch('祀').click();
  await expect(actorSwitch('祀')).toHaveAttribute('aria-checked', 'false');
  await expect(hits(page).getByRole('checkbox', { name: /河山共影/ })).toHaveCount(0);
  await hits(page).getByRole('button', { name: '选这一段' }).click();
  await expect(sameSkillHits().first()).toBeChecked();
  await expect(sameSkillHits().last()).not.toBeChecked();
  await expect(desktopButton(page, first)).toHaveAttribute('data-ink-highlight', 'selected');
  await expect(desktopButton(page, later)).toHaveAttribute('data-ink-highlight', 'dim');
  await expect(desktopButton(page, earlyOpener)).toHaveAttribute('data-ink-highlight', 'dim');
  await expect.poll(async () => (await readColumns(page, 'output'))[0]).toBeGreaterThan(0);
  const firstOnly = await readColumns(page, 'output');
  await sameSkillHits().last().check();
  await expect.poll(async () => (await readColumns(page, 'output'))[0]).toBeGreaterThan(firstOnly[0]);
  const both = await readColumns(page, 'output');
  const records = await readColumns(page, 'recorded');
  const rate = Number(/记录比例\s*(\d+)%/.exec(await inkDetail(page).innerText())?.[1]) / 100;
  expect(rate).toBeGreaterThanOrEqual(0.08);
  expect(rate).toBeLessThanOrEqual(0.20);
  expect(both[1]).toBeGreaterThan(both[2]);
  both.forEach((value, index) => expect(Math.abs(value - records[index] * rate)).toBeLessThan(1));
  await expect(hitRows(page)).toHaveCount(2);
  await expect(desktopButton(page, later)).toHaveAttribute('data-ink-highlight', 'selected');
  await actorSwitch(allyName).click();
  await expect(sameSkillHits()).toHaveCount(0);
  await expect.poll(async () => readColumns(page, 'output')).toEqual([0, 0, 0]);
  await expect(desktopButton(page, first)).toHaveAttribute('data-ink-highlight', 'dim');
  await actorSwitch(allyName).click();
  await expect.poll(async () => readColumns(page, 'output')).toEqual(both);
  await writeScreenshot(hits(page), '02-区间框选与干员筛选.png');
  await writeScreenshot(inkDetail(page), '03-详情与三列.png');

  const override = inkDetail(page).getByLabel('手动覆盖爆发伤害', { exact: true });
  await override.fill(String(fixedValue));
  await expect.poll(async () => readColumns(page, 'output')).toEqual([fixedValue, fixedValue, fixedValue]);
  await override.fill('');
  await expect.poll(async () => readColumns(page, 'output')).toEqual(both);

  await test.step('关闭和重新启用被选命中，结果跟着变化', async () => {
    const detail = await openSkill(page, later);
    await detail.getByRole('button', { name: '禁用本段', exact: true }).first().click();
    await openSettlement();
    await expect.poll(async () => readColumns(page, 'output')).toEqual(firstOnly);
    await expect(hitRows(page)).toHaveCount(1);
    const damageDetail = await openSkill(page, later);
    await damageDetail.getByRole('button', { name: '启用本段', exact: true }).first().click();
    await openSettlement();
    await expect.poll(async () => readColumns(page, 'output')).toEqual(both);
    await closeSkill(page);
  });

  await test.step('导出本地存档，重开后看见相同数额', async () => {
    await page.getByRole('button', { name: '本地存档', exact: true }).click();
    const firstName = page.getByLabel('工作区名称', { exact: true });
    if (await firstName.isVisible()) {
      await firstName.fill('026 笔意验收');
      await page.getByRole('button', { name: '保存并继续' }).click();
    }
    const saveModal = page.locator('.timeline-snapshot-save-modal');
    await expect(saveModal).toBeVisible();
    await saveModal.getByLabel('存档名称', { exact: true }).fill('026 笔意本机存档');
    await saveModal.getByRole('button', { name: '导出本地存档', exact: true }).click();
    await expect(saveModal).toHaveCount(0);
    await page.reload();
    await expect(desktopButton(page, settlementId)).toBeVisible({ timeout: 45_000 });
    await openSettlement();
    await expect.poll(async () => readColumns(page, 'output')).toEqual(both);
    await expect(actorSwitch('祀')).toHaveAttribute('aria-checked', 'false');
    await closeSkill(page);
  });

  await test.step('共享存档重新应用后筛选与三列保持', async () => {
    await page.getByRole('button', { name: '导出', exact: true }).click();
    const restore = page.locator('.timeline-snapshot-modal').filter({
      has: page.getByRole('heading', { name: '恢复排轴', exact: true }),
    });
    const active = restore.locator('.timeline-document-item.is-active');
    await expect(active).toBeVisible();
    const workspaceName = (await active.locator('strong').first().innerText()).trim();
    await active.getByRole('button', { name: '预存到共享存档', exact: true }).click();
    await restore.getByRole('tab', { name: '共享存档' }).click();
    const exported = restore.locator('.timeline-document-item').filter({ hasText: workspaceName });
    await expect(exported).toBeVisible({ timeout: 45_000 });
    await exported.getByRole('button', { name: '转换为 SQLite', exact: true }).click();
    await expect(restore).not.toBeVisible({ timeout: 45_000 });
    await expect(desktopButton(page, settlementId)).toBeVisible({ timeout: 45_000 });
    await openSettlement();
    await expect.poll(async () => readColumns(page, 'output')).toEqual(both);
    await expect(actorSwitch('祀')).toHaveAttribute('aria-checked', 'false');
    await expect(desktopButton(page, later)).toHaveAttribute('data-ink-highlight', 'selected');
  });
  await closeSkill(page);
  await test.step('桌面伤害报告按真实伤害和寒冷显示', async () => {
    await page.getByRole('button', { name: '计算伤害', exact: true }).click();
    const mechanics = page.locator('details').filter({
      has: page.locator('summary').filter({ hasText: '排轴机制明细' }),
    }).first();
    await expect(mechanics).toBeVisible();
    await mechanics.locator('summary').first().click({ timeout: 8_000 });
    await expect(mechanics).toContainText('寒冷真实伤害');
    await expect(mechanics).toContainText(/期望.*暴击.*非暴/);
    const elementSummary = page.locator('details').filter({ hasText: '按伤害属性统计' });
    await elementSummary.locator('summary').click({ timeout: 8_000 });
    await expect(elementSummary).toContainText('寒冷');
  });
});
