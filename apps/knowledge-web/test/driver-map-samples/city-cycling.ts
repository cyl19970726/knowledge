// SYNTHETIC: all made up. Deliberately full, with many lines and three loops, to strain the layout.
import type { MapEdge, Weight } from '@commerce/knowledge-contracts/v2';
import type { Draft, Script } from './build.ts';

const line = (from: string, to: string, weight: Weight, text: string, direction: MapEdge['direction'] = 'pushes', sure = true): Draft => ({
  id: `${from}>${to}`, from, to, weight, text, direction, scope: '一座城', learned: '2026-11-01', supports: sure ? ['city#p1', 'club#p1'] : ['club#p1'],
});

export const cityCycling: Script = {
  topic: '骑车的人会不会变多',
  now: '2026-12-27',
  round: {
    startedAt: '2026-12-27', step: 'find', modelCalls: 31,
    changes: [
      { kind: 'question_added', text: '冬天还在骑的是哪些人？', why: '数字里冬天只少了一半，没有一句话解释另一半。', claim: null, pageRef: null, questionId: 'winter-riders' },
    ],
  },
  modelCallsPerDay: 100,
  sources: {
    city: ['某市数据', '2026-10-30', 'data', { p1: '有隔离带的路，骑车的人是没有的两倍。' }],
    club: ['骑行会', '2026-10-28', 'commentary', { p1: '大家不骑，头一个原因是怕。' }],
  },
  claims: [
    line('路安不安全', '骑车的人会不会变多', 3, '路安全了，人才敢骑。'),
    line('单车好不好借', '骑车的人会不会变多', 2, '出门就借得到，骑的人就多。'),
    line('天气', '骑车的人会不会变多', 1, '一下雨，骑的人就少。', 'holds_back'),
    line('坐车的价钱', '骑车的人会不会变多', 2, '坐车贵了，有人改骑车。', 'pushes', false),
    line('隔离带', '路安不安全', 3, '有隔离带，车冲不进来。'),
    line('路边停车', '路安不安全', 3, '路边停满车，把骑车的挤到路中间。', 'holds_back'),
    line('送餐的车', '路安不安全', 2, '送餐的车太快，别人不敢骑。', 'holds_back'),
    line('骑的人的声音', '隔离带', 3, '骑的人多了，要隔离带的声音就大。'),
    line('路安不安全', '骑的人的声音', 2, '敢骑的人多了，说话的人也多。'),
    line('修路的钱', '隔离带', 3, '隔离带要花钱，有钱才修得起来。'),
    line('修路的钱', '单车好不好借', 1, '有余钱，才添得起停车点。', 'pushes', false),
    line('店家', '路边停车', 3, '店家怕丢客人，舍不得停车位。'),
    line('店家', '修路的钱', 2, '店家尝到甜头，修路的钱就批得快。'),
    line('骑的人的声音', '店家', 1, '店家看见骑车的也进店，口气松了。'),
    line('单车好不好借', '坐车的价钱', 1, '借车的人多了，坐车的少了，票价又往上涨。', 'pushes', false),
    line('坐车的价钱', '单车好不好借', 2, '坐车贵了，借车的公司愿意多放车。'),
    line('坏车修得快不快', '单车好不好借', 3, '坏车堆着没人修，借到的多半骑不动。', 'holds_back'),
    line('油价', '坐车的价钱', 2, '油价涨，坐车就贵。'),
    line('油价', '修路的钱', 1, '油价高的那几年，修路的钱也批得多。', 'moves_together', false),
    line('夏天热', '天气', 1, '夏天越来越热，好天气更少了。'),
    line('坏车修得快不快', '坐车的价钱', 1, '先是坏车堆满街，后来坐车才涨价。', 'comes_before', false),
    line('骑行课', '路安不安全', 1, '上过课的人，出事少。', 'pushes', false),
  ],
  questions: [
    { id: 'winter-riders', text: '冬天还在骑的是哪些人？', about: '天气', learned: '2026-12-27',
      why: '数字里冬天只少了一半，没有一句话解释另一半。', from: 'empty_cell', impact: 2, state: 'waiting' },
  ],
};
