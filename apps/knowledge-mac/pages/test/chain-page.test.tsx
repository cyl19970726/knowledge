// The second page of a topic: how its claims hang together, and what only comes out of several sources at once.
import assert from 'node:assert/strict';
import test from 'node:test';
import type { Library } from '../src/library.ts';
import { topicsIn } from '../src/reads.ts';
import { sampleLibrary } from '../src/sample/index.ts';
import { all, App, called, fails, key, lost, one, press, sample, seen, show, text } from './samples/window.tsx';

const whole = sampleLibrary(), [harbour] = topicsIn(await whole.questions()), chain = (await whole.chain({ questionId: harbour!.id }))!;
const turn = (more: Partial<Library> = {}) => show(<App library={sample(more)} seen={seen} />).then(() => press(called('图谱', '.views button'))), heads = () => all('.because h4').map(item => item.textContent);

test('one turns to it from the front, and back', async () => {
  await show(<App library={sample()} seen={seen} />); assert.deepEqual(all('.views button').map(item => [item.textContent, item.getAttribute('aria-current')]), [['头版', 'page'], ['图谱', null]]);
  await press(called('图谱', '.views button')); assert.equal(text('.page h1'), '是不是天气真的在拦着青石港的渡船？'); assert.equal(one('.views [aria-current]').textContent, '图谱');
  assert.deepEqual(all('.link-in').map(item => item.getAttribute('aria-label')), chain.things.map(({ name }) => name)); assert.equal(all('.stroke').length, chain.lines.length);
  assert.equal(text('.joined h2'), '接起来才看得出的三句'); assert.match(text('.joined li'), /^天气只让船晚开，停下的多是没人修青石港航运处、石桥码头、港务审计组$/);
  await press(called('头版', '.views button')); assert.match(text('.page h1'), /^天气在拦/); assert.equal(all('.link-in').length, 0);
  await key('[', { metaKey: true }); assert.equal(all('.link-in').length, 9);
});
test('a step that no source says outright looks another way than one that does, and says so', async () => {
  await turn(); assert.equal(all('.stroke[data-inferred]').length, 2); assert.equal(all('.stroke[data-direction="holds_back"]').length, 2);
  await press(called('分批放船，拦着船按点开', '.stroke')); assert.equal(text('.because h2'), '凭什么这么连'); assert.equal(text('.because h3'), '分批放船，拦着船按点开'); assert.equal(text('.because .grade'), '没有哪份直说，是合起来推的'); assert.match(text('.because .claims'), /^浪高过 1.5 米的日子/);
  assert.equal(all('.stroke[data-picked]').length, 1);
  await press(called('雾散得晚，推着头班等雾', '.stroke')); assert.equal(text('.because .grade'), '有原件直说'); assert.equal(all('.because .claims .sentence').length, 2);
  await key('Escape'); assert.equal(all('.because').length, 0); assert.equal(all('.link-in').length, 9);
});
test('a thing opens every sentence that tells of it, each once', async () => {
  await turn(); await press(called('头班等雾', '.link-in')); assert.equal(text('.because h2'), '说到它的'); assert.equal(text('.because .grade'), '北滩晚 2 小时'); assert.equal(one('.link-in[aria-pressed="true"]').getAttribute('aria-label'), '头班等雾');
  assert.deepEqual(all('.because .claims .sentence').map(item => item.textContent.slice(0, 4)), ['北滩渡口', '东湾渡口']);
});
test('what was put together says what it stands on, what was inferred, where to be careful, and when it falls', async () => {
  await turn(); await press(called('天气只让', '.joined .sentence')); assert.equal(text('.because h3'), '天气只让船晚开，停下的多是没人修'); assert.deepEqual(heads(), ['撑它的', '说反话的', '推出来的一步', '要当心', '什么情况算它倒']); assert.match(text('.because'), /因为天气停的比船坏的还多/); assert.equal(all('.because .claims .sentence').length, 3);
  // Nothing in this one goes beyond what its claims say, so nothing is said of that.
  await press(called('缺的不是船', '.joined .sentence')); assert.deepEqual(heads(), ['撑它的', '说反话的', '要当心', '什么情况算它倒']);
  await press(one('.because .origin .link')); assert.match(text('.tool.label'), /回到“图谱”/); assert.equal(all('.views').length, 0); await press(one('.tool.label')); assert.equal(all('.link-in').length, 9);
});
test('that there is none, that it did not come and that the library has no such thing are three things', async () => {
  await turn({ chain: async () => null }); assert.equal(text('.nothing'), '还没有把几份接起来'); assert.equal(all('.page .lost').length, 0);
  await turn({ chain: lost }); assert.match(text('.page .lost'), /^图谱没读到再读一次$/); assert.equal(all('.nothing').length, 0);
  await show(<App library={sample({ chain: fails('closed') })} seen={seen} />); assert.equal(all('.views').length, 0); assert.match(text('.page h1'), /^天气在拦/);
  // The names and the lines stand on their own; the sentences are among the claims.
  await turn({ claims: lost }); assert.equal(all('.link-in').length, 9); assert.match(text('.page .lost'), /^收下的判断没读到/); assert.equal(all('.joined').length, 0);
});
test('only one half of it may be there, and one that has to be put together anew says so', async () => {
  await turn({ chain: async () => ({ ...chain, sentences: [], needsReview: true }) }); assert.equal(all('.joined').length, 0); assert.equal(all('.stroke').length, 7); assert.equal(text('.under'), '要重看');
  await turn({ chain: async () => ({ ...chain, things: [], lines: [] }) }); assert.equal(all('.stroke').length + all('.link-in').length, 0); assert.equal(all('.joined li').length, 3); assert.equal(all('.under').length, 0);
});
test('a question split from a topic has no such page of its own', async () => {
  await show(<App library={sample()} seen={seen} />); await press(called('东湾退掉的早票', '.ask')); assert.equal(all('.views').length, 0); assert.match(text('.tool.label'), /回到/);
});
