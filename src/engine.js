// FGO 羁绊最大化计算引擎
// 规则：
//  常规：队伍共 6 格 = 自己的从者 5 人 + 助战 1 人（助战占用 6 格中的 1 格）
//  少数情况可“不借助战”：自己的从者直接上 6 人（无助战 +4%）
//  助战携带礼装：全队型效果作用于我方全队；带“助战时增加 X%”的礼装按助战数值计算
//  冠位从者（有冠位从者 + 戴冠战）：可装备 2 张礼装（同一从者两槽不可同名）；助战推荐冠位从者（也带 2 张）
//  职阶限定：空位/冠位/助战推荐只从限定职阶里选
//  最终羁绊 = 基础羁绊 × (1 + 百分比合计) + 固定值合计
//  百分比来源：前卫 3 格各 +20%（含助战占位）、助战放前卫时自己全队 +4%、
//             自己羁绊15从者“梦火的引导”各 +25%（助战不提供）、
//             礼装（全队型对所有/符合特性者生效，自身型仅装备者生效）、助战礼装
//  固定值来源：礼装 AddCount（如英灵肖像 +50）

import parserPkg from '../shared/parser.cjs';

const { condMatches } = parserPkg;

export const OWN_TEAM_SIZE = 5; // 常规：6 格中助战占 1 格，自己 5 人
export const MAX_OWN_TEAM_SIZE = 6; // 不借助战时的自己从者上限
export const FRONT_SIZE = 3;
export const FRONT_BONUS = 0.2;
export const SUPPORT_FRONT_BONUS = 0.04;

function combinations(arr, k) {
  const out = [];
  const cur = [];
  const rec = (start) => {
    if (cur.length === k) {
      out.push(cur.slice());
      return;
    }
    for (let i = start; i < arr.length; i++) {
      cur.push(arr[i]);
      rec(i + 1);
      cur.pop();
    }
  };
  rec(0);
  return out;
}

/** 根据“我的礼装”库存构建可用礼装效果类型（同效果合并容量） */
export function buildEquipTypes(equips, inventory) {
  const equipById = new Map((equips || []).map((e) => [e.id, e]));
  const typeMap = new Map();
  for (const key of Object.keys(inventory || {})) {
    const inv = inventory[key];
    if (!inv || !inv.owned) continue;
    const count = Math.max(0, Math.min(MAX_OWN_TEAM_SIZE, Math.floor(Number(inv.count) || 0)));
    if (count <= 0) continue;
    const eq = equipById.get(Number(key));
    if (!eq || eq.limited) continue;
    const lb = eq.hasLb ? !!inv.lb : false;
    const st = lb && eq.hasLb ? eq.max : eq.base;
    if ((!st.rate && !st.add) || st.limited) continue;
    const typeKey = `${st.rate}|${st.add}|${st.target}|${JSON.stringify(st.cond)}`;
    let t = typeMap.get(typeKey);
    if (!t) {
      t = {
        key: typeKey,
        rate: st.rate,
        add: st.add,
        target: st.target,
        cond: st.cond,
        capacity: 0,
        instances: [],
      };
      typeMap.set(typeKey, t);
    }
    const label = eq.name + (eq.hasLb ? (lb ? '（满破）' : '（未满破）') : '');
    for (let k = 0; k < count; k++) {
      t.capacity += 1;
      t.instances.push({ equipId: eq.id, name: eq.name, lb, label, cost: eq.cost || 0 });
    }
  }
  return [...typeMap.values()];
}

/**
 * 求解礼装槽位最优分配（最大化 Σ weights[i] × (base×rateEq + addEq)）
 * 支持每名从者 1~2 个槽（戴冠战冠位从者 2 槽）；同一从者两槽不可装备同名礼装
 */
function solveEquipAssignment({ team, weights, types, baseBond, traitsOf, slotsPerOwner, costBudget = Infinity }) {
  const n = team.length;
  const typeInfos = types.map((t, idx) => {
    if (t.target === 'self') {
      const selfGains = team.map((s, i) => {
        const w = weights[i];
        if (!w) return 0;
        if (!condMatches(t.cond, traitsOf(s))) return 0;
        return w * (baseBond * t.rate + t.add);
      });
      const maxGain = Math.max(0, ...selfGains);
      return { ...t, idx, isSelf: true, selfGains, maxGain, pfGain: 0 };
    }
    let sumW = 0;
    for (let i = 0; i < n; i++) {
      if (condMatches(t.cond, traitsOf(team[i]))) sumW += weights[i];
    }
    const pfGain = sumW * (baseBond * t.rate + t.add);
    return { ...t, idx, isSelf: false, selfGains: null, maxGain: pfGain, pfGain };
  });

  const pfList = typeInfos.filter((t) => !t.isSelf && t.pfGain > 0).sort((a, b) => b.pfGain - a.pfGain);
  const selfList = typeInfos.filter((t) => t.isSelf && t.maxGain > 0).sort((a, b) => b.maxGain - a.maxGain);

  // 槽列表：按 owner 展开（同一从者的多槽连续）
  const slots = [];
  for (let i = 0; i < n; i++) {
    const k = slotsPerOwner && slotsPerOwner[i] > 1 ? 2 : 1;
    for (let j = 0; j < k; j++) slots.push(i);
  }
  const total = slots.length;

  // 上界：按容量展开的最大单槽增益排序取前 r 之和（忽略已消耗，仍是上界）
  const marg = [];
  for (const t of typeInfos) {
    for (let k = 0; k < t.capacity; k++) marg.push(t.maxGain);
  }
  marg.sort((a, b) => b - a);
  const prefix = [0];
  for (const v of marg) prefix.push(prefix[prefix.length - 1] + v);

  const consumed = typeInfos.map((t) => new Array(t.instances.length).fill(false));
  const usedNames = Array.from({ length: n }, () => new Set());
  const curAssign = new Array(total).fill(null);
  let best = 0;
  let bestAssign = new Array(total).fill(null);
  let nodes = 0;
  const NODE_LIMIT = 4000000;

  function pickInstance(ti, owner, remainingCost) {
    const t = typeInfos[ti];
    const costLimited = Number.isFinite(costBudget);
    let bestK = -1;
    for (let k = 0; k < t.instances.length; k++) {
      if (consumed[ti][k]) continue;
      const inst = t.instances[k];
      if (usedNames[owner].has(inst.name)) continue;
      const c = inst.cost || 0;
      if (costLimited && c > remainingCost) continue;
      if (!costLimited) return k; // 不限 cost：取首个可用实例
      if (bestK < 0 || c < (t.instances[bestK].cost || 0)) bestK = k; // 限 cost：取最低 cost 实例
    }
    return costLimited ? bestK : -1;
  }

  function dfs(slotIdx, pfMin, cur, spentCost) {
    nodes += 1;
    if (nodes > NODE_LIMIT) return;
    const remaining = total - slotIdx;
    if (remaining === 0) {
      if (cur > best + 1e-9) {
        best = cur;
        bestAssign = curAssign.slice();
      }
      return;
    }
    const ub = prefix[Math.min(remaining, prefix.length - 1)] || 0;
    if (cur + ub <= best + 1e-9) return;
    const owner = slots[slotIdx];
    const remainCost = Number.isFinite(costBudget) ? costBudget - spentCost : Infinity;

    // ptFull 型：按类型索引非递减选取，避免槽间排列重复
    for (let p = pfMin; p < pfList.length; p++) {
      const t = pfList[p];
      const k = pickInstance(t.idx, owner, remainCost);
      if (k < 0) continue;
      const c = t.instances[k].cost || 0;
      consumed[t.idx][k] = true;
      usedNames[owner].add(t.instances[k].name);
      curAssign[slotIdx] = { ti: t.idx, k };
      dfs(slotIdx + 1, p, cur + t.pfGain, spentCost + c);
      curAssign[slotIdx] = null;
      usedNames[owner].delete(t.instances[k].name);
      consumed[t.idx][k] = false;
    }
    // self 型：仅对装备者生效
    for (const t of selfList) {
      const g = t.selfGains[owner];
      if (g <= 0) continue;
      const k = pickInstance(t.idx, owner, remainCost);
      if (k < 0) continue;
      const c = t.instances[k].cost || 0;
      consumed[t.idx][k] = true;
      usedNames[owner].add(t.instances[k].name);
      curAssign[slotIdx] = { ti: t.idx, k };
      dfs(slotIdx + 1, pfMin, cur + g, spentCost + c);
      curAssign[slotIdx] = null;
      usedNames[owner].delete(t.instances[k].name);
      consumed[t.idx][k] = false;
    }
    // 该槽不装备礼装
    dfs(slotIdx + 1, pfMin, cur, spentCost);
  }
  dfs(0, 0, 0, 0);

  const slotType = new Array(total).fill(-1);
  const slotInstance = new Array(total).fill(null);
  for (let si = 0; si < total; si++) {
    const a = bestAssign[si];
    if (!a) continue;
    slotType[si] = a.ti;
    slotInstance[si] = typeInfos[a.ti].instances[a.k];
  }

  // 每名从者实际受益的礼装加成
  const rateEq = new Array(n).fill(0);
  const addEq = new Array(n).fill(0);
  for (let si = 0; si < total; si++) {
    const ti = slotType[si];
    if (ti < 0) continue;
    const t = typeInfos[ti];
    const owner = slots[si];
    for (let i = 0; i < n; i++) {
      let applies;
      if (t.target === 'self') applies = owner === i && condMatches(t.cond, traitsOf(team[i]));
      else applies = condMatches(t.cond, traitsOf(team[i]));
      if (applies) {
        rateEq[i] += t.rate;
        addEq[i] += t.add;
      }
    }
  }

  return { gain: best, slots, slotAssign: bestAssign, slotType, slotInstance, rateEq, addEq, typeInfos };
}

/**
 * 助战礼装推荐：在全部常驻礼装中选对目标增益最大的（最多 count 张，同名不可重复）
 * 助战礼装来自好友，不受“我的礼装”库存限制；默认按满破计算；优先用“助战时”数值
 */
function pickSupportEquips({ team, weights, equips, baseBond, traitsOf, count }) {
  const cands = [];
  for (const eq of equips || []) {
    if (eq.limited) continue;
    const st = eq.hasLb ? eq.max : eq.base;
    if (st.target === 'self') continue; // 自身型只加助战自己，不计入我方
    const effRate = st.supportRate > 0 ? st.supportRate : st.rate;
    if (!effRate && !st.add) continue;
    let sumW = 0;
    for (let i = 0; i < team.length; i++) {
      if (condMatches(st.cond, traitsOf(team[i]))) sumW += weights[i];
    }
    if (sumW <= 0) continue;
    const gain = sumW * (baseBond * effRate + st.add);
    if (gain <= 0) continue;
    cands.push({
      equipId: eq.id,
      name: eq.name,
      label: eq.name + (eq.hasLb ? '（满破）' : ''),
      effectDesc: eq.effectDesc,
      rate: effRate,
      add: st.add,
      cond: st.cond,
      gain,
    });
  }
  cands.sort((a, b) => b.gain - a.gain || a.equipId - b.equipId);
  const chosen = [];
  const names = new Set();
  for (const c of cands) {
    if (chosen.length >= count) break;
    if (names.has(c.name)) continue;
    names.add(c.name);
    chosen.push(c);
  }
  return chosen;
}

/**
 * 主入口
 * @param {object} input
 *   servants: parser 输出的从者数组
 *   equips: parser 输出的礼装数组
 *   selectedIds: number[] 必上角色（≤5 或 ≤6）
 *   coreIds: number[] 核心角色（mode=core 时生效）
 *   dreamFireIds: number[] 我的羁绊15从者池
 *   grandIds: number[] 我的冠位从者池
 *   blacklistIds: number[] 从者黑名单（不参与空位/助战推荐）
 *   inventory: { [equipId]: { owned, lb, count } }
 *   settings: { mode:'core'|'total', baseBond, useFront, useSupportFront, useDreamFire, noSupport,
 *               hasGrand, grandWar, classLimit: string[], recommendSupport, costLimit, supportForcedFront }
 */
export function optimizeTeam(input) {
  const {
    servants,
    equips,
    selectedIds = [],
    coreIds = [],
    dreamFireIds = [],
    grandIds = [],
    blacklistIds = [],
    inventory = {},
    settings = {},
  } = input || {};

  const servantById = new Map((servants || []).map((s) => [s.id, s]));
  const traitCache = new Map();
  const traitsOf = (s) => {
    let t = traitCache.get(s.id);
    if (!t) {
      t = new Set(s.traitIds || []);
      traitCache.set(s.id, t);
    }
    return t;
  };

  const useFront = settings.useFront !== false;
  const useSupportFront = settings.useSupportFront !== false;
  const useDreamFire = settings.useDreamFire !== false;
  const useSupport = !settings.noSupport; // 默认借助战；noSupport=true 时自己上 6 人
  const recommendSupport = settings.recommendSupport !== false; // 是否推荐助战（礼装）
  const hasGrand = !!settings.hasGrand;
  const grandWarActive = hasGrand && !!settings.grandWar; // 戴冠战：冠位从者 2 礼装槽
  const classLimit = Array.isArray(settings.classLimit) ? settings.classLimit : [];
  const classOk = (s) => classLimit.length === 0 || classLimit.includes(s.cls);
  const ownSize = useSupport ? OWN_TEAM_SIZE : MAX_OWN_TEAM_SIZE;
  const baseBond = Math.max(0, Number(settings.baseBond) || 0);
  const costLimit = Math.max(0, Number(settings.costLimit) || 0); // 0 = 不限
  const supportForcedFront = !!settings.supportForcedFront; // 助战强制首发（固定占 1 个前卫位）
  const mode = settings.mode === 'core' ? 'core' : 'total';
  const warnings = [];

  // 1) 必上角色
  const picked = [];
  const pickedIds = new Set();
  let pickedCost = 0;
  for (const id of selectedIds || []) {
    if (picked.length >= ownSize) {
      warnings.push(`必上角色超过 ${ownSize} 人，已忽略多余角色`);
      break;
    }
    const s = servantById.get(id);
    if (!s || pickedIds.has(s.id)) continue;
    pickedIds.add(s.id);
    picked.push(s);
    pickedCost += s.cost || 0;
  }
  if (classLimit.length) {
    for (const s of picked) {
      if (!classOk(s)) warnings.push(`必上角色「${s.name}」不符合职阶限定`);
    }
  }
  if (costLimit > 0 && pickedCost > costLimit) {
    warnings.push(`从者 Cost 已超过上限（${pickedCost} > ${costLimit}），无法装备礼装`);
  }

  const dfSet = new Set((dreamFireIds || []).map(Number));
  const hasDreamFire = (s) => dfSet.has(s.id) && s.dreamFire > 0;
  const grandSet = new Set((grandIds || []).map(Number));
  const isGrand = (s) => hasGrand && grandSet.has(s.id);
  const blackSet = new Set((blacklistIds || []).map(Number));
  const isBlacklisted = (s) => blackSet.has(s.id);

  const types = buildEquipTypes(equips, inventory);

  // 2) 空位推荐
  const vacantPicks = [];
  const inPool = (set) =>
    [...set]
      .map((id) => servantById.get(id))
      .filter(Boolean)
      .sort((a, b) => a.no - b.no || a.id - b.id);
  const addVacant = (s, reason) => {
    if (picked.length >= ownSize) return false;
    if (!s || pickedIds.has(s.id)) return false;
    if (!classOk(s)) return false;
    if (isBlacklisted(s)) return false;
    if (costLimit > 0 && pickedCost + (s.cost || 0) > costLimit) return false;
    pickedIds.add(s.id);
    picked.push(s);
    pickedCost += s.cost || 0;
    vacantPicks.push({ servant: s, reason });
    return true;
  };

  // 2.1 梦火 + 冠位（戴冠战生效时，双重收益优先）
  if (useDreamFire && grandWarActive) {
    for (const s of inPool(dfSet)) {
      if (!(s.dreamFire > 0) || !grandSet.has(s.id)) continue;
      addVacant(s, `羁绊15·梦火 + 冠位：全队 +${Math.round(s.dreamFire * 100)}% 且 2 礼装槽`);
    }
  }
  // 2.2 梦火池（每个提供全队 +25%）
  if (useDreamFire) {
    for (const s of inPool(dfSet)) {
      if (!(s.dreamFire > 0)) continue;
      addVacant(s, `羁绊15·梦火的引导：全队 +${Math.round(s.dreamFire * 100)}%`);
    }
  }
  // 2.3 冠位池（戴冠战：2 礼装槽）
  if (grandWarActive) {
    for (const s of inPool(grandSet)) {
      addVacant(s, '冠位从者：戴冠战 2 礼装槽');
    }
  }
  // 2.4 其余空位：按特性礼装匹配度挑选（职阶限定内）
  if (picked.length < ownSize) {
    const scoreOf = (s) => {
      const ts = traitsOf(s);
      let score = 0;
      for (const t of types) {
        if (t.rate <= 0 && t.add <= 0) continue;
        if (condMatches(t.cond, ts)) score += baseBond * t.rate + t.add;
      }
      return score;
    };
    const pool = (servants || []).filter((s) => !pickedIds.has(s.id) && classOk(s) && !isBlacklisted(s));
    const scored = pool.map((s) => ({ s, sc: scoreOf(s), c: Math.max(1, s.cost || 1) }));
    if (costLimit > 0) {
      // 有 Cost 上限时按“得分/费用”性价比排序，尽量给礼装留出 Cost
      scored.sort(
        (a, b) => b.sc / b.c - a.sc / a.c || a.c - b.c || a.s.no - b.s.no || a.s.id - b.s.id,
      );
    } else {
      scored.sort((a, b) => b.sc - a.sc || a.s.no - b.s.no || a.s.id - b.s.id);
    }
    for (const { s, sc } of scored) {
      if (picked.length >= ownSize) break;
      addVacant(s, sc > 0 ? '特性礼装匹配最佳（工具人）' : '工具人（对目标加成无影响，可任意替换）');
    }
  }
  if (picked.length < ownSize) {
    warnings.push(`职阶限定内可用从者不足（还缺 ${ownSize - picked.length} 人）`);
  }

  // 3) 梦火全队加成
  let dreamBonus = 0;
  const dreamNames = [];
  if (useDreamFire) {
    for (const s of picked) {
      if (hasDreamFire(s)) {
        dreamBonus += s.dreamFire;
        dreamNames.push(s.name);
      }
    }
  }

  // 4) 核心与权重
  const coreSet = new Set((coreIds || []).map(Number).filter((id) => pickedIds.has(id)));
  let effectiveMode = mode;
  if (mode === 'core' && coreSet.size === 0) {
    warnings.push('未指定核心角色，已按全队总羁绊最大计算');
    effectiveMode = 'total';
  }
  const weights = picked.map((s) => (effectiveMode === 'core' ? (coreSet.has(s.id) ? 1 : 0) : 1));

  // 5) 礼装最优分配（与位置无关，只需求解一次；受剩余 Cost 预算约束）
  const slotsPerOwner = picked.map((s) => (grandWarActive && isGrand(s) ? 2 : 1));
  const equipBudget = costLimit > 0 ? Math.max(0, costLimit - pickedCost) : Infinity;
  const equipRes = solveEquipAssignment({
    team: picked,
    weights,
    types,
    baseBond,
    traitsOf,
    slotsPerOwner,
    costBudget: equipBudget,
  });

  // 6) 助战推荐礼装（不受我的库存限制；冠位助战 2 张）
  let supEquips = [];
  if (useSupport && recommendSupport) {
    supEquips = pickSupportEquips({
      team: picked,
      weights,
      equips,
      baseBond,
      traitsOf,
      count: hasGrand ? 2 : 1,
    });
  }
  const n = picked.length;
  const supRateByI = new Array(n).fill(0);
  const supAddByI = new Array(n).fill(0);
  const supItemsByI = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (const sup of supEquips) {
      if (condMatches(sup.cond, traitsOf(picked[i]))) {
        supRateByI[i] += sup.rate;
        supAddByI[i] += sup.add;
        supItemsByI[i].push({ label: `助战礼装·${sup.label}`, rate: sup.rate, add: sup.add });
      }
    }
  }

  // 7) 前卫分配枚举（常规：5 自己 + 可选助战；不借：6 自己；选 3 个前卫）
  //    supportForcedFront：助战强制首发，固定占 1 个前卫位（自己从其余人中选 2）
  const ownIndexes = [...Array(n).keys()];
  let combos;
  if (useSupport && supportForcedFront) {
    combos = combinations(ownIndexes, Math.max(0, FRONT_SIZE - 1)).map((c) => [...c, 'support']);
  } else {
    const frontCandidates = useSupport && useSupportFront ? [...ownIndexes, 'support'] : ownIndexes;
    combos = combinations(frontCandidates, Math.min(FRONT_SIZE, frontCandidates.length));
  }

  let best = null;
  for (const combo of combos) {
    const frontSet = new Set(combo.filter((x) => x !== 'support'));
    const supportIsFront = combo.includes('support');
    const supportBonus = useSupport && useSupportFront && supportIsFront ? SUPPORT_FRONT_BONUS : 0;
    const rate0 = picked.map(
      (s, i) => (useFront && frontSet.has(i) ? FRONT_BONUS : 0) + dreamBonus + supportBonus,
    );
    let objective = 0;
    for (let i = 0; i < n; i++) {
      if (!weights[i]) continue;
      const bond =
        baseBond * (1 + rate0[i] + equipRes.rateEq[i] + supRateByI[i]) +
        equipRes.addEq[i] +
        supAddByI[i];
      objective += weights[i] * bond;
    }
    if (
      !best ||
      objective > best.objective + 1e-6 ||
      (Math.abs(objective - best.objective) <= 1e-6 && best.supportIsFront && !supportIsFront)
    ) {
      best = { objective, frontSet, supportIsFront, supportBonus, rate0 };
    }
  }
  if (!best) {
    return { ok: false, error: '无法计算' };
  }

  // 8) 汇总输出（前卫在前、替补在后）
  const buildMember = (origIndex) => {
    const s = picked[origIndex];
    const breakdown = [];
    if (useFront && best.frontSet.has(origIndex)) {
      breakdown.push({ label: '前卫加成', rate: FRONT_BONUS });
    }
    if (best.supportBonus > 0) {
      breakdown.push({ label: '助战前卫加成', rate: best.supportBonus });
    }
    if (dreamBonus > 0) {
      breakdown.push({
        label: `梦火的引导（${dreamNames.join('、')}）`,
        rate: dreamBonus,
      });
    }
    for (let si = 0; si < equipRes.slots.length; si++) {
      const a = equipRes.slotAssign[si];
      if (!a) continue;
      const t = equipRes.typeInfos[a.ti];
      const owner = equipRes.slots[si];
      const inst = equipRes.slotInstance[si];
      let applies;
      if (t.target === 'self') applies = owner === origIndex && condMatches(t.cond, traitsOf(s));
      else applies = condMatches(t.cond, traitsOf(s));
      if (applies) {
        breakdown.push({ label: `礼装·${inst.label}`, rate: t.rate, add: t.add });
      }
    }
    for (const it of supItemsByI[origIndex]) breakdown.push(it);

    const rate = breakdown.reduce((a, b) => a + (b.rate || 0), 0);
    const fixed = breakdown.reduce((a, b) => a + (b.add || 0), 0);
    const bond = Math.round(baseBond * (1 + rate) + fixed);

    const equipments = [];
    for (let si = 0; si < equipRes.slots.length; si++) {
      if (equipRes.slots[si] !== origIndex) continue;
      const a = equipRes.slotAssign[si];
      if (!a) continue;
      const inst = equipRes.slotInstance[si];
      equipments.push({ equipId: inst.equipId, name: inst.name, label: inst.label, lb: inst.lb });
    }

    return {
      servant: { id: s.id, no: s.no, name: s.name, cls: s.cls, rarity: s.rarity },
      isFront: best.frontSet.has(origIndex),
      isCore: effectiveMode === 'core' && coreSet.has(s.id),
      isDreamFire: useDreamFire && hasDreamFire(s),
      isGrand: isGrand(s),
      equipments,
      equipped: equipments[0] || null,
      rate,
      fixed,
      bond,
      breakdown,
    };
  };

  const order = [];
  for (let i = 0; i < n; i++) if (best.frontSet.has(i)) order.push(i);
  for (let i = 0; i < n; i++) if (!best.frontSet.has(i)) order.push(i);
  const team = order.map(buildMember);

  let coreBond = 0;
  let teamBond = 0;
  for (const m of team) {
    teamBond += m.bond;
    if (m.isCore) coreBond += m.bond;
  }

  // 我方礼装 Cost 合计（助战礼装由好友提供，不计入）
  let equipCost = 0;
  for (let si = 0; si < equipRes.slots.length; si++) {
    if (equipRes.slotAssign[si]) equipCost += equipRes.slotInstance[si].cost || 0;
  }

  // 9) 助战推荐信息（仅推荐礼装）
  let support;
  if (!useSupport || !recommendSupport) {
    support = { enabled: false, grand: false, equipments: [] };
  } else {
    support = {
      enabled: true,
      grand: hasGrand,
      equipments: supEquips.map((e) => ({
        equipId: e.equipId,
        name: e.name,
        label: e.label,
        effectDesc: e.effectDesc,
        rate: e.rate,
        add: e.add,
      })),
    };
  }

  return {
    ok: true,
    mode: effectiveMode,
    warnings,
    baseBond,
    noSupport: !useSupport,
    grandWar: grandWarActive,
    supportFront: best.supportIsFront,
    supportBonus: best.supportBonus,
    support,
    classLimit,
    dreamBonus,
    frontCount: FRONT_SIZE,
    team,
    vacantPicks: vacantPicks.map(({ servant, reason }) => ({
      id: servant.id,
      no: servant.no,
      name: servant.name,
      cls: servant.cls,
      rarity: servant.rarity,
      reason,
    })),
    totals: {
      teamBond,
      coreBond,
      coreCount: team.filter((m) => m.isCore).length,
    },
    cost: {
      limit: costLimit,
      servantCost: pickedCost,
      equipCost,
      total: pickedCost + equipCost,
    },
    selectionCount: n,
  };
}
