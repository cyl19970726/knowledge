// Which library the page reads: the sample, or the service the address asks for once the reader has handed over the connection file.
import { useRef, useState, type ReactNode } from 'react';
import { accessFrom, wantedIn, type Saved, type Wanted } from './access.ts';
import { demoLibrary } from './demo.ts';
import { DriverMapHome } from './DriverMapHome.tsx';
import { keepFocus } from './focus.ts';
import { homeOf } from './home.ts';
import type { Library } from './library.ts';
import { readView } from './picked.ts';
import { Rejoin } from './Reader.tsx';
import { readsOf } from './reads.ts';
import { serviceLibrary } from './service.ts';

const begin = (library: Library) => { const { readHome, ...reads } = readsOf(library); return { ...reads, home: homeOf(readHome, readView(typeof location === 'undefined' ? '' : location.hash).topic) }; };

export function Entry({ search, here, saved }: { search: string; /** The origin this page came from. */ here: string; saved: Saved }) {
  // Each library begins a page of its own. Where the reader was is in the address, so the next one opens there.
  const [wanted] = useState(() => wantedIn(search)), [begun, setBegun] = useState(() => wanted ? null : { turn: 0, reads: begin(demoLibrary()) });
  const onLibrary = (library: Library) => { const reads = begin(library); setBegun(before => ({ turn: (before?.turn ?? 0) + 1, reads })); };
  const choose = (said: string | null) => wanted && <Choose {...{ wanted, saved, here, said, onLibrary }} />;
  if (!begun) return <SignIn>{choose('还没连上知库')}</SignIn>;
  return <Rejoin.Provider value={choose(null)}><DriverMapHome key={begun.turn} {...begun.reads} refused={<SignIn>{choose('这份连接文件进不去')}</SignIn>} /></Rejoin.Provider>;
}
const SignIn = ({ children }: { children: ReactNode }) => <main className="dm"><div className="dm-main"><h1 className="dm-unseen">知库</h1><p className="dm-kind" role="status">{children}</p></div></main>;

/** The one thing asked for is the file that the existing page takes too. Nothing is typed, and the token is neither shown nor stored. */
export function Choose({ wanted, saved, here, said, onLibrary }: { wanted: Wanted; saved: Saved; here: string; /** What to say until a file turns out to be wrong. */ said: string | null; onLibrary: (library: Library) => void }) {
  const [wrong, setWrong] = useState<string | null>(null), field = useRef<HTMLInputElement>(null), button = useRef<HTMLButtonElement>(null);
  const take = async (file: File | undefined) => {
    if (!file) return;
    const access = await file.text().then(text => accessFrom(text, wanted, saved, here), () => '文件没读到');
    if (typeof access === 'string') return setWrong(access);
    if (button.current) keepFocus(button.current);
    setWrong(null);
    onLibrary(serviceLibrary(access));
  };
  return <>{wrong ?? said}<button ref={button} type="button" className="dm-again-read" onClick={() => field.current?.click()}>选连接文件</button>
    <input ref={field} type="file" accept="application/json,.json" hidden aria-label="连接文件" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void take(file); }} />
  </>;
}
