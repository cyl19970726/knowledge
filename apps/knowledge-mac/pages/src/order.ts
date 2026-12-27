// Which lines one drawing shows, and in what order its two sides stand, so that as few lines as can be cross.
import type { Drawn } from './figure.ts';

type Link = { from: { id: string }; to: { id: string } };
const idsOf = (links: readonly Link[], side: 'from' | 'to'): string[] => [...new Set(links.map(link => link[side].id))];

/** Of more things than this that stand on both sides, the last keep to their usual one. */
const MOST_BOTH = 16;
/**
 * A thing that is driven and drives in turn would stand on both sides. Here it stands on one: the sides are shared out so that what is drawn weighs the
 * most, and the lines that would need it on its other side are left for the page of that thing, where it stands in the middle.
 */
export function onOneSide(lines: readonly Drawn[]): { drawn: Drawn[]; rest: Drawn[] } {
  const reached = new Set(idsOf(lines, 'to')), both = idsOf(lines, 'from').filter(id => reached.has(id)), place = new Map(both.map((id, i) => [id, i])), count = both.length;
  // What is drawn weighs what its lines weigh together. That comes apart into what each thing brings on the left or on the right by itself, and what a pair brings when they stand apart.
  const left = new Array<number>(count).fill(0), right = new Array<number>(count).fill(0), apart = both.map(() => new Array<number>(count).fill(0)), into = new Array<number>(count).fill(0), out = new Array<number>(count).fill(0);
  for (const { from, to, heft } of lines) {
    const a = place.get(from.id), b = place.get(to.id);
    if (a !== undefined) out[a]! += heft;
    if (b !== undefined) into[b]! += heft;
    if (a !== undefined && b !== undefined) apart[a]![b]! += heft; else if (a !== undefined) left[a]! += heft; else if (b !== undefined) right[b]! += heft;
  }
  // Where either side weighs the same, a thing stands where more of its own lines do.
  const usual = both.map((_, i) => into[i]! >= out[i]!), isRight = [...usual];
  let weight = both.reduce((sum, _, i) => sum + (isRight[i] ? right[i]! + both.reduce((more, __, a) => more + (isRight[a] ? 0 : apart[a]![i]!), 0) : left[i]!), 0), most = weight, best = 0;
  // Every way of sharing them out, each one thing away from the last, so that only what this one thing brings is worked out anew. A map holds fourteen things at the most.
  for (let step = 1, mask = 0; step < 2 ** Math.min(count, MOST_BOTH); step += 1) {
    const moved = 31 - Math.clz32(step & -step);
    let brings = right[moved]! - left[moved]!;
    for (let other = 0; other < count; other += 1) if (other !== moved) brings += isRight[other] ? -apart[moved]![other]! : apart[other]![moved]!;
    weight += isRight[moved] ? -brings : brings; isRight[moved] = !isRight[moved]; mask ^= 1 << moved;
    if (weight > most || (weight === most && mask < best)) { most = weight; best = mask; }
  }
  const stands = (id: string, otherwise: boolean) => { const i = place.get(id); return i === undefined ? otherwise : usual[i] !== Boolean(best >> i & 1); }, fits = ({ from, to }: Drawn) => !stands(from.id, false) && stands(to.id, true);
  return { drawn: lines.filter(fits), rest: lines.filter(line => !fits(line)) };
}
/** With the place first that weighs the most, for lines nobody has put in an order. */
export function heaviestFirst(lines: readonly Drawn[]): Drawn[] {
  const weights = new Map<string, number>();
  for (const { to, heft } of onOneSide(lines).drawn) weights.set(to.id, (weights.get(to.id) ?? 0) + heft);
  return [...lines].sort((a, b) => (weights.get(b.to.id) ?? 0) - (weights.get(a.to.id) ?? 0) || b.heft - a.heft);
}

/** How many pairs of lines cross when the two sides stand in these orders. */
export function crossings(links: readonly Link[], causes: readonly string[], places: readonly string[]): number {
  const at = links.map(({ from, to }) => [causes.indexOf(from.id), places.indexOf(to.id)] as const);
  return at.reduce((sum, [a, b], i) => sum + at.slice(i + 1).filter(([c, d]) => (a - c) * (b - d) < 0).length, 0);
}
/** The things that lines join with each other, however far round. What no line joins cannot cross. */
function partsOf(links: readonly Link[]): Link[][] {
  const parts: { ids: Set<string>; links: Link[] }[] = [];
  for (const link of links) {
    const ends = [`< ${link.from.id}`, `> ${link.to.id}`], met = parts.filter(part => ends.some(id => part.ids.has(id))), into = met[0] ?? { ids: new Set<string>(), links: [] };
    if (!met.length) parts.push(into);
    for (const other of met.slice(1)) { other.ids.forEach(id => into.ids.add(id)); into.links.push(...other.links); parts.splice(parts.indexOf(other), 1); }
    ends.forEach(id => into.ids.add(id)); into.links.push(link);
  }
  return parts.map(part => part.links);
}
/** So many orders of the smaller side are looked at: all of them for seven things, which is as many as a map can put there. */
const MOST = 5_040;
const ordersOf = (things: number): number => things < 2 ? 1 : things * ordersOf(things - 1);
/** The order of both sides with the fewest crossings. Of several that are as good, the one nearest to the order the lines were given in. With fewer orders to look at, only a good one. */
export function untangled(links: readonly Link[], most = MOST): { causes: string[]; places: string[] } {
  const all = { causes: [] as string[], places: [] as string[] };
  for (const part of partsOf(links)) {
    const causes = idsOf(part, 'from'), places = idsOf(part, 'to'), fewer = causes.length < places.length, [fixed, free] = fewer ? [causes, places] : [places, causes], [near, far] = fewer ? ['from', 'to'] as const : ['to', 'from'] as const;
    /** How many lines join each of the free ones to each of the fixed ones. */
    const joins = free.map(() => new Array<number>(fixed.length).fill(0)), at = [new Map(fixed.map((id, i) => [id, i])), new Map(free.map((id, i) => [id, i]))] as const;
    for (const link of part) joins[at[1].get(link[far].id)!]![at[0].get(link[near].id)!]! += 1;
    const degree = joins.map(row => row.reduce((sum, one) => sum + one, 0)), size = free.length, deep = fixed.length;
    let best = { order: fixed.map((_, i) => i), other: free.map((_, i) => i), least: Infinity }, looked = 0;
    // With so many of the fixed ones in place: how many lines cross when one of the free ones comes before another, and how many each of the free ones has there already.
    const crossed = Array.from({ length: deep + 1 }, () => new Float64Array(size * size)), seen = Array.from({ length: deep + 1 }, () => new Float64Array(size)), order: number[] = [];
    const look = () => {
      // The free side follows the fixed one: each thing level with the middle of what it is joined to. If nothing has to cross, this finds it. Then neighbours change places while that helps.
      const ways = crossed[deep]!, middle = joins.map((row, i) => order.reduce((sum, spot, where) => sum + row[spot]! * where, 0) / degree[i]!), other = free.map((_, i) => i).sort((a, b) => middle[a]! - middle[b]!);
      for (let i = 0; i + 1 < other.length;) { const [a, b] = [other[i]!, other[i + 1]!]; if (ways[b * size + a]! < ways[a * size + b]!) { other[i] = b; other[i + 1] = a; i = Math.max(0, i - 1); } else i += 1; }
      let least = 0;
      for (let i = 0; i < other.length; i += 1) for (let j = i + 1; j < other.length; j += 1) least += ways[other[i]! * size + other[j]!]!;
      if (least < best.least) best = { order: [...order], other, least };
    };
    /** Puts the fixed ones in place one after the other, so that what is nearest to the first order comes first. */
    const goOn = () => {
      const down = order.length;
      if (down === deep) { looked += 1; look(); return; }
      const [ways, had, next, have] = [crossed[down]!, seen[down]!, crossed[down + 1]!, seen[down + 1]!];
      for (let spot = 0; spot < deep && best.least > 0 && looked < most; spot += 1) {
        if (order.includes(spot)) continue;
        // What crosses by now still does with the rest in place. If even the better way round of every pair does not beat the best so far, no order that begins like this can.
        let floor = 0;
        for (let a = 0; a < size; a += 1) { const ofA = joins[a]![spot]!; for (let b = a + 1; b < size; b += 1) {
          const before = ways[a * size + b]! + ofA * had[b]!, after = ways[b * size + a]! + joins[b]![spot]! * had[a]!;
          next[a * size + b] = before; next[b * size + a] = after; floor += Math.min(before, after);
        } }
        if (floor >= best.least) { looked += ordersOf(deep - down - 1); continue; }
        for (let a = 0; a < size; a += 1) have[a] = had[a]! + joins[a]![spot]!;
        order.push(spot); goOn(); order.pop();
      }
    };
    goOn();
    const [fixedIds, freeIds] = [best.order.map(i => fixed[i]!), best.other.map(i => free[i]!)];
    all.causes.push(...fewer ? fixedIds : freeIds); all.places.push(...fewer ? freeIds : fixedIds);
  }
  return all;
}
