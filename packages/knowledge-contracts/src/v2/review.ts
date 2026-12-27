import type { Claim, ClaimRef } from './schema.js';

type Judged = Pick<Claim, 'id' | 'version' | 'state' | 'because' | 'replacedBy' | 'replacedWhy'>;
const keyOf = ({ id, version }: ClaimRef) => `${id}/${version}`;
const byKey = <T extends Judged>(claims: readonly T[]) => new Map(claims.map(claim => [keyOf(claim), claim]));
function follow<T extends Judged>(ref: ClaimRef, versions: ReadonlyMap<string, T>): T | null {
  const passed = new Set<string>();
  for (let at = versions.get(keyOf(ref)); at; at = versions.get(keyOf(at.replacedBy!))) {
    // A forecast that came true stays so when a new version takes its place.
    if ((at.state !== 'replaced' && at.state !== 'came_true') || at.replacedWhy !== 'more_support' || !at.replacedBy || passed.has(keyOf(at))) return at;
    passed.add(keyOf(at));
  }
  return null;
}

/** The version that decides whether this one still holds: the last one reached through `more_support`, however many lie between. Null when `claims` lacks it. */
export const latestSame = <T extends Judged>(ref: ClaimRef, claims: readonly T[]): T | null => follow(ref, byKey(claims));

/**
 * Every claim in force that must become `needs_review` because something it leans on no longer holds, or itself has to be looked at again
 * for that reason, all the way up. Something holds no longer when its latest version that says the same was replaced, withdrawn or
 * came false, or when it came true and was put right since.
 * Pass every version, the replaced ones too: a version that is missing counts as one that does not hold.
 */
export function claimsToReview(claims: readonly Judged[]): ClaimRef[] {
  const versions = byKey(claims), review = new Set<string>();
  const leaning = claims.filter(claim => claim.state === 'standing' || claim.state === 'contested' || claim.state === 'needs_review')
    .map(claim => ({ key: keyOf(claim), claim, on: claim.because.map(ref => follow(ref, versions)) }));
  const fell = (item: Judged | null) => !item || item.state === 'replaced' || item.state === 'withdrawn' || item.state === 'came_false' || (item.state === 'came_true' && !!item.replacedBy) || review.has(keyOf(item));
  // Only ever adds, so claims that lean on each other in a ring end it too.
  for (let before = -1; before !== review.size;) {
    before = review.size;
    for (const { key, on } of leaning) if (on.some(fell)) review.add(key);
  }
  return leaning.filter(({ key }) => review.has(key)).map(({ claim }) => ({ id: claim.id, version: claim.version }));
}
