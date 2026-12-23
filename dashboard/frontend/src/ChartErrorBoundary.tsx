import { Component } from 'react';
import type { ReactNode } from 'react';

/** Keep a failed chart or resource renderer from unmounting the workbench. */
export default class ChartErrorBoundary extends Component<{ title: string; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) return <div className="chart-card" role="alert">
      <h3 className="chart-card-title">{this.props.title}</h3>
      <p>图表暂时无法显示，其他结果仍可查看。</p>
      <button type="button" onClick={() => this.setState({ failed: false })}>重新显示图表</button>
    </div>;
    return this.props.children;
  }
}
