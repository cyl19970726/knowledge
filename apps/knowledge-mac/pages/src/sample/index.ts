// SYNTHETIC. A library held in memory, shown until the shell is told of a running service. It holds two topics: the harbour, which has an answer, and the
// contract's own rooftop gardens, which has none and where only two of the lines have been placed.
import { buildDriverMap, type Claim, type DriverMap, type FoundFor, type Question, type SourceLine, type Source } from '@commerce/knowledge-contracts/v2';
import { createDemo } from '@commerce/knowledge-contracts/v2/demo';
import { NotRead, type Library } from '../library.ts';
import { claimKey, under } from '../reads.ts';
import { harbour, LAST_LOOKED } from './harbour.ts';

const lineOf = ({ record: { ref }, title, features: { publisher, kind, publishedAt }, passages }: Source): SourceLine => ({ sourceRef: ref, title, publisher, kind, publishedAt, leaningClaims: new Set(passages.flatMap(passage => passage.leanedOnBy).map(claim => claim.id)).size });
/** Answers each read the way the service does. */
export function sampleLibrary(): Library {
  const demo = createDemo(), questions = [...harbour.questions, ...demo.questions], claims: Claim[] = [...harbour.claims, ...demo.claims], foundFor: FoundFor[] = [...harbour.foundFor, ...demo.foundFor], sources = [...harbour.sources, ...demo.sources];
  const known = (questionId: string) => { const question = questions.find(item => item.id === questionId); if (!question) throw new NotRead('missing', 'No such question'); return question; };
  // Nobody places a line under a question that was split from a topic.
  const mapUnder = (question: Question): DriverMap => {
    const { asOf, round } = harbour.map, asked = new Set([question.id, ...under(questions, question.id).map(({ id }) => id)]);
    return buildDriverMap({ question, claims: claims.filter(claim => claim.state !== 'replaced'), questions, elsewhere: new Set(foundFor.filter(({ questionId }) => questionId !== null && !asked.has(questionId)).map(({ claim }) => claimKey(claim))), asOf, round, goBackTo: [], staleBasis: demo.rules.staleBasis });
  };
  return {
    synthetic: true,
    questions: async () => questions, claims: async () => ({ claims, foundFor }), sources: async () => sources.map(lineOf),
    map: async ({ questionId }) => questionId === harbour.topic.id ? harbour.map : questionId === demo.question.id ? demo.map : mapUnder(known(questionId)),
    // Of what changed each question is told what changed for that very one, and what changed for none.
    rounds: async ({ questionId }) => {
      const { rounds, unfinished } = known(questionId) && demo.questions.some(({ id }) => id === questionId) ? demo : { rounds: harbour.rounds, unfinished: { count: 0, items: [] } };
      return { rounds: rounds.map(round => ({ ...round, changes: round.changes.filter(change => change.questionId === null || change.questionId === questionId) })), unfinished };
    },
    readSource: async ({ sourceRef, passages }) => {
      const source = sources.find(({ record: { ref } }) => ref.objectId === sourceRef.objectId && ref.versionId === sourceRef.versionId);
      if (!source) throw new NotRead('missing', 'No such source');
      return passages ? { ...source, passages: source.passages.filter(passage => passages.includes(passage.id)) } : source;
    },
    conclusion: async ({ questionId }) => questionId === harbour.topic.id ? harbour.conclusion : null,
    chain: async ({ questionId }) => questionId === harbour.topic.id ? harbour.chain : null,
  };
}
export { LAST_LOOKED };
