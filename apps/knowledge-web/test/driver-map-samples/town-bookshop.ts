// SYNTHETIC: all made up. A different field, drawn the same way.
import { claimRef, type Script } from './build.ts';

const topic = '小镇旧书店往哪走';
export const townBookshop: Script = {
  topic,
  now: '2026-12-27',
  round: {
    startedAt: '2026-12-27', step: 'next', modelCalls: 23,
    changes: [
      { kind: 'claim_added', text: '坐得住的人，慢慢都成了老顾客。', why: '这个月的流水有了数字。', claim: claimRef('sit-regular'), pageRef: null, questionId: null },
      { kind: 'claim_added', text: '顾客写的书单，就是下一批要进的书。', why: '照书单进的两批，卖出去的多一倍。', claim: claimRef('list-pick'), pageRef: null, questionId: null },
      { kind: 'question_added', text: '下雨天进来的是哪些人？', why: '流水里下雨天反而高，没有一句话解释它。', claim: null, pageRef: null, questionId: 'rainy-visitors' },
    ],
  },
  modelCallsPerDay: 100,
  sources: {
    'till-1201': ['店里流水', '2026-12-01', 'data', { p1: '坐下来看过书的人，三成一个月里会再来。', p2: '站在橱窗前的人，一半没有推门。' }],
    'till-1220': ['店里流水', '2026-12-20', 'data', { p1: '照书单进的两批书，卖出去的多一倍。', p2: '一周开五天的时候，总有人来问明天开不开。' }],
    'note-1218': ['留言本', '2026-12-18', 'conversation', { p1: '能不能多进一点讲修东西的老书？', p2: '书摆得太高太乱，翻一会儿就走了。' }],
    'street-1101': ['街道通知', '2026-11-01', 'original_document', { p1: '临街的橱窗亮着，晚上才有人肯停下来。' }],
    'peer-1015': ['同行癸', '2026-10-15', 'commentary', { p1: '招牌做得太花，进来的人转一圈就走。', p2: '自己理一批旧书，要两天。' }],
  },
  claims: [
    { id: 'sit-topic', from: '坐不坐得住', to: topic, weight: 3, scope: '这家店', learned: '2026-10-20', text: '人坐得住，店才活得下去。', supports: ['till-1201#p1', 'note-1218#p2'] },
    { id: 'door-topic', from: '路人进不进门', to: topic, weight: 2, scope: '这家店', learned: '2026-11-03', text: '路人肯推门，才有新的顾客。', supports: ['street-1101#p1', 'till-1201#p2'] },
    { id: 'open-topic', from: '开门多久', to: topic, weight: 1, scope: '这家店', learned: '2026-10-20', text: '一周开五天，熟人不会扑空。', supports: ['till-1220#p2'] },
    { id: 'sign-topic', from: '招牌', to: topic, weight: 2, scope: '这家店', learned: '2026-10-10', text: '招牌越抢眼，店就越热闹。', supports: ['peer-1015#p1'] },
    { id: 'sign-door', from: '招牌', to: '路人进不进门', direction: 'holds_back', weight: 2, scope: '几家旧书店', learned: '2026-12-02', replaces: 'sign-topic', why: 'was_wrong', text: '招牌太花，看着不像书店，路人反而不进。', supports: ['peer-1015#p1', 'till-1201#p2'] },
    { id: 'window-door', from: '橱窗', to: '路人进不进门', weight: 3, scope: '这家店', learned: '2026-12-02', text: '橱窗亮着，路人就会停下来推门。', supports: ['till-1201#p2', 'street-1101#p1'] },
    { id: 'pick-sit', from: '选书', to: '坐不坐得住', weight: 3, scope: '这家店', learned: '2026-12-27', text: '书选得对，人才坐得住。', supports: ['till-1220#p1', 'note-1218#p2'] },
    { id: 'pick-window', from: '选书', to: '橱窗', weight: 2, scope: '这家店', learned: '2026-12-27', text: '好书摆出来，橱窗才有得看。', supports: ['till-1220#p1', 'till-1201#p2'] },
    { id: 'list-pick', from: '顾客写的书单', to: '选书', weight: 3, scope: '这家店', learned: '2026-12-27', text: '顾客写的书单，就是下一批要进的书。', supports: ['note-1218#p1', 'till-1220#p1'] },
    { id: 'regular-list', from: '老顾客', to: '顾客写的书单', weight: 2, scope: '这家店', learned: '2026-12-27', text: '老顾客越多，书单写得越满。', supports: ['till-1220#p2', 'note-1218#p1'] },
    { id: 'sit-regular', from: '坐不坐得住', to: '老顾客', weight: 3, scope: '这家店', learned: '2026-12-27', text: '坐得住的人，慢慢都成了老顾客。', supports: ['till-1201#p1', 'note-1218#p2'] },
    { id: 'regular-topic', from: '老顾客', to: topic, weight: 2, scope: '这家店', learned: '2026-11-20', text: '老顾客多，淡季也有人来。', supports: ['till-1201#p1', 'till-1220#p2'] },
    { id: 'sort-open', from: '理书的时间', to: '开门多久', direction: 'holds_back', weight: 3, scope: '这家店', learned: '2026-10-20', text: '一批书要理两天，拦着开门。', supports: ['peer-1015#p2', 'till-1220#p2'] },
    { id: 'lamp-sit', from: '换了新灯', to: '坐不坐得住', direction: 'comes_before', weight: 1, scope: '最近一个月', learned: '2026-12-10', text: '灯是上个月换的，坐得久的人是这个月多的。', supports: ['till-1220#p1'] },
    { id: 'sort-sit', from: '理书的时间', to: '坐不坐得住', direction: 'moves_together', weight: 1, scope: '这家店', learned: '2026-12-10', text: '理得久的那几架，也是坐的人最多的。', supports: ['peer-1015#p2'] },
  ],
  questions: [
    { id: 'rainy-visitors', text: '下雨天进来的是哪些人？', about: '路人进不进门', learned: '2026-12-27',
      why: '流水里下雨天反而高，没有一句话解释它。', from: 'unknown', impact: 2, state: 'taken' },
  ],
};
