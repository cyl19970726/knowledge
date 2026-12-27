// Asks a library for everything it holds, the way the page does, and then answers from memory at once, so that a page can be drawn without a browser.
import type { Page, Source } from '@commerce/knowledge-contracts/v2';
import type { Library } from '../../src/driver-map/library.ts';
import { stopsOf } from '../../src/driver-map/past.ts';
import { readsOf } from '../../src/driver-map/reads.ts';
import { refKey } from '../../src/driver-map/sources.ts';
import type { MapData, Reads } from '../../src/driver-map/types.ts';

/** The same reads, without the waiting. */
export type Served = { data: MapData } & { [Name in keyof Reads]: (request: Parameters<Reads[Name]>[0]) => Awaited<ReturnType<Reads[Name]>> };

export async function ready(library: Library): Promise<Served> {
  const reads = readsOf(library), data = await reads.readHome({ topic: null }) as MapData, days = [undefined, ...stopsOf(data.now).slice(0, -1).map(stop => stop.asOf)];
  const had = new Map<string, unknown>(), from = <Result>(key: string): Result => { if (!had.has(key)) throw new Error(`Not there: ${key}`); return had.get(key) as Result; };
  const pages = await reads.listPages(data), sources = await reads.listSources(data);
  for (const asOf of days) {
    const map = asOf === undefined ? data.now : await reads.readMap({ questionId: data.topic.id, asOf });
    had.set(`map ${asOf}`, map).set(`claims ${asOf}`, await reads.readClaims({ data, asOf })).set(`leans ${asOf}`, await reads.readLeans({ data, asOf }));
    const ids = new Set([...pages.map(page => page.pageRef.objectId), ...map.nodes.flatMap(node => node.pageRef?.objectId ?? [])]);
    for (const pageId of ids) await Promise.resolve(reads.readPage({ pageId, asOf })).then(page => had.set(`page ${pageId} ${asOf}`, page), () => {});
  }
  for (const { ref } of sources) had.set(`source ${refKey(ref)}`, await reads.readSource({ sourceRef: ref }));
  return {
    data, readHome: () => data, listPages: () => pages, listSources: () => sources,
    readMap: ({ asOf }) => asOf === data.now.asOf ? data.now : from(`map ${asOf}`),
    readClaims: ({ asOf }) => from(`claims ${asOf}`), readLeans: ({ asOf }) => from(`leans ${asOf}`),
    // A day on which the map did not change has the pages of now, as far as these tests go.
    readPage: ({ pageId, asOf }): Page => from(`page ${pageId} ${asOf === data.now.asOf ? undefined : asOf}`),
    readSource: ({ sourceRef, passages }) => { const source = from<Source>(`source ${refKey(sourceRef)}`); return passages ? { ...source, passages: source.passages.filter(passage => passages.includes(passage.id)) } : source; },
  };
}
