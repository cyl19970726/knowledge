// Which library the page reads: the sample, or the service the address asks for once the reader has handed over the connection file.
import { useRef, useState } from 'react';
import { accessFrom, wantedIn, type Saved, type Wanted } from './access.ts';
import { demoLibrary } from './demo.ts';
import { DriverMapHome } from './DriverMapHome.tsx';
import { homeOf } from './home.ts';
import type { Library } from './library.ts';
import { readView } from './picked.ts';
import { readsOf } from './reads.ts';
import { serviceLibrary } from './service.ts';

const begin = (library: Library) => { const { readHome, ...reads } = readsOf(library); return { ...reads, home: homeOf(readHome, readView(typeof location === 'undefined' ? '' : location.hash).topic) }; };

export function Entry({ search, here, saved }: { search: string; /** The origin this page came from. */ here: string; saved: Saved }) {
  const [wanted] = useState(() => wantedIn(search)), [begun, setBegun] = useState(() => wanted ? null : begin(demoLibrary()));
  const signIn = (refused: boolean) => wanted && <SignIn {...{ wanted, saved, here, refused }} onLibrary={library => setBegun(begin(library))} />;
  return begun ? <DriverMapHome {...begun} refused={signIn(true)} /> : signIn(false);
}

/** The one thing asked for is the file that the existing page takes too. Nothing is typed, and the token is neither shown nor stored. */
export function SignIn({ wanted, saved, here, refused, onLibrary }: { wanted: Wanted; saved: Saved; here: string; /** The last one was not let in. */ refused: boolean; onLibrary: (library: Library) => void }) {
  const [wrong, setWrong] = useState<string | null>(null), field = useRef<HTMLInputElement>(null);
  const take = async (file: File | undefined) => {
    if (!file) return;
    const access = await file.text().then(text => accessFrom(text, wanted, saved, here), () => '文件没读到');
    if (typeof access === 'string') setWrong(access); else { setWrong(null); onLibrary(serviceLibrary(access)); }
  };
  return <main className="dm"><div className="dm-main"><h1 className="dm-unseen">知库</h1>
    <p className="dm-kind" role="status">{wrong ?? (refused ? '这份连接文件进不去' : '还没连上知库')}<button type="button" className="dm-again-read" onClick={() => field.current?.click()}>选连接文件</button></p>
    <input ref={field} type="file" accept="application/json,.json" hidden aria-label="连接文件" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; void take(file); }} />
  </div></main>;
}
