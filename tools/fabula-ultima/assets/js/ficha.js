// Piezas de presentación compartidas por el generador, las fichas y la vista de combate.
import { esc, md, ICON, toast } from './ui.js';
import { get, tabla, nombreAtlas } from './db.js';
import { ATR, nivelClase, fmtPrecision, fmtDano, fmtDado, RANURA_NOMBRE, SECCIONES_IMPORTAR } from './rules.js';

const TIPO_HAB = { pasiva: 'Pasiva', accion: 'Acción', reaccion: 'Reacción', otra: 'Especial' };
export const nombreTipoHab = (t) => TIPO_HAB[t] || t || '';

export const nombreDano = (db, id) => (tabla(db, 'tipos_dano').find((x) => x.id === id) || { nombre: id }).nombre;
export const nombreCategoria = (db, id) => (tabla(db, 'categorias_arma').find((x) => x.id === id) || { nombre: id || '' }).nombre;
export const nombreEmocion = (db, id) => (tabla(db, 'emociones').find((x) => x.id === id) || { nombre: id }).nombre;
export const nombreEstado = (db, id) => (tabla(db, 'estados').find((x) => x.id === id) || { nombre: id }).nombre;

export function resumenClases(pj, db) {
  const activas = pj.clases.filter((c) => nivelClase(c) > 0);
  if (!activas.length) return 'Sin clases';
  return activas.map((c) => `${(get(db, 'clases', c.id) || { nombre: c.id }).nombre} ${nivelClase(c)}`).join(' · ');
}

export const atlasTag = (db, rec, mostrar = true) => (mostrar && rec && rec._atlas && rec._atlas !== 'basico'
  ? `<span class="etiqueta-atlas">${esc(nombreAtlas(db, rec._atlas))}</span>` : '');

export function etiquetasClase(def) {
  if (!def || !Array.isArray(def.etiquetas) || !def.etiquetas.length) return '';
  return def.etiquetas.map((t) => `<span class="etiqueta-rol">${esc(t)}</span>`).join('');
}

export function slDots(sl, max) {
  if (max <= 1) return '';
  const n = Math.min(max, 10);
  let h = '<span class="sl" aria-label="SL ' + sl + ' de ' + max + '">';
  for (let i = 1; i <= n; i++) h += `<i class="${i <= sl ? 'on' : ''}"></i>`;
  return h + '</span>';
}

/** Estadísticas principales. estado = { pv, pm, pi } actuales (opcional). */
export function htmlStats(c, pj, { mostrarActual = true } = {}) {
  const e = pj.estado || {};
  const nd = c.incompleto;
  const par = (act, max) => (nd ? '—' : (mostrarActual && act !== null && act !== undefined ? `${act}<small> / ${max}</small>` : `${max}`));
  const sig = (n) => (nd ? '—' : `${n >= 0 ? '+' : ''}${n}`);
  return `<div class="stats">
    <div class="stat pv"><div class="k">PV${nd ? '' : ` <span class="faint">· Crisis ${c.crisis}</span>`}</div><div class="v">${par(e.pv, c.pv_max)}</div></div>
    <div class="stat pm"><div class="k">PM</div><div class="v">${par(e.pm, c.pm_max)}</div></div>
    <div class="stat pi"><div class="k">PI</div><div class="v">${par(e.pi, c.pi_max)}</div></div>
    <div class="stat"><div class="k">DEF</div><div class="v">${nd ? '—' : c.def}</div></div>
    <div class="stat"><div class="k">D. Mág</div><div class="v">${nd ? '—' : c.mdef}</div></div>
    <div class="stat"><div class="k">Inic.</div><div class="v">${sig(c.init)}</div></div>
  </div>`;
}

export function htmlAtributos(c) {
  const d = c.dados || c.actual;
  return '<div class="atributos">' + ATR.map((a) => `
    <div class="atributo"><div class="k">${a}</div><div class="v ${d[a] < c.actual[a] ? 'baja' : ''}">${fmtDado(d[a])}</div>
    <div class="b">${d[a] !== c.actual[a] ? 'de ' + fmtDado(c.actual[a]) : (c.actual[a] !== c.base[a] ? 'base ' + fmtDado(c.base[a]) : '&nbsp;')}</div></div>`).join('') + '</div>';
}

export function htmlAtaques(c, db) {
  return '<div class="lista">' + c.ataques.map((a) => `
    <div class="item">
      <div class="fila entre"><span class="titulo">${esc(a.nombre)}</span>
        <span class="muted small">${esc(nombreCategoria(db, a.categoria))} · ${a.alcance === 'cuerpo' ? 'Cuerpo a cuerpo' : 'A distancia'} · ${a.manos === 2 ? '2 manos' : '1 mano'}${a.marcial ? ' · Marcial' : ''}</span></div>
      <div class="fila mono"><span>${esc(fmtPrecision(a.precision))}</span><span class="faint">→</span><span>${esc(fmtDano(a.dano, db))}</span></div>
      ${a.cualidad ? `<div class="sub">${esc(a.cualidad)}</div>` : ''}
    </div>`).join('') + '</div>';
}

export function htmlDetalles(def) {
  let h = '';
  if (def.detalles) h += '<dl class="detalle">' + def.detalles.map((d) => `<dt>${esc(d.etiqueta)}</dt><dd class="texto">${md(d.texto)}</dd>`).join('') + '</dl>';
  if (def.efecto) h += `<div class="texto">${md(def.efecto)}</div>`;
  return h;
}

export function htmlHabilidad(db, def, sl, { extra = '', abierto = false, derecha = '', clase = '' } = {}) {
  if (!def) return '';
  return `<details class="item ${clase}" ${abierto ? 'open' : ''} data-det="hab:${esc(def.id)}" data-busqueda="${esc((def.nombre + ' ' + (def.efecto || '')).toLowerCase())}">
    <summary><span class="titulo">${esc(def.nombre)}</span>
      ${def.sl_max > 1 ? `<span class="muted small">SL ${sl}/${def.sl_max}</span>` : ''}
      <span class="der">${derecha}<span class="chip">${nombreTipoHab(def.tipo)}</span></span></summary>
    <div class="cuerpo">
      ${def.activacion ? `<p class="small muted"><strong>Activación:</strong> ${esc(def.activacion)}</p>` : ''}
      <div class="texto">${md(def.efecto)}</div>${extra}
    </div></details>`;
}

export function metaConjuro(cj) {
  return [cj.pm ? cj.pm + ' PM' : '', cj.objetivo, cj.duracion, cj.ofensivo ? 'Ofensivo' : ''].filter(Boolean).join(' · ');
}
export function htmlConjuro(db, cj, { derecha = '' } = {}) {
  return `<details class="item" data-det="cj:${esc(cj.id)}" data-tipo="${cj.ofensivo ? 'ofensivo' : 'apoyo'}" data-busqueda="${esc((cj.nombre + ' ' + (cj.efecto || '')).toLowerCase())}"><summary><span class="titulo">${esc(cj.nombre)}</span>
    <span class="muted small">${esc(metaConjuro(cj))}</span><span class="der">${derecha}${atlasTag(db, cj)}</span></summary>
    <div class="cuerpo texto">${md(cj.efecto)}${cj.oportunidad ? `<p><strong>Oportunidad:</strong> ${esc(cj.oportunidad)}</p>` : ''}</div></details>`;
}

export function htmlOpcion(db, op, { derecha = '' } = {}) {
  const meta = op.duracion ? `<span class="muted small">${esc(op.duracion)}</span>` : '';
  return `<details class="item" data-det="op:${esc(op.id)}" data-busqueda="${esc((op.nombre + ' ' + (op.efecto || '') + ' ' + (op.detalles || []).map((d) => d.texto).join(' ')).toLowerCase())}"><summary><span class="titulo">${esc(op.nombre)}</span>${meta}
    <span class="der">${derecha}${atlasTag(db, op)}</span></summary><div class="cuerpo">${htmlDetalles(op)}</div></details>`;
}

/** Línea de características de un objeto según su tipo. */
export function lineaObjeto(o, db) {
  if (!o) return '';
  switch (o._col) {
    case 'armas': return [nombreCategoria(db, o.categoria), fmtPrecision(o.precision), fmtDano(o.dano, db),
      o.manos === 2 ? '2 manos' : '1 mano', o.alcance === 'cuerpo' ? 'Cuerpo a cuerpo' : 'Distancia', o.marcial ? 'Marcial' : ''].filter(Boolean).join(' · ');
    case 'armaduras': {
      const d = (x, k) => (x.fijo !== undefined ? x.fijo : `${k}${x.bonus ? ' +' + x.bonus : ''}`);
      return [`DEF ${d(o.def, 'DES')}`, `D.Mág ${d(o.mdef, 'PER')}`, `Inic. ${o.init || 0}`, o.marcial ? 'Marcial' : ''].filter(Boolean).join(' · ');
    }
    case 'escudos': return [`DEF +${o.def || 0}`, `D.Mág +${o.mdef || 0}`, o.init ? `Inic. ${o.init}` : '', o.marcial ? 'Marcial' : ''].filter(Boolean).join(' · ');
    default: return '';
  }
}

export function htmlObjeto(db, o, { derecha = '', sub = '' } = {}) {
  const coste = o.coste ? `<span class="muted small mono">${o.coste} z</span>` : '';
  const linea = lineaObjeto(o, db);
  const extra = [];
  if (o.descripcion) extra.push(`<p class="muted">${esc(o.descripcion)}</p>`);
  if (o.cualidad) extra.push(`<div class="texto">${md(o.cualidad)}</div>`);
  if (o.efecto) extra.push(`<div class="texto">${md(o.efecto)}</div>`);
  if (o.forma2) extra.push(`<p class="small"><strong>Segunda forma:</strong> ${esc(o.forma2.nombre)} — ${esc(lineaObjeto({ ...o.forma2, _col: 'armas' }, db))}</p>`);
  if (o.personalizaciones && o.personalizaciones.length) extra.push(`<p class="small muted">Personalizaciones: ${esc(o.personalizaciones.join(', '))}</p>`);
  if (o.notas) extra.push(`<p class="small muted">${esc(o.notas)}</p>`);
  return `<details class="item" data-tipo="${esc(o._col || '')}" data-busqueda="${esc((o.nombre + ' ' + linea + ' ' + (o.cualidad || '') + ' ' + (o.efecto || '')).toLowerCase())}"><summary>
    <span><span class="titulo">${esc(o.nombre)}</span>${o.rareza === 'raro' ? ' <span class="chip acento">Raro</span>' : ''}${o.rareza === 'personalizada' ? ' <span class="chip acento">Personalizada</span>' : ''}${o._faltante ? ' <span class="chip err">No encontrado</span>' : ''}
    ${linea ? `<br><span class="muted small mono">${esc(linea)}</span>` : ''}${sub}</span>
    <span class="der">${coste}${atlasTag(db, o)}${derecha}</span></summary>
    <div class="cuerpo">${extra.join('') || '<p class="muted small">Sin cualidad.</p>'}</div></details>`;
}

export function htmlVinculo(db, v) {
  const fuerza = (v.emociones || []).length;
  return `<div class="item fila entre"><span><span class="titulo">${esc(v.hacia || '—')}</span>
    <span class="muted small"> · ${(v.emociones || []).map((e) => esc(nombreEmocion(db, e))).join(', ') || 'sin emociones'}</span></span>
    <span class="chip ${fuerza ? 'acento' : ''}">Fuerza ${fuerza}</span></div>`;
}

export const nombreRanura = (r) => RANURA_NOMBRE[r] || r;

/** Cuerpo HTML del diálogo para elegir qué secciones sobrescribir al importar un JSON. */
export function htmlReemplazo(actual, nuevo, db = null) {
  const nomAct = (actual.identidad && actual.identidad.nombre) || 'Ficha actual';
  const nomNue = (nuevo.identidad && nuevo.identidad.nombre) || 'Archivo nuevo';
  const clasesAct = db ? resumenClases(actual, db) : '';
  const clasesNue = db ? resumenClases(nuevo, db) : '';
  return `<div class="pila">
    <div class="tarjeta" style="padding:10px 12px">
      <div class="small"><strong>Destino:</strong> ${esc(nomAct)} (Nv ${actual.nivel || 5}${clasesAct ? ' · ' + esc(clasesAct) : ''})</div>
      <div class="small muted"><strong>Origen:</strong> ${esc(nomNue)} (Nv ${nuevo.nivel || 5}${clasesNue ? ' · ' + esc(clasesNue) : ''})</div>
    </div>
    <div class="fila entre">
      <span class="small muted">Marca qué apartados quieres sobrescribir:</span>
      <span class="fila" style="gap:6px">
        <button type="button" class="btn peq fantasma" data-rep-preset="build">Solo ficha</button>
        <button type="button" class="btn peq fantasma" data-rep-preset="todo">Marcar todo</button>
      </span>
    </div>
    <div class="lista">${SECCIONES_IMPORTAR.map((s) => `<label class="item fila" style="flex-wrap:nowrap;align-items:flex-start;cursor:pointer">
      <input type="checkbox" name="rep-sec" value="${s.id}" ${s.def ? 'checked' : ''} style="margin-top:3px">
      <span><strong>${esc(s.nombre)}</strong><br><span class="sub">${esc(s.desc)}</span></span>
    </label>`).join('')}</div>
  </div>`;
}

export function abrirDialogoReemplazo(dialogEl, actual, nuevo, db, alConfirmar) {
  if (!dialogEl) return;
  dialogEl.innerHTML = `<div class="cab"><h2>Reemplazar hoja desde JSON</h2><button class="btn icono fantasma" type="button" data-rep-cerrar aria-label="Cerrar">${ICON.x}</button></div>
    <div class="cuerpo-d">${htmlReemplazo(actual, nuevo, db)}</div>
    <div class="pie"><button class="btn" type="button" data-rep-cerrar>Cancelar</button><button class="btn primario" type="button" data-rep-ok>Sobrescribir seleccionados</button></div>`;
  const cerrar = () => { if (dialogEl.open) dialogEl.close(); };
  dialogEl.querySelectorAll('[data-rep-cerrar]').forEach((b) => { b.onclick = cerrar; });
  dialogEl.querySelectorAll('[data-rep-preset]').forEach((b) => {
    b.onclick = () => {
      const todo = b.dataset.repPreset === 'todo';
      dialogEl.querySelectorAll('input[name="rep-sec"]').forEach((c) => {
        c.checked = todo ? true : (SECCIONES_IMPORTAR.find((s) => s.id === c.value)?.def ?? true);
      });
    };
  });
  dialogEl.querySelector('[data-rep-ok]').onclick = async () => {
    const sel = {};
    dialogEl.querySelectorAll('input[name="rep-sec"]').forEach((c) => { sel[c.value] = c.checked; });
    if (!Object.values(sel).some(Boolean)) { toast('Marca al menos un apartado.', 'err'); return; }
    cerrar();
    await alConfirmar(sel);
  };
  if (!dialogEl.open) dialogEl.showModal();
}

function previsualizarZenit(actual, texto) {
  const t = String(texto || '').trim().replace(/\s+/g, '').replace(/−/g, '-');
  if (/^[+-]\d+$/.test(t)) return Math.max(0, actual + Number(t));
  if (/^\d+$/.test(t)) return Math.max(0, Number(t));
  return null;
}

/** Diálogo compartido para modificar los zenits de un personaje manualmente (+N, -N o cantidad exacta). */
export function abrirDialogoZenit(dialogEl, pj, alGuardar) {
  if (!dialogEl || !pj) return;
  const actual = Number(pj.zenit) || 0;
  const nombre = (pj.identidad && pj.identidad.nombre) || 'Personaje';
  const deltas = [-500, -100, -50, 50, 100, 500];
  dialogEl.innerHTML = `<div class="cab"><h2>Zenits · ${esc(nombre)}</h2><button class="btn icono fantasma" type="button" data-zen-cerrar aria-label="Cerrar">${ICON.x}</button></div>
    <div class="cuerpo-d"><div class="pila">
      <div class="fila entre"><span class="muted small">Saldo actual</span><strong class="mono">${actual} z</strong></div>
      <label class="campo"><span>Nuevo saldo o ajuste (+N / -N)</span>
        <input type="text" id="zen-input" value="${actual}" placeholder="Ej. 500, +150, -50" autocomplete="off">
      </label>
      <div class="fila" style="gap:6px">${deltas.map((d) => `<button type="button" class="btn peq" data-zen-delta="${d}">${d > 0 ? `+${d}` : d}</button>`).join('')}</div>
      <div class="small muted">Resultado: <strong class="mono" id="zen-prev">${actual} z</strong></div>
    </div></div>
    <div class="pie"><button class="btn" type="button" data-zen-cerrar>Cancelar</button><button class="btn primario" type="button" data-zen-ok>Guardar</button></div>`;
  const inp = dialogEl.querySelector('#zen-input');
  const prev = dialogEl.querySelector('#zen-prev');
  const btnOk = dialogEl.querySelector('[data-zen-ok]');
  const actualizarPrev = () => {
    const res = previsualizarZenit(actual, inp.value);
    prev.textContent = res === null ? 'Valor no válido' : `${res} z`;
    prev.style.color = res === null ? 'var(--err)' : '';
    btnOk.disabled = res === null;
  };
  const cerrar = () => { if (dialogEl.open) dialogEl.close(); };
  dialogEl.querySelectorAll('[data-zen-cerrar]').forEach((b) => { b.onclick = cerrar; });
  dialogEl.querySelectorAll('[data-zen-delta]').forEach((b) => {
    b.onclick = () => {
      const base = previsualizarZenit(actual, inp.value);
      inp.value = String(Math.max(0, (base === null ? actual : base) + Number(b.dataset.zenDelta)));
      actualizarPrev();
      inp.focus();
    };
  });
  inp.oninput = actualizarPrev;
  inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); if (!btnOk.disabled) btnOk.click(); } };
  btnOk.onclick = async () => {
    const val = inp.value.trim();
    if (previsualizarZenit(actual, val) === null) { toast('Usa un número exacto o +N / -N.', 'err'); return; }
    btnOk.disabled = true;
    try {
      await alGuardar(val);
      cerrar();
    } catch (err) {
      toast((err && err.message) || 'No se pudieron actualizar los zenits.', 'err');
    } finally {
      btnOk.disabled = false;
    }
  };
  if (!dialogEl.open) dialogEl.showModal();
  inp.focus();
  inp.select();
}
