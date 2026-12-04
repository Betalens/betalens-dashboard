import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronRight, Columns3, Filter, X } from 'lucide-react';
import { BacktestResultView, ResultNavigation } from '../../dashboard/frontend/src/App';
import type { ResultTab } from '../../dashboard/frontend/src/App';
import type { BacktestResultClient } from '../../dashboard/frontend/src/result-client';
import { resourceJson, resourceUrl } from '../../dashboard/frontend/src/resource-client';
import type { ChartResource } from '../../dashboard/frontend/src/chart-model';
import type { ResultSummary } from '../../dashboard/frontend/src/types';
import dashboardStyles from '../../dashboard/frontend/src/styles.css?inline';
import { url, useApi } from './http';
import { ColumnFilter } from './ColumnFilter';
import type { ColumnRule, ColumnSpec, FilterValue } from './ColumnFilter';
import { ParameterConfig, ExperimentSource, ConfigFields } from './Parameters';
import { FavoriteButton } from './Favorites';
import { AppLink, factorPath, factorExperimentsPath, navigate, useLocation, withQuery } from './routes';

type Dict = Record<string, any>;
type Metric = { key: string; label: string; format: string };
type Catalog = { items: Dict[]; total: number; page: number; page_size: number;
  metrics: Metric[]; frequencies: string[]; universes: string[]; facets: Record<string, FilterValue[]> };
const initialColumns = ['ic', 'ic_ir', 'annual_return', 'sharpe', 'max_drawdown'];
const timestamp = (value: string) => new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' }).format(new Date(value));
const valueText = (value: unknown, format = 'number') => typeof value === 'number'
  ? format === 'percent' ? `${(value * 100).toFixed(2)}%` : value.toFixed(4) : '—';
const range = (period?: Dict) => period?.start || period?.end ? `${period.start || '—'} ~ ${period.end || '—'}` : '—';
const paramsText = (params: Dict) => Object.entries(params).filter(([key]) => key !== 'factor_id')
  .map(([key, value]) => `${key}=${typeof value === 'object' && value !== null ? Array.isArray(value) ? value.join('、') : '已配置' : String(value)}`).join(' · ');

export function FactorCatalog({ factors, revision, category }: {
  factors: Dict[]; revision: number; category?: string;
}) {
  const [query, setQuery] = useState<Dict>({ basis: 'latest_full' });
  const [filters, setFilters] = useState<Record<string, ColumnRule>>(category ? { category: [category] } : {});
  const [sort, setSort] = useState({ key: 'latest_run_at', descending: true });
  const [page, setPage] = useState(1);
  const [size, setSize] = useState(30);
  const [columns, setColumns] = useState(initialColumns);
  const [showColumns, setShowColumns] = useState(false);
  const [activeColumn, setActiveColumn] = useState<{ spec: ColumnSpec; anchor: DOMRect }>();
  const response = useApi<Catalog>(url('/api/catalog', { ...query, filters: JSON.stringify(filters), sort_by: sort.key,
    descending: sort.descending, page, page_size: size, revision }));
  const metrics = response.data?.metrics || [];
  const visible = metrics.filter(metric => columns.includes(metric.key));
  const optional: ColumnSpec[] = [{ key: 'strategy_type', label: '策略' }, { key: 'entry_type', label: '条目' }];
  const specs: ColumnSpec[] = [{ key: 'name', label: '因子名称' }, { key: 'category', label: '分类' },
    { key: 'experiment_count', label: '实验数', format: 'number' }, { key: 'latest_run_at', label: '最新实验时间' }, ...metrics, ...optional];
  const setFilter = (key: string, value?: ColumnRule) => { setFilters(prev => { const next = { ...prev }; if (value === undefined) delete next[key]; else next[key] = value; return next; }); setPage(1); setActiveColumn(undefined); };
  function header(spec: ColumnSpec) {
    return <th key={spec.key} className={spec.format ? 'catalog-number' : ''} aria-sort={sort.key === spec.key ? sort.descending ? 'descending' : 'ascending' : 'none'}><button className={'column-sort ' + (filters[spec.key] ? 'filtered' : '')} aria-label={spec.label} aria-haspopup="dialog" aria-expanded={activeColumn?.spec.key === spec.key}
      onClick={e => setActiveColumn({ spec, anchor: e.currentTarget.getBoundingClientRect() })}>{spec.label}{filters[spec.key] ? <Filter size={12}/> : sort.key === spec.key ? sort.descending ? <ArrowDown size={13}/> : <ArrowUp size={13}/> : <ChevronDown size={12}/>}</button></th>;
  }
  function exportCsv() {
    if (!response.data) return;
    const head = ['因子名称', '标识', '说明', '分类', '实验数', '最新实验时间', '时间口径', ...visible.map(m => m.label), '回测区间', '指标口径', '来源实验'];
    const rows = response.data.items.map(r => [r.name, r.key, r.description, r.category, r.experiment_count,
      r.latest_run_at ? timestamp(r.latest_run_at) : '', r.latest_run_basis === 'archived_at' ? '归档时间（缺少运行时间）' : '脚本开始运行时间',
      ...visible.map(m => r.metrics[m.key]), range(r.source?.period), r.metric_basis, r.source?.experiment_id || '']);
    const quote = (value: unknown) => '"' + String(value ?? '').replaceAll('"', '""') + '"';
    const blob = new Blob(['\ufeff' + [head, ...rows].map(row => row.map(quote).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const href = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = href; link.download = '因子指标.csv'; link.click(); URL.revokeObjectURL(href);
  }
  return <>
    <section className="panel catalog-panel"><div className="row spread section-heading"><h3>因子评价 <small>{response.data?.total ?? factors.length} 个条目</small></h3><div className="row catalog-tools">
      <label className="inline-select">指标<select aria-label="指标来源" value={query.basis} onChange={e => { setQuery({ ...query, basis: e.target.value }); setPage(1); }}><option value="latest_full">最新完整实验</option><option value="latest">最新归档实验</option></select></label>
      <button onClick={() => setShowColumns(v => !v)} aria-expanded={showColumns}><Columns3 size={14}/>显示列</button><button onClick={exportCsv} disabled={!response.data?.items.length}><ArrowDownToLine size={14}/>导出本页 CSV</button>
    </div></div>
    <div className="catalog-filter-strip"><span className="filter-chip">{sort.descending ? <ArrowDown size={12}/> : <ArrowUp size={12}/>} {specs.find(s => s.key === sort.key)?.label} · {sort.key === 'latest_run_at' ? sort.descending ? '从新到旧' : '从旧到新' : sort.descending ? '降序' : '升序'}</span>
      {Object.entries(filters).map(([key]) => <button className="filter-chip" key={key} onClick={() => setFilter(key)}>{specs.find(s => s.key === key)?.label}<X size={11}/></button>)}
      <button className="text-link" onClick={() => { setFilters({}); setQuery({ basis: 'latest_full' }); setSort({ key: 'latest_run_at', descending: true }); setPage(1); }}>重置筛选</button>
      <span className="column-filter-tip"><Filter size={12}/>点击列头排序、勾选筛选</span>
    </div>
    {showColumns && <div className="catalog-columns">{[...metrics, ...optional].map(m => <label key={m.key}><input type="checkbox" checked={columns.includes(m.key)} onChange={() => setColumns(prev => prev.includes(m.key) ? prev.filter(k => k !== m.key) : [...prev, m.key])}/>{m.label}</label>)}
      <label>调仓频率<select aria-label="调仓频率" value={query.frequency || ''} onChange={e => { setQuery({ ...query, frequency: e.target.value }); setPage(1); }}><option value="">全部</option>{response.data?.frequencies.map(f => <option key={f}>{f}</option>)}</select></label>
      <label>股票池<select aria-label="股票池" value={query.universe || ''} onChange={e => { setQuery({ ...query, universe: e.target.value }); setPage(1); }}><option value="">全部</option>{response.data?.universes.map(f => <option key={f}>{f}</option>)}</select></label>
    </div>}
    {response.error && <div role="alert" className="error">{response.error}</div>}
    <div className="table-wrap"><table className="factor-metrics-table"><thead><tr>{specs.slice(0, 4).map(header)}{optional.filter(s => columns.includes(s.key)).map(header)}{visible.map(header)}<th>指标口径 / 来源</th><th/></tr></thead>
      <tbody>{response.data?.items.map(row => <tr key={row.id}><td><div className="catalog-name-row"><AppLink className="factor-name-link" title={row.description || '未配置说明'} href={factorPath(row.id, row.source?.experiment_id)}>{row.name}</AppLink><FavoriteButton compact label={`收藏因子 ${row.name}`} title={row.name} target={{ kind: 'factor', factor_id: row.id }}/></div><small className="block mono">{row.key} {row.parent_id && <span className="badge green">派生</span>}</small>{row.metadata.display_name_missing && <span className="missing-name">未配置中文名</span>}</td>
        <td><div className="category-favorite"><span>{row.category || '—'}</span>{row.category && <FavoriteButton compact label={`收藏分类 ${row.category}`} title={`${row.category} · 因子分类`} target={{ kind: 'category', category: row.category }}/>}</div></td><td className="catalog-number"><AppLink className="text-link" aria-label={`查看 ${row.name} 的实验记录`} href={factorExperimentsPath(row.id)}>{row.experiment_count}</AppLink></td>
        <td className="latest-experiment-time">{row.latest_run_at ? <>{timestamp(row.latest_run_at)}<small className="block">{row.latest_run_basis === 'archived_at' ? '归档时间 · 缺少运行时间' : '脚本开始运行'}</small></> : '—'}</td>
        {optional.filter(s => columns.includes(s.key)).map(s => <td key={s.key}>{s.key === 'entry_type' ? row.parent_id ? '派生条目' : '研究母因子' : row.strategy_type === 'timing' ? '择时策略' : '截面因子'}</td>)}
        {visible.map(m => <td className="catalog-number" key={m.key} title={row.metric_keys[m.key] || '未归档此项指标'}>{valueText(row.metrics[m.key], m.format)}</td>)}
        <td className="metric-source"><span className="badge">{row.metric_basis}</span><small className="block mono" title={row.source?.experiment_id}>{row.source ? `${row.source.experiment_id.slice(0, 8)} · ${timestamp(row.source.created_at)}` : '无实验'}</small><small className="block">{range(row.source?.period)}</small></td><td><AppLink aria-label={`查看因子 ${row.name}`} className="icon-button" href={factorPath(row.id, row.source?.experiment_id)}><ChevronRight size={16}/></AppLink></td></tr>)}</tbody>
    </table></div>
    {!response.loading && !response.data?.items.length && <div className="empty"><h3>暂无匹配的因子条目</h3><p>可在列头调整筛选条件。</p></div>}
    {response.loading && <p className="loading">读取因子指标…</p>}
    <div className="pager"><span>共 {response.data?.total || 0} 个条目</span><div><select aria-label="每页显示条数" value={size} onChange={e => { setSize(Number(e.target.value)); setPage(1); }}>{[30, 50, 100].map(n => <option key={n} value={n}>{n} 条 / 页</option>)}</select><button aria-label="因子上一页" disabled={page <= 1} onClick={() => setPage(p => p - 1)}><ArrowLeft size={14}/></button><span>{page} / {Math.max(1, Math.ceil((response.data?.total || 0) / size))}</span><button aria-label="因子下一页" disabled={page * size >= (response.data?.total || 0)} onClick={() => setPage(p => p + 1)}><ArrowRight size={14}/></button></div></div>
    </section><p className="catalog-time-note">最新实验时间优先使用脚本开始时间；旧记录缺失时显示归档时间。评价指标独立取自所选来源实验。</p>
    {activeColumn && <ColumnFilter key={activeColumn.spec.key} column={activeColumn.spec} anchor={activeColumn.anchor} values={response.data?.facets[activeColumn.spec.key] || []} rule={filters[activeColumn.spec.key]} sort={sort}
      onSort={descending => { setSort({ key: activeColumn.spec.key, descending }); setPage(1); setActiveColumn(undefined); }} onApply={rule => setFilter(activeColumn.spec.key, rule)} onClose={() => setActiveColumn(undefined)}/>}
  </>;
}

function ResultSurface({ identity, scope, isTiming }: { identity: string; scope: string; isTiming: boolean }) {
  const [target, setTarget] = useState<ShadowRoot | null>(null);
  const location = useLocation();
  const requestedTab = location.searchParams.get('result_tab') as ResultTab;
  const tab: ResultTab = ['overview', 'trades', 'positions', 'logs'].includes(requestedTab) ? requestedTab : 'overview';
  const response = useApi<ResultSummary & { availability: Dict }>(url(`/api/experiments/${identity}/summary`, { scope }));
  const client = useMemo<BacktestResultClient>(() => ({
    chart: (id, chartId, options = {}, signal, refresh = false) => resourceJson<ChartResource>(resourceUrl(`/api/experiments/${id}/charts/${chartId}`, { scope, width: 1200, page: 1, size: 50, ...options }), signal, refresh),
    table: (id, kind, options = {}, signal) => resourceJson(url(`/api/experiments/${id}/table/${kind}`, { scope,
      page: options.page || 1, size: options.size || 50, query: options.query, date_from: options.dateFrom, date_to: options.dateTo,
      ...Object.fromEntries(Object.entries(options.filters || {}).map(([key, value]) => ['filter.' + key, value])) }), signal),
    downloadUrl: (id, kind) => url(`/api/experiments/${id}/download/${kind}`, { scope }),
  }), [scope]);
  // Import the actual Dashboard stylesheet. Shadow DOM confines its global
  // rules to this result surface while preserving future style updates.
  const styles = dashboardStyles.replaceAll(':root', ':host') + '\n:host{display:block;min-width:0;width:100%}.detail-layout{display:flex;flex-direction:column;min-height:600px}.side-nav{display:flex;position:static;width:100%;height:auto;padding:0 0 12px;gap:8px;flex-direction:row;overflow-x:auto;border:0}.side-nav .nav-button{display:inline-flex;align-items:center;gap:8px;text-decoration:none;box-sizing:border-box;min-width:max-content;margin:0;padding:10px 14px}.side-nav .nav-button span{display:inline}.content-panel{min-width:0;width:100%;padding:0}';
  return <>
    {response.error && <div role="alert" className="error">{response.error}</div>}
    {response.loading && <p className="loading">加载归档回测结果…</p>}
    {response.data?.availability.raw === false && <div className="archive-notice">该实验仅保存评价指标，未归档净值及持仓；图表和原始明细按实际可用数据展示。</div>}
    <div className="dashboard-result-surface" ref={node => { if (node && !node.shadowRoot) setTarget(node.attachShadow({ mode: 'open' })); }}>
      {target && response.data && createPortal(<><style>{styles}</style><div className="detail-layout"><ResultNavigation activeTab={tab} onTab={next => navigate(withQuery(location.href, { result_tab: next }))} isTiming={isTiming}
        renderLink={(next, className, children) => <AppLink key={next} className={className} href={withQuery(location.href, { result_tab: next })} aria-current={tab === next ? 'page' : undefined}>{children}</AppLink>}/><section className="content-panel"><BacktestResultView result={response.data} state={response.data.run} runId={identity} tab={tab} isTiming={isTiming} client={client}/></section></div></>, target)}
    </div>
  </>;
}

export function FactorHistory({ factor, initialId, favoriteGroupId, renderData }: {
  factor: Dict; initialId?: string; favoriteGroupId?: string; renderData: (record: Dict, tab: 'raw' | 'research') => import('react').ReactNode;
}) {
  const [page, setPage] = useState(1);
  const [records, setRecords] = useState<Dict[]>([]);
  const location = useLocation();
  const selected = initialId || '';
  const scope = location.searchParams.get('scope') || 'total';
  const requestedTab = location.searchParams.get('tab') || 'result';
  const detailTab = ['config', 'result', 'raw', 'research', 'source'].includes(requestedTab) ? requestedTab : 'result';
  const history = useApi<{ items: Dict[]; total: number }>(url(favoriteGroupId ? `/api/favorites/${favoriteGroupId}/records` : `/api/factors/${factor.id}/history`, { page, page_size: 200 }));
  useEffect(() => { if (history.data) { setRecords(prev => [...prev, ...history.data!.items.filter(r => !prev.some(p => p.id === r.id))]);
    if (!selected && history.data.items.length) navigate(factorPath(factor.id, history.data.items[0].id, Object.fromEntries(location.searchParams)), true);
  } }, [history.data, selected]);
  const experiment = useApi<Dict>(selected ? `/api/experiments/${selected}` : null);
  const scopes: string[] = experiment.data?.metadata.available_scopes?.length ? experiment.data.metadata.available_scopes : ['total'];
  const activeScope = scopes.includes(scope) ? scope : scopes[0];
  const choices = [...records];
  if (experiment.data && !choices.some(r => r.id === selected)) choices.unshift({ ...experiment.data, period: {} });
  return <>
    <div className="factor-detail-heading"><div className="row"><AppLink className="button" href="/factors"><ArrowLeft size={14}/>返回因子列表</AppLink><AppLink className="button" href={url(factorExperimentsPath(factor.id), { group: favoriteGroupId })}>该因子的实验记录</AppLink></div><div><span className="badge green">{factor.parent_id ? '派生条目' : '研究母因子'}</span><code>{factor.key}</code></div></div>
    <div className="favorite-actions"><FavoriteButton label="收藏因子" title={factor.name} target={{ kind: 'factor', factor_id: factor.id }}/>{factor.category && <FavoriteButton label="收藏分类" title={`${factor.category} · 因子分类`} target={{ kind: 'category', category: factor.category }}/>}</div>
    {favoriteGroupId && <div className="context-bar"><span>正在浏览收藏参数组的历次实验</span><AppLink className="text-link" href={withQuery(location.href, { group: null })}>查看该因子全部实验</AppLink></div>}
    <div className="panel history-selector"><label>历次实验<select aria-label="历次实验" value={selected} onChange={e => navigate(factorPath(factor.id, e.target.value, { ...Object.fromEntries(location.searchParams), scope: 'total', result_tab: null }))}>{choices.map(record => <option key={record.id} value={record.id}>{timestamp(record.run_at || record.created_at)} · {record.run_time_basis === 'archived_at' ? '归档时间 · ' : ''}{record.kind} · {record.has_raw ? '含原始结果' : '仅指标'} · {record.id.slice(0, 8)} · {paramsText(record.parameters).slice(0, 100)}</option>)}</select></label><span className="muted">共 {history.data?.total || 0} 次实验</span>{records.length < (history.data?.total || 0) && <button disabled={history.loading} onClick={() => setPage(p => p + 1)}>加载更早记录</button>}{scopes.length > 1 && <label>结果范围<select aria-label="结果范围" value={activeScope} onChange={e => navigate(withQuery(location.href, { scope: e.target.value }))}>{scopes.map(s => <option key={s}>{s}</option>)}</select></label>}</div>
    {factor.description && <p className="muted">{factor.description}</p>}
    {Object.keys(factor.locks || {}).length > 0 && <div className="factor-locks"><ConfigFields value={factor.locks}/></div>}
    {(history.error || experiment.error) && <div className="error" role="alert">{history.error || experiment.error}</div>}
    {!selected && !history.loading && <div className="empty"><h3>该因子暂无已归档实验</h3></div>}
    {experiment.data?.capture_error && <div className="error">原始结果捕获异常：{experiment.data.capture_error}</div>}
    {experiment.data && <div className="history-source-note"><span>实验 {selected.slice(0, 8)}</span><span>{paramsText(experiment.data.parameters)}</span><span>{experiment.data.metadata.metric_basis || '归档回测指标'}</span><div className="favorite-actions"><FavoriteButton label="收藏本次实验" title={`${factor.name} · ${selected.slice(0, 8)}`} target={{ kind: 'experiment', experiment_id: selected }}/><FavoriteButton label="收藏参数组" title={`${factor.name} · 参数组`} target={{ kind: 'parameter_group', experiment_id: selected, group_id: experiment.data.parameter_group_id }}/></div></div>}
    {experiment.data && <><nav className="tabs experiment-tabs">{[['config', '参数配置'], ['result', '回测结果'], ['raw', '原始数据'], ['research', '研究产物'], ['source', '来源与版本']].map(([key, title]) => <AppLink key={key} className={detailTab === key ? 'active' : ''} href={withQuery(location.href, { tab: key })} aria-current={detailTab === key ? 'page' : undefined}>{title}</AppLink>)}</nav>
      {detailTab === 'config' && <ParameterConfig experiment={experiment.data}/>}
      {(detailTab === 'raw' || detailTab === 'research') && renderData(experiment.data, detailTab)}
      {detailTab === 'source' && <ExperimentSource experiment={experiment.data}/>}
      {detailTab === 'result' && <ResultSurface key={selected + ':' + activeScope} identity={selected} scope={activeScope} isTiming={factor.strategy_type === 'timing'}/>}
    </>}
  </>;
}
