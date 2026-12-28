// The list of topics and the toolbar, drawn by the page while it is open in a browser. The Mac app has real ones, laid out the same.
import { useState, type ReactNode } from 'react';
import { Icon, Text } from './bits.tsx';
import type { Around, Told } from './shell.ts';

export function Chrome({ around: { topics, topic, views, view, back, forward, label, web, panel, synthetic }, told, children }: { around: Around; told: (what: Told) => void; children: ReactNode }) {
  const [shut, setShut] = useState(false);
  return <div className="window" data-shut={shut || undefined}>
    <nav className="topics" aria-label="选题" hidden={shut}><h2>{synthetic ? '样例选题' : '选题'}</h2><ul>{topics.map(({ id, text }) => <li key={id}><button type="button" aria-current={id === topic || undefined} onClick={() => told({ do: 'topic', id })}><Text>{text}</Text></button></li>)}</ul></nav>
    <div className="toolbar" role="toolbar" aria-label="工具栏">
      <button type="button" className="tool fold" aria-label={shut ? '打开左栏' : '收起左栏'} aria-expanded={!shut} onClick={() => setShut(!shut)}><Icon of="sidebar" /></button>
      <button type="button" className="tool" aria-label="后退" disabled={!back} onClick={() => told({ do: 'back' })}><Icon of="back" /></button><button type="button" className="tool" aria-label="前进" disabled={!forward} onClick={() => told({ do: 'forward' })}><Icon of="forward" /></button>
      {views.length > 0 && <div className="views" role="group" aria-label="这道题的页">{views.map(({ id, text }) => <button key={id} type="button" aria-current={id === view ? 'page' : undefined} onClick={() => told({ do: 'view', id })}>{text}</button>)}</div>}
      {label && <button type="button" className="tool label" onClick={() => told({ do: 'label' })}><span className="cut">{`回到“${label}`}</span>”</button>}
      {web && !panel && <a className="tool web" href={web} target="_blank" rel="noreferrer noopener"><Icon of="web" />看原网页</a>}
    </div>
    {children}</div>;
}
