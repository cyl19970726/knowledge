import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Claim } from '@commerce/knowledge-contracts/v2';
import { besideOf, type Note } from '../src/original.ts';

const note = (id: string, against = false): Note => ({ claim: { id, version: 'v1' } as Claim, against, arrow: undefined });
const passages = ['p1', 'p2', 'p3', 'p4', 'p5'].map(id => ({ id }));
const read = (notes: [string, Note[]][], asked: string | null = null) => [...besideOf(new Map(notes), passages, asked)].map(([id, { notes: own, here }]) => `${id} ${own.map(({ claim }) => claim.id).join(' ')}${here ? ' here' : ''}`);

test('a sentence from passages right after each other stands beside the first of them, and is said again further down', () => {
  assert.deepEqual(read([['p1', [note('a')]], ['p2', [note('a')]], ['p3', [note('a'), note('b')]], ['p5', [note('a')]]]), ['p1 a', 'p3 b', 'p5 a']);
  assert.deepEqual(read([['p1', [note('a')]], ['p2', [note('a', true)]]]), ['p1 a', 'p2 a'], 'for it and against it are two things to say');
});
test('whoever comes for the second of two such passages finds its sentence marked beside the first', () => {
  const notes: [string, Note[]][] = [['p1', [note('a')]], ['p2', [note('a'), note('b')]], ['p4', [note('c')]]];
  assert.deepEqual([read(notes, 'p2'), read(notes, 'p1'), read(notes, 'p3')], [['p1 a here', 'p2 b here', 'p4 c'], ['p1 a here', 'p2 b', 'p4 c'], ['p1 a', 'p2 b', 'p4 c']]);
});
