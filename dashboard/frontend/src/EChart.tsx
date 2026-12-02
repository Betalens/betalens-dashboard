import { useEffect, useRef, useState } from 'react';
import { init, use } from 'echarts/core';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { LineChart, BarChart, ScatterChart, HeatmapChart, CustomChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, VisualMapComponent,
  MarkLineComponent, AriaComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { ChartModel } from './chart-model';

use([LineChart, BarChart, ScatterChart, HeatmapChart, CustomChart, GridComponent, TooltipComponent,
  LegendComponent, DataZoomComponent, VisualMapComponent, MarkLineComponent, AriaComponent, CanvasRenderer]);
const palette = ['#2d66a8', '#278052', '#b94a48', '#8061a8', '#c57935', '#4a919e', '#ac6685'];
const percent = (v: number) => Number.isFinite(v) ? `${(v * 100).toFixed(1)}%` : '';

function options(model: ChartModel): EChartsCoreOption {
  const heat = model.heatmap;
  const categories = heat ? heat.x : [...new Set(model.series.flatMap(s => s.x).filter(v => v !== null))]
    .sort((a, b) => typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b)));
  if (!heat && !categories.every(v => typeof v === 'number' || /^\d{4}-\d{2}-\d{2}/.test(String(v)))) {
    categories.splice(0, categories.length, ...new Set(model.series.flatMap(s => s.x).filter(v => v !== null)));
  }
  const categoryIndex = new Map(categories.map((v, i) => [String(v), i]));
  const axisCount = Math.max(1, ...model.series.map(s => (s.axis || 0) + 1));
  const numeric = model.axis === 'value';
  const axes = Array.from({ length: axisCount }, (_, i) => ({ type: 'value', name: model.yTitles?.[i] || '',
    position: i === 0 ? 'left' : 'right', offset: i > 1 ? (i - 1) * 46 : 0,
    splitLine: { show: i === 0, lineStyle: { color: '#e5e9ee' } },
    axisLabel: { formatter: model.percentAxes?.includes(i) ? percent : undefined } }));
  const series: any[] = heat ? [{ name: model.title, type: 'heatmap', data: heat.values.filter(v => v[2] !== null),
    progressive: 1000, emphasis: { itemStyle: { borderWidth: 1, borderColor: '#314259' } } }]
    : model.series.map((s, i) => {
      const data = s.x.map((x, j) => {
        const point = { value: [numeric ? x : categoryIndex.get(String(x)), s.y[j]],
          itemStyle: s.colors ? { color: s.colors[j] } : undefined, labelText: s.labels?.[j] };
        return point;
      });
      return { name: s.name, type: s.type, data, yAxisIndex: s.axis || 0, connectNulls: false,
        showSymbol: s.type === 'scatter', symbol: s.symbol || 'circle', symbolRotate: s.rotate || 0,
        symbolSize: s.type === 'scatter' ? 8 : 4, animation: false,
        lineStyle: { width: 1.7, type: s.dashed ? 'dashed' : 'solid' },
        itemStyle: { color: s.color || palette[i % palette.length] },
        progressive: 2000, progressiveThreshold: 5000,
        tooltip: { valueFormatter: (v: unknown) => typeof v === 'number' ?
          model.percentAxes?.includes(s.axis || 0) ? percent(v) : Number(v.toPrecision(7)).toString() : String(v ?? '—') },
        markLine: { symbol: 'none', silent: true, label: { show: false }, data:
          (model.referenceLines || []).filter(r => (r.axis || 0) === (s.axis || 0)).map(r => ({ yAxis: r.value })) },
      };
    });
  model.series.forEach(s => {
    if (!s.errors) return;
    series.push({ type: 'custom', name: s.name, silent: true, yAxisIndex: s.axis || 0,
      data: s.x.map((x, i) => [numeric ? x : categoryIndex.get(String(x)), s.y[i], s.errors![i]]),
      renderItem: (_params: unknown, api: any) => {
        const value = api.value(1), error = api.value(2);
        if (value == null || error == null) return;
        const lo = api.coord([api.value(0), value - error]), hi = api.coord([api.value(0), value + error]);
        return { type: 'group', children: [
          { type: 'line', shape: { x1: lo[0], y1: lo[1], x2: hi[0], y2: hi[1] }, style: { stroke: '#53606f' } },
          ...[lo, hi].map(pt => ({ type: 'line', shape: { x1: pt[0] - 4, y1: pt[1], x2: pt[0] + 4, y2: pt[1] }, style: { stroke: '#53606f' } })) ] };
      } });
  });
  const heatValues = heat?.values.flatMap(v => v[2] === null ? [] : [v[2]]) || [];
  return { animation: false, color: palette, aria: { enabled: true },
    grid: { left: 65, right: axisCount > 1 ? 65 + (axisCount - 2) * 46 : 28, top: 55, bottom: heat ? 70 : model.zoom === false ? 35 : 65 },
    textStyle: { fontFamily: 'system-ui, sans-serif', color: '#53606f', fontSize: 11 },
    legend: { type: 'scroll', top: 6, selected: Object.fromEntries(model.series.map(s => [s.name, !s.hidden])) },
    tooltip: heat ? { trigger: 'item', formatter: (item: any) => {
      const [x, y, v] = item.value;
      // Return DOM nodes: archived names are data, never HTML.
      const node = document.createElement('div');
      node.textContent = `${heat.x[x]} / ${heat.y[y]} · ${v}${heat.counts ? ` · 评价记录 ${heat.counts[y]?.[x] ?? 0}` : ''}`;
      return node;
    } } : { trigger: model.series.some(s => s.type === 'scatter') ? 'item' : 'axis', confine: true,
      axisPointer: { type: 'cross' }, formatter: (params: any) => {
        const items = Array.isArray(params) ? params : [params];
        const node = document.createElement('div');
        items.forEach((item: any) => {
          const [x, y] = item.value || [];
          const series = model.series[item.seriesIndex];
          const line = document.createElement('div');
          const label = numeric ? x : categories[x];
          line.textContent = `${label ?? ''} · ${item.seriesName} · ${y == null ? '—' : model.percentAxes?.includes(series?.axis || 0) ? percent(y) : y}${item.data?.labelText ? ` · ${item.data.labelText}` : ''}`;
          node.appendChild(line);
        });
        return node;
      } },
    xAxis: { type: numeric ? 'value' : 'category', data: numeric ? undefined : categories,
      name: model.xTitle || '', boundaryGap: heat ? true : model.series.some(s => s.type === 'bar'),
      axisLabel: { hideOverlap: true }, splitLine: { show: numeric } },
    yAxis: heat ? { type: 'category', data: heat.y, name: model.yTitles?.[0] || '' } : axes,
    dataZoom: model.zoom === false || heat ? [] : [{ type: 'inside', filterMode: 'none' }, { type: 'slider', bottom: 8, height: 20, filterMode: 'none' }],
    visualMap: heat ? { min: Math.min(0, ...heatValues), max: Math.max(0, ...heatValues), orient: 'horizontal', left: 'center', bottom: 3,
      inRange: { color: ['#b93732', '#f7f7ed', '#247b6a'] }, calculable: true } : undefined,
    series };
}

export default function EChart({ model, onRange }: { model: ChartModel; onRange?: (from?: string, to?: string) => void }) {
  const node = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | undefined>(undefined);
  const title = useRef(model.title); title.current = model.title;
  const rangeCallback = useRef(onRange); rangeCallback.current = onRange;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const instance = init(node.current!, undefined, { renderer: 'canvas' });
    chart.current = instance;
    let frame = 0; let zoomTimer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame); frame = requestAnimationFrame(() => instance.resize());
    });
    observer.observe(node.current!);
    instance.on('finished', () => {
      setReady(true);
      node.current?.dispatchEvent(new CustomEvent('betalens:chart-ready', { bubbles: true, composed: true, detail: { title: title.current, time: performance.now() } }));
    });
    instance.on('datazoom', () => {
      if (!rangeCallback.current) return;
      clearTimeout(zoomTimer);
      zoomTimer = setTimeout(() => {
        const option = instance.getOption() as any;
        const zoom = option.dataZoom?.[0]; const axis = option.xAxis?.[0]?.data;
        if (!zoom || !axis?.length) return;
        const a = axis[Math.round((zoom.start || 0) / 100 * (axis.length - 1))];
        const b = axis[Math.round((zoom.end ?? 100) / 100 * (axis.length - 1))];
        if (typeof a === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a)) rangeCallback.current?.(a, b);
      }, 180);
    });
    return () => { clearTimeout(zoomTimer); cancelAnimationFrame(frame); observer.disconnect(); instance.dispose(); chart.current = undefined; };
  }, []);
  useEffect(() => {
    setReady(false);
    chart.current?.setOption(options(model), { notMerge: true, lazyUpdate: true });
  }, [model]);
  return <div className="echart-view" data-ready={ready ? 'true' : 'false'}>
    <div className="chart-toolbar"><span>{model.title}</span><span>
      <button type="button" onClick={() => { chart.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 }); rangeCallback.current?.(); }}>重置</button>
      <button type="button" onClick={() => { const href = chart.current?.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#fff' });
        if (href) { const a = document.createElement('a'); a.href = href; a.download = `${model.title}.png`; a.click(); } }}>导出 PNG</button>
    </span></div>
    <div ref={node} role="img" aria-label={model.title} className="echart" style={{ width: '100%', height: model.height || 320 }}/>
  </div>;
}
