// The words the pages put around what the library says. They began as a copy of apps/knowledge-web/src/driver-map/words.ts.
import type { Claim, SourceLine, Unfinished } from '@commerce/knowledge-contracts/v2';
import type { Why } from './library.ts';

export const SURE = { low: '低', medium: '中', high: '高' } as const;
export const LEVEL = { low: 1, medium: 2, high: 3 } as const;
/** What a line does, said from the end it reaches. */
export const DOES = { holds_back: '拦着它', pushes: '推着它', moves_together: '一起动', comes_before: '先有它' } as const;
/** The same, said from the end it leaves. */
export const DOES_TO = { holds_back: '拦着', pushes: '推着', moves_together: '一起动', comes_before: '后来有' } as const;

/** A name where there is one line for it. One spot of several that read the same is told apart by its own name, if it has one. */
export const wholeName = ({ name, called }: { name: string; called?: string | null }): string => called ? `${name}（${called}）` : name;
/** What a line does, with whom it does it to. */
export const doesTo = (direction: keyof typeof DOES_TO, whom: string): string => direction === 'moves_together' ? `和${whom}一起动` : `${DOES_TO[direction]}${whom}`;

const DIGITS = '零一二三四五六七八九十';
/** 两句, 三道, 12 句. */
export const many = (count: number, of: string): string => count === 2 ? `两${of}` : count <= 10 ? `${DIGITS[count]}${of}` : `${count} ${of}`;
/** 有两句, 有 640 句: digits stand apart from the words before them. */
export const after = (words: string, count: number, of: string): string => `${words}${count > 10 ? ' ' : ''}${many(count, of)}`;
/** 还有两条. */
export const more = (count: number, of: string): string => after('还有', count, of);
/** Of claims that no topic has: none of them was found for any question, or some were, for one that hangs under no topic. */
export const astrayWord = (owned: boolean): string => owned ? '不在这几道题里' : '没归到哪道题';
/** Of what did not come: why it did not. That there is none is never said here. `some`: a part of it did come. */
export const lackWord = (why: Why, what: string, some = false): string => { const short = `${what}没读${some ? '全' : '到'}`; return { untold: `${what}没读全`, closed: `这个库还给不出${some ? '全部的' : ''}${what}`, missing: `${what}找不到了`, refused: `${what}不给看`, barred: `这份连接进不去，${short}`, expired: `连接过期了，${short}`, failed: short }[why]; };

/** Days are plain dates; moments may come in any zone and are read in Beijing time, whatever machine shows them. */
const dayOf = (date: string): string => (date.includes('T') ? new Date(Date.parse(date) + 8 * 3_600_000).toISOString() : date).slice(0, 10);
const parts = (date: string) => dayOf(date).split('-').map(Number) as [number, number, number];
export function dayWord(date: string, now: string): string {
  const [year, month, day] = parts(date);
  return `${year === parts(now)[0] ? '' : `${year} 年 `}${month} 月 ${day} 日`;
}
export const monthWord = (date: string | null): string => { if (date === null) return '没写哪天'; const [year, month] = parts(date); return `${year} 年 ${month} 月`; };
/** 两年前, once it is a year old. */
export function yearsAgo(date: string | null, now: string): string | null {
  if (date === null) return null;
  const [year, month] = parts(date), [thisYear, thisMonth] = parts(now), years = Math.floor((thisYear * 12 + thisMonth - year * 12 - month) / 12);
  return years < 1 ? null : `${many(years, '年')}前`;
}
export const writtenWord = (date: string | null, now: string): string => date === null ? '没写哪天' : `${yearsAgo(date, now) ?? dayWord(date, now)}写的`;

/** A view or a forecast is not something to be sure of. */
export const isGraded = (claim: Claim): boolean => claim.confidence !== null && !claim.view && !claim.forecast;
/** 把握低，只有 1 家说. If what it leans on has changed since, that is how sure it was. */
export const gradeWord = (claim: Claim, now: string, shaken: boolean): string => isGraded(claim) ? `${shaken ? '原来' : ''}把握${sureWord(claim, now)}` : sureWord(claim, now);
/** 低，只有 1 家说. A view or a forecast carries no such grade, so it says whose it is, or when it is due. */
export function sureWord(claim: Claim, now: string): string {
  if (claim.view) return `${claim.view.saidBy}的看法`;
  if (claim.forecast) return claim.times.due ? `预测，到 ${dayWord(claim.times.due, now)}看` : '预测';
  const said = claim.independent === 1 ? '只有 1 家说' : `${claim.independent} 家说`;
  return claim.confidence ? `${SURE[claim.confidence]}，${said}` : said;
}
/** Only what is worth a mark of its own. */
export function tagsOf(claim: Claim): string[] {
  const state = ({ contested: '有争', needs_review: '在重看', came_true: '说中了', came_false: '没说中', withdrawn: '撤下了' } as Partial<Record<Claim['state'], string>>)[claim.state];
  return [...claim.kind === 'view' ? ['看法'] : claim.kind === 'forecast' ? ['预测'] : [], ...state ? [state] : [], ...claim.state === 'replaced' || (claim.replacedBy && claim.state !== 'withdrawn') ? ['后来改了'] : []];
}
export const REPLACED = { was_wrong: '以前写错了', has_changed: '以前是这样', more_support: '以前依据少些', more_opposition: '以前没人反对', less_support: '以前依据多些' } as const;
/** Undefined is a source that could not be read, which may well have a name. */
export const sourceName = (source: Pick<SourceLine, 'title' | 'publisher'> | undefined): string => source ? source.title ?? source.publisher ?? '没写名字的原件' : '这份没读到';
const LEFT = [['running', '正在读'], ['queued', '还没轮到'], ['failed', '没读成']] as const;
export const leftWord = (state: Unfinished['items'][number]['state']): string => LEFT.find(([of]) => of === state)![1];
/** 正在读一份，两份还没轮到. The library names the first hundred; of the others it only says how many there are. */
export function unfinishedWord({ count, items }: Unfinished): string | null {
  const said = LEFT.flatMap(([state, word]) => { const some = items.filter(item => item.state === state).length; return some ? [state === 'running' ? after(word, some, '份') : `${many(some, '份')}${word}`] : []; }), others = count - items.length;
  return count ? [...said, ...others > 0 ? [`另有 ${others} 份没读完`] : []].join('，') : null;
}
export const passageNo = (passage: string): string => passage.replace(/^p/, '');

const segmenter = new Intl.Segmenter('zh', { granularity: 'word' });
/** 一处, 两家, 三个: a number and the one sign after it that says of what. */
const COUNTS = /(?:^|\d\s?[–—~～-])[\d.,]+[百千万亿兆]*$|^[〇零一二两三四五六七八九十百千万亿]+$/, ONE_SIGN = /^\p{Script=Han}$/u;
/** 16,313 MW and 7–10: the unit behind a number, and the second number of two with a dash between them. */
const UNIT = /^[A-Za-z]{1,3}$/, TO = /\d\s?[–—~～-]$/;
const goesOn = (sign: string, before: string): boolean => UNIT.test(sign) && /\d\s?$/.test(before) || /^\d/.test(sign) && TO.test(before) || ONE_SIGN.test(sign) && COUNTS.test(before.trimEnd()) || sign === '月' && /[\d〇零一二两三四五六七八九十]\s*个$/u.test(before);
/** What begins with one of these goes on after it. */
const OPENS = /[（(《〈“‘「『【[]$/;
/** Chinese has no spaces, so a line can break inside a word. These are the pieces to keep whole; what follows a word stays with it, what opens a bracket with what is in it, and a number with what it counts. */
export const wordsIn = (text: string): string[] => [...segmenter.segment(text)].reduce<string[]>((pieces, { segment, isWordLike }) => !pieces.length || (isWordLike || OPENS.test(segment)) && !OPENS.test(pieces.at(-1)!) && !goesOn(segment, pieces.at(-1)!) ? [...pieces, segment] : [...pieces.slice(0, -1), pieces.at(-1)! + segment], []);

const TENTHS = '一二三四五六七八九';
/**
 * A sentence around the share it states, so that the number is shown large where it stands and not a second time: [before, number, after], in the words of the sentence. Null when it does not state it, or states it right behind a bracket.
 * What only parts the number from the rest is left out, for the number has a line of its own.
 */
export function aroundShare(text: string, percent: number): [string, string, string] | null {
  const tenth = percent > 0 && percent < 100 && percent % 10 === 0 ? TENTHS[percent / 10 - 1] : undefined;
  // 5 成员国 are five members and 3 成本项 three costs, not shares; and where the share stands with its sign as well, that is where it is.
  const tenths = () => tenth ? new RegExp(`(?<![${TENTHS}十两几\\d.,]\\s*)(?:${tenth}|${percent / 10})\\s*成(?![${TENTHS}半\\d员]|本(?!地))`, 'u').exec(text) : null;
  const found = new RegExp(`(?<![\\d.,])${String(percent).replace('.', '\\.')}\\s*[%％]`, 'u').exec(text) ?? tenths();
  // A bracket or a quotation that holds the number would be torn apart.
  if (!found || OPENS.test(text.slice(0, found.index).trimEnd())) return null;
  return [text.slice(0, found.index).replace(/[\s，、：；]+$/u, ''), found[0].replace(/\s+/gu, ''), text.slice(found.index + found[0].length).replace(/^[\s，、：；。]+/u, '')];
}
