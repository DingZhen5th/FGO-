// FGO 羁绊最大化计算引擎
// 规则：
//  最终羁绊 = 基础羁绊 × (1 + 百分比合计) + 固定值合计
//  百分比来源：前卫 +20%（3人）、助战前卫全队 +4%、自己羁绊15从者“梦火的引导”各 +25%、
//             礼装（全队型对所有/符合特性者生效，自身型仅装备者生效）
//  固定值来源：礼装 AddCount（如英灵肖像 +50）
//  礼装分配：每名从者 1 张，按“我的礼装”库存（数量/满破）分配

import parserPkg from '../shared/parser.cjs';

const { condMatches } = parserPkg;

export const TEAM_SIZE = 6;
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
    const count = Math.max(0, Math.min(TEAM_SIZE, Math.floor(Number(inv.count) || 0)));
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
      t.instances.push({ equipId: eq.id, name: eq.name, lb, label });
    }
  }
  return [...typeMap.values()];
}

/** 求解 6 个礼装槽位的最优分配（最大化 Σ weights[i] × (base×rateEq + addEq)） */
function solveEquipAssignment({ team, weights, types, baseBond, traitsOf }) {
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

  // 上界：按容量展开的最大单槽增益排序取前 r 之和（忽略已消耗，仍是上界）
  const marg = [];
  for (const t of typeInfos) {
    for (let k = 0; k < t.capacity; k++) marg.push(t.maxGain);
  }
  marg.sort((a, b) => b - a);
  const prefix = [0];
  for (const v of marg) prefix.push(prefix[prefix.length - 1] + v);

  const cap = typeInfos.map((t) => t.capacity);
  const curAssign = new Array(n).fill(-1);
  let best = 0;
  let bestAssign = new Array(n).fill(-1);

  function dfs(slot, pfMin, cur) {
    const remaining = n - slot;
    if (remaining === 0) {
      if (cur > best + 1e-9) {
        best = cur;
        bestAssign = curAssign.slice();
      }
      return;
    }
    const ub = prefix[Math.min(remaining, prefix.length - 1)] || 0;
    if (cur + ub <= best + 1e-9) return;

    for (let p = pfMin; p < pfList.length; p++) {
      const t = pfList[p];
      if (cap[t.idx] <= 0) continue;
      cap[t.idx] -= 1;
      curAssign[slot] = t.idx;
      dfs(slot + 1, p, cur + t.pfGain);
      curAssign[slot] = -1;
      cap[t.idx] += 1;
    }
    for (const t of selfList) {
      if (cap[t.idx] <= 0) continue;
      const g = t.selfGains[slot];
      if (g <= 0) continue;
      cap[t.idx] -= 1;
      curAssign[slot] = t.idx;
      dfs(slot + 1, pfMin, cur + g);
      curAssign[slot] = -1;
      cap[t.idx] += 1;
    }
    // 该槽不装备礼装
    dfs(slot + 1, pfMin, cur);
  }
  dfs(0, 0, 0);

  // 具体礼装实例分配
  const used = new Map();
  const slotInstance = new Array(n).fill(null);
  for (let slot = 0; slot < n; slot++) {
    const ti = bestAssign[slot];
    if (ti < 0) continue;
    const t = typeInfos[ti];
    const k = used.get(ti) || 0;
    slotInstance[slot] = t.instances[Math.min(k, t.instances.length - 1)];
    used.set(ti, k + 1);
  }

  // 每个从者实际受益的礼装加成
  const rateEq = new Array(n).fill(0);
  const addEq = new Array(n).fill(0);
  for (let i = 0; i < n; i++) {
    for (let slot = 0; slot < n; slot++) {
      const ti = bestAssign[slot];
      if (ti < 0) continue;
      const t = typeInfos[ti];
      let applies;
      if (t.target === 'self') applies = slot === i && condMatches(t.cond, traitsOf(team[i]));
      else applies = condMatches(t.cond, traitsOf(team[i]));
      if (applies) {
        rateEq[i] += t.rate;
        addEq[i] += t.add;
      }
    }
  }

  return { gain: best, assign: bestAssign, slotInstance, rateEq, addEq, typeInfos };
}

/**
 * 主入口
 * @param {object} input
 *   servants: parser 输出的从者数组
 *   equips: parser 输出的礼装数组
 *   selectedIds: number[] 必上角色（≤6）
 *   coreIds: number[] 核心角色（mode=core 时生效）
 *   dreamFireIds: number[] 我的羁绊15从者池
 *   inventory: { [equipId]: { owned, lb, count } }
 *   settings: { mode:'core'|'total', baseBond, useFront, useSupportFront, useDreamFire }
 */
export function optimizeTeam(input) {
  const {
    servants,
    equips,
    selectedIds = [],
    coreIds = [],
    dreamFireIds = [],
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
  const baseBond = Math.max(0, Number(settings.baseBond) || 0);
  const mode = settings.mode === 'core' ? 'core' : 'total';
  const warnings = [];

  // 1) 必上角色
  const picked = [];
  const pickedIds = new Set();
  for (const id of selectedIds || []) {
    if (picked.length >= TEAM_SIZE) {
      warnings.push('必上角色超过 6 人，已忽略多余角色');
      break;
    }
    const s = servantById.get(id);
    if (!s || pickedIds.has(s.id)) continue;
    pickedIds.add(s.id);
    picked.push(s);
  }

  const dfSet = new Set((dreamFireIds || []).map(Number));
  const hasDreamFire = (s) => dfSet.has(s.id) && s.dreamFire > 0;

  const types = buildEquipTypes(equips, inventory);

  // 2) 空位推荐
  const vacantPicks = [];

  // 2.1 优先：我的羁绊15从者池中尚未上场的（每个提供全队 +25%）
  if (useDreamFire) {
    const dfCandidates = [...dfSet]
      .map((id) => servantById.get(id))
      .filter((s) => s && s.dreamFire > 0 && !pickedIds.has(s.id))
      .sort((a, b) => a.no - b.no || a.id - b.id);
    for (const s of dfCandidates) {
      if (picked.length >= TEAM_SIZE) break;
      pickedIds.add(s.id);
      picked.push(s);
      vacantPicks.push({
        servant: s,
        reason: `羁绊15·梦火的引导：全队 +${Math.round(s.dreamFire * 100)}%`,
      });
    }
  }

  // 2.2 其余空位：按特性礼装匹配度挑选
  if (picked.length < TEAM_SIZE) {
    const scoreOf = (s) => {
      const ts = traitsOf(s);
      let score = 0;
      for (const t of types) {
        if (t.rate <= 0 && t.add <= 0) continue;
        if (condMatches(t.cond, ts)) score += baseBond * t.rate + t.add;
      }
      return score;
    };
    const pool = (servants || []).filter((s) => !pickedIds.has(s.id));
    const scored = pool.map((s) => ({ s, sc: scoreOf(s) }));
    scored.sort((a, b) => b.sc - a.sc || a.s.no - b.s.no || a.s.id - b.s.id);
    for (const { s, sc } of scored) {
      if (picked.length >= TEAM_SIZE) break;
      pickedIds.add(s.id);
      picked.push(s);
      vacantPicks.push({
        servant: s,
        reason: sc > 0 ? '特性礼装匹配最佳（工具人）' : '工具人（对目标加成无影响，可任意替换）',
      });
    }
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

  // 5) 礼装最优分配（与位置无关，只需求解一次）
  const equipRes = solveEquipAssignment({ team: picked, weights, types, baseBond, traitsOf });

  // 6) 前卫分配枚举（6 人 + 可选助战，选 3 个前卫）
  const n = picked.length;
  const ownIndexes = [...Array(n).keys()];
  const frontCandidates = useSupportFront ? [...ownIndexes, 'support'] : ownIndexes;
  const combos = combinations(frontCandidates, Math.min(FRONT_SIZE, frontCandidates.length));

  let best = null;
  for (const combo of combos) {
    const frontSet = new Set(combo.filter((x) => x !== 'support'));
    const supportIsFront = combo.includes('support');
    const supportBonus = useSupportFront && supportIsFront ? SUPPORT_FRONT_BONUS : 0;
    const rate0 = picked.map(
      (s, i) => (useFront && frontSet.has(i) ? FRONT_BONUS : 0) + dreamBonus + supportBonus,
    );
    let objective = 0;
    for (let i = 0; i < n; i++) {
      if (!weights[i]) continue;
      const bond = baseBond * (1 + rate0[i] + equipRes.rateEq[i]) + equipRes.addEq[i];
      objective += weights[i] * bond;
    }
    if (
      !best ||
      objective > best.objective + 1e-6 ||
      (Math.abs(objective - best.objective) <= 1e-6 && !best.supportIsFront && supportIsFront)
    ) {
      best = { objective, frontSet, supportIsFront, supportBonus, rate0 };
    }
  }
  if (!best) {
    return { ok: false, error: '无法计算' };
  }

  // 7) 汇总输出（前卫在前、替补在后）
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
    for (let slot = 0; slot < n; slot++) {
      const ti = equipRes.assign[slot];
      if (ti < 0) continue;
      const t = equipRes.typeInfos[ti];
      const inst = equipRes.slotInstance[slot];
      let applies;
      if (t.target === 'self') applies = slot === origIndex && condMatches(t.cond, traitsOf(s));
      else applies = condMatches(t.cond, traitsOf(s));
      if (applies) {
        breakdown.push({ label: `礼装·${inst.label}`, rate: t.rate, add: t.add });
      }
    }
    const rate = breakdown.reduce((a, b) => a + (b.rate || 0), 0);
    const fixed = breakdown.reduce((a, b) => a + (b.add || 0), 0);
    const bond = Math.round(baseBond * (1 + rate) + fixed);
    const slot = picked.indexOf(s);
    const inst = equipRes.assign[slot] >= 0 ? equipRes.slotInstance[slot] : null;
    return {
      servant: { id: s.id, no: s.no, name: s.name, cls: s.cls, rarity: s.rarity },
      isFront: best.frontSet.has(origIndex),
      isCore: effectiveMode === 'core' && coreSet.has(s.id),
      isDreamFire: useDreamFire && hasDreamFire(s),
      equipped: inst ? { equipId: inst.equipId, name: inst.name, label: inst.label, lb: inst.lb } : null,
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

  return {
    ok: true,
    mode: effectiveMode,
    warnings,
    baseBond,
    supportFront: best.supportIsFront,
    supportBonus: best.supportBonus,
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
    selectionCount: n,
  };
}
