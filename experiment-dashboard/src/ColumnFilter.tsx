import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Check, X } from 'lucide-react';

export type FilterValue = string | number | null;
export type ColumnRule = FilterValue[] | Record<string, number | boolean | string>;
export type ColumnSpec = { key: string; label: string; format?: string };

export function ColumnFilter({ column, anchor, values, rule, sort, onSort, onApply, onClose }: {
  column: ColumnSpec; anchor: DOMRect; values: FilterValue[]; rule?: ColumnRule;
  sort: { key: string; descending: boolean }; onSort: (descending: boolean) => void;
  onApply: (rule?: ColumnRule) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState<FilterValue[]>(Array.isArray(rule) ? rule : values);
  const [condition, setCondition] = useState(!Array.isArray(rule) ? rule || {} : {});
  const [mode, setMode] = useState(rule && !Array.isArray(rule) ? 'condition' : 'values');
  const numeric = column.format === 'number' || column.format === 'percent';
  const isTime = column.key === 'latest_run_at';
  const display = (v: FilterValue) => v === null ? '（空白）' : isTime ? new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' }).format(new Date(String(v)))
    : typeof v === 'number' ? column.format === 'percent' ? `${(v * 100).toFixed(2)}%` : String(v)
    : v === 'root' ? '研究母因子' : v === 'derived' ? '派生条目' : v === 'timing' ? '择时策略' : v === 'cross_sectional' ? '截面因子' : v || '（空字符串）';
  useEffect(() => {
    function pointer(event: PointerEvent) { if (!ref.current?.contains(event.target as Node)) onClose(); }
    function keyboard(event: KeyboardEvent) { if (event.key === 'Escape') onClose(); }
    document.addEventListener('pointerdown', pointer); document.addEventListener('keydown', keyboard);
    ref.current?.focus();
    return () => { document.removeEventListener('pointerdown', pointer); document.removeEventListener('keydown', keyboard); };
  }, [onClose]);
  function preset(key: string) { setMode('condition'); setCondition({ [key]: true }); }
  return createPortal(<div ref={ref} tabIndex={-1} className="column-menu" role="dialog" aria-label={`${column.label}排序与筛选`} style={{ left: Math.max(10, Math.min(anchor.right - 260, innerWidth - 270)), top: Math.min(anchor.bottom + 5, Math.max(10, innerHeight - 570)), maxHeight: innerHeight - 20 }}>
    <div className="column-menu-title">{column.label}<button className="icon-button" aria-label="关闭列菜单" onClick={onClose}><X size={13}/></button></div>
    {(isTime ? [true, false] : [false, true]).map(desc => <button key={String(desc)} className={'menu-sort ' + (sort.key === column.key && sort.descending === desc ? 'chosen' : '')} onClick={() => onSort(desc)}>{desc ? <ArrowDown size={14}/> : <ArrowUp size={14}/>} {isTime ? desc ? '从新到旧' : '从旧到新' : desc ? '降序排列' : '升序排列'}{sort.key === column.key && sort.descending === desc && <Check size={13}/>}</button>)}
    <button className="menu-sort clear-filter" onClick={() => onApply()}><X size={13}/>清除此列筛选</button>
    {(numeric || isTime) && <div className="menu-presets">{numeric ? <>{[['positive', '大于 0'], ['negative', '小于 0'], ['above_average', '高于列均值']].map(([key, title]) => <button key={key} className={mode === 'condition' && condition[key] ? 'chosen' : ''} onClick={() => preset(key)}>{title}</button>)}</>
      : [7, 30, 90].map(days => <button key={days} className={mode === 'condition' && condition.gte === new Date(Date.now() - days * 86400000).toISOString() ? 'chosen' : ''} onClick={() => { setMode('condition'); setCondition({ gte: new Date(Date.now() - days * 86400000).toISOString() }); }}>近 {days} 天</button>)}</div>}
    <div className="menu-values"><label><input type="checkbox" checked={mode === 'values' && values.length === selected.length} onChange={e => { setMode('values'); setSelected(e.target.checked ? values : []); }}/>全选<small>{values.length} 项</small></label>
      {values.map((v, i) => <label key={i} title={display(v)}><input type="checkbox" checked={mode === 'values' && selected.includes(v)} onChange={e => { setMode('values'); setSelected(prev => e.target.checked ? [...prev, v] : prev.filter(item => item !== v)); }}/><span>{display(v)}</span></label>)}
    </div><div className="menu-actions"><button onClick={onClose}>取消</button><button className="primary" onClick={() => onApply(mode === 'condition' ? condition : selected.length === values.length ? undefined : selected)}>应用筛选</button></div>
  </div>, document.body);
}
