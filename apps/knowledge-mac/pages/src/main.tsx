import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Seen } from './App.tsx';
import { LAST_LOOKED, sampleLibrary } from './sample/index.ts';
import { shellOf } from './shell.ts';
import { Start } from './Start.tsx';
import './styles.css';

/** Kept by the page itself: the library is only read, and knows nothing of who looked when. */
const KEY = 'looked', before = new Map<string, string | null>();
const looked: Seen = (topic, now) => {
  if (!before.has(topic)) try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, string>;
    before.set(topic, all[topic] ?? null);
    localStorage.setItem(KEY, JSON.stringify({ ...all, [topic]: now }));
  } catch { before.set(topic, null); }
  return before.get(topic) ?? null;
};
const shell = shellOf(window), seen = { library: looked, sample: () => LAST_LOOKED };
createRoot(document.getElementById('root')!).render(<StrictMode><Start {...{ shell, seen }} sample={sampleLibrary} /></StrictMode>);
