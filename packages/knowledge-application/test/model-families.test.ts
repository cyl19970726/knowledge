import test from 'node:test';
import assert from 'node:assert/strict';
import {areTwoFamilies,modelFamily} from '../src/index.ts';

test('two models are two only when both names are known',()=>{
  assert.deepEqual(['claude-haiku-5-5','Claude-Sonnet-5-6','claude-3-opus-20240229','us.anthropic.claude-fable-5-v1:0','claude-hiaku-5-5','haikus','',"synthetic-x"].map(modelFamily),
    ['haiku','sonnet','opus','fable',null,null,null,null]);
  assert.equal(areTwoFamilies('claude-haiku-5-5','claude-sonnet-5-6'),true);
  for(const [one,other] of [['claude-haiku-4-5','claude-haiku-5-5'],['claude-haiku-5-5','claude-sonet-5-6'],['claude-sonet-5-6','claude-haiku-5-5'],['synthetic-x','synthetic-y']])
    assert.equal(areTwoFamilies(one,other),false,`${one} / ${other}`);
});
