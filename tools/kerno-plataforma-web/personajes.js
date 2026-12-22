/* Kerno TTRPG — Character Generator (direct reader of datos/*.json) */
const ATTR_KEYS = ["STR", "DEX", "VIG", "INT", "PRE"];
const ATTR_ES = { STR: "FUE", DEX: "DES", VIG: "VIG", INT: "INT", PRE: "PRE" };

const DATA = {};
let state = createDefaultState();
let ui = {
  featSearch: "",
  featFilter: "all",
  gearSearch: "",
  gearCat: "weapons",
  powerSearch: "",
  powerFilter: "all"
};

function createDefaultState() {
  return {
    name: "Nuevo Personaje",
    level: 1,
    archetype: "warrior",
    origin: "human",
    baseAttrs: { STR: 2, DEX: 1, VIG: 2, INT: 0, PRE: 0 },
    upgrades: [], // array of attr keys applied at upgrade levels (4,8,12,16,20), max 2 per milestone
    skills: {},   // skillName -> rank
    poolBUtilities: {}, // id -> count
    flaws: [],    // flaw ids
    feats: {},    // featId -> count
    gear: {},     // itemId -> count (weapons, armors, shields, consumables, magic_items)
    powers: []    // power ids
  };
}

function tierForLevel(level) {
  return Math.min(5, Math.max(1, Math.floor((level - 1) / 4) + 1));
}

function startingWealthBc(level) {
  const table = DATA.config.economy.starting_wealth_bc;
  if (table[String(level)] !== undefined) return table[String(level)];
  const points = Object.keys(table).map(Number).sort((a, b) => a - b);
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i], b = points[i + 1];
    if (level >= a && level <= b) {
      const t = (level - a) / (b - a);
      return Math.round(table[String(a)] + (table[String(b)] - table[String(a)]) * t);
    }
  }
  return table[String(points[0])];
}

function skillCapForLevel(level) {
  const caps = DATA.config.secondary_skills.level_caps;
  let cap = 1;
  Object.keys(caps).map(Number).sort((a, b) => a - b).forEach(lvl => {
    if (level >= lvl) cap = caps[String(lvl)];
  });
  return cap;
}

function skillRankCost(rank) {
  const steps = DATA.config.secondary_skills.rank_step_costs;
  let sum = 0;
  for (let i = 0; i < rank; i++) sum += steps[i] || steps[steps.length - 1];
  return sum;
}

function attrPointBuyCost(attrs) {
  const costs = DATA.config.attribute_point_buy.costs;
  return ATTR_KEYS.reduce((acc, k) => acc + (costs[String(attrs[k])] ?? 0), 0);
}

function upgradeSlotsAllowed(level) {
  return DATA.config.attribute_point_buy.upgrade_levels.filter(l => level >= l).length * 2;
}

function effectiveAttrs() {
  const out = { ...state.baseAttrs };
  const allowed = upgradeSlotsAllowed(state.level);
  state.upgrades.slice(0, allowed).forEach(k => {
    if (out[k] !== undefined) out[k] += 1;
  });
  return out;
}

function getOrigin() {
  return DATA.origins.origins.find(o => o.id === state.origin) || DATA.origins.origins[0];
}

function getArchetype() {
  return DATA.archetypes.archetypes.find(a => a.id === state.archetype) || DATA.archetypes.archetypes[0];
}

function isFeatAffine(feat) {
  return !feat.archetypes || feat.archetypes.length === 0 || feat.archetypes.includes("all") || feat.archetypes.includes(state.archetype);
}

function featEffectiveCost(feat) {
  const delta = DATA.config.pools.feat_cost_off_archetype_delta || 1;
  const affine = isFeatAffine(feat);
  return { cost: feat.cost + (affine ? 0 : delta), overcost: !affine, delta: affine ? 0 : delta };
}

function poolABudget() {
  const p = DATA.config.pools;
  return p.pool_a_base + (state.level - 1) * p.pool_a_per_level;
}

function poolASpent() {
  let total = getOrigin().cost_a || 0;
  Object.entries(state.feats).forEach(([id, count]) => {
    if (count <= 0) return;
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (f) total += featEffectiveCost(f).cost * count;
  });
  return total;
}

function flawBonusB() {
  const cap = DATA.config.pools.flaw_pool_b_cap;
  let sum = 0;
  state.flaws.forEach(fid => {
    const fl = DATA.feats.flaws.find(x => x.id === fid);
    if (fl) sum += fl.pool_b_bonus || 0;
  });
  return Math.min(cap, sum);
}

function poolBBudget() {
  const p = DATA.config.pools;
  const tier = tierForLevel(state.level);
  const intVal = Math.max(0, effectiveAttrs().INT || 0);
  return p.pool_b_base + (state.level - 1) * p.pool_b_per_level + intVal * tier + flawBonusB();
}

function poolBSpent() {
  let total = getOrigin().cost_b || 0;
  Object.values(state.skills).forEach(r => { total += skillRankCost(r); });
  Object.entries(state.poolBUtilities).forEach(([id, count]) => {
    if (count <= 0) return;
    const u = DATA.feats.pool_b_utilities.find(x => x.id === id);
    if (u) total += u.cost * count;
  });
  return total;
}

function allGearFlat() {
  const cats = ["weapons", "armors", "shields", "consumables", "magic_items"];
  const list = [];
  cats.forEach(c => (DATA.gear[c] || []).forEach(item => list.push({ ...item, _cat: c })));
  return list;
}

function gearSpentBc() {
  const map = new Map(allGearFlat().map(i => [i.id, i]));
  let sum = 0;
  Object.entries(state.gear).forEach(([id, count]) => {
    if (count <= 0) return;
    const item = map.get(id);
    if (item) sum += (item.bc || 0) * count;
  });
  return sum;
}

function attunedCount() {
  const map = new Map((DATA.gear.magic_items || []).map(i => [i.id, i]));
  let c = 0;
  Object.entries(state.gear).forEach(([id, count]) => {
    const it = map.get(id);
    if (it && it.attune && count > 0) c += count;
  });
  return c;
}

function hasFeatByName(name) {
  const target = name.trim().toLowerCase();
  return DATA.feats.pool_a_feats.some(f => f.name.trim().toLowerCase() === target && (state.feats[f.id] || 0) > 0);
}

function evalAtom(atom, attrs) {
  const s = atom.trim();
  let m;
  if ((m = s.match(/^max\((\w+),\s*(\w+)\)\s*>=\s*(-?\d+)$/i))) {
    return Math.max(attrs[m[1].toUpperCase()] ?? 0, attrs[m[2].toUpperCase()] ?? 0) >= Number(m[3]);
  }
  if ((m = s.match(/^(STR|DEX|VIG|INT|PRE)\s*>=\s*(-?\d+)$/i))) {
    return (attrs[m[1].toUpperCase()] ?? 0) >= Number(m[2]);
  }
  if ((m = s.match(/^([A-Za-z][A-Za-z /'-]*?)\s+R(\d+)$/))) {
    return (state.skills[m[1].trim()] || 0) >= Number(m[2]);
  }
  return hasFeatByName(s);
}

function evalPrereq(expr, attrs) {
  if (!expr) return true;
  // Convert boolean grammar into JS evaluation safely after validating tokens
  const parts = expr.split(/(\(|\)|\band\b|\bor\b)/i);
  const js = parts.map(p => {
    const t = p.trim();
    if (!t) return "";
    if (t === "(" || t === ")") return t;
    if (/^and$/i.test(t)) return "&&";
    if (/^or$/i.test(t)) return "||";
    return evalAtom(t, attrs) ? "true" : "false";
  }).join(" ");
  try {
    return Boolean(Function(`"use strict"; return (${js});`)());
  } catch {
    return true;
  }
}

function checkFeatEligibility(feat) {
  const attrs = effectiveAttrs();
  const tier = tierForLevel(state.level);
  const picks = state.feats[feat.id] || 0;
  const reasons = [];

  if (feat.min_level && state.level < feat.min_level) reasons.push(`Nv ${feat.min_level}`);
  if (feat.prerequisites && !evalPrereq(feat.prerequisites, attrs)) reasons.push(feat.prerequisites);
  if (!feat.repeatable && picks >= 1) reasons.push("Ya elegida");
  if (feat.max_picks && picks >= feat.max_picks) reasons.push(`Máx ${feat.max_picks}`);
  // D-56 / Core 8.1 1/Tier cap for Iron Vitality, Effort Reserve I & II
  if ((feat.id === "feat_toughness" || feat.id === "feat_reserve_1" || feat.id === "feat_reserve_2") && picks >= tier) {
    reasons.push(`1/Escalón (${tier})`);
  }

  const { cost } = featEffectiveCost(feat);
  const remA = poolABudget() - poolASpent();
  const canAfford = remA >= cost;
  if (!canAfford && (picks === 0 || feat.repeatable) && reasons.length === 0) reasons.push(`Sin A (${cost})`);

  const canAdd = reasons.length === 0 && canAfford;
  const eligible = reasons.length === 0;
  return { eligible, canAdd, reasons, picks };
}

function computeDerived() {
  const cfg = DATA.config;
  const attrs = effectiveAttrs();
  const tier = tierForLevel(state.level);
  const origin = getOrigin();

  let hp = 22 + 3 * attrs.VIG + state.level * (6 + attrs.VIG);
  if (origin.id === "dwarf") hp += 4 + (tier - 1);
  // Bonus HP from picked feats (e.g. Iron Vitality)
  Object.entries(state.feats).forEach(([id, count]) => {
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (f && f.bonus_hp && count > 0) hp += f.bonus_hp * count;
  });

  let effort = cfg.effort_base + cfg.effort_per_level * state.level;
  Object.entries(state.feats).forEach(([id, count]) => {
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (f && f.bonus_effort && count > 0) effort += f.bonus_effort * count;
  });

  // Equipped armor & shield (take best selected)
  const armorList = (DATA.gear.armors || []).filter(a => (state.gear[a.id] || 0) > 0);
  const shieldList = (DATA.gear.shields || []).filter(s => (state.gear[s.id] || 0) > 0);
  const bestArmor = armorList.sort((a, b) => (b.def_bonus + b.dr) - (a.def_bonus + a.dr))[0];
  const bestShield = shieldList.sort((a, b) => b.def_bonus - a.def_bonus)[0];

  const guardKey = bestArmor && bestArmor.guard_attr ? bestArmor.guard_attr : "DEX";
  const guardAttr = guardKey === "INT" ? attrs.INT : attrs.DEX;
  const armorDef = bestArmor ? bestArmor.def_bonus : 0;
  const shieldDef = bestShield ? bestShield.def_bonus : 0;
  let dr = bestArmor ? bestArmor.dr : 0;
  if (origin.id === "drakido" && (!bestArmor || bestArmor.category === "Light" || bestArmor.category === "None")) dr += 1;

  const sizeMod = origin.size === "Large" ? 1 : origin.size === "Small" ? -1 : 0;
  const firmAttr = Math.floor((attrs.STR + attrs.VIG + 1) / 2);
  const resAttr = Math.floor((attrs.INT + attrs.PRE + 1) / 2);
  const defense = cfg.base_defense + guardAttr + armorDef + shieldDef + (tier - 1);
  const firmness = cfg.base_firmness + firmAttr + (tier - 1) + sizeMod;
  const resolve = cfg.base_resolve + resAttr + (tier - 1);

  const maxAttr = Math.max(attrs.DEX, attrs.INT);
  let reactions = cfg.reactions_base;
  cfg.reactions_attr_thresholds.forEach(t => { if (maxAttr >= t) reactions += 1; });

  const breatherHp = Math.floor(hp * cfg.breather.hp_pct);
  const breatherEffort = Math.floor(effort * cfg.breather.effort_pct);
  const attuneMax = 2 + tier;

  return {
    attrs, tier, hp, effort, defense, firmness, resolve, dr,
    guardKey, guardAttr, armorDef, shieldDef, bestArmor, bestShield,
    firmAttr, resAttr, sizeMod, reactions, breatherHp, breatherEffort, attuneMax,
    rvMax: cfg.tier_max_rv[String(tier)] || 4,
    wealthBc: startingWealthBc(state.level),
    initBonus: maxAttr,
    exhLimit: 5 + Math.max(0, attrs.VIG),
    blockDr: bestShield ? (bestShield.block_dr || 0) : 0,
    hpBasePart: 22 + 3 * attrs.VIG,
    hpLevelPart: state.level * (6 + attrs.VIG),
    hpBonusPart: hp - (22 + 3 * attrs.VIG + state.level * (6 + attrs.VIG)),
    effortBasePart: cfg.effort_base + cfg.effort_per_level * state.level,
    effortBonusPart: effort - (cfg.effort_base + cfg.effort_per_level * state.level)
  };
}

function renderTopBar() {
  const d = computeDerived();
  const aSpent = poolASpent(), aMax = poolABudget();
  const bSpent = poolBSpent(), bMax = poolBBudget();
  const bcSpent = gearSpentBc(), bcMax = d.wealthBc;

  document.getElementById("badge-tier").innerHTML = `E<strong>${d.tier}</strong>`;
  document.getElementById("badge-hp").innerHTML = `PV <strong>${d.hp}</strong>`;
  document.getElementById("badge-effort").innerHTML = `Esf <strong>${d.effort}</strong>`;

  const setBudget = (id, label, spent, max) => {
    const el = document.getElementById(id);
    el.innerHTML = `${label} <strong>${spent}/${max}</strong>`;
    el.className = "pill " + (spent > max ? "err" : spent === max ? "ok" : "");
  };
  setBudget("badge-pool-a", "A", aSpent, aMax);
  setBudget("badge-pool-b", "B", bSpent, bMax);
  setBudget("badge-bc", "Bc", bcSpent, bcMax);
}

function renderAttrsTab() {
  const pb = DATA.config.attribute_point_buy;
  const eff = effectiveAttrs();
  const spent = attrPointBuyCost(state.baseAttrs);
  const negs = ATTR_KEYS.filter(k => state.baseAttrs[k] < 0).length;

  const budgetEl = document.getElementById("attr-budget");
  budgetEl.textContent = `${spent} / ${pb.budget} pts · Neg ${negs}/${pb.max_negatives}`;
  budgetEl.className = "pill " + (spent > pb.budget || negs > pb.max_negatives ? "err" : spent === pb.budget ? "ok" : "");

  document.getElementById("attr-list").innerHTML = ATTR_KEYS.map(k => {
    const base = state.baseAttrs[k];
    const up = eff[k] - base;
    return `
      <div class="attr-row">
        <span class="attr-code">${ATTR_ES[k]}</span>
        <span class="item-meta">Base ${base >= 0 ? "+" : ""}${base}${up > 0 ? ` (+${up} Nv)` : ""} · Coste ${pb.costs[String(base)] ?? 0}</span>
        <div class="attr-controls">
          <button type="button" class="icon-btn" data-attr-dec="${k}" ${base <= pb.min ? "disabled" : ""}>−</button>
          <span class="attr-val">${eff[k] >= 0 ? "+" : ""}${eff[k]}</span>
          <button type="button" class="icon-btn" data-attr-inc="${k}" ${base >= pb.max ? "disabled" : ""}>+</button>
        </div>
      </div>`;
  }).join("");

  // Level-up attribute upgrades
  const allowed = upgradeSlotsAllowed(state.level);
  const cap = state.level >= pb.cap_high_level ? pb.cap_high : pb.cap_low;
  const upBox = document.getElementById("upgrade-box");
  if (allowed > 0) {
    upBox.innerHTML = `
      <div class="card-title"><span>Mejoras por nivel (tope +${cap})</span><span class="pill">${state.upgrades.length}/${allowed}</span></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${ATTR_KEYS.map(k => `<button type="button" data-up-add="${k}" ${state.upgrades.length >= allowed || eff[k] >= cap ? "disabled" : ""}>+1 ${ATTR_ES[k]}</button>`).join("")}
        <button type="button" data-up-clear class="danger" ${state.upgrades.length === 0 ? "disabled" : ""}>Limpiar</button>
      </div>`;
  } else {
    upBox.innerHTML = "";
  }

  // Origins
  const curOrigin = getOrigin();
  document.getElementById("origin-cost").textContent = `${curOrigin.cost_a}A · ${curOrigin.cost_b}B`;
  document.getElementById("origin-list").innerHTML = DATA.origins.origins.map(o => {
    const sel = o.id === state.origin;
    return `
      <div class="item-row ${sel ? "selected" : ""}">
        <div>
          <div class="item-head">
            <span class="item-name">${o.name_es}</span>
            <span class="tag">${o.size}</span>
            <span class="tag cost">${o.cost_a}A</span>
            <span class="tag cost">${o.cost_b}B</span>
          </div>
          <div class="item-meta">${o.traits.map(t => `${t.name}: ${t.effect}`).join(" · ") || "Sin rasgos fijos"}</div>
        </div>
        <div class="item-actions">
          <button type="button" class="${sel ? "primary" : ""}" data-origin="${o.id}">${sel ? "Elegido" : "Elegir"}</button>
        </div>
      </div>`;
  }).join("");

  // Skills
  const capRank = skillCapForLevel(state.level);
  document.getElementById("skill-cap").textContent = `Tope R${capRank}`;
  const skills = DATA.feats.skills || DATA.feats.core_skills || [];
  document.getElementById("skills-grid").innerHTML = skills.map(sk => {
    const r = state.skills[sk] || 0;
    const remB = poolBBudget() - poolBSpent();
    const nextStep = DATA.config.secondary_skills.rank_step_costs[r] || 4;
    const canInc = r < capRank && remB >= nextStep;
    return `
      <div class="skill-row ${!canInc && r === 0 ? "ineligible" : ""}">
        <span class="skill-name">${sk}</span>
        <div class="skill-ctrl">
          <button type="button" class="icon-btn" data-sk-dec="${sk}" ${r <= 0 ? "disabled" : ""}>−</button>
          <span class="qty">R${r}</span>
          <button type="button" class="icon-btn" data-sk-inc="${sk}" ${!canInc ? "disabled" : ""}>+</button>
        </div>
      </div>`;
  }).join("");

  // Pool B utilities
  document.getElementById("pool-b-list").innerHTML = (DATA.feats.pool_b_utilities || []).map(u => {
    const c = state.poolBUtilities[u.id] || 0;
    const remB = poolBBudget() - poolBSpent();
    const canAdd = remB >= u.cost;
    return `
      <div class="item-row ${c > 0 ? "selected" : ""} ${!canAdd && c === 0 ? "ineligible" : ""}">
        <div>
          <div class="item-head"><span class="item-name">${u.name}</span><span class="tag cost">${u.cost}B</span></div>
          <div class="item-meta">${u.effect}</div>
        </div>
        <div class="item-actions">
          <button type="button" class="icon-btn" data-pb-dec="${u.id}" ${c <= 0 ? "disabled" : ""}>−</button>
          <span class="qty">${c}</span>
          <button type="button" class="icon-btn" data-pb-inc="${u.id}" ${!canAdd ? "disabled" : ""}>+</button>
        </div>
      </div>`;
  }).join("");

  // Flaws
  const fCap = DATA.config.pools.flaw_pool_b_cap;
  const fBonus = flawBonusB();
  document.getElementById("flaw-cap").textContent = `+${fBonus} / +${fCap} B`;
  document.getElementById("flaws-list").innerHTML = (DATA.feats.flaws || []).map(fl => {
    const sel = state.flaws.includes(fl.id);
    const blocked = !sel && fBonus >= fCap;
    return `
      <div class="item-row ${sel ? "selected" : ""} ${blocked ? "ineligible" : ""}">
        <div>
          <div class="item-head"><span class="item-name">${fl.name}</span><span class="tag affine">+${fl.pool_b_bonus}B</span></div>
          <div class="item-meta">${fl.effect}</div>
        </div>
        <div class="item-actions">
          <button type="button" class="${sel ? "danger" : ""}" data-flaw="${fl.id}" ${blocked ? "disabled" : ""}>${sel ? "Quitar" : "Tomar"}</button>
        </div>
      </div>`;
  }).join("");
}

function renderFeatsTab() {
  const q = ui.featSearch.trim().toLowerCase();
  const list = DATA.feats.pool_a_feats.map(f => {
    const elig = checkFeatEligibility(f);
    const costInfo = featEffectiveCost(f);
    const affine = isFeatAffine(f);
    return { f, elig, costInfo, affine };
  }).filter(({ f, elig, affine }) => {
    if (ui.featFilter === "affine" && !affine) return false;
    if (ui.featFilter === "eligible" && !elig.eligible) return false;
    if (ui.featFilter === "selected" && elig.picks === 0) return false;
    if (q && !(f.name.toLowerCase().includes(q) || (f.effect || "").toLowerCase().includes(q))) return false;
    return true;
  });

  // Sort: eligible first (selected or available), ineligible strictly last
  list.sort((a, b) => {
    const aRank = a.elig.canAdd || a.elig.picks > 0 ? 0 : (a.elig.eligible ? 1 : 2);
    const bRank = b.elig.canAdd || b.elig.picks > 0 ? 0 : (b.elig.eligible ? 1 : 2);
    if (aRank !== bRank) return aRank - bRank;
    if (a.affine !== b.affine) return a.affine ? -1 : 1;
    return a.f.name.localeCompare(b.f.name);
  });

  document.getElementById("feat-list").innerHTML = list.map(({ f, elig, costInfo, affine }) => {
    const isInelig = !elig.eligible && elig.picks === 0;
    const costTag = costInfo.overcost
      ? `<span class="tag overcost">${costInfo.cost}A (+${costInfo.delta})</span>`
      : `<span class="tag cost">${costInfo.cost}A</span>`;
    const reqTag = elig.reasons.length && elig.picks === 0
      ? `<span class="tag req-fail">${elig.reasons.join(" · ")}</span>`
      : "";
    return `
      <div class="item-row ${elig.picks > 0 ? "selected" : ""} ${isInelig ? "ineligible" : ""}">
        <div>
          <div class="item-head">
            <span class="item-name">${f.name}</span>
            ${costTag}
            ${affine ? `<span class="tag affine">Afín</span>` : ""}
            ${f.min_level > 1 ? `<span class="tag">Nv ${f.min_level}</span>` : ""}
            ${f.repeatable ? `<span class="tag">Repetible${f.max_picks ? ` (máx ${f.max_picks})` : ""}</span>` : ""}
            ${reqTag}
          </div>
          <div class="item-meta">${f.effect}${f.prerequisites ? ` · Req: ${f.prerequisites}` : ""}</div>
        </div>
        <div class="item-actions">
          ${elig.picks > 0 ? `<button type="button" class="icon-btn" data-feat-dec="${f.id}">−</button><span class="qty">${elig.picks}</span>` : ""}
          <button type="button" class="icon-btn ${elig.picks > 0 ? "" : "primary"}" data-feat-inc="${f.id}" ${!elig.canAdd ? "disabled" : ""}>+</button>
        </div>
      </div>`;
  }).join("");
}

function renderGearTab() {
  const d = computeDerived();
  const cat = ui.gearCat;
  const q = ui.gearSearch.trim().toLowerCase();
  const remBc = d.wealthBc - gearSpentBc();
  const attUsed = attunedCount();
  document.getElementById("attune-pill").textContent = `Sint. ${attUsed}/${d.attuneMax}`;

  const raw = (DATA.gear[cat] || []).filter(item => {
    if (!q) return true;
    return item.name.toLowerCase().includes(q) || JSON.stringify(item).toLowerCase().includes(q);
  }).map(item => {
    const qty = state.gear[item.id] || 0;
    const reasons = [];
    if (item.bc > remBc && qty === 0) reasons.push(`Bc (${item.bc})`);
    if (item.str_req && d.attrs.STR < item.str_req) reasons.push(`FUE ${item.str_req}`);
    if (item.attune && qty === 0 && attUsed >= d.attuneMax) reasons.push("Límite sint.");
    const tlDiff = (item.tl || 0) - (DATA.gear.pilot_tl || 1);
    if (tlDiff >= (DATA.config.economy.tl_nm_block_delta || 2)) reasons.push(`TL ${item.tl}`);
    const eligible = reasons.length === 0;
    return { item, qty, reasons, eligible, canAdd: (item.bc <= remBc) && (!item.str_req || d.attrs.STR >= item.str_req) && (!item.attune || attUsed < d.attuneMax) && tlDiff < 2 };
  });

  raw.sort((a, b) => {
    const ar = a.qty > 0 || a.eligible ? 0 : 1;
    const br = b.qty > 0 || b.eligible ? 0 : 1;
    if (ar !== br) return ar - br;
    return (a.item.bc || 0) - (b.item.bc || 0);
  });

  document.getElementById("gear-list").innerHTML = raw.map(({ item, qty, reasons, eligible, canAdd }) => {
    const meta = [];
    if (item.die) meta.push(`1d${item.die} · ${item.hands}M · Alc ${item.range_zones}`);
    if (item.def_bonus !== undefined && cat === "armors") meta.push(`${item.category} · Def +${item.def_bonus} · RD ${item.dr} · FUE ${item.str_req || 0}`);
    if (item.block_dr !== undefined) meta.push(`Def +${item.def_bonus} · Bloq ${item.block_dr}`);
    if (item.effect) meta.push(item.effect);
    if (item.slot) meta.push(`Ranura: ${item.slot}${item.attune ? " · Sint." : ""}`);
    if (item.traits && item.traits.length) meta.push(item.traits.join(", "));
    return `
      <div class="item-row ${qty > 0 ? "selected" : ""} ${!eligible && qty === 0 ? "ineligible" : ""}">
        <div>
          <div class="item-head">
            <span class="item-name">${item.name}</span>
            <span class="tag cost">${item.bc} Bc</span>
            ${reasons.length && qty === 0 ? `<span class="tag req-fail">${reasons.join(" · ")}</span>` : ""}
          </div>
          <div class="item-meta">${meta.join(" · ")}</div>
        </div>
        <div class="item-actions">
          ${qty > 0 ? `<button type="button" class="icon-btn" data-gear-dec="${item.id}">−</button><span class="qty">${qty}</span>` : ""}
          <button type="button" class="icon-btn" data-gear-inc="${item.id}" ${!canAdd ? "disabled" : ""}>+</button>
        </div>
      </div>`;
  }).join("");
}

function getPowerSlotPools() {
  const tier = tierForLevel(state.level);
  const tierMaxRv = DATA.config.tier_max_rv[String(tier)] || 4;
  const pools = [];

  // Origin: Gnome Arcane Curiosity (+1 Cantrip RV <= 1)
  if (state.origin === "gnome") {
    pools.push({ id: "origin_gnome", label: "Trucos (Gnomo)", min_rv: 0, max_rv: 1, cap: 1, used: 0 });
  }

  // Feats with pack definitions or cantrip bonus
  Object.entries(state.feats).forEach(([id, count]) => {
    if (count <= 0) return;
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (!f) return;
    if (f.id === "feat_sig_wizard_formulas") {
      pools.push({ id: f.id, label: "Trucos (Fórmulas)", min_rv: 0, max_rv: 1, cap: count, used: 0 });
    } else if (f.pack) {
      const effMax = Math.min(f.pack.max_rv, tierMaxRv);
      if (f.pack.min_rv <= effMax) {
        const shortLabel = f.name
          .replace("Power Pack", "")
          .replace("Greater ", "+")
          .replace("Cantrip Pack", "Trucos")
          .replace("Potent Power", "Potente")
          .replace("Apex Power", "Ápice")
          .trim() || f.name;
        pools.push({
          id: f.id,
          label: `${shortLabel} (RV ${f.pack.min_rv}–${effMax})`,
          min_rv: f.pack.min_rv,
          max_rv: effMax,
          cap: f.pack.count * count,
          used: 0
        });
      }
    }
  });

  // Sort narrowest RV range first for optimal slot packing
  pools.sort((a, b) => (a.max_rv - a.min_rv) - (b.max_rv - b.min_rv) || a.min_rv - b.min_rv);
  return { pools, tierMaxRv };
}

function evaluatePowerSlots() {
  const { pools, tierMaxRv } = getPowerSlotPools();
  const powerMap = new Map((DATA.powers.prebuilt_powers || []).map(p => [p.id, p]));
  const selected = state.powers.map(id => powerMap.get(id)).filter(Boolean);

  // Assign highest-RV / most constrained selected powers first
  const unassigned = [];
  const assignedIds = new Set();
  const sortedSel = [...selected].sort((a, b) => b.rv - a.rv);
  sortedSel.forEach(p => {
    const slot = pools.find(pl => pl.used < pl.cap && p.rv >= pl.min_rv && p.rv <= pl.max_rv);
    if (slot) {
      slot.used += 1;
      assignedIds.add(p.id);
    } else {
      unassigned.push(p);
    }
  });

  const canPickRv = (rv) => {
    if (rv > tierMaxRv) return { ok: false, reason: `RV > ${tierMaxRv}` };
    const slot = pools.find(pl => pl.used < pl.cap && rv >= pl.min_rv && rv <= pl.max_rv);
    if (!slot) {
      return { ok: false, reason: pools.length === 0 ? "Sin dote de poder" : `Sin cupo RV ${rv}` };
    }
    return { ok: true, reason: "" };
  };

  return { pools, tierMaxRv, unassigned, assignedIds, canPickRv };
}

function renderPowersTab() {
  const d = computeDerived();
  const arch = getArchetype();
  const q = ui.powerSearch.trim().toLowerCase();
  const slotInfo = evaluatePowerSlots();
  document.getElementById("rv-cap-pill").textContent = `RV máx ${d.rvMax}`;

  const slotsBar = document.getElementById("power-slots-bar");
  if (slotsBar) {
    if (slotInfo.pools.length === 0) {
      slotsBar.innerHTML = `<span class="pill warn">Cupos: 0 (elige dote Pack)</span>`;
    } else {
      slotsBar.innerHTML = slotInfo.pools.map(pl => {
        const cls = pl.used >= pl.cap ? "warn" : "ok";
        return `<span class="pill ${cls}">${pl.label}: <strong>${pl.used}/${pl.cap}</strong></span>`;
      }).join("");
    }
  }

  const starterSet = new Set(arch.starter_powers || []);
  const list = (DATA.powers.prebuilt_powers || []).map(p => {
    const selected = state.powers.includes(p.id);
    const sameArch = p.archetype === state.archetype || starterSet.has(p.id);
    const pick = selected ? { ok: true, reason: "" } : slotInfo.canPickRv(p.rv);
    const overflow = selected && !slotInfo.assignedIds.has(p.id);
    return { p, selected, sameArch, eligible: pick.ok, reason: pick.reason, overflow };
  }).filter(({ p, selected, sameArch }) => {
    if (ui.powerFilter === "archetype" && !sameArch) return false;
    if (ui.powerFilter === "selected" && !selected) return false;
    if (q && !(p.name.toLowerCase().includes(q) || (p.effect || "").toLowerCase().includes(q))) return false;
    return true;
  });

  list.sort((a, b) => {
    const ar = a.selected || a.eligible ? 0 : 1;
    const br = b.selected || b.eligible ? 0 : 1;
    if (ar !== br) return ar - br;
    if (a.sameArch !== b.sameArch) return a.sameArch ? -1 : 1;
    return a.p.rv - b.p.rv;
  });

  document.getElementById("power-list").innerHTML = list.map(({ p, selected, sameArch, eligible, reason, overflow }) => `
    <div class="item-row ${selected ? "selected" : ""} ${!eligible && !selected ? "ineligible" : ""}">
      <div>
        <div class="item-head">
          <span class="item-name">${p.name}</span>
          <span class="tag cost">RV ${p.rv}</span>
          <span class="tag">Esf ${p.effort_cost}</span>
          <span class="tag">${p.actions} Acc</span>
          <span class="tag">${p.target}</span>
          ${sameArch ? `<span class="tag affine">Arquetipo</span>` : ""}
          ${!eligible && !selected ? `<span class="tag req-fail">${reason}</span>` : ""}
          ${overflow ? `<span class="tag req-fail">Sin cupo</span>` : ""}
        </div>
        <div class="item-meta">${p.effect}</div>
      </div>
      <div class="item-actions">
        <button type="button" class="${selected ? "danger" : "primary"}" data-power="${p.id}" ${!eligible && !selected ? "disabled" : ""}>${selected ? "Quitar" : "Añadir"}</button>
      </div>
    </div>`).join("");
}

function renderSummaryTab() {
  const d = computeDerived();
  const origin = getOrigin();
  const arch = getArchetype();
  const aSpent = poolASpent(), aMax = poolABudget();
  const bSpent = poolBSpent(), bMax = poolBBudget();
  const bcSpent = gearSpentBc(), bcMax = d.wealthBc;
  const issues = [];
  const pb = DATA.config.attribute_point_buy;
  const pbCost = attrPointBuyCost(state.baseAttrs);
  if (pbCost > pb.budget) issues.push(`Atributos: ${pbCost}/${pb.budget}`);
  if (aSpent > aMax) issues.push(`Pool A excedido: ${aSpent}/${aMax}`);
  if (bSpent > bMax) issues.push(`Pool B excedido: ${bSpent}/${bMax}`);
  if (bcSpent > bcMax) issues.push(`Bc excedido: ${bcSpent}/${bcMax}`);
  const slotCheck = evaluatePowerSlots();
  if (slotCheck.unassigned.length > 0) issues.push(`Poderes sin cupo: ${slotCheck.unassigned.length}`);

  const featRows = Object.entries(state.feats).filter(([, c]) => c > 0).map(([id, c]) => {
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (!f) return "";
    const ci = featEffectiveCost(f);
    return `<tr><td>${f.name}</td><td>${c}</td><td>${ci.cost * c}A${ci.overcost ? ` <span class="tag overcost">+${ci.delta * c}</span>` : ""}</td><td>${f.effect}</td></tr>`;
  }).join("");

  const gearMap = new Map(allGearFlat().map(i => [i.id, i]));
  const gearRows = Object.entries(state.gear).filter(([, c]) => c > 0).map(([id, c]) => {
    const g = gearMap.get(id);
    if (!g) return "";
    return `<tr><td>${g.name}</td><td>${c}</td><td>${g.bc * c} Bc</td></tr>`;
  }).join("");

  const powerRows = state.powers.map(pid => {
    const p = DATA.powers.prebuilt_powers.find(x => x.id === pid);
    if (!p) return "";
    return `<tr><td>${p.name}</td><td>RV ${p.rv}</td><td>${p.effort_cost} Esf</td><td>${p.effect}</td></tr>`;
  }).join("");

  document.getElementById("summary-content").innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:12px;">
      ${issues.length ? `<div class="error-banner" style="margin:0;flex:1;">${issues.join(" · ")}</div>` : `<div class="pill ok">LEGAL</div>`}
      <button type="button" class="primary" id="btn-export-sheet-summary">Exportar hoja de personaje (.html)</button>
    </div>
    <div class="summary-grid">
      <div class="kpi"><div class="kpi-label">Arquetipo / Origen</div><div class="kpi-val" style="font-size:15px;">${arch.name_es} · ${origin.name_es}</div></div>
      <div class="kpi"><div class="kpi-label">PV máx</div><div class="kpi-val">${d.hp}</div></div>
      <div class="kpi"><div class="kpi-label">Esfuerzo</div><div class="kpi-val">${d.effort}</div></div>
      <div class="kpi"><div class="kpi-label">Respiro</div><div class="kpi-val" style="font-size:16px;">+${d.breatherHp} PV · +${d.breatherEffort} Esf</div></div>
      <div class="kpi"><div class="kpi-label">Def / Fir / Res</div><div class="kpi-val">${d.defense} / ${d.firmness} / ${d.resolve}</div></div>
      <div class="kpi"><div class="kpi-label">RD / Reacc. / Init</div><div class="kpi-val">${d.dr} / ${d.reactions} / ${d.initBonus >= 0 ? "+" : ""}${d.initBonus}</div></div>
    </div>
    <div class="grid-2">
      <div class="card">
        <h2 class="card-title"><span>Dotes (${aSpent}/${aMax}A)</span></h2>
        <table class="table-compact"><thead><tr><th>Dote</th><th>#</th><th>Coste</th><th>Efecto</th></tr></thead><tbody>${featRows || "<tr><td colspan='4'>—</td></tr>"}</tbody></table>
      </div>
      <div class="card">
        <h2 class="card-title"><span>Equipo (${bcSpent}/${bcMax} Bc)</span></h2>
        <table class="table-compact"><thead><tr><th>Objeto</th><th>#</th><th>Coste</th></tr></thead><tbody>${gearRows || "<tr><td colspan='3'>—</td></tr>"}</tbody></table>
      </div>
    </div>
    <div class="card" style="margin-top:14px;">
      <h2 class="card-title"><span>Poderes conocidos</span></h2>
      <table class="table-compact"><thead><tr><th>Poder</th><th>RV</th><th>Esf</th><th>Efecto</th></tr></thead><tbody>${powerRows || "<tr><td colspan='4'>—</td></tr>"}</tbody></table>
    </div>`;
}

function renderAll() {
  renderTopBar();
  renderAttrsTab();
  renderFeatsTab();
  renderGearTab();
  renderPowersTab();
  renderSummaryTab();
}

function bindEvents() {
  // Tabs
  document.querySelectorAll(".tab-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
      document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
      btn.classList.add("active");
      document.getElementById(btn.dataset.tab).classList.add("active");
    });
  });

  // Top menu dropdown
  const menuBtn = document.getElementById("menu-toggle");
  const menuDrop = document.getElementById("menu-dropdown");
  menuBtn.addEventListener("click", e => { e.stopPropagation(); menuDrop.classList.toggle("open"); });
  document.addEventListener("click", () => menuDrop.classList.remove("open"));

  // Basics
  document.getElementById("char-name").addEventListener("input", e => { state.name = e.target.value; });
  document.getElementById("char-level").addEventListener("change", e => {
    state.level = Math.min(20, Math.max(1, Number(e.target.value) || 1));
    e.target.value = state.level;
    renderAll();
  });
  document.getElementById("char-archetype").addEventListener("change", e => {
    state.archetype = e.target.value;
    renderAll();
  });
  document.getElementById("char-origin").addEventListener("change", e => {
    state.origin = e.target.value;
    renderAll();
  });

  // Export / Load / Reset
  document.getElementById("btn-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ ...state, derived: computeDerived() }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${(state.name || "personaje").toLowerCase().replace(/[^a-z0-9]+/g, "_")}_nv${state.level}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  document.getElementById("btn-export-sheet").addEventListener("click", exportCharacterSheetHtml);
  document.getElementById("btn-load").addEventListener("click", () => document.getElementById("file-load").click());
  document.getElementById("file-load").addEventListener("change", e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(reader.result);
        state = { ...createDefaultState(), ...parsed };
        delete state.derived;
        syncHeaderInputs();
        renderAll();
      } catch {
        alert("JSON inválido.");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  });
  document.getElementById("btn-reset").addEventListener("click", () => {
    state = createDefaultState();
    syncHeaderInputs();
    renderAll();
  });

  // Filters
  document.getElementById("feat-search").addEventListener("input", e => { ui.featSearch = e.target.value; renderFeatsTab(); });
  document.querySelectorAll(".filter-btn").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".filter-btn").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); ui.featFilter = b.dataset.featFilter; renderFeatsTab();
  }));
  document.getElementById("gear-search").addEventListener("input", e => { ui.gearSearch = e.target.value; renderGearTab(); });
  document.querySelectorAll(".gear-cat-btn").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".gear-cat-btn").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); ui.gearCat = b.dataset.gearCat; renderGearTab();
  }));
  document.getElementById("power-search").addEventListener("input", e => { ui.powerSearch = e.target.value; renderPowersTab(); });
  document.querySelectorAll(".power-filter-btn").forEach(b => b.addEventListener("click", () => {
    document.querySelectorAll(".power-filter-btn").forEach(x => x.classList.remove("active"));
    b.classList.add("active"); ui.powerFilter = b.dataset.powerFilter; renderPowersTab();
  }));

  // Delegated clicks
  document.body.addEventListener("click", e => {
    const t = e.target.closest("button");
    if (!t) return;
    if (t.dataset.attrDec) { state.baseAttrs[t.dataset.attrDec] -= 1; renderAll(); }
    else if (t.dataset.attrInc) { state.baseAttrs[t.dataset.attrInc] += 1; renderAll(); }
    else if (t.dataset.upAdd) { state.upgrades.push(t.dataset.upAdd); renderAll(); }
    else if (t.hasAttribute("data-up-clear")) { state.upgrades = []; renderAll(); }
    else if (t.dataset.origin) { state.origin = t.dataset.origin; syncHeaderInputs(); renderAll(); }
    else if (t.dataset.skDec) {
      const k = t.dataset.skDec; state.skills[k] = Math.max(0, (state.skills[k] || 0) - 1);
      if (!state.skills[k]) delete state.skills[k];
      renderAll();
    } else if (t.dataset.skInc) {
      const k = t.dataset.skInc; state.skills[k] = (state.skills[k] || 0) + 1;
      renderAll();
    } else if (t.dataset.pbDec) {
      const k = t.dataset.pbDec; state.poolBUtilities[k] = Math.max(0, (state.poolBUtilities[k] || 0) - 1);
      if (!state.poolBUtilities[k]) delete state.poolBUtilities[k];
      renderAll();
    } else if (t.dataset.pbInc) {
      const k = t.dataset.pbInc; state.poolBUtilities[k] = (state.poolBUtilities[k] || 0) + 1;
      renderAll();
    } else if (t.dataset.flaw) {
      const id = t.dataset.flaw;
      state.flaws = state.flaws.includes(id) ? state.flaws.filter(x => x !== id) : [...state.flaws, id];
      renderAll();
    } else if (t.dataset.featDec) {
      const id = t.dataset.featDec; state.feats[id] = Math.max(0, (state.feats[id] || 0) - 1);
      if (!state.feats[id]) delete state.feats[id];
      renderAll();
    } else if (t.dataset.featInc) {
      const id = t.dataset.featInc; state.feats[id] = (state.feats[id] || 0) + 1;
      renderAll();
    } else if (t.dataset.gearDec) {
      const id = t.dataset.gearDec; state.gear[id] = Math.max(0, (state.gear[id] || 0) - 1);
      if (!state.gear[id]) delete state.gear[id];
      renderAll();
    } else if (t.dataset.gearInc) {
      const id = t.dataset.gearInc; state.gear[id] = (state.gear[id] || 0) + 1;
      renderAll();
    } else if (t.id === "btn-export-sheet-summary") {
      exportCharacterSheetHtml();
    } else if (t.dataset.power) {
      const id = t.dataset.power;
      if (state.powers.includes(id)) {
        state.powers = state.powers.filter(x => x !== id);
      } else {
        const pw = (DATA.powers.prebuilt_powers || []).find(x => x.id === id);
        if (pw && evaluatePowerSlots().canPickRv(pw.rv).ok) {
          state.powers = [...state.powers, id];
        }
      }
      renderAll();
    }
  });
}

function syncHeaderInputs() {
  document.getElementById("char-name").value = state.name;
  document.getElementById("char-level").value = state.level;
  document.getElementById("char-archetype").value = state.archetype;
  document.getElementById("char-origin").value = state.origin;
}

async function init() {
  const files = {
    config: "../datos/config_balance.json",
    archetypes: "../datos/arquetipos.json",
    origins: "../datos/origenes.json",
    feats: "../datos/dotes.json",
    gear: "../datos/equipo.json",
    powers: "../datos/poderes.json"
  };
  try {
    const entries = await Promise.all(Object.entries(files).map(async ([k, url]) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`${url} (${res.status})`);
      return [k, await res.json()];
    }));
    entries.forEach(([k, v]) => { DATA[k] = v; });

    document.getElementById("char-archetype").innerHTML = DATA.archetypes.archetypes
      .map(a => `<option value="${a.id}">${a.name_es}</option>`).join("");
    document.getElementById("char-origin").innerHTML = DATA.origins.origins
      .map(o => `<option value="${o.id}">${o.name_es}</option>`).join("");

    syncHeaderInputs();
    bindEvents();
    renderAll();
  } catch (err) {
    const banner = document.getElementById("load-error");
    banner.classList.remove("hidden");
    banner.innerHTML = `No se pudo leer <code>../datos/*.json</code> (${err.message}). Ejecuta <code>iniciar.bat</code> / <code>iniciar.command</code> o <code>python -m http.server 8000</code> desde la carpeta de la herramienta y abre <code>http://localhost:8000/</code>.`;
  }
}

function escHtml(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function fmtSigned(n) {
  return n >= 0 ? `+${n}` : `${n}`;
}

function exportCharacterSheetHtml() {
  const d = computeDerived();
  const origin = getOrigin();
  const arch = getArchetype();
  const attrs = d.attrs;
  const rank = d.tier - 1;
  const isCaster = Boolean(arch.is_caster);
  const aSpent = poolASpent(), aMax = poolABudget();
  const bSpent = poolBSpent(), bMax = poolBBudget();
  const bcSpent = gearSpentBc();
  const attUsed = attunedCount();
  const sizeEs = origin.size === "Large" ? "Grande" : origin.size === "Small" ? "Pequeño" : "Mediano";
  const strikeBonus = DATA.config.tier_strike_bonus[String(d.tier)] || { extra_dice: 0, flat: 0 };
  const atkAttr = arch.primary_attrs && arch.primary_attrs.includes("DEX") && !arch.primary_attrs.includes("STR") ? attrs.DEX : Math.max(attrs.STR, attrs.DEX);
  const atkTotal = atkAttr + rank;
  const projTotal = attrs.INT + rank;
  const potTotal = attrs.PRE + rank;

  // Selected weapons
  const weapons = (DATA.gear.weapons || []).filter(w => (state.gear[w.id] || 0) > 0);
  const weaponRows = weapons.slice(0, 5).map(w => {
    const diceCount = 1 + (strikeBonus.extra_dice || 0);
    const dmgAttrVal = w.damage_attr === "Rank" ? rank : (attrs[w.damage_attr] ?? 0);
    const traitsStr = (w.traits || []).join(", ");
    return `<tr><td>${escHtml(w.name)}${traitsStr ? ` <span class="note">(${escHtml(traitsStr)})</span>` : ""}</td><td>${diceCount}d${w.die}${fmtSigned(dmgAttrVal)}</td><td>${w.range_zones}</td><td>${escHtml(w.crit_effect || "—")}</td></tr>`;
  });
  while (weaponRows.length < 3) weaponRows.push(`<tr><td style="height:16px;"></td><td></td><td></td><td></td></tr>`);

  // Powers
  const powerObjs = state.powers.map(id => DATA.powers.prebuilt_powers.find(p => p.id === id)).filter(Boolean);
  const powerRows = powerObjs.slice(0, 8).map(p =>
    `<tr><td>${escHtml(p.name)}</td><td>${p.actions}</td><td>${p.rv}</td><td>${p.effort_cost}</td><td>${escHtml(p.target)}</td><td>${escHtml(p.effect)}</td></tr>`
  );
  while (powerRows.length < 5) powerRows.push(`<tr><td style="height:16px;"></td><td></td><td></td><td></td><td></td><td></td></tr>`);

  // Feats (Pool A)
  const featObjs = Object.entries(state.feats).filter(([, c]) => c > 0).map(([id, c]) => {
    const f = DATA.feats.pool_a_feats.find(x => x.id === id);
    if (!f) return null;
    const ci = featEffectiveCost(f);
    return { f, c, ci };
  }).filter(Boolean);
  const featRows = featObjs.map(({ f, c, ci }) =>
    `<tr><td>${escHtml(f.name)}${c > 1 ? ` ×${c}` : ""}</td><td>${ci.cost * c}${ci.overcost ? "*" : ""}</td><td>${escHtml(f.effect)}</td></tr>`
  );
  while (featRows.length < 9) featRows.push(`<tr><td style="height:16px;"></td><td></td><td></td></tr>`);

  // Bonus log rows (origin + armor/shield)
  const bonusRows = [];
  if (origin.traits && origin.traits.length) {
    origin.traits.forEach(tr => bonusRows.push(`<tr><td>Origen</td><td>—</td><td>${escHtml(tr.name)}: ${escHtml(tr.effect)}</td></tr>`));
  }
  if (d.bestArmor) bonusRows.push(`<tr><td>Def/RD</td><td>+${d.bestArmor.def_bonus}/RD ${d.bestArmor.dr}</td><td>${escHtml(d.bestArmor.name)}</td></tr>`);
  if (d.bestShield) bonusRows.push(`<tr><td>Def/Bloq</td><td>+${d.bestShield.def_bonus}/${d.bestShield.block_dr}</td><td>${escHtml(d.bestShield.name)}</td></tr>`);
  while (bonusRows.length < 5) bonusRows.push(`<tr><td style="height:16px;"></td><td></td><td></td></tr>`);

  // Skills (2 columns matching physical sheet)
  const skillsList = (DATA.feats.skills || DATA.feats.core_skills || []);
  const half = Math.ceil(skillsList.length / 2);
  const skillRowHtml = (sk) => {
    if (!sk) return `<td></td><td></td><td></td>`;
    const r = state.skills[sk] || 0;
    return `<td>${escHtml(sk)}</td><td>${r > 0 ? `R${r}` : ""}</td><td>${r > 0 ? `+${r * 2}` : ""}</td>`;
  };
  const skillTableRows = [];
  for (let i = 0; i < half; i++) {
    skillTableRows.push(`<tr>${skillRowHtml(skillsList[i])}${skillRowHtml(skillsList[i + half])}</tr>`);
  }

  // Flaws & Utilities
  const flawNames = state.flaws.map(id => {
    const fl = (DATA.feats.flaws || []).find(x => x.id === id);
    return fl ? `${fl.name} (+${fl.pool_b_bonus}B)` : null;
  }).filter(Boolean);
  const utilNames = Object.entries(state.poolBUtilities).filter(([, c]) => c > 0).map(([id, c]) => {
    const u = (DATA.feats.pool_b_utilities || []).find(x => x.id === id);
    return u ? `${u.name}${c > 1 ? ` ×${c}` : ""} (${u.cost * c}B)` : null;
  }).filter(Boolean);

  // 11 Gear Slots mapping
  const slotMap = {
    Armor: "", "Main Hand": "", "Off Hand": "", Head: "",
    Neck: "", Cloak: "", Hands: "", Belt: "",
    "Ring 1": "", "Ring 2": "", Feet: ""
  };
  const slotAtt = {};
  if (d.bestArmor) slotMap.Armor = d.bestArmor.name;
  if (weapons[0]) slotMap["Main Hand"] = weapons[0].name;
  if (d.bestShield) slotMap["Off Hand"] = d.bestShield.name;
  else if (weapons[1]) slotMap["Off Hand"] = weapons[1].name;
  (DATA.gear.magic_items || []).forEach(mi => {
    if ((state.gear[mi.id] || 0) <= 0) return;
    if (mi.slot && slotMap[mi.slot] !== undefined) {
      slotMap[mi.slot] = slotMap[mi.slot] ? `${slotMap[mi.slot]}, ${mi.name}` : mi.name;
      if (mi.attune) slotAtt[mi.slot] = true;
    }
  });
  const consumables = (DATA.gear.consumables || []).filter(c => (state.gear[c.id] || 0) > 0)
    .map(c => `${c.name} ×${state.gear[c.id]}`).join(", ");
  const sq = (checked) => `<span class="sq">${checked ? "✓" : ""}</span>`;
  const effortBoxes = Array.from({ length: Math.max(20, d.effort) }, () => `<span class="sq"></span>`).join("");

  const sheetHtml = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8"/>
<title>Kerno TTRPG — ${escHtml(state.name || "Personaje")} (Nv ${state.level})</title>
<style>
  @page { size: A4; margin: 10mm; }
  * { box-sizing: border-box; }
  body { font-family: "Segoe UI", Arial, sans-serif; color: #111827; background: #f3f4f6; margin: 0; padding: 12px; font-size: 11px; line-height: 1.25; }
  .page { background: #ffffff; max-width: 190mm; margin: 0 auto 14px auto; padding: 8mm; border: 1.5px solid #1e3a5f; box-shadow: 0 2px 6px rgba(0,0,0,0.08); page-break-after: always; }
  .page:last-child { page-break-after: auto; }
  @media print { body { background: #fff; padding: 0; } .page { box-shadow: none; margin: 0; border: none; max-width: 100%; padding: 0; } .no-print { display: none !important; } }
  .print-bar { max-width: 190mm; margin: 0 auto 10px auto; text-align: right; }
  .print-bar button { background: #1e3a5f; color: #fff; border: none; border-radius: 4px; padding: 6px 14px; font-weight: 700; cursor: pointer; }
  header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 2.5px solid #1e3a5f; padding-bottom: 4px; margin-bottom: 8px; }
  header h1 { margin: 0; font-size: 20px; color: #1e3a5f; letter-spacing: 0.5px; }
  header .sub { font-size: 10px; color: #475569; font-weight: 600; }
  .grid-4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: 7px; }
  .grid-5 { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-bottom: 7px; }
  .grid-3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; margin-bottom: 7px; }
  .grid-2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; margin-bottom: 7px; }
  .box { border: 1px solid #64748b; border-radius: 3px; padding: 4px 6px; background: #fff; }
  .box h2 { margin: 0 0 4px 0; font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.4px; color: #1e3a5f; border-bottom: 1px solid #cbd5e1; padding-bottom: 2px; }
  .field-label { font-size: 8px; color: #475569; text-transform: uppercase; font-weight: 700; display: block; }
  .line { border-bottom: 1px solid #94a3b8; min-height: 15px; width: 100%; font-weight: 700; font-size: 10.5px; padding-top: 1px; }
  .attr-card { border: 1.5px solid #1e3a5f; border-radius: 4px; text-align: center; padding: 4px; }
  .attr-card .name { font-weight: 700; font-size: 10px; color: #1e3a5f; }
  .attr-card .total-box { border: 2px solid #1e3a5f; background: #eff6ff; height: 24px; line-height: 20px; margin: 3px auto; width: 46px; border-radius: 3px; font-weight: 800; font-size: 13px; color: #0f172a; }
  .attr-card .hint { font-size: 7.5px; color: #475569; }
  .formula-row { display: flex; align-items: center; gap: 2px; flex-wrap: wrap; margin-top: 3px; }
  .term { border: 1px solid #94a3b8; border-radius: 2px; text-align: center; min-width: 26px; padding: 2px 3px; }
  .term .t-lbl { font-size: 6.4px; color: #475569; display: block; text-transform: uppercase; }
  .term .t-val { height: 13px; font-weight: 700; font-size: 10.5px; }
  .op { font-weight: 700; color: #334155; font-size: 10px; }
  .total-pill { border: 2px solid #b45309; background: #fef3c7; border-radius: 3px; min-width: 36px; text-align: center; padding: 2px 3px; margin-left: auto; }
  .total-pill .t-lbl { font-size: 6.5px; font-weight: 700; color: #92400e; display: block; }
  .total-pill .t-val { height: 15px; font-size: 12px; font-weight: 800; }
  .crit-pill { border: 1.5px solid #991b1b; background: #fef2f2; border-radius: 3px; min-width: 34px; text-align: center; padding: 2px 3px; }
  .crit-pill .t-lbl { font-size: 6.2px; font-weight: 700; color: #991b1b; display: block; }
  .crit-pill .t-val { height: 15px; font-size: 11px; font-weight: 800; }
  .sit-bar { display: grid; grid-template-columns: repeat(13, 1fr); border: 1.5px solid #1e3a5f; border-radius: 3px; overflow: hidden; text-align: center; font-size: 8px; font-weight: 700; margin-bottom: 7px; }
  .sit-bar div { padding: 3px 1px; border-right: 1px solid #cbd5e1; }
  .sit-bar .neg { background: #fee2e2; color: #991b1b; }
  .sit-bar .zero { background: #e2e8f0; color: #0f172a; }
  .sit-bar .pos { background: #dcfce7; color: #166534; }
  table { width: 100%; border-collapse: collapse; font-size: 8.6px; }
  th, td { border: 1px solid #94a3b8; padding: 2px 3px; text-align: left; vertical-align: top; }
  th { background: #1e3a5f; color: #fff; font-size: 7.8px; }
  .check-row { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 3px; }
  .sq { width: 12px; height: 12px; border: 1px solid #475569; display: inline-block; text-align: center; font-size: 8px; line-height: 10px; font-weight: 700; }
  .note { font-size: 7.4px; color: #475569; margin-top: 2px; }
  .exh-table td { text-align: center; font-size: 7.6px; padding: 2px; }
</style>
</head>
<body>
<div class="print-bar no-print"><button onclick="window.print()">Imprimir / Guardar PDF</button></div>

<div class="page">
  <header>
    <h1>KERNO TTRPG — Hoja de Jugador</h1>
    <div class="sub">MOTOR 1d30 · GRADOS ±15 · RONDAS 10 s (IN-GAME) · BILANCOS (Bc)</div>
  </header>

  <div class="grid-4">
    <div class="box"><span class="field-label">Nombre del Personaje</span><div class="line">${escHtml(state.name || "Personaje")}</div></div>
    <div class="box"><span class="field-label">Origen (Coste A/B) · Tamaño</span><div class="line">${escHtml(origin.name_es)} (${origin.cost_a}A/${origin.cost_b}B) · ${sizeEs}</div></div>
    <div class="box"><span class="field-label">Arquetipo</span><div class="line">${escHtml(arch.name_es)}</div><div class="note" style="margin-top:3px;"><strong>Disc. Principal:</strong> ${sq(!isCaster)} Armas &nbsp; ${sq(isCaster)} Poderes</div></div>
    <div class="box"><span class="field-label">Nivel · Escalón (1–5) · Rango Comb.</span><div class="line">Nv ${state.level} · E${d.tier} · +${rank}</div></div>
  </div>

  <div class="grid-5">
    <div class="attr-card"><div class="name">FUERZA (FUE)</div><div class="total-box">${fmtSigned(attrs.STR)}</div><div class="hint">CC · Bloqueo · Firmeza</div></div>
    <div class="attr-card"><div class="name">DESTREZA (DES)</div><div class="total-box">${fmtSigned(attrs.DEX)}</div><div class="hint">Dist. · Esquiva · Init/Rxn</div></div>
    <div class="attr-card"><div class="name">VIGOR (VIG)</div><div class="total-box">${fmtSigned(attrs.VIG)}</div><div class="hint">PV · Firmeza · Agotam.</div></div>
    <div class="attr-card"><div class="name">INTELECTO (INT)</div><div class="total-box">${fmtSigned(attrs.INT)}</div><div class="hint">Proyectar · Temple · Bolsa B</div></div>
    <div class="attr-card"><div class="name">PRESENCIA (PRE)</div><div class="total-box">${fmtSigned(attrs.PRE)}</div><div class="hint">Potencia · Temple · Moral</div></div>
  </div>

  <div class="field-label" style="margin-bottom:2px;">Dado Situacional (Ventaja 1–6 / Desventaja 1–6 se cancelan peldaño a peldaño · máx. 1 dado · 1d2 = impar/par)</div>
  <div class="sit-bar">
    <div class="neg">Desv. 6<br/>(−1d12)</div><div class="neg">Desv. 5<br/>(−1d10)</div><div class="neg">Desv. 4<br/>(−1d8)</div><div class="neg">Desv. 3<br/>(−1d6)</div><div class="neg">Desv. 2<br/>(−1d4)</div><div class="neg">Desv. 1<br/>(−1d2)</div>
    <div class="zero">0</div>
    <div class="pos">Vent. 1<br/>(+1d2)</div><div class="pos">Vent. 2<br/>(+1d4)</div><div class="pos">Vent. 3<br/>(+1d6)</div><div class="pos">Vent. 4<br/>(+1d8)</div><div class="pos">Vent. 5<br/>(+1d10)</div><div class="pos">Vent. 6<br/>(+1d12)</div>
  </div>

  <div class="grid-3">
    <div class="box">
      <h2>Defensa (Armas y apuntados)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">Base</span><div class="t-val">14</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Guardia</span><div class="t-val">${d.guardAttr}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Arm.</span><div class="t-val">${d.armorDef}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Esc.</span><div class="t-val">${d.shieldDef}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">DEF</span><div class="t-val">${d.defense}</div></div>
        <div class="crit-pill"><span class="t-lbl">CRÍT+15</span><div class="t-val">${d.defense + 15}</div></div>
      </div>
      <div class="note">Guardia: ${d.guardKey === "INT" ? "INT" : "DES"} según armadura.</div>
    </div>
    <div class="box">
      <h2>Firmeza (Maniobras físicas)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">Base</span><div class="t-val">14</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">⌊(F+V+1)/2⌋</span><div class="t-val">${d.firmAttr}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Tam.</span><div class="t-val">${d.sizeMod}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">FIRM</span><div class="t-val">${d.firmness}</div></div>
        <div class="crit-pill"><span class="t-lbl">CRÍT+15</span><div class="t-val">${d.firmness + 15}</div></div>
      </div>
      <div class="note">Tamaño: Pequeño −1 · Mediano 0 · Grande +1.</div>
    </div>
    <div class="box">
      <h2>Temple (Mental / Miedo / Magia)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">Base</span><div class="t-val">14</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">⌊(I+P+1)/2⌋</span><div class="t-val">${d.resAttr}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">TEMP</span><div class="t-val">${d.resolve}</div></div>
        <div class="crit-pill"><span class="t-lbl">CRÍT+15</span><div class="t-val">${d.resolve + 15}</div></div>
      </div>
      <div class="note">Daño mental ignora RD de armadura.</div>
    </div>
  </div>

  <div class="grid-3">
    <div class="box">
      <h2>Puntos de Vida (PV)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">22+[3×V]</span><div class="t-val">${d.hpBasePart}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Nv×(6+V)</span><div class="t-val">${d.hpLevelPart}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bonos</span><div class="t-val">${d.hpBonusPart}</div></div>
        <div class="total-pill"><span class="t-lbl">MÁX PV</span><div class="t-val">${d.hp}</div></div>
      </div>
      <div class="formula-row" style="margin-top:4px;">
        <div class="term" style="flex:1;"><span class="t-lbl">PV Actuales</span><div class="t-val">${d.hp}</div></div>
        <div class="term"><span class="t-lbl">RD Arm.</span><div class="t-val">${d.dr}</div></div>
        <div class="term"><span class="t-lbl">Bloqueo</span><div class="t-val">${d.blockDr}</div></div>
      </div>
      <div class="note">Moribundo (0 PV): 1d30+VIG vs CD 15 · Estabilizar: Medicina CD 15 · Marcas: <span class="sq"></span> <span class="sq"></span> <span class="sq"></span></div>
    </div>
    <div class="box">
      <h2>Esfuerzo (= Maná en Fantasía)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">6+Nv</span><div class="t-val">${d.effortBasePart}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bonos</span><div class="t-val">${d.effortBonusPart}</div></div>
        <div class="total-pill"><span class="t-lbl">MÁX ESF</span><div class="t-val">${d.effort}</div></div>
      </div>
      <div class="check-row">${effortBoxes}</div>
      <div class="note">Actual: ${d.effort} | A 0 Esf: armas, maniobras y Trucos siguen activos.</div>
    </div>
    <div class="box">
      <h2>Iniciativa · Reacciones · Respiro</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">DES/INT</span><div class="t-val">${d.initBonus}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">INIT</span><div class="t-val">${fmtSigned(d.initBonus)}</div></div>
        <div class="term" style="margin-left:4px;"><span class="t-lbl">Rxn</span><div class="t-val">${d.reactions}</div></div>
      </div>
      <div class="formula-row" style="margin-top:4px;">
        <div class="term" style="flex:1;"><span class="t-lbl">Respiro +⌊35% PV⌋</span><div class="t-val">+${d.breatherHp}</div></div>
        <div class="term" style="flex:1;"><span class="t-lbl">+⌊25% Esf⌋</span><div class="t-val">+${d.breatherEffort}</div></div>
      </div>
      <div class="note">Bloqueo: máx. 1/ronda (2 Muro) · Defenderse: Desv. 2 al próx. ataque.</div>
    </div>
  </div>

  <div class="box" style="margin-bottom:7px;">
    <h2>Sobreesfuerzo y Agotamiento (Límite = 5 + máx(0, VIG): ${d.exhLimit} · Máx. 1 nivel recuperado por día)</h2>
    <table class="exh-table">
      <tr><th>I</th><th>II</th><th>III</th><th>IV</th><th>V</th><th>VI+</th></tr>
      <tr>
        <td><span class="sq"></span> Desv. 1 todo</td>
        <td><span class="sq"></span> Desv. 2 todo</td>
        <td><span class="sq"></span> Desv. 3 y máx. 2 Acc.</td>
        <td><span class="sq"></span> Desv. 4 y máx. 2 Acc.</td>
        <td><span class="sq"></span> Desv. 6 y máx. 2 Acc.</td>
        <td><span class="sq"></span> Inconsciente al límite</td>
      </tr>
    </table>
  </div>

  <div class="grid-2">
    <div class="box">
      <h2>Ataques con Arma (PAM plana: 2.º −7 / −5 Ágil · 3.º −14 / −10 Ágil · Crít: +máx. dado)</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">Atrib.</span><div class="t-val">${atkAttr}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">ATAQUE</span><div class="t-val">${fmtSigned(atkTotal)}</div></div>
      </div>
      <table style="margin-top:4px;">
        <tr><th>Arma / Rasgos</th><th>Daño</th><th>Alc.</th><th>Efecto Crítico</th></tr>
        ${weaponRows.join("")}
      </table>
      <div class="note">Grupos daño: <strong>[Maestría]</strong> + <strong>[Precisión (1.er atq.)]</strong> + <strong>[Equipo]</strong>.</div>
    </div>
    <div class="box">
      <h2>Proyección y Potencia de Poderes</h2>
      <div class="formula-row">
        <div class="term"><span class="t-lbl">INT</span><div class="t-val">${attrs.INT}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">PROYEC.</span><div class="t-val">${fmtSigned(projTotal)}</div></div>
      </div>
      <div class="formula-row" style="margin-top:4px;">
        <div class="term"><span class="t-lbl">PRE</span><div class="t-val">${attrs.PRE}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Rango</span><div class="t-val">${rank}</div></div><span class="op">+</span>
        <div class="term"><span class="t-lbl">Bono</span><div class="t-val">0</div></div>
        <div class="total-pill"><span class="t-lbl">POTENCIA</span><div class="t-val">${fmtSigned(potTotal)}</div></div>
      </div>
      <div class="note">AoE opcional: ⌊total/2⌋. Redondeo siempre abajo.</div>
    </div>
  </div>

  <div class="grid-2" style="margin-bottom:0;">
    <div class="box">
      <h2>Poderes y Técnicas (Trucos = 0 Esf.)</h2>
      <table>
        <tr><th style="width:24%;">Nombre</th><th>Acc.</th><th>RV</th><th>Esf.</th><th>Obj.</th><th>Efecto</th></tr>
        ${powerRows.join("")}
      </table>
    </div>
    <div class="box">
      <h2>Registro de Bonos (Origen: dotes, origen, equipo)</h2>
      <table>
        <tr><th style="width:22%;">Estadística</th><th style="width:18%;">Bono</th><th>Origen exacto</th></tr>
        ${bonusRows.join("")}
      </table>
    </div>
  </div>
</div>

<div class="page">
  <header>
    <h1>KERNO TTRPG — Reverso de Ficha</h1>
    <div class="sub">BOLSAS ESTANCAS A / B · 11 HUECOS · BILANCOS (Bc) · MÓDULOS</div>
  </header>

  <div class="grid-2">
    <div class="box">
      <h2>Bolsa A — Tot: ${aMax} / Gast: ${aSpent} / Res: ${aMax - aSpent}</h2>
      <div class="note">Menor 2 · Estándar 3 · Mayor 5 (* = +1 otro arquetipo).</div>
      <table style="margin-top:4px;">
        <tr><th style="width:30%;">Dote / Rasgo</th><th style="width:12%;">Coste</th><th>Resumen</th></tr>
        ${featRows.join("")}
      </table>
    </div>
    <div class="box">
      <h2>Bolsa B — ${bSpent}/${bMax} · Res: ${bMax - bSpent}</h2>
      <div class="note">Competencias R1–R8 (+2 por rango). Costes peldaño: 1,1,2,2,3,3,4,4.</div>
      <table style="margin-top:4px;">
        <tr><th>Competencia</th><th>R</th><th>Tot.</th><th>Competencia</th><th>R</th><th>Tot.</th></tr>
        ${skillTableRows.join("")}
      </table>
      <div style="margin-top:4px;">
        <span class="field-label">Defectos (solo Bolsa B, máx. +4) y Utilidades</span>
        <div class="line">${escHtml([...flawNames, ...utilNames].join(" · "))}</div>
      </div>
    </div>
  </div>

  <div class="box" style="margin-bottom:7px;">
    <h2>11 Huecos de Equipo · Vinculación Máx. (2 + Escalón): ${attUsed} / ${d.attuneMax} · Bilancos (Bc): ${bcSpent} / ${d.wealthBc}</h2>
    <div class="grid-3" style="margin-bottom:0;">
      <table>
        <tr><th>Hueco</th><th>Objeto / Runa</th><th>Vinc.</th></tr>
        <tr><td>Armadura</td><td>${escHtml(slotMap.Armor)}</td><td>${sq(slotAtt.Armor)}</td></tr>
        <tr><td>Mano Princ.</td><td>${escHtml(slotMap["Main Hand"])}</td><td>${sq(slotAtt["Main Hand"])}</td></tr>
        <tr><td>Mano Sec.</td><td>${escHtml(slotMap["Off Hand"])}</td><td>${sq(slotAtt["Off Hand"])}</td></tr>
        <tr><td>Cabeza</td><td>${escHtml(slotMap.Head)}</td><td>${sq(slotAtt.Head)}</td></tr>
      </table>
      <table>
        <tr><th>Hueco</th><th>Objeto / Runa</th><th>Vinc.</th></tr>
        <tr><td>Cuello</td><td>${escHtml(slotMap.Neck)}</td><td>${sq(slotAtt.Neck)}</td></tr>
        <tr><td>Capa</td><td>${escHtml(slotMap.Cloak)}</td><td>${sq(slotAtt.Cloak)}</td></tr>
        <tr><td>Manos</td><td>${escHtml(slotMap.Hands)}</td><td>${sq(slotAtt.Hands)}</td></tr>
        <tr><td>Cinturón</td><td>${escHtml(slotMap.Belt)}</td><td>${sq(slotAtt.Belt)}</td></tr>
      </table>
      <table>
        <tr><th>Hueco</th><th>Objeto / Runa</th><th>Vinc.</th></tr>
        <tr><td>Anillo 1</td><td>${escHtml(slotMap["Ring 1"])}</td><td>${sq(slotAtt["Ring 1"])}</td></tr>
        <tr><td>Anillo 2</td><td>${escHtml(slotMap["Ring 2"])}</td><td>${sq(slotAtt["Ring 2"])}</td></tr>
        <tr><td>Pies</td><td>${escHtml(slotMap.Feet)}</td><td>${sq(slotAtt.Feet)}</td></tr>
        <tr><td>Suministros</td><td>${escHtml(consumables || "—")}</td><td>—</td></tr>
      </table>
    </div>
  </div>

  <div class="grid-2">
    <div class="box">
      <h2>Módulos Opcionales (Activar si aplica en mesa)</h2>
      <div class="note"><strong>Heridas Graves (Mód. 1):</strong> Crít. ≥${Math.ceil(d.hp * 0.2)} PV (20%) o caer a 0 PV.</div>
      <div class="line"></div>
      <div class="note" style="margin-top:4px;"><strong>Carga en Bultos (Mód. 2):</strong> Máx = 8 + máx(0, FUE) + Tam. = <strong>${8 + Math.max(0, attrs.STR) + d.sizeMod}</strong> · Actual: <strong>____</strong></div>
      <div class="note"><strong>Acompañante (Mód. 3/4):</strong> PV: ____ · Def(Crít)/Firm/Temp: ____/____/____</div>
      <div class="line"></div>
    </div>
    <div class="box">
      <h2>Contadores de Tensión y Notas de Referencia</h2>
      <div class="note"><strong>Progreso:</strong> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> &nbsp; <strong>Amenaza:</strong> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span> <span class="sq"></span></div>
      <div class="note" style="margin-top:3px;"><strong>CD Secundarias:</strong> 10 Triv · 15 Rut · 20 Mod · 25 Dif · 30 Her · 35 Leg</div>
      <div class="note"><strong>TL/NM:</strong> Δ≤−1 (×0,5) · Δ=0 (×1) · Δ=+1 (×4) · Δ≥+2 (bloq.) · Reventa ×0,5</div>
      <div class="note"><strong>Orden Ronda (10 s in-game):</strong> Fase Rápida → Fase Enemiga → Fase Lenta · Tensión: Crít. +2 / Pifia +2</div>
    </div>
  </div>
</div>
</body>
</html>`;

  const blob = new Blob([sheetHtml], { type: "text/html;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `hoja_${(state.name || "personaje").toLowerCase().replace(/[^a-z0-9]+/g, "_")}_nv${state.level}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
}

init();
