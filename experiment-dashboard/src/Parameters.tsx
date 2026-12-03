import { CalendarDays, Database, FileText, Settings2, ShieldCheck, SlidersHorizontal, Weight } from 'lucide-react';

type Dict = Record<string, any>;
const labels: Record<string, string> = {
  window: '回看窗口', direction: '因子方向', strategy_type: '策略类型', start_date: '开始日期', end_date: '结束日期',
  rebal_freq: '调仓频率', n_quantiles: '分组数量', initial_amount: '初始资金', benchmark_code: '基准指数',
  warmup_days: '预热天数', include_profiling: '因子诊断', mode: '权重模式', long_groups: '多头分组', short_groups: '空头分组',
  group_weights: '组权重', intra_group_allocation: '组内分配', winsorize_method: '去极值', standardize_method: '标准化',
  neutralize: '中性化', use_industry: '行业数据', use_mktcap: '市值数据', industry_scheme: '行业分类', table_name: '数据表',
  query_filters: '查询条件', index_code: '股票池指数', inputs: '输入字段', ftc: '固定交易费用', ptc: '比例交易费用',
  formula: '计算公式', logic: '因子逻辑', source: '来源', source_config: '配置文件', source_hash: '代码校验值',
  run_started_at: '脚本开始时间', created_at: '归档时间', run_id: '运行标识', name: '因子代码', display_name: '中文名',
  description: '因子说明', class: '分类', output_dir: '输出目录', grouping_mode: '分组方式', enabled: '已启用',
};
const values: Record<string, string> = { positive: '正向', negative: '反向', cross_sectional: '截面因子', timing: '择时策略',
  freeplay: '自由配置', 'classic-long-short': '经典多空', D: '日频', W: '周频', ME: '月末', QE: '季末', none: '不处理' };

function parsed(value: any) {
  if (typeof value !== 'string' || !/^[\s]*[\[{]/.test(value)) return value;
  try { return JSON.parse(value); } catch { return value; }
}

export function ConfigValue({ value }: { value: any }) {
  value = parsed(value);
  if (value === null || value === undefined) return <span className="muted">未指定</span>;
  if (typeof value === 'boolean') return <span className={'config-boolean ' + (value ? 'enabled' : '')}>{value ? '已开启' : '未开启'}</span>;
  if (Array.isArray(value)) return value.length ? <div className="config-array">{value.map((item, i) => <div className="config-array-item" key={i}><ConfigValue value={item}/></div>)}</div> : <span className="muted">空列表</span>;
  if (typeof value === 'object') return Object.keys(value).length ? <ConfigFields value={value} nested/> : <span className="muted">空配置</span>;
  if (typeof value === 'number') return <span className="config-number">{value.toLocaleString('zh-CN', { maximumFractionDigits: 10 })}</span>;
  return <span>{values[value] ? <>{values[value]} <small className="muted">{value}</small></> : String(value) || <span className="muted">空字符串</span>}</span>;
}

export function ConfigFields({ value, nested = false }: { value: any; nested?: boolean }) {
  value = parsed(value);
  if (!value || typeof value !== 'object' || Array.isArray(value)) return <ConfigValue value={value}/>;
  const entries = Object.entries(value);
  if (!entries.length) return <p className="muted">未单独配置</p>;
  return <div className={'config-fields' + (nested ? ' nested' : '')}>{entries.map(([key, raw]) => {
    const item = parsed(raw);
    const complex = item !== null && typeof item === 'object' && Object.keys(item).length > 0;
    const label = <>{labels[key] || key}{labels[key] && <code>{key}</code>}</>;
    return complex ? <details className="config-object" key={key}><summary>{label}<small>{Array.isArray(item) ? `${item.length} 项` : `${Object.keys(item).length} 个字段`}</small></summary><ConfigValue value={item}/></details>
      : <div className="config-field" key={key}><span className="config-label">{label}</span><div className="config-value"><ConfigValue value={item}/></div></div>;
  })}</div>;
}

export function ParameterConfig({ experiment }: { experiment: Dict }) {
  const config = experiment.config || {};
  const spec = config.factor_spec || {};
  const { compute_kwargs, inputs, table_name, query_filters, ...processing } = spec;
  const { meta, factor_spec, run, weight, ...other } = config;
  const blocks = [
    { title: '计算参数', path: 'factor_spec.compute_kwargs', Icon: SlidersHorizontal, value: compute_kwargs || experiment.parameters },
    { title: '回测设置', path: 'run', Icon: CalendarDays, value: run },
    { title: '权重与分组', path: 'weight', Icon: Weight, value: weight },
    { title: '预处理与约束', path: 'factor_spec', Icon: ShieldCheck, value: processing },
    { title: '输入数据', path: 'factor_spec.inputs', Icon: Database, value: { ...(inputs ? { inputs } : {}), ...(table_name ? { table_name } : {}), ...(query_filters ? { query_filters } : {}) } },
    { title: '因子配置与来源', path: 'meta', Icon: FileText, value: { ...meta, ...(experiment.metadata?.source_config ? { source_config: experiment.metadata.source_config } : {}) } },
  ];
  return <><p className="config-explanation">以下为本次实验保存的有效配置快照。嵌套对象和数组可展开查看。</p><div className="config-grid">{blocks.map(({ title, path, Icon, value }) => <section className="panel config-card" key={path}><div className="config-card-heading"><span className="config-icon"><Icon size={16}/></span><h3>{title}</h3><code>{path}</code></div><ConfigFields value={value || {}}/></section>)}
    {Object.keys(other).length > 0 && <section className="panel config-card"><div className="config-card-heading"><span className="config-icon"><Settings2 size={16}/></span><h3>其他有效配置</h3></div><ConfigFields value={other}/></section>}
    {Object.keys(experiment.parameters || {}).length > 0 && compute_kwargs && <section className="panel config-card"><div className="config-card-heading"><h3>实验参数</h3><code>parameters</code></div><ConfigFields value={experiment.parameters}/></section>}
  </div></>;
}

export function ExperimentSource({ experiment }: { experiment: Dict }) {
  return <div className="config-grid">{[
    ['来源与计算版本', experiment.metadata], ['归档因子元信息', experiment.factor_snapshot],
    ['记录信息', { id: experiment.id, run_started_at: experiment.run_time_basis === 'run_started_at' ? experiment.run_at : null, created_at: experiment.created_at, kind: experiment.kind }],
  ].map(([title, value]) => <section className="panel config-card" key={String(title)}><h3>{String(title)}</h3><ConfigFields value={value || {}}/></section>)}</div>;
}
