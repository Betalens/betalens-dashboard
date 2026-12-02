import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ChartModel } from './chart-model';
const EChart = lazy(() => import('./EChart'));

export function useNearViewport(margin = '240px', eager = false) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(eager);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: margin });
    observer.observe(node);
    return () => observer.disconnect();
  }, [margin]);
  return { ref, visible };
}

export default function ChartView({ model, onRange, eager = false }: { model: ChartModel; eager?: boolean; onRange?: (from?: string, to?: string) => void }) {
  const { ref, visible } = useNearViewport('240px', eager);
  return <div ref={ref} className="chart-canvas" style={{ minHeight: model.height || 320 }}>
    {visible ? <Suspense fallback={<div className="chart-loading">加载图表…</div>}>
      <EChart model={model} onRange={onRange}/>
    </Suspense> : <div className="chart-loading">{model.title}</div>}
  </div>;
}
