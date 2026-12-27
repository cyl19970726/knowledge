// Where in the topic a line lands, what it did to that place, and a short name for its cause. This is the one file that knows how a map says so:
// the rest of the pages see only `Arrow` and `Thing`. A line nobody has placed is drawn by the names its source uses.
import type { ClaimRef, DriverMap, MapEdge, MapNode } from '@commerce/knowledge-contracts/v2';

/** `heft` is how much it matters to the topic: its weight, and how near the topic it is, by the measure the library chooses what is on a map. */
export type Arrow = { claim: ClaimRef; from: string; to: string; direction: MapEdge['direction']; what: string | null; heft: number };
/**
 * `long` is its name in the sources, where that is not the one shown. `spot` is set where it is only one of the things in some place, such as one landing: two of these may
 * have the same name and are not known to be one, and `called` is what tells them apart, where the library has a name of its own for it.
 */
export type Thing = { id: string; name: string; long: string | null; pageId: string | null; partOf: string | null; spot: MapNode['spot']; isTopic: boolean };

/** Everything a map says. `hidden` things did not fit on it, and `underReview` lines were left off because they are being looked at again. */
export type Placed = { arrows: Arrow[]; things: ReadonlyMap<string, Thing>; unplaced: ClaimRef[]; hidden: number; underReview: number };
export const NO_MAP: Placed = { arrows: [], things: new Map(), unplaced: [], hidden: 0, underReview: 0 };
/** Every line of a map, the heavier first. `about` is what the topic is about: the topic itself stands on the map under its whole question. */
export function placedOn(map: DriverMap, about: string | null): Placed {
  const things = new Map(map.nodes.filter(node => node.kind !== 'unknown').map(({ id, name, kind, pageRef, partOf, spot, short }): [string, Thing] => {
    const shown = kind === 'topic' ? about ?? name : short ?? name;
    return [id, { id, name: shown, long: shown === name ? null : name, pageId: pageRef?.objectId ?? null, partOf, spot, isTopic: kind === 'topic' }];
  }));
  const layers = new Map(map.nodes.map(node => [node.id, node.layer])), farther = (from: string, to: string) => Math.max(layers.get(from) ?? 3, layers.get(to) ?? 3);
  const arrows = map.edges.map(({ claim, from, to, direction, weight, what }): Arrow => ({ claim, from, to, direction, what, heft: weight * (4 - farther(from, to)) })).sort((a, b) => b.heft - a.heft);
  return { arrows, things, unplaced: map.unplaced, hidden: map.hidden, underReview: map.underReview };
}
