import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { resolve, basename } from 'node:path';

const diagnostics = {
  id: 'factorDiagnostics', schemaVersion: 1, state: 'ready',
  columns: { date: ['2024-01-31', '2024-02-29', '2024-03-31'], ic: [.1, null, -.2], rollingIC: [null, null, null] },
  metrics: { monthlyMonotonicity: .42, longShortT: -1.5, icMean: -.05, icir: null, validMonths: 100, monotonicMonths: 42 },
  context: { nGroups: 40, direction: 'negative' }, warnings: ['不足 12 个有效信号，滚动 IC 暂缺'],
};
const groupIC = {
  id: 'factorGroupIC', schemaVersion: 1, state: 'ready', months: ['2024-01', '2024-02', '2024-03'],
  groups: Array.from({ length: 40 }, (_, i) => `G${i + 1}`), colorLimit: .65, warnings: [],
  columns: { month: ['2024-01', '2024-02', '2024-03'], group: ['G1', 'G2', 'G40'],
    ic: [null, -.2, .65], signalCount: [0, 3, 4], minStocks: [null, 12, 8], meanStocks: [null, 15.25, 9] },
};

async function catalog(page: Page, enabled = true) {
  await page.route('**/api/experiments/*/summary?*', async route => {
    const response = await route.fetch();
    const summary = await response.json();
    const descriptors = summary.chartCatalog.filter((d: { id: string }) => !['factorDiagnostics', 'factorGroupIC'].includes(d.id));
    if (enabled) descriptors.splice(descriptors.findIndex((d: { id: string }) => d.id === 'groupFinal') + 1, 0,
      { id: 'factorDiagnostics', title: '因子诊断' }, { id: 'factorGroupIC', title: '分组 IC' });
    await route.fulfill({ response, json: { ...summary, chartCatalog: descriptors } });
  });
}

async function openHistory(page: Page) {
  await page.goto('/');
  await page.getByRole('link', { name: '20日动量', exact: true }).click();
  await expect(page.locator('.dashboard-result-surface .metric-block-title').first()).toBeVisible();
}

test('history renders one shared section, loads resources independently and keeps zoom local', async ({ page }, testInfo) => {
  const errors: string[] = [];
  const requests: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => {
    requests.push(route.request().url());
    return route.fulfill({ json: diagnostics });
  });
  await page.route('**/charts/factorGroupIC?*', async route => {
    requests.push(route.request().url());
    await delayed;
    await route.fulfill({ json: { ...groupIC, groups: groupIC.groups.slice(0, 10) } });
  });
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await expect(section).toHaveCount(1);
  expect(await section.evaluate(node => node.previousElementSibling?.getAttribute('data-resource'))).toBe('groupFinal');
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.metric-tile strong')).toHaveText(['42.00%', '-1.5000', '-0.0500', '—']);
  await expect(section.locator('.metric-tile small')).toHaveText('42/100 单调/有效月份');
  await expect(section.getByRole('img', { name: 'IC 序列与 12 个有效信号滚动均值' })).toBeVisible();
  await expect(section.locator('[data-resource=factorGroupIC]')).toHaveAttribute('aria-busy', 'true');
  release();
  const heat = section.getByRole('img', { name: '月度分组 IC', exact: true });
  await expect(heat.locator('canvas').first()).toBeAttached();
  expect((await heat.boundingBox())!.height).toBe(280);
  expect(await section.locator('.factor-analysis-charts').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(2);
  const plots = await section.locator('.factor-analysis-resource').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right };
  }));
  expect(plots[1].x).toBeGreaterThanOrEqual(plots[0].right);
  expect(Math.abs(plots[1].y - plots[0].y)).toBeLessThan(2);
  expect((await section.boundingBox())!.height).toBeLessThanOrEqual(550);
  await section.screenshot({ path: testInfo.outputPath('factor-analysis-desktop.png') });
  await section.locator('summary').first().click();
  await expect(section.getByText('不足 12 个有效信号，滚动 IC 暂缺')).toBeVisible();
  await section.getByRole('button', { name: '重置月度分组 IC', exact: true }).click();
  await section.getByRole('button', { name: '重置IC 序列与 12 个有效信号滚动均值', exact: true }).click();
  await expect.poll(() => requests.length).toBe(2);
  expect(requests.every(url => !/[?&]date_(from|to)=/.test(url))).toBe(true);
  const download = page.waitForEvent('download');
  await section.getByRole('button', { name: '导出月度分组 IC PNG' }).click();
  expect((await download).suggestedFilename()).toBe('月度分组 IC.png');
  expect(errors).toEqual([]);
});

test('IC-only resources show unknown monthly samples without a false short-sample warning', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => route.fulfill({ json: {
    ...diagnostics, metrics: { ...diagnostics.metrics, monthlyMonotonicity: null, longShortT: null, validMonths: null, monotonicMonths: null },
  } }));
  await page.route('**/charts/factorGroupIC?*', route => route.fulfill({ json: groupIC }));
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.metric-tile strong')).toHaveText(['—', '—', '-0.0500', '—']);
  await expect(section.getByText('月度样本不可用', { exact: true })).toBeVisible();
  await expect(section.getByText('有效月份少于 60，样本较少')).toHaveCount(0);
  await expect(section.locator('[data-resource=factorDiagnostics] canvas').first()).toBeAttached();
  expect(errors).toEqual([]);
});

test('online Dashboard executes the shared result flow with two chart columns', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const dist = resolve(import.meta.dirname, '../../dashboard/frontend/dist');
  await page.route('**/online-smoke', route => route.fulfill({ path: resolve(dist, 'index.html'), contentType: 'text/html' }));
  const html = await readFile(resolve(dist, 'index.html'), 'utf8');
  const asset = html.match(/src="\/assets\/([^"]+)"/)![1];
  await page.route('**/assets/*', async route => {
    const name = basename(new URL(route.request().url()).pathname);
    try { await route.fulfill({ path: resolve(dist, 'assets', name), contentType: name.endsWith('.css') ? 'text/css' : 'text/javascript' }); }
    catch { await route.continue(); }
  });
  const factor = { factor_class: 'test', name: 'online-factor', strategy_type: 'cross_sectional',
    formula: 'x', logic: '', source: 'fixture', inputs: {}, defaults: { weight_mode: 'classic-long-short', n_quantiles: 10 } };
  const run = { run_id: 'online-fixture', status: 'completed', factor_class: 'test', name: factor.name,
    started_at: null, finished_at: null, elapsed_seconds: 1, error: null, log_size: 0 };
  await page.route('**/api/factors?*', route => route.fulfill({ json: [factor] }));
  await page.route('**/api/factors/test/online-factor', route => route.fulfill({ json: { ...factor, doc: '', compute_kwargs: {}, script_path: '', factor_dir: '' } }));
  await page.route('**/api/runs', route => route.fulfill({ json: { run_id: run.run_id } }));
  await page.route('**/api/runs/online-fixture', route => route.fulfill({ json: run }));
  await page.route('**/api/runs/online-fixture/logs', route => route.fulfill({ contentType: 'text/event-stream', body: 'event: close\ndata: {}\n\n' }));
  await page.route('**/api/runs/online-fixture/summary', route => route.fulfill({ json: {
    schemaVersion: 1, run, chartCatalog: ['groupFinal', 'factorDiagnostics', 'factorGroupIC'].map(id => ({ id, title: id })),
    metrics: [], availability: { raw: true }, factor: { class: 'test', name: factor.name, parameters: {}, compute_kwargs: {} },
    tables: { trades: { total: 0, columns: [] }, positions: { total: 0, columns: [] } }, downloads: {},
  } }));
  await page.route('**/api/runs/online-fixture/charts/*', route => {
    const id = new URL(route.request().url()).pathname.split('/').pop();
    return route.fulfill({ json: id === 'factorDiagnostics' ? diagnostics : id === 'factorGroupIC'
      ? { ...groupIC, groups: groupIC.groups.slice(0, 10) }
      : { id, schemaVersion: 1, state: 'ready', columns: { group: ['G1', 'G10'], cumulativeReturn: [-.1, .2] } } });
  });
  await page.goto('/online-smoke');
  expect(asset).toContain('.js');
  await page.getByRole('button', { name: /online-factor/ }).click();
  await page.getByRole('button', { name: '运行回测' }).click();
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.metric-tile strong').first()).toHaveText('42.00%');
  await expect(section.locator('[data-resource=factorGroupIC] canvas').first()).toBeAttached();
  expect(await section.evaluate(node => node.getRootNode() === document)).toBe(true);
  const boxes = await section.locator('.factor-analysis-resource').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect(); return { x: box.x, y: box.y, right: box.right };
  }));
  expect(boxes[1].x).toBeGreaterThanOrEqual(boxes[0].right);
  expect(Math.abs(boxes[1].y - boxes[0].y)).toBeLessThan(2);
  await section.screenshot({ path: testInfo.outputPath('factor-analysis-online.png') });
  expect(errors).toEqual([]);
});

test('K40 missing cells show sample tooltips and the section fits a mobile history surface', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => route.fulfill({ json: diagnostics }));
  await page.route('**/charts/factorGroupIC?*', route => route.fulfill({ json: groupIC }));
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  const heatResource = section.locator('[data-resource=factorGroupIC]');
  await expect(heatResource.getByRole('img')).toBeAttached();
  await heatResource.getByRole('button', { name: '重置月度分组 IC', exact: true }).scrollIntoViewIfNeeded();
  const heat = heatResource.getByRole('img');
  const box = (await heat.boundingBox())!;
  expect(box.height).toBeGreaterThan(40 * 17);
  await page.mouse.move(box.x + 52 + (box.width - 68) / 6, box.y + 12 + (box.height - 100) / 80);
  await expect(heatResource.getByText('有效信号数：0', { exact: true })).toBeVisible();
  await expect(heatResource.getByText('IC：—', { exact: true })).toBeVisible();
  expect(await section.locator('.factor-analysis-metrics').evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(2);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(await section.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await section.screenshot({ path: testInfo.outputPath('factor-analysis-mobile.png') });
});

test('monthly-only and unavailable resources safely accept empty columns and show sample guidance', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => route.fulfill({ json: {
    ...diagnostics, columns: {}, metrics: { ...diagnostics.metrics, monthlyMonotonicity: 0, validMonths: 118, monotonicMonths: 0 },
  } }));
  await page.route('**/charts/factorGroupIC?*', route => route.fulfill({ json: { ...groupIC, state: 'unavailable', columns: {}, months: [], groups: [] } }));
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.locator('.metric-tile strong').first()).toHaveText('0.00%');
  await expect(section.locator('.metric-tile small')).toHaveText('0/118 单调/有效月份');
  await expect(section.getByText('IC 序列与 12 个有效信号滚动均值暂无可展示数据')).toBeVisible();
  await expect(section.locator('[data-resource=factorGroupIC]')).toContainText('暂无可展示数据');
  await expect(section.locator('canvas')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('fewer than 60 valid months show a short sample warning', async ({ page }) => {
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => route.fulfill({ json: {
    ...diagnostics, columns: {}, metrics: { ...diagnostics.metrics, validMonths: 3, monotonicMonths: 0, monthlyMonotonicity: 0 },
  } }));
  await page.route('**/charts/factorGroupIC?*', route => route.fulfill({ json: groupIC }));
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByText('有效月份少于 60，样本较少')).toBeVisible();
});

test('a failed diagnostics resource retries without blocking or refetching the heatmap', async ({ page }) => {
  let attempts = 0, heatRequests = 0;
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => ++attempts === 1
    ? route.fulfill({ status: 500, json: { detail: 'diagnostics fixture failed' } })
    : route.fulfill({ json: diagnostics }));
  await page.route('**/charts/factorGroupIC?*', route => { heatRequests++; return route.fulfill({ json: groupIC }); });
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('alert')).toContainText('diagnostics fixture failed');
  await expect(section.locator('[data-resource=factorGroupIC] canvas').first()).toBeAttached();
  await section.getByRole('button', { name: '重试IC 序列与 12 个有效信号滚动均值' }).click();
  await expect(section.locator('.metric-tile strong').first()).toHaveText('42.00%');
  expect(attempts).toBe(2);
  expect(heatRequests).toBe(1);
});

test('legacy catalogs render generic charts without requesting factor analysis', async ({ page }) => {
  const requests: string[] = [];
  await catalog(page, false);
  page.on('request', request => { if (/\/charts\/factor(Diagnostics|GroupIC)/.test(request.url())) requests.push(request.url()); });
  await openHistory(page);
  await page.locator('[data-resource=groupFinal]').scrollIntoViewIfNeeded();
  await expect(page.locator('[data-resource=groupFinal] .echart-view[data-ready=true]')).toBeVisible();
  await expect(page.getByRole('region', { name: '因子单调性与 IC 分析' })).toHaveCount(0);
  expect(requests).toEqual([]);
});

test('a chart render failure preserves the other chart and the result page', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await catalog(page);
  await page.route('**/charts/factorDiagnostics?*', route => route.fulfill({ json: {
    ...diagnostics, columns: { ...diagnostics.columns, ic: { malformed: true } },
  } }));
  await page.route('**/charts/factorGroupIC?*', route => route.fulfill({ json: groupIC }));
  await openHistory(page);
  const section = page.getByRole('region', { name: '因子单调性与 IC 分析' });
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('alert')).toContainText('图表暂时无法显示，其他结果仍可查看。');
  await expect(section.getByRole('button', { name: '重新显示图表' })).toBeVisible();
  await expect(section.locator('[data-resource=factorGroupIC] canvas').first()).toBeAttached();
  await expect(page.locator('.dashboard-result-surface')).toBeVisible();
  expect(errors).toEqual([]);
});
