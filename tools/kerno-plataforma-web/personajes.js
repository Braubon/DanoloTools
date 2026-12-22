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
  return !feat.archetypes || feat.archetypes.length === 0 || feat.archetypes.includes(state.archetype);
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
  // D-56 1/Tier cap for Iron Vitality (feat_toughness)
  if (feat.id === "feat_toughness" && picks >= tier) reasons.push(`1/Escalón (${tier})`);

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

  const defense = cfg.base_defense + guardAttr + armorDef + shieldDef + (tier - 1);
  const firmness = cfg.base_firmness + Math.max(attrs.STR, attrs.VIG) + (tier - 1) + (origin.id === "kolosano" ? 1 : 0);
  const resolve = cfg.base_resolve + Math.max(attrs.INT, attrs.PRE) + (tier - 1);

  const maxAttr = Math.max(attrs.DEX, attrs.INT);
  let reactions = cfg.reactions_base;
  cfg.reactions_attr_thresholds.forEach(t => { if (maxAttr >= t) reactions += 1; });

  const breatherHp = Math.ceil(hp * cfg.breather.hp_pct);
  const breatherEffort = Math.ceil(effort * cfg.breather.effort_pct);
  const attuneMax = 2 + tier;

  return {
    attrs, tier, hp, effort, defense, firmness, resolve, dr,
    guardKey, reactions, breatherHp, breatherEffort, attuneMax,
    rvMax: cfg.tier_max_rv[String(tier)] || 4,
    wealthBc: startingWealthBc(state.level),
    initBonus: attrs.DEX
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

function renderPowersTab() {
  const d = computeDerived();
  const q = ui.powerSearch.trim().toLowerCase();
  document.getElementById("rv-cap-pill").textContent = `RV máx ${d.rvMax}`;

  const list = (DATA.powers.prebuilt_powers || []).map(p => {
    const selected = state.powers.includes(p.id);
    const sameArch = p.archetype === state.archetype;
    const eligible = p.rv <= d.rvMax;
    return { p, selected, sameArch, eligible };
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

  document.getElementById("power-list").innerHTML = list.map(({ p, selected, sameArch, eligible }) => `
    <div class="item-row ${selected ? "selected" : ""} ${!eligible && !selected ? "ineligible" : ""}">
      <div>
        <div class="item-head">
          <span class="item-name">${p.name}</span>
          <span class="tag cost">RV ${p.rv}</span>
          <span class="tag">Esf ${p.effort_cost}</span>
          <span class="tag">${p.actions} Acc</span>
          <span class="tag">${p.target}</span>
          ${sameArch ? `<span class="tag affine">Arquetipo</span>` : ""}
          ${!eligible ? `<span class="tag req-fail">RV > ${d.rvMax}</span>` : ""}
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
    ${issues.length ? `<div class="error-banner">${issues.join(" · ")}</div>` : `<div class="pill ok" style="display:inline-block;margin-bottom:12px;">LEGAL</div>`}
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
    } else if (t.dataset.power) {
      const id = t.dataset.power;
      state.powers = state.powers.includes(id) ? state.powers.filter(x => x !== id) : [...state.powers, id];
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
    config: "datos/config_balance.json",
    archetypes: "datos/arquetipos.json",
    origins: "datos/origenes.json",
    feats: "datos/dotes.json",
    gear: "datos/equipo.json",
    powers: "datos/poderes.json"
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
    banner.innerHTML = `No se pudo leer <code>datos/*.json</code> (${err.message}). Ejecuta <code>iniciar.bat</code> / <code>iniciar.command</code> o <code>python -m http.server 8000</code> desde la carpeta de la herramienta y abre <code>http://localhost:8000/</code>.`;
  }
}

init();
