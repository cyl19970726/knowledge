import type { z } from 'zod';
import type { ConfidenceSchema, Rules } from './schema.js';

export type Confidence = z.infer<typeof ConfidenceSchema>;
/** What a program has counted about one claim. Forecasts and views get no confidence, so they never come here. */
export interface Backing {
  /** Independent sources that lead back to an original. Untraceable ones are left out: they add at most one to `independent` and lift nothing to medium. */
  traced: number;
  /** How many of those are the original document or the data itself. */
  firstHand: number;
  /** Unresolved opposition. `noted` does not say how it counted, so it is shown and moves nothing. */
  opposition: 'none' | 'noted' | 'weighty';
  /** Two sides whose interests are opposed say the same. */
  rivalsAgree: boolean;
  expired: boolean;
  searchedAgainst: boolean;
  /** For an explanation: the confidence of each claim in `because`, null for a forecast or a view. Empty for every other kind. */
  leansOn: readonly (Confidence | null)[];
}
const LEVELS: readonly Confidence[] = ['low', 'medium', 'high'];

/**
 * The table first, then at most one step down for weighty opposition and one step up from low when rivals agree.
 * An explanation is never surer than the weakest claim it leans on, and a claim that carries no confidence counts as low.
 */
export function confidenceOf(backing: Backing, rules: Rules['confidence']): Confidence {
  const { medium, high } = rules;
  const base = backing.traced >= high.minIndependent && backing.firstHand >= high.minFirstHand && !backing.expired && backing.searchedAgainst ? 2
    : backing.traced >= medium.minIndependent || backing.firstHand >= medium.orFirstHand ? 1 : 0;
  const step = (backing.opposition === 'weighty' ? -1 : 0) + (backing.rivalsAgree && base === 0 ? 1 : 0);
  const weakest = Math.min(...backing.leansOn.map(level => LEVELS.indexOf(level ?? 'low')), LEVELS.length - 1);
  return LEVELS[Math.min(weakest, Math.max(0, base + step))]!;
}
