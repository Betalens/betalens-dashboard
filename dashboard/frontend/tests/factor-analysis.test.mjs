import { test } from 'node:test';
import assert from 'node:assert/strict';
import { init, use } from 'echarts/core.js';
import { HeatmapChart } from 'echarts/charts.js';
import { GridComponent, TooltipComponent, DataZoomComponent, VisualMapComponent } from 'echarts/components.js';
import { SVGRenderer } from 'echarts/renderers.js';
import { factorColors, factorGroupICPalette, factorDiagnosticsOption, factorGroupICOption, factorGroupICHeight, factorGroupICMonths, factorPercent } from '../src/factor-analysis-options.ts';

use([HeatmapChart, GridComponent, TooltipComponent, DataZoomComponent, VisualMapComponent, SVGRenderer]);

const diagnostics = {
  id: 'factorDiagnostics', state: 'ready', schemaVersion: 1,
  columns: { date: Array.from({ length: 5001 }, (_, i) => `date-${i}`),
    ic: Array.from({ length: 5001 }, (_, i) => i === 1 ? null : i % 2 ? -.2 : .1),
    rollingIC: Array.from({ length: 5001 }, (_, i) => i < 11 ? null : .04) },
};
const heatmap = {
  id: 'factorGroupIC', state: 'ready', schemaVersion: 1,
  months: ['2025-01', '2025-02'], groups: Array.from({ length: 40 }, (_, i) => `G${i + 1}`), colorLimit: .7,
  columns: { month: ['2025-01', '2025-01', '2025-02', '2025-02'], group: ['G1', 'G2', 'G2', 'G40'],
    ic: [null, -.2, .1, 0], signalCount: [0, 3, 4, 2], minStocks: [null, 12, 15, 8], meanStocks: [null, 15.25, 18, 9] },
};

test('IC keeps every full-period point, backend rolling values and missing gaps', () => {
  const option = factorDiagnosticsOption(diagnostics);
  assert.equal(option.series[0].type, 'line');
  assert.equal(option.series[0].connectNulls, false);
  assert.equal(option.series[0].showSymbol, true);
  assert.equal(option.xAxis.data.length, 5001);
  assert.equal(option.series[0].data.length, 5001);
  assert.equal(option.series[0].data[1].value, null);
  assert.equal(option.series[0].data[3].itemStyle.color, factorColors.negative);
  assert.equal(option.series[0].data[0].itemStyle.color, factorColors.positive);
  assert.equal(option.series[1].data, diagnostics.columns.rollingIC);
  assert.equal(option.series[1].connectNulls, false);
  assert.equal(option.dataZoom[1].start, 0);
  assert.equal(option.dataZoom[1].end, 100);
});

test('monthly rates use percentages and empty IC columns still produce safe options', () => {
  assert.equal(factorPercent(.42), '42.00%');
  assert.equal(factorPercent(0), '0.00%');
  assert.equal(factorPercent(null), '—');
  const option = factorDiagnosticsOption({ ...diagnostics, columns: {} });
  assert.deepEqual(option.xAxis.data, []);
  assert.deepEqual(option.series[0].data, []);
});

test('missing months inside the source run extent stay in the grid as gray cells', () => {
  const sparse = { ...heatmap, months: ['2024-12', '2025-03'] };
  assert.deepEqual(factorGroupICMonths(sparse), ['2024-12', '2025-01', '2025-02', '2025-03']);
  const option = factorGroupICOption(sparse);
  assert.equal(option.series.flatMap(series => series.data).length, 4 * 40);
  assert.equal(option.series[1].data.filter(point => point.value[0] === 0).length, 40);
});

test('K40 uses the complete ordered grid, fixed symmetric full-period scale and a separate gray missing layer', () => {
  const option = factorGroupICOption(heatmap);
  assert.deepEqual(option.yAxis.data, heatmap.groups);
  assert.equal(option.yAxis.axisLabel.interval, 0);
  assert.equal(option.series.flatMap(series => series.data).length, 80);
  assert.equal(option.series[0].data.length, 3);
  assert.equal(option.series[1].data.length, 77);
  assert.equal(option.series[1].itemStyle.color, factorColors.missing);
  assert.deepEqual(option.visualMap[0].seriesIndex, [0]);
  assert.equal(option.visualMap[0].min, -.7);
  assert.equal(option.visualMap[0].max, .7);
  assert.equal(option.visualMap[0].calculable, false);
  assert.deepEqual(option.visualMap[0].inRange.color, factorGroupICPalette);
  assert.deepEqual(option.visualMap[1].seriesIndex, [1]);
  assert.equal(option.visualMap[1].show, false);
  assert.deepEqual(option.visualMap[1].pieces, [{ value: 0, color: factorColors.missing }]);
  assert.deepEqual(factorGroupICPalette, [
    '#8e2927', '#a53832', '#b4433b', '#bd4f47', '#c65a52', '#f7f7ed',
    '#3f9660', '#348653', '#2b794d', '#246f48', '#1d6744',
  ]);
  assert.equal(factorGroupICPalette[5], factorColors.zero);
  assert.deepEqual(option.visualMap[0].text, ['0.7000', '-0.7000']);
  assert.deepEqual(option.series[0].data.map(point => point.value[2]), [-.2, .1, 0]);
  assert.ok(factorGroupICHeight(heatmap) >= 40 * 17);
  assert.equal(option.dataZoom[0].filterMode, 'none');
  assert.equal(factorGroupICOption({ ...heatmap, columns: { ...heatmap.columns, ic: [null, -.01, .01, 0] } }).visualMap[0].max, .7);
});

test('all-zero and all-missing heatmaps have a usable symmetric neutral scale', () => {
  const option = factorGroupICOption({ ...heatmap, colorLimit: 0, columns: { ...heatmap.columns, ic: [null, 0, null, null] } });
  assert.equal(option.visualMap[0].min, -option.visualMap[0].max);
  assert.ok(option.visualMap[0].max > 0);
  assert.equal(option.series[0].data[0].ic, 0);
  assert.equal(option.series[1].data[0].ic, null);
});

test('ECharts renders both populated and missing heatmap cells without throwing', () => {
  for (const columns of [heatmap.columns, { ...heatmap.columns, ic: [null, null, null, null] }]) {
    const chart = init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 800 });
    try {
      chart.setOption(factorGroupICOption({ ...heatmap, columns }));
      const svg = chart.renderToSVGString();
      assert.match(svg, /<svg/);
      assert.match(svg, /#d1d5db/);
    } finally { chart.dispose(); }
  }
});

test('tooltips preserve sample counts, null values, raw IC units and untrusted names as text', () => {
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ textContent: '', children: [], appendChild(child) { this.children.push(child); } }) };
  try {
    const option = factorGroupICOption({ ...heatmap, groups: ['<img src=x onerror=alert(1)>', ...heatmap.groups] });
    const present = option.series[0].data.find(point => point.signalCount === 3);
    const text = option.tooltip.formatter({ data: present }).children.map(node => node.textContent).join('\n');
    assert.match(text, /IC：-0.2000/);
    assert.match(text, /有效信号数：3/);
    assert.match(text, /最少股票数：12/);
    assert.match(text, /平均股票数：15.25/);
    assert.match(text, /组内样本较少.*仅作描述性参考/);
    const missing = option.series[1].data.find(point => point.signalCount === 0);
    const missingText = option.tooltip.formatter({ data: missing }).children.map(node => node.textContent).join('\n');
    assert.match(missingText, /IC：—/);
    assert.match(missingText, /有效信号数：0/);
    const unsafe = option.tooltip.formatter({ data: option.series[1].data[0] });
    assert.ok(unsafe.children[0].textContent.includes('<img src=x onerror=alert(1)>'));
    assert.equal(unsafe.children[0].innerHTML, undefined);
    const icText = factorDiagnosticsOption(diagnostics).tooltip.formatter([{ dataIndex: 1 }]).children.map(node => node.textContent).join('\n');
    assert.match(icText, /IC：—/);
    assert.match(icText, /12 个有效信号滚动 IC：—/);
  } finally { globalThis.document = previous; }
});
