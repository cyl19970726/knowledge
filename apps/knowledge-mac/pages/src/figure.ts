// Where everything in a drawing goes. Pure: the same lines and the same width give the same drawing. A text is broken into lines here, not by the
// browser, so the height of everything is known before it is drawn, and two texts cannot come to lie on each other however long they are.
import type { MapEdge } from '@commerce/knowledge-contracts/v2';
import { onOneSide, untangled } from './order.ts';
import { after, doesTo, wholeName, wordsIn } from './words.ts';

/** `called` tells it from others of the same name. */
export type End = { id: string; name: string; called?: string | null; isTopic?: boolean };
/** One line, ready to draw. `by` is how many independent sources say it, `heft` how much it matters to the topic. */
export type Drawn = { key: string; from: End; to: End; what: string | null; direction: MapEdge['direction']; contested: boolean; by: number; heft: number };

/** How wide a text is, in ems. A little on the wide side whatever the font, so that nothing comes out wider than this. */
export const emsOf = (text: string): number => [...text].reduce((sum, letter) => sum + (/[⺀-鿿豈-﫿＀-｠\u3000-〿“”‘’…—]/.test(letter) ? 1 : /[A-Z0-9%@&mwMW]/.test(letter) ? 0.72 : /\s/.test(letter) ? 0.36 : 0.6), 0);
/** Breaks between words. Only a word that is longer than a line is broken inside. */
export function linesOf(text: string, width: number, size: number): string[] {
  const most = Math.max(2, width / size), lines = [''];
  const add = (piece: string) => { const line = lines.at(-1)! + piece; if (lines.at(-1) !== '' && emsOf(line.trimEnd()) > most) lines.push(piece.trimStart()); else lines[lines.length - 1] = line; };
  for (const word of wordsIn(text)) {
    if (emsOf(word.trimEnd()) <= most) { add(word); continue; }
    if (lines.at(-1) !== '') lines.push('');
    for (const letter of word) add(letter);
  }
  return lines.map(line => line.trimEnd());
}

export const SIZE = { cause: 19, causeLine: 26, name: 24, nameLine: 32, what: 18, whatLine: 25 } as const;
/** From the top of a place to where its first line lands, and from there to the next. */
const LAND = 28, NEXT = 44, WITHIN = 14, BETWEEN = 24;
export type CauseBox = End & { lines: string[]; top: number; height: number };
export type PlaceBox = End & { /** Where its words begin: level with the lines that reach it. */ text: number; lines: string[]; /** Its own name, under the one it shares. */ own: string[]; says: { key: string; lines: string[]; contested: boolean }[]; /** What it does in turn, where that is not drawn. */ then: string[]; top: number; height: number };
export type Path = { key: string; from: number; to: number; direction: Drawn['direction']; contested: boolean; thick: number };
export type Fork = { height: number; cause: number; /** Where the lines begin and end. */ start: number; end: number; place: number; causes: CauseBox[]; places: PlaceBox[]; paths: Path[] };

/** How thick a line is: one source, two, or more. */
export const thickOf = (by: number): number => by >= 3 ? 5 : by === 2 ? 3.75 : 2.5;
/**
 * Causes on the left, places on the right. One cause of several places forks, and several lines to one place come together there. Where nothing has to cross,
 * nothing does. `rest` are lines that are not drawn here: of a place that goes on to drive something, it is said in words. `orders` is how many orders of the
 * two sides are looked at, all that matter unless it is given.
 */
export function forkOf(drawn: readonly Drawn[], width: number, rest: readonly Drawn[] = [], orders?: number): Fork {
  const cause = Math.min(190, Math.max(64, Math.round(width * 0.31))), start = cause + 4, end = start + Math.min(76, Math.max(40, Math.round(width * 0.17))), place = end + 24, room = Math.max(72, width - place);
  const order = untangled(drawn, orders), ends = new Map(drawn.flatMap(({ from, to }) => [[`< ${from.id}`, from], [`> ${to.id}`, to]] as const));
  const causes = order.causes.map(id => { const it = ends.get(`< ${id}`)!, lines = linesOf(it.name, cause, SIZE.cause); return { ...it, lines, height: lines.length * SIZE.causeLine }; });
  // A cause with a long name needs more room than its line does. The one place it reaches makes that room, so that the line can go straight across.
  const highOf = (line: Drawn) => drawn.some(other => other.from.id === line.from.id && other.to.id !== line.to.id) ? 0 : causes.find(box => box.id === line.from.id)!.height;
  const places: PlaceBox[] = [], lands = new Map<string, number>();
  let top = 0, above: Drawn[] = [];
  for (const id of order.places) {
    const into = drawn.filter(line => line.to.id === id).sort((a, b) => order.causes.indexOf(a.from.id) - order.causes.indexOf(b.from.id)), to = ends.get(`> ${id}`)!, lines = linesOf(to.name, room, SIZE.name), own = to.called ? linesOf(to.called, room, SIZE.what) : [], on = rest.filter(line => line.from.id === id), then = on.length ? linesOf(thenOf(on), room, SIZE.what) : [];
    const says = into.flatMap(line => line.what || line.contested ? [{ key: line.key, lines: line.what ? linesOf(line.what, room, SIZE.what) : [], contested: line.contested }] : []);
    if (places.length) top += into.some(line => above.some(other => other.from.id === line.from.id)) ? WITHIN : BETWEEN;
    const at = [Math.max(LAND, highOf(into[0]!) / 2)];
    for (const [i, line] of into.slice(1).entries()) at.push(at[i]! + (line.from.id === into[i]!.from.id ? NEXT : Math.max(NEXT, (highOf(into[i]!) + highOf(line)) / 2 + 10)));
    into.forEach((line, i) => lands.set(line.key, top + at[i]!));
    const words = (lines.length * SIZE.nameLine) + says.reduce((sum, say) => sum + (say.lines.length + Number(say.contested)) * SIZE.whatLine, 0) + (own.length + then.length) * SIZE.whatLine, down = into.length > 1 ? 0 : at[0]! - LAND, height = Math.max(down + words, at.at(-1)! + Math.max(LAND, highOf(into.at(-1)!) / 2));
    places.push({ ...to, lines, own, says, then, top, height, text: top + (into.length > 1 ? (height - words) / 2 : down) });
    top += height; above = into;
  }
  let free = 0;
  const boxes = causes.map((box): CauseBox => { const at = drawn.filter(line => line.from.id === box.id).map(line => lands.get(line.key)!), y = Math.max(free, at.reduce((sum, one) => sum + one, 0) / at.length - box.height / 2); free = y + box.height + 10; return { ...box, top: y }; });
  const leaves = new Map(boxes.map(box => [box.id, box.top + box.height / 2]));
  return { height: Math.max(top, free - 10, 0), cause, start, end, place, causes: boxes, places, paths: drawn.map(line => ({ key: line.key, from: leaves.get(line.from.id)!, to: lands.get(line.key)!, direction: line.direction, contested: line.contested, thick: thickOf(line.by) })) };
}
/** That it drives the topic, or else its heaviest line, in a few words; and how many more of that sort there are. */
function thenOf(lines: readonly Drawn[]): string {
  const first = lines.find(line => line.to.isTopic) ?? lines.reduce((best, line) => line.heft > best.heft ? line : best), name = briefly(wholeName(first.to)), same = new Set(lines.filter(line => line.direction === first.direction).map(line => line.to.id)).size;
  return doesTo(first.direction, same > 1 ? after(`${name}等`, same, '样') : name);
}
const briefly = (name: string): string => { const [first = '', ...more] = linesOf(name, 10, 1); return more.length ? `${first}…` : name; };
/** Fewer than this many say too little. */
const LEAST = 3;
type Shown = { fork: Fork; drawn: Drawn[]; rest: Drawn[] };
const shown = new WeakMap<readonly Drawn[], Map<string, Shown>>();
/** What of these lines one drawing shows, no higher than `high`: every thing once, and then as many as there is room for, the heaviest first. The same lines in the same room are worked out once. */
export function shownOf(lines: readonly Drawn[], width: number, high: number): Shown {
  const had = shown.get(lines) ?? new Map<string, Shown>(), room = `${width} ${high}`, before = had.get(room);
  if (before) return before;
  const { drawn } = onOneSide(lines), heaviest = [...drawn].sort((a, b) => b.heft - a.heft), ranks = new Map(heaviest.map((line, i) => [line, i]));
  const first = (count: number, orders?: number): Shown => { const kept = drawn.filter(line => ranks.get(line)! < count), left = lines.filter(line => (ranks.get(line) ?? count) >= count); return { fork: forkOf(kept, width, left, orders), drawn: kept, rest: left.sort((a, b) => b.heft - a.heft) }; };
  // Every line takes at least NEXT of the height, so no more than `most` can fit. How many do hardly depends on their order, so the search between too many and
  // few enough goes by the first that comes, and only what is drawn in the end is put in the best one.
  const most = Math.min(drawn.length, Math.max(LEAST, Math.floor(high / NEXT) + 1));
  let fits = Math.min(LEAST, drawn.length);
  for (let over = most + 1; over - fits > 1;) { const middle = fits + over >> 1; if (first(middle, 1).fork.height <= high) fits = middle; else over = middle; }
  let found = first(fits);
  while (found.fork.height > high && fits > LEAST) found = first(fits -= 1);
  // One line more can make a drawing lower, where it brings together what stood apart.
  for (let count = fits + 1; found.fork.height <= high && count <= Math.min(most, fits + 3); count += 1) if (first(count, 1).fork.height <= high + WITHIN) { const next = first(count); if (next.fork.height <= high) { found = next; fits = count; } }
  shown.set(lines, had.set(room, found));
  return found;
}

/** One thing in the middle: what reaches it on the left, what it reaches on the right, each on a row of its own. */
export type Beside = { end: End; /** Null for what it is one of: no source draws that line. */ line: Drawn | null };
export type Row = Beside & { lines: string[]; own: string[]; height: number; y: number };
export type Around = { height: number; left: number; box: { x: number; width: number; top: number; height: number; lines: string[]; own: string[] }; right: number; into: Row[]; out: Row[] };
const NAME = 24, NAME_LINE = 34, TITLE = 36, TITLE_LINE = 48;
export function aroundOf(it: Pick<End, 'name' | 'called'>, into: Drawn[], out: Beside[], width: number): Around {
  const boxWidth = Math.min(224, Math.max(100, Math.round(width * 0.2))), line = Math.min(178, Math.max(64, Math.round(width * 0.15))), side = Math.max(56, (width - boxWidth) / 2 - line - 12), x = side + line + 12;
  const ownOf = ({ called }: Pick<End, 'called'>, width: number) => called ? linesOf(called, width, SIZE.what) : [], lines = linesOf(it.name, boxWidth - 28, TITLE), own = ownOf(it, boxWidth - 28);
  const sized = (rows: Beside[]) => rows.map(row => { const text = linesOf(row.end.name, side, NAME), own = ownOf(row.end, side); return { ...row, lines: text, own, height: text.length * NAME_LINE + own.length * SIZE.whatLine }; });
  const [l, r] = [sized(into.map(drawn => ({ end: drawn.from, line: drawn }))), sized(out)], roomOf = (row: { height: number }) => Math.max(56, row.height + 12), tall = (rows: { height: number }[]) => rows.reduce((sum, row) => sum + roomOf(row), 0);
  const height = Math.max(92, lines.length * TITLE_LINE + own.length * SIZE.whatLine + 40, tall(l), tall(r));
  const set = (rows: ReturnType<typeof sized>): Row[] => { let top = (height - tall(rows)) / 2; return rows.map(row => { const high = roomOf(row), y = top + high / 2; top += high; return { ...row, y }; }); };
  return { height, left: side, box: { x, width: boxWidth, top: 0, height, lines, own }, right: x + boxWidth + line + 24, into: set(l), out: set(r) };
}

const SAY = 17, SAY_LINE = 26, SAY_ABOVE = 16, SAY_MORE = 40;
/** How many of these sentences to show below each other: all of them where they fit, otherwise as many as leave room to say how many more there are, and in any case `least`. One alone is not held back, for to say so takes the room it would have taken. */
export function fitting(says: readonly string[], width: number, high: number, least: number): number {
  let down = 0;
  const ends = says.map(say => down += SAY_ABOVE + linesOf(say, width, SAY).length * SAY_LINE), count = down <= high ? says.length : Math.max(least, ends.filter(end => end <= high - SAY_MORE).length);
  return says.length - count > 1 ? count : says.length;
}

/** A share as a few cells to count, in three rows. Tens where that is exact, twenties otherwise; the number itself stands beside it. Only none looks like none, and only all like all. */
export function cellsOf(percent: number): { cells: number; full: number; across: number } {
  const cells = percent % 10 === 0 ? 10 : 20;
  return { cells, full: percent <= 0 ? 0 : percent >= 100 ? cells : Math.min(cells - 1, Math.max(1, Math.round(percent / 100 * cells))), across: Math.ceil(cells / 3) };
}
