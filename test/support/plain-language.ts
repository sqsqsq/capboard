// 说明书 5.12 节的用语。数据中的名字和用户填的字先从可见文字中排除。
export const oldWords = /人力池|待确认池|[^缓]池管理|承接|意向|接纳|待(?:分配|上车|发布|设计|开发|测试|纳入|批|确认)|发车报告|事务|仅跟踪|跟踪中|能上|预计延期|依据不完整|预计至少|还剩|还空|满额|超载|硬派|并行任务|并行占用|缓冲|截止侧|前置|试算|窗口|待定席位|改剩余天数|全量测试分摊|入池|离池|占池|建池|改池|纳入|退回(?!产品补充|来了)|按人数(?!算)|按成员|不限|没有产能|每天产能|产能 0|看人力|池/g;

export function oldWordMatches(text: string): string[] {
  return [...new Set([...text.matchAll(oldWords)].map(([word]) => word))];
}

export function withoutUserText(text: string, values: readonly string[]): string {
  return [...new Set(values)].filter(Boolean).sort((a, b) => b.length - a.length).reduce((body, name) => body.split(name).join(''), text);
}
