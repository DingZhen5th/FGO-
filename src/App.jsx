import React, { useEffect, useMemo, useState } from 'react';
import parserPkg from '../shared/parser.cjs';
import { optimizeTeam } from './engine.js';

const { parseAll } = parserPkg;

const STORAGE_KEY = 'fgo-bond-calc-ui-v1';

const CLASS_CN = {
  saber: '剑士',
  archer: '弓兵',
  lancer: '枪兵',
  rider: '骑兵',
  caster: '魔术师',
  assassin: '暗匿者',
  berserker: '狂战士',
  shielder: '盾兵',
  ruler: '裁定者',
  avenger: '复仇者',
  moonCancer: '月之癌',
  alterEgo: '他人格',
  foreigner: '降临者',
  pretender: '伪装者',
  beastI: '兽Ⅰ',
  beastII: '兽Ⅱ',
  beastIIIL: '兽ⅢL',
  beastIIIR: '兽ⅢR',
  beastIV: '兽Ⅳ',
  loreGrandCaster: '冠位魔术师',
};

const DEFAULT_SETTINGS = {
  mode: 'core',
  baseBond: 1000,
  useFront: true,
  useSupportFront: true,
  useDreamFire: true,
  noSupport: false,
  recommendSupport: true,
  costLimit: 0,
  supportForcedFront: false,
  hasGrand: false,
  grandWar: false,
  classLimit: [],
};

const CLASS_OPTIONS = [
  ['saber', '剑士'],
  ['archer', '弓兵'],
  ['lancer', '枪兵'],
  ['rider', '骑兵'],
  ['caster', '魔术师'],
  ['assassin', '暗匿者'],
  ['berserker', '狂战士'],
  ['ruler', '裁定者'],
  ['avenger', '复仇者'],
  ['moonCancer', '月之癌'],
  ['alterEgo', '他人格'],
  ['foreigner', '降临者'],
  ['pretender', '伪装者'],
];

const fmtPct = (r) => `${Math.round(r * 1000) / 10}%`;

function formatDate(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch (_e) {
    return '';
  }
}

function effectParts(e, lb) {
  const st = lb && e.hasLb ? e.max : e.base;
  const parts = [];
  if (st.rate > 0) parts.push(`+${fmtPct(st.rate)}`);
  if (st.add > 0) parts.push(`+${st.add}`);
  return { st, text: parts.join(' ') || '-' };
}

function ServantSearch({ servants, excludeIds = [], onPick, placeholder, disabled }) {
  const [q, setQ] = useState('');
  const excludeKey = excludeIds.join(',');
  const list = useMemo(() => {
    const s = q.trim();
    if (!s) return [];
    const ex = new Set(excludeIds);
    return servants
      .filter((sv) => !ex.has(sv.id) && (sv.name.includes(s) || String(sv.no) === s))
      .slice(0, 10);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, servants, excludeKey]);

  return (
    <div className="search-box">
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
      />
      {list.length > 0 && (
        <div className="search-results">
          {list.map((sv) => (
            <button
              key={sv.id}
              className="sr-item"
              onClick={() => {
                onPick(sv.id);
                setQ('');
              }}
            >
              <span className="sr-no">No.{sv.no}</span>
              <span className="sr-name">{sv.name}</span>
              <span className="sr-cls">
                {CLASS_CN[sv.cls] || sv.cls} {sv.rarity}★
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const saved = useMemo(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    } catch (_e) {
      return null;
    }
  }, []);

  const [data, setData] = useState(null);
  const [progress, setProgress] = useState('正在加载数据...');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');

  const [settings, setSettings] = useState(() => ({ ...DEFAULT_SETTINGS, ...(saved?.settings || {}) }));
  const [selected, setSelected] = useState(() => (Array.isArray(saved?.selected) ? saved.selected : []));
  const [core, setCore] = useState(() => (Array.isArray(saved?.core) ? saved.core : []));
  const [dreamFire, setDreamFire] = useState(() => (Array.isArray(saved?.dreamFire) ? saved.dreamFire : []));
  const [grandIds, setGrandIds] = useState(() => (Array.isArray(saved?.grandIds) ? saved.grandIds : []));
  const [blacklist, setBlacklist] = useState(() => (Array.isArray(saved?.blacklist) ? saved.blacklist : []));
  const [inventory, setInventory] = useState(() => saved?.inventory || null);

  useEffect(() => {
    let unsub = () => {};
    (async () => {
      if (window.fgoApi) {
        unsub = window.fgoApi.onProgress((m) => setProgress(m));
        try {
          const r = await window.fgoApi.loadData();
          if (r.ok && r.data) {
            setData(r.data);
            setProgress('');
          } else {
            setProgress('首次使用，正在下载游戏数据...');
            await doRefresh();
          }
        } catch (e) {
          setError(String((e && e.message) || e));
        }
      } else {
        try {
          await browserDownload();
        } catch (e) {
          setError(String((e && e.message) || e));
        }
      }
    })();
    return () => unsub();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function doRefresh() {
    setRefreshing(true);
    setError('');
    try {
      if (window.fgoApi) {
        const r = await window.fgoApi.refreshData();
        if (!r.ok) throw new Error(r.error || '数据下载失败');
        setData(r.data);
      } else {
        await browserDownload();
      }
    } catch (e) {
      setError(String((e && e.message) || e));
    } finally {
      setRefreshing(false);
      setProgress('');
    }
  }

  async function browserDownload() {
    setProgress('正在下载礼装数据 (nice_equip.json)...');
    const eqRes = await fetch('/atlas-cn/export/CN/nice_equip.json');
    if (!eqRes.ok) throw new Error('礼装数据下载失败: HTTP ' + eqRes.status);
    const equipsRaw = await eqRes.json();
    setProgress('正在下载从者数据 (nice_servant.json)...');
    const svRes = await fetch('/atlas-cn/export/CN/nice_servant.json');
    if (!svRes.ok) throw new Error('从者数据下载失败: HTTP ' + svRes.status);
    const servantsRaw = await svRes.json();
    setProgress('正在解析数据...');
    setData(parseAll(servantsRaw, equipsRaw, { fetchedAt: new Date().toISOString() }));
    setProgress('');
  }

  // 礼装库存初始化 / 合并新增礼装
  useEffect(() => {
    if (!data) return;
    setInventory((prev) => {
      const base = prev ? { ...prev } : {};
      let changed = false;
      for (const e of data.equips) {
        if (e.limited) continue;
        if (!base[e.id]) {
          base[e.id] = prev
            ? { owned: false, lb: e.hasLb, count: 1 }
            : { owned: true, lb: e.hasLb, count: 1 };
          changed = true;
        }
      }
      return changed || !prev ? base : prev;
    });
  }, [data]);

  // 本地持久化
  useEffect(() => {
    if (!inventory) return;
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ settings, selected, core, dreamFire, grandIds, blacklist, inventory }),
      );
    } catch (_e) {
      /* ignore */
    }
  }, [settings, selected, core, dreamFire, grandIds, blacklist, inventory]);

  const servantMap = useMemo(() => new Map((data?.servants || []).map((s) => [s.id, s])), [data]);
  const equipList = useMemo(() => (data?.equips || []).filter((e) => !e.limited), [data]);
  const sortedEquips = useMemo(() => {
    return [...equipList].sort((a, b) => {
      const ka = a.max.cond ? 1 : 0;
      const kb = b.max.cond ? 1 : 0;
      if (ka !== kb) return ka - kb;
      const va = 1000 * a.max.rate + a.max.add;
      const vb = 1000 * b.max.rate + b.max.add;
      if (vb !== va) return vb - va;
      return a.no - b.no;
    });
  }, [equipList]);
  const dreamFireCandidates = useMemo(
    () => (data?.servants || []).filter((s) => s.dreamFire > 0),
    [data],
  );

  const ownLimit = settings.noSupport ? 6 : 5;
  const classLimit = Array.isArray(settings.classLimit) ? settings.classLimit : [];

  const result = useMemo(() => {
    if (!data || !inventory) return null;
    return optimizeTeam({
      servants: data.servants,
      equips: data.equips,
      selectedIds: selected,
      coreIds: core,
      dreamFireIds: dreamFire,
      grandIds,
      blacklistIds: blacklist,
      inventory,
      settings,
    });
  }, [data, inventory, selected, core, dreamFire, grandIds, blacklist, settings]);

  function addSelected(id) {
    if (selected.includes(id) || selected.length >= ownLimit) return;
    setSelected([...selected, id]);
    setCore((prev) => (prev.includes(id) ? prev : [...prev, id]));
  }
  function removeSelected(id) {
    setSelected(selected.filter((x) => x !== id));
    setCore(core.filter((x) => x !== id));
  }
  function clearSelected() {
    setSelected([]);
    setCore([]);
  }
  function toggleCore(id) {
    setCore(core.includes(id) ? core.filter((x) => x !== id) : [...core, id]);
  }
  function removeDreamFire(id) {
    setDreamFire(dreamFire.filter((x) => x !== id));
  }
  function removeGrand(id) {
    setGrandIds(grandIds.filter((x) => x !== id));
  }
  function removeBlacklist(id) {
    setBlacklist(blacklist.filter((x) => x !== id));
  }
  function toggleClassLimit(cls) {
    const cur = Array.isArray(settings.classLimit) ? settings.classLimit : [];
    const next = cur.includes(cls) ? cur.filter((x) => x !== cls) : [...cur, cls];
    setSettings({ ...settings, classLimit: next });
  }
  function updateInv(id, patch) {
    setInventory((prev) => ({
      ...prev,
      [id]: { ...(prev?.[id] || { owned: false, lb: false, count: 1 }), ...patch },
    }));
  }
  function selectAllEquips() {
    setInventory((prev) => {
      const next = { ...prev };
      for (const e of equipList) {
        next[e.id] = { ...(next[e.id] || { count: 1, lb: e.hasLb }), owned: true };
      }
      return next;
    });
  }
  function clearAllEquips() {
    setInventory((prev) => {
      const next = { ...prev };
      for (const e of equipList) {
        next[e.id] = { ...(next[e.id] || { count: 1, lb: e.hasLb }), owned: false };
      }
      return next;
    });
  }

  if (!data) {
    return (
      <div className="overlay">
        {!error && <div className="spinner" />}
        <div className="loading-msg">{error ? '数据加载失败' : progress || '正在加载数据...'}</div>
        {error && (
          <>
            <div className="error-box">{error}</div>
            <button className="btn primary" onClick={doRefresh} disabled={refreshing}>
              重试
            </button>
          </>
        )}
      </div>
    );
  }

  const ownedEquipCount = equipList.filter((e) => inventory?.[e.id]?.owned).length;
  const activeDreamFireCount = dreamFire.filter((id) => (servantMap.get(id)?.dreamFire || 0) > 0).length;
  const activeGrandCount = grandIds.filter((id) => servantMap.has(id)).length;
  const activeBlacklistCount = blacklist.filter((id) => servantMap.has(id)).length;
  const frontMembers = result ? result.team.filter((m) => m.isFront) : [];
  const backMembers = result ? result.team.filter((m) => !m.isFront) : [];

  const renderMember = (m) => (
    <div
      key={m.servant.id}
      className={
        'member-card' + (m.isFront ? ' front' : '') + (m.isCore ? ' core' : '')
      }
    >
      <div className="mc-head">
        <span className={'slot-tag' + (m.isFront ? ' front' : '')}>
          {m.isFront ? '前卫' : '替补'}
        </span>
        <span className="mc-name">{m.servant.name}</span>
        <span className="mc-cls">
          No.{m.servant.no} · {CLASS_CN[m.servant.cls] || m.servant.cls} · {m.servant.rarity}★
        </span>
        {m.isCore && <span className="badge core">★核心</span>}
        {m.isDreamFire && <span className="badge df">梦火</span>}
        {m.isGrand && <span className="badge grand">冠位</span>}
      </div>
      <div className="mc-equip">
        <span className="eq-label">礼装</span>
        {m.equipments && m.equipments.length
          ? m.equipments.map((e, i) => <b key={i}>{e.label}</b>)
          : <i style={{ color: 'var(--muted)' }}>未装备</i>}
      </div>
      <div className="mc-bond">
        <span>
          羁绊 <b>{m.bond}</b>
        </span>
        <span className="rate">
          +{fmtPct(m.rate)}
          {m.fixed > 0 ? ` +固定${m.fixed}` : ''}
        </span>
      </div>
      <details className="bd">
        <summary>加成明细</summary>
        <ul>
          {m.breakdown.map((b, i) => (
            <li key={i}>
              {b.label} {b.rate ? `+${fmtPct(b.rate)}` : ''}
              {b.add ? ` +${b.add}` : ''}
            </li>
          ))}
          {m.breakdown.length === 0 && <li>无加成</li>}
        </ul>
      </details>
    </div>
  );

  return (
    <div className="app">
      <div className="topbar">
        <div className="topbar-title">
          FGO <span>羁绊最大化</span>计算器
        </div>
        <div className="topbar-meta">
          <span>
            CN服 · 从者 {data.meta.servantCount} · 常驻羁绊礼装 {data.meta.permanentEquipCount} · 数据{' '}
            {formatDate(data.meta.fetchedAt)}
          </span>
          <button className="btn" onClick={doRefresh} disabled={refreshing}>
            更新数据
          </button>
        </div>
      </div>

      <div className="main">
        <div className="left">
          <div className="section">
            <div className="section-title">计算目标</div>
            <div className="mode-row">
              <button
                className={'mode-btn' + (settings.mode === 'core' ? ' active' : '')}
                onClick={() => setSettings({ ...settings, mode: 'core' })}
              >
                核心角色羁绊最大
              </button>
              <button
                className={'mode-btn' + (settings.mode === 'total' ? ' active' : '')}
                onClick={() => setSettings({ ...settings, mode: 'total' })}
              >
                全队总羁绊最大
              </button>
            </div>
            <div className="mode-desc">
              {settings.mode === 'core'
                ? '只最大化标★核心角色的羁绊，其他位置为工具人（可点击★取消核心）'
                : `最大化自己 ${ownLimit} 名从者的羁绊获得量总和`}
            </div>
            <div className="param-grid">
              <label>
                基础羁绊{' '}
                <input
                  type="number"
                  min="0"
                  step="10"
                  value={settings.baseBond}
                  onChange={(e) =>
                    setSettings({ ...settings, baseBond: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </label>
              <label title="0 表示不限">
                Cost 上限{' '}
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={settings.costLimit ?? 0}
                  onChange={(e) =>
                    setSettings({ ...settings, costLimit: Math.max(0, Number(e.target.value) || 0) })
                  }
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={settings.useFront}
                  onChange={(e) => setSettings({ ...settings, useFront: e.target.checked })}
                />
                前卫 +20%
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={settings.recommendSupport !== false}
                  disabled={!!settings.noSupport}
                  onChange={(e) => setSettings({ ...settings, recommendSupport: e.target.checked })}
                />
                推荐助战（礼装）
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={settings.useSupportFront !== false}
                  disabled={!!settings.noSupport}
                  onChange={(e) => setSettings({ ...settings, useSupportFront: e.target.checked })}
                />
                助战前卫全队 +4%
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!settings.supportForcedFront}
                  disabled={!!settings.noSupport}
                  onChange={(e) => setSettings({ ...settings, supportForcedFront: e.target.checked })}
                />
                助战强制首发（前卫）
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={settings.useDreamFire}
                  onChange={(e) => setSettings({ ...settings, useDreamFire: e.target.checked })}
                />
                梦火的引导 +25%
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!settings.noSupport}
                  onChange={(e) => setSettings({ ...settings, noSupport: e.target.checked })}
                />
                不借助战（自己 6 人）
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!settings.hasGrand}
                  onChange={(e) => setSettings({ ...settings, hasGrand: e.target.checked })}
                />
                有冠位从者
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={!!settings.grandWar}
                  disabled={!settings.hasGrand}
                  onChange={(e) => setSettings({ ...settings, grandWar: e.target.checked })}
                />
                戴冠战（冠位 2 礼装）
              </label>
            </div>
          </div>

          <div className="section">
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>
                职阶限定
                {classLimit.length > 0 ? `（已选 ${classLimit.length}）` : '（不限）'}
              </span>
              {classLimit.length > 0 && (
                <button className="btn" onClick={() => setSettings({ ...settings, classLimit: [] })}>
                  清空
                </button>
              )}
            </div>
            <div className="class-chips">
              {CLASS_OPTIONS.map(([key, label]) => (
                <button
                  key={key}
                  className={'class-chip' + (classLimit.includes(key) ? ' active' : '')}
                  onClick={() => toggleClassLimit(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="section">
            <div className="section-title" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>必上角色（{selected.length}/{ownLimit}）</span>
              {selected.length > 0 && (
                <button className="btn" onClick={clearSelected}>
                  清空
                </button>
              )}
            </div>
            <ServantSearch
              servants={data.servants}
              excludeIds={selected}
              onPick={addSelected}
              placeholder={selected.length >= ownLimit ? `已满 ${ownLimit} 人` : '搜索从者名称 / 图鉴编号...'}
              disabled={selected.length >= ownLimit}
            />
            <div className="chips">
              {selected.map((id) => {
                const s = servantMap.get(id);
                if (!s) return null;
                const isCore = core.includes(id);
                return (
                  <span
                    key={id}
                    className={'chip' + (isCore && settings.mode === 'core' ? ' core' : '')}
                  >
                    <button
                      className={'star-btn' + (isCore ? ' on' : '')}
                      title={isCore ? '取消核心' : '设为核心角色'}
                      onClick={() => toggleCore(id)}
                    >
                      ★
                    </button>
                    {s.name}
                    {settings.hasGrand && grandIds.includes(id) && (
                      <span className="badge grand">冠</span>
                    )}
                    <button title="移除" onClick={() => removeSelected(id)}>
                      ×
                    </button>
                  </span>
                );
              })}
            </div>
            {selected.length === 0 && (
              <div className="hint">
                未选择时将由计算器自动推荐整队（优先你的羁绊15从者，再按特性礼装匹配补位）
              </div>
            )}
          </div>

          <details className="panel">
            <summary>
              我的礼装（已拥有 {ownedEquipCount} / {equipList.length}）
            </summary>
            <div className="panel-body">
              <div className="panel-actions">
                <button className="btn" onClick={selectAllEquips}>
                  全选
                </button>
                <button className="btn" onClick={clearAllEquips}>
                  全不选
                </button>
                <span className="hint">按勾选拥有的礼装计算，可设未满破 / 数量</span>
              </div>
              <div className="equip-list">
                {sortedEquips.map((e) => {
                  const inv = inventory?.[e.id] || { owned: false, lb: e.hasLb, count: 1 };
                  const { text } = effectParts(e, inv.lb);
                  return (
                    <div key={e.id} className="equip-row">
                      <input
                        type="checkbox"
                        checked={!!inv.owned}
                        onChange={(ev) => updateInv(e.id, { owned: ev.target.checked })}
                      />
                      <span className="eq-name" title={e.detail}>
                        {e.name}
                      </span>
                      <span className="eq-r">{e.rarity}★</span>
                      <span className="eq-eff">
                        {e.effectDesc} {text}
                      </span>
                      <span className="eq-cost" title="Cost">
                        C{e.cost}
                      </span>
                      {e.hasLb && (
                        <label className="eq-lb" title="最大解放（满破）">
                          <input
                            type="checkbox"
                            checked={!!inv.lb}
                            disabled={!inv.owned}
                            onChange={(ev) => updateInv(e.id, { lb: ev.target.checked })}
                          />
                          满破
                        </label>
                      )}
                      <input
                        className="eq-count"
                        title="持有数量"
                        type="number"
                        min="1"
                        max="6"
                        value={inv.count ?? 1}
                        disabled={!inv.owned}
                        onChange={(ev) =>
                          updateInv(e.id, {
                            count: Math.max(1, Math.min(6, Math.floor(Number(ev.target.value) || 1))),
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </details>

          <details className="panel">
            <summary>我的羁绊15从者（已标记 {activeDreamFireCount} 人）</summary>
            <div className="panel-body">
              <p className="hint">
                标记已羁绊15（并通关奏章4）的从者。自动补位时优先上场，每人提供全队 +25%（助战无效）。
              </p>
              <div className="chips">
                {dreamFire.map((id) => {
                  const s = servantMap.get(id);
                  if (!s) return null;
                  return (
                    <span className="chip" key={id}>
                      {s.name}
                      <button title="移除" onClick={() => removeDreamFire(id)}>
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <div style={{ marginTop: 8 }}>
                <ServantSearch
                  servants={dreamFireCandidates}
                  excludeIds={dreamFire}
                  onPick={(id) => setDreamFire([...dreamFire, id])}
                  placeholder="搜索并添加羁绊15从者..."
                />
              </div>
            </div>
          </details>

          <details className="panel">
            <summary>我的冠位从者（已标记 {activeGrandCount} 人）</summary>
            <div className="panel-body">
              <p className="hint">
                标记已戴冠（冠位选定）的从者。勾选「有冠位从者」后生效：戴冠战中每人 2 张礼装、助战推荐冠位从者、空位优先从名单补位。
              </p>
              <div className="chips">
                {grandIds.map((id) => {
                  const s = servantMap.get(id);
                  if (!s) return null;
                  return (
                    <span className="chip" key={id}>
                      {s.name}
                      <button title="移除" onClick={() => removeGrand(id)}>
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <div style={{ marginTop: 8 }}>
                <ServantSearch
                  servants={data.servants}
                  excludeIds={grandIds}
                  onPick={(id) => setGrandIds([...grandIds, id])}
                  placeholder="搜索并添加冠位从者..."
                />
              </div>
            </div>
          </details>

          <details className="panel">
            <summary>从者黑名单（已标记 {activeBlacklistCount} 人）</summary>
            <div className="panel-body">
              <p className="hint">
                标记不想被推荐上场的从者。自动补位（含羁绊15池 / 冠位池 / 特性匹配）与助战推荐会排除他们；手动必上不受影响。
              </p>
              <div className="chips">
                {blacklist.map((id) => {
                  const s = servantMap.get(id);
                  if (!s) return null;
                  return (
                    <span className="chip" key={id}>
                      {s.name}
                      <button title="移除" onClick={() => removeBlacklist(id)}>
                        ×
                      </button>
                    </span>
                  );
                })}
              </div>
              <div style={{ marginTop: 8 }}>
                <ServantSearch
                  servants={data.servants}
                  excludeIds={blacklist}
                  onPick={(id) => setBlacklist([...blacklist, id])}
                  placeholder="搜索并添加黑名单从者..."
                />
              </div>
            </div>
          </details>
        </div>

        <div className="right">
          {result && (
            <>
              <div className="summary">
                <div className="sum-card">
                  <div className="sum-label">
                    {result.mode === 'core' ? '核心角色羁绊合计' : '全队总羁绊'}
                  </div>
                  <div className="sum-value">
                    {result.mode === 'core' ? result.totals.coreBond : result.totals.teamBond}
                  </div>
                  <div className="sum-sub">
                    {result.mode === 'core'
                      ? `全队总羁绊 ${result.totals.teamBond}（核心 ${result.totals.coreCount} 人）`
                      : `人均 ${Math.round(result.totals.teamBond / Math.max(1, result.team.length))}`}
                  </div>
                </div>
                <div className="sum-info">
                  <div>
                    基础羁绊 {result.baseBond} · 梦火加成 +{fmtPct(result.dreamBonus)}
                  </div>
                  <div
                    style={
                      result.cost.limit > 0 && result.cost.total > result.cost.limit
                        ? { color: '#f3a6a6' }
                        : undefined
                    }
                  >
                    Cost：{result.cost.total}
                    {result.cost.limit > 0 ? ` / ${result.cost.limit}` : '（未设上限）'}
                    （从者 {result.cost.servantCost} + 礼装 {result.cost.equipCost}）
                  </div>
                  <div>
                    {result.noSupport
                      ? '不借助战：自己 6 人上阵（无助战 +4%）'
                      : result.grandWar
                        ? '戴冠战：冠位从者 2 张礼装'
                        : '常规编成：自己 5 人 + 助战 1 人'}
                  </div>
                  <div>最终羁绊 = 基础 × (1 + 百分比合计) + 固定值</div>
                </div>
              </div>

              {result.support && result.support.enabled && (
                <div className="support-card">
                  <div className="section-title" style={{ marginBottom: 4 }}>
                    助战推荐{result.support.grand ? '（冠位助战 · 2 礼装）' : '（1 礼装）'}
                  </div>
                  <div className="sup-row">
                    <span className="sup-label">助战礼装</span>
                    <span>
                      {result.support.equipments.length > 0 ? (
                        result.support.equipments.map((e, i) => (
                          <span key={i} className="sup-eq">
                            {e.label}（{e.effectDesc} {e.rate > 0 ? `+${fmtPct(e.rate)}` : ''}
                            {e.add > 0 ? ` +${e.add}` : ''}）
                          </span>
                        ))
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>无可用礼装</span>
                      )}
                    </span>
                  </div>
                  <div className="sup-row">
                    <span className="sup-label">位置</span>
                    <span>
                      {result.supportFront
                        ? result.supportBonus > 0
                          ? '前卫（全队 +4%）'
                          : '前卫（强制首发）'
                        : '替补（不触发 +4%）'}
                    </span>
                  </div>
                </div>
              )}

              {result.warnings.map((w, i) => (
                <div className="warn-box" key={i}>
                  {w}
                </div>
              ))}

              <div className="group-title">
                前卫{' '}
                <span className="cnt">
                  自己 {frontMembers.length} 人{result.supportFront ? ' + 助战 1 人' : ''} / 共 3 位
                </span>
              </div>
              <div className="member-grid">{frontMembers.map(renderMember)}</div>

              <div className="group-title">
                替补 <span className="cnt">{backMembers.length} 人</span>
              </div>
              <div className="member-grid">{backMembers.map(renderMember)}</div>

              {result.vacantPicks.length > 0 && (
                <div className="vacant-list">
                  <div className="section-title" style={{ marginBottom: 4 }}>
                    空位推荐（自动补位 {result.vacantPicks.length} 人）
                  </div>
                  {result.vacantPicks.map((v) => (
                    <div className="vacant-item" key={v.id}>
                      <span className="v-name">
                        No.{v.no} {v.name}
                      </span>
                      <span className="v-cls">
                        {CLASS_CN[v.cls] || v.cls} {v.rarity}★
                      </span>
                      <span className="v-reason">{v.reason}</span>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {refreshing && (
        <div className="overlay">
          <div className="spinner" />
          <div className="loading-msg">{progress || '正在更新数据...'}</div>
        </div>
      )}
    </div>
  );
}
