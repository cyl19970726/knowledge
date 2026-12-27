// Where the library is and how to get in. The address and the settings of the existing sign-in say which service, project and space; the token
// comes from the connection file alone, and is kept nowhere but in the memory of the page.
import type { Access } from './service.ts';

/** The settings the existing page reads as well. None of them is secret. */
export type Saved = { VITE_KNOWLEDGE_PROJECT_ID?: string; VITE_KNOWLEDGE_SPACE_ID?: string; VITE_KNOWLEDGE_PURPOSE?: string };
const NAMES = ['service', 'project', 'space', 'purpose'] as const;
export type Wanted = Partial<Record<typeof NAMES[number], string>>;
/** What the address asks for: `?service&project=…&space=…`. Null is the sample. An empty `service` is the one that served this page. */
export function wantedIn(search: string): Wanted | null {
  const query = new URLSearchParams(search);
  if (!NAMES.some(name => query.has(name))) return null;
  return Object.fromEntries(NAMES.flatMap(name => { const value = query.get(name)?.trim(); return value ? [[name, value]] : []; }));
}

const LONGEST = 16_384;
const originOf = (address: string): string | null => { try { const { protocol, origin } = new URL(address); return protocol === 'http:' || protocol === 'https:' ? origin : null; } catch { return null; } };
/** Says what is wrong with it instead, in words for the page. They never repeat what the file holds. */
export function accessFrom(file: string, wanted: Wanted, saved: Saved, here: string): Access | string {
  let held: unknown;
  try { held = file.length <= LONGEST ? JSON.parse(file) : null; } catch { held = null; }
  if (typeof held !== 'object' || held === null) return '这不是连接文件';
  const of = (name: string): string => { const value = (held as Record<string, unknown>)[name]; return typeof value === 'string' ? value.trim() : ''; };
  const token = of('token'), projectId = wanted.project ?? (of('projectId') || saved.VITE_KNOWLEDGE_PROJECT_ID), spaceId = wanted.space ?? (of('spaceId') || saved.VITE_KNOWLEDGE_SPACE_ID);
  if (!token) return '文件里没有令牌';
  if (!projectId || !spaceId) return '不知道是哪个项目、哪个分库';
  const service = wanted.service === undefined ? here : originOf(wanted.service);
  // Anyone can write a link. The token goes to the service this page came from, or to the one the file itself names.
  if (service === null || (service !== here && service !== originOf(of('baseUrl')))) return '网址里的服务和文件里的对不上';
  return { service, projectId, spaceId, purpose: wanted.purpose ?? (of('purpose') || saved.VITE_KNOWLEDGE_PURPOSE || 'exploration_reading'), token };
}
