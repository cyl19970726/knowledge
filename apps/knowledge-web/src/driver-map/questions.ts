// The questions split from the topic, by lane. The order within a lane is for reading; it is not the order in which they go out.
import type { Question } from '@commerce/knowledge-contracts/v2';
import type { HomeData } from './types.ts';

export const LANES: Question['lane'][] = ['fix', 'person', 'self'];
/** Every question split from the topic, however deep. The space may hold other topics too. */
export function splitFrom(data: HomeData): Question[] {
  const under = new Set([data.topic.id]);
  for (let size = 0; size !== under.size;) { size = under.size; for (const question of data.questions) if (question.parent && under.has(question.parent)) under.add(question.id); }
  return data.questions.filter(question => question.id !== data.topic.id && under.has(question.id));
}
const RANK: Record<Question['state'], number> = { taken: 0, digesting: 1, waiting: 2, answered: 3, parked: 4 };
/**
 * Under way first, then the queue, then the answered and the set aside. In the queue the greater impact stands first, then whichever was asked first; they come listed that
 * way, and sorting keeps it. In what order they go out only the service knows: it lets the impacts take turns, and puts one that was out behind the others. So no row says which place it has.
 */
export const laneOf = (questions: Question[], lane: Question['lane']): Question[] => questions.filter(question => question.lane === lane)
  .sort((a, b) => RANK[a.state] - RANK[b.state] || b.impact - a.impact);
