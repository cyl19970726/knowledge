// The selection, the date, the open list and whatever is open on top of it live in the address, so the browser's back button works.
export type Picked = { kind: 'line' | 'node' | 'loop'; id: string } | { kind: 'changes' } | { kind: 'review' } | null;
/**
 * A page or a source being read. `said` is what is picked in it: on a page a sentence, or a claim (opening a page from a line lands
 * on the sentence that states it); in a source a passage.
 */
export type Open = { kind: 'page' | 'source'; id: string; said: string | null };
export type ListName = 'questions' | 'pages' | 'sources';
export type View = {
  at: string | null; picked: Picked; trail: string[];
  /** Null is the map. */
  list: ListName | null;
  /** How the list is grouped, and the one kind it is narrowed to. */
  by: string | null; only: string | null;
  /** What is open on top of the map or the list, the last one in front. Going back closes one. */
  open: Open[];
};
export const HOME: View = { at: null, picked: null, trail: [], list: null, by: null, only: null, open: [] };

const DEEPEST = 6;
/** Opening something that is already open underneath goes back to it instead of piling up. */
export function opened(open: Open[], next: Open): Open[] {
  const under = open.findIndex(item => item.kind === next.kind && item.id === next.id);
  return [...(under < 0 ? open : open.slice(0, under)), next].slice(-DEEPEST);
}

const isList = (value: string | null): value is ListName => value === 'questions' || value === 'pages' || value === 'sources';
export function readView(hash: string): View {
  const query = new URLSearchParams(hash.replace(/^#/, '')), open: Open[] = [], list = query.get('list');
  // In the order they were opened; `said` belongs to the one before it.
  for (const [key, value] of query) {
    if (key === 'page' || key === 'source') open.push({ kind: key, id: value, said: null });
    else if (key === 'said' && open.length) open.at(-1)!.said = value;
  }
  const of = (kind: 'line' | 'node' | 'loop'): Picked => query.has(kind) ? { kind, id: query.get(kind)! } : null;
  return {
    at: query.get('at'), list: isList(list) ? list : null, by: query.get('by'), only: query.get('only'), open: open.slice(-DEEPEST),
    picked: of('line') ?? of('node') ?? of('loop') ?? (query.has('changes') ? { kind: 'changes' } : query.has('review') ? { kind: 'review' } : null),
    trail: query.get('trail')?.split('~').filter(Boolean) ?? [],
  };
}
export function writeView(view: View): string {
  const query = new URLSearchParams();
  for (const key of ['at', 'list', 'by', 'only'] as const) if (view[key]) query.set(key, view[key]);
  if (view.trail.length) query.set('trail', view.trail.join('~'));
  if (view.picked?.kind === 'changes' || view.picked?.kind === 'review') query.set(view.picked.kind, '1');
  else if (view.picked) query.set(view.picked.kind, view.picked.id);
  for (const { kind, id, said } of view.open) { query.append(kind, id); if (said) query.append('said', said); }
  return query.size ? `#${query}` : '';
}
