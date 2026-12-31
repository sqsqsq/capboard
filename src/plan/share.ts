// 几个组共用同一批人时，已经答应出去的人力能不能一起兑现。只算数，不认人名、任务和日子。
import type { Id } from './types.ts';

/** 一个人：还空着多少，各组在约定内最多用他多少 */
export interface Hand { id: Id; free: number; at: ReadonlyMap<Id, number> }
export interface Cover {
  /** 怎么排都兑现不了的合计 */
  lack: number;
  /** 争同一批人、兑现不全的几个组。缺口只有一份，哪几个组都要知道 */
  hit: Id[];
  /** 不管别的组，单看自己就缺多少 */
  solo: ReadonlyMap<Id, number>;
}

/**
 * 每人出的不超过空着的，给每个组的不超过约定内的，最多兑现多少（最大流）。
 * 逐组看、两两看都够，几个组放在一起也可能不够，所以要一起算。只替得了一个组的人先抵掉，剩下的才需要找来找去。
 * gave：要知道最后谁给了哪个组多少的才传。
 */
export const cover = (hands: readonly Hand[], want: ReadonlyMap<Id, number>, gave?: (id: Id, gid: Id, n: number) => void): Cover => {
  const left = new Map([...want].filter(([, n]) => n > 0)), solo = new Map(left), shared: { id: Id; free: number; at: Map<Id, number>; on: Map<Id, number> }[] = [];
  for (const h of hands) {
    const at = [...h.at].flatMap(([g, n]): [Id, number][] => (left.has(g) && Math.min(n, h.free) > 0 ? [[g, Math.min(n, h.free)]] : []));
    for (const [g, n] of at) solo.set(g, Math.max(0, solo.get(g)! - n));
    if (at.length === 1) {
      const [[g, n]] = at, need = left.get(g)!;
      left.set(g, Math.max(0, need - n));
      if (gave && need > 0) gave(h.id, g, Math.min(need, n));
    } else if (at.length) shared.push({ id: h.id, free: h.free, at: new Map(at), on: new Map() });
  }
  /** 从缺人的组往回找：谁还空着；没有空着的，就看谁在替别的组出力，别的组能不能换个人。找到就挪，找不到时 seen 是争人的几个组 */
  const seek = (g0: Id): { seen: Set<Id>; got: number } => {
    const from = new Map<Id, { p: (typeof shared)[number]; g: Id }>(), seen = new Set([g0]);
    for (const g of seen)
      for (const p of shared) {
        const room = p.at.has(g) ? p.at.get(g)! - (p.on.get(g) || 0) : 0;
        if (room <= 0) continue;
        if (p.free <= 0) {
          for (const [h, n] of p.on) if (n > 0 && !seen.has(h)) {
            seen.add(h);
            from.set(h, { p, g });
          }
          continue;
        }
        const path = [{ p, g, room }];
        for (let at = g; at !== g0;) {
          const k = from.get(at)!;
          path.push({ p: k.p, g: k.g, room: Math.min(k.p.at.get(k.g)! - (k.p.on.get(k.g) || 0), k.p.on.get(at)!) });
          at = k.g;
        }
        const got = Math.min(left.get(g0)!, p.free, ...path.map(k => k.room));
        p.free -= got;
        path.forEach((k, i) => {
          k.p.on.set(k.g, (k.p.on.get(k.g) || 0) + got);
          if (i) k.p.on.set(path[i - 1].g, k.p.on.get(path[i - 1].g)! - got);
        });
        left.set(g0, left.get(g0)! - got);
        return { seen, got };
      }
    return { seen, got: 0 };
  };
  for (const g of left.keys()) while (left.get(g)! > 0 && seek(g).got > 0);
  if (gave) for (const { id, on } of shared) for (const [g, n] of on) if (n > 0) gave(id, g, n);
  const hit = new Set<Id>();
  let lack = 0;
  for (const [g, n] of left) if (n > 0) {
    lack += n;
    for (const h of seek(g).seen) hit.add(h);
  }
  return { lack, hit: [...hit], solo };
};
