// Atlas Academy CN 服 export 数据解析：从者 / 羁绊礼装（CJS，供 Electron 主进程 require 与 Vite 打包共用）

const FRIEND_FUNC = 'servantFriendshipUp';

/** 解析一个 servantFriendshipUp function 的生效条件，返回 DNF：groups = OR(组)，组内 = AND(traitId) */
function extractCond(fn) {
  const groups = [];
  if (Array.isArray(fn.functvals)) {
    for (const t of fn.functvals) {
      if (t && typeof t.id === 'number') groups.push([t.id]);
    }
  }
  const ot = fn.script && fn.script.overwriteTvals;
  if (Array.isArray(ot)) {
    for (const g of ot) {
      if (!Array.isArray(g)) continue;
      const ids = g.map((t) => t && t.id).filter((x) => typeof x === 'number');
      if (ids.length) groups.push(ids);
    }
  }
  return groups.length ? groups : null;
}

function extractCondName(detail) {
  const m = /〔([^〕]+)〕/.exec(detail || '');
  return m ? m[1] : null;
}

/** 抽取“助战时增加 X%”数值（如午茶时光满破 15% / 未满破 3%） */
function extractSupportRate(detail) {
  const m = /助战时增加(\d+)%/.exec(detail || '');
  return m ? Number(m[1]) / 100 : 0;
}

/** 条件是否作用于该从者。cond 为 null 表示无条件 */
function condMatches(cond, traitIdSet) {
  if (!cond) return true;
  for (const group of cond) {
    let ok = true;
    for (const id of group) {
      if (!traitIdSet.has(id)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

/** 解析单个礼装的羁绊效果（取未满破 condLimitCount=0 / 满破 condLimitCount=4 两个阶段） */
function parseEquip(e) {
  let base = null;
  let max = null;
  let hasLb = false;
  let limited = false;
  let condName = null;
  let maxDetail = '';
  let baseDetail = '';

  for (const sk of e.skills || []) {
    const detail = sk.detail || '';
    const funcs = (sk.functions || []).filter((f) => f.funcType === FRIEND_FUNC);
    if (!funcs.length) continue;
    const isLb = sk.condLimitCount === 4 || sk.strengthStatus === 99;

    let rate = 0;
    let add = 0;
    let selfCount = 0;
    let fullCount = 0;
    let stageLimited = /活动限定/.test(detail);
    const condGroups = [];
    for (const fn of funcs) {
      const sv = (fn.svals && fn.svals[0]) || {};
      if (sv.EventId) stageLimited = true;
      rate += (sv.RateCount || 0) / 1000;
      add += sv.AddCount || 0;
      if (fn.funcTargetType === 'self') selfCount += 1;
      else fullCount += 1;
      const cond = extractCond(fn);
      if (cond) condGroups.push(...cond);
    }
    const st = {
      rate: round4(rate),
      add,
      target: selfCount > 0 && fullCount === 0 ? 'self' : 'full',
      cond: condGroups.length ? condGroups : null,
      supportRate: extractSupportRate(detail),
      limited: stageLimited,
      text: detail,
    };
    if (stageLimited) limited = true;
    const cn = extractCondName(detail);
    if (cn && !condName) condName = cn;

    if (isLb) {
      max = st;
      hasLb = true;
      maxDetail = detail;
    } else {
      base = st;
      baseDetail = detail;
    }
  }

  if (!base && !max) return null;
  if (!max) max = base;
  if (!base) base = max;

  const main = max || base;
  let effectDesc;
  if (main.cond) {
    effectDesc = condName ? `〔${condName}〕` : '限定特性';
  } else if (main.target === 'self') {
    effectDesc = '自身';
  } else {
    effectDesc = '全队';
  }

  return {
    id: e.id,
    no: e.collectionNo,
    name: e.name,
    rarity: e.rarity,
    cost: e.cost || 0,
    limited,
    hasLb,
    condName,
    effectDesc,
    detail: maxDetail || baseDetail,
    max: {
      rate: max.rate,
      add: max.add,
      target: max.target,
      cond: max.cond,
      supportRate: max.supportRate || 0,
      limited: !!max.limited,
    },
    base: {
      rate: base.rate,
      add: base.add,
      target: base.target,
      cond: base.cond,
      supportRate: base.supportRate || 0,
      limited: !!base.limited,
    },
  };
}

/** 解析单个从者（用于选人与特性礼装匹配、梦火被动） */
function parseServant(s) {
  let dreamFire = 0;
  const fields = ['extraPassive', 'classPassive', 'appendPassive', 'skills', 'noblePhantasms'];
  for (const field of fields) {
    const arr = s[field];
    if (!arr) continue;
    for (const sk of Array.isArray(arr) ? arr : [arr]) {
      if (!sk || !sk.functions) continue;
      for (const fn of sk.functions) {
        if (fn.funcType !== FRIEND_FUNC) continue;
        const sv = (fn.svals && fn.svals[0]) || {};
        // 常驻全队羁绊被动（“梦火的引导”：ptFull、无 EventId、RateCount=250 → 25%）
        if (fn.funcTargetType === 'ptFull' && !sv.EventId && (sv.RateCount || 0) > 0) {
          dreamFire = Math.max(dreamFire, sv.RateCount / 1000);
        }
      }
    }
  }
  const traits = Array.isArray(s.traits) ? s.traits : [];
  return {
    id: s.id,
    no: s.collectionNo,
    name: s.name,
    cls: s.className || '',
    rarity: s.rarity || 0,
    cost: s.cost || 0,
    traitIds: traits.map((t) => t.id),
    dreamFire,
  };
}

/** 全量解析：返回 { meta, servants, equips } */
function parseAll(servantsRaw, equipsRaw, meta = {}) {
  const servantMap = new Map();
  for (const s of servantsRaw || []) {
    if (!s || !s.id) continue;
    if (!(s.collectionNo > 0)) continue; // 排除敌人 / 无图鉴编号条目
    if (s.type !== 'normal') continue; // 排除玛修(heroine)与图鉴敌人(enemyCollectionDetail，不可编成)
    if (servantMap.has(s.id)) continue;
    const p = parseServant(s);
    servantMap.set(s.id, p);
  }
  const servants = [...servantMap.values()].sort((a, b) => a.no - b.no || a.id - b.id);

  const equips = [];
  for (const e of equipsRaw || []) {
    if (!e || e.type !== 'servantEquip') continue;
    const p = parseEquip(e);
    if (p) equips.push(p);
  }
  equips.sort((a, b) => a.no - b.no || a.id - b.id);

  return {
    meta: {
      region: 'CN',
      hash: meta.hash || '',
      fetchedAt: meta.fetchedAt || new Date().toISOString(),
      servantCount: servants.length,
      equipCount: equips.length,
      permanentEquipCount: equips.filter((x) => !x.limited).length,
    },
    servants,
    equips,
  };
}

module.exports = { condMatches, parseEquip, parseServant, parseAll };
