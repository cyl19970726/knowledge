// What a sentence leans on, and whether that still says what it said. Whether it still holds is judged the way the library judges it, in the contract.
import { claimsToReview, latestSame, type Claim, type ClaimRef } from '@commerce/knowledge-contracts/v2';
import { claimKey, inForce } from './reads.ts';
import { many, tagsOf } from './words.ts';

export type Lean = { ref: ClaimRef; /** The wording that was leaned on, in the last version that says the same with more behind it. Undefined when the library no longer has it. */ claim: Claim | undefined; /** What it says by now, where that is another wording. Null when that did not come. */ now: Claim | null | undefined; /** Why it carries nothing any more. */ fell: 'changed' | 'withdrawn' | 'came_false' | 'shaken' | 'missing' | null };
/** What a claim says by now: the last wording that took its place. Undefined if none did, and null if that one did not come: whatever stood in between is not what it says now. */
export function nowOf(versions: readonly Claim[], claim: Claim): Claim | null | undefined {
  const passed = new Set([claimKey(claim)]);
  let at = claim;
  while (at.replacedBy) { const next = versions.find(other => claimKey(other) === claimKey(at.replacedBy!)); if (!next) return null; if (passed.has(claimKey(next))) break; passed.add(claimKey(next)); at = next; }
  return at === claim ? undefined : at;
}
const toReview = new WeakMap<readonly Claim[], ReadonlySet<string>>();
/** Whether something this claim leans on no longer holds, however far down. The library may not have marked it yet. */
export function isShaken(versions: readonly Claim[], claim: Claim): boolean {
  let known = toReview.get(versions);
  if (!known) toReview.set(versions, known = new Set(claimsToReview(versions).map(claimKey)));
  return known.has(claimKey(claim));
}
/** What is worth a mark: the state of a claim, and that something it leans on no longer holds where the library has not said so yet. */
export const marksOf = (versions: readonly Claim[], claim: Claim): string[] => [...tagsOf(claim), ...claim.state !== 'needs_review' && isShaken(versions, claim) ? ['要重看'] : []];
export function leanOf(versions: readonly Claim[], ref: ClaimRef): Lean {
  const claim = versions.find(other => claimKey(other) === claimKey(ref));
  // The claims are read apart from whatever leans on them, so only a later wording may have come.
  if (!claim) { const now = versions.find(other => other.id === ref.id && inForce(other)); return { ref, claim: undefined, now, fell: now ? 'changed' : 'missing' }; }
  const same = latestSame(ref, versions), fell = !same ? 'changed' : same.state === 'withdrawn' ? 'withdrawn' : same.state === 'came_false' ? 'came_false' : same.replacedBy ? 'changed' : isShaken(versions, same) ? 'shaken' : null;
  return { ref, claim: same ?? claim, now: nowOf(versions, same ?? claim), fell };
}
export const leansOf = (versions: readonly Claim[], refs: readonly ClaimRef[]): Lean[] => refs.map(ref => leanOf(versions, ref));
const FELL = [['changed', '后来改了'], ['withdrawn', '撤下了'], ['came_false', '没说中'], ['shaken', '要重看'], ['missing', '找不到了']] as const;
/** 靠的话里，一句后来改了，一句撤下了. Null when all of it holds. */
export function fellWord(leans: readonly Lean[]): string | null {
  const said = FELL.flatMap(([why, word]) => { const count = leans.filter(lean => lean.fell === why).length; return count ? [`${many(count, '句')}${word}`] : []; });
  return said.length ? `靠的话里，${said.join('，')}` : null;
}
