import type { EChartsCoreOption } from 'echarts/core';
import type { FactorDiagnosticsResource, FactorGroupICResource } from './chart-model';

export const factorColors = { negative: '#b93732', positive: '#278052', missing: '#d1d5db', zero: '#f7f7ed' };
// Evenly spaced IC stops from -L to +L; saturation rises quickly away from zero.
export const factorGroupICPalette = [
  '#8e2927', '#a53832', '#b4433b', '#bd4f47', '#c65a52', '#f7f7ed',
  '#3f9660', '#348653', '#2b794d', '#246f48', '#1d6744',
];
export const factorNumber = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(4) : '—';
export const factorPercent = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : '—';
export function factorWarning(warning: string) {
  if (warning.startsWith('Exchange calendar unavailable:')) return '缺少交易所日历：区间内月份端点依赖后续净值记录，无法核实逐日交易完整性；末月需有日历月末净值，或运行结束于更晚月份。';
  if (warning.startsWith('Coverage is missing or incomplete:')) return '覆盖数据缺失或不完整：缺失处股票数未经核实；已确认样本过少的月份仍被排除。';
  const messages: Record<string, string> = {
    'Monthly diagnostics unavailable: missing group NAV': '缺少分组净值，无法计算月度诊断。',
    'Monthly diagnostics unavailable: missing captured direction': '归档未记录因子方向，无法计算月度诊断。',
    'IC unavailable: missing factor values': '缺少因子值，无法计算 IC。',
    'Group IC unavailable: missing factor values, forward returns or group count': '缺少因子值、后续收益或组数，无法计算组内 IC。',
  };
  return messages[warning] || warning;
}
const node = (lines: string[]) => {
  const element = document.createElement('div');
  lines.forEach(text => { const line = document.createElement('div'); line.textContent = text; element.appendChild(line); });
  return element;
};
const base: EChartsCoreOption = {
  animation: false, aria: { enabled: true },
  textStyle: { fontFamily: 'system-ui, sans-serif', color: '#53606f', fontSize: 11 },
};
const zoom = [
  { type: 'inside', xAxisIndex: 0, filterMode: 'none', zoomOnMouseWheel: 'ctrl' },
  { type: 'slider', xAxisIndex: 0, bottom: 6, height: 20, filterMode: 'none', start: 0, end: 100 },
];

export function factorDiagnosticsOption(resource: FactorDiagnosticsResource): EChartsCoreOption {
  const { date = [], ic = [], rollingIC = [] } = resource.columns;
  return { ...base,
    grid: { left: 52, right: 16, top: 38, bottom: 60 },
    legend: { type: 'scroll', top: 0, data: ['IC', '12 个有效信号滚动 IC'] },
    xAxis: { type: 'category', data: date, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'value', name: 'IC', splitLine: { lineStyle: { color: '#e5e9ee' } } },
    dataZoom: zoom,
    tooltip: { trigger: 'axis', confine: true, formatter: (params: any) => {
      const index = (Array.isArray(params) ? params[0] : params)?.dataIndex;
      return node([date[index] || '', `IC：${factorNumber(ic[index])}`, `12 个有效信号滚动 IC：${factorNumber(rollingIC[index])}`]);
    } },
    series: [
      { name: 'IC', type: 'line', data: ic.map(value => ({ value,
        itemStyle: { color: value == null ? factorColors.missing : value < 0 ? factorColors.negative : value > 0 ? factorColors.positive : factorColors.zero } })),
        connectNulls: false, showSymbol: true, symbolSize: 4,
        itemStyle: { color: '#6b83a0' }, lineStyle: { color: '#6b83a0', width: 1 } },
      { name: '12 个有效信号滚动 IC', type: 'line', data: rollingIC, connectNulls: false,
        showSymbol: false, itemStyle: { color: '#2d66a8' }, lineStyle: { width: 2 } },
    ],
  };
}

export const factorGroupICHeight = (resource: FactorGroupICResource) => Math.max(280, resource.groups.length * 17 + 110);

export function factorGroupICMonths(resource: FactorGroupICResource) {
  // The resource axis includes the run/scope boundaries, even if their cells are missing.
  const supplied = [...new Set(resource.months)].sort();
  if (!supplied.length) return [];
  const index = (month: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
    ? Number(month.slice(0, 4)) * 12 + Number(month.slice(5)) - 1 : NaN;
  const first = index(supplied[0]), last = index(supplied[supplied.length - 1]);
  if (!Number.isFinite(first) || !Number.isFinite(last)) return supplied;
  return Array.from({ length: last - first + 1 }, (_, i) => {
    const month = first + i;
    return `${String(Math.floor(month / 12)).padStart(4, '0')}-${String(month % 12 + 1).padStart(2, '0')}`;
  });
}

export function factorGroupICOption(resource: FactorGroupICResource): EChartsCoreOption {
  const { groups, columns: c } = resource;
  const months = factorGroupICMonths(resource);
  const rows = new Map((c.month || []).map((month, i) => [JSON.stringify([month, c.group[i]]), i]));
  const present: unknown[] = [], missing: unknown[] = [];
  groups.forEach((group, y) => months.forEach((month, x) => {
    const index = rows.get(JSON.stringify([month, group]));
    const value = index === undefined ? null : c.ic[index];
    const valid = typeof value === 'number' && Number.isFinite(value);
    const point = { value: [x, y, valid ? value : 0], ic: valid ? value : null,
      signalCount: index === undefined ? null : c.signalCount[index],
      minStocks: index === undefined ? null : c.minStocks[index],
      meanStocks: index === undefined ? null : c.meanStocks[index] };
    (valid ? present : missing).push(point);
  }));
  // The source supplies the full-period limit. Local zoom never recomputes it.
  const limit = Number.isFinite(resource.colorLimit) && resource.colorLimit > 0 ? resource.colorLimit : 1;
  return { ...base,
    grid: { left: 52, right: 16, top: 12, bottom: 88 },
    xAxis: { type: 'category', data: months, splitArea: { show: false }, axisLabel: { hideOverlap: true } },
    yAxis: { type: 'category', data: groups, inverse: true, axisLabel: { interval: 0 } },
    dataZoom: zoom,
    visualMap: [{ min: -limit, max: limit, dimension: 2, seriesIndex: [0], orient: 'horizontal',
      left: 'center', bottom: 36, itemWidth: 10, itemHeight: 130, calculable: false,
      text: [factorNumber(limit), factorNumber(-limit)], textGap: 6, textStyle: { fontSize: 10 },
      inRange: { color: factorGroupICPalette },
      formatter: (value: number) => factorNumber(value) },
      // Every heatmap series requires a visualMap, including the gray missing cells.
      { type: 'piecewise', show: false, dimension: 2, seriesIndex: [1],
        pieces: [{ value: 0, color: factorColors.missing }] }],
    tooltip: { trigger: 'item', confine: true, formatter: (item: any) => {
      const p = item.data, [x, y] = p.value;
      const lines = [`${months[x]} / ${groups[y]}`, `IC：${factorNumber(p.ic)}`,
        `有效信号数：${p.signalCount ?? '—'}`, `最少股票数：${p.minStocks ?? '—'}`,
        `平均股票数：${p.meanStocks == null ? '—' : Number(p.meanStocks.toFixed(2))}`];
      if (typeof p.minStocks === 'number' && p.minStocks < 20) lines.push('组内样本较少（最少股票数 < 20），仅作描述性参考。');
      return node(lines);
    } },
    series: [
      { name: '月度分组 IC', type: 'heatmap', data: present, progressive: 0,
        emphasis: { itemStyle: { borderWidth: 1, borderColor: '#314259' } } },
      { name: '缺失', type: 'heatmap', data: missing, progressive: 0,
        itemStyle: { color: factorColors.missing },
        emphasis: { itemStyle: { color: factorColors.missing, borderWidth: 1, borderColor: '#314259' } } },
    ],
  };
}
