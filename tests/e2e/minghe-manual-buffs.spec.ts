import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';

test('明河在队友动作上以自身面板引爆，普通与特殊导电可手选', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const proofDirectory = process.env.MINGHE_E2E_PROOF_DIR || testInfo.outputPath('minghe');
  await mkdir(proofDirectory, {recursive:true});
  await page.goto('/');
  await page.getByRole('button', {name:'下载完整资料并开始',exact:true}).click();
  await expect(page.getByRole('heading',{name:'建立第一份排轴'})).toBeVisible({timeout:120_000});
  await page.goto('/#/timeline');
  for (const operator of ['明河','佩丽卡','祀','艾尔黛拉']) {
    await page.locator('.selection-character-card').filter({hasText:operator}).click();
  }
  await page.getByRole('button',{name:'开始排轴'}).click();
  await page.locator('.sandbox-character').getByRole('img',{name:'明河 头像',exact:true}).dblclick();
  const potential = page.getByRole('button',{name:/角色五角星计数器/});
  await potential.click();
  await potential.click();
  await expect(page.locator('.operator-config-page-role-potential-box')).toHaveText('2');
  await page.getByRole('button',{name:'返回',exact:true}).click();
  const canvas = page.locator('.canvas-container');
  const candidate = page.getByTitle('佩丽卡 - 协议ω·雷击', {exact:true});
  if (!(await candidate.isVisible())) await page.locator('.sandbox-character-header').filter({hasText:'佩丽卡'}).click();
  await candidate.dragTo(canvas,{targetPosition:{x:340,y:180}});
  const action = canvas.locator('[data-skill-button-id]').first();
  await action.dblclick();
  const detail = page.getByRole('dialog',{name:'技能排轴详情',exact:true});
  const add = detail.getByRole('button',{name:'添加 Buff',exact:true});
  await add.click();
  await detail.locator('.skill-button-inline-buff-search-mode').filter({hasText:'干员'}).click();
  const search = detail.getByPlaceholder('搜索组 / 项 / Buff / 类型 / 条件');
  for (const name of ['天赋·掣电横天 殷雷引爆每层330%','奔霆后全队源石技艺+45','二潜·意志+20','二潜·源石技艺+16']) {
    await search.fill(name);
    await detail.locator('.skill-button-inline-buff-search-item').filter({hasText:name}).first().click();
  }
  await page.keyboard.press('Escape');
  await action.dblclick();
  const summary = detail.locator('[data-minghe-manual-buffs]');
  const reduce = detail.locator('.timeline-buff-stack button').first();
  for(let step=0;step<7;step++) await reduce.click();
  await expect(summary).toContainText('61.0 × 0.006');
  await expect(summary).toContainText('18147.9');
  await expect(summary).toContainText('计入排轴 · 9074');
  await page.screenshot({path:resolve(proofDirectory,'03-桌面-明河二潜霆曦五层.png'),animations:'disabled'});

  await add.click();
  await detail.locator('.skill-button-inline-buff-search-mode').filter({hasText:'异常状态区'}).click();
  await detail.getByRole('button',{name:'导电',exact:true}).click();
  const label = detail.locator('.anomaly-special-conductive');
  const flag = label.getByRole('checkbox');
  await expect(flag).not.toBeChecked();
  await detail.locator('.anomaly-select-trigger').filter({hasText:'佩丽卡'}).click();
  await detail.locator('.anomaly-select-option').filter({hasText:'明河'}).click();
  await expect(flag).toBeChecked();
  await label.click();
  await expect(flag).not.toBeChecked();
  await label.click();
  await expect(flag).toBeChecked();
  await detail.locator('.anomaly-select-trigger').filter({hasText:'1 层'}).click();
  await detail.locator('.anomaly-select-option').filter({hasText:'3 层'}).click();
  await detail.getByRole('button',{name:'创建快照',exact:true}).click();
  const selected = detail.locator('.anomaly-board-card').filter({hasText:'特殊导电'});
  await expect(selected).toContainText('26.8%');
  await expect(selected).toContainText('电磁异常伤害 / 物理与法术易伤');
  await page.screenshot({path:resolve(proofDirectory,'04-桌面-明河三级特殊导电.png'),animations:'disabled'});

  await page.keyboard.press('Escape');
  const id=await action.getAttribute('data-skill-button-id');
  // The spec's exact attack/arts example is a controlled snapshot in this fresh browser context.
  await page.evaluate(async buttonId => {
    const url=(suffix:string) => performance.getEntriesByType('resource').map(entry=>entry.name).find(name=>new URL(name).pathname.endsWith(suffix))!;
    const storage=await import(/* @vite-ignore */url('/utils/storage.ts'));
    const repository=await import(/* @vite-ignore */url('/repositories/skillButtonRepository.ts'));
    const cache=storage.getOperatorConfigPageCache();
    const source=cache.chr_0037_minghe;
    source.panel.display.atk=1000;
    source.panel.display.sourceSkill=100;
    source.panel.calc.sourceSkillBoost=100;
    source.panel.calc.damageBonus={};
    storage.setOperatorConfigPageCache(cache);
    const button=repository.getSkillButtonById(buttonId);
    repository.upsertSkillButton({...button,
      anomalyConfig:{...button.anomalyConfig,selectedStateSnapshotIds:[]},
      panelConfig:{...button.panelConfig,globallyDisabledBuffIds:button.selectedBuff.slice(1)},
    });
  },id);
  await action.dblclick();
  await expect(summary).toContainText('26400.0');
  await expect(summary).toContainText('计入排轴 · 13200');
  await detail.locator('.timeline-detail-hit').filter({hasText:'殷雷引爆'}).click();
  await expect(detail.getByRole('button',{name:'倍率 2640.0%'})).toBeVisible();
  await page.screenshot({path:resolve(proofDirectory,'05-桌面-规范面板26400和13200.png'),animations:'disabled'});
  const stable=await (await page.request.get('/resources/stable.json')).json();
  testInfo.annotations.push({type:'resource release',description:stable.releaseVersion});
});
