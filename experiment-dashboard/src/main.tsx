import React, { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowDownToLine, ArrowLeft, ArrowRight, BarChart3, Check, ChevronRight,
  Database, FlaskConical, GitCompareArrows, Layers3, Library, RefreshCw, Search, SlidersHorizontal, Star } from 'lucide-react';
import './styles.css';
import { url, useApi } from './http';
import { FactorCatalog, FactorHistory } from './FactorBrowser';
import { ConfigValue } from './Parameters';
import { FavoriteButton, FavoritesPage, FavoritesProvider, useFavorites } from './Favorites';
import { AppLink, comparisonIds, factorExperimentsPath, factorPath, navigate, readRoute, useLocation, withQuery } from './routes';
import type { View } from './routes';

import ChartView from '../../dashboard/frontend/src/ChartView';
import type { ChartModel } from '../../dashboard/frontend/src/chart-model';
import '../../dashboard/frontend/src/chart-styles.css';
type Dict = Record<string, any>;
type Factor = { id: string; key: string; name: string; category: string; description: string;
  parent_id: string | null; locks: Dict; strategy_type: string; metadata: Dict };
type Experiment = { id: string; factor_id: string; kind: string; created_at: string; run_at?: string; run_time_basis?: string;
  batch_id: string | null; parameters: Dict; metrics: Dict; metadata: Dict; config: Dict;
  tables: Record<string, { rows: number; columns: string[]; kind: string }>; has_raw: boolean;
  capture_error: string | null; tags: string[]; factor_snapshot?: Dict };
type Page = { items: Experiment[]; total: number; page: number; page_size: number };

const short = (id: string) => id.slice(0, 8);
const time = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai',
  dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
const cell = (value: any): string => value === null || value === undefined ? '—'
  : typeof value === 'number' ? Number.isInteger(value) ? value.toLocaleString('zh-CN') : value.toFixed(4)
  : typeof value === 'object' ? JSON.stringify(value) : String(value);
function metric(metrics: Dict, names: string[]) { return names.map(key => metrics[key]).find(value => value !== undefined); }
function percent(value: any) { return typeof value === 'number' ? (value * 100).toFixed(2) + '%' : '—'; }
function ErrorBox({ error }: { error: string }) { return error ? <div role="alert" className="error">{error}</div> : null; }
function Empty({ text = '这里还没有实验记录', note = '通过研究脚本归档后，结果会出现在这里。' }) {
  return <div className="empty"><FlaskConical size={34}/><h3>{text}</h3><p>{note}</p></div>;
}

function AllocationArchive() {
  const records = useApi<Page>(url('/api/experiments', { kind: 'allocation', page: 1, page_size: 50 }));
  return <><section className="panel"><div className="section-heading"><h3>Allocation 归档</h3><span className="muted">按总组合实验查看策略、权重与 PIT 提示</span></div><ErrorBox error={records.error}/>{records.loading && <p className="loading">读取 allocation 实验…</p>}{records.data?.items.length ? <SimpleTable rows={records.data.items.map(record => ({
    实验: record.id.slice(0, 8), 时间: time(record.created_at), 策略: record.metadata?.strategies || record.parameters?.strategies || '—',
    PIT: record.metadata?.pit_warnings ? JSON.stringify(record.metadata.pit_warnings) : record.metadata?.pit_mode || '—',
    表: Object.keys(record.tables).length, 标签: (record.tags || []).join(', ')
  }))}/> : !records.loading && <Empty text="暂无 Allocation 归档" note="从研究脚本调用 ExperimentStore 保存 allocation Snapshot 后，这里会显示结果。"/>}</section></>;
}
function SimpleTable({ rows }: { rows: Dict[] }) {
  const columns = Object.keys(rows[0] || {});
  return <div className="table-wrap"><table><thead><tr>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{columns.map(c => <td key={c} title={cell(row[c])}>{cell(row[c])}</td>)}</tr>)}</tbody></table></div>;
}
function Extra({ value, name = '' }: { value: any; name?: string }) {
  if (value?.type === 'image') return <section className="panel"><h3>{name}</h3><img className="artifact-image" src={'data:image/png;base64,' + value.data} alt={name}/></section>;
  if (value?.type === 'table') return <section className="panel"><h3>{name} <small>预览 {value.rows.length} / {value.total} 行</small></h3><SimpleTable rows={value.rows}/></section>;
  if (value?.data && Array.isArray(value.data) && value.layout) return <section className="panel"><h3>{name}</h3><ConfigValue value={value}/></section>;
  if (value && typeof value === 'object' && !Array.isArray(value)) return <>{Object.entries(value).map(([key, item]) => <Extra key={key} value={item} name={name ? name + ' / ' + key : key}/>)}</>;
  return <section className="panel"><h3>{name}</h3><ConfigValue value={value}/></section>;
}
function miningHeatmap(data: Dict): ChartModel {
  return { title: '参数表现热力图', height: 370, series: [], zoom: false,
    xTitle: data.x_parameter, yTitles: [data.y_parameter], heatmap: {
      x: data.x.map(String), y: data.y.map(String), counts: data.counts,
      values: data.z.flatMap((row: Array<number | null>, y: number) => row.map((v, x) => [x, y, v])) } };
}
function Pager({ page, total, size, onChange }: { page: number; total: number; size: number; onChange: (v: number) => void }) {
  const pages = Math.max(1, Math.ceil(total / size));
  return <div className="pager"><span>共 {total.toLocaleString()} 条记录</span><div>
    <button disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="上一页"><ArrowLeft size={15}/></button>
    <span>{page} / {pages}</span><button disabled={page >= pages} onClick={() => onChange(page + 1)} aria-label="下一页"><ArrowRight size={15}/></button>
  </div></div>;
}

function RawTables({ experiment }: { experiment: Experiment }) {
  const names = Object.keys(experiment.tables);
  const [name, setName] = useState(names.find(n => n === 'rebalance_log') || names[0] || '');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [columns, setColumns] = useState('');
  const [filters, setFilters] = useState('');
  useEffect(() => {
    setPage(1); setSearch(''); setDraft(''); setFilters('');
    const descriptor = experiment.tables[name];
    setColumns(descriptor?.kind === 'frame' ? descriptor.columns.slice(0, 12).join(',') : '');
  }, [name, experiment.id]);
  const response = useApi<Dict>(name ? url(`/api/experiments/${experiment.id}/table`, { name, page, page_size: 50, search, columns, filters }) : null);
  return <section className="panel"><div className="row spread"><div><h3>原始数据表</h3><p className="muted">保留原始时间索引与数值，下载包含完整列。</p></div><div className="row">
    {['csv', 'parquet'].map(format => <a key={format} className="button" href={url(`/api/experiments/${experiment.id}/download`, { name, format })}><ArrowDownToLine size={14}/>{format.toUpperCase()}</a>)}
  </div></div><label>数据表<select value={name} onChange={e => setName(e.target.value)}>{names.map(n => <option key={n} value={n}>{n} · {experiment.tables[n].rows.toLocaleString()} 行</option>)}</select></label>
    <form className="raw-filters" onSubmit={e => { e.preventDefault(); setPage(1); setSearch(draft); }}>
      <label>搜索内容<input value={draft} onChange={e => setDraft(e.target.value)} placeholder="证券代码、日期或文本"/></label>
      {experiment.tables[name]?.kind === 'frame' && <label>显示列（逗号分隔）<input aria-label="显示列" value={columns} onChange={e => { setColumns(e.target.value); setPage(1); }}/></label>}
      <label>列条件（JSON）<input value={filters} onChange={e => { setFilters(e.target.value); setPage(1); }} placeholder={'{"code":"000001.SZ"}'}/></label>
      <button className="primary" type="submit">筛选</button>
    </form><ErrorBox error={response.error}/>{response.loading && <p className="muted">读取数据…</p>}
    {response.data && <><SimpleTable rows={response.data.rows}/><Pager page={page} total={response.data.total} size={50} onChange={setPage}/></>}
  </section>;
}

function ResearchArtifacts({ experiment }: { experiment: Experiment }) {
  const extras = useApi<Dict>(`/api/experiments/${experiment.id}/extras`);
  return <><ErrorBox error={extras.error}/>{extras.loading && <p>读取研究产物…</p>}{extras.data && Object.keys(extras.data).length ? <Extra value={extras.data}/> : !extras.loading && <Empty text="没有附加研究产物" note="已有因子值、IC 和研究数据可在原始数据页查看。"/>}</>;
}

function ExperimentTable({ records, factorMap, selected, toggle, contextFactor, group }: { records: Experiment[]; factorMap: Record<string, Factor>; selected: string[]; toggle: (id: string) => void; contextFactor?: string; group?: string }) {
  return <div className="table-wrap"><table className="experiments-table"><thead><tr><th className="check-cell">对比</th><th>因子 / 实验</th><th>参数</th><th>年化收益</th><th>夏普</th><th>目标值</th><th>最大回撤</th><th>数据</th><th>实验时间</th><th/></tr></thead>
    <tbody>{records.map(e => <tr key={e.id}><td><input aria-label={'选择实验 ' + short(e.id)} type="checkbox" checked={selected.includes(e.id)} onChange={() => toggle(e.id)}/></td>
      <td><AppLink className="text-link" href={factorPath(contextFactor || e.factor_id, e.id, { group })}>{factorMap[contextFactor || e.factor_id]?.name || '未命名因子'}</AppLink><small className="block mono">{short(e.id)} · {e.kind}{e.metadata.selected ? ' · 入选' : ''}</small></td>
      <td className="parameter-cell" title={JSON.stringify(e.parameters)}>{Object.entries(e.parameters).slice(0, 4).map(([k, v]) => <span className="param" key={k}>{k} = {cell(v)}</span>)}{Object.keys(e.parameters).length === 0 && <span className="muted">见有效配置</span>}</td>
      <td>{percent(metric(e.metrics, ['年化收益', 'ann_ret_median', 'ann_ret']))}</td><td className="metric-value">{cell(metric(e.metrics, ['夏普比率', 'sharpe_median', 'sharpe']))}</td><td title={JSON.stringify(e.metadata.objective || {})}>{cell(e.metrics.objective)}</td><td>{percent(metric(e.metrics, ['最大回撤', 'max_dd_median', 'max_dd']))}</td>
      <td><span className={'badge ' + (e.capture_error ? 'amber' : e.has_raw ? 'green' : '')}>{e.capture_error ? '捕获异常' : e.has_raw ? '含原始表' : '仅指标'}</span></td><td className="muted nowrap">{time(e.run_at || e.created_at)}<small className="block">{e.run_time_basis === 'archived_at' ? '归档时间 · 缺少运行时间' : '脚本开始运行'}</small></td><td><div className="row"><FavoriteButton compact label={`收藏实验 ${short(e.id)}`} title={`${factorMap[e.factor_id]?.name || '实验'} · ${short(e.id)}`} target={{ kind: 'experiment', experiment_id: e.id }}/><AppLink className="icon-button" aria-label={'查看实验 ' + short(e.id)} href={factorPath(contextFactor || e.factor_id, e.id, { group })}><ChevronRight size={17}/></AppLink></div></td>
    </tr>)}</tbody></table></div>;
}

function Compare({ ids }: { ids: string[] }) {
  const [scope, setScope] = useState('total');
  const data = useApi<Dict[]>(ids.length ? url('/api/compare', { ids: ids.join(','), scope }) : null);
  const scopes: string[] = [...new Set(['total', ...(data.data || []).flatMap(r => r.experiment.metadata.available_scopes || [])])];
  const metricNames = [...new Set((data.data || []).flatMap(r => Object.keys(r.experiment.metrics)))];
  return <><ErrorBox error={data.error}/>{!ids.length && <Empty text="选择实验开始比较" note="在实验记录中勾选需要比较的实验，可跨因子、跨批次选择。"/>}
    {data.loading && <p>读取对比结果…</p>}{data.data && <><div className="row spread"><p className="muted">仅绘制所选范围中已捕获的净值；全部记录仍参与指标比较。</p><label className="scope-label">结果范围<select value={scope} onChange={e => setScope(e.target.value)}>{scopes.map(s => <option key={s} value={s}>{s === 'total' ? '全程' : s}</option>)}</select></label></div><ChartView model={{ title: '净值路径对比', height: 380, series: data.data.filter(r => r.charts).map(r => ({
      x: r.charts.nav.map((p: Dict) => p.time), y: r.charts.nav.map((p: Dict) => p.value),
      name: r.factor_name + ' · ' + short(r.experiment.id), type: 'line' })) }}/>

      <section className="panel"><h3>实验口径</h3><p className="muted">净值按保存时的时间轴展示。窗口聚合指标与整段回测指标分别保留，请结合评价区间比较。</p><div className="comparison-cards">{data.data.map(r => <AppLink className="button comparison-card" key={r.experiment.id} href={factorPath(r.experiment.factor_id, r.experiment.id)}><b>{r.factor_name}</b><small>{short(r.experiment.id)} · {r.experiment.has_raw ? '包含原始结果' : '仅评价指标'}</small><span>{cell(r.experiment.parameters)}</span></AppLink>)}</div></section>
      <section className="panel"><h3>归档指标对比</h3><SimpleTable rows={metricNames.map(指标 => ({ 指标, ...Object.fromEntries(data.data!.map(r => [r.factor_name + ' / ' + short(r.experiment.id), r.experiment.metrics[指标]])) }))}/></section></>}
  </>;
}

function App() {
  const favorites = useFavorites();
  const location = useLocation();
  const route = readRoute(location);
  const view = route.view;
  const factorId = route.factorId || location.searchParams.get('factor') || '';
  const page = Math.max(1, Number(location.searchParams.get('page')) || 1);
  const setPage = (next: number) => navigate(withQuery(location.href, { page: next }));
  const setFactorId = (id: string) => navigate(withQuery(location.href, { factor: id, page: null }));
  const [selected, setSelected] = useState<string[]>(() => comparisonIds(location.searchParams.get('ids')));
  const [catalogRevision, setCatalogRevision] = useState(0);
  const catalogCategory = location.searchParams.get('category') || '';
  const favoriteGroupId = location.searchParams.get('group') || '';
  const [query, setQuery] = useState<Dict>({});
  const [draft, setDraft] = useState<Dict>({});
  const batchId = location.searchParams.get('batch') || '';
  const setBatchId = (id: string) => navigate(withQuery(location.href, { batch: id, page: null }));
  const [heat, setHeat] = useState<Dict>({ metric: 'sharpe' });
  useEffect(() => { setHeat(previous => ({ metric: previous.metric || 'sharpe' })); }, [factorId, batchId]);
  useEffect(() => { setQuery({}); setDraft({}); }, [view, factorId]);
  useEffect(() => { if (view === 'compare') setSelected(comparisonIds(location.searchParams.get('ids'))); }, [view, location.search]);
  const factors = useApi<Factor[]>('/api/factors');
  const batches = useApi<Dict[]>('/api/batches');
  const health = useApi<Dict>('/api/health');
  const factorMap = useMemo(() => Object.fromEntries((factors.data || []).map(f => [f.id, f])), [factors.data]);
  const selectedFactor = factorMap[factorId];
  const records = useApi<Page>(view === 'factorExperiments' ? url(favoriteGroupId ? `/api/favorites/${favoriteGroupId}/records` : '/api/experiments', { factor_id: factorId, page, page_size: 30 }) : view === 'experiments' || view === 'mining' ? url('/api/experiments', {
    ...query, factor_id: factorId, page, page_size: 30, kind: view === 'mining' ? 'mining' : query.kind,
    batch_id: view === 'mining' ? batchId : query.batch_id, sort_by: view === 'mining' ? 'objective' : '',
  }) : null);
  const heatmap = useApi<Dict>(view === 'mining' ? url('/api/mining/heatmap', { factor_id: factorId, batch_id: batchId, ...heat }) : null);
  const activeBatch = (batches.data || []).find(b => b.id === batchId);
  function toggle(id: string) { setSelected(v => v.includes(id) ? v.filter(s => s !== id) : v.length < 20 ? [...v, id] : v); }
  const compareHref = url('/compare', { ids: selected.join(',') });
  const titles: Record<View, string> = { factors: '因子库', factor: selectedFactor?.name || '因子详情', factorExperiments: `${selectedFactor?.name || '因子'} · 实验记录`, experiments: '实验记录', mining: '参数挖掘', allocation: 'Allocation 归档', compare: '实验对比', favorites: '我的收藏', missing: '页面不存在' };
  const descriptions: Record<View, string> = { factors: '筛选与排序评价指标，进入因子查看历次实验的完整回测结果。', factor: '切换历次实验，查看与 Dashboard 同步的回测结果。', factorExperiments: '浏览该因子的历次实验，打开不同记录进行对照。', experiments: '浏览已归档的研究结果，按条件筛选，选择实验进行比较。', mining: '回看搜索阶段与滑动窗口表现，观察参数变化带来的结果。', allocation: '查看多策略组合、最终资产权重、资金来源与 PIT 提示。', compare: '将不同因子、参数与批次放在同一视野中。', favorites: '保存关注的分类、因子和实验，用标签与备注整理研究线索。', missing: '请检查链接或返回因子库。' };
  useEffect(() => { document.title = `${titles[view]} · Betalens`; }, [titles[view]]);
  return <div className="app"><div className="workspace"><header className="topbar">
    <AppLink className="brand" href="/factors"><span className="brand-mark">b<span>.</span></span><div><strong>betalens</strong><small>RESEARCH ARCHIVE</small></div></AppLink>
    <nav className="main-nav" aria-label="主导航">{([
      ['factors', Library, '因子库'], ['experiments', FlaskConical, '实验记录'], ['mining', Layers3, '参数挖掘'], ['allocation', Layers3, 'Allocation'], ['compare', GitCompareArrows, '实验对比'], ['favorites', Star, '我的收藏'],
    ] as const).map(([key, Icon, label]) => <AppLink key={key} className={view === key || (view === 'factor' || view === 'factorExperiments') && key === 'factors' ? 'active' : ''} href={key === 'compare' ? compareHref : '/' + key}><Icon size={17}/>{label}{key === 'compare' && selected.length > 0 && <span className="nav-count">{selected.length}</span>}</AppLink>)}</nav>
    <div className="row topbar-actions"><span className={'connection ' + (health.error ? 'offline' : '')}><span className="status-dot"/>{health.error ? '连接失败' : '本地实验库'}</span><button className="icon-button" aria-label="刷新" onClick={() => { factors.refresh(); setCatalogRevision(v => v + 1); batches.refresh(); records.refresh(); heatmap.refresh(); health.refresh(); favorites.refresh(); }}><RefreshCw size={16}/></button></div>
    </header>
    <main><div className="page-heading"><div><div className="eyebrow">BETALENS / RESEARCH</div><h1>{titles[view]}</h1><p>{descriptions[view]}</p></div><span className="page-icon">{view === 'factors' ? <Library/> : view === 'mining' ? <BarChart3/> : view === 'compare' ? <GitCompareArrows/> : <FlaskConical/>}</span></div>
      <ErrorBox error={factors.error || health.error || (view !== 'favorites' ? favorites.error : '')}/>
      {view === 'factors' && <FactorCatalog key={catalogCategory} factors={factors.data || []} category={catalogCategory} revision={catalogRevision}/>}
      {view === 'favorites' && <FavoritesPage/>}
      {view === 'factor' && selectedFactor && <FactorHistory key={factorId + ':' + favoriteGroupId} factor={selectedFactor} initialId={route.experimentId} favoriteGroupId={favoriteGroupId} renderData={(experiment, tab) => tab === 'raw' ? <RawTables experiment={experiment as Experiment}/> : <ResearchArtifacts experiment={experiment as Experiment}/>}/>}
      {view === 'factorExperiments' && selectedFactor && <>
        <div className="factor-detail-heading"><AppLink className="button" href="/factors"><ArrowLeft size={14}/>返回因子列表</AppLink><AppLink className="button" href={factorPath(factorId, undefined, { group: favoriteGroupId })}>查看最新回测结果</AppLink></div>
        {favoriteGroupId && <div className="context-bar"><span>正在浏览收藏参数组的历次实验</span><AppLink className="text-link" href={factorExperimentsPath(factorId)}>查看该因子全部实验</AppLink></div>}
        <section className="panel records-panel"><div className="section-heading"><h3>历次实验 <small>{records.data?.total || 0} 条记录</small></h3></div><ErrorBox error={records.error}/>{records.loading && <p className="loading">读取实验记录…</p>}
        {records.data?.items.length ? <><ExperimentTable records={records.data.items} factorMap={factorMap} contextFactor={factorId} group={favoriteGroupId} selected={selected} toggle={toggle}/><Pager page={page} total={records.data.total} size={30} onChange={setPage}/></> : !records.loading && <Empty/>}</section>
      </>}
      {(view === 'factor' || view === 'factorExperiments') && !factors.loading && factors.data && !selectedFactor && <Empty text="未找到该因子" note="该因子可能已从当前归档移除。请返回因子库选择记录。"/>}
      {view === 'missing' && <AppLink className="button" href="/factors">返回因子库</AppLink>}
      {(view === 'experiments' || view === 'mining') && <>
        <div className="scope-toolbar"><label>浏览因子范围<select aria-label="浏览因子范围" value={factorId} onChange={e => setFactorId(e.target.value)}><option value="">全部因子</option>{(factors.data || []).map(f => <option key={f.id} value={f.id}>{f.name}{f.parent_id ? ' · 派生条目' : ''}</option>)}</select></label></div>
        {selectedFactor && <div className="context-bar"><span className="badge green">{selectedFactor.parent_id ? '派生条目' : '研究母因子'}</span><strong>{selectedFactor.name}</strong>{Object.entries(selectedFactor.locks).map(([k, v]) => <span className="param" key={k}>{k} = {cell(v)}</span>)}<AppLink className="text-link" href={withQuery(location.href, { factor: null, page: null })}>查看全部因子</AppLink></div>}
        {view === 'experiments' && <form className="panel filter-form" onSubmit={e => { e.preventDefault(); setPage(1); setQuery({ ...draft, start: draft.start ? new Date(draft.start + 'T00:00:00+08:00').toISOString() : '', end: draft.end ? new Date(draft.end + 'T23:59:59.999+08:00').toISOString() : '' }); }}>
          <label>检索<input placeholder="参数、标签或实验标识" value={draft.search || ''} onChange={e => setDraft({ ...draft, search: e.target.value })}/></label><label>实验类型<select value={draft.kind || ''} onChange={e => setDraft({ ...draft, kind: e.target.value })}><option value="">全部类型</option><option value="manual">手工单次</option><option value="batch">多因子跑批</option><option value="mining">参数挖掘</option></select></label>
          <label>原始结果<select value={draft.has_raw ?? ''} onChange={e => setDraft({ ...draft, has_raw: e.target.value })}><option value="">全部记录</option><option value="true">包含原始结果</option><option value="false">仅评价指标</option></select></label><label>所属批次<select value={draft.batch_id || ''} onChange={e => setDraft({ ...draft, batch_id: e.target.value })}><option value="">全部批次</option>{(batches.data || []).map(b => <option key={b.id} value={b.id}>{short(b.id)} · {b.kind}</option>)}</select></label>
          <label>入库起始日期<input type="date" value={draft.start || ''} onChange={e => setDraft({ ...draft, start: e.target.value })}/></label><label>入库结束日期<input type="date" value={draft.end || ''} onChange={e => setDraft({ ...draft, end: e.target.value })}/></label><label>标签（逗号分隔）<input value={draft.tags || ''} onChange={e => setDraft({ ...draft, tags: e.target.value })}/></label>
          <details className="advanced"><summary>参数与指标条件</summary><div className="row"><label>参数条件（JSON）<input value={draft.parameters || ''} onChange={e => setDraft({ ...draft, parameters: e.target.value })} placeholder={'{"window":20}'}/></label><label>配置条件（字段路径）<input value={draft.config || ''} onChange={e => setDraft({ ...draft, config: e.target.value })} placeholder={'{"run.rebal_freq":"W"}'}/></label><label>指标条件（JSON）<input value={draft.metrics || ''} onChange={e => setDraft({ ...draft, metrics: e.target.value })} placeholder={'{"夏普比率":{"gte":1}}'}/></label></div></details><div className="filter-actions"><button type="button" onClick={() => { setDraft({}); setQuery({}); setPage(1); }}>重置</button><button type="submit" className="primary"><Search size={14}/>应用筛选</button></div>
        </form>}
        {view === 'mining' && <><section className="panel"><div className="row spread"><div><h3>参数表现热力图</h3><p className="muted">按搜索阶段与滑动窗口方案回看原始评价结果。</p></div><span className="badge green">窗口指标 · 均值聚合</span></div><div className="heat-filters">
          <label>挖掘批次<select value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">全部挖掘批次</option>{(batches.data || []).filter(b => b.kind === 'mining').map(b => <option key={b.id} value={b.id}>{short(b.id)} · {time(b.created_at)}</option>)}</select></label>
          <label>横轴参数<select value={heat.x || heatmap.data?.x_parameter || ''} onChange={e => setHeat({ ...heat, x: e.target.value })}>{(heatmap.data?.parameters || []).map((p: string) => <option key={p}>{p}</option>)}</select></label><label>纵轴参数<select value={heat.y || heatmap.data?.y_parameter || '__all__'} onChange={e => setHeat({ ...heat, y: e.target.value })}><option value="__all__">全部</option>{(heatmap.data?.parameters || []).map((p: string) => <option key={p}>{p}</option>)}</select></label>
          <label>评价指标<select value={heat.metric} onChange={e => setHeat({ ...heat, metric: e.target.value })}>{[['sharpe', '夏普比率'], ['ann_ret', '年化收益'], ['calmar', '卡玛比率'], ['max_dd', '最大回撤'], ['rank_ic', 'Rank IC']].map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label>
          <label>搜索阶段<select value={heat.stage || ''} onChange={e => setHeat({ ...heat, stage: e.target.value })}><option value="">全部阶段</option>{(heatmap.data?.stages || []).map((s: string) => <option key={s}>{s}</option>)}</select></label><label>窗口方案<select value={heat.window_scheme || ''} onChange={e => setHeat({ ...heat, window_scheme: e.target.value })}><option value="">全部窗口</option>{(heatmap.data?.window_schemes || []).map((s: string) => <option key={s}>{s}</option>)}</select></label></div>
          <ErrorBox error={heatmap.error}/>{heatmap.loading ? <p className="muted">聚合窗口结果…</p> : heatmap.data?.z.length ? <><ChartView model={miningHeatmap(heatmap.data)}/><p className="muted fine-print">{heatmap.data.basis}</p></> : <Empty text="暂无可展示的参数热力图" note="选择已归档的挖掘批次或调整筛选范围。"/>}
          {activeBatch && <details className="batch-summary"><summary>批次状态：{activeBatch.status} · {activeBatch.experiment_ids.length} 条实验 · {activeBatch.failures.length} 项异常</summary><ConfigValue value={activeBatch.failures}/></details>}
        </section></>}
        <section className="panel records-panel"><div className="row spread section-heading"><h3>{view === 'mining' ? '候选排名' : '归档实验'} <small>{view === 'mining' ? '按上游目标方向排序，阶段与窗口口径见详情' : '按脚本开始时间倒序，旧记录回退到归档时间'}</small></h3><span className="muted">已选 {selected.length} / 20</span></div><ErrorBox error={records.error}/>{records.loading && <p className="loading">读取实验记录…</p>}{records.data?.items.length ? <><ExperimentTable records={records.data.items} factorMap={factorMap} selected={selected} toggle={toggle}/><Pager page={page} total={records.data.total} size={30} onChange={setPage}/></> : !records.loading && <Empty/>}</section>
      </>}
      {view === 'compare' && <Compare ids={comparisonIds(location.searchParams.get('ids'))}/>}
      {view === 'allocation' && <AllocationArchive/>}
    </main><footer className="workspace-footer"><span>Betalens · 因子实验档案</span><span>研究可追溯，结果可再分析</span></footer>
  </div>{selected.length > 0 && view !== 'compare' && <div className="compare-bar"><span><Check size={16}/>已选择 <strong>{selected.length}</strong> 条实验</span><button onClick={() => setSelected([])}>清空选择</button><AppLink className="button primary" href={compareHref}><GitCompareArrows size={16}/>比较实验<ArrowRight size={15}/></AppLink></div>}

  </div>;
}

createRoot(document.getElementById('root')!).render(<React.StrictMode><FavoritesProvider><App/></FavoritesProvider></React.StrictMode>);
