import { createContext, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pencil, Star, Trash2, X } from 'lucide-react';
import { useApi } from './http';
import { ConfigFields } from './Parameters';
import { AppLink, factorPath } from './routes';
import { url } from './http';

export type FavoriteKind = 'category' | 'factor' | 'parameter_group' | 'experiment';
export type FavoriteTarget = { kind: FavoriteKind; category?: string; factor_id?: string; experiment_id?: string; group_id?: string };
export type Favorite = FavoriteTarget & { id: string; title: string; tags: string[]; notes: string; created_at: string;
  updated_at: string; available?: boolean; record_count?: number; latest_experiment_id?: string; selector?: Record<string, any> };
const kinds: Record<FavoriteKind, string> = { category: '因子分类', factor: '因子', parameter_group: '参数组', experiment: '单次实验' };
type Editor = { target: FavoriteTarget; title: string; existing?: Favorite };
type FavoritesContextValue = { items: Favorite[]; loading: boolean; error: string; refresh: () => void;
  open: (target: FavoriteTarget, title: string, existing?: Favorite) => void; find: (target: FavoriteTarget) => Favorite | undefined };
const FavoritesContext = createContext<FavoritesContextValue | null>(null);
export function useFavorites() { return useContext(FavoritesContext)!; }

async function writeFavorite(path: string, method: string, body?: unknown) {
  const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  if (!response.ok) {
    const value = await response.json();
    throw new Error(typeof value.detail === 'string' ? value.detail : '收藏保存失败，请重试');
  }
}

function FavoriteEditor({ editor, onClose, onSaved }: { editor: Editor; onClose: () => void; onSaved: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [title, setTitle] = useState(editor.existing?.title || editor.title);
  const [tags, setTags] = useState(editor.existing?.tags.join('，') || '');
  const [notes, setNotes] = useState(editor.existing?.notes || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const labels = [...new Set(tags.split(/[,，\n]/).map(tag => tag.trim()).filter(Boolean))];
  useEffect(() => { const dialog = ref.current!; dialog.showModal(); return () => dialog.close(); }, []);
  async function save(remove = false) {
    setBusy(true); setError('');
    try {
      const existing = editor.existing;
      if (remove) await writeFavorite(`/api/favorites/${existing!.id}`, 'DELETE');
      else {
        if (!title.trim()) throw new Error('请填写收藏名称');
        if (labels.length > 32 || labels.some(tag => tag.length > 64)) throw new Error('最多添加 32 个标签，每个不超过 64 字');
        const { group_id, ...target } = editor.target;
        await writeFavorite(existing ? `/api/favorites/${existing.id}` : '/api/favorites', existing ? 'PATCH' : 'PUT',
          { ...(existing ? {} : target), title: title.trim(), tags: labels, notes });
      }
      onSaved(); onClose();
    } catch (cause) { setError(cause instanceof Error ? cause.message : '保存失败'); }
    finally { setBusy(false); }
  }
  return <dialog ref={ref} className="favorite-dialog" aria-labelledby="favorite-editor-title" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <form onSubmit={event => { event.preventDefault(); void save(); }}>
      <div className="row spread"><h2 id="favorite-editor-title">{editor.existing ? '编辑收藏' : '添加收藏'}</h2><button type="button" className="icon-button" aria-label="关闭收藏编辑" disabled={busy} onClick={onClose}><X size={17}/></button></div>
      <p className="muted">{kinds[editor.target.kind]}{editor.target.kind === 'parameter_group' ? ' · 汇集计算、回测与权重配置相同的历次实验' : ''}</p>
      <label>收藏名称<input aria-label="收藏名称" autoFocus value={title} maxLength={200} required onChange={event => setTitle(event.target.value)}/></label>
      <label>自定义标签<input aria-label="自定义标签" value={tags} onChange={event => setTags(event.target.value)} placeholder="例如：重点关注，待复核，低换手"/><small>使用中文或英文逗号分隔</small></label>
      {!!labels.length && <div className="favorite-tags">{labels.map(tag => <span className="badge green" key={tag}>{tag}</span>)}</div>}
      <label>备注<textarea aria-label="备注" value={notes} maxLength={10000} rows={5} onChange={event => setNotes(event.target.value)} placeholder="记录研究结论、观察或后续计划"/></label>
      {error && <div className="error" role="alert">{error}</div>}
      <div className="favorite-editor-actions">{editor.existing && <button type="button" className="remove-favorite" disabled={busy} onClick={() => void save(true)}><Trash2 size={14}/>取消收藏</button>}<button type="button" disabled={busy} onClick={onClose}>取消</button><button type="submit" className="primary" disabled={busy}>{busy ? '保存中…' : '保存收藏'}</button></div>
    </form>
  </dialog>;
}

export function FavoritesProvider({ children }: { children: ReactNode }) {
  const response = useApi<{ items: Favorite[]; tags: string[] }>('/api/favorites');
  const [editor, setEditor] = useState<Editor>();
  const items = response.data?.items || [];
  function find(target: FavoriteTarget) {
    return items.find(item => item.kind === target.kind && (target.kind === 'category' ? item.category === target.category
      : target.kind === 'factor' ? item.factor_id === target.factor_id : target.kind === 'experiment' ? item.experiment_id === target.experiment_id
      : Boolean(target.group_id) && item.group_id === target.group_id));
  }
  return <FavoritesContext.Provider value={{ items, loading: !response.data && !response.error, error: response.error,
    refresh: response.refresh, find, open: (target, title, existing) => setEditor({ target, title, existing: existing || find(target) }) }}>
    {children}
    {editor && <FavoriteEditor editor={editor} onClose={() => setEditor(undefined)} onSaved={response.refresh}/>}
  </FavoritesContext.Provider>;
}

export function FavoriteButton({ target, label, title, compact = false }: { target: FavoriteTarget; label: string; title?: string; compact?: boolean }) {
  const favorites = useFavorites();
  const existing = favorites.find(target);
  return <button type="button" className={'favorite-button ' + (compact ? 'icon-button ' : '') + (existing ? 'is-saved' : '')}
    aria-label={(existing ? '编辑' : '') + label} aria-pressed={!!existing} title={existing ? '已收藏 · 点击编辑标签和备注' : label}
    disabled={favorites.loading || !!favorites.error} onClick={() => favorites.open(target, existing?.title || title || label.replace(/^收藏/, ''), existing)}>
    <Star size={compact ? 14 : 15} fill={existing ? 'currentColor' : 'none'}/>{!compact && (existing ? '已' + label : label)}
  </button>;
}

function favoriteHref(item: Favorite) {
  return item.kind === 'category' ? url('/factors', { category: item.category })
    : factorPath(item.factor_id!, item.kind === 'experiment' ? item.experiment_id : item.latest_experiment_id,
      { group: item.kind === 'parameter_group' ? item.id : undefined });
}

export function FavoritesPage() {
  const favorites = useFavorites();
  const [kind, setKind] = useState('');
  const [tag, setTag] = useState('');
  const tags = [...new Set(favorites.items.flatMap(item => item.tags))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const items = favorites.items.filter(item => (!kind || item.kind === kind) && (!tag || item.tags.includes(tag)));
  return <>
    <section className="panel favorite-toolbar"><div className="row"><label>收藏类型<select aria-label="收藏类型" value={kind} onChange={event => setKind(event.target.value)}><option value="">全部类型</option>{Object.entries(kinds).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label><label>筛选标签<select aria-label="筛选标签" value={tag} onChange={event => setTag(event.target.value)}><option value="">全部标签</option>{tags.map(label => <option key={label}>{label}</option>)}</select></label><button onClick={() => { setKind(''); setTag(''); }}>重置筛选</button></div><span className="muted">{items.length} / {favorites.items.length} 项收藏</span></section>
    {favorites.error && <div className="error" role="alert">{favorites.error}</div>}
    {favorites.loading && <p className="loading">读取收藏…</p>}
    <div className="favorites-grid">{items.map(item => <article className="panel favorite-card" key={item.id}>
      <div className="row spread"><span className="badge green">{kinds[item.kind]}</span><button className="icon-button" aria-label={`编辑收藏 ${item.title}`} onClick={() => favorites.open(item, item.title, item)}><Pencil size={14}/></button></div>
      <h3>{item.available ? <AppLink className="factor-name-link" href={favoriteHref(item)}>{item.title}</AppLink> : <span className="muted">{item.title}</span>}</h3>
      <div className="favorite-tags">{item.tags.map(label => <button key={label} className={'filter-chip ' + (tag === label ? 'active' : '')} onClick={() => setTag(label)}>{label}</button>)}</div>
      {item.notes ? <p className="favorite-notes">{item.notes}</p> : <p className="muted">尚未添加备注</p>}
      {item.selector && <details className="favorite-selector"><summary>查看收藏的参数配置</summary><ConfigFields value={item.selector}/></details>}
      {!item.available && <p className="missing-name">当前归档中未找到对应内容，标签和备注仍保留。</p>}
      <div className="favorite-card-footer"><span>{item.category} · {item.record_count || 0} 条实验</span>{item.available && <AppLink className="button" href={favoriteHref(item)}>{item.kind === 'category' ? '浏览分类' : item.kind === 'parameter_group' ? '查看参数组实验' : item.kind === 'factor' ? '查看因子' : '查看实验'}</AppLink>}</div>
    </article>)}</div>
    {!favorites.loading && !favorites.error && !items.length && <div className="empty"><Star size={32}/><h3>{favorites.items.length ? '没有符合筛选条件的收藏' : '还没有收藏'}</h3><p>在因子列表或实验详情点击星标，收藏分类、因子、参数组或单次实验。</p></div>}
  </>;
}
