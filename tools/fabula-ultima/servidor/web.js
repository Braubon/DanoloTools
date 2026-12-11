// ---------------------------------------------------------------------------
// Manejadores HTTP de las funciones de Vercel:
//   /api/discord/  → interacciones del bot
//   /api/auth/     → inicio de sesión con Discord (panel del DJ)
//   /api/datos/    → personajes, enemigos y escena de combate para las webs
//
// Permisos en la web (cuenta de Discord):
//   espectador  sin sesión o sin pertenecer al servidor: posiciones e imágenes
//   jugador     miembro del servidor con rol de la partida: fichas y combate de su partida;
//               mueve sus propios PJ
//   dj          rol DJ: administración completa
// ---------------------------------------------------------------------------
import { randomBytes } from 'node:crypto';
import { verificarFirma, api, env, nombreUsuario, rolesDj, API, miembroServidor, listaRolesYCanales } from './discord.js';
import { getJSON, setJSON, del, cmd, kvConfigurado, versionPartida, tocar } from './kv.js';
import { manejarInteraccion } from './bot.js';
import { paraDiscord } from './comandos.js';
import * as P from './personajes.js';
import * as E from './escena.js';
import * as Partidas from './partidas.js';
import { vistaRevelada, exportarPnj, completarHabilidades } from '../assets/js/pnj.js';
import { aplicarValor, R, baseDatos } from './motor.js';

const RUTA_PANEL = '/tools/fabula-ultima/panel/index.html';
const SESION = 'fu_sesion';
const DURACION = 60 * 60 * 24 * 14; // 14 días

// ------------------------------------------------------------------ utilidades
const json = (datos, status = 200, extra = {}) => new Response(JSON.stringify(datos), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra }
});
const error = (msg, status = 400) => json({ error: msg }, status);
const origen = (req) => (env('PUBLIC_URL') || new URL(req.url).origin).replace(/\/$/, '');

function cookies(req) {
  const out = {};
  for (const p of (req.headers.get('cookie') || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  }
  return out;
}
const segura = (req) => new URL(req.url).protocol === 'https:';
const cookie = (req, nombre, valor, maxAge) =>
  `${nombre}=${encodeURIComponent(valor)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${segura(req) ? '; Secure' : ''}`;

async function sesion(req) {
  const t = cookies(req)[SESION];
  if (!t || !/^[a-f0-9]{48}$/.test(t)) return null;
  return getJSON(`fu:sesion:${t}`);
}

/** Sesión y papel del visitante, opcionalmente en el contexto de una partida. */
async function quien(req, partidaId = null) {
  const s = await sesion(req);
  if (!s) return { s: null, rol: 'espectador', miembro: null, partida: null };
  const miembro = await miembroServidor(s.id).catch(() => null);
  if (!partidaId) {
    const esDj = miembro && miembro.esDjGlobal;
    return { s, rol: esDj ? 'dj' : (miembro ? 'jugador' : 'espectador'), miembro, partida: null };
  }
  const partida = await Partidas.obtener(partidaId);
  if (!partida) return { s, rol: 'espectador', miembro, partida: null };
  const rol = Partidas.rolEnPartida(partida, miembro);
  return { s, rol, miembro, partidaId, partida };
}

/** Exige una sesión con rol DJ (global o de la partida indicada). */
async function exigirDj(req, partidaId = null) {
  const q = await quien(req, partidaId);
  if (!q.s) throw error('Inicia sesión con Discord.', 401);
  if (q.rol !== 'dj') throw error(`Tu cuenta no tiene permisos de DJ en esta partida.`, 403);
  return q.s;
}

/** Exige ser miembro con acceso a la partida indicada (jugador o DJ). */
async function exigirMiembro(req, partidaId = null) {
  const q = await quien(req, partidaId);
  if (!q.s) throw error('Inicia sesión con Discord para ver las fichas.', 401);
  if (q.rol === 'espectador' || q.rol === 'bloqueado') throw error('No tienes acceso a esta partida según tus roles en Discord.', 403);
  return q;
}

async function cuerpo(req) {
  try { return await req.json(); } catch (e) { throw error('Cuerpo JSON no válido.'); }
}

const envoltorio = (fn) => async (req) => {
  try { return await fn(req); } catch (e) {
    if (e instanceof Response) return e;
    console.error(e);
    return error(e.message || 'Error interno', 500);
  }
};

// ================================================================== /api/discord/
export const discord = envoltorio(async (req) => {
  if (req.method !== 'POST') return new Response('Endpoint de interacciones de Discord.', { status: 200 });
  const texto = await req.text();
  const ok = await verificarFirma(texto, req.headers.get('x-signature-ed25519'), req.headers.get('x-signature-timestamp'));
  if (!ok) return new Response('Firma no válida', { status: 401 });
  const i = JSON.parse(texto);
  return json(await manejarInteraccion(i, origen(req)));
});

// ================================================================== /api/auth/
export const auth = envoltorio(async (req) => {
  const url = new URL(req.url);
  const accion = url.searchParams.get('accion');
  const redirectUri = `${origen(req)}/api/auth/`;

  // Vuelta desde Discord
  if (url.searchParams.has('code') || url.searchParams.has('error')) {
    const c = cookies(req).fu_oauth || '';
    const [estado, ...resto] = c.split('|');
    const volver = resto.join('|') || RUTA_PANEL;
    const limpiar = cookie(req, 'fu_oauth', '', 0);
    const ir = (destino, extraCookies = []) => new Response(null, { status: 302, headers: [['Location', destino], ['Set-Cookie', limpiar], ...extraCookies.map((x) => ['Set-Cookie', x])] });
    if (url.searchParams.has('error') || !estado || estado !== url.searchParams.get('state')) return ir(`${volver}?login=error`);
    const tok = await fetch(`${API()}/oauth2/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: env('DISCORD_APP_ID'), client_secret: env('DISCORD_CLIENT_SECRET'),
        grant_type: 'authorization_code', code: url.searchParams.get('code'), redirect_uri: redirectUri
      })
    }).then((r) => r.json());
    if (!tok.access_token) return ir(`${volver}?login=error`);
    const u = await api('/users/@me', { auth: `Bearer ${tok.access_token}` });
    const s = { id: u.id, nombre: nombreUsuario(u), avatar: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png?size=64` : null };
    const t = randomBytes(24).toString('hex');
    await setJSON(`fu:sesion:${t}`, s, DURACION);
    await P.registrarUsuario({ id: s.id, nombre: s.nombre });
    return ir(volver, [cookie(req, SESION, t, DURACION)]);
  }

  if (accion === 'entrar') {
    if (!env('DISCORD_APP_ID') || !env('DISCORD_CLIENT_SECRET')) return error('Faltan DISCORD_APP_ID y DISCORD_CLIENT_SECRET en Vercel.', 500);
    const volver = url.searchParams.get('volver') || RUTA_PANEL;
    const destino = volver.startsWith('/') && !volver.startsWith('//') ? volver : RUTA_PANEL;
    const estado = randomBytes(16).toString('hex');
    const q = new URLSearchParams({ client_id: env('DISCORD_APP_ID'), response_type: 'code', scope: 'identify', redirect_uri: redirectUri, state: estado, prompt: 'none' });
    return new Response(null, { status: 302, headers: { Location: `https://discord.com/oauth2/authorize?${q}`, 'Set-Cookie': cookie(req, 'fu_oauth', `${estado}|${destino}`, 600) } });
  }

  if (accion === 'yo') {
    const s = await sesion(req);
    if (!s) return json({ usuario: null, dj: false, rol: 'espectador', partidas: [] });
    let miembro = null, aviso = null;
    try { miembro = await miembroServidor(s.id); } catch (e) { aviso = e.message; }
    const todas = await Partidas.listar();
    const partidasUsuario = todas.map((p) => {
      const rol = Partidas.rolEnPartida(p, miembro);
      return { id: p.id, nombre: p.nombre, descripcion: p.descripcion, rol };
    }).filter((p) => p.rol !== 'bloqueado');
    const esDj = (miembro && miembro.esDjGlobal) || partidasUsuario.some((p) => p.rol === 'dj');
    return json({
      usuario: s,
      dj: esDj,
      rol: esDj ? 'dj' : (partidasUsuario.length ? 'jugador' : 'espectador'),
      partidas: partidasUsuario,
      aviso
    });
  }

  if (accion === 'salir') {
    const t = cookies(req)[SESION];
    if (t) await del(`fu:sesion:${t}`).catch(() => {});
    return json({ ok: true }, 200, { 'Set-Cookie': cookie(req, SESION, '', 0) });
  }
  return error('Acción desconocida.', 404);
});

// ================================================================== /api/datos/
export const datos = envoltorio(async (req) => {
  const url = new URL(req.url);
  const accion = url.searchParams.get('accion');
  const id = url.searchParams.get('id');
  const pId = url.searchParams.get('partida') || 'principal';
  const post = req.method === 'POST';

  switch (accion) {
    // ---------------- gestión de partidas
    case 'partidas': {
      const q = await quien(req);
      const todas = await Partidas.listar();
      const accesibles = todas.map((p) => {
        const rol = Partidas.rolEnPartida(p, q.miembro);
        return {
          id: p.id,
          nombre: p.nombre,
          descripcion: p.descripcion,
          rol,
          activa: p.activa !== false,
          canales: p.canales || [],
          rolJugador: p.rolJugador,
          rolDj: p.rolDj
        };
      }).filter((p) => q.rol === 'dj' || p.rol !== 'bloqueado');
      return json({ partidas: accesibles, actual: pId });
    }
    case 'guardar-partida': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const b = await cuerpo(req);
      return json(await Partidas.guardar(b));
    }
    case 'eliminar-partida': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const b = await cuerpo(req);
      await Partidas.eliminar(b.id);
      return json({ ok: true });
    }
    case 'roles-canales': {
      await exigirDj(req);
      return json(await listaRolesYCanales());
    }

    // ---------------- vista de combate (el contenido depende de la partida y papel)
    case 'campo': {
      const v = Number(url.searchParams.get('v')) || 0;
      const ver = await versionPartida(pId);
      if (v && v === ver) return json({ sinCambios: true, version: ver });
      const q = await quien(req, pId);
      if (q.rol === 'bloqueado') return error('No tienes acceso a esta partida según tus roles en Discord.', 403);
      const comoJugador = q.rol === 'dj' && url.searchParams.get('vista') === 'jugador';
      const salida = await vistaCampo({ ...q, rol: comoJugador ? 'jugador' : q.rol, partidaId: pId });
      return json({ version: ver, rolReal: q.rol, ...salida });
    }
    case 'imagen': {
      const clave = url.searchParams.get('clave') || '';
      const img = /^(pj|pnj):[\w-]{1,80}$/.test(clave) ? await E.imagen(clave) : null;
      const m = img && img.match(/^data:(image\/[a-z]+);base64,(.+)$/);
      if (!m) return new Response(null, { status: 302, headers: { Location: '/tools/fabula-ultima/assets/img/sprite-defecto.png' } });
      return new Response(Buffer.from(m[2], 'base64'), { headers: { 'Content-Type': m[1], 'Cache-Control': 'public, max-age=31536000, immutable' } });
    }
    case 'mover': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      const q = await exigirMiembro(req, destinoPartida);
      return json(await mover(q, b, destinoPartida));
    }

    // ---------------- miembros del servidor (fichas completas)
    case 'publico': {
      const q = await exigirMiembro(req, pId);
      return json({ personajes: (await P.listar(pId)).map((pj) => ({ ...P.publico(pj), _mio: !!(pj.discord && pj.discord.id === q.s.id) })) });
    }
    case 'guardar-vinculos': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      const q = await exigirMiembro(req, destinoPartida);
      const pj = b.id && await P.obtener(b.id, destinoPartida);
      if (!pj) return error('Personaje no encontrado.', 404);
      if (q.rol !== 'dj' && !(pj.discord && pj.discord.id === q.s.id)) {
        return error('Solo el DJ o la persona propietaria de la ficha pueden editar sus vínculos.', 403);
      }
      if (!Array.isArray(b.vinculos)) return error('Formato de vínculos no válido.');
      pj.vinculos = b.vinculos.map((v) => ({
        hacia: String((v && v.hacia) || '').trim(),
        emociones: Array.isArray(v && v.emociones) ? v.emociones.map(String) : []
      }));
      const guardado = await P.guardar(pj, { partidaId: destinoPartida, forzar: true });
      return json({ personaje: { ...P.publico(guardado), _mio: !!(guardado.discord && guardado.discord.id === q.s.id) } });
    }
    case 'descargar': {
      const pj = id && await P.obtener(id, pId);
      if (!pj) return error('Personaje no encontrado.', 404);
      const nombre = String((pj.identidad && pj.identidad.nombre) || 'personaje').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'personaje';
      const limpio = P.publico(pj);
      delete limpio.discord; delete limpio.rev;
      return new Response(JSON.stringify(limpio, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${nombre}.json"`, 'Cache-Control': 'no-store' } });
    }
    case 'estado':
      return json(await diagnostico(req));

    // ---------------- edición de ficha (DJ o propietario del personaje)
    case 'uno': {
      const q = await exigirMiembro(req, pId);
      const pj = id && await P.obtener(id, pId);
      if (!pj) return error('Personaje no encontrado.', 404);
      if (q.rol !== 'dj' && !(pj.discord && pj.discord.id === q.s.id)) {
        return error('Solo el DJ o la persona propietaria de la ficha pueden abrirla para editar.', 403);
      }
      return json({ personaje: pj });
    }
    case 'lista': {
      await exigirDj(req, pId);
      const [personajes, plantillas, imagenes, partidas] = await Promise.all([
        P.listar(pId),
        E.plantillas(),
        E.versionesImagen(),
        Partidas.listar()
      ]);
      return json({ personajes, plantillas, imagenes, partidas, partidaId: pId });
    }
    case 'guardar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      const q = await exigirMiembro(req, destinoPartida);
      let pj;
      try { pj = P.preparar(b.personaje); } catch (e) { return error(e.message); }
      if (q.rol !== 'dj') {
        const previo = await P.obtener(pj.id, destinoPartida);
        if (!previo || !previo.discord || previo.discord.id !== q.s.id) {
          return error('Solo el DJ puede crear fichas nuevas o editar personajes de otros jugadores.', 403);
        }
      }
      try {
        pj = await P.guardar(pj, { rev: b.rev ?? null, forzar: !!b.forzar, partidaId: destinoPartida });
      } catch (e) {
        if (e instanceof P.Conflicto) return json({ error: e.message, conflicto: true, actual: await P.obtener(pj.id, destinoPartida) }, 409);
        throw e;
      }
      return json({ personaje: pj });
    }
    case 'eliminar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      await exigirDj(req, destinoPartida);
      await P.eliminar(b.id, destinoPartida);
      await E.olvidarPj(b.id, destinoPartida);
      return json({ ok: true });
    }

    // ---------------- DJ: enemigos y escena
    case 'plantillas': {
      await exigirDj(req);
      return json({ plantillas: await E.plantillas() });
    }
    case 'guardar-plantilla': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const b = await cuerpo(req);
      try {
        if (b.plantilla && Array.isArray(b.plantilla.habilidades)) {
          b.plantilla = completarHabilidades({ ...b.plantilla, habilidades: b.plantilla.habilidades.map((h) => ({ ...h })) }, (await baseDatos()).col.habilidades_pnj);
        }
        const r = await E.guardarPlantilla(b.plantilla, { reemplazar: !!b.reemplazar });
        if (b.idAnterior && b.idAnterior !== r.plantilla.id) await renombrarPlantilla(b.idAnterior, r.plantilla.id);
        return json(r);
      } catch (e) {
        return json({ error: e.message, conflicto: !!e.conflicto }, e.conflicto ? 409 : 400);
      }
    }
    case 'eliminar-plantilla': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      await E.eliminarPlantilla((await cuerpo(req)).id);
      return json({ ok: true });
    }
    case 'descargar-plantilla': {
      await exigirDj(req);
      const t = id && await E.plantilla(id);
      if (!t) return error('PNJ no encontrado.', 404);
      const limpio = exportarPnj(t); delete limpio.modificado;
      return new Response(JSON.stringify(limpio, null, 2), { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="${t.id}.json"`, 'Cache-Control': 'no-store' } });
    }
    case 'sacar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      await exigirDj(req, destinoPartida);
      const t = await E.plantilla(b.plantilla);
      if (!t) return error('PNJ no encontrado.', 404);
      try { return json({ nuevos: await E.sacar(t, { ...b, partidaId: destinoPartida }) }); } catch (e) { return error(e.message); }
    }
    case 'retirar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      await exigirDj(req, destinoPartida);
      if (b.id) await E.retirar(b.id, destinoPartida); else await E.vaciar(b.lado || null, destinoPartida);
      return json({ ok: true });
    }
    case 'ajustar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      const q = await quien(req, destinoPartida);
      const s = q.s;
      const [tipo, id] = String(b.clave || '').split(':');
      if (q.rol !== 'dj') {
        if (tipo !== 'pj') return error('Solo el DJ puede modificar PNJ.', 403);
        if (b.zenit !== undefined && b.zenit !== '') return error('Solo el DJ puede modificar los zenits.', 403);
        const pj = await P.obtener(id, destinoPartida);
        if (!pj || !s || !pj.discord || pj.discord.id !== s.id) {
          return error('Solo puedes modificar tus propios personajes.', 403);
        }
      }
      try { return json(await ajustar(b, destinoPartida)); } catch (e) { return error(e.message); }
    }
    case 'revelar': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const b = await cuerpo(req);
      try { await E.revelar(b.plantilla, b.nivel); } catch (e) { return error(e.message, 404); }
      return json({ ok: true });
    }
    case 'subir-imagen': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const b = await cuerpo(req);
      try { return json({ version: await E.guardarImagen(b.clave, b.imagen) }); } catch (e) { return error(e.message); }
    }
    case 'quitar-imagen': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      await E.borrarImagen((await cuerpo(req)).clave);
      return json({ ok: true });
    }
    case 'asignar': {
      if (!post) return error('Usa POST.', 405);
      const b = await cuerpo(req);
      const destinoPartida = b.partida || pId;
      await exigirDj(req, destinoPartida);
      const r = await P.asignar(b.id, b.usuario && b.usuario.id ? { id: String(b.usuario.id), nombre: b.usuario.nombre || '' } : null, destinoPartida);
      return json({ personaje: r.pj, liberados: r.liberados });
    }
    case 'miembros': {
      await exigirDj(req);
      return json(await miembros());
    }
    case 'registrar': {
      if (!post) return error('Usa POST.', 405);
      await exigirDj(req);
      const app = env('DISCORD_APP_ID'), guild = env('DISCORD_GUILD_ID');
      if (!app || !guild) return error('Faltan DISCORD_APP_ID o DISCORD_GUILD_ID.', 500);
      const res = await api(`/applications/${app}/guilds/${guild}/commands`, { method: 'PUT', body: paraDiscord() });
      return json({ ok: true, comandos: res.map((c) => c.name) });
    }
    default:
      return error('Acción desconocida.', 404);
  }
});

// ================================================================== escena
const urlImagen = (clave, vers) => (vers[clave] ? `/api/datos/?accion=imagen&clave=${encodeURIComponent(clave)}&v=${vers[clave]}` : null);

/** Datos de la vista de combate según el papel del visitante y la partida. */
async function vistaCampo({ s, rol, partidaId = 'principal' }) {
  const [pjs, c, form, vers, lista, cb] = await Promise.all([
    P.listar(partidaId),
    E.campo(partidaId),
    E.formacion(partidaId),
    E.versionesImagen(),
    E.plantillas(),
    P.combate(partidaId)
  ]);
  const tpl = Object.fromEntries(lista.map((t) => [t.id, t]));
  const ve = rol !== 'espectador';
  const out = {
    partidaId,
    rol,
    usuario: s ? { id: s.id, nombre: s.nombre, avatar: s.avatar } : null,
    combate: cb ? { ronda: cb.ronda } : null,
    pjs: pjs.map((pj) => {
      const f = form[pj.id] || {};
      const propio = !!(s && pj.discord && pj.discord.id === s.id);
      return {
        clave: `pj:${pj.id}`, id: pj.id, nombre: (pj.identidad && pj.identidad.nombre) || 'Sin nombre',
        fila: E.FILAS.includes(f.fila) || f.fila === 'fuera' ? f.fila : 'vanguardia', orden: Number(f.orden) || 0,
        imagen: urlImagen(`pj:${pj.id}`, vers), propio,
        ...(ve ? { datos: rol === 'dj' ? pj : P.publico(pj) } : {})
      };
    }),
    pnj: c.enemigos.filter((i) => tpl[i.plantilla]).map((i) => {
      const t = tpl[i.plantilla];
      const base = { clave: `pnj:${i.id}`, id: i.id, plantilla: t.id, nombre: i.nombre, lado: i.lado, fila: i.fila, orden: Number(i.orden) || 0, imagen: urlImagen(`pnj:${t.id}`, vers) };
      if (!ve) { delete base.plantilla; return base; }
      if (rol === 'dj') return { ...base, pv: i.pv, pm: i.pm, pu: i.pu || 0, estados: i.estados || [], bufos: i.bufos || [], contadores: i.contadores || [], dano: Math.max(0, t.pv - i.pv), ficha: t, siguiente: t.siguiente_fase && tpl[t.siguiente_fase] ? { id: t.siguiente_fase, nombre: tpl[t.siguiente_fase].nombre } : null };
      const aliado = i.lado === 'aliado';
      const info = aliado ? vistaRevelada(t, 16) : vistaRevelada(t);
      const conoce = aliado || info.revelado >= 10;
      delete base.plantilla; // el id de la ficha no se envía a los jugadores
      return { ...base, estados: i.estados || [], bufos: i.bufos || [], ...(aliado ? { contadores: i.contadores || [] } : {}), dano: Math.max(0, t.pv - i.pv), info: { ...(conoce ? { nombre: t.nombre, descripcion: t.descripcion } : {}), ...info }, ...(conoce ? { pv: i.pv, pm: i.pm } : {}) };
    })
  };
  if (rol === 'dj') out.plantillas = lista.map((t) => ({ id: t.id, nombre: t.nombre, nivel: t.nivel, especie: t.especie, revelado: t.revelado || 0 }));
  return out;
}

/**
 * Reordena una columna. Cuerpo: { movida: clave, lado, fila, claves: [orden final de la columna] }
 * El jugador solo puede mover sus PJ (y siempre en el lado aliado).
 */
async function mover({ s, rol }, b, partidaId = 'principal') {
  const lado = E.LADOS.includes(b.lado) ? b.lado : 'aliado';
  const fila = E.FILAS.includes(b.fila) || (b.fila === 'fuera' && rol === 'dj') ? b.fila : null;
  if (!fila) throw error('Fila no válida.');
  const claves = Array.isArray(b.claves) ? b.claves.map(String).slice(0, 60) : [];
  const [tipo, id] = String(b.movida || '').split(':');
  if (rol !== 'dj') {
    if (tipo !== 'pj' || lado !== 'aliado' || fila === 'fuera') throw error('Solo puedes mover tus personajes.', 403);
    const pj = await P.obtener(id, partidaId);
    if (!pj || !pj.discord || pj.discord.id !== s.id) throw error('Solo puedes mover tus personajes.', 403);
  }
  if (tipo === 'pj' && lado !== 'aliado') throw error('Los personajes jugadores van en el lado aliado.');
  const c = await E.campo(partidaId);
  let cambiaCampo = false;
  for (const [k, clave] of (claves.includes(b.movida) ? claves : [...claves, b.movida]).entries()) {
    const [t2, id2] = clave.split(':');
    if (t2 === 'pj') {
      if (clave === b.movida) await E.colocarPj(id2, { fila, orden: k }, partidaId);
      else await E.colocarPj(id2, { orden: k }, partidaId);
    } else if (t2 === 'pnj') {
      const i = c.enemigos.find((x) => x.id === id2);
      if (!i) continue;
      if (clave === b.movida) { if (rol !== 'dj') continue; i.fila = fila === 'fuera' ? i.fila : fila; i.lado = lado; }
      i.orden = k; cambiaCampo = true;
    }
  }
  if (cambiaCampo) await E.guardarCampo(c, partidaId); else await tocar(partidaId);
  return { ok: true };
}

function normContadores(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.filter((x) => x && String(x.nombre || '').trim()).slice(0, 12).map((x) => {
    const max = x.max !== null && x.max !== undefined && x.max !== '' && Number(x.max) > 0 ? Math.min(999, Math.round(Number(x.max))) : null;
    let valor = Math.max(0, Math.round(Number(x.valor) || 0));
    if (max !== null) valor = Math.min(max, valor);
    return {
      id: String(x.id || `c_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
      nombre: String(x.nombre).trim().slice(0, 40),
      valor,
      max
    };
  });
}

function aplicarDeltaContador(lista, { id, delta }) {
  const arr = Array.isArray(lista) ? [...lista] : [];
  const idx = arr.findIndex((c) => c.id === id);
  if (idx < 0) return arr;
  const c = { ...arr[idx] };
  let v = (Number(c.valor) || 0) + (Number(delta) || 0);
  v = Math.max(0, v);
  if (c.max !== null && c.max !== undefined && c.max > 0) v = Math.min(c.max, v);
  c.valor = v;
  arr[idx] = c;
  return arr;
}

/** Ajustes rápidos del DJ desde la vista: PV, PM, estados, contadores o daño con afinidades. */
async function ajustar(b, partidaId = 'principal') {
  const [tipo, id] = String(b.clave || '').split(':');
  const lineas = [];
  if (tipo === 'pnj') {
    const c = await E.campo(partidaId);
    const i = c.enemigos.find((x) => x.id === id);
    if (!i) throw new Error('Ese PNJ ya no está en el campo.');
    const t = await E.plantilla(i.plantilla);
    if (!t) throw new Error('La ficha de ese PNJ ya no existe.');
    const stPnj = statsEfectivasPnj(t, i);
    if (b.dano) {
      const r = E.danar(i, t, b.dano.cantidad, b.dano.tipo, { ignoraResistencia: !!b.dano.ignora });
      lineas.push(`${i.nombre}: ${r.res.cura ? `absorbe y recupera ${r.despues - r.antes}` : `pierde ${r.antes - r.despues}`} PV (${r.antes} → ${r.despues})${r.res.afinidad ? ` · ${{ VU: 'vulnerable', RS: 'resiste', IM: 'inmune', AS: 'absorbe' }[r.res.afinidad]}` : ''}.`);
    }
    if (b.pv !== undefined && b.pv !== '') i.pv = aplicarValor(i.pv, b.pv, stPnj.pv_max);
    if (b.pm !== undefined && b.pm !== '') i.pm = aplicarValor(i.pm, b.pm, stPnj.pm_max);
    if (b.pu !== undefined && b.pu !== '') i.pu = aplicarValor(i.pu || 0, b.pu, null);
    if (Array.isArray(b.estados)) {
      const inmunes = b.estados.filter((x) => (t.inmunidades_estados || []).includes(x) && !(i.estados || []).includes(x));
      if (inmunes.length) throw new Error(`${i.nombre} es inmune a ${inmunes.join(', ')}.`);
      i.estados = b.estados.filter((x) => typeof x === 'string').slice(0, 6);
    }
    if (b.fase) {
      const sig = t.siguiente_fase && await E.plantilla(t.siguiente_fase);
      if (!sig) throw new Error('Esta ficha no tiene una fase siguiente.');
      E.cambiarFase(i, t, sig);
      lineas.push(`${i.nombre} pasa a su siguiente fase.`);
    }
    if (b.nombre) i.nombre = String(b.nombre).trim().slice(0, 60) || i.nombre;
    i.bufos = Array.isArray(i.bufos) ? i.bufos : [];
    if (b.anadirBufo) {
      const bufo = { id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...b.anadirBufo };
      i.bufos.push(bufo);
      lineas.push(`Bufo «${bufo.nombre || 'Efecto'}» aplicado.`);
    }
    if (b.quitarBufo) {
      const q = String(b.quitarBufo).trim();
      i.bufos = i.bufos.filter((x) => x.id !== q && x.nombre !== q);
      lineas.push('Bufo retirado.');
    }
    if (b.limpiarBufos) {
      i.bufos = [];
      lineas.push('Bufos eliminados.');
    }
    if (Array.isArray(b.bufos)) i.bufos = b.bufos;
    i.contadores = Array.isArray(i.contadores) ? i.contadores : [];
    if (Array.isArray(b.contadores)) i.contadores = normContadores(b.contadores);
    if (b.anadirContador) {
      i.contadores = normContadores([...i.contadores, b.anadirContador]);
      lineas.push(`Contador «${b.anadirContador.nombre}» añadido.`);
    }
    if (b.quitarContador) {
      i.contadores = i.contadores.filter((x) => x.id !== b.quitarContador && x.nombre !== b.quitarContador);
      lineas.push('Contador retirado.');
    }
    if (b.deltaContador) i.contadores = aplicarDeltaContador(i.contadores, b.deltaContador);
    await E.guardarCampo(c, partidaId);
    return { ok: true, texto: lineas.join(' ') };
  }
  if (tipo === 'pj') {
    const pj = await P.obtener(id, partidaId);
    if (!pj) throw new Error('Personaje no encontrado.');
    const c = R.calcular(pj, await baseDatos());
    pj.estado = pj.estado || {};
    const act = (k, max) => (pj.estado[k] === null || pj.estado[k] === undefined ? max : pj.estado[k]);
    if (b.dano) {
      const actPv = act('pv', c.pv_max);
      let d = Number(b.dano.cantidad) || 0;
      let afNota = '';
      if (b.dano.tipo && c.afinidades && c.afinidades[b.dano.tipo] && !b.dano.ignora) {
        const af = c.afinidades[b.dano.tipo];
        if (af === 'VU') { d = d * 2; afNota = ' · ¡Vulnerable!'; }
        else if (af === 'RS') { d = Math.floor(d / 2); afNota = ' · Resiste'; }
        else if (af === 'IM') { d = 0; afNota = ' · Inmune'; }
        else if (af === 'AS') { d = -d; afNota = ' · ¡Absorbe!'; }
      }
      const nuevo = d < 0 ? Math.min(c.pv_max, actPv - d) : Math.max(0, actPv - d);
      pj.estado.pv = nuevo;
      lineas.push(d < 0 ? `${pj.identidad.nombre} absorbe y recupera ${-d} PV` : `${pj.identidad.nombre} pierde ${d} PV${afNota}`);
    }
    if (b.pv !== undefined && b.pv !== '') pj.estado.pv = aplicarValor(act('pv', c.pv_max), b.pv, c.pv_max);
    if (b.pm !== undefined && b.pm !== '') pj.estado.pm = aplicarValor(act('pm', c.pm_max), b.pm, c.pm_max);
    if (b.pf !== undefined && b.pf !== '') pj.pf = aplicarValor(pj.pf || 0, b.pf, null);
    if (b.zenit !== undefined && b.zenit !== '') {
      pj.zenit = aplicarValor(pj.zenit || 0, b.zenit, null);
      lineas.push(`${pj.identidad.nombre}: ${pj.zenit} z.`);
    }
    if (Array.isArray(b.estados)) pj.estado.estados = b.estados.filter((x) => typeof x === 'string').slice(0, 6);
    if (b.fila && (E.FILAS.includes(b.fila) || b.fila === 'fuera')) await E.colocarPj(id, { fila: b.fila }, partidaId);
    pj.estado.bufos = Array.isArray(pj.estado.bufos) ? pj.estado.bufos : [];
    if (b.anadirBufo) {
      const bufo = { id: `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, ...b.anadirBufo };
      pj.estado.bufos.push(bufo);
      lineas.push(`Bufo «${bufo.nombre || 'Efecto'}» aplicado.`);
    }
    if (b.quitarBufo) {
      const q = String(b.quitarBufo).trim();
      pj.estado.bufos = pj.estado.bufos.filter((x) => x.id !== q && x.nombre !== q);
      lineas.push('Bufo retirado.');
    }
    if (b.limpiarBufos) {
      pj.estado.bufos = [];
      lineas.push('Bufos eliminados.');
    }
    if (Array.isArray(b.bufos)) pj.estado.bufos = b.bufos;
    pj.estado.contadores = Array.isArray(pj.estado.contadores) ? pj.estado.contadores : [];
    if (Array.isArray(b.contadores)) pj.estado.contadores = normContadores(b.contadores);
    if (b.anadirContador) {
      pj.estado.contadores = normContadores([...pj.estado.contadores, b.anadirContador]);
      lineas.push(`Contador «${b.anadirContador.nombre}» añadido.`);
    }
    if (b.quitarContador) {
      pj.estado.contadores = pj.estado.contadores.filter((x) => x.id !== b.quitarContador && x.nombre !== b.quitarContador);
      lineas.push('Contador retirado.');
    }
    if (b.deltaContador) pj.estado.contadores = aplicarDeltaContador(pj.estado.contadores, b.deltaContador);
    await P.escribir(pj, undefined, partidaId);
    return { ok: true, texto: lineas.join(' '), zenit: pj.zenit };
  }
  throw new Error('Clave no válida.');
}

/** Si el DJ cambia el identificador de una ficha, mueve sus instancias e imagen. */
async function renombrarPlantilla(viejo, nuevo) {
  const c = await E.campo('principal');
  let n = 0;
  for (const i of c.enemigos) if (i.plantilla === viejo) { i.plantilla = nuevo; n++; }
  if (n) await E.guardarCampo(c, 'principal');
  const img = await E.imagen(`pnj:${viejo}`);
  if (img) await E.guardarImagen(`pnj:${nuevo}`, img);
  await E.eliminarPlantilla(viejo);
}

/** Miembros del servidor para el selector de jugadores. */
async function miembros() {
  const conocidos = await P.usuarios();
  const guild = env('DISCORD_GUILD_ID');
  try {
    const lista = await api(`/guilds/${guild}/members?limit=1000`);
    return {
      fuente: 'servidor',
      miembros: lista.filter((m) => !m.user.bot).map((m) => ({ id: m.user.id, nombre: m.nick || nombreUsuario(m.user) }))
        .sort((a, b) => a.nombre.localeCompare(b.nombre))
    };
  } catch (e) {
    return { fuente: 'conocidos', aviso: 'No se puede leer la lista de miembros (activa «Server Members Intent» en el portal de Discord). Se muestran los usuarios que ya han usado el bot o el panel.', miembros: conocidos.sort((a, b) => a.nombre.localeCompare(b.nombre)) };
  }
}

/** Comprobación de la configuración, visible en el panel (sin secretos). */
async function diagnostico(req) {
  const o = origen(req);
  const vars = ['DISCORD_APP_ID', 'DISCORD_PUBLIC_KEY', 'DISCORD_BOT_TOKEN', 'DISCORD_CLIENT_SECRET', 'DISCORD_GUILD_ID'];
  const out = {
    urls: { interacciones: `${o}/api/discord/`, redireccion: `${o}/api/auth/` },
    variables: Object.fromEntries(vars.map((v) => [v, !!env(v)])),
    rolDj: env('DJ_ROLE_NAME') || 'DJ',
    checks: []
  };
  const check = (nombre, ok, detalle = '') => out.checks.push({ nombre, ok, detalle });
  for (const v of vars) if (!env(v)) check(`Variable ${v}`, false, 'Falta en Vercel → Settings → Environment Variables.');
  try {
    if (!kvConfigurado() && process.env.VERCEL) throw new Error('No conectada');
    await cmd('PING');
    check('Base de datos', true, kvConfigurado() ? 'Upstash Redis conectado.' : 'Memoria local (solo pruebas).');
  } catch (e) { check('Base de datos', false, 'Conecta Upstash Redis desde Vercel → Storage.'); }
  try {
    await baseDatos();
    check('Libros de reglas', true);
  } catch (e) { check('Libros de reglas', false, e.message); }
  if (env('DISCORD_BOT_TOKEN')) {
    try {
      const yo = await api('/users/@me');
      check('Bot', true, `Conectado como ${yo.username}.`);
    } catch (e) { check('Bot', false, 'El token del bot no es válido.'); }
    if (env('DISCORD_GUILD_ID')) {
      try {
        const g = await api(`/guilds/${env('DISCORD_GUILD_ID')}`);
        check('Servidor', true, `El bot está en «${g.name}».`);
        const roles = await rolesDj(env('DISCORD_GUILD_ID'));
        check(`Rol ${out.rolDj}`, roles.length > 0, roles.length ? 'Encontrado.' : `Crea un rol llamado «${out.rolDj}» y asígnatelo.`);
      } catch (e) { check('Servidor', false, 'El bot no está en ese servidor o el DISCORD_GUILD_ID es incorrecto.'); }
    }
  }
  out.ok = out.checks.every((c) => c.ok);
  return out;
}
