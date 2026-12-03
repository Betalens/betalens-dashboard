import { test, expect } from '@playwright/test';

test.beforeEach(async ({ request }) => {
  // This server is exclusively backed by outputs/experiments-e2e.
  const favorites = await (await request.get('/api/favorites')).json();
  for (const item of favorites.items) await request.delete(`/api/favorites/${item.id}`);
});

test('favorites persist categories, factors, parameter groups and individual experiments with tags and notes', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  await page.getByRole('button', { name: '收藏因子 动量因子', exact: true }).click();
  let editor = page.getByRole('dialog', { name: '添加收藏' });
  await editor.getByLabel('收藏名称', { exact: true }).fill('动量研究');
  await editor.getByLabel('自定义标签', { exact: false }).fill('核心，待复核，核心');
  await editor.getByLabel('备注', { exact: true }).fill('观察窗口稳定性\n下一步检查换手');
  await editor.getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.getByRole('button', { name: '编辑收藏因子 动量因子', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '收藏分类 量价研究', exact: true }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '动量因子', exact: true }).click();
  await expect(page.getByRole('button', { name: '回测结果', exact: true })).toHaveClass('active');
  const experiment = await page.getByLabel('历次实验').inputValue();
  await page.getByRole('button', { name: '收藏参数组', exact: true }).click();
  await page.getByRole('dialog').getByLabel('收藏名称', { exact: true }).fill('20日配置');
  await page.getByRole('dialog').getByLabel('自定义标签', { exact: false }).fill('核心');
  await page.getByRole('dialog').getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '收藏本次实验', exact: true }).click();
  await page.getByRole('dialog').getByLabel('收藏名称', { exact: true }).fill('本次对照实验');
  await page.getByRole('dialog').getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await expect(page.locator('.favorite-card')).toHaveCount(4);
  await expect(page.locator('.favorite-card').filter({ hasText: '动量研究' })).toContainText('下一步检查换手');
  await page.getByLabel('筛选标签', { exact: true }).selectOption('核心');
  await expect(page.locator('.favorite-card')).toHaveCount(2);
  await page.getByLabel('收藏类型', { exact: true }).selectOption('parameter_group');
  await expect(page.locator('.favorite-card')).toHaveCount(1);
  await page.getByRole('button', { name: '查看参数组实验', exact: true }).click();
  await expect(page.getByText('正在浏览收藏参数组的历次实验', { exact: true })).toBeVisible();
  // The manual and mining records share this configuration; the 60-day run does not.
  await expect(page.getByLabel('历次实验').locator('option')).toHaveCount(2);
  for (const label of await page.getByLabel('历次实验').locator('option').allTextContents()) {
    expect(label).toContain('window=20');
    expect(label).not.toContain('window=60');
  }
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.getByRole('button', { name: '查看实验', exact: true }).click();
  await expect(page.getByLabel('历次实验')).toHaveValue(experiment);
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.getByRole('button', { name: '浏览分类', exact: true }).click();
  await expect(page.locator('.factor-metrics-table tbody tr')).toHaveCount(2);
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await page.getByRole('button', { name: '编辑收藏 动量研究', exact: true }).click();
  editor = page.getByRole('dialog', { name: '编辑收藏' });
  await expect(editor.getByLabel('备注', { exact: true })).toHaveValue('观察窗口稳定性\n下一步检查换手');
  await editor.getByLabel('自定义标签', { exact: false }).fill('已复核');
  await editor.getByLabel('备注', { exact: true }).fill('结论已更新');
  await editor.getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(editor).not.toBeVisible();
  await expect(page.locator('.favorite-card').filter({ hasText: '动量研究' })).toContainText('结论已更新');
  await page.getByRole('button', { name: '编辑收藏 动量研究', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '取消收藏', exact: true }).click();
  await expect(page.locator('.favorite-card')).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('favorite editor supports cancellation, Escape and narrow screens', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.getByRole('button', { name: '收藏因子 动量因子', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await expect(page.getByRole('heading', { name: '还没有收藏' })).toBeVisible();
  await page.getByRole('button', { name: '因子库', exact: true }).click();
  await page.getByRole('button', { name: '收藏因子 动量因子', exact: true }).click();
  await page.getByRole('dialog').getByLabel('自定义标签', { exact: false }).fill('长标签'.repeat(15));
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.getByRole('dialog').getByRole('button', { name: '保存收藏', exact: true }).click();
  await expect(page.getByRole('dialog')).not.toBeVisible();
  await page.getByRole('button', { name: '我的收藏', exact: true }).click();
  await expect(page.locator('.favorite-card')).toHaveCount(1);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
