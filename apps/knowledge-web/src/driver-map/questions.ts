// The questions split from the topic, by lane and in the order each lane is worked through.
import type { Question } from '@commerce/knowledge-contracts/v2';
import type { HomeData } from './types.ts';

export const LANES: Question['lane'][] = ['fix', 'person', 'self'];
/** Every question split from the topic, however deep. The space may hold other topics too. */
export function splitFrom(data: HomeData): Question[] {
  const under = new Set([data.now.question.id]);
  for (let size = 0; size !== under.size;) { size = under.size; for (const question of data.questions) if (question.parent && under.has(question.parent)) under.add(question.id); }
  return data.questions.filter(question => question.id !== data.now.question.id && under.has(question.id));
}
const worth = (question: Question) => question.uncertainty / question.costEstimate;
const RANK: Record<Question['state'], number> = { taken: 0, digesting: 1, waiting: 2, answered: 3, parked: 4 };
/**
 * Under way first, then the queue, then the answered and the set aside. The queue is in the order the service hands questions out: the
 * greater impact, then the greater uncertainty for its cost, then whichever was asked first. They come listed that way, and sorting keeps it.
 */
export const laneOf = (questions: Question[], lane: Question['lane']): Question[] => questions.filter(question => question.lane === lane)
  .sort((a, b) => RANK[a.state] - RANK[b.state] || b.impact - a.impact || worth(b) - worth(a));
