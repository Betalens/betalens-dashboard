/** Engine independent models shared by both browser applications. */
export type Point = string | number | null;
export type ChartSeries = {
  name: string; type: 'line' | 'bar' | 'scatter'; x: Point[]; y: Point[];
  axis?: number; color?: string; colors?: string[]; dashed?: boolean; hidden?: boolean;
  symbol?: 'circle' | 'triangle'; rotate?: number; labels?: string[]; errors?: Point[];
};
export type ChartModel = {
  title: string; height?: number; axis?: 'category' | 'value'; xTitle?: string;
  yTitles?: string[]; percentAxes?: number[]; series: ChartSeries[]; zoom?: boolean;
  heatmap?: { x: string[]; y: string[]; values: Array<[number, number, number | null]>; counts?: number[][] };
  referenceLines?: Array<{ value: number; axis?: number }>;
};
export type ChartResource = {
  schemaVersion: number; id: string; state: 'ready' | 'pending' | 'unavailable';
  columns: Record<string, Point[]>; rawCount?: number; sampled?: boolean; rawIndices?: number[];
  markers?: Record<string, Point[]>; metrics?: import('./types').Metric[];
  profile?: import('./types').FactorProfiling; table?: Array<Record<string, unknown>>;
  tables?: Record<string, Array<Record<string, unknown>>>;
  dates?: string[]; date?: string; total?: number; buildSeconds?: number;
};
export type ChartOptions = { date_from?: string; date_to?: string; width?: number; page?: number; size?: number; date?: string };
