import { CircleHelp, FileText, Files } from 'lucide-react';
import type { ListName } from './picked.ts';

export type Place = 'questions' | 'pages' | 'sources';
const PLACES = [{ id: 'questions', name: '题', Icon: CircleHelp }, { id: 'pages', name: '页', Icon: FileText }, { id: 'sources', name: '原件', Icon: Files }] as const;
/** The three ways in. The map is where 题 begins, so that is also the way home. */
export function Nav({ at, onGo }: { at: Place; onGo: (list: ListName | null) => void }) {
  return <nav className="dm-nav" aria-label="入口">{PLACES.map(({ id, name, Icon }) =>
    <button key={id} type="button" aria-current={at === id || undefined} onClick={() => onGo(id === 'questions' ? null : id)}><Icon size={28} strokeWidth={2.2} aria-hidden="true" />{name}</button>)}</nav>;
}
/** One of a few, side by side. */
export function Switch<Id extends string>({ label, options, on, onPick }: { label: string; options: { id: Id; name: string }[]; on: Id; onPick: (id: Id) => void }) {
  return <div className="dm-switch" role="group" aria-label={label}>{options.map(({ id, name }) => <button key={id} type="button" aria-pressed={on === id} onClick={() => onPick(id)}>{name}</button>)}</div>;
}
