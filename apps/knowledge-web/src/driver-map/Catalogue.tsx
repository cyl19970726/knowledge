import { useRef, type ReactNode } from 'react';
import { Switch } from './Nav.tsx';

export type Group<Row> = { title: string; /** Said once beside the title, not in the index. */ note?: string; rows: Row[] };
export type Way<Row> = { id: string; name: string; groupsOf: (rows: Row[]) => Group<Row>[] };
type Props<Row> = {
  label: string; rows: Row[]; ways: Way<Row>[]; by: string | null; only: string | null; onView: (change: { by?: string | null; only?: string | null }) => void;
  kindOf: (row: Row) => string; kinds: Record<string, string>; keyOf: (row: Row) => string; children: (row: Row) => ReactNode;
};

/** A long list to find something in by tapping: choose how it is grouped, narrow it to one kind, jump to a group. */
export function Catalogue<Row>({ label, rows, ways, by, only, onView, kindOf, kinds, keyOf, children }: Props<Row>) {
  const way = ways.find(item => item.id === by) ?? ways[0], present = Object.keys(kinds).filter(kind => rows.some(row => kindOf(row) === kind)), kind = present.includes(only ?? '') ? only : null;
  const groups = way.groupsOf(kind ? rows.filter(row => kindOf(row) === kind) : rows), body = useRef<HTMLDivElement>(null);
  const jump = (index: number) => { const heading = body.current?.querySelectorAll<HTMLElement>('h2')[index]; heading?.scrollIntoView({ block: 'start' }); heading?.focus({ preventScroll: true }); };
  const chip = (id: string | null, name: string, count: number) => <button key={id ?? ''} type="button" aria-pressed={kind === id} onClick={() => onView({ only: id })}>{name} {count}</button>;
  return <section className="dm-list" aria-label={label}>
    <div className="dm-finder">
      <Switch label="怎么排" options={ways} on={way.id} onPick={id => onView({ by: id === ways[0].id ? null : id })} />
      {present.length > 1 && <div className="dm-chips" role="group" aria-label="只看哪一种">{chip(null, '全部', rows.length)}{present.map(id => chip(id, kinds[id], rows.filter(row => kindOf(row) === id).length))}</div>}
    </div>
    <div className="dm-shelf">
      <nav className="dm-index" aria-label="跳到">{groups.map((group, i) => <button key={group.title} type="button" onClick={() => jump(i)}>{group.title}<span>{group.rows.length}</span></button>)}</nav>
      <div className="dm-groups" ref={body}>{groups.map(group => <section key={group.title}>
        <h2 tabIndex={-1}>{group.title}{group.note && <span>{group.note}</span>}</h2>
        <ul>{group.rows.map(row => <li key={keyOf(row)}>{children(row)}</li>)}</ul>
      </section>)}</div>
    </div>
  </section>;
}
/** Groups rows by a title, keeping the order in which the titles first appear. */
export function grouped<Row>(rows: Row[], titleOf: (row: Row) => string, noteOf?: (row: Row) => string | undefined): Group<Row>[] {
  const groups = new Map<string, Group<Row>>();
  for (const row of rows) { const title = titleOf(row), group = groups.get(title); if (group) group.rows.push(row); else groups.set(title, { title, note: noteOf?.(row), rows: [row] }); }
  return [...groups.values()];
}
