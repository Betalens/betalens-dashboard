import { Fragment, useEffect, useMemo, useState } from 'react';
import ChartView, { useNearViewport } from './ChartView';
import FactorAnalysis from './FactorAnalysis';
import ChartErrorBoundary from './ChartErrorBoundary';
import { isFactorAnalysisResource } from './chart-model';
import type { ChartModel, StandardChartResource, ChartSeries, ChartOptions, Point } from './chart-model';
import { useResultClient } from './result-client';
import type { FactorProfiling, Metric, ResultSummary } from './types';

const value = (v: unknown, percent = false) => typeof v === 'number' ? percent ? `${(v * 100).toFixed(2)}%` :
  Number(v.toPrecision(7)).toLocaleString('zh-CN', { maximumFractionDigits: 6 }) : String(v ?? '—');
function MetricBlocks({ metrics }: { metrics: Metric[] }) {
  const groups = [...new Set(metrics.map(m => m.group || 'raw'))];
  const titles: Record<string, string> = { raw: '裸指标', excess: '超额指标', trade: '交易胜率赔率', position: '仓位暴露', return: '收益风险', prediction: '预测收益能力' };
  return <div className="metric-columns">{groups.map(group => <div className="metric-block" key={group}>
    <div className="metric-block-title">{titles[group] || group}</div><div className="metrics-grid">
      {metrics.filter(m => (m.group || 'raw') === group).map(m => <div className="metric-tile" key={m.label}>
        <span>{m.label}</span><strong>{value(m.value, m.format === 'percent')}</strong></div>)}
    </div></div>)}</div>;
}

function Rows({ rows }: { rows: Array<Record<string, unknown>> }) {
  const keys = [...new Set(rows.flatMap(row => Object.keys(row)))];
  if (!rows.length) return <div className="table-empty">无可展示数据</div>;
  return <div className="table-wrap"><table><thead><tr>{keys.map(k => <th key={k}>{k}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{keys.map(k => <td key={k}>{value(row[k])}</td>)}</tr>)}</tbody></table></div>;
}

export function resourceModel(resource: StandardChartResource, title: string): ChartModel | null {
  const c = resource.columns;
  const col = (name: string) => c[name] || [];
  const s = (name: string, y: string, type: ChartSeries['type'] = 'line', axis = 0, x = 'date'): ChartSeries =>
    ({ name, x: col(x), y: col(y), type, axis });
  const model: ChartModel = { title, height: 340, series: [], zoom: true };
  if (resource.id === 'nav') model.series = [s('策略净值', 'nav')];
  else if (resource.id === 'dailyPnl') model.series = [{ ...s('每日盈亏', 'pnl', 'bar'), colors: col('pnl').map(v => Number(v) >= 0 ? '#6a9f42' : '#8061a8') }];
  else if (resource.id === 'groupNav') {
    model.series = Object.keys(c).filter(k => k !== 'date').sort((a, b) => Number(a.replace('G', '')) - Number(b.replace('G', ''))).map(k => s(k, k));
    model.percentAxes = [0]; model.height = 400;
  } else if (resource.id === 'groupFinal') {
    model.series = [s('累计收益', 'cumulativeReturn', 'bar', 0, 'group')]; model.percentAxes = [0]; model.zoom = false;
  } else if (resource.id === 'annualTrade') {
    model.series = [s('平均单笔收益', 'avgReturn', 'bar', 0, 'year'), s('胜率', 'winRate', 'line', 1, 'year')];
    model.percentAxes = [0, 1]; model.yTitles = ['收益', '胜率']; model.referenceLines = [{ value: .5, axis: 1 }]; model.zoom = false;
  } else if (resource.id === 'timingNav') {
    model.series = [s('策略净值', 'nav'), s('标的价格', 'price', 'line', 1), { ...s('仓位', 'position', 'bar', 2), color: '#e9b6b6' }];
    const markers = resource.markers || {};
    ['buy', 'sell'].forEach(side => {
      const indices = (markers.side || []).flatMap((v, i) => v === side ? [i] : []);
      model.series.push({ name: side === 'buy' ? '买入' : '卖出', type: 'scatter', axis: 1,
        x: indices.map(i => markers.date[i]), y: indices.map(i => markers.price[i]),
        labels: indices.map(i => `${markers.code[i]} · 成交价 ${markers.tradePrice[i]}`),
        color: side === 'buy' ? '#b93732' : '#278052', symbol: 'triangle', rotate: side === 'buy' ? 0 : 180 });
    });
    model.percentAxes = [2]; model.yTitles = ['净值', '价格', '仓位']; model.height = 400;
  } else if (resource.id === 'timingPnl') {
    model.series = [s('每日盈亏', 'pnl', 'bar'), s('回撤', 'drawdown', 'line', 1)]; model.percentAxes = [1];
  } else if (resource.id === 'timingPrediction') {
    model.series = [s('信号样本', 'fwdReturn', 'scatter', 0, 'factor')]; model.axis = 'value'; model.xTitle = '因子值'; model.percentAxes = [0];
  } else if (resource.id === 'timingForward') {
    model.series = [s('平均收益', 'avgReturn', 'line', 0, 'horizon'), s('样本数', 'sampleCount', 'bar', 1, 'horizon')];
    model.percentAxes = [0]; model.xTitle = '开仓后交易日'; model.zoom = false;
  } else if (resource.id === 'timingTrades') {
    model.series = [s('单笔收益', 'return', 'bar', 0, 'tradeNo')]; model.percentAxes = [0]; model.xTitle = '交易序号';
  }
  return model.series.some(series => series.x.length) ? model : null;
}

function profileModels(profile: FactorProfiling): ChartModel[] {
  const series = (rows: Array<Record<string, Point>>, x: string, y: string, name: string, type: ChartSeries['type'] = 'line', axis = 0): ChartSeries =>
    ({ name, type, axis, x: rows.map(r => r[x]), y: rows.map(r => r[y]) });
  const chart = (title: string, entries: ChartSeries[], percents: number[] = [], numeric = false): ChartModel =>
    ({ title, series: entries, percentAxes: percents, axis: numeric ? 'value' : 'category', height: 300, zoom: !numeric });
  return [chart('因子值分布函数', [series(profile.histogram, 'mid', 'count', '样本数', 'bar')], [], true),
    chart('因子覆盖率', [series(profile.timeseries, 'date', 'coverage', '覆盖率')], [0]),
    chart('极值占比', [series(profile.timeseries, 'date', 'outlierRatio', '极值占比', 'bar')], [0]),
    chart('Rank 自相关', [{ ...series(profile.autocorrelation, 'lag', 'mean', 'Rank 自相关', 'bar'), errors: profile.autocorrelation.map(r => r.std) }]),
    chart('Top 20% 换手率', [series(profile.turnover, 'date', 'turnover', '换手率')], [0]),
    chart('因子值累计分布', [series(profile.ecdf, 'value', 'probability', 'F(x)')], [0], true),
    chart('因子均值 / 标准差', [series(profile.timeseries, 'date', 'mean', '均值'), series(profile.timeseries, 'date', 'std', '标准差', 'line', 1)]),
    chart('因子偏度 / 峰度', [series(profile.timeseries, 'date', 'skew', '偏度'), series(profile.timeseries, 'date', 'kurt', '峰度', 'line', 1)])];
}

function ResourcePanel({ identity, descriptor, priority = false }: { priority?: boolean; identity: string; descriptor: { id: string; title: string } }) {
  const client = useResultClient();
  const { ref, visible } = useNearViewport('240px', priority);
  const [data, setData] = useState<StandardChartResource>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [options, setOptions] = useState<ChartOptions>({});
  const [revision, setRevision] = useState(0);
  const [dateFrom, setDateFrom] = useState(''); const [dateTo, setDateTo] = useState('');
  const key = JSON.stringify(options);
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    setError(''); setLoading(true);
    client.chart(identity, descriptor.id, options, abort.signal, revision > 0).then(next => { if (!abort.signal.aborted && !isFactorAnalysisResource(next)) setData(next); })
      .catch(e => { if (!abort.signal.aborted) setError(e.message); }).finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [client, identity, descriptor.id, visible, key, revision]);
  const model = useMemo(() => data ? resourceModel(data, descriptor.title) : null, [data, descriptor.title]);
  const profileCharts = useMemo(() => data?.profile ? profileModels(data.profile) : [], [data]);
  const pagination = data?.total !== undefined && data.total > 50;
  const setRange = (from?: string, to?: string) => setOptions(prev => ({ ...prev, date_from: from, date_to: to }));
  return <div ref={ref} className="chart-card resource-panel" data-resource={descriptor.id} style={{ minHeight: 180 }}>
    <div className="chart-card-title">{descriptor.title}</div>
    {error && <div role="alert" className="global-error">{error} <button onClick={() => setRevision(v => v + 1)}>重试</button></div>}
    {loading && <div className={data ? 'resource-updating' : 'chart-loading'}>加载数据…</div>}
    {!visible && <div className="chart-loading">滚动至此处加载</div>}
    {data?.state === 'unavailable' && <div className="table-empty">本次结果没有可展示的数据</div>}
    {data?.metrics && <MetricBlocks metrics={data.metrics}/>}
    {model && <ChartView model={model} eager={priority} onRange={['nav', 'groupNav'].includes(descriptor.id) ? setRange : undefined}/>}
    {data?.sampled && <p className="holding-subtitle">曲线已按视窗抽样（原始 {data.rawCount} 点）；缩放查看更细数据。</p>}
    {data?.profile && <>
      <div className="table-controls"><label>开始<input aria-label="Profiling开始" type="date" value={dateFrom} onChange={e => setDateFrom(e.target.value)}/></label>
        <label>结束<input aria-label="Profiling结束" type="date" value={dateTo} onChange={e => setDateTo(e.target.value)}/></label>
        <button onClick={() => setRange(dateFrom, dateTo)}>应用</button><button onClick={() => { setDateFrom(''); setDateTo(''); setRange(); }}>全样本</button></div>
      <div className="profiling-metrics">{Object.entries(data.profile.summary).map(([label, v]) => <div className="metric-tile" key={label}><span>{label}</span><strong>{value(v)}</strong></div>)}</div>
      <div className="profiling-grid">{profileCharts.map(m => <ChartView key={m.title} model={m}/>)}</div>
      <h4>分位数与均值检验</h4><Rows rows={data.profile.quantiles}/><Rows rows={data.profile.tests}/>
    </>}
    {data?.dates && <div className="table-controls"><label>调仓日 <select aria-label="调仓日" value={data.date || ''} onChange={e => setOptions({ date: e.target.value, page: 1 })}>
      {data.dates.map(date => <option key={date}>{date}</option>)}</select></label><span>{data.total} 只持仓</span></div>}
    {data?.table && <Rows rows={data.table}/>}
    {pagination && <div className="pagination"><button disabled={(options.page || 1) <= 1} onClick={() => setOptions(v => ({ ...v, page: (v.page || 1) - 1 }))}>上一页</button>
      <span>{options.page || 1} / {Math.ceil(data!.total! / 50)}</span><button disabled={(options.page || 1) * 50 >= data!.total!} onClick={() => setOptions(v => ({ ...v, page: (v.page || 1) + 1 }))}>下一页</button></div>}
    {data?.tables && Object.entries(data.tables).filter(([, rows]) => rows.length).map(([name, rows]) => <div key={name}><h4>{name}</h4><Rows rows={rows}/></div>)}
  </div>;
}

export default function ResultCharts({ result }: { result: ResultSummary }) {
  const analysis = result.chartCatalog.filter(d => d.id === 'factorDiagnostics' || d.id === 'factorGroupIC');
  const catalog = result.chartCatalog.filter(d => !analysis.includes(d));
  // Older catalogs omit these resources; only request resources advertised by the source.
  const insertAfter = catalog.findIndex(d => d.id === 'groupFinal');
  const position = insertAfter >= 0 ? insertAfter : catalog.length - 1;
  return <div className="view-stack"><MetricBlocks metrics={result.metrics}/>
    {catalog.map((descriptor, i) => <Fragment key={`${result.run.run_id}:${descriptor.id}`}>
      <ChartErrorBoundary title={descriptor.title}>
        <ResourcePanel priority={i === 0} identity={result.run.run_id} descriptor={descriptor}/>
      </ChartErrorBoundary>
      {analysis.length > 0 && i === position && <FactorAnalysis identity={result.run.run_id} resources={analysis.map(d => d.id)}/>}
    </Fragment>)}
    {analysis.length > 0 && catalog.length === 0 && <FactorAnalysis key={result.run.run_id} identity={result.run.run_id} resources={analysis.map(d => d.id)}/>}
    <Downloads result={result}/>
  </div>;
}

function Downloads({ result }: { result: ResultSummary }) {
  const client = useResultClient();
  return <div className="download-row">{Object.entries(result.downloads).filter(([, item]) => item.exists).map(([kind]) =>
    <a className="secondary-button" key={kind} href={client.downloadUrl(result.run.run_id, kind)}>下载 {kind}</a>)}</div>;
}
