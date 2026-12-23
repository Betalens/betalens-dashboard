import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BarChart3,
  CalendarClock,
  ChartNoAxesCombined,
  CheckCircle2,
  CircleDollarSign,
  ClipboardList,
  Download,
  FileText,
  Folder,
  FolderOpen,
  Home,
  ListFilter,
  Loader2,
  Layers3,
  Play,
  RotateCw,
  Search,
  Settings,
  Table2,
  TerminalSquare,
  TrendingUp,
  XCircle
} from 'lucide-react';
import { api } from './api';
import { ResultClientContext, useResultClient } from './result-client';
import type { BacktestResultClient } from './result-client';
import type {
  EventFile,
  EventStudyAsset,
  EventStudyComparison,
  EventStudyResult,
  FactorDetail,
  FactorSummary,
  Metric,
  ResultSummary,
  RunState,
  StrategyType,
  TableMeta,
  TablePage
} from './types';

import ChartView from './ChartView';
import ResultCharts from './ResultCharts';
import type { ChartModel, ChartSeries, Point } from './chart-model';

type Page = 'home' | 'detail' | 'eventstudy' | 'allocation';
export type ResultTab = 'overview' | 'trades' | 'positions' | 'logs';

const FREQ_LABELS: Record<string, string> = {
  D: '每天',
  W: '每周',
  ME: '月末',
  QE: '季末'
};

const STATUS_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '运行中',
  completed: '回测完成',
  failed: '运行失败'
};

const WEIGHT_MODE_LABELS: Record<string, string> = {
  freeplay: '自由分组',
  'classic-long-short': '经典多空'
};

const STRATEGY_LABELS: Record<StrategyType, string> = {
  cross_sectional: '截面因子',
  timing: '择时策略'
};

const EXCESS_METRIC_LABELS = new Set([
  '基准收益',
  '基准年化收益',
  '基准波动率',
  '超额收益',
  '超额年化收益',
  '超额波动率',
  '超额最大回撤',
  '超额收益最大回撤',
  '超额夏普比率',
  '超额收益夏普比率',
  '超额卡玛比率',
  '日均超额收益',
  '贝塔',
  'Beta',
  '阿尔法',
  'Alpha',
  '跟踪误差',
  '信息比率',
  '相对基准胜率'
]);

const EVENT_FALLBACK_PARAMS: Record<string, unknown> = {
  event_file: '',
  code: '000001.SZ',
  benchmark_code: '',
  metric: 'close',
  table_name: 'market_daily_post_adjusted',
  multi_asset_mode: 'aggregate',
  window_before: 20,
  window_after: 20,
  holding_start_offset: 0,
  market_close_hour: 15,
  holding_days: '1,2,3,4,5',
  holding_months: '1,3,6,9,12'
};

const formatValue = (metric: Metric) => {
  if (metric.value === null || metric.value === undefined || metric.value === '') return '-';
  if (typeof metric.value === 'string') return metric.value;
  if (metric.format === 'percent') return `${(metric.value * 100).toFixed(2)}%`;
  if (Number.isInteger(metric.value)) return String(metric.value);
  return Math.abs(metric.value) >= 100 ? metric.value.toFixed(2) : metric.value.toFixed(3);
};

const metricGroup = (metric: Metric): 'raw' | 'excess' => {
  if (metric.group === 'raw' || metric.group === 'excess') return metric.group;
  if (EXCESS_METRIC_LABELS.has(metric.label) || metric.label.startsWith('超额') || metric.label.startsWith('基准')) {
    return 'excess';
  }
  return 'raw';
};

const asString = (value: unknown, fallback = '') => {
  if (value === undefined || value === null) return fallback;
  return String(value);
};

const asBool = (value: unknown, fallback = false) => {
  if (typeof value === 'boolean') return value;
  return fallback;
};

const asNumber = (value: unknown, fallback: number) => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const asNullableNumber = (value: unknown) => {
  if (value === undefined || value === null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const formatGroupList = (value: unknown) => {
  if (Array.isArray(value)) return value.join(',');
  if (value === undefined || value === null) return '';
  return String(value);
};

const hasGroupList = (value: unknown) => {
  if (Array.isArray(value)) return value.length > 0;
  if (value === undefined || value === null) return false;
  return String(value).trim().length > 0;
};

const isJsonLike = (value: unknown) => value !== null && typeof value === 'object';

const prettyJson = (value: unknown) => JSON.stringify(value ?? {}, null, 2);

const formatEventDateLabel = (value: unknown) => {
  const text = asString(value);
  if (!text) return '';
  const dateOnly = text.match(/^\d{4}-\d{2}-\d{2}/)?.[0];
  return dateOnly || text;
};

const parseEventCodes = (value: unknown) => Array.from(new Set(
  (Array.isArray(value) ? value : [value])
    .flatMap((item) => asString(item).split(/[,，;；\r\n]+/))
    .map((code) => code.trim())
    .filter(Boolean)
));

function AllocationPage() {
  const [configs, setConfigs] = useState<Array<{ name: string; path: string }>>([]);
  const [selectedConfig, setSelectedConfig] = useState('');
  const [runId, setRunId] = useState('');
  const [state, setState] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.allocationConfigs().then(items => { setConfigs(items); if (items[0]) setSelectedConfig(items[0].name); }).catch(err => setError(String(err))); }, []);
  useEffect(() => {
    if (!runId) return;
    let active = true;
    const poll = async () => {
      try {
        const next = await api.allocationRun(runId);
        if (active) setState(next);
        if (active && next.status !== 'completed' && next.status !== 'failed') window.setTimeout(poll, 800);
        if (active && next.status === 'completed') setState(await api.allocationSummary(runId));
      } catch (err) { if (active) setError(String(err)); }
    };
    poll();
    return () => { active = false; };
  }, [runId]);
  const start = async () => {
    if (!selectedConfig) return;
    setError(''); setState({ status: 'queued' });
    try { const result = await api.startAllocation(selectedConfig); setRunId(result.run_id); }
    catch (err) { setError(String(err)); }
  };
  const finalWeights = Array.isArray(state?.final_asset_weights) ? state?.final_asset_weights as Array<Record<string, unknown>> : [];
  const modelDiagnostics = Array.isArray(state?.model_diagnostics) ? state.model_diagnostics as Array<Record<string, unknown>> : [];
  const varianceContributions = Array.isArray(state?.model_variance_risk_contribution) ? state.model_variance_risk_contribution as Array<Record<string, unknown>> : [];
  return <section className="allocation-page">
    <div className="panel"><div className="section-heading"><h3>Allocation 实验</h3><span className="muted">YAML → DAG → 策略权重 → 组合资产权重</span></div>
      <div className="row"><label>配置<select value={selectedConfig} onChange={event => setSelectedConfig(event.target.value)}><option value="">选择 allocation YAML</option>{configs.map(item => <option key={item.name} value={item.name}>{item.name}</option>)}</select></label><button className="primary" disabled={!selectedConfig || state?.status === 'running'} onClick={start}><Play size={15}/>启动实验</button></div>
      {error && <p className="error">{error}</p>}
      {state && <pre className="code-block">{JSON.stringify({ run_id: state.run_id, status: state.status, pit: state.pit, strategies: state.strategies }, null, 2)}</pre>}
    </div>
    {finalWeights.length > 0 && <div className="panel"><h3>最终资产权重</h3><div className="table-wrap"><table><thead><tr>{Object.keys(finalWeights[0]).map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{finalWeights.slice(-20).map((row, index) => <tr key={index}>{Object.keys(finalWeights[0]).map(key => <td key={key}>{String(row[key] ?? '')}</td>)}</tr>)}</tbody></table></div></div>}
    {modelDiagnostics.length > 0 && <div className="panel"><h3>配置模型诊断</h3><p className="muted">最近 20 次决策：历史窗口、原生模型、可得时间与求解提示。返回权重不等于求解精度已获证明。</p><div className="table-wrap"><table><thead><tr>{Object.keys(modelDiagnostics[0]).map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{modelDiagnostics.slice(-20).map((row, index) => <tr key={index}>{Object.keys(modelDiagnostics[0]).map(key => <td key={key}>{String(row[key] ?? '')}</td>)}</tr>)}</tbody></table></div></div>}
    {varianceContributions.length > 0 && <div className="panel"><h3>模型估计的方差风险贡献占比</h3><p className="muted">配置层的风险贡献，不是穿透后最终组合的实测风险贡献，也不是 CVaR 等尾部风险贡献。</p><div className="table-wrap"><table><thead><tr>{Object.keys(varianceContributions[0]).map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{varianceContributions.slice(-30).map((row, index) => <tr key={index}>{Object.keys(varianceContributions[0]).map(key => <td key={key}>{String(row[key] ?? '')}</td>)}</tr>)}</tbody></table></div></div>}
  </section>;
}

// Keep asset colors stable across the two comparison charts so the legend is
// easy to follow when a user scans the event-study results.
const EVENT_ASSET_COLORS = [
  '#2d66a8',
  '#c45b4d',
  '#6a9f42',
  '#9b6cc2',
  '#d28b2d',
  '#3d9a9a',
  '#8b5e3c',
  '#5d718c'
];

type EventCodeSeries = {
  code: string;
  rows: Array<{ day: number | string; value: number | null }>;
};

const groupComparisonSeries = (
  rows: Array<Record<string, number | string | null>> | undefined,
  preferredCodes: string[]
): EventCodeSeries[] => {
  const grouped = new Map<string, EventCodeSeries['rows']>();
  (rows || []).forEach((row) => {
    const code = asString(row.code).trim();
    if (!code || row.day === null || row.day === undefined) return;
    if (!grouped.has(code)) grouped.set(code, []);
    grouped.get(code)!.push({
      day: row.day as number | string,
      value: asNullableNumber(row.mean)
    });
  });

  const codes = Array.from(new Set([
    ...preferredCodes,
    ...Array.from(grouped.keys())
  ]));
  return codes
    .filter((code) => grouped.has(code))
    .map((code) => ({
      code,
      rows: grouped.get(code)!.sort((a, b) => Number(a.day) - Number(b.day))
    }));
};

const hasOnlyExtremeGroupSelectors = (value: unknown) => {
  if (!hasGroupList(value)) return true;
  const items = Array.isArray(value)
    ? value
    : String(value).replace(/[，；;]/g, ',').split(',');
  return items.every((item) => ['max', 'min'].includes(String(item).trim().toLowerCase()));
};

const formatEventAssetLabel = (code: string, assets: EventStudyAsset[] | undefined) => {
  const asset = assets?.find((item) => item.code === code);
  const label = asString(asset?.label).trim();
  if (label) return label;
  const name = asString(asset?.name).trim();
  return name ? `${code} ${name}` : code;
};

const formatEventStatsRows = (
  rows: Array<Record<string, unknown>>,
  assets: EventStudyAsset[] | undefined
) => rows.map((row) => {
  const { code, ...stats } = row;
  if ('mean' in stats) stats.mean = formatPercent(asNumber(stats.mean, Number.NaN));
  if ('std' in stats) stats.std = formatPercent(asNumber(stats.std, Number.NaN));
  return {
    ...(code !== undefined ? { '标的代码': formatEventAssetLabel(asString(code), assets) } : {}),
    ...stats
  };
});

const formatEventStatistic = (value: unknown) => {
  const numeric = asNullableNumber(value);
  return numeric === null ? '-' : numeric.toFixed(3);
};

const formatEventSummaryRows = (
  rows: Array<Record<string, number | string | null>>,
  assets: EventStudyAsset[] | undefined
) => rows.map((row) => ({
  '标的代码': formatEventAssetLabel(asString(row.code), assets),
  '事件数': row.eventCount,
  '覆盖率': formatPercent(asNumber(row.coverage, Number.NaN)),
  'Day 0 平均收益': formatPercent(asNumber(row.day0Mean, Number.NaN)),
  'Day 0 t统计': formatEventStatistic(row.day0TStat),
  'Day 0 上涨概率': formatPercent(asNumber(row.day0PositiveProb, Number.NaN)),
  [`${row.holdingPeriod ?? '最长持有期'}平均收益`]: formatPercent(asNumber(row.holdingMean, Number.NaN)),
  '持有收益 t统计': formatEventStatistic(row.holdingTStat),
  '持有盈利概率': formatPercent(asNumber(row.holdingPositiveProb, Number.NaN))
}));

const buildRunParams = (defaults: Record<string, unknown>) => ({
  ...defaults,
  start_date: asString(defaults.start_date, '2024-01-01'),
  end_date: asString(defaults.end_date, '2025-12-31'),
  initial_amount: asNumber(defaults.initial_amount, 100000000),
  rebal_freq: asString(defaults.rebal_freq, 'W'),
  n_quantiles: asNumber(defaults.n_quantiles, 80),
  grouping_mode: asString(defaults.grouping_mode, 'equal_count'),
  index_code: asString(defaults.index_code),
  benchmark_code: asString(defaults.benchmark_code, asString(defaults.index_code)),
  direction: asString(defaults.direction, 'positive'),
  use_industry: asBool(defaults.use_industry),
  use_mktcap: asBool(defaults.use_mktcap),
  winsorize_method: asString(defaults.winsorize_method, 'none'),
  winsorize_n: asNumber(defaults.winsorize_n, 3),
  standardize_method: asString(defaults.standardize_method, 'none'),
  neutralize: asBool(defaults.neutralize),
  industry_scheme: defaults.industry_scheme ?? {scheme_code: null, level: 1},
  backtest_metric: asString(defaults.backtest_metric, 'close'),
  weight_mode: asString(defaults.weight_mode, 'freeplay'),
  long_groups: defaults.long_groups ?? null,
  short_groups: defaults.short_groups ?? null,
  group_weights: defaults.group_weights || {},
  intra_group_allocation: defaults.intra_group_allocation || {},
  include_profiling: asBool(defaults.include_profiling, true),
  experiment_export_enabled: asBool(defaults.experiment_export_enabled, false)
});

function App() {
  const [page, setPage] = useState<Page>('home');
  const [directoryMode, setDirectoryMode] = useState<StrategyType>('cross_sectional');
  const [factors, setFactors] = useState<FactorSummary[]>([]);
  const [selected, setSelected] = useState<FactorSummary | null>(null);
  const [detail, setDetail] = useState<FactorDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.factors(true)
      .then(setFactors)
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const openFactor = async (factor: FactorSummary) => {
    setDirectoryMode(factor.strategy_type || 'cross_sectional');
    setSelected(factor);
    setDetail(null);
    setPage('detail');
    setError(null);
    try {
      const next = await api.factor(factor.factor_class, factor.name);
      setDetail(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const showDirectory = (strategyType: StrategyType) => {
    setDirectoryMode(strategyType);
    setPage('home');
  };
  const activeStrategy = page === 'detail' ? (detail || selected)?.strategy_type || directoryMode : directoryMode;

  return (
    <div className="app-shell">
      <header className="top-strip">
        <button className="ghost-button" onClick={() => showDirectory(directoryMode)} title="主页">
          <Home size={17} />
        </button>
        <div>
          <div className="brand">betalens Dashboard</div>
          <div className="brand-sub">因子与择时回测控制台</div>
        </div>
        <nav className="top-tabs" aria-label="页面切换">
          <button
            className={`top-tab ${page !== 'eventstudy' && activeStrategy === 'cross_sectional' ? 'active' : ''}`}
            onClick={() => showDirectory('cross_sectional')}
          >
            <BarChart3 size={15} />
            截面因子
          </button>
          <button
            className={`top-tab ${page !== 'eventstudy' && activeStrategy === 'timing' ? 'active' : ''}`}
            onClick={() => showDirectory('timing')}
          >
            <TrendingUp size={15} />
            择时策略
          </button>
          <button className={`top-tab ${page === 'eventstudy' ? 'active' : ''}`} onClick={() => setPage('eventstudy')}>
            <CalendarClock size={15} />
            事件研究
          </button>
          <button className={`top-tab ${page === 'allocation' ? 'active' : ''}`} onClick={() => setPage('allocation')}>
            <Layers3 size={15} />
            Allocation
          </button>
        </nav>
      </header>
      {error && <div className="global-error">{error}</div>}


      {page === 'home' && (
        <HomePage factors={factors} loading={loading} strategyType={directoryMode} onOpen={openFactor} />
      )}
      {page === 'detail' && (
        <FactorPage factor={selected} detail={detail} onBack={() => setPage('home')} />
      )}
      {page === 'eventstudy' && (
        <EventStudyPage onBack={() => showDirectory(directoryMode)} />
      )}
      {page === 'allocation' && <AllocationPage />}
    </div>
  );
}

function HomePage({
  factors,
  loading,
  strategyType,
  onOpen
}: {
  factors: FactorSummary[];
  loading: boolean;
  strategyType: StrategyType;
  onOpen: (factor: FactorSummary) => void;
}) {
  const [query, setQuery] = useState('');
  const [factorClass, setFactorClass] = useState('全部');
  const scopedFactors = useMemo(
    () => factors.filter((factor) => (factor.strategy_type || 'cross_sectional') === strategyType),
    [factors, strategyType]
  );
  const classes = useMemo(() => ['全部', ...Array.from(new Set(scopedFactors.map((f) => f.factor_class)))], [scopedFactors]);
  useEffect(() => {
    if (!classes.includes(factorClass)) setFactorClass('全部');
  }, [classes, factorClass]);
  const filtered = scopedFactors.filter((factor) => {
    const text = `${factor.factor_class} ${factor.name} ${factor.formula} ${factor.logic}`.toLowerCase();
    return (factorClass === '全部' || factor.factor_class === factorClass) && text.includes(query.toLowerCase());
  });
  const title = STRATEGY_LABELS[strategyType];
  const subtitle = strategyType === 'timing'
    ? '展示标记为 timing 的单标的择时策略，结果区聚焦胜率赔率、仓位暴露与预测收益能力。'
    : '展示默认 cross_sectional 截面因子，沿用现有分组回测和因子诊断。';

  return (
    <main className="home-page">
      <section className="home-toolbar">
        <div>
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <div className="home-filters">
          <div className="search-box">
            <Search size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索因子/公式/逻辑" />
          </div>
          <select value={factorClass} onChange={(event) => setFactorClass(event.target.value)}>
            {classes.map((cls) => (
              <option key={cls}>{cls}</option>
            ))}
          </select>
        </div>
      </section>
      {loading ? (
        <div className="empty-state">
          <Loader2 className="spin" size={22} />
          正在扫描策略...
        </div>
      ) : (
        <FactorDirectory factors={filtered} allFactors={scopedFactors} onOpen={onOpen} />
      )}
    </main>
  );
}

function FactorDirectory({
  factors,
  allFactors,
  onOpen
}: {
  factors: FactorSummary[];
  allFactors: FactorSummary[];
  onOpen: (factor: FactorSummary) => void;
}) {
  const classes = useMemo(() => Array.from(new Set(allFactors.map((factor) => factor.factor_class))).sort(), [allFactors]);
  const [openDirs, setOpenDirs] = useState<Set<string>>(() => new Set(classes));

  useEffect(() => {
    setOpenDirs((prev) => {
      const next = new Set(prev);
      classes.forEach((cls) => next.add(cls));
      return next;
    });
  }, [classes]);

  const filteredByClass = useMemo(() => {
    const map = new Map<string, FactorSummary[]>();
    factors.forEach((factor) => {
      if (!map.has(factor.factor_class)) map.set(factor.factor_class, []);
      map.get(factor.factor_class)!.push(factor);
    });
    map.forEach((items) => items.sort((a, b) => a.name.localeCompare(b.name)));
    return map;
  }, [factors]);

  const toggleDir = (cls: string) => {
    setOpenDirs((prev) => {
      const next = new Set(prev);
      if (next.has(cls)) next.delete(cls);
      else next.add(cls);
      return next;
    });
  };

  if (!factors.length) {
    return <div className="empty-state">无匹配因子</div>;
  }

  return (
    <section className="factor-directory">
      {classes.map((cls) => {
        const visible = filteredByClass.get(cls) || [];
        if (!visible.length) return null;
        const isOpen = openDirs.has(cls);
        const total = allFactors.filter((factor) => factor.factor_class === cls).length;
        return (
          <div className="factor-folder" key={cls}>
            <button className="folder-header" onClick={() => toggleDir(cls)}>
              {isOpen ? <FolderOpen size={18} /> : <Folder size={18} />}
              <strong>{cls}</strong>
              <span>{visible.length === total ? `${total} 个因子` : `${visible.length} / ${total} 个因子`}</span>
            </button>
            {isOpen ? (
              <div className="factor-grid folder-factor-grid">
                {visible.map((factor) => (
                  <button className="factor-card" key={`${factor.factor_class}/${factor.name}`} onClick={() => onOpen(factor)}>
                    <div className="card-title-row">
                      <span className="class-pill">{factor.factor_class}</span>
                      <span className="pill-row">
                        <span className={`strategy-pill ${factor.strategy_type || 'cross_sectional'}`}>
                          {STRATEGY_LABELS[factor.strategy_type || 'cross_sectional']}
                        </span>
                        <span className="freq-pill">{FREQ_LABELS[asString(factor.defaults.rebal_freq)] || asString(factor.defaults.rebal_freq, 'D')}</span>
                      </span>
                    </div>
                    <h2>{factor.name}</h2>
                    <p className="formula">{factor.formula || '未提供公式'}</p>
                    <p className="logic">{factor.logic || '未提供逻辑说明'}</p>
                    <div className="input-list">
                      {Object.entries(factor.inputs).map(([key, value]) => (
                        <span key={key}>{key}: {value}</span>
                      ))}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function FactorPage({
  factor,
  detail,
  onBack
}: {
  factor: FactorSummary | null;
  detail: FactorDetail | null;
  onBack: () => void;
}) {
  const source = detail || factor;
  const isTiming = (source?.strategy_type || 'cross_sectional') === 'timing';
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [computeKwargs, setComputeKwargs] = useState<Record<string, unknown>>({});
  const [runId, setRunId] = useState<string | null>(null);
  const [state, setState] = useState<RunState | null>(null);
  const [result, setResult] = useState<ResultSummary | null>(null);
  const [logs, setLogs] = useState('');
  const [activeTab, setActiveTab] = useState<ResultTab>('overview');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!factor) return;
    setParams(buildRunParams(factor.defaults || {}));
    setComputeKwargs({});
    setRunId(null);
    setState(null);
    setResult(null);
    setLogs('');
    setSubmitting(false);
    setActiveTab('overview');
    setError(null);
  }, [factor?.factor_class, factor?.name]);

  useEffect(() => {
    if (!detail) return;
    setParams((prev) => ({ ...buildRunParams(detail.defaults || {}), ...prev }));
    setComputeKwargs(detail.compute_kwargs || {});
  }, [detail]);

  useEffect(() => {
    if (!runId) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let presented = false;
    const poll = async () => {
      try {
        const next = await api.run(runId);
        if (abort.signal.aborted) return;
        setState(next);
        if (next.status === 'completed') {
          const data = await api.summary(runId, abort.signal);
          if (abort.signal.aborted) return;
          setResult(data);
          if (!presented) { setActiveTab('overview'); presented = true; }
          if (!data.presentation || data.presentation.error || (data.presentation.ready && !data.presentation.exportPending)) return;
          timer = setTimeout(poll, 1200); return;
        }
        if (next.status === 'failed') return;
      } catch (err) {
        if (abort.signal.aborted) return;
        setError(err instanceof Error ? err.message : String(err));
      }
      timer = setTimeout(poll, 1200);
    };
    poll();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [runId]);

  useEffect(() => {
    if (!runId) return;
    setLogs('');
    const events = new EventSource(`/api/runs/${runId}/logs`);
    events.addEventListener('log', (event) => {
      const payload = JSON.parse((event as MessageEvent).data);
      setLogs((prev) => prev + payload.chunk);
    });
    events.addEventListener('close', () => events.close());
    events.onerror = () => events.close();
    return () => events.close();
  }, [runId]);

  const updateParam = (key: string, value: unknown) => setParams((prev) => ({ ...prev, [key]: value }));
  const updateCompute = (key: string, value: unknown) => setComputeKwargs((prev) => ({ ...prev, [key]: value }));

  const startRun = async () => {
    if (!source) return;
    setError(null);
    if (
      !isTiming
      &&
      asString(params.weight_mode, 'freeplay') === 'freeplay'
      && !hasGroupList(params.long_groups)
      && !hasGroupList(params.short_groups)
    ) {
      setError('自由分组模式必须至少填写做多分组或做空分组。');
      return;
    }
    if (
      !isTiming
      && asString(params.weight_mode, 'freeplay') === 'freeplay'
      && asString(params.grouping_mode, 'equal_count') === 'value'
      && (
        !hasOnlyExtremeGroupSelectors(params.long_groups)
        || !hasOnlyExtremeGroupSelectors(params.short_groups)
      )
    ) {
      setError('按值边界分组的自由分组模式只能填写 max 或 min。');
      return;
    }
    setResult(null);
    setLogs('[dashboard] 正在提交回测任务...\n');
    setState(null);
    setSubmitting(true);
    setActiveTab('logs');
    try {
      const created = await api.startRun({
        factor_class: source.factor_class,
        name: source.name,
        parameters: params,
        compute_kwargs: computeKwargs
      });
      setRunId(created.run_id);
      setActiveTab('logs');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const clearRuns = async () => {
    setError(null);
    try {
      const cleared = await api.clearRuns();
      setRunId(null);
      setState(null);
      setResult(null);
      setSubmitting(false);
      setLogs(`[dashboard] 已清空 ${cleared.cleared} 个旧任务\n`);
      setActiveTab('logs');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  if (!source) {
    return <main className="empty-state">未选择因子</main>;
  }

  return (
    <main className="detail-page">
      <section className="run-header">
        <div className="title-block">
          <button className="ghost-button" onClick={onBack}>返回</button>
          <div>
            <h1>{source.factor_class}/{source.name}</h1>
            <p>{STRATEGY_LABELS[source.strategy_type || 'cross_sectional']} · {source.source}</p>
          </div>
        </div>
        <div className="run-actions">
          <StatusBadge state={state} />
          <button className="secondary-button" onClick={clearRuns} disabled={submitting} title="清空旧任务">
            <RotateCw size={15} />
            清空任务
          </button>
          <button className="primary-button" onClick={startRun} disabled={!source || submitting || state?.status === 'running' || state?.status === 'queued'}>
            {submitting || state?.status === 'running' || state?.status === 'queued' ? <Loader2 className="spin" size={16} /> : <Play size={16} />}
            运行回测
          </button>
        </div>
      </section>

      <section className="settings-bar">
        <span>设置：</span>
        <strong>{asString(params.start_date)} 到 {asString(params.end_date)}</strong>
        <span>￥{Number(params.initial_amount || 0).toLocaleString()}</span>
        <span>{FREQ_LABELS[asString(params.rebal_freq)] || asString(params.rebal_freq)}</span>
        <span>{isTiming ? '策略' : '分组'}：{isTiming ? '单标的择时' : WEIGHT_MODE_LABELS[asString(params.weight_mode)] || asString(params.weight_mode, 'freeplay')}</span>
        {asString(params.benchmark_code) ? <span>基准：{asString(params.benchmark_code)}</span> : null}
        <span>状态：{state ? STATUS_LABELS[state.status] : '未运行'}</span>
        {state?.elapsed_seconds ? <span>耗时 {state.elapsed_seconds.toFixed(1)}s</span> : null}
        <span className="python-pill">Python</span>
      </section>

      {error && <div className="global-error">{error}</div>}

      {state?.experiment_export?.status === 'saved' ? (
        <div className="settings-bar">已保存到实验库：<code>{state.experiment_export.experiment_id}</code></div>
      ) : state?.experiment_export?.status === 'failed' ? (
        <div className="global-error">计算结果已保留，实验入库失败：{state.experiment_export.error}</div>
      ) : null}

      <div className="detail-layout">
        <ResultNavigation activeTab={activeTab} onTab={setActiveTab} isTiming={isTiming}>
          <div className="nav-divider" />
          <ParameterPanel
            params={params}
            computeKwargs={computeKwargs}
            isTiming={isTiming}
            onParam={updateParam}
            onCompute={updateCompute}
          />
        </ResultNavigation>

        <section className="content-panel">
          <BacktestResultView result={result} state={state} runId={runId} tab={activeTab} isTiming={isTiming} logs={logs} />
        </section>
      </div>
    </main>
  );
}

function StatusBadge({ state }: { state: RunState | null }) {
  if (!state) return <span className="status-badge idle"><Activity size={16} />未运行</span>;
  const icon = state.status === 'completed' ? <CheckCircle2 size={16} /> : state.status === 'failed' ? <XCircle size={16} /> : <Loader2 className="spin" size={16} />;
  return <span className={`status-badge ${state.status}`}>{icon}{STATUS_LABELS[state.status]}</span>;
}

function NavButton({ icon, active, onClick, children }: { icon: React.ReactNode; active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button className={`nav-button ${active ? 'active' : ''}`} onClick={onClick}>{icon}<span>{children}</span></button>;
}

export function ResultNavigation({ activeTab, onTab, isTiming, children, renderLink }: {
  activeTab: ResultTab; onTab: (tab: ResultTab) => void; isTiming: boolean; children?: React.ReactNode;
  renderLink?: (tab: ResultTab, className: string, children: React.ReactNode) => React.ReactNode;
}) {
  const item = (tab: ResultTab, icon: React.ReactNode, label: string) => renderLink
    ? renderLink(tab, `nav-button ${activeTab === tab ? 'active' : ''}`, <>{icon}<span>{label}</span></>)
    : <NavButton icon={icon} active={activeTab === tab} onClick={() => onTab(tab)}>{label}</NavButton>;
  return <aside className="side-nav">
    {item('overview', <CircleDollarSign size={18}/>, isTiming ? '择时概览' : '收益概述')}
    {item('trades', <ClipboardList size={18}/>, '交易详情')}
    {item('positions', <BarChart3 size={18}/>, '每日持仓&收益')}
    {item('logs', <TerminalSquare size={18}/>, '日志输出')}
    {children}
  </aside>;
}

/** Canonical renderer consumed by both the execution and offline dashboards. */
export function BacktestResultView({ result, state, runId, tab = 'overview', isTiming = false, logs = '', client = api }: {
  result: ResultSummary | null; state: RunState | null; runId: string | null; tab?: ResultTab;
  isTiming?: boolean; logs?: string; client?: BacktestResultClient;
}) {
  return <ResultClientContext.Provider value={client}>
    {result?.executionPolicy && <div className="comparison-warning">{result.executionPolicy.suspension === 'disabled' ? '本次回测已关闭交易状态检查。' : '停牌日禁止买卖；缺少完整停牌覆盖时中止回测。'}{result.executionPolicy.uses_hindsight && '退市清仓使用事后退市信息：在退市前最后可交易日收盘清仓，未变现残余持仓在退市日减值为零。'}</div>}
    {tab === 'overview' && (result ? <ResultCharts result={result}/> : <Waiting state={state}/>)}
    {tab === 'trades' && <Trades runId={runId} result={result} />}
    {tab === 'positions' && <Positions runId={runId} result={result} />}
    {tab === 'logs' && <Logs logs={logs} state={state} />}
  </ResultClientContext.Provider>;
}

function ParameterPanel({
  params,
  computeKwargs,
  isTiming,
  onParam,
  onCompute
}: {
  params: Record<string, unknown>;
  computeKwargs: Record<string, unknown>;
  isTiming: boolean;
  onParam: (key: string, value: unknown) => void;
  onCompute: (key: string, value: unknown) => void;
}) {
  return (
    <div className="parameter-panel">
      <h3><Settings size={16} />参数</h3>
      <LabeledInput label="起始日期" type="date" value={asString(params.start_date)} onChange={(v) => onParam('start_date', v)} />
      <LabeledInput label="结束日期" type="date" value={asString(params.end_date)} onChange={(v) => onParam('end_date', v)} />
      <LabeledInput label="初始资金" type="number" value={asString(params.initial_amount)} onChange={(v) => onParam('initial_amount', Number(v))} />
      <label className="field inline"><input type="checkbox" checked={Boolean(params.experiment_export_enabled)} onChange={(event) => onParam('experiment_export_enabled', event.target.checked)} />保存到实验库</label>
      <label className="field">
        调仓频率
        <select value={asString(params.rebal_freq)} onChange={(event) => onParam('rebal_freq', event.target.value)}>
          <option value="D">每天</option>
          <option value="W">每周</option>
          <option value="M">月末</option>
          <option value="Q">季末</option>
          <option value="H">半年末</option>
          <option value="Y">年末</option>
        </select>
      </label>
      {!isTiming ? (
        <>
          <LabeledInput label="分组数" type="number" value={asString(params.n_quantiles)} onChange={(v) => onParam('n_quantiles', Number(v))} />
          <h3><ListFilter size={16} />分组模式</h3>
          <label className="field">
            分组方法
            <select value={asString(params.grouping_mode, 'equal_count')} onChange={(event) => onParam('grouping_mode', event.target.value)}>
              <option value="equal_count">等额分组</option>
              <option value="value">按值边界分组</option>
            </select>
          </label>
          <label className="field">
            模式
            <select value={asString(params.weight_mode, 'freeplay')} onChange={(event) => onParam('weight_mode', event.target.value)}>
              <option value="freeplay">自由分组</option>
              <option value="classic-long-short">经典多空</option>
            </select>
          </label>
          {asString(params.weight_mode, 'freeplay') === 'freeplay' ? (
            <>
              <LabeledInput
                label="做多分组"
                value={formatGroupList(params.long_groups)}
                placeholder={asString(params.grouping_mode) === 'value' ? '按值分组请填 max/min' : '留空=无做多，如 19'}
                onChange={(v) => onParam('long_groups', v)}
              />
              <LabeledInput
                label="做空分组"
                value={formatGroupList(params.short_groups)}
                placeholder={asString(params.grouping_mode) === 'value' ? '按值分组请填 max/min' : '留空=无做空，如 0,1'}
                onChange={(v) => onParam('short_groups', v)}
              />
            </>
          ) : null}
          <LabeledInput label="指数代码" value={asString(params.index_code)} onChange={(v) => onParam('index_code', v)} />
        </>
      ) : null}
      <LabeledInput label="基准代码" value={asString(params.benchmark_code)} onChange={(v) => onParam('benchmark_code', v)} />
      <LabeledInput label="交易价格" value={asString(params.backtest_metric)} onChange={(v) => onParam('backtest_metric', v)} />
      {'warmup_days' in params ? <LabeledInput label="预热天数" type="number" value={asString(params.warmup_days)} onChange={(v) => onParam('warmup_days', Number(v))} /> : null}
      {'pretom_only' in params ? <label className="field inline"><input type="checkbox" checked={Boolean(params.pretom_only)} onChange={(event) => onParam('pretom_only', event.target.checked)} />PreTOM择时</label> : null}
      {'pretom_lo' in params ? <LabeledInput label="PreTOM起点" type="number" value={asString(params.pretom_lo)} onChange={(v) => onParam('pretom_lo', Number(v))} /> : null}
      {'pretom_hi' in params ? <LabeledInput label="PreTOM终点" type="number" value={asString(params.pretom_hi)} onChange={(v) => onParam('pretom_hi', Number(v))} /> : null}
      {!isTiming ? (
        <>
          <h3><Settings size={16} />预处理</h3>
          <label className="field">
            截尾方法
            <select value={asString(params.winsorize_method, 'none')} onChange={(event) => onParam('winsorize_method', event.target.value)}>
              <option value="none">关闭</option>
              <option value="mad">MAD</option>
              <option value="percentile">分位数</option>
              <option value="std">标准差</option>
            </select>
          </label>
          {asString(params.winsorize_method, 'none') !== 'none' ? (
            <LabeledInput label="截尾阈值" type="number" value={asString(params.winsorize_n)} onChange={(v) => onParam('winsorize_n', Number(v))} />
          ) : null}
          <label className="field">
            标准化方法
            <select value={asString(params.standardize_method, 'none')} onChange={(event) => onParam('standardize_method', event.target.value)}>
              <option value="none">关闭</option>
              <option value="zscore">Z-score</option>
              <option value="rank">Rank</option>
              <option value="minmax">Min-max</option>
            </select>
          </label>
          <label className="field inline"><input type="checkbox" checked={Boolean(params.neutralize)} onChange={(event) => onParam('neutralize', event.target.checked)} />启用中性化</label>
          <label className="field inline"><input type="checkbox" checked={Boolean(params.use_industry)} onChange={(event) => onParam('use_industry', event.target.checked)} />行业中性化</label>
          <label className="field inline"><input type="checkbox" checked={Boolean(params.use_mktcap)} onChange={(event) => onParam('use_mktcap', event.target.checked)} />市值中性化</label>
          <label className="field inline"><input type="checkbox" checked={Boolean(params.include_profiling)} onChange={(event) => onParam('include_profiling', event.target.checked)} />Profiling</label>
        </>
      ) : null}
      {Object.keys(computeKwargs).length ? <h3><ListFilter size={16} />{isTiming ? '择时参数' : '算子参数'}</h3> : null}
      {Object.entries(computeKwargs).map(([key, value]) => (
        isJsonLike(value) ? (
          <JsonInput key={key} label={key} value={value} onChange={(next) => onCompute(key, next)} />
        ) : (
          <LabeledInput key={key} label={key} type={typeof value === 'number' ? 'number' : 'text'} value={asString(value)} onChange={(v) => onCompute(key, typeof value === 'number' ? Number(v) : v)} />
        )
      ))}
    </div>
  );
}

function JsonInput({
  label,
  value,
  onChange
}: {
  label: string;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const [draft, setDraft] = useState(prettyJson(value));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDraft(prettyJson(value));
    setError(null);
  }, [value]);

  const commit = () => {
    try {
      onChange(JSON.parse(draft));
      setError(null);
    } catch {
      setError('JSON格式错误，修正后会写入运行配置。');
    }
  };

  return (
    <label className="field">
      {label}
      <textarea
        value={draft}
        rows={Math.min(10, Math.max(3, draft.split('\n').length))}
        spellCheck={false}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
      />
      {error ? <span className="field-help">{error}</span> : null}
    </label>
  );
}

function LabeledInput({
  label,
  value,
  onChange,
  type = 'text',
  placeholder = '',
  error = ''
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  placeholder?: string;
  error?: string;
}) {
  return (
    <label className="field">
      {label}
      <input
        type={type}
        value={value}
        placeholder={placeholder}
        aria-invalid={Boolean(error)}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? <span className="field-help">{error}</span> : null}
    </label>
  );
}

function EventStudyPage({ onBack }: { onBack: () => void }) {
  const [files, setFiles] = useState<EventFile[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [params, setParams] = useState<Record<string, unknown>>(() => ({ ...EVENT_FALLBACK_PARAMS }));
  const [result, setResult] = useState<EventStudyResult | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.eventFiles()
      .then((payload) => {
        const items = payload.files || [];
        setFiles(items);
        setParams((prev) => ({
          ...EVENT_FALLBACK_PARAMS,
          ...(payload.defaults || {}),
          event_file: pickEventFile(payload.defaults, items, prev)
        }));
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setLoadingFiles(false));
  }, []);

  const selectedFile = files.find((file) => file.id === params.event_file);
  const eventCodes = useMemo(() => parseEventCodes(params.code), [params.code]);
  const codeMissing = eventCodes.length === 0;
  const isMultiAsset = eventCodes.length > 1;
  const comparisonInvalid = params.multi_asset_mode === 'compare' && !isMultiAsset;
  const codeError = codeMissing
    ? '至少需要一个标的代码'
    : comparisonInvalid ? '多标的比较模式至少需要两个标的代码' : '';
  const update = (key: string, value: unknown) => setParams((prev) => ({ ...prev, [key]: value }));
  const updateCodes = (value: string) => setParams((prev) => {
    const nextCodes = parseEventCodes(value);
    const previousCodes = parseEventCodes(prev.code);
    return {
      ...prev,
      code: value,
      // The dashboard defaults to the useful per-asset view when the user
      // changes from one code to several.  An explicit aggregate selection is
      // preserved while editing an already multi-asset request.
      multi_asset_mode: nextCodes.length > 1
        ? previousCodes.length <= 1 && prev.multi_asset_mode === 'aggregate'
          ? 'compare'
          : prev.multi_asset_mode
        : 'aggregate'
    };
  });

  const run = async () => {
    if (codeMissing) {
      setError('至少需要一个标的代码');
      return;
    }
    if (comparisonInvalid) {
      setError('多标的比较模式至少需要两个标的代码');
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const data = await api.runEventStudy(params);
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <main className="detail-page">
      <section className="run-header">
        <div className="title-block">
          <button className="ghost-button" onClick={onBack}>返回</button>
          <div>
            <h1>事件研究</h1>
            <p>扫描 betalens-factor/tools/eventstudy 下的事件时点文件，分析事件窗口收益表现。</p>
          </div>
        </div>
        <div className="run-actions">
          <span className={`status-badge ${running ? 'running' : result ? 'completed' : 'idle'}`}>
            {running ? <Loader2 className="spin" size={16} /> : result ? <CheckCircle2 size={16} /> : <Activity size={16} />}
            {running ? '分析中' : result ? '分析完成' : '未运行'}
          </span>
          <button className="primary-button" onClick={run} disabled={running || !params.event_file || codeMissing || comparisonInvalid}>
            {running ? <Loader2 className="spin" size={16} /> : <Play size={16} />}
            运行分析
          </button>
        </div>
      </section>

      <section className="settings-bar">
        <span>事件文件：</span>
        <strong>{selectedFile?.name || asString(params.event_file, '未选择')}</strong>
        <span>{selectedFile ? `${selectedFile.eventCount} 个事件` : ''}</span>
        <span>{asString(params.code)}</span>
        {isMultiAsset ? <span>{params.multi_asset_mode === 'compare' ? '同图比较' : '等权聚合'}</span> : null}
        <span>{asString(params.window_before)} / {asString(params.window_after)} 天</span>
        {asString(params.benchmark_code) ? <span>基准 {asString(params.benchmark_code)}</span> : null}
      </section>

      {error && <div className="global-error">{error}</div>}

      <div className="detail-layout">
        <aside className="side-nav">
          <div className="parameter-panel">
            <h3><Settings size={16} />事件参数</h3>
            <label className="field">
              事件文件
              <select value={asString(params.event_file)} onChange={(event) => update('event_file', event.target.value)}>
                {loadingFiles ? <option>扫描中...</option> : null}
                {files.map((file) => (
                  <option key={file.id} value={file.id} disabled={Boolean(file.error)}>
                    {file.name} ({file.eventCount})
                  </option>
                ))}
              </select>
            </label>
            <LabeledInput
              label="标的代码"
              value={asString(params.code)}
              onChange={updateCodes}
              placeholder="例如 000001.SZ，600000.SH"
              error={codeError}
            />
            <label className="field">
              多标的处理
              <select
                value={asString(params.multi_asset_mode, 'aggregate')}
                onChange={(event) => update('multi_asset_mode', event.target.value)}
                disabled={!isMultiAsset}
              >
                <option value="aggregate">等权聚合</option>
                <option value="compare">同图比较</option>
              </select>
            </label>
            <LabeledInput label="基准代码" value={asString(params.benchmark_code)} onChange={(v) => update('benchmark_code', v)} />
            <LabeledInput label="价格指标" value={asString(params.metric)} onChange={(v) => update('metric', v)} />
            <LabeledInput label="数据表" value={asString(params.table_name)} onChange={(v) => update('table_name', v)} />
            <LabeledInput label="事件前窗口" type="number" value={asString(params.window_before)} onChange={(v) => update('window_before', Number(v))} />
            <LabeledInput label="事件后窗口" type="number" value={asString(params.window_after)} onChange={(v) => update('window_after', Number(v))} />
            <LabeledInput label="持有起点偏移" type="number" value={asString(params.holding_start_offset)} onChange={(v) => update('holding_start_offset', Number(v))} />
            <LabeledInput label="收盘小时" type="number" value={asString(params.market_close_hour)} onChange={(v) => update('market_close_hour', Number(v))} />
            <LabeledInput label="持有天数" value={asString(params.holding_days)} onChange={(v) => update('holding_days', v)} />
            <LabeledInput label="持有月数" value={asString(params.holding_months)} onChange={(v) => update('holding_months', v)} />
          </div>
        </aside>

        <section className="content-panel">
          <div className="view-stack">
            <EventFilePreview file={selectedFile} />
            {result ? <EventStudyResultView result={result} /> : <Waiting state={running ? { status: 'running' } as RunState : null} />}
          </div>
        </section>
      </div>
    </main>
  );
}

function pickEventFile(
  defaults: Record<string, unknown> | undefined,
  files: EventFile[],
  previous: Record<string, unknown>
) {
  const previousId = asString(previous.event_file);
  if (previousId && files.some((file) => file.id === previousId && !file.error)) return previousId;

  const defaultId = asString(defaults?.event_file);
  if (defaultId && files.some((file) => file.id === defaultId && !file.error)) return defaultId;

  return files.find((file) => !file.error)?.id || defaultId || previousId || '';
}

function EventFilePreview({ file }: { file?: EventFile }) {
  if (!file) return null;
  return (
    <div className="table-page">
      <div className="table-header">
        <div>
          <div className="section-title"><CalendarClock size={18} />事件文件</div>
          <div className="holding-subtitle">{file.path}</div>
        </div>
        <div className="event-file-stats">
          <span>{file.eventCount} 个事件</span>
          <span>{file.dateFrom} 至 {file.dateTo}</span>
        </div>
      </div>
      {file.error ? <div className="global-error">{file.error}</div> : <SimpleTable rows={file.sample} maxHeight={180} />}
    </div>
  );
}

function EventStudyResultView({ result }: { result: EventStudyResult }) {
  const daily = result.charts.dailyStats;
  const holding = result.tables.holdingStats;
  const matrix = result.charts.returnsMatrix;
  const priceMatrix = result.charts.priceMatrix || [];
  const summary = result.summary;
  const codeLabel = (code: string) => formatEventAssetLabel(code, result.assets);
  const requestedCodes = useMemo(
    () => parseEventCodes(result.parameters.code),
    [result.parameters.code]
  );
  const validCodes = useMemo(() => {
    const summaryCodes = summary.validCodes;
    if (Array.isArray(summaryCodes) || typeof summaryCodes === 'string') {
      return parseEventCodes(summaryCodes);
    }
    return parseEventCodes(result.parameters.code);
  }, [result.parameters.code, summary.validCodes]);
  const multiAssetMode = asString(
    result.parameters.multi_asset_mode ?? result.parameters.multiAssetMode,
    result.comparison ? 'compare' : 'aggregate'
  );
  const isComparison = multiAssetMode === 'compare' || Boolean(result.comparison);
  const isMultiAssetResult = requestedCodes.length > 1 || validCodes.length > 1;
  const hasSkippedRequestedCodes = requestedCodes.length > validCodes.length;
  const assetScopeLabel = validCodes.length
    ? isComparison
      ? `共同均值（${validCodes.length} 个标的）`
      : isMultiAssetResult
        ? `等权聚合（${validCodes.length} 个${hasSkippedRequestedCodes ? '有效' : ''}标的）`
        : codeLabel(validCodes[0])
    : '标的未标明';
  const showCodeList = validCodes.length > 1 || (isMultiAssetResult && validCodes.length > 0);
  const comparison = isComparison ? result.comparison : undefined;
  const comparisonCodes = comparison?.validCodes?.length ? comparison.validCodes : validCodes;
  const comparisonDailySeries = useMemo(
    () => groupComparisonSeries(comparison?.dailyByCode, comparisonCodes),
    [comparison, comparisonCodes]
  );
  const commonReferenceLabel = isComparison
    ? `共同均值（${validCodes.length || comparisonCodes.length} 个标的，参考）`
    : assetScopeLabel;
  const resultIdentityLabel = isComparison
    ? `同图比较（${validCodes.length || comparisonCodes.length} 个有效标的）`
    : assetScopeLabel;
  const priceEventSeries = useMemo(() => {
    const grouped = new Map<string, { label: string; rows: { day: number | string; value: number | null }[] }>();
    priceMatrix.forEach((row) => {
      const event = String(row.event ?? '');
      if (!event) return;
      const label = formatEventDateLabel(row.eventDate) || `事件 ${event}`;
      const value = row.relativePrice === null || row.relativePrice === undefined
        ? null
        : Number(row.relativePrice);
      if (!grouped.has(event)) grouped.set(event, { label, rows: [] });
      grouped.get(event)!.rows.push({
        day: row.day as number | string,
        value: Number.isFinite(value) ? value : null
      });
    });
    return Array.from(grouped.entries()).map(([event, series]) => ({
      event,
      label: series.label,
      rows: series.rows.sort((a, b) => Number(a.day) - Number(b.day))
    }));
  }, [priceMatrix]);

  const dailyChartModel: ChartModel = {
    title: isComparison ? '各标的事件窗口平均收益率' : `${assetScopeLabel}：事件窗口平均收益率`,
    height: 360, percentAxes: [0], zoom: true,
    series: isComparison && comparison ? [
      ...comparisonDailySeries.map((series, index): ChartSeries => ({
        name: codeLabel(series.code), type: 'bar', x: series.rows.map(row => row.day), y: series.rows.map(row => row.value),
        color: EVENT_ASSET_COLORS[index % EVENT_ASSET_COLORS.length] })),
      ...(daily.length ? [{ name: commonReferenceLabel, type: 'line' as const,
        x: daily.map(row => row.day), y: daily.map(row => asNullableNumber(row.mean)), color: '#182433', dashed: true, hidden: true }] : [])
    ] : [{ name: assetScopeLabel, type: 'bar', x: daily.map(row => row.day), y: daily.map(row => asNullableNumber(row.mean)),
      colors: daily.map(row => asNumber(row.mean, 0) >= 0 ? '#6a9f42' : '#b94a48') }]
  };

  return (
    <>
      <div className="event-result-heading">
        <div className="section-title"><TrendingUp size={18} />{isComparison ? '多标的同图比较' : '分析结果'}</div>
        <div className="event-result-identity">
          <strong>{resultIdentityLabel}</strong>
          {showCodeList || (isComparison && validCodes.length > 0)
            ? <span>标的：{validCodes.map(codeLabel).join('、')}</span>
            : null}
        </div>
      </div>
      {isComparison && comparison ? (
        <div className="table-page event-key-statistics">
          <div className="section-title"><Table2 size={18} />逐标的关键统计</div>
          <SimpleTable
            rows={formatEventSummaryRows(comparison.summaryByCode, result.assets)}
            maxHeight={280}
          />
        </div>
      ) : (
        <div className="metrics-grid event-metrics-grid">
          <MetricTile label="事件数" value={summary.eventCount} />
          <MetricTile label="Day 0 平均收益" value={summary.day0Mean} percent />
          <MetricTile label="Day 0 t统计" value={summary.day0TStat} />
          <MetricTile label="Day 0 上涨概率" value={summary.day0PositiveProb} percent />
          <MetricTile label={`${summary.holdingPeriod ?? '最长持有期'}平均收益`} value={summary.holdingMean} percent />
          <MetricTile label="持有收益 t统计" value={summary.holdingTStat} />
          <MetricTile label="持有盈利概率" value={summary.holdingPositiveProb} percent />
        </div>
      )}
      <div className="chart-card">
        <ChartView model={dailyChartModel}/>
      </div>
      {result.comparison ? (
        <EventStudyComparisonView
          comparison={result.comparison}
          commonEventMatrix={priceMatrix}
          assets={result.assets}
        />
      ) : null}
      {!isComparison && priceEventSeries.length ? (
        <div className="chart-card">
          <ChartView model={{ title: `${assetScopeLabel}：事件前后价格走势（Day 0 = 0）`, height: 360, percentAxes: [0],
            series: priceEventSeries.map(series => ({ name: series.label, type: 'line',
              x: series.rows.map(row => row.day), y: series.rows.map(row => row.value) })) }}/>

        </div>
      ) : null}
      {!isComparison && matrix.length ? (
        <div className="chart-card">
          <ChartView model={eventHeatmap(matrix, `${assetScopeLabel}：事件收益矩阵`)}/>

        </div>
      ) : null}
      <div className="table-page">
        <div className="section-title"><Table2 size={18} />{isComparison ? '日度统计（逐标的）' : `日度统计（${assetScopeLabel}）`}</div>
        <SimpleTable
          rows={isComparison && comparison
            ? formatEventStatsRows(comparison.dailyByCode, result.assets)
            : formatEventStatsRows(result.tables.dailyStats, result.assets)}
          maxHeight={360}
        />
      </div>
      <div className="table-page">
        <div className="section-title"><Table2 size={18} />{isComparison ? '持有收益（逐标的）' : `持有收益（${assetScopeLabel}）`}</div>
        <SimpleTable
          rows={isComparison && comparison
            ? formatEventStatsRows(comparison.holdingByCode, result.assets)
            : formatEventStatsRows(holding, result.assets)}
          maxHeight={360}
        />
      </div>
    </>
  );
}

function eventHeatmap(rows: Array<Record<string, number | string | null>>, title: string): ChartModel {
  const x = [...new Set(rows.map(row => String(row.day)))].sort((a, b) => Number(a) - Number(b));
  const y = [...new Set(rows.map(row => String(row.event)))];
  const xi = new Map(x.map((v, i) => [v, i])); const yi = new Map(y.map((v, i) => [v, i]));
  return { title, height: 420, series: [], zoom: false, xTitle: '相对日', yTitles: ['事件'],
    heatmap: { x, y, values: rows.map(row => [xi.get(String(row.day))!, yi.get(String(row.event))!, asNullableNumber(row.return)]) } };
}

function EventStudyComparisonView({
  comparison,
  commonEventMatrix,
  assets
}: {
  comparison: EventStudyComparison;
  commonEventMatrix: Array<Record<string, number | string | null>>;
  assets?: EventStudyAsset[];
}) {
  const codeLabel = (code: string) => formatEventAssetLabel(code, assets);
  const commonLabel = comparison.validCodes.length
    ? `共同均值（${comparison.validCodes.length} 个标的）`
    : '共同均值';
  const [selectedEventId, setSelectedEventId] = useState(
    comparison.events[0] ? String(comparison.events[0].eventId) : ''
  );

  useEffect(() => {
    if (!comparison.events.some((event) => String(event.eventId) === selectedEventId)) {
      setSelectedEventId(comparison.events[0] ? String(comparison.events[0].eventId) : '');
    }
  }, [comparison.events, selectedEventId]);

  const selectedEventSeries = useMemo(() => {
    const grouped = new Map<string, Map<string, { day: number | string; value: number | null }>>();
    const days = new Map<string, number | string>();
    comparison.eventPriceByCode
      .filter((row) => String(row.eventId) === selectedEventId)
      .forEach((row) => {
        const code = asString(row.code);
        if (!code) return;
        const day = row.day as number | string;
        const dayKey = String(day);
        if (!grouped.has(code)) grouped.set(code, new Map());
        grouped.get(code)!.set(dayKey, {
          day,
          value: asNullableNumber(row.relativePrice)
        });
        days.set(dayKey, day);
      });
    const orderedDays = Array.from(days.values()).sort((a, b) => Number(a) - Number(b));
    const orderedCodes = comparison.validCodes.length
      ? comparison.validCodes
      : Array.from(grouped.keys());
    return orderedCodes.map((code) => {
      const values = grouped.get(code);
      return {
        code,
        // Keep one common x-axis for every asset. Missing windows remain null
        // so the chart leaves a gap instead of drawing an artificial zero line.
        rows: orderedDays.map((day) => values?.get(String(day)) || { day, value: null })
      };
    });
  }, [comparison.eventPriceByCode, comparison.validCodes, selectedEventId]);

  const commonEventRows = useMemo(() => commonEventMatrix
    .filter((row) => String(row.event) === selectedEventId)
    .map((row) => ({
      day: row.day as number | string,
      value: asNullableNumber(row.relativePrice)
    }))
    .sort((a, b) => Number(a.day) - Number(b.day)), [commonEventMatrix, selectedEventId]);

  const selectedEvent = comparison.events.find((event) => String(event.eventId) === selectedEventId);

  return (
    <>
      <div className="event-comparison-heading">
        <div className="section-title"><ListFilter size={18} />逐标的事件下钻</div>
        <div className="event-comparison-meta">
          <span>{comparison.validCodes.length} 个有效标的</span>
          <span>{comparison.totalEventCount} 个事件</span>
          {comparison.truncated ? <span>事件明细展示前 {comparison.displayedEventCount} 个</span> : null}
        </div>
      </div>
      {comparison.skippedCodes.length ? (
        <div className="comparison-warning">
          未纳入：{comparison.skippedCodes.map((item) => `${codeLabel(item.code)} (${item.reason})`).join('，')}
        </div>
      ) : null}
      {comparison.events.length ? (
        <div className="chart-card event-drilldown">
          <div className="table-header">
            <div>
              <div className="section-title"><CalendarClock size={18} />单次事件标的对比</div>
              <div className="holding-subtitle">{formatEventDateLabel(selectedEvent?.eventDate)}</div>
            </div>
            <label className="inline-input event-selector">
              <span>事件</span>
              <select value={selectedEventId} onChange={(event) => setSelectedEventId(event.target.value)}>
                {comparison.events.map((event) => (
                  <option key={event.eventId} value={event.eventId}>
                    {formatEventDateLabel(event.eventDate) || `事件 ${event.eventId + 1}`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <ChartView model={{ title: '单次事件价格走势（Day 0 = 0）', height: 400, percentAxes: [0],
            series: [ ...selectedEventSeries.map(series => ({ name: codeLabel(series.code), type: 'line' as const,
              x: series.rows.map(row => row.day), y: series.rows.map(row => row.value) })),
              ...(commonEventRows.length ? [{ name: commonLabel, type: 'line' as const, color: '#182433', dashed: true, hidden: true,
                x: commonEventRows.map(row => row.day), y: commonEventRows.map(row => row.value) }] : []) ] }}/>

        </div>
      ) : null}
    </>
  );
}

function MetricTile({ label, value, percent = false }: { label: string; value: unknown; percent?: boolean }) {
  let display = '-';
  if (value !== null && value !== undefined && value !== '') {
    const num = Number(value);
    display = Number.isFinite(num)
      ? percent ? `${(num * 100).toFixed(2)}%` : Math.abs(num) >= 100 ? num.toFixed(2) : num.toFixed(3)
      : String(value);
  }
  return (
    <div className="metric-tile">
      <span>{label}</span>
      <strong className={Number(value) < 0 ? 'negative' : ''}>{display}</strong>
    </div>
  );
}

function SimpleTable({ rows, maxHeight = 260 }: { rows: Array<Record<string, unknown>>; maxHeight?: number }) {
  const columns = useMemo(() => Array.from(new Set(rows.flatMap((row) => Object.keys(row)))), [rows]);
  if (!rows.length) return <div className="table-empty">无数据</div>;
  return (
    <div className="table-wrap" style={{ maxHeight }}>
      <table>
        <thead><tr>{columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, idx) => (
            <tr key={idx}>{columns.map((column) => <td key={column}>{formatCell(row[column])}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Trades({ runId, result }: { runId: string | null; result: ResultSummary | null }) {
  const [direction, setDirection] = useState('全部');
  if (!result) return <Waiting state={null} />;
  return (
    <ResultTable
      runId={runId}
      kind="trades"
      title="交易详情"
      icon={<ClipboardList size={18} />}
      meta={result.tables.trades}
      filters={direction === '全部' ? {} : { direction }}
      extraControls={
        <select value={direction} onChange={(e) => setDirection(e.target.value)}>
          <option>全部</option>
          <option value="buy">buy</option>
          <option value="sell">sell</option>
        </select>
      }
    />
  );
}

function Positions({ runId, result }: { runId: string | null; result: ResultSummary | null }) {
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  if (!result) return <Waiting state={null} />;
  return (
    <ResultTable
      runId={runId}
      kind="positions"
      title="每日持仓&收益"
      icon={<Table2 size={18} />}
      meta={result.tables.positions}
      dateFrom={dateFrom}
      dateTo={dateTo}
      extraControls={
        <>
          <LabeledInlineInput label="开始" type="date" value={dateFrom} onChange={setDateFrom} />
          <LabeledInlineInput label="结束" type="date" value={dateTo} onChange={setDateTo} />
        </>
      }
    />
  );
}

function ResultTable({
  runId,
  kind,
  title,
  icon,
  meta,
  filters = {},
  dateFrom,
  dateTo,
  extraControls
}: {
  runId: string | null;
  kind: 'trades' | 'positions';
  title: string;
  icon: React.ReactNode;
  meta: TableMeta;
  filters?: Record<string, string>;
  dateFrom?: string;
  dateTo?: string;
  extraControls?: React.ReactNode;
}) {
  const resultClient = useResultClient();
  const [page, setPage] = useState(1);
  const [size] = useState(50);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [data, setData] = useState<TablePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [tableError, setTableError] = useState<string | null>(null);

  const filterKey = JSON.stringify(filters);
  const dateKey = `${dateFrom ?? ''}:${dateTo ?? ''}`;

  // 搜索框防抖,避免每次按键都打后端
  useEffect(() => {
    const handle = window.setTimeout(() => setDebouncedQuery(query), 300);
    return () => window.clearTimeout(handle);
  }, [query]);

  // 过滤条件或搜索词变化时回到第一页
  useEffect(() => {
    setPage(1);
  }, [debouncedQuery, filterKey, dateKey]);

  const [revision, setRevision] = useState(0);
  const load = () => setRevision(v => v + 1);
  useEffect(() => {
    if (!runId) return;
    const abort = new AbortController();
    setLoading(true); setTableError(null); setData(null);
    resultClient.table(runId, kind, { page, size, query: debouncedQuery, filters, dateFrom, dateTo }, abort.signal)
      .then(next => { if (!abort.signal.aborted) setData(next); })
      .catch(err => { if (!abort.signal.aborted) setTableError(err instanceof Error ? err.message : String(err)); })
      .finally(() => { if (!abort.signal.aborted) setLoading(false); });
    return () => abort.abort();
  }, [resultClient, runId, kind, page, size, debouncedQuery, filterKey, dateKey, revision]);

  const columns = data?.columns || meta.columns;
  const visible = columns.filter((column) => !hidden.has(column));
  const toggle = (column: string) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(column)) next.delete(column);
      else next.add(column);
      return next;
    });

  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const pages = data?.pages ?? 0;

  return (
    <div className="table-page">
      <div className="table-header">
        <div className="section-title">{icon}{title}</div>
        <div className="table-controls">
          <SearchInput value={query} onChange={setQuery} placeholder="搜索代码/字段" />
          {extraControls}
          <button className="secondary-button" onClick={load} title="刷新">
            <RotateCw size={15} className={loading ? 'spin' : ''} />刷新
          </button>
        </div>
      </div>
      <div className="column-toggles">
        {columns.map((column) => (
          <label key={column}><input type="checkbox" checked={!hidden.has(column)} onChange={() => toggle(column)} />{column}</label>
        ))}
      </div>
      {tableError && <div className="global-error">{tableError}</div>}
      <div className="table-wrap">
        <table>
          <thead><tr>{visible.map((column) => <th key={column}>{column}</th>)}</tr></thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={idx}>{visible.map((column) => <td key={column}>{formatCell(row[column])}</td>)}</tr>
            ))}
          </tbody>
        </table>
        {loading && <div className="table-loading"><Loader2 className="spin" size={18} />加载中...</div>}
        {!loading && !rows.length && <div className="table-empty">无数据</div>}
      </div>
      <Pagination page={page} pages={pages} total={total} size={size} loading={loading} onPage={setPage} />
    </div>
  );
}

function Pagination({
  page,
  pages,
  total,
  size,
  loading,
  onPage
}: {
  page: number;
  pages: number;
  total: number;
  size: number;
  loading: boolean;
  onPage: (page: number) => void;
}) {
  const from = total ? (page - 1) * size + 1 : 0;
  const to = Math.min(page * size, total);
  return (
    <div className="pagination">
      <span className="page-info">共 {total.toLocaleString()} 行，显示 {from}-{to}</span>
      <div className="page-controls">
        <button className="ghost-button" disabled={loading || page <= 1} onClick={() => onPage(1)}>首页</button>
        <button className="ghost-button" disabled={loading || page <= 1} onClick={() => onPage(page - 1)}>上一页</button>
        <span className="page-current">{page} / {pages || 1}</span>
        <button className="ghost-button" disabled={loading || page >= pages} onClick={() => onPage(page + 1)}>下一页</button>
        <button className="ghost-button" disabled={loading || page >= pages} onClick={() => onPage(pages)}>末页</button>
      </div>
    </div>
  );
}

function formatCell(value: unknown) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(Math.abs(value) < 1 ? 4 : 2);
  return String(value);
}

function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return <div className="search-box compact"><Search size={15} /><input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} /></div>;
}

function LabeledInlineInput({
  label,
  value,
  onChange,
  type = 'text'
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="inline-input">
      <span>{label}</span>
      <input type={type} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Logs({ logs, state }: { logs: string; state: RunState | null }) {
  const ref = useRef<HTMLPreElement | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  useEffect(() => {
    if (autoScroll && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs, autoScroll]);
  return (
    <div className="logs-page">
      <div className="table-header">
        <div className="section-title"><FileText size={18} />日志输出</div>
        <div className="table-controls">
          <label className="field inline"><input type="checkbox" checked={autoScroll} onChange={(e) => setAutoScroll(e.target.checked)} />自动滚动</label>
          <button className="secondary-button" onClick={() => navigator.clipboard.writeText(logs)}>复制</button>
        </div>
      </div>
      <pre ref={ref} className="log-box">{logs || (state ? '等待日志...' : '尚未运行')}</pre>
    </div>
  );
}

function Waiting({ state }: { state: RunState | null }) {
  return (
    <div className="empty-state">
      {state?.status === 'failed' ? <XCircle size={24} /> : state?.status === 'running' || state?.status === 'queued' ? <Loader2 className="spin" size={24} /> : <RotateCw size={24} />}
      {state?.status === 'failed' ? state.error || '运行失败' : state?.status === 'running' || state?.status === 'queued' ? '回测运行中，结果完成后显示。' : '运行回测后展示结果。'}
    </div>
  );
}

export default App;

function formatPercent(value: number) { return Number.isFinite(value) ? `${(value * 100).toFixed(2)}%` : "—"; }
