/** Browser measurements against a running read-only experiment viewer.
 * node scripts/benchmark-viewer.mjs --url http://127.0.0.1:8022 --factor lra_yoy --samples 30
 * Uses a fresh browser context per sample; the server's worker/cache stay warm.
 */
import { chromium } from '../experiment-dashboard/node_modules/playwright-core/index.mjs';
import { writeFile } from 'node:fs/promises';
const args = process.argv.slice(2);
const arg = (key, fallback) => args.includes(key) ? args[args.indexOf(key) + 1] : fallback;
const base = arg('--url', 'http://127.0.0.1:8022');
const factor = arg('--factor');
if (!factor) throw new Error('--factor is required');
const samples = Number(arg('--samples', '30'));
if (!Number.isInteger(samples) || samples < 1) throw new Error('--samples must be positive');
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (let i = 0; i < samples; i++) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    const page = await context.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.addInitScript(() => {
      window.__longTasks = [];
      window.__chartReady = [];
      window.addEventListener('betalens:chart-ready', event => window.__chartReady.push(event.detail));
      new PerformanceObserver(list => window.__longTasks.push(...list.getEntries().map(e => e.duration))).observe({ type: 'longtask', buffered: true });
    });
    await page.goto(base);
    await page.getByLabel('搜索因子').fill(factor);
    const open = page.getByRole('button', { name: factor, exact: true });
    await open.waitFor();
    let summaryMs;
    page.on('response', response => {
      if (response.url().includes('/summary') && response.status() === 200) summaryMs = performance.now() - start;
    });
    await page.evaluate(() => { window.__chartReady = []; window.__start = performance.now(); });
    const start = performance.now();
    await open.click();
    const ready = page.locator('[data-resource=nav] .echart-view[data-ready=true], [data-resource=timingNav] .echart-view[data-ready=true]').first();
    await ready.waitFor({ state: 'attached' });
    const firstChartMs = await page.evaluate(() => window.__chartReady[0].time - window.__start);
    await ready.scrollIntoViewIfNeeded();
    const chartNode = ready.locator('[role=img]');
    const box = await chartNode.boundingBox();
    const interaction = async (event, action) => {
      await chartNode.evaluate((node, event) => {
        window.__interaction = undefined;
        node.addEventListener(event, () => {
          const start = performance.now();
          requestAnimationFrame(() => requestAnimationFrame(() => { window.__interaction = performance.now() - start; }));
        }, { once: true, capture: true });
      }, event);
      await action();
      await page.waitForFunction(() => window.__interaction !== undefined);
      return page.evaluate(() => window.__interaction);
    };
    const hoverMs = await interaction('pointermove', () => page.mouse.move(box.x + box.width / 2, box.y + box.height / 2));
    const legendMs = await interaction('click', () => page.mouse.click(box.x + box.width / 2, box.y + 12));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    const zoomMs = await interaction('wheel', () => page.mouse.wheel(0, -100));
    // The trades tab unmounts charts. Returning exercises the shared browser cache.
    await page.getByRole('button', { name: '交易详情', exact: true }).click();
    await page.evaluate(() => { window.__chartReady = []; window.__start = performance.now(); });
    await page.getByRole('button', { name: /^(收益概述|择时概览)$/ }).click();
    await ready.waitFor({ state: 'attached' });
    const cachedSwitchMs = await page.evaluate(() => window.__chartReady[0].time - window.__start);
    const longTasks = await page.evaluate(() => window.__longTasks);
    if (errors.length) throw new Error(errors.join('\n'));
    results.push({ summaryMs, firstChartMs, cachedSwitchMs, hoverMs, legendMs, zoomMs, maxLongTaskMs: Math.max(0, ...longTasks) });
    console.error(`${factor}: ${i + 1}/${samples} first=${firstChartMs.toFixed(1)}ms cached=${cachedSwitchMs.toFixed(1)}ms`);
    await context.close();
  }
} finally { await browser.close(); }
const keys = Object.keys(results[0]);
const stats = Object.fromEntries(keys.map(key => {
  const sorted = results.map(r => r[key]).sort((a, b) => a - b);
  return [key, { p50: sorted[Math.floor((samples - 1) * .5)], p95: sorted[Math.ceil((samples - 1) * .95)] }];
}));
const report = { factor, samples, conditions: 'Fresh Chromium context, loopback HTTP, warm server worker/cache; interactions measure browser input event to two animation frames (next paint), excluding automation delivery time.', stats, results };
console.log(JSON.stringify(report, null, 2));
if (arg('--output')) await writeFile(arg('--output'), JSON.stringify(report, null, 2) + '\n');
if (stats.summaryMs.p95 > 1000 || stats.firstChartMs.p95 > 2000 || stats.cachedSwitchMs.p95 > 500 || Math.max(stats.hoverMs.p95, stats.legendMs.p95, stats.zoomMs.p95) > 100) process.exitCode = 1;
