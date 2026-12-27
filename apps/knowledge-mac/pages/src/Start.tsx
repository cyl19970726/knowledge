// The first thing the window shows. Which library it reads is asked of the app, and the app of the Keychain, which may take as long as the reader does to
// answer it. A connection that is there and could not be read is never passed over for the sample: that would look as if there were none.
import { useEffect, useState } from 'react';
import { Alone, App, Frame, type Seen } from './App.tsx';
import { Waiting } from './bits.tsx';
import type { Library } from './library.ts';
import { serviceLibrary } from './service.ts';
import type { Shell } from './shell.ts';
import { Stage } from './Stage.tsx';

type Given = { shell: Shell | null; /** Shown where nothing is connected. */ sample: () => Library; seen: { library: Seen; sample: Seen } };
export function Start({ shell, sample, seen }: Given) {
  const [attempt, setAttempt] = useState(0), [open, setOpen] = useState<{ library: Library; seen: Seen } | 'lost' | null>(() => shell ? null : { library: sample(), seen: seen.sample });
  useEffect(() => {
    if (!shell) return;
    let wanted = true;
    void shell.begin().then(({ library, lost }) => lost ? 'lost' as const : library ? { library: serviceLibrary(library, shell.read), seen: seen.library } : { library: sample(), seen: seen.sample }, () => 'lost' as const).then(found => { if (wanted) setOpen(found); });
    return () => { wanted = false; };
  }, [shell, attempt]);
  if (open === null) return <Frame shell={shell}><Stage busy><Alone><Waiting what="连接" /></Alone></Stage></Frame>;
  if (open === 'lost') return <Frame shell={shell}><Stage><Alone><p className="lost" role="status"><span>连接没读出来</span><button type="button" className="push" onClick={() => { setOpen(null); setAttempt(count => count + 1); }}>再试一次</button><button type="button" className="push" onClick={shell!.connect}>换一份连接</button></p></Alone></Stage></Frame>;
  return <App {...open} shell={shell} />;
}
