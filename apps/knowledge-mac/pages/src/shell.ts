// The bridge to the Mac app around these pages. The names that cross it stand in ../../bridge.json, which the tests of both sides read.
import type { Send } from './service.ts';

/** What the app shows around the page: the list of topics, the two arrows, and the way back by name. */
export type Around = { topics: { id: string; text: string }[]; topic: string | null; /** The pages of this one topic to turn between, and which of them is open. None where there is nothing to turn to. */ views: { id: string; text: string }[]; view: string | null; back: boolean; forward: boolean; label: string | null; web: string | null; panel: boolean; /** What is shown is made up. */ synthetic: boolean };
/** What the app tells the page to do. */
export type Told = { do: 'back' | 'forward' | 'label' | 'close' | 'again' | 'web' } | { do: 'topic' | 'view'; id: string };
/** Which library the app is connected to. The page is never given the address or the token. Null: none, so the page shows its sample, unless `lost` is there: then a connection is kept, but the Keychain did not let the app have it, or what it gave is no connection. */
export type Begun = { library: { projectId: string; spaceId: string; purpose: string } | null; lost?: 'refused' | 'broken' };
export interface Shell {
  begin: () => Promise<Begun>; read: Send; show: (around: Around) => void; /** Opens the page a source was taken from, in the browser of the reader. */ web: (address: string) => void; connect: () => void;
  listen: (told: (what: Told) => void) => () => void;
}
type Post = (message: object) => Promise<unknown>;
declare global { interface Window { webkit?: { messageHandlers?: { shell?: { postMessage: Post } } }; deepResearch?: { tell: (what: Told) => void } } }

export function shellOf(window: Window): Shell | null {
  const handler = window.webkit?.messageHandlers?.shell;
  if (!handler) return null;
  const post: Post = message => handler.postMessage(message), tell: Post = message => post(message).catch(() => undefined);
  return {
    begin: () => post({ do: 'begin' }) as Promise<Begun>, read: async (port, body) => { const { status, body: text } = await post({ do: 'read', port, body: JSON.stringify(body) }) as { status: number; body: string }; return { status, body: text }; },
    show: around => void tell({ do: 'show', ...around }), web: address => void tell({ do: 'web', address }), connect: () => void tell({ do: 'connect' }),
    listen: told => { window.deepResearch = { tell: told }; return () => { delete window.deepResearch; }; },
  };
}
