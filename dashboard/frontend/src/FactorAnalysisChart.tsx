import { useEffect, useRef } from 'react';
import { init, use } from 'echarts/core';
import type { ECharts, EChartsCoreOption } from 'echarts/core';
import { LineChart, HeatmapChart } from 'echarts/charts';
import { GridComponent, TooltipComponent, LegendComponent, DataZoomComponent, VisualMapComponent, AriaComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';

use([LineChart, HeatmapChart, GridComponent, TooltipComponent, LegendComponent,
  DataZoomComponent, VisualMapComponent, AriaComponent, CanvasRenderer]);

export default function FactorAnalysisChart({ title, option, height = 280 }: {
  title: string; option: EChartsCoreOption; height?: number;
}) {
  const node = useRef<HTMLDivElement>(null);
  const chart = useRef<ECharts | undefined>(undefined);
  useEffect(() => {
    const instance = init(node.current!, undefined, { renderer: 'canvas' });
    chart.current = instance;
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(node.current!);
    return () => { observer.disconnect(); instance.dispose(); chart.current = undefined; };
  }, []);
  useEffect(() => { chart.current?.setOption({ ...option, aria: { enabled: true, label: { description: title } } }, { notMerge: true }); }, [option, title]);
  return <div className="factor-analysis-chart">
    <div className="chart-toolbar"><span>{title}</span><span>
      <button type="button" aria-label={`重置${title}`} onClick={() => chart.current?.dispatchAction({ type: 'dataZoom', start: 0, end: 100 })}>重置</button>
      <button type="button" aria-label={`导出${title} PNG`} onClick={() => {
        const href = chart.current?.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#fff' });
        if (href) { const anchor = document.createElement('a'); anchor.href = href; anchor.download = `${title}.png`; anchor.click(); }
      }}>导出 PNG</button>
    </span></div>
    <div className="factor-analysis-plot" tabIndex={height > 280 ? 0 : undefined} aria-label={height > 280 ? `${title}：上下滚动查看全部组` : undefined}>
      <div ref={node} role="img" aria-label={title} style={{ width: '100%', height }}/>
    </div>
  </div>;
}
