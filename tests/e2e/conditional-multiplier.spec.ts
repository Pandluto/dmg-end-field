import { expect, test, type Locator, type Page } from '@playwright/test';

const operators = [
  { name: '祀', title: '成竹在胸·基础伤害', hidden: '成竹在胸·每层附着追加倍率', type: 'E', buff: '连携·成竹在胸 每层附着倍率+100%', maxStacks: 4, base: 750, withTwo: 950 },
  { name: '小刻', title: '“很重地打”·基础伤害', hidden: '“很重地打”·每层热切天性追加', type: 'B', buff: '战技·很重地打 每层热切天性倍率+100%', maxStacks: 3, base: 300, withTwo: 500 },
  { name: '洛茜', title: '燎影时刻·二段', hidden: '燎影时刻·消耗附着（每层）', type: 'E', buff: '连携二段·每层附着额外倍率', maxStacks: 4, base: 300, withTwo: 660 },
] as const;

function sandbox(page: Page, name: string): Locator {
  return page.locator('.sandbox-character').filter({
    has: page.locator('.sandbox-character-name').filter({ hasText: new RegExp(`^${name}$`) }),
  });
}

async function inspectSandbox(page: Page, name: string, title: string) {
  const card = sandbox(page, name);
  const header = card.locator('.sandbox-character-header');
  await expect(card).toBeVisible();
  if (await header.getAttribute('aria-expanded') !== 'true') await header.click();
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  const titles: string[] = [];
  const next = card.getByRole('button', { name: '下一页技能', exact: true });
  const previous = card.getByRole('button', { name: '上一页技能', exact: true });
  while (await previous.getAttribute('disabled', { timeout: 1000 }).catch(() => '') === null) await previous.click();
  let targetPage: number | undefined;
  let pageNumber = 0;
  while (true) {
    const options = card.locator('.sandbox-skill-button');
    await expect(options.first()).toBeVisible();
    titles.push(...await options.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('title') ?? '')));
    if (await card.getByTitle(`${name} - ${title}`, { exact: true }).count()) targetPage = pageNumber;
    if (await next.getAttribute('disabled', { timeout: 1000 }).catch(() => '') !== null) break;
    await next.click();
    pageNumber += 1;
  }
  while (targetPage !== undefined && pageNumber > targetPage) {
    await previous.click();
    pageNumber -= 1;
  }
  expect(targetPage).toBeDefined();
  return { card, titles, target: card.getByTitle(`${name} - ${title}`, { exact: true }) };
}

async function addOperatorBuff(page: Page, dialog: Locator, operator: string, buff: string) {
  const search = page.locator('.skill-button-inline-buff-search');
  if (!await search.isVisible()) await dialog.getByRole('button', { name: '添加 Buff', exact: true }).click();
  await search.getByRole('button', { name: '干员', exact: true }).click();
  const filter = search.getByRole('button', { name: `筛选干员 ${operator}`, exact: true });
  if (await filter.getAttribute('aria-pressed') !== 'true') await filter.click();
  await search.getByPlaceholder('搜索组 / 项 / Buff / 类型 / 条件').fill(buff);
  await search.locator('.skill-button-inline-buff-search-item').filter({
    has: page.getByText(buff, { exact: true }),
  }).click();
  if (await search.isVisible()) await page.locator('.skill-button-inline-buff-search-mask').click({ position: { x: 12, y: 12 } });
  await expect(search).not.toBeVisible();
  return dialog.locator('.timeline-buff-row').filter({ has: page.getByText(buff, { exact: true }) });
}

async function setTwoStacks(row: Locator, maxStacks: number) {
  const stack = row.locator('.timeline-buff-stack');
  await expect(stack).toContainText(`/${maxStacks}`);
  const current = Number((await stack.locator('span').innerText()).split('/')[0]);
  for (let count = current; count > 2; count -= 1) await stack.getByRole('button', { name: '−', exact: true }).click();
  for (let count = current; count < 2; count += 1) await stack.getByRole('button', { name: '＋', exact: true }).click();
  await expect(stack.locator('span')).toHaveText(`2/${maxStacks}`);
}

async function startTimeline(page: Page, names: string[]) {
  page.setDefaultTimeout(12_000);
  await page.goto('/');
  await page.getByRole('button', { name: '下载完整资料并开始', exact: true }).click();
  await expect(page.getByRole('heading', { name: '建立第一份排轴', exact: true })).toBeVisible({ timeout: 120_000 });
  await page.goto('/#/timeline');
  await expect(page.getByRole('heading', { name: '选择干员', exact: true })).toBeVisible();
  for (const name of names) {
    await page.locator('.selection-character-card').filter({ hasText: name }).click();
  }
  await expect(page.getByText('已选 4/4', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '开始排轴', exact: true }).click();
}

async function setSkillMastery(page: Page, entries: ReadonlyArray<{ name: string; type: string }>) {
  await sandbox(page, entries[0].name).getByRole('img', { name: `${entries[0].name} 头像`, exact: true }).dblclick();
  const config = page.locator('.operator-config-page-root');
  await expect(config).toBeVisible();
  for (const { name, type } of entries) {
    await config.getByRole('button', { name, exact: true }).click();
    const mastery = config.getByRole('button', { name: `${type} M3`, exact: true });
    if (await mastery.getAttribute('aria-pressed') !== 'true') await mastery.click();
    await expect(mastery).toHaveAttribute('aria-pressed', 'true');
  }
  await config.getByRole('button', { name: '返回', exact: true }).click();
  await expect(page.locator('.canvas-container')).toBeVisible();
}

test('conditional multipliers use one action and the current skill level', async ({ page, request }, testInfo) => {
  const release = await request.get('/resources/stable.json');
  expect(release.ok()).toBe(true);
  const { releaseVersion } = await release.json() as { releaseVersion: string };
  if (process.env.E2E_CONDITIONAL_RELEASE) expect(releaseVersion).toBe(process.env.E2E_CONDITIONAL_RELEASE);
  testInfo.annotations.push({ type: 'resource release', description: releaseVersion });

  await startTimeline(page, [...operators.map((item) => item.name), '卡缪']);
  await setSkillMastery(page, operators);

  const canvas = page.locator('.canvas-container');
  const timelineButtons = canvas.locator('[data-skill-button-id]');
  const dialog = page.getByRole('dialog', { name: '技能排轴详情', exact: true });
  const evidence: Array<{ operator: string; base: number; applied: number; id: string }> = [];

  for (const [index, operator] of operators.entries()) {
    await test.step(operator.name, async () => {
      const { titles, target } = await inspectSandbox(page, operator.name, operator.title);
      expect(titles).not.toContain(`${operator.name} - ${operator.hidden}`);
      const oldIds = new Set(await timelineButtons.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-skill-button-id'))));
      await target.dragTo(canvas, { targetPosition: { x: 320 + 110 * index, y: 180 } });
      await expect(timelineButtons).toHaveCount(index + 1);
      const buttonId = (await timelineButtons.evaluateAll((buttons) => buttons.map((button) => button.getAttribute('data-skill-button-id'))))
        .find((id) => id && !oldIds.has(id));
      expect(buttonId).toBeTruthy();
      await canvas.locator(`[data-skill-button-id="${buttonId}"]`).dblclick();
      await expect(dialog).toBeVisible();
      await expect(dialog.locator('summary').filter({ hasText: /^热切天性$/ })).toHaveCount(0);
      await expect(dialog.locator('.timeline-detail-hit-list button.timeline-detail-hit')).toHaveCount(1);
      const multiplier = dialog.getByRole('button', { name: /^倍率\s/ });
      await expect(multiplier).toHaveAttribute('aria-label', `倍率 ${(operator.base / 100).toFixed(3)}`);
      const buffRow = await addOperatorBuff(page, dialog, operator.name, operator.buff);
      await setTwoStacks(buffRow, operator.maxStacks);
      await expect(multiplier).toHaveAttribute('aria-label', `倍率 ${(operator.withTwo / 100).toFixed(3)}`);
      await multiplier.click();
      await expect(dialog.locator('.timeline-calculation-detail')).toContainText((operator.withTwo / 100).toFixed(3));
      await dialog.screenshot({ path: testInfo.outputPath(`conditional-${index + 1}.png`) });
      await buffRow.hover();
      await buffRow.getByRole('button', { name: `删除 ${operator.buff}`, exact: true }).click();
      await expect(buffRow).toHaveCount(0);
      await expect(multiplier).toHaveAttribute('aria-label', `倍率 ${(operator.base / 100).toFixed(3)}`);
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
      await expect(timelineButtons).toHaveCount(index + 1);
      evidence.push({ operator: operator.name, base: operator.base, applied: operator.withTwo, id: buttonId! });
    });
  }

  const kamiao = await inspectSandbox(page, '卡缪', '追猎');
  expect(kamiao.titles.filter((title) => title === '卡缪 - 追猎')).toHaveLength(1);
  await expect(kamiao.target).toHaveClass(/skill-b/);
  await kamiao.card.screenshot({ path: testInfo.outputPath('kamiao-skill-choice.png') });
  await testInfo.attach('candidate evidence', {
    body: JSON.stringify({ releaseVersion, actions: evidence, kamiaoChase: 'B' }, null, 2),
    contentType: 'application/json',
  });
});

test('one Purrche ultimate shows its added gifts and Minghe keeps a single sprint line', async ({ page }, testInfo) => {
  await startTimeline(page, ['祀', '明河', '噗切娜', '小刻']);
  await setSkillMastery(page, [{ name: '噗切娜', type: 'Q' }, { name: '明河', type: 'Q' }]);
  const canvas = page.locator('.canvas-container');
  const action = canvas.locator('[data-skill-button-id]');
  const dialog = page.getByRole('dialog', { name: '技能排轴详情', exact: true });

  const purrche = await inspectSandbox(page, '噗切娜', '不许干坏事！');
  expect(purrche.titles.filter((title) => title.startsWith('噗切娜 - 不许干坏事！'))).toEqual(['噗切娜 - 不许干坏事！']);
  await purrche.target.dragTo(canvas, { targetPosition: { x: 320, y: 180 } });
  await expect(action).toHaveCount(1);
  const purrcheActionId = await action.first().getAttribute('data-skill-button-id');
  await action.first().dblclick();
  await expect(dialog.locator('summary').filter({ hasText: /^终结技礼盒$/ })).toHaveCount(0);
  await expect(dialog.getByText('暂无 Hit', { exact: true })).toBeVisible();
  const summary = dialog.locator('.timeline-summary-card');
  await expect(summary.getByText('期望 0', { exact: true })).toBeVisible();
  const bombName = '终结技·不许干坏事！ 炸弹 300%';
  const specialGiftName = '终结技·不许干坏事！ 特殊赠礼 600%';
  const bomb = await addOperatorBuff(page, dialog, '噗切娜', bombName);
  await setTwoStacks(bomb, 3);
  await addOperatorBuff(page, dialog, '噗切娜', specialGiftName);
  const hits = dialog.locator('.timeline-detail-hit-list .timeline-detail-hit');
  await expect(hits).toHaveCount(3);
  await expect(hits.filter({ hasText: '炸弹' })).toHaveCount(2);
  await expect(hits.filter({ hasText: '特殊赠礼' })).toHaveCount(1);
  await expect(hits.filter({ hasText: '炸弹' }).locator('em')).toHaveText([/300\.0%/, /300\.0%/]);
  await expect(hits.filter({ hasText: '特殊赠礼' }).locator('em')).toContainText('600.0%');
  await expect(summary.locator('strong').first()).toHaveText(/^期望 [1-9]\d*/);
  await summary.getByRole('button', { name: '展开伤害组成', exact: true }).click();
  await expect(summary.locator('.timeline-summary-formula-parts > div')).toHaveCount(3);
  await dialog.screenshot({ path: testInfo.outputPath('purrche-ultimate-gifts.png') });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();

  const minghe = await inspectSandbox(page, '明河', '裂天');
  await minghe.target.dragTo(canvas, { targetPosition: { x: 470, y: 180 } });
  await expect(action).toHaveCount(2);
  await canvas.locator(`[data-skill-button-id]:not([data-skill-button-id="${purrcheActionId}"])`).dblclick();
  await expect(hits).toHaveCount(3);
  const sprint = dialog.getByRole('combobox', { name: '裂天实际冲刺命中次数', exact: true });
  await expect(sprint).toHaveValue('7');
  await expect(hits.filter({ hasText: '冲刺' })).toContainText('175');
  await sprint.selectOption('2');
  await expect(hits.filter({ hasText: '冲刺' })).toContainText('50');
  await expect(hits).toHaveCount(3);
  await dialog.screenshot({ path: testInfo.outputPath('minghe-sprint-two-of-seven.png') });
});
