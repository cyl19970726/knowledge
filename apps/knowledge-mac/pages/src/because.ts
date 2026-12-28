// What the panel on the right says of one claim: what it stands on, what speaks against it, how it was put before, and what nobody knows yet.
import type { Cite, Claim, Question } from '@commerce/knowledge-contracts/v2';
import { arrowFor, endOf, openUnder } from './front.ts';
import { leansOf, type Lean } from './leans.ts';
import { claimAt, claimKey, type TopicData } from './reads.ts';
import { wholeName } from './words.ts';

/** What the panel is open on. `id` is the key of a claim. */
export type Panel = { kind: 'claim'; id: string } | { kind: 'answer' } | { kind: 'fresh' }
  /** The lines a drawing had no room for, and those that hang nowhere. */ | { kind: 'lines'; of: string; ids: string[] } | { kind: 'loose' }
  /** Everything a column of the conclusion names. `ids` are the keys of its claims. */ | { kind: 'column'; of: string; ids: string[] }
  /** The claims of no topic. */ | { kind: 'astray' }
  /** One thing on the chain, and one step between two of them. By name: whenever it is put together anew the ids are given out anew. */ | { kind: 'link'; name: string } | { kind: 'step'; from: string; to: string };
export type ClaimPanel = { claim: Claim; /** Short, where a line on the map says it short; otherwise the sentence itself. */ title: string; /** The sentence, where the title is not it. */ text: string | null; supports: Cite[]; opposes: Cite[]; /** The claims an explanation or a forecast leans on. */ leans: Lean[]; before: Claim | undefined; asks: Question[] };

export function claimPanel(data: TopicData, id: string): ClaimPanel | undefined {
  const claim = claimAt(data.versions, id);
  if (!claim) return undefined;
  const arrow = arrowFor(data, claim), from = arrow && data.things.get(arrow.from), to = arrow && data.things.get(arrow.to), short = arrow?.what && from && to ? `${from.name}，${wholeName(endOf(to))}${arrow.what}` : null;
  const ends = new Set([claim.drives?.from.name, claim.drives?.to.name, to?.spot ? to.spot.called : to?.name].filter(name => typeof name === 'string'));
  return {
    claim, title: short ?? claim.text, text: short && claim.text, supports: claim.view ? [claim.view.saidIn, ...claim.supports.filter(cite => cite.passage !== claim.view!.saidIn.passage || cite.sourceRef.objectId !== claim.view!.saidIn.sourceRef.objectId)] : claim.supports, opposes: claim.opposes,
    leans: leansOf(data.versions, claim.because), before: claim.replaces ? data.versions.find(old => claimKey(old) === claimKey(claim.replaces!.claim)) : undefined,
    // What this very claim left open, then what is asked about either of its ends. The topic is an end of many, so it does not count.
    asks: openUnder(data).filter(question => question.cameFrom?.claim.id === claim.id || question.about.some(end => ends.has(end.name) && !data.question?.about.some(about => about.name === end.name))),
  };
}
