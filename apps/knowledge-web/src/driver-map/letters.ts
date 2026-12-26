// Finding a name without typing: names are filed under the first letter of their pinyin, as in a phone's contacts.
const byPinyin = new Intl.Collator('zh-Hans-CN-u-co-pinyin');
/** The first character, in pinyin order, of each letter that begins a syllable. */
const FIRST = [...'阿八嚓哒妸发旮哈讥咔垃妈拏噢妑七呥仨他穵夕丫帀'], LETTERS = [...'ABCDEFGHJKLMNOPQRSTWXYZ'];
export const byName = (a: string, b: string): number => byPinyin.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
/** Numbers and signs are filed under #. */
export function letterOf(name: string): string {
  const first = [...name.replace(/^[「『“"'（(《\s]+/, '')][0] ?? '';
  if (/[a-z]/i.test(first)) return first.toUpperCase();
  if (!/\p{Script=Han}/u.test(first)) return '#';
  const next = FIRST.findIndex(letter => byPinyin.compare(first, letter) < 0);
  return LETTERS[next < 0 ? LETTERS.length - 1 : Math.max(0, next - 1)];
}
