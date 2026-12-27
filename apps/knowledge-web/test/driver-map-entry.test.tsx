// The home page as somebody uses it, from the connection file on: played in a stand-in for a browser, with a service that answers by HTTP.
import { DEMO_SCOPE } from '@commerce/knowledge-contracts/v2/demo';
import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { demoLibrary } from '../src/driver-map/demo.ts';
import { Entry } from '../src/driver-map/Entry.tsx';
import { readHome } from '../src/driver-map/reads.ts';
import { fire, openPage, page, press, type Item } from './driver-map-samples/browser.ts';
import { ACCESS, refuse, service, type Asked } from './driver-map-samples/service.ts';

const HERE = `${ACCESS.service}/home.html?service`;
openPage(HERE);
const { createRoot } = await import('react-dom/client');

const demo = demoLibrary(), topic = (await readHome(demo, null)).topic, NAMED = `${topic.text} · 知库`;
/** Which token the service knows, and what it says before it answers. */
let known = 'one', before: (asked: Asked) => Promise<Response | null> | null = () => null, close = () => {};
const any = (asked: Asked) => new Headers(asked.init.headers).get('authorization') === `Bearer ${known}` ? before(asked) : refuse(401, 'UNAUTHORIZED');
globalThis.fetch = service(demo, { questions: any, map: any, rounds: any, claims: any, pages: any, 'read-page': any, sources: any, 'read-source': any }).send;
afterEach(() => { close(); known = 'one'; before = () => null; });

const file = (token: string) => JSON.stringify({ baseUrl: ACCESS.service, ...DEMO_SCOPE, token });
const rest = (ms: number) => new Promise(done => setTimeout(done, ms));
async function until(is: () => boolean, what: string) { for (let left = 300; !is(); left -= 1) { if (!left) assert.fail(`${what}: ${words()}`); await rest(10); } }
const all = (css: string): Item[] => page.querySelectorAll(css), words = () => all('.dm-main').map(part => part.textContent).join('|');
const button = (name: string): Item => all('button').find(item => item.textContent === name) ?? assert.fail(`no button ${name}: ${words()}`);
const buttons = () => all('.dm-main button').map(item => item.textContent);
const onMap = () => all('.dm-phone').length > 0;
/** The name of the tab follows what is drawn, a moment later. */
const tab = (name: string) => until(() => page.title === name, `the tab says ${page.title}, not ${name}`);
function begin(hash = '') {
  openPage(HERE + hash);
  page.title = '知库'; page.focused = null;
  const root = page.createElement('div'), react = (page.body.appendChild(root), createRoot(root as unknown as HTMLElement));
  react.render(<Entry search={location.search} here={location.origin} saved={{}} />);
  close = () => { close = () => {}; react.unmount(); page.body.removeChild(root); };
  return until(() => all('input').length > 0, 'the way in');
}
/** Presses the button and picks this file. */
async function choose(text: string) {
  press(button('选连接文件'));
  const field = all('input').find(item => item.type === 'file')!;
  field.files = [{ text: async () => text }];
  fire(field, 'change');
  await rest(20);
}

test('an address with a topic of another library: the first topic of this one, or another connection file', async () => {
  const theirs = '#topic=theirs&at=2026-01-31T10%3A10%3A00%2B08%3A00&list=pages&page=theirs';
  await begin(theirs);
  await choose(file('one'));
  await until(() => words() === '题找不到了去第一道题选连接文件', 'two ways on');
  press(button('去第一道题'));
  await until(onMap, 'the first topic');
  assert.equal(location.hash, '', 'and nothing of the other library is left in the address');
  await tab(NAMED);
  await until(() => page.activeElement !== page.body, 'the focus');
  close();
  // Each of the three ways in leads there too.
  for (const [name, there] of [['题', onMap], ['页', () => all('.dm-entry').length > 0], ['原件', () => all('.dm-entry').length > 0]] as const) {
    await begin(theirs);
    await choose(file('one'));
    await until(() => words().includes('题找不到了'), name);
    press(all('.dm-nav button').find(item => item.textContent === name)!);
    await until(there, name);
    assert.doesNotMatch(location.hash, /theirs/);
    close();
  }
});

test('a wrong file after the token has run out: only what is wrong with it is said, and the tab no longer names the topic of the page that is gone', async () => {
  await begin();
  await choose('nonsense');
  await until(() => words() === '知库这不是连接文件选连接文件', 'what is wrong with the file');
  await choose(file('one'));
  await until(onMap, 'the home page');
  await tab(NAMED);
  known = 'two';
  press(button('页'));
  const said = (only: string) => until(() => all('.dm-main .dm-kind').map(item => item.textContent).join('|') === only, only);
  await said('连接过期了，页没读到选连接文件');
  await choose('nonsense');
  await said('这不是连接文件选连接文件');
  assert.equal(page.title, NAMED, 'the page is still there');
  // One that is well formed and opens nothing.
  await choose(file('three'));
  await until(() => words() === '知库这份连接文件进不去选连接文件', 'not let in');
  await tab('知库');
  await choose(file('two'));
  await until(() => all('.dm-entry').length > 0, 'the list that was open');
  await tab(NAMED);
});

test('after reading again the focus goes to what came, unless the reader has pressed somewhere meanwhile, be it on nothing', async () => {
  for (const blank of [false, true]) {
    let broken = true, answer = () => {};
    // The map comes when the test lets it, not after so many milliseconds.
    const allowed = new Promise<void>(done => { answer = done; });
    before = async ({ port }) => { if (port !== 'map') return null; if (broken) return refuse(500, 'INTERNAL_ERROR'); await allowed; return null; };
    await begin();
    await choose(file('one'));
    await until(() => buttons().includes('再读一次'), 'the map did not come');
    // Choosing the file looks after the focus as well.
    await rest(150);
    broken = false;
    press(button('再读一次'));
    await until(() => words().startsWith('正在读题'), 'being read');
    if (blank) press(all('.dm-main')[0]!); else await until(() => page.activeElement.textContent === '正在读题', 'the focus on what says so');
    answer();
    await until(onMap, 'the map');
    await rest(200);
    // By name: to show how two parts of the page differ would take all of the page.
    if (blank) assert.equal(page.activeElement.nodeName, 'BODY'); else assert.ok(page.activeElement.closest('.dm'), 'the focus is on the page');
    close();
  }
});
