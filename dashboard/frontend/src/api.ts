import { resourceJson, resourceUrl } from './resource-client';
import type { ChartResource, ChartOptions } from './chart-model';
import type { EventFilesResponse, EventStudyResult, FactorDetail, FactorSummary, ResultSummary, RunState, TablePage } from './types';

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

const json = async <T>(url: string, init?: RequestInit, retries = 6): Promise<T> => {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...init
    });
  } catch (err) {
    if (!(err instanceof DOMException && err.name === 'AbortError') && retries > 0 && url.startsWith('/api/')) {
      await wait(500);
      return json<T>(url, init, retries - 1);
    }
    throw err;
  }
  if (!response.ok && retries > 0 && url.startsWith('/api/') && response.status >= 500) {
    await wait(500);
    return json<T>(url, init, retries - 1);
  }
  if (!response.ok) {
    let detail = `${response.status} ${response.statusText}`;
    try {
      const body = await response.json();
      detail = body.detail || detail;
    } catch {
      // keep default
    }
    throw new Error(detail);
  }
  return response.json();
};

export const api = {
  factors: (refresh = false) => json<FactorSummary[]>(`/api/factors${refresh ? '?refresh=true' : ''}`),
  eventFiles: () => json<EventFilesResponse>('/api/eventstudy/files'),
  runEventStudy: (body: Record<string, unknown>) =>
    json<EventStudyResult>('/api/eventstudy/run', { method: 'POST', body: JSON.stringify(body) }),
  factor: (factorClass: string, name: string) =>
    json<FactorDetail>(`/api/factors/${encodeURIComponent(factorClass)}/${encodeURIComponent(name)}`),
  startRun: (body: { factor_class: string; name: string; parameters: Record<string, unknown>; compute_kwargs: Record<string, unknown> }) =>
    json<{ run_id: string }>('/api/runs', { method: 'POST', body: JSON.stringify(body) }),
  clearRuns: () => json<{ cleared: number }>('/api/runs', { method: 'DELETE' }),
  run: (runId: string) => json<RunState>(`/api/runs/${runId}`),
  summary: (runId: string, signal?: AbortSignal) => json<ResultSummary>(`/api/runs/${runId}/summary`, { signal }),
  chart: (runId: string, chartId: string, opts: ChartOptions = {}, signal?: AbortSignal, refresh = false) =>
    resourceJson<ChartResource>(resourceUrl(`/api/runs/${runId}/charts/${chartId}`, { width: 1200, page: 1, size: 50, ...opts }), signal, refresh),
  table: (
    runId: string,
    kind: 'trades' | 'positions',
    opts: { page?: number; size?: number; query?: string; filters?: Record<string, string>; dateFrom?: string; dateTo?: string } = {},
    signal?: AbortSignal
  ) => {
    const params = new URLSearchParams();
    params.set('page', String(opts.page ?? 1));
    params.set('size', String(opts.size ?? 50));
    if (opts.query) params.set('query', opts.query);
    if (opts.dateFrom) params.set('date_from', opts.dateFrom);
    if (opts.dateTo) params.set('date_to', opts.dateTo);
    for (const [col, val] of Object.entries(opts.filters ?? {})) {
      if (val) params.set(`filter.${col}`, val);
    }
    return resourceJson<TablePage>(`/api/runs/${runId}/table/${kind}?${params.toString()}`, signal);
  },
  downloadUrl: (runId: string, kind: string) => `/api/runs/${runId}/download/${kind}`
  ,allocationConfigs: () => json<Array<{ name: string; path: string }>>('/api/allocation/configs')
  ,startAllocation: (config: string) => json<{ run_id: string }>('/api/allocation/runs', { method: 'POST', body: JSON.stringify({ config }) })
  ,allocationRun: (runId: string) => json<Record<string, unknown>>(`/api/allocation/runs/${runId}`)
  ,allocationSummary: (runId: string) => json<Record<string, unknown>>(`/api/allocation/runs/${runId}/summary`)
};
