import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useNearViewport } from './ChartView';
import { isFactorAnalysisResource } from './chart-model';
import type { FactorAnalysisResource, FactorDiagnosticsResource } from './chart-model';
import { useResultClient } from './result-client';
import ChartErrorBoundary from './ChartErrorBoundary';
import { factorDiagnosticsOption, factorGroupICOption, factorGroupICHeight, factorNumber, factorPercent, factorWarning } from './factor-analysis-options';

const AnalysisChart = lazy(() => import('./FactorAnalysisChart'));

function Cards({ resource }: { resource?: FactorDiagnosticsResource }) {
  const metrics = resource?.state === 'ready' ? resource.metrics : undefined;
  const validCount = typeof metrics?.validMonths === 'number' && Number.isFinite(metrics.validMonths);
  const monotonicCount = typeof metrics?.monotonicMonths === 'number' && Number.isFinite(metrics.monotonicMonths);
  const samples = validCount && monotonicCount ? `${metrics!.monotonicMonths}/${metrics!.validMonths}（单调月份/有效月份）` : '月度样本不可用';
  const cards = [
    ['月度单调率', metrics?.monthlyMonotonicity, `月度 M，按百分比展示；${samples}`],
    ['多空收益 t 值', metrics?.longShortT, '全周期多空收益 t 统计量'],
    ['IC 均值', metrics?.icMean, '全周期有效 IC 均值'],
    ['ICIR', metrics?.icir, '全周期 ICIR'],
  ] as const;
  return <div className="factor-analysis-metrics">{cards.map(([label, value, description], i) =>
    <div className="metric-tile" key={label} title={description} tabIndex={0} aria-label={`${label}：${i === 0 ? factorPercent(value) : factorNumber(value)}；${description}`}>
      <span>{label}</span><strong>{i === 0 ? factorPercent(value) : factorNumber(value)}</strong>
      {i === 0 && metrics && <small>{validCount && monotonicCount ? `${metrics.monotonicMonths}/${metrics.validMonths} 单调/有效月份` : '月度样本不可用'}
        {validCount && metrics.validMonths! < 60 && <span className="factor-analysis-low-sample">有效月份少于 60，样本较少</span>}
      </small>}
    </div>)}</div>;
}

function useAnalysisResource(identity: string, id: FactorAnalysisResource['id'], visible: boolean, advertised: boolean) {
  const client = useResultClient();
  const [data, setData] = useState<FactorAnalysisResource>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!visible || !advertised) return;
    const abort = new AbortController();
    setData(undefined); setError('');
    client.chart(identity, id, {}, abort.signal, revision > 0).then(resource => {
      if (abort.signal.aborted) return;
      if (!isFactorAnalysisResource(resource) || resource.id !== id) throw new Error('因子分析资源类型不匹配');
      setData(resource);
    }).catch(reason => { if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => abort.abort();
  }, [client, identity, id, visible, advertised, revision]);
  return { data, error, retry: () => setRevision(v => v + 1) };
}

function AnalysisResource({ id, visible, advertised, data, error, retry }: {
  id: FactorAnalysisResource['id']; visible: boolean; advertised: boolean;
} & ReturnType<typeof useAnalysisResource>) {
  const option = useMemo(() => data?.state === 'ready'
    ? data.id === 'factorDiagnostics' ? factorDiagnosticsOption(data) : factorGroupICOption(data) : undefined, [data]);
  const hasPoints = data?.id === 'factorDiagnostics' ? (data.columns.date?.length || 0) > 0
    : data?.id === 'factorGroupIC' && data.months.length > 0 && data.groups.length > 0;
  const title = id === 'factorDiagnostics' ? 'IC 序列与 12 个有效信号滚动均值' : '月度分组 IC';
  return <div className="factor-analysis-resource" data-resource={id} aria-busy={advertised && !error && (!data || data.state === 'pending')}>
    {error && <div role="alert" className="global-error">{error} <button onClick={retry}>重试{title}</button></div>}
    {advertised && !data && !error && <p className="chart-loading">{visible ? `加载${title}…` : `滚动至此处加载${title}`}</p>}
    {data?.state === 'pending' && <p role="status">{title}准备中… <button onClick={retry}>重试{title}</button></p>}
    {(!advertised || data?.state === 'unavailable' || (data?.state === 'ready' && !hasPoints)) && <p className="table-empty">{title}暂无可展示数据</p>}
    {option && hasPoints && <Suspense fallback={<div className="chart-loading">加载{title}图表…</div>}>
      <AnalysisChart title={title} option={option} height={data?.id === 'factorGroupIC' ? factorGroupICHeight(data) : 280}/>
    </Suspense>}
    {!!data?.warnings?.length && <details className="factor-analysis-warnings">
      <summary>{title}数据提示（{data.warnings.length}）</summary>
      <ul aria-label={`${title}提示`}>{data.warnings.map((warning, i) => <li key={i}>{factorWarning(warning)}</li>)}</ul>
    </details>}
  </div>;
}

export default function FactorAnalysis({ identity, resources }: { identity: string; resources: string[] }) {
  const { ref, visible } = useNearViewport();
  const diagnostics = useAnalysisResource(identity, 'factorDiagnostics', visible, resources.includes('factorDiagnostics'));
  const groupIC = useAnalysisResource(identity, 'factorGroupIC', visible, resources.includes('factorGroupIC'));
  const diagnosticData = diagnostics.data?.id === 'factorDiagnostics' ? diagnostics.data : undefined;
  return <section ref={ref} className="chart-card factor-analysis" aria-label="因子单调性与 IC 分析">
    <h3 className="chart-card-title">因子单调性与 IC 分析</h3>
    <p className="factor-analysis-note">原始 IC 保持因子原符号，负向配置也不翻转；单调性按配置方向。IC 为前瞻收益实现后的事后评价，不是信号日已知。全周期统计，滚动固定 12 个有效信号（非 12 个月），仅本地缩放。
      {diagnosticData?.context?.nGroups != null && <>（{diagnosticData.context.nGroups} 组，配置方向 {String(diagnosticData.context.direction ?? '—')}）</>}
    </p>
    <Cards resource={diagnosticData}/>
    <div className="factor-analysis-charts">
      <ChartErrorBoundary key={`${identity}:factorDiagnostics`} title="IC 序列与 12 个有效信号滚动均值">
        <AnalysisResource id="factorDiagnostics" visible={visible} advertised={resources.includes('factorDiagnostics')} {...diagnostics}/>
      </ChartErrorBoundary>
      <ChartErrorBoundary key={`${identity}:factorGroupIC`} title="月度分组 IC">
        <AnalysisResource id="factorGroupIC" visible={visible} advertised={resources.includes('factorGroupIC')} {...groupIC}/>
      </ChartErrorBoundary>
    </div>
    <p className="factor-analysis-note">热图为全周期对称相对色阶：红负、绿正、灰缺失，颜色不可跨图比较。组内 IC 衡量组内排序与后续收益的相关性，不是单调性显著性检验。悬停或轻触查看样本；组数较多时可在图内上下滚动。</p>
  </section>;
}
