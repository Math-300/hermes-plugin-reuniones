// Reuniones — panel del meet-bot de Sara para Hermes Desktop (diseño «Cabina»).
// Disk plugin sin build: solo importa '@hermes/plugin-sdk', 'react' y 'react/jsx-runtime'.
// Backend: ../dashboard/plugin_api.py en /api/plugins/meetbot-reuniones/ (detrás del auth del gateway).
// Todo texto de reuniones se pinta como texto de React: nunca HTML crudo.
import * as sdk from '@hermes/plugin-sdk'
import { memo, useDeferredValue, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { jsx, jsxs, Fragment } from 'react/jsx-runtime'

const ID = 'meetbot-reuniones'
const RUTA = '/reuniones'
const SONDEO_VIVO_MS = 2000 // reunión en curso: < 5 s de punta a punta
const SONDEO_QUIETO_MS = 15000
const SONDEO_AGENDA_MS = 120000
const PAGINA_HISTORIAL = 20
const VERSION = '0.3.1'
const URL_VERSION = 'https://raw.githubusercontent.com/Math-300/hermes-plugin-reuniones/main/plugin.yaml'
const PAGINA_ACTUALIZAR = 'https://math-300.github.io/hermes-plugin-reuniones/'
const ENLACE_INSTALAR = 'hermes://plugin-desktop/install?repo=Math-300/hermes-plugin-reuniones&force=1'
const HORA_MS = 3600000
const REVISAR_VERSION_MS = 6 * HORA_MS
const host = sdk.host
const AVATAR_SARA = 'data:image/webp;base64,UklGRq4EAABXRUJQVlA4IKIEAAAwGQCdASpgAGAAPmEqkkakIiGhKPZqKIAMCWkAIQA6Sa/QOzb+tdJ75YkqmGPqh+d+WDnB3if8y3gGB/eh/nnGBUAP5h+2/snfwn+U/rn5ne0H8n/zX/a9wP+X/1H0bPX3+xXsS/rqY9j7l1/L6qWCeUEMQSp1hTesmG3DhO6sXOKKsYgeCC3BCmxCqVhFpCc4MJL85lTJV7PVBHCHmsa7Ji3pgiXaMFOojVYZpez0NI//wV4I3d09uHeLX1aq6YU8UayL0oF8toza0i9LozCH3DgA/vzA8pZIj5Ne0W3yZrn5ymD6HgfzStL7ioGeSqgMoOSknmSv07up06v7hjh4guRzarQb6Ipy4+kPu06p+TkXcBcZHR6ub55UJL3XpjB8/wRDwJP95PDzUZJ6ijZMv88rN679jS9S/AoypHnQ/6G0x+/8Q86gPJJtR+m9M0SUG7uann47pE6JjbS78jACZieSYvQrrWJo1/4j+qP5svnIuGIrD4EJzeXif4Zo32Pkf9Pn47WEzdmXJh3+Vs7bE42kElQkIM4i6MoXuBnSaJCqCCPdxKACu/qFdLv/nmzv62waRgobfoC9/dJ//VKc6x/3/I3uD/u3GlTE4jX1BHfxzsbf9XIPUR2svf3Q/0+WbY2S81vZj9sjWSC/4TSQq6s9bb1/gBTwmYqzw7Z1T7l3vRzazELobI5iKG74b97o+UqVYtFxdNcWQfdVOb6KkDG/Zh9CrLKnO8DE1Dds5dGAY7xBmm2/7VLyPg3MiUFN/icBG9BR5sAQkXDGq7aUGdCSJ2vGa/La/17eSVRBoBHRbiN9qO3OgoO9AXuR8i2ccniM/3s2JrrrfpFVH6/v/SvY1sSouNpzSNDQHmpzo0Grxz+A5p43ykMpOE7B3+AYgZvEl8CclGGV3b9EZlIDlzp8/LeR/hAZ2d4CyfemcWnrruDkKv/gYrUg1GXfNuovOi0dag879Ak3qIQBtk5UQhDIUPioQUGsiRBkpLZdPOEk7pDPSRPt/M4LhKFc3LhkhhIV+GFQtyfTXYpgv36ZNBMBRHFyraK1d3iX/GTzydIG1DwAXt7mm0NYeDQA/WUtfxxCein8siCKNeqecxHyVZyYJ5jap1Qm3fRSYFypIW22fljf/CRp3PIv/gdr1hIMw+GoGenV5MsUH0zOQopMEAShBgN4fs0ZELjRVITclGZAnymiPWU6faJc87EnWexwmGC/B9M9h5/+a/mnccHVu0GAvVLyPTv6AEGGafEfdRF0g9u3yCjc1QRovA+n9vO9c6YHBh59XESwwhjIhaGACsS9Md9DtmUGfTFufbi2FVV9zRP/qyonYQ+a5GJJh+D4XbZX1mf5/9Ul0U+9OHvYNK2sDl8bKdnyWZVQHqRnDIzpNHnyOmkWERZYAeSwNSqSYpSEkdfXwLdUEwmtWadL529wbu/shVMEsT3Ydt6o8eZeIZ9k1eRrtqrLvhv59sQ/ODR1a9QlPLhC+ouIUo4ABzNiEfnzAAsVzRgToD6JY5EY8hicRAv4CTr1IA0BVvL/99/xt+4kic1wBM5gvM3CNVLi1hzRFjVuxG1eb9kAAAAA'

// «h(etiqueta, props, ...hijos)»: jsx() sin escribir `children` en cada nodo.
const h = (tipo, props, ...hijos) => {
  const { key, ...p } = props || {}
  if (!hijos.length) return jsx(tipo, p, key)
  return hijos.length === 1 ? jsx(tipo, { ...p, children: hijos[0] }, key) : jsxs(tipo, { ...p, children: hijos }, key)
}

/* ───────── Funciones puras: fechas, solapes, hilo ───────── */

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado']
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
const mayus = s => s.charAt(0).toUpperCase() + s.slice(1)
const dos = n => String(n).padStart(2, '0')
const aFecha = iso => new Date(`${iso}T00:00:00Z`)
const aISO = d => d.toISOString().slice(0, 10)
const sumarDias = (iso, n) => aISO(new Date(aFecha(iso).getTime() + n * 864e5))
const lunesDe = iso => sumarDias(iso, -((aFecha(iso).getUTCDay() + 6) % 7))
// Solo para la primera petición; después manda el `hoy` del servidor. Bogotá = UTC-5 fijo.
const bogota = () => new Date(Date.now() - 5 * 36e5).toISOString()
const nombreDia = iso => DIAS[aFecha(iso).getUTCDay()]
const numDia = iso => aFecha(iso).getUTCDate()
const fechaLarga = iso => `${mayus(nombreDia(iso))} ${numDia(iso)} de ${MESES_LARGOS[aFecha(iso).getUTCMonth()]}`
const fechaRelativa = (iso, hoy) => {
  if (!iso) return 'Sin fecha'
  if (iso === hoy) return 'Hoy'
  if (iso === sumarDias(hoy, -1)) return 'Ayer'
  const mes = iso.slice(0, 7) === hoy.slice(0, 7) ? '' : ` ${MESES[aFecha(iso).getUTCMonth()]}`
  return `${mayus(nombreDia(iso))} ${numDia(iso)}${mes}${iso.slice(0, 4) === hoy.slice(0, 4) ? '' : ` ${iso.slice(0, 4)}`}`
}
const rangoSemana = lunes => {
  const fin = sumarDias(lunes, 6)
  const mes = iso => MESES[aFecha(iso).getUTCMonth()]
  const ini = mes(lunes) === mes(fin) ? numDia(lunes) : `${numDia(lunes)} ${mes(lunes)}`
  return `${ini} – ${numDia(fin)} ${mes(fin)} ${fin.slice(0, 4)}`
}
const aMin = hora => {
  const [a, b] = String(hora || '').split(':')
  return b === undefined ? null : Number(a) * 60 + Number(b)
}
const aSeg = hora => {
  const [a = 0, b = 0, c = 0] = String(hora || '').split(':').map(Number)
  return a * 3600 + b * 60 + c
}
const reloj = s => {
  const t = Math.max(0, Math.floor(s || 0))
  const hh = Math.floor(t / 3600)
  return `${hh ? `${hh}:` : ''}${dos(Math.floor((t % 3600) / 60))}:${dos(t % 60)}`
}
const faltan = m => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)

const plataforma = (enlaceOCodigo = '') => {
  if (/meet\.google\.com|^[a-z]{3}-[a-z]{4}-[a-z]{3}$/i.test(enlaceOCodigo)) return 'meet'
  return /zoom\.us|^(zoom-)?\d{9,11}$/i.test(enlaceOCodigo) ? 'zoom' : ''
}
// Devuelve { url } listo para enviar (con https) o { motivo } si no sirve. El servidor vuelve a validar.
const revisarEnlace = texto => {
  const t = String(texto || '').trim()
  const url = /^https?:\/\//i.test(t) ? t.replace(/^http:/i, 'https:') : `https://${t}`
  if (/^https:\/\/([\w-]+\.)?zoom\.us\/my\//i.test(url)) {
    return { motivo: 'Los enlaces personales de Zoom (zoom.us/my/…) no sirven: Sara necesita el número de la reunión. Usa el enlace de invitación (zoom.us/j/…).' }
  }
  return /^https:\/\/(meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}|([\w-]+\.)?zoom\.us\/(j|wc)\/[\w.-]+)([/?#]\S*)?$/i.test(url)
    ? { url }
    : { motivo: 'Ese enlace no parece de Meet ni de Zoom. Ejemplo: https://meet.google.com/abc-defg-hij' }
}

// Un evento con hora que acaba justo a las 00:00 no ocupa el día siguiente.
const ultimoDia = ev => (!ev.todo_dia && ev.fecha_fin > ev.fecha && aMin(ev.fin) === 0 ? sumarDias(ev.fecha_fin, -1) : ev.fecha_fin)
const enDia = (ev, dia) => ev.fecha <= dia && ultimoDia(ev) >= dia

const estadoEvento = (ev, ahoraMin, hoy) => {
  if (ev.sara_dentro) return 'vivo'
  if (ev.fecha_fin < hoy) return 'paso'
  if (ev.fecha > hoy) return 'prox'
  if (ev.todo_dia) return 'curso'
  const ini = aMin(ev.hora)
  const fin = ev.fecha_fin > hoy ? 1440 : aMin(ev.fin) ?? ini
  if (ahoraMin >= fin) return 'paso'
  return ev.fecha < hoy || ahoraMin >= ini ? 'curso' : 'prox'
}

// Tramo (en minutos) que un evento con hora ocupa en un día concreto.
const tramoDe = (ev, dia) => {
  const ini = ev.fecha < dia ? 0 : aMin(ev.hora) ?? 0
  let fin = ev.fecha_fin > dia ? 1440 : aMin(ev.fin) ?? ini + (ev.minutos || 30)
  if (fin <= ini) fin = ini + 30
  return { ev, ini, fin }
}

// Reparte el ancho entre eventos que se solapan: a cada tramo le pone `col` y `cols`.
const repartir = tramos => {
  const orden = [...tramos].sort((a, b) => a.ini - b.ini || b.fin - a.fin)
  let grupo = []
  let libres = []
  let finGrupo = -1
  const cerrar = () => grupo.forEach(t => (t.cols = libres.length))
  for (const t of orden) {
    if (t.ini >= finGrupo) {
      cerrar()
      grupo = []
      libres = []
    }
    let col = libres.findIndex(fin => fin <= t.ini)
    if (col < 0) col = libres.length
    libres[col] = t.fin
    t.col = col
    grupo.push(t)
    finGrupo = Math.max(finGrupo, t.fin)
  }
  cerrar()
  return orden
}

const claveDe = a => a.i ?? `${a.hora}|${a.texto}` // el servidor viejo no manda `i`

// Segundos de `hora` en la escala de la primera línea cargada: la reunión puede cruzar la medianoche en ambos sentidos.
const escala = lineas => {
  const base = lineas.length ? aSeg(lineas[0].hora) : 0
  return hora => {
    const s = aSeg(hora)
    return s < base - 43200 ? s + 86400 : s > base + 43200 ? s - 86400 : s
  }
}

// Hilo: líneas en su orden, avisos insertados en su hora y mensajes seguidos del mismo hablante agrupados.
// Con líneas sin cargar (`hayAntes`), los avisos anteriores esperan a que lleguen en vez de amontonarse arriba.
const agruparHilo = (lineas, avisos, hayAntes) => {
  const t = escala(lineas)
  const inicio = hayAntes && lineas.length ? t(lineas[0].hora) : -Infinity
  const pendientes = avisos.filter(a => t(a.hora) >= inicio).sort((a, b) => t(a.hora) - t(b.hora))
  const out = []
  let grupo = null
  let ultimo = 0
  let n = 0
  for (const l of lineas) {
    const s = t(l.hora)
    while (n < pendientes.length && t(pendientes[n].hora) < s) {
      out.push({ aviso: pendientes[n++] })
      grupo = null
    }
    if (!grupo || grupo.hablante !== l.hablante || s - ultimo > 150) {
      grupo = { hablante: l.hablante, hora: l.hora, lineas: [] }
      out.push(grupo)
    }
    grupo.lineas.push(l)
    ultimo = s
  }
  while (n < pendientes.length) out.push({ aviso: pendientes[n++] })
  return out
}

const esAnonimo = nombre => !nombre || /^(hablante\s*\d*|desconocido|\?)$/i.test(nombre.trim())
const iniciales = nombre => {
  if (esAnonimo(nombre)) return /\d+/.exec(nombre || '')?.[0] || '?'
  const p = nombre.trim().split(/[\s._-]+/).filter(Boolean)
  return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase() || '?'
}
const TONOS = [330, 150, 45, 230, 100, 280, 10, 190]
// Con la lista de hablantes, el color sale del orden de aparición (distintos dentro de una reunión).
const tono = (nombre, orden) => {
  const n = orden ? orden.indexOf(nombre) : -1
  if (n >= 0) return TONOS[n % TONOS.length]
  const pila = plano(nombre).split(/[\s._-]+/)[0]
  return TONOS[[...pila].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % TONOS.length]
}
// «Valentina» (responsable de una tarea) es la «Valentina Ortiz» del hilo, si solo hay una.
const hablanteDe = (nombre, hablantes = []) => {
  const palabras = plano(nombre).split(/[\s._-]+/).filter(Boolean)
  const hallados = hablantes.filter(x => {
    const suyas = plano(x).split(/[\s._-]+/)
    return palabras.length > 0 && palabras.every(p => suyas.includes(p))
  })
  return hallados.length === 1 ? hallados[0] : nombre
}
const sinMarcas = s => String(s || '').replace(/\*\*|__|`/g, '')
const plano = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Envuelve en <mark> las coincidencias, sin distinguir tildes ni mayúsculas.
const resaltar = (texto, q) => {
  const palabras = plano(q).split(/\s+/).filter(Boolean)
  const t = String(texto || '')
  if (!palabras.length) return t
  const entero = plano(t)
  if (!palabras.some(p => entero.includes(p))) return t // sin coincidencia no hace falta el mapa de posiciones
  let base = ''
  const origen = [] // posición en `t` de cada carácter de `base`
  for (let i = 0; i < t.length; i++) {
    for (const c of plano(t[i])) {
      base += c
      origen.push(i)
    }
  }
  const marcas = []
  for (const p of palabras) for (let i = base.indexOf(p); i >= 0; i = base.indexOf(p, i + p.length)) marcas.push([origen[i], origen[i + p.length - 1] + 1])
  const out = []
  let pos = 0
  for (const [a, b] of marcas.sort((x, y) => x[0] - y[0])) {
    if (a < pos) continue
    out.push(t.slice(pos, a), h('mark', { key: a }, t.slice(a, b)))
    pos = b
  }
  out.push(t.slice(pos))
  return out
}

/* ───────── Lectura del backend ───────── */

// Error → { claro, tecnico, codigo }. Solo se muestra tal cual el `detail` en español que manda el backend.
const explicar = e => {
  const tecnico = String(e?.message || e || '')
  if (e?.delServidor) return { claro: tecnico, tecnico: '', codigo: 0 }
  const codigo = Number(/(?:^|: )([1-5]\d\d): /.exec(tecnico)?.[1] || 0)
  let detail
  try {
    detail = JSON.parse(tecnico.slice(tecnico.indexOf('{'))).detail
  } catch {}
  if ([400, 404, 409, 429].includes(codigo) && typeof detail === 'string' && detail !== 'Not Found') return { claro: detail, tecnico, codigo }
  const claro = /timed? ?out|timeout|abort/i.test(tecnico) ? 'El servidor tardó demasiado en responder.'
    : /ECONN|ENOTFOUND|network|failed to fetch|socket/i.test(tecnico) ? 'No hay conexión con el servidor.'
      : codigo === 401 || codigo === 403 ? 'La sesión no tiene permiso. Vuelve a iniciar sesión.'
        : codigo === 404 ? 'El servidor no encontró lo que se le pidió.'
          : codigo >= 500 ? 'El servidor tuvo un problema.'
            : 'Algo falló al hablar con el servidor.'
  return { claro, tecnico, codigo }
}
const esNoEncontrado = e => /404/.test(String(e?.message || e)) && /Not Found/.test(String(e?.message || e))
// La salida de Entrar/Salir es texto del backend; si trae un volcado de Python, se pliega.
const explicarSalida = salida =>
  /Traceback|^Failed |\b\w+(Error|Exception):/.test(salida) ? { texto: 'No pude completar la acción en el servidor.', tecnico: salida } : { texto: salida }
const dormir = ms => new Promise(r => setTimeout(r, ms))

// Único lector GET. Hermes puede dar un 404 «Not Found» mientras monta el plugin en caliente: se reintenta.
async function leer(ctx, ruta, vivo, timeoutMs = 15000) {
  for (let intento = 0; ; intento++) {
    try {
      return await ctx.rest(ruta, { timeoutMs })
    } catch (e) {
      if (intento >= 3 || !esNoEncontrado(e) || !vivo()) throw e
      await dormir(600 * (intento + 1))
    }
  }
}

// Sondeo: `fn` devuelve los ms hasta la siguiente vuelta. Se pausa con la ventana oculta.
function sondear(fn) {
  let vivo = true
  let timer
  let corriendo = false
  let otraVez = false
  async function ciclo() {
    clearTimeout(timer)
    if (!vivo || corriendo || document.hidden) return
    corriendo = true
    const ms = await fn(() => vivo)
    corriendo = false
    if (vivo) timer = setTimeout(ciclo, otraVez ? 0 : ms)
    otraVez = false
  }
  document.addEventListener('visibilitychange', ciclo)
  ciclo()
  return {
    ya() {
      if (corriendo) otraVez = true
      else ciclo()
    },
    parar() {
      vivo = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', ciclo)
    }
  }
}
const useSondeo = (fn, deps) => useEffect(() => sondear(fn).parar, deps)

/* ───────── Estado compartido entre montajes (panel lateral y página) ───────── */

const almacen = inicial => {
  let valor = inicial
  const oyentes = new Set()
  return {
    oyentes,
    get: () => valor,
    set(cambio) {
      valor = { ...valor, ...cambio }
      oyentes.forEach(f => f())
    },
    subscribe(f) {
      oyentes.add(f)
      return () => void oyentes.delete(f)
    }
  }
}
const useAlmacen = a => useSyncExternalStore(a.subscribe, a.get)

const avisados = new Set() // un solo toast por aviso
const claveAviso = (reunion, a) => `${reunion}|${claveDe(a)}`
const igual = (a, b) => (JSON.stringify(a) === JSON.stringify(b) ? a : b) // conserva la referencia para no repintar

function crearCompartido(ctx) {
  const accion = almacen({ ocupado: null, msg: null }) // ocupado: { tipo, titulo }
  const vivo = almacen({ d: null, lineas: [], frescas: 0, lote: 0, nuevoAviso: null, error: null, antes: { cargando: false, error: null } })
  let posicion = { reunion: null, total: 0 }
  let vistos = null
  let sondeo = null

  async function vuelta(sigue) {
    const s = posicion
    const ocupado = () => accion.get().ocupado
    try {
      const r = await leer(ctx, `/estado?desde=${s.total}`, sigue, 8000)
      if (!sigue()) return 0
      const antes = vivo.get()
      // Otra reunión pedida con el `desde` de la anterior: se vuelve a pedir completa para no perder el comienzo.
      if (r.hay_reunion && s.total && r.reunion !== s.reunion) {
        posicion = { reunion: null, total: 0 }
        return 0
      }
      r.recibido = Date.now()
      if (!r.hay_reunion) {
        posicion = { reunion: null, total: 0 }
        vivo.set({ d: r, lineas: [], frescas: 0, error: null })
        return ocupado() ? SONDEO_VIVO_MS : SONDEO_QUIETO_MS
      }
      const otra = r.reunion !== s.reunion || r.desde < s.total
      posicion = { reunion: r.reunion, total: r.desde + r.lineas.length }
      if (!otra && antes.d) {
        r.avisos = igual(antes.d.avisos, r.avisos)
        r.hablantes = igual(antes.d.hablantes, r.hablantes)
      }
      const cambio = { d: r, error: null }
      if (otra) Object.assign(cambio, { lineas: r.lineas, frescas: 0, nuevoAviso: null, antes: { cargando: false, error: null } })
      else if (r.lineas.length) Object.assign(cambio, { lineas: antes.lineas.concat(r.lineas), frescas: r.lineas.length, lote: antes.lote + 1 })
      // Avisos nuevos: toast (no al abrir ni al cambiar de reunión).
      const avisos = r.avisos || []
      const claves = avisos.map(a => claveAviso(r.reunion, a))
      const k = vistos?.reunion === r.reunion ? claves.findIndex(c => !vistos.claves.has(c)) : -1
      if (k >= 0) {
        cambio.nuevoAviso = claveDe(avisos[k])
        if (!avisados.has(claves[k])) {
          avisados.add(claves[k])
          host?.notify?.({ kind: 'info', title: 'Aviso del vigía', message: avisos[k].texto.slice(0, 180) })
        }
      }
      vistos = { reunion: r.reunion, claves: new Set(claves) }
      vivo.set(cambio)
      return r.en_curso || ocupado() ? SONDEO_VIVO_MS : SONDEO_QUIETO_MS
    } catch (e) {
      if (sigue()) vivo.set({ error: explicar(e) })
      return SONDEO_QUIETO_MS
    }
  }

  // El sondeo existe mientras haya algún montaje.
  const subscribe = f => {
    const quitar = vivo.subscribe(f)
    sondeo ||= sondear(vuelta)
    return () => {
      quitar()
      if (!vivo.oyentes.size) {
        sondeo?.parar()
        sondeo = null
        vistos = null // al reabrir, los avisos que llegaron con el panel cerrado no son «nuevos»
      }
    }
  }

  async function ejecutar(ruta, body, tipo, titulo, alTerminar) {
    if (accion.get().ocupado) return
    accion.set({ ocupado: { tipo, titulo }, msg: null })
    sondeo?.ya() // sondeo rápido para ver el avance
    try {
      const r = await ctx.rest(ruta, { method: 'POST', body, timeoutMs: 240000 })
      const msg = { ok: r.ok, ...explicarSalida(r.salida || (r.ok ? 'Listo.' : 'No pude.')) }
      accion.set({ msg })
      if (r.ok) alTerminar?.()
      else host?.notify?.({ kind: 'warning', title: 'Reuniones', message: msg.texto.slice(0, 160) })
    } catch (e) {
      const { claro, tecnico } = explicar(e)
      accion.set({ msg: { ok: false, texto: claro, tecnico } })
    } finally {
      accion.set({ ocupado: null })
      sondeo?.ya()
    }
  }

  // Líneas anteriores a las ya cargadas, en tramos de 500.
  async function verAnteriores() {
    const { d, lineas, antes } = vivo.get()
    const primero = lineas[0]?.i
    if (antes.cargando || !primero) return
    vivo.set({ antes: { cargando: true, error: null } })
    const desde = Math.max(0, primero - 500)
    const misma = () => vivo.get().d?.reunion === d.reunion
    try {
      const x = await leer(ctx, `/lineas?reunion=${encodeURIComponent(d.reunion)}&desde=${desde}&limite=${primero - desde}`, misma)
      if (!misma()) return
      // Si entretanto se recargó la lista, el tramo ya no empalma con ella: se descarta.
      const actuales = vivo.get().lineas
      const empalma = actuales[0]?.i === primero
      vivo.set({ ...(empalma && { lineas: x.lineas.concat(actuales) }), antes: { cargando: false, error: null } })
    } catch (e) {
      if (misma()) vivo.set({ antes: { cargando: false, error: explicar(e) } })
    }
  }

  // Versión publicada: como mucho una consulta cada 6 h (1 h si falla), aunque se recargue. Falla en silencio.
  const version = almacen({ nueva: null, oculta: null })
  let enVuelo = null // compartida entre los dos montajes
  let memoria = null // respaldo si el almacenamiento no guarda
  const esVersion = v => typeof v === 'string' && /^\d+\.\d+\.\d+$/.test(v)
  const esRegistro = r => Number.isFinite(r?.ts) && (r.version === null || esVersion(r.version))
  const publicar = v => version.set({ nueva: v && v.localeCompare(VERSION, undefined, { numeric: true }) > 0 ? v : null })

  async function consultarVersion() {
    const g = guardado(ctx)
    const anotar = r => {
      memoria = r
      try {
        g.set('version', r)
      } catch {}
    }
    let leido
    try {
      leido = g.get('version', null)
    } catch {}
    const previo = esRegistro(leido) ? leido : memoria
    const edad = previo ? Date.now() - previo.ts : -1 // negativa: el reloj cambió, se consulta
    publicar(previo?.version)
    if (edad >= 0 && edad < REVISAR_VERSION_MS) return REVISAR_VERSION_MS - edad
    // Se anota antes como fallo: recargar a mitad de la consulta tampoco la repite.
    anotar({ version: previo?.version ?? null, ts: Date.now() - REVISAR_VERSION_MS + HORA_MS })
    try {
      const r = await fetch(URL_VERSION, { credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(10000) })
      // Solo X.Y.Z estable: una prerelease o cualquier otra cosa no casa.
      const v = r.ok && (await r.text()).match(/^version:[ \t]*(['"]?)(\d+\.\d+\.\d+)\1[ \t]*(?:#.*)?\r?$/m)?.[2]
      if (!v) return HORA_MS
      anotar({ version: v, ts: Date.now() })
      publicar(v)
      return REVISAR_VERSION_MS
    } catch {
      return HORA_MS
    }
  }

  return {
    accion,
    version,
    revisarVersion: () => (enVuelo ||= consultarVersion().finally(() => (enVuelo = null))),
    vivo: { get: vivo.get, subscribe },
    ejecutar,
    verAnteriores,
    reintentar: () => sondeo?.ya(),
    cerrarMensaje: () => accion.set({ msg: null })
  }
}
const compartidos = new WeakMap()
const compartidoDe = ctx => compartidos.get(ctx) || compartidos.set(ctx, crearCompartido(ctx)).get(ctx)

// Casillas y preferencias: en este equipo (ctx.storage o, si no existe, localStorage).
const guardado = ctx => ({
  get(clave, def) {
    if (ctx.storage) return ctx.storage.get(clave, def)
    try {
      return JSON.parse(localStorage.getItem(`${ID}.${clave}`)) ?? def
    } catch {
      return def
    }
  },
  set(clave, valor) {
    if (ctx.storage) return ctx.storage.set(clave, valor)
    try {
      localStorage.setItem(`${ID}.${clave}`, JSON.stringify(valor))
    } catch {}
  }
})

/* ───────── Piezas visuales ───────── */

const ICONOS = {
  agenda: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18',
  vivo: 'M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19 5a10 10 0 0 1 0 14M5 19a10 10 0 0 1 0-14',
  historial: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l4 2',
  video: 'M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM16 11l6-4v10l-6-4',
  buscar: 'M3 11a8 8 0 1 0 16 0a8 8 0 1 0-16 0M21 21l-4.3-4.3',
  enlace: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7',
  entrar: 'M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3',
  salir: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  der: 'M9 18l6-6-6-6',
  izq: 'M15 18l-6-6 6-6',
  abajo: 'M12 5v14M19 12l-7 7-7-7',
  recargar: 'M3 12a9 9 0 0 1 15.7-6L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.7 6L3 16M8 16H3v5',
  check: 'M20 6L9 17l-5-5',
  pregunta: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01',
  ok: 'M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0M9 12l2 2 4-4',
  idea: 'M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4',
  alerta: 'M21.7 18l-8-14a2 2 0 0 0-3.5 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3M12 9v4M12 17h.01',
  persona: 'M7 8a5 5 0 1 0 10 0a5 5 0 1 0-10 0M20 21a8 8 0 0 0-16 0',
  ruta: 'M3 19a3 3 0 1 0 6 0a3 3 0 1 0-6 0M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15M15 5a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  bandera: 'M4 22V4M4 4h13l-2 4 2 4H4',
  tarea: 'M7 3h10a4 4 0 0 1 4 4v10a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4zM9 12l2 2 4-4',
  nota: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  micro: 'M12 2a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3zM19 10v2a7 7 0 0 1-14 0v-2M12 19v3',
  sinagenda: 'M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM16 2v4M8 2v4M3 10h18M10 14l4 4M14 14l-4 4'
}
const Icono = ({ n, s = 16 }) =>
  h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, className: 'mb-ic' }, h('path', { d: ICONOS[n] }))

const Boton = ({ tipo = '', icono, children, ...p }) =>
  h('button', { type: 'button', ...p, className: `mb-btn ${tipo}` }, icono && h(Icono, { n: icono, s: 15 }), children)

const Avatar = ({ nombre, s = 28, orden }) =>
  h('span', {
    className: `mb-av${esAnonimo(nombre) ? ' anon' : ''}`,
    style: { '--s': `${s}px`, '--h': tono(nombre, orden) },
    title: nombre,
    role: 'img',
    'aria-label': nombre
  }, iniciales(nombre))

const Sara = ({ s = 34 }) => h('img', { className: 'mb-av sara', style: { '--s': `${s}px` }, src: AVATAR_SARA, alt: 'Sara IA' })

// `estable`: en las listas (varias reuniones) el color depende solo del nombre.
const Pila = ({ nombres = [], s = 22, max = 3, estable = false }) =>
  nombres.length
    ? h('span', { className: 'mb-pila' },
        nombres.slice(0, max).map(n => h(Avatar, { key: n, nombre: n, s, orden: estable ? undefined : nombres })),
        nombres.length > max && h('span', { className: 'mb-av mas', style: { '--s': `${s}px` }, title: nombres.slice(max).join(', ') }, `+${nombres.length - max}`))
    : null

const Plataforma = ({ p }) =>
  p ? h('span', { className: `mb-plat ${p}` }, h('i', null, h(Icono, { n: 'video', s: 11 })), p === 'meet' ? 'Google Meet' : 'Zoom') : null

const ETIQUETA_ESTADO = { paso: 'Ya pasó', prox: 'Próxima', curso: 'En curso', vivo: 'Sara dentro' }
const Estado = ({ st }) => h('span', { className: `mb-st ${st}` }, (st === 'curso' || st === 'vivo') && h('i'), ETIQUETA_ESTADO[st])

const Onda = () => h('span', { className: 'mb-onda', 'aria-hidden': true }, [0, 1, 2, 3, 4].map(i => h('i', { key: i })))

const Vacio = ({ icono, titulo, mal, children }) =>
  h('div', { className: 'mb-vacio', role: mal ? 'alert' : undefined },
    h('span', { className: `mb-arte${mal ? ' mal' : ''}` }, h(Icono, { n: icono, s: 26 })),
    h('h3', null, titulo),
    children)

const Tecnico = ({ texto }) =>
  texto ? h('details', { className: 'mb-tec' }, h('summary', null, 'Ver detalle técnico'), h('pre', { className: 'mb-mono' }, texto)) : null

const Fallo = ({ texto, tecnico, reintentar, children }) =>
  h('div', { className: 'mb-nota mal', role: 'alert' }, h('span', null, texto), h(Boton, { tipo: 'chico', icono: 'recargar', onClick: reintentar }, 'Reintentar'), h(Tecnico, { texto: tecnico }), children)

// Pestañas con flechas izquierda/derecha; el contenido se pinta en un `tabpanel` con id `${base}-panel`.
function Pestanas({ base, items, valor, cambiar, clase = '' }) {
  const teclas = e => {
    const paso = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!paso) return
    e.preventDefault()
    const n = (items.findIndex(x => x[0] === valor) + paso + items.length) % items.length
    cambiar(items[n][0])
    e.currentTarget.children[n].focus()
  }
  return h('div', { className: `mb-seg ${clase}`, role: 'tablist', onKeyDown: teclas },
    items.map(([v, ...c]) => h('button', { key: v, type: 'button', role: 'tab', id: `${base}-${v}`, 'aria-controls': `${base}-panel`, 'aria-selected': valor === v, tabIndex: valor === v ? 0 : -1, onClick: () => cambiar(v) }, ...c)))
}

// Columna con degradado abajo mientras quede contenido por ver.
function Desplazable({ children, ...p }) {
  const caja = useRef(null)
  const marcar = () => {
    const el = caja.current
    el?.classList.toggle('mas', el.scrollHeight - el.scrollTop - el.clientHeight > 4)
  }
  useLayoutEffect(marcar)
  useEffect(() => {
    const ro = new ResizeObserver(marcar)
    ro.observe(caja.current)
    return () => ro.disconnect()
  }, [])
  return h('div', { ...p, className: 'mb-ladoscroll', ref: caja, onScroll: marcar }, children)
}

const ServidorViejo = ({ reintentar }) =>
  h(Vacio, { icono: 'historial', titulo: 'El servidor todavía tiene la versión anterior del panel' },
    h('p', null, 'Esta parte estará disponible cuando se actualice el panel en el servidor.'),
    h(Boton, { icono: 'recargar', onClick: reintentar }, 'Reintentar'))

// Comienzo estimado de cada reunión en el reloj de este equipo. Se queda con el más antiguo: nunca retrocede.
// Salvo el estimado mientras arrancaba la sesión, que es provisional y se rehace al salir de esa fase.
const ARRANCANDO = ['iniciando', 'conectando']
const comienzos = new Map()
const comienzoDe = d => {
  const nuevo = d.recibido - (d.estado.duracion_s + Math.max(0, d.estado.edad_s || 0)) * 1000
  const previo = comienzos.get(d.reunion)
  const arranca = ARRANCANDO.includes(d.estado.estado)
  const c = !previo || (previo.provisional && !arranca) ? nuevo : Math.min(nuevo, previo.c)
  comienzos.set(d.reunion, { c, provisional: arranca && (previo?.provisional ?? true) })
  return c
}

const Cronometro = ({ datos }) => {
  const [, setN] = useState(0)
  useEffect(() => {
    if (!datos.en_curso) return
    const t = setInterval(() => setN(n => n + 1), 1000)
    return () => clearInterval(t)
  }, [datos.en_curso])
  const e = datos.estado || {}
  if (typeof e.duracion_s !== 'number') return h('span', { className: 'mb-mono' }, e.duracion || '')
  return h('span', { className: 'mb-mono' }, reloj(datos.en_curso ? (Date.now() - comienzoDe(datos)) / 1000 : e.duracion_s))
}

// Confirmación propia: no depende de que esta versión de la app exporte ConfirmDialog.
function Confirmar({ pedido, cerrar }) {
  const caja = useRef(null)
  const id = useId()
  useEffect(() => {
    const antes = document.activeElement
    caja.current.querySelector('[data-no]').focus()
    return () => antes?.isConnected && antes.focus()
  }, [])
  const teclas = e => {
    // Un Enter sostenido desde que se abrió el diálogo no puede confirmarlo ni cerrarlo.
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) return e.preventDefault()
    if (e.key === 'Escape') {
      e.stopPropagation()
      cerrar()
    } else if (e.key === 'Tab') {
      const b = [...caja.current.querySelectorAll('button')]
      const n = b.indexOf(document.activeElement)
      e.preventDefault()
      b[(n + (e.shiftKey ? b.length - 1 : 1)) % b.length].focus()
    }
  }
  return h('div', { className: 'mb-modal', onKeyDown: teclas, onMouseDown: e => e.target === e.currentTarget && cerrar() },
    h('div', { ref: caja, role: 'dialog', 'aria-modal': true, 'aria-labelledby': id },
      h('h3', { id }, pedido.titulo),
      h('p', null, pedido.texto),
      h('div', { className: 'mb-fila fin' },
        h(Boton, { 'data-no': true, onClick: cerrar }, 'Cancelar'),
        h(Boton, {
          tipo: pedido.peligro ? 'peligro' : 'pri',
          'data-si': true,
          onClick: () => {
            cerrar()
            pedido.si()
          }
        }, pedido.boton))))
}

/* ───────── Hacia dónde va ───────── */

const hayBloques = b => !!b && Object.values(b).some(v => v?.length)

function useHechas(ctx, reunion) {
  const clave = `hechas:${reunion}`
  const [hechas, setHechas] = useState(() => guardado(ctx).get(clave, {}))
  useEffect(() => {
    const releer = () => setHechas(guardado(ctx).get(clave, {}))
    releer()
    window.addEventListener('mbr-hechas', releer) // panel lateral y página a la vez
    return () => window.removeEventListener('mbr-hechas', releer)
  }, [ctx, clave])
  const alternar = id => {
    const nuevas = { ...guardado(ctx).get(clave, {}) }
    if (nuevas[id]) delete nuevas[id]
    else nuevas[id] = true
    guardado(ctx).set(clave, nuevas)
    window.dispatchEvent(new Event('mbr-hechas'))
  }
  return [hechas, alternar]
}

const Bloque = ({ tipo, icono, titulo, items, vacio, pintar }) =>
  h('section', { className: `mb-rb ${tipo}` },
    h('h4', null, h(Icono, { n: icono, s: 15 }), h('span', null, titulo), h('em', null, items.length)),
    h('ul', null, items.length ? items.map(pintar) : h('li', { className: 'mb-nada' }, vacio)))

const Hora = ({ hora }) => h('span', { className: 'mb-mono mb-rh' }, hora ? hora.slice(0, 5) : '')

const renglon = (x, i) => h('li', { key: i, className: 'mb-tema' }, h(Hora, { hora: x.hora }), h('span', null, sinMarcas(x.texto)))

function Rumbo({ ctx, reunion, bloques, resumen, hablantes }) {
  const [hechas, alternar] = useHechas(ctx, reunion)
  if (!hayBloques(bloques)) {
    return resumen?.texto
      ? h('div', { className: 'mb-texto' }, sinMarcas(resumen.texto).replace(/^#+\s*/gm, ''))
      : h('div', { className: 'mb-nada' }, 'El vigía aún no ha escrito el resumen.')
  }
  const b = bloques
  const extra = (tipo, icono, titulo, items) => (items?.length ? h(Bloque, { tipo, icono, titulo, items, pintar: renglon }) : null)
  return h('div', { className: 'mb-rumbo' },
    h(Bloque, {
      tipo: 't',
      icono: 'ruta',
      titulo: 'Temas',
      items: b.temas || [],
      vacio: 'Sin temas por ahora.',
      pintar: (x, i) => {
        const [, titulo, detalle] = /^(.{3,60}?):\s+(.+)$/s.exec(sinMarcas(x.texto)) || [null, sinMarcas(x.texto)]
        return h('li', { key: i, className: 'mb-tema' }, h(Hora, { hora: x.hora }), h('div', null, h('b', null, titulo), detalle && h('p', null, detalle)))
      }
    }),
    h(Bloque, {
      tipo: 'd',
      icono: 'bandera',
      titulo: 'Decisiones',
      items: b.decisiones || [],
      vacio: 'Aún no se ha tomado ninguna decisión.',
      pintar: (x, i) =>
        h('li', { key: i, className: 'mb-dec' },
          h('span', { className: 'mb-dok' }, h(Icono, { n: 'check', s: 13 })),
          h('div', null, h('b', null, sinMarcas(x.texto)), h(Hora, { hora: x.hora })))
    }),
    h(Bloque, {
      tipo: 'k',
      icono: 'tarea',
      titulo: 'Tareas',
      items: b.tareas || [],
      vacio: 'Sin tareas por ahora.',
      pintar: t =>
        h('li', { key: t.id, className: `mb-tar${hechas[t.id] ? ' hecha' : ''}` },
          h('button', {
            type: 'button',
            className: 'mb-chk',
            role: 'checkbox',
            'aria-checked': !!hechas[t.id],
            'aria-label': `Marcar tarea: ${sinMarcas(t.texto)}`,
            onClick: () => alternar(t.id)
          }, h(Icono, { n: 'check', s: 12 })),
          h('div', null,
            h('b', null, sinMarcas(t.texto)),
            (t.responsable || t.fecha) && h('div', { className: 'mb-dueno' },
              t.responsable && h(Fragment, null, h(Avatar, { nombre: hablanteDe(t.responsable, hablantes), s: 20, orden: hablantes }), h('span', null, t.responsable)),
              t.fecha && h('span', { className: `mb-chip${/^hoy$/i.test(t.fecha) ? ' hoy' : ''}` }, t.fecha))))
    }),
    extra('p', 'pregunta', 'Preguntas abiertas', b.preguntas),
    extra('k', 'persona', 'Pendientes tuyos', b.pendientes),
    extra('t', 'idea', 'Lectura', b.lectura),
    extra('t', 'nota', 'Fechas, cifras y otros', b.otros))
}

const Notas = ({ notas = [] }) =>
  notas.length
    ? h('section', { className: 'mb-rb t' },
        h('h4', null, h(Icono, { n: 'nota', s: 15 }), h('span', null, 'Tus notas'), h('em', null, notas.length)),
        h('ul', null, notas.map(renglon)))
    : null

/* ───────── Hilo (transcripción + avisos) ───────── */

const TIPO_AVISO = {
  pregunta_sin_responder: ['pregunta', 'amarillo'],
  compromiso: ['ok', 'verde'],
  contradiccion_ficha: ['alerta', 'rojo'],
  pendiente_jheison: ['persona', 'morado'],
  recomendacion: ['idea', 'azul']
}
const Aviso = ({ a, nuevo }) => {
  const [icono, color] = TIPO_AVISO[a.tipo] || ['alerta', 'amarillo']
  return h('article', { className: `mb-aviso ${color}${nuevo ? ' nuevo' : ''}` },
    h('span', { className: 'mb-aic' }, h(Icono, { n: icono, s: 15 })),
    h('div', null,
      h('div', { className: 'mb-am' }, h('b', null, a.etiqueta), h('time', { className: 'mb-mono' }, String(a.hora || '').slice(0, 5)), nuevo && h('span', { className: 'mb-tag' }, 'Nuevo')),
      h('p', null, a.texto)))
}

// Un mensaje solo se repinta si cambian sus líneas, la búsqueda, el resaltado de «nuevas» o los colores.
const Mensaje = memo(
  ({ g, q, desde, orden }) =>
    h('div', { className: 'mb-msg' },
      h(Avatar, { nombre: g.hablante, s: 30, orden }),
      h('div', null,
        h('div', { className: 'mb-mh' },
          h('b', { className: `mb-quien${esAnonimo(g.hablante) ? ' anon' : ''}`, style: { '--h': tono(g.hablante, orden) } }, g.hablante),
          h('time', { className: 'mb-mono' }, String(g.hora).slice(0, 5))),
        g.lineas.map(l => h('p', { key: l.i, 'data-i': l.i, className: l.i >= desde ? 'mb-fresca' : undefined }, resaltar(l.texto, q))))),
  (a, b) =>
    a.q === b.q && a.orden === b.orden && a.g.lineas.length === b.g.lineas.length &&
    a.g.lineas[0] === b.g.lineas[0] && a.g.lineas.at(-1) === b.g.lineas.at(-1) &&
    (a.desde === b.desde || Math.min(a.desde, b.desde) > a.g.lineas.at(-1).i))

const SIN_AVISOS = []
const Hilo = memo(({ lineas, avisos = SIN_AVISOS, hayAntes = false, q = '', frescas = 0, nuevoAviso, hablantes }) => {
  const primera = frescas ? lineas[lineas.length - frescas] : null
  const desde = primera ? primera.i : Infinity
  return agruparHilo(lineas, avisos, hayAntes).map(g =>
    g.aviso
      ? h('div', { key: `a${claveDe(g.aviso)}`, className: 'mb-inl' }, h(Aviso, { a: g.aviso, nuevo: claveDe(g.aviso) === nuevoAviso }))
      : h(Mensaje, { key: g.lineas[0].i, g, q, desde, orden: hablantes }))
})

/* ───────── En vivo ───────── */

const ESTADOS = {
  dentro: ['vivo', 'En vivo'],
  sala_espera: ['espera', 'Sala de espera'],
  conectando: ['espera', 'Conectando…'],
  iniciando: ['espera', 'Iniciando…'],
  desconocido: ['espera', 'Entrando…'],
  terminado: ['fin', 'Terminó'],
  terminada: ['fin', 'Terminó'],
  rechazado: ['mal', 'Rechazado'],
  bloqueado: ['mal', 'Bloqueado'],
  error: ['mal', 'Error']
}

const tituloDe = d => d?.titulo || d?.evento?.titulo || (d?.estado?.codigo ? `Reunión ${d.estado.codigo}` : 'Reunión')

function Conexion({ d, ancho }) {
  const [abierta, setAbierta] = useState(false)
  const e = d.estado || {}
  const viejo = d.en_curso && typeof e.edad_s === 'number' && e.edad_s > 90
  const mal = d.en_curso && (viejo || !e.escucha_conectada)
  const filas = [
    d.en_curso && ['Escucha', e.escucha_conectada ? 'Conectada' : 'Caída', !e.escucha_conectada],
    d.en_curso && ['Vigía', e.vigia ? 'Activo' : 'Apagado', !e.vigia],
    e.latencia_p50_s != null && ['Retraso de la transcripción', `${e.latencia_p50_s} s (máx. ${e.latencia_p95_s} s)`, e.latencia_p95_s > 5],
    ['Huecos de audio', e.huecos ? String(e.huecos) : 'Ninguno', e.huecos > 0],
    viejo && ['Datos', `Sin datos hace ${e.edad_s} s`, true],
    e.participantes != null && ['Participantes', String(e.participantes)],
    e.desde && ['Desde', e.desde.slice(0, 5)],
    e.motivo_salida && ['Salida', e.motivo_salida]
  ].filter(Boolean)
  const texto = !d.en_curso ? 'Detalles' : viejo ? 'Sin datos' : mal ? 'Escucha caída' : ancho ? 'Conexión estable' : 'Estable'
  return h(Fragment, null,
    h('button', { type: 'button', className: 'mb-lnk mb-con', 'aria-expanded': abierta, onClick: () => setAbierta(v => !v) },
      h('i', { className: mal ? 'mal' : '' }), texto),
    abierta && h('div', { className: 'mb-salud', role: 'status' },
      filas.map(([k, v, aviso]) => h('div', { key: k }, h('span', null, k), h('b', { className: aviso ? 'mal' : '' }, v)))))
}

function PanelHilo({ d, lineas, frescas, ancho, hilo }) {
  const { pegado, nuevas, setNuevas, avisosEnHilo, setAvisosEnHilo, nuevoAviso, antes, verAnteriores } = hilo
  const caja = useRef(null)
  const contenido = useRef(null)
  const ancla = useRef(null) // { i, y }: línea que debe quedarse donde está al insertar las anteriores
  const ultimoTop = useRef(0)
  const primero = lineas[0]?.i || 0
  const avisos = avisosEnHilo ? d.avisos || SIN_AVISOS : SIN_AVISOS
  const t = escala(lineas)
  const avisosAntes = primero ? avisos.filter(a => t(a.hora) < t(lineas[0].hora)).length : 0
  const alFinal = () => {
    if (pegado.current) caja.current.scrollTop = caja.current.scrollHeight
  }
  // Al montar o al llegar líneas: baja solo si el usuario estaba abajo; si subió a leer, no lo arrastra.
  useLayoutEffect(() => {
    const a = ancla.current
    if (a && primero < a.i) {
      const p = caja.current.querySelector(`p[data-i="${a.i}"]`)
      if (p) caja.current.scrollTop += p.getBoundingClientRect().top - a.y
      ancla.current = null
    }
    alFinal()
  }, [lineas, avisosEnHilo, d.avisos, ancho])
  // Los mensajes fuera de pantalla se miden al verse (content-visibility): al crecer, se sigue pegado al final.
  useEffect(() => {
    const ro = new ResizeObserver(alFinal)
    ro.observe(contenido.current)
    ro.observe(caja.current)
    return () => ro.disconnect()
  }, [])
  const alScroll = () => {
    const el = caja.current
    if (el.scrollHeight - el.scrollTop - el.clientHeight < 40) {
      pegado.current = true
      setNuevas(0)
    } else if (el.scrollTop < ultimoTop.current) pegado.current = false // solo al subir
    ultimoTop.current = el.scrollTop
  }
  const bajar = () => {
    pegado.current = true
    alFinal()
    setNuevas(0)
  }
  const cargar = () => {
    const p = caja.current.querySelector(`p[data-i="${primero}"]`)
    ancla.current = p && { i: primero, y: p.getBoundingClientRect().top }
    verAnteriores()
  }
  return h('div', { className: 'mb-tpanel' },
    primero > 0 && h('div', { className: 'mb-tmas' },
      h('span', null, `Hay ${primero} ${primero === 1 ? 'línea anterior' : 'líneas anteriores'}${avisosAntes ? ` y ${avisosAntes} ${avisosAntes === 1 ? 'aviso' : 'avisos'}` : ''}.`),
      h(Boton, { tipo: 'chico', disabled: antes.cargando, onClick: cargar }, antes.cargando ? 'Cargando…' : 'Ver anteriores'),
      antes.error && h('span', { className: 'mb-mal', role: 'alert' }, `No pude leerlas. ${antes.error.claro}`),
      h(Tecnico, { texto: antes.error?.tecnico })),
    h('div', { className: 'mb-tscroll', ref: caja, onScroll: alScroll, 'aria-live': 'polite', tabIndex: 0, role: 'log', 'aria-label': 'Transcripción' },
      !lineas.length && h('div', { className: 'mb-nada' }, 'Aún no hay líneas transcritas.'),
      h('div', { ref: contenido },
        h(Hilo, { lineas, avisos, hayAntes: primero > 0, frescas, nuevoAviso, hablantes: d.hablantes }))),
    nuevas > 0 && h('button', { type: 'button', className: 'mb-pill', onClick: bajar }, h(Icono, { n: 'abajo', s: 14 }), `${nuevas} ${nuevas === 1 ? 'nueva' : 'nuevas'}`),
    h('div', { className: 'mb-tpie' },
      d.en_curso && h(Onda),
      h('span', null, d.en_curso ? 'Transcribiendo' : `${d.total ?? lineas.length} ${(d.total ?? lineas.length) === 1 ? 'línea' : 'líneas'}`),
      h('span', { className: 'mb-crece' }),
      h('label', { className: 'mb-tg' },
        h('input', { type: 'checkbox', checked: avisosEnHilo, onChange: e => setAvisosEnHilo(e.target.checked) }),
        h('span', null, ancho ? 'Avisos en el hilo' : 'Avisos'))))
}

function EnVivo({ ctx, d, lineas, frescas, ancho, hilo, salir, ocupado, siguiente, ultima }) {
  const [sub, setSub] = useState('tx')
  const base = useId()
  const hoja = (...c) => h('div', { className: 'mb-scroll' }, h('div', { className: 'mb-pad' }, h('h1', null, 'En vivo'), ...c))
  if (!d) return hoja(h('div', { className: 'mb-nada', role: 'status' }, 'Cargando…'))
  if (!d.hay_reunion || (!d.en_curso && !ultima.viendo)) {
    return hoja(h(Vacio, { icono: 'micro', titulo: 'Sara no está en ninguna reunión' },
      h('p', null, 'Cuando entre, aquí verás la transcripción en vivo, sus avisos y hacia dónde va la conversación.'),
      siguiente && h('div', { className: 'mb-sig' }, h('span', { className: 'mb-dim' }, `Lo siguiente en tu agenda · ${siguiente.cuando}`), h('b', null, siguiente.titulo, ' ', h('span', { className: 'mb-mono mb-dim' }, siguiente.hora))),
      d.hay_reunion && h(Boton, { onClick: () => ultima.ver(true) }, 'Ver la última reunión')))
  }
  const e = d.estado || {}
  const [clase, etiqueta] = d.en_curso ? ESTADOS[e.estado] || ['espera', e.estado || '—'] : ['fin', ESTADOS[e.estado]?.[1] || 'Terminó']
  const cabecera = h('section', { className: 'mb-lh' },
    h('div', { className: 'mb-fila entre' },
      h('div', { className: 'mb-fila' }, h('span', { className: `mb-pildora ${clase}` }, h('i'), etiqueta), h(Cronometro, { datos: d })),
      d.en_curso
        ? h(Boton, { tipo: 'peligro chico', icono: 'salir', disabled: !!ocupado, onClick: salir }, ancho ? 'Sacar a Sara' : 'Salir')
        : h(Boton, { tipo: 'chico', onClick: () => ultima.ver(false) }, 'Cerrar')),
    h('h2', null, tituloDe(d)),
    h('div', { className: 'mb-fila envuelve' },
      h(Plataforma, { p: e.plataforma !== undefined ? e.plataforma : plataforma(e.codigo) }),
      h(Pila, { nombres: d.hablantes || [], s: 24 }),
      e.participantes != null && h('span', { className: 'mb-dim' }, `${e.participantes} ${e.participantes === 1 ? 'persona' : 'personas'}`),
      h('span', { className: 'mb-crece' }),
      h(Conexion, { d, ancho })))
  const rumbo = h(Fragment, null,
    d.resumen?.hasta && h('div', { className: 'mb-dim mb-chico' }, `Actualizado hasta las ${d.resumen.hasta.slice(0, 5)}`),
    h(Rumbo, { ctx, reunion: d.reunion, bloques: d.bloques, resumen: d.resumen, hablantes: d.hablantes }),
    h(Notas, { notas: d.notas }))
  const panel = h(PanelHilo, { d, lineas, frescas, ancho, hilo })
  if (ancho) {
    return h('div', { className: 'mb-live' }, cabecera,
      h('div', { className: 'mb-lcols' }, panel,
        h('aside', { className: 'mb-lado' }, h('h3', { className: 'mb-bh' }, 'Hacia dónde va'), h(Desplazable, { tabIndex: 0 }, rumbo))))
  }
  return h('div', { className: 'mb-live' }, cabecera,
    h(Pestanas, {
      base,
      valor: sub,
      cambiar: setSub,
      items: [['tx', 'Transcripción', d.avisos?.length ? h('em', { key: 'n', title: 'Avisos del vigía' }, d.avisos.length) : null], ['rumbo', 'Hacia dónde va']]
    }),
    h('div', { className: `mb-tp llena ${sub}`, role: 'tabpanel', id: `${base}-panel`, 'aria-labelledby': `${base}-${sub}` },
      sub === 'tx' ? panel : h(Desplazable, null, rumbo)))
}

/* ───────── Agenda ───────── */

const ALTO_HORA = 60

function BotonEvento({ ev, st, entrar, abrirVivo, haySara, ocupado, resumen, verResumen, conAyuda, principal }) {
  if (st === 'vivo') return h(Boton, { tipo: 'pri chico', icono: 'vivo', onClick: abrirVivo }, 'Abrir en vivo')
  if (st === 'paso') return resumen ? h(Boton, { tipo: 'chico fantasma', onClick: () => verResumen(resumen) }, 'Ver resumen', h(Icono, { n: 'der', s: 14 })) : null
  if (!/^https:\/\//i.test(ev.enlace || '')) return h('span', { className: 'mb-dim mb-chico' }, 'Sin enlace de reunión')
  return h(Fragment, null,
    h(Boton, {
      tipo: `chico ${st === 'curso' || principal ? 'pri' : 'suave'}`,
      icono: 'entrar',
      disabled: haySara || ocupado,
      title: haySara ? 'Sara está en otra reunión. Primero hay que sacarla de allí.' : undefined,
      onClick: () => entrar(ev)
    }, st === 'curso' ? 'Sara entra ahora' : 'Sara entra'),
    conAyuda && haySara && h('div', { className: 'mb-dim mb-chico mb-ayuda' }, 'Sara está en otra reunión. Cuando salga, podrá entrar aquí.'))
}

function Rejilla({ dias, eventos, hoy, ahoraMin, estadoDe, sel, setSel, alto }) {
  const porDia = dias.map(dia => eventos.filter(e => enDia(e, dia)))
  const tramos = porDia.map((evs, i) => repartir(evs.filter(e => !e.todo_dia).map(e => tramoDe(e, dias[i]))))
  const todos = tramos.flat()
  // 09–19 h, ampliado si hay eventos fuera.
  const h0 = Math.min(9, ...todos.map(t => Math.floor(t.ini / 60)))
  const h1 = Math.max(19, ...todos.map(t => Math.ceil(t.fin / 60)))
  const horas = Array.from({ length: h1 - h0 + 1 }, (_, i) => h0 + i)
  const y = min => ((min - h0 * 60) * ALTO_HORA) / 60 + 8
  const altoCuerpo = (h1 - h0) * ALTO_HORA + 16
  const ahoraVisible = dias.includes(hoy) && ahoraMin >= h0 * 60 && ahoraMin <= h1 * 60
  const caja = useRef(null)
  useLayoutEffect(() => {
    // Que la línea de «ahora» se vea al abrir.
    caja.current.scrollTop = ahoraVisible ? Math.max(0, y(ahoraMin) - caja.current.clientHeight * 0.65) : 0
  }, [dias[0]])
  const columnas = { gridTemplateColumns: `repeat(${dias.length}, minmax(0, 1fr))` }
  const boton = (ev, clase, estilo, ...contenido) =>
    h('button', {
      key: ev.id,
      type: 'button',
      className: `mb-ev ${estadoDe(ev)} ${clase}${sel === ev.id ? ' sel' : ''}`,
      style: estilo,
      'aria-pressed': sel === ev.id,
      'aria-label': `${ev.titulo}, ${ev.todo_dia ? 'todo el día' : ev.hora}, ${ETIQUETA_ESTADO[estadoDe(ev)]}`,
      title: ev.titulo,
      onClick: () => setSel(ev.id)
    }, ...contenido)
  return h('div', { className: 'mb-card mb-cal', style: { height: alto } },
    h('div', { className: 'mb-cab' }, h('span'), h('div', { style: columnas },
      dias.map(d => h('div', { key: d, className: d === hoy ? 'hoy' : '' }, h('small', null, nombreDia(d).slice(0, 3)), h('b', null, numDia(d)))))),
    porDia.some(evs => evs.some(e => e.todo_dia)) && h('div', { className: 'mb-cab todo' }, h('span', { className: 'mb-dim' }, 'Día'), h('div', { style: columnas },
      porDia.map((evs, i) => h('div', { key: i }, evs.filter(e => e.todo_dia).map(e => boton(e, 'dia', undefined, h('b', null, e.titulo))))))),
    h('div', { className: 'mb-cuerpo', ref: caja },
      h('div', { className: 'mb-horas', style: { minHeight: altoCuerpo } },
        horas.map(x => h('span', { key: x, className: 'mb-mono', style: { top: y(x * 60) } }, `${dos(x)}:00`)),
        ahoraVisible && h('em', { className: 'mb-mono', style: { top: y(ahoraMin) } }, `${dos(Math.floor(ahoraMin / 60))}:${dos(ahoraMin % 60)}`)),
      h('div', { className: 'mb-cols', style: { minHeight: altoCuerpo, ...columnas } },
        horas.map(x => h('u', { key: `h${x}`, style: { top: y(x * 60) } })),
        dias.map((d, i) => h('div', { key: d, className: `mb-col${d === hoy ? ' hoy' : ''}` },
          tramos[i].map(t => {
            const altoEv = Math.max(((t.fin - t.ini) * ALTO_HORA) / 60 - 3, 24)
            return boton(t.ev, altoEv < 36 ? 'corto' : '', {
              top: y(t.ini),
              height: altoEv,
              left: `calc(${(t.col * 100) / t.cols}% + 3px)`,
              width: `calc(${100 / t.cols}% - 6px)`,
              '--ln': Math.max(1, Math.floor((altoEv - (altoEv >= 58 ? 26 : 10)) / 16))
            }, h('b', null, t.ev.titulo), altoEv >= 58 && h('span', { className: 'mb-mono' }, t.ev.hora), t.ev.sara_dentro && h('i'))
          }),
          d === hoy && ahoraVisible && h('div', { className: 'mb-ahora', style: { top: y(ahoraMin) } }))))))
}

function PanelEvento({ ev, st, ...acciones }) {
  if (!ev) return h('div', { className: 'mb-card mb-evp' }, h('span', { className: 'mb-dim' }, 'No hay eventos en esta semana.'))
  const personas = ev.personas || []
  return h('div', { className: 'mb-card mb-evp' },
    h('div', { className: 'mb-fila entre envuelve' }, h(Estado, { st }),
      h('span', { className: 'mb-mono mb-dim mb-chico' }, `${mayus(nombreDia(ev.fecha).slice(0, 3))} ${numDia(ev.fecha)} · ${ev.todo_dia ? 'todo el día' : `${ev.hora}–${ev.fin}`}`)),
    h('h3', null, ev.titulo),
    h(Plataforma, { p: plataforma(ev.enlace) }),
    h('div', { className: 'mb-pers' },
      personas.length
        ? personas.map(p => h('div', { key: p }, h(Avatar, { nombre: p, s: 26 }), h('span', null, p)))
        : h('span', { className: 'mb-dim' }, ev.asistentes ? `${ev.asistentes} invitados` : 'Sin invitados en el evento')),
    h('div', { className: 'mb-acc' }, h(BotonEvento, { ev, st, conAyuda: true, principal: true, ...acciones })))
}

function CampoEnlace({ entrar, haySara, ocupado }) {
  const [enlace, setEnlace] = useState('')
  const [error, setError] = useState('')
  const id = useId()
  const enviar = e => {
    e.preventDefault()
    const { url, motivo } = revisarEnlace(enlace)
    if (!url) return setError(motivo)
    setError('')
    entrar({ enlace: url }, () => setEnlace(''))
  }
  return h('form', { className: 'mb-card mb-enlace', onSubmit: enviar, noValidate: true },
    h('div', { className: 'mb-bh' }, 'Entrar con un enlace'),
    h('div', { className: 'mb-enlacefila' },
      h('label', { className: 'mb-campo' }, h(Icono, { n: 'enlace' }),
        h('input', {
          type: 'url',
          value: enlace,
          placeholder: 'Enlace de Meet o Zoom',
          'aria-label': 'Enlace de la reunión',
          'aria-invalid': !!error,
          'aria-describedby': error ? id : undefined,
          autoComplete: 'off',
          spellCheck: false,
          disabled: haySara || ocupado,
          onChange: e => {
            setEnlace(e.target.value)
            setError('')
          }
        })),
      h(Boton, { type: 'submit', icono: 'entrar', tipo: enlace.trim() ? 'pri' : '', title: haySara ? 'Sara ya está en una reunión' : undefined, disabled: haySara || ocupado || !enlace.trim() }, 'Entrar')),
    error && h('div', { className: 'mb-mal mb-chico', id, role: 'alert' }, error))
}

function Agenda({ ag, lunes, semana, setSemana, reintentar, ancho, w, alto, haySara, ocupado, entrar, abrirVivo, resumenDe, verResumen, ahora }) {
  const [sel, setSel] = useState(null)
  const [diaSel, setDiaSel] = useState(null)
  const { eventos, hoy, viejo, error, cargando } = ag
  const estadoDe = ev => estadoEvento(ev, ahora, hoy)
  const dia7 = Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i))
  const finde = d => [0, 6].includes(aFecha(d).getUTCDay())
  const hayFinde = dia7.some(d => finde(d) && (d === hoy || eventos?.some(e => enDia(e, d))))
  const dias = viejo ? [hoy] : hayFinde ? dia7 : dia7.slice(0, 5)
  const dia = viejo ? hoy : dia7.includes(diaSel) ? diaSel : dia7.includes(hoy) ? hoy : lunes
  const porHora = (a, b) => (a.hora || '').localeCompare(b.hora || '')
  const delDia = (eventos || []).filter(e => enDia(e, dia)).sort(porHora)
  const siguiente = (eventos || []).filter(e => e.fecha === hoy && !e.todo_dia && e.enlace && estadoDe(e) === 'prox').sort(porHora)[0]
  const elegido = eventos?.find(e => e.id === sel) || eventos?.find(e => estadoDe(e) === 'vivo' && !siguiente) || siguiente ||
    eventos?.find(e => estadoDe(e) === 'curso') || eventos?.find(e => estadoDe(e) === 'prox') || eventos?.[0]
  const acciones = ev => ({ entrar, abrirVivo, haySara, ocupado, resumen: ev && resumenDe(ev), verResumen })

  const controles = !viejo && h('div', { className: 'mb-semana' },
    h(Boton, { tipo: 'chico', onClick: () => { setSemana(0); setDiaSel(null) } }, 'Hoy'),
    h(Boton, { tipo: 'chico fantasma', onClick: () => setSemana(semana - 1), disabled: semana <= -52, 'aria-label': 'Semana anterior' }, h(Icono, { n: 'izq', s: 15 })),
    h(Boton, { tipo: 'chico fantasma', onClick: () => setSemana(semana + 1), disabled: semana >= 52, 'aria-label': 'Semana siguiente' }, h(Icono, { n: 'der', s: 15 })),
    h('span', { className: 'mb-mono mb-dim mb-rango' }, rangoSemana(lunes)),
    ancho && eventos && !hayFinde && h('span', { className: 'mb-dim mb-chico' }, '· Sáb y dom sin reuniones'))

  const vacioDia = h(Vacio, { icono: 'agenda', titulo: eventos?.length ? 'Nada agendado este día' : 'No hay reuniones en tu calendario' },
    h('p', null, eventos?.length
      ? 'Un día libre. Si surge una llamada, pega el enlace y Sara entra.'
      : 'Cuando aparezca un evento con enlace de Meet o Zoom, Sara podrá entrar desde aquí. También puedes pegar un enlace.'))

  const detalle = error && h(Tecnico, { texto: `GET /api/plugins/${ID}${error.ruta}\n→ ${error.tecnico || error.claro}` })

  let principal
  if (!eventos && error) {
    principal = h('div', { className: 'mb-card' }, h(Vacio, { icono: 'sinagenda', titulo: 'No pude leer tu calendario', mal: true },
      h('p', null, 'Tus reuniones siguen a salvo. Reintenta o pega abajo el enlace de la reunión.'),
      h(Boton, { tipo: 'pri', icono: 'recargar', onClick: reintentar, disabled: cargando }, cargando ? 'Reintentando…' : 'Reintentar'),
      detalle))
  } else if (!eventos) {
    principal = h('div', { className: 'mb-card' }, h('div', { className: 'mb-vacio', role: 'status' }, 'Cargando tu agenda…'))
  } else if (!eventos.length) {
    principal = h(Fragment, null,
      !ancho && !viejo && h(TiraDias, { dia7, dia, hoy, setDiaSel }),
      h('div', { className: 'mb-card' }, vacioDia))
  } else if (!ancho) {
    principal = h(Fragment, null,
      !viejo && h(TiraDias, { dia7, dia, hoy, setDiaSel }),
      delDia.length
        ? h('ul', { className: 'mb-filas' }, delDia.map(ev => {
            const st = estadoDe(ev)
            return h('li', { key: ev.id, className: `mb-item ${st}` },
              h('div', { className: 'mb-mono mb-it' }, ev.todo_dia ? h('b', null, 'Día') : h(Fragment, null, h('b', null, ev.hora), h('span', null, ev.fin))),
              h('div', { className: 'mb-ic2' },
                h('div', { className: 'mb-fila entre arriba' }, h('h3', null, ev.titulo), h(Estado, { st })),
                h('div', { className: 'mb-fila envuelve' }, h(Plataforma, { p: plataforma(ev.enlace) }), h(Pila, { nombres: ev.personas || [], estable: true })),
                h('div', null, h(BotonEvento, { ev, st, ...acciones(ev) }))))
          }))
        : h('div', { className: 'mb-card' }, vacioDia))
  } else {
    principal = h(Rejilla, { dias, eventos, hoy, ahoraMin: ahora, estadoDe, sel: elegido?.id, setSel, alto })
  }

  const lateral = ancho && eventos?.length > 0 && h(PanelEvento, { ev: elegido, st: elegido && estadoDe(elegido), ...acciones(elegido) })
  const enlace = h(CampoEnlace, { entrar, haySara, ocupado })
  return h('div', { className: 'mb-scroll' }, h('div', { className: 'mb-pad' },
    h('header', { className: 'mb-ph' },
      h('div', null, h('h1', null, 'Agenda'), h('p', { className: 'mb-dim' }, ancho ? (viejo ? 'Hoy' : 'Semana') : fechaLarga(dia))),
      controles),
    viejo && h('div', { className: 'mb-nota', role: 'status' }, 'El servidor todavía tiene la versión anterior del panel: solo se muestran los eventos de hoy.'),
    eventos && error && h(Fallo, { texto: `No pude actualizar tu calendario. ${error.claro} Estás viendo lo último que se leyó.`, reintentar }, detalle),
    !ancho && !haySara && siguiente && h('div', { className: 'mb-sigue' },
      h('div', null, h('span', { className: 'mb-dim' }, `Lo siguiente · en ${faltan(aMin(siguiente.hora) - ahora)}`), h('b', null, siguiente.titulo), h('span', { className: 'mb-dim mb-mono' }, `${siguiente.hora} – ${siguiente.fin}`)),
      h(BotonEvento, { ev: siguiente, st: 'prox', ...acciones(siguiente) })),
    !ancho
      ? h(Fragment, null, principal, enlace)
      : w >= 1280
        ? h('div', { className: 'mb-agw' }, h('div', null, principal), h('div', { className: 'mb-agr' }, lateral, enlace))
        : h(Fragment, null, principal, h('div', { className: 'mb-agb' }, lateral, enlace))))
}

const TiraDias = ({ dia7, dia, hoy, setDiaSel }) =>
  h('div', { className: 'mb-dias', role: 'group', 'aria-label': 'Días de la semana' }, dia7.map(d =>
    h('button', { key: d, type: 'button', 'aria-pressed': d === dia, 'aria-label': fechaLarga(d), className: d === hoy ? 'hoy' : '', onClick: () => setDiaSel(d) },
      h('small', null, nombreDia(d).slice(0, 3)), h('b', null, numDia(d)))))

/* ───────── Historial ───────── */

function useHistorial(ctx, activo) {
  const [texto, setTexto] = useState('')
  const [q, setQ] = useState('')
  const [datos, setDatos] = useState(null) // { q, filtro, total, reuniones }
  const [fallo, setFallo] = useState(null) // { viejo, claro, tecnico }
  const [cargando, setCargando] = useState(false)
  const [filtro, setFiltro] = useState('')
  const [hayFiltros, setHayFiltros] = useState(false) // un servidor viejo ignora `filtro` y no manda `plataforma`
  const turno = useRef(0)
  useEffect(() => {
    const t = setTimeout(() => setQ(texto.trim().slice(0, 100)), 300)
    return () => clearTimeout(t)
  }, [texto])

  async function pedir(desde) {
    const mio = ++turno.current
    const vigente = () => mio === turno.current
    setCargando(true)
    try {
      const ruta = `/historial?q=${encodeURIComponent(q)}&desde=${desde}&limite=${PAGINA_HISTORIAL}${filtro ? `&filtro=${filtro}` : ''}`
      let r
      try {
        r = await leer(ctx, ruta, vigente, 30000)
      } catch (e) {
        if (explicar(e).codigo !== 429) throw e
        await dormir(800) // hay otras búsquedas en curso: un solo reintento
        if (!vigente()) return
        r = await leer(ctx, ruta, vigente, 30000)
      }
      if (!vigente()) return // respuesta vieja: la búsqueda ya cambió
      if (!Array.isArray(r.reuniones)) return setFallo({ viejo: true })
      setFallo(null)
      if (r.reuniones.length) setHayFiltros(r.reuniones[0].plataforma !== undefined)
      setDatos(prev => ({ q, filtro, total: r.total, reuniones: desde && prev ? prev.reuniones.concat(r.reuniones) : r.reuniones }))
    } catch (e) {
      if (vigente()) setFallo({ viejo: esNoEncontrado(e), ...explicar(e) })
    } finally {
      if (vigente()) setCargando(false)
    }
  }
  useEffect(() => {
    if (activo) pedir(0)
    return () => void turno.current++
  }, [ctx, q, filtro, activo])

  return { texto, setTexto, filtro, setFiltro, hayFiltros, datos, fallo, cargando, reintentar: () => pedir(0), mas: () => pedir(datos.reuniones.length) }
}

const FILTROS = [['', 'Todas'], ['meet', 'Meet'], ['zoom', 'Zoom'], ['tareas', 'Con tareas']]
const plataformaDe = r => (r.plataforma !== undefined ? r.plataforma : plataforma(r.codigo))

const DONDE = { titulo: 'Título', resumen: 'Resumen', persona: 'Persona', transcripcion: 'Transcripción' }

function FilaHistorial({ r, q, sel, abrir }) {
  const c = q ? (r.coincidencias || []).find(x => x.donde !== 'titulo') : null
  return h('button', { type: 'button', className: `mb-hr${sel ? ' sel' : ''}`, 'aria-current': sel || undefined, onClick: abrir },
    h('span', { className: 'mb-hrt' }, h('b', null, resaltar(r.titulo, q)), h('span', { className: 'mb-mono mb-dim' }, r.hora)),
    c
      ? h('span', { className: 'mb-hrp' }, h('i', null, `${DONDE[c.donde] || c.donde}${c.hora ? ` ${c.hora.slice(0, 5)}` : ''}: `), resaltar(sinMarcas(c.texto), q))
      : r.resumen_corto && h('span', { className: 'mb-hrp' }, resaltar(sinMarcas(r.resumen_corto), q)),
    h('span', { className: 'mb-hrf' },
      h(Plataforma, { p: plataformaDe(r) }),
      r.duracion && h('span', { className: 'mb-dim' }, r.duracion),
      h(Pila, { nombres: r.hablantes || [], s: 20, estable: true }),
      h('span', { className: 'mb-crece' }),
      r.en_curso && h('span', { className: 'mb-st vivo' }, h('i'), 'En vivo'),
      r.n_coincidencias > 1 && h('span', { className: 'mb-chip' }, `${r.n_coincidencias} coincidencias`),
      r.n_tareas > 0 && h('span', { className: 'mb-chip' }, `${r.n_tareas} ${r.n_tareas === 1 ? 'tarea' : 'tareas'}`)))
}

function Lista({ hist, hoy, sel, abrir }) {
  const { texto, setTexto, datos, fallo, cargando } = hist
  const grupos = []
  for (const r of datos?.reuniones || []) {
    const titulo = fechaRelativa(r.fecha, hoy)
    if (grupos.at(-1)?.titulo !== titulo) grupos.push({ titulo, items: [] })
    grupos.at(-1).items.push(r)
  }
  return h(Fragment, null,
    h('label', { className: 'mb-campo' }, h(Icono, { n: 'buscar' }),
      h('input', { type: 'search', value: texto, maxLength: 100, placeholder: 'Buscar en reuniones', 'aria-label': 'Buscar en el historial', onChange: e => setTexto(e.target.value) })),
    hist.hayFiltros && h('div', { className: 'mb-filtros', role: 'group', 'aria-label': 'Filtrar reuniones' },
      FILTROS.map(([v, etiqueta]) => h('button', { key: v, type: 'button', 'aria-pressed': hist.filtro === v, onClick: () => hist.setFiltro(v) }, etiqueta))),
    h('div', { className: 'mb-dim mb-chico', role: 'status' }, cargando ? 'Buscando…' : datos ? `${datos.total} ${datos.total === 1 ? 'reunión' : 'reuniones'}` : ''),
    fallo && h(Fallo, { texto: `No pude leer el historial. ${fallo.claro}`, tecnico: fallo.tecnico, reintentar: hist.reintentar }),
    datos && !datos.reuniones.length && !cargando && !fallo && (datos.filtro && !datos.q
      ? h(Vacio, { icono: 'historial', titulo: 'Ninguna reunión con ese filtro' }, h(Boton, { onClick: () => hist.setFiltro('') }, 'Ver todas'))
      : datos.q
      ? h(Vacio, { icono: 'buscar', titulo: `Sin resultados para «${datos.q}»` },
          h('p', null, 'Prueba con un nombre, un tema o una tarea. Busco en títulos, resúmenes y transcripciones.'),
          h(Boton, { onClick: () => setTexto('') }, 'Limpiar búsqueda'))
      : h(Vacio, { icono: 'historial', titulo: 'Todavía no hay reuniones guardadas' }, h('p', null, 'Cuando Sara entre a una reunión, quedará aquí con su resumen y transcripción.'))),
    grupos.map(g => h('section', { key: g.titulo }, h('h3', { className: 'mb-bh' }, g.titulo),
      g.items.map(r => h(FilaHistorial, { key: r.reunion, r, q: datos.q, sel: sel === r.reunion, abrir: () => abrir(r) })))),
    datos && datos.reuniones.length < datos.total && h(Boton, { onClick: hist.mas, disabled: cargando }, 'Cargar más'))
}

// Detalle de una reunión guardada. Se monta con key={reunion}: cambiar de reunión reinicia todo.
function Detalle({ ctx, r, hoy, atras }) {
  const [tab, setTab] = useState('res')
  const [d, setD] = useState(null)
  const [tx, setTx] = useState({ lineas: [], total: null })
  const [fallo, setFallo] = useState(null)
  const [falloTx, setFalloTx] = useState(null)
  const [buscar, setBuscar] = useState('')
  const q = useDeferredValue(buscar) // escribir no espera a que se repinte la transcripción
  const base = useId()
  const [vuelta, setVuelta] = useState(0)
  const id = encodeURIComponent(r.reunion)
  const otraVez = () => setVuelta(n => n + 1)

  useEffect(() => {
    let vivo = true
    setFallo(null)
    leer(ctx, `/estado?reunion=${id}&lineas=0`, () => vivo)
      .then(x => vivo && (x.hay_reunion ? setD(x) : setFallo({ claro: x.mensaje || 'No encontré esa reunión.' })))
      .catch(e => vivo && setFallo({ viejo: esNoEncontrado(e), ...explicar(e) }))
    return () => void (vivo = false)
  }, [ctx, id, vuelta])

  // Transcripción completa, por tramos, solo cuando se abre la pestaña.
  useEffect(() => {
    if (tab !== 'tx') return
    let vivo = true
    setFalloTx(null)
    ;(async () => {
      let todas = tx.lineas
      try {
        for (;;) {
          const x = await leer(ctx, `/lineas?reunion=${id}&desde=${todas.length}&limite=500`, () => vivo)
          if (!vivo) return
          todas = todas.concat(x.lineas)
          setTx({ lineas: todas, total: x.total })
          if (!x.lineas.length || todas.length >= x.total) return
        }
      } catch (e) {
        if (vivo) setFalloTx({ viejo: esNoEncontrado(e), ...explicar(e) })
      }
    })()
    return () => void (vivo = false)
  }, [ctx, id, tab, vuelta])

  const error = (f, que) => (f.viejo ? h(ServidorViejo, { reintentar: otraVez }) : h(Fallo, { texto: `No pude leer ${que}. ${f.claro}`, tecnico: f.tecnico, reintentar: otraVez }))
  // El índice y la transcripción pueden no traer a las mismas personas; las del hilo van primero (conservan su color).
  const hablantes = [...new Set([...(d?.hablantes || []), ...(r.hablantes || [])])]
  const codigo = r.codigo || d?.estado?.codigo
  let cuerpo
  if (tab === 'res') {
    cuerpo = fallo ? error(fallo, 'el resumen') : !d ? h('div', { className: 'mb-nada', role: 'status' }, 'Cargando…')
      : h(Fragment, null,
          h(Rumbo, { ctx, reunion: r.reunion, bloques: d.bloques, resumen: d.resumen, hablantes }),
          h(Notas, { notas: d.notas }),
          d.avisos?.length > 0 && h('section', null, h('h3', { className: 'mb-bh' }, 'Avisos del vigía'), h('div', { className: 'mb-avisos' }, [...d.avisos].reverse().map((a, i) => h(Aviso, { key: a.i ?? i, a })))))
  } else {
    cuerpo = h('section', null,
      h('label', { className: 'mb-campo chico' }, h(Icono, { n: 'buscar', s: 15 }), h('input', { type: 'search', value: buscar, placeholder: 'Buscar en esta transcripción', 'aria-label': 'Buscar en la transcripción', onChange: e => setBuscar(e.target.value) })),
      h(Hilo, { lineas: tx.lineas, q, hablantes }),
      falloTx ? error(falloTx, 'la transcripción')
        : tx.total === null ? h('div', { className: 'mb-nada', role: 'status' }, 'Cargando la transcripción…')
          : tx.lineas.length < tx.total ? h('div', { className: 'mb-nada', role: 'status' }, `Cargando ${tx.lineas.length} de ${tx.total} líneas…`)
            : !tx.total && h('div', { className: 'mb-nada' }, 'No hay líneas transcritas.'))
  }
  return h(Fragment, null,
    atras && h('button', { type: 'button', className: 'mb-lnk mb-atras', onClick: atras }, h(Icono, { n: 'izq', s: 14 }), 'Historial'),
    h('header', { className: 'mb-dh' },
      h('h2', null, r.titulo || tituloDe(d)),
      h('div', { className: 'mb-fila envuelve' },
        h(Plataforma, { p: d?.estado?.plataforma ?? r.plataforma ?? plataforma(codigo) }),
        h('span', { className: 'mb-dim' }, [fechaRelativa(r.fecha, hoy), r.hora, r.duracion || d?.estado?.duracion].filter(Boolean).join(' · ')),
        h(Pila, { nombres: hablantes, s: 24 }))),
    h(Pestanas, { base, clase: 'corto', valor: tab, cambiar: setTab, items: [['res', 'Resumen'], ['tx', 'Transcripción']] }),
    h('div', { className: 'mb-tp', role: 'tabpanel', id: `${base}-panel`, 'aria-labelledby': `${base}-${tab}` }, cuerpo))
}

function Historial({ ctx, hist, hoy, ancho, sel, setSel }) {
  const hoja = (...c) => h('div', { className: 'mb-scroll' }, h('div', { className: 'mb-pad' }, ...c))
  if (hist.fallo?.viejo) return hoja(h('h1', null, 'Historial'), h(ServidorViejo, { reintentar: hist.reintentar }))
  const lista = (s, abrir) => h(Lista, { hist, hoy, sel: s, abrir })
  if (ancho) {
    const actual = sel || hist.datos?.reuniones[0] || null
    return h('div', { className: 'mb-hm' },
      h('div', { className: 'mb-hml' }, lista(actual?.reunion, setSel)),
      h('div', { className: 'mb-hmr', key: actual?.reunion || 'nada' }, actual && h(Detalle, { ctx, r: actual, hoy })))
  }
  if (sel) return h('div', { className: 'mb-scroll', key: sel.reunion }, h('div', { className: 'mb-pad' }, h(Detalle, { ctx, r: sel, hoy, atras: () => setSel(null) })))
  return hoja(h('h1', null, 'Historial'), lista(null, setSel))
}

/* ───────── Panel ───────── */

const SECCIONES = [['agenda', 'Agenda'], ['vivo', 'En vivo'], ['historial', 'Historial']]
// Franja «hay versión nueva». Hermes rechaza hermes:// en openExternal: se abre la página https.
function Franja({ ctx, nueva, ocultar }) {
  const [abierta, setAbierta] = useState(null) // null sin pulsar; true o false según openExternal
  const [copia, setCopia] = useState(null) // 'ok' | 'manual'
  // Un doble clic o Enter sostenido cuenta como una sola pulsación.
  const toques = useRef({})
  const unaVez = (clave, fn) => () => {
    const antes = toques.current[clave] || 0
    toques.current[clave] = Date.now()
    if (Date.now() - antes > 800) fn()
  }
  const abrir = async () => {
    let ok = false
    try {
      ok = await ctx.os?.openExternal?.(PAGINA_ACTUALIZAR)
    } catch {}
    setAbierta(!!ok)
  }
  const copiar = async () => {
    let ok = false
    try {
      ok = await ctx.os?.writeClipboard?.(ENLACE_INSTALAR)
    } catch {}
    if (!ok) {
      try {
        await navigator.clipboard.writeText(ENLACE_INSTALAR)
        ok = true
      } catch {}
    }
    setCopia(ok ? 'ok' : 'manual')
  }
  return h('div', { className: 'mb-banner res mb-act', role: 'status' },
    h('span', null, `Hay versión nueva: ${nueva} (tienes la ${VERSION})`),
    h('div', null,
      h(Boton, { tipo: 'chico suave', onClick: unaVez('abrir', abrir) }, 'Actualizar'),
      h(Boton, { tipo: 'chico fantasma', onClick: ocultar }, 'Después')),
    abierta !== null && h('p', null,
      copia === 'ok' ? 'Enlace copiado. Pégalo en Win+R y pulsa Enter.'
        : copia === 'manual' ? 'No pude copiarlo. Selecciona el enlace y pégalo en Win+R.'
          : abierta ? 'Se abrió la página de actualización en tu navegador. Pulsa «Abrir Hermes» y luego «Install».'
            : 'No pude abrir la página. Copia el enlace y pégalo en Win+R.',
      copia === 'manual' && h('code', null, ENLACE_INSTALAR),
      h(Boton, { tipo: 'chico suave', onClick: unaVez('copiar', copiar) }, 'Copiar enlace')))
}

function Panel({ ctx }) {
  const raiz = useRef(null)
  const compartido = compartidoDe(ctx)
  const { d, lineas, frescas, lote, nuevoAviso, error: errorEstado, antes } = useAlmacen(compartido.vivo)
  const { ocupado, msg } = useAlmacen(compartido.accion)
  const { nueva, oculta } = useAlmacen(compartido.version)
  useSondeo(compartido.revisarVersion, [ctx])
  const [medida, setMedida] = useState({ w: 0, h: 0 })
  const [vista, setVista] = useState('agenda')
  const [pedido, setPedido] = useState(null)
  const [semana, setSemana] = useState(0)
  const [ag, setAg] = useState({ eventos: null, hoy: bogota().slice(0, 10), viejo: false, error: null, cargando: true })
  const [tickAgenda, setTickAgenda] = useState(0)
  const [sel, setSel] = useState(null)
  const [viendoUltima, setViendoUltima] = useState(false)
  const [nuevas, setNuevas] = useState(0)
  const [avisosEnHilo, setAvisos] = useState(() => guardado(ctx).get('avisosEnHilo', true))
  const pegado = useRef(true)
  const porSemana = useRef(new Map())

  // Responsive por el ancho del PANE, nunca por la ventana.
  useLayoutEffect(() => {
    const el = raiz.current
    const medir = () => setMedida({ w: el.clientWidth, h: el.clientHeight })
    medir()
    const ro = new ResizeObserver(medir)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ancho = medida.w >= 760
  const compacto = medida.w < 1280

  // La transcripción la sondea el almacén compartido; cada montaje lleva su propio scroll.
  useEffect(() => {
    pegado.current = true
    setNuevas(0)
    setViendoUltima(false)
  }, [d?.reunion])
  const loteVisto = useRef(lote)
  useEffect(() => {
    if (lote !== loteVisto.current && !pegado.current) setNuevas(n => n + frescas)
    loteVisto.current = lote
  }, [lote])
  // Al terminar Entrar o Salir, la agenda se vuelve a leer en cada montaje.
  const antesOcupado = useRef(ocupado)
  useEffect(() => {
    if (antesOcupado.current && !ocupado) setTickAgenda(n => n + 1)
    antesOcupado.current = ocupado
  }, [ocupado])

  // Agenda de la semana visible. El servidor viejo no manda `desde`: ahí solo existe hoy.
  const lunes = sumarDias(lunesDe(ag.hoy), semana * 7)
  useLayoutEffect(() => {
    const c = porSemana.current.get(lunes)
    setAg(a => ({ ...a, eventos: c?.eventos ?? null, error: null }))
  }, [lunes])
  useSondeo(async vivo => {
    let ruta = `/agenda?dias=7&desde=${lunes}`
    setAg(a => ({ ...a, cargando: true }))
    try {
      let r = await leer(ctx, ruta, vivo, 30000)
      const viejo = r.ok && !r.desde
      if (viejo) r = await leer(ctx, (ruta = '/agenda?dias=1'), vivo, 30000)
      if (!vivo()) return 0
      if (!r.ok) throw Object.assign(new Error(r.error || 'El calendario no respondió.'), { delServidor: true })
      const hoy = r.hoy || bogota().slice(0, 10)
      const sinFecha = (r.eventos || []).some(e => !e.fecha)
      const eventos = (r.eventos || []).map(e => (e.fecha ? e : { ...e, fecha: hoy, fecha_fin: hoy }))
      porSemana.current.set(lunes, { eventos })
      setAg({ eventos, ahora: r.ahora, recibido: Date.now(), hoy, viejo: viejo || sinFecha, error: null, cargando: false })
      return SONDEO_AGENDA_MS
    } catch (e) {
      if (vivo()) setAg(a => ({ ...a, eventos: porSemana.current.get(lunes)?.eventos ?? null, error: { ruta, ...explicar(e) }, cargando: false }))
      return SONDEO_AGENDA_MS
    }
  }, [ctx, lunes, tickAgenda])

  // «Ver resumen» solo si el servidor dice qué reunión guardada es la de este evento.
  const resumenDe = ev => (ev.reunion ? { reunion: ev.reunion, titulo: ev.titulo, fecha: ev.fecha, hora: ev.hora } : null)

  const hist = useHistorial(ctx, vista === 'historial')

  // Reloj de la agenda: parte del `ahora` del servidor y avanza solo.
  const [, setMinuto] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setMinuto(n => n + 1), 30000)
    return () => clearInterval(t)
  }, [])
  const ahora = ag.ahora ? aMin(ag.ahora) + Math.floor((Date.now() - ag.recibido) / 60000) : aMin(bogota().slice(11, 16))

  const enCurso = !!d?.en_curso

  const accion = compartido.ejecutar
  const entrar = (ev, alTerminar) =>
    setPedido({
      titulo: '¿Mando a Sara a la reunión?',
      texto: `${ev.titulo ? `«${ev.titulo}»${ev.hora ? ` (${ev.hora})` : ''}` : ev.enlace}. Saludará en el chat de la reunión y empezará a transcribir.`,
      boton: 'Entrar',
      si: () => accion('/entrar', ev.enlace ? { enlace: ev.enlace } : { evento_id: ev.id }, 'entrar', ev.titulo || 'la reunión', alTerminar)
    })
  const salir = () =>
    setPedido({
      titulo: '¿Saco a Sara de la reunión?',
      texto: 'Se detiene la transcripción y el vigía.',
      boton: 'Sacar a Sara',
      peligro: true,
      si: () => accion('/salir', {}, 'salir', tituloDe(d))
    })

  const ir = v => {
    setVista(v)
    if (v === 'historial' && !ancho) setSel(null)
  }
  const abrirVivo = () => ir('vivo')
  const verResumen = r => {
    setSel(r)
    setVista('historial')
  }
  // Siempre la semana actual, aunque la agenda esté mirando otra.
  const deHoy = porSemana.current.get(lunesDe(ag.hoy))?.eventos || []
  const prox = deHoy.filter(e => e.fecha === ag.hoy && !e.todo_dia && e.enlace && aMin(e.hora) > ahora).sort((a, b) => a.hora.localeCompare(b.hora))[0]
  const siguiente = prox && { titulo: prox.titulo, hora: prox.hora, cuando: `en ${faltan(aMin(prox.hora) - ahora)}` }

  const hilo = {
    pegado, nuevas, setNuevas, avisosEnHilo, nuevoAviso, antes, verAnteriores: compartido.verAnteriores,
    setAvisosEnHilo: v => {
      guardado(ctx).set('avisosEnHilo', v)
      setAvisos(v)
    }
  }

  const ultimaLinea = lineas.at(-1)
  const punto = enCurso && h('i', { className: 'mb-rd' })
  const nav = SECCIONES.map(([v, etiqueta]) =>
    h('button', { key: v, type: 'button', 'aria-current': vista === v ? 'page' : undefined, onClick: () => ir(v) },
      h(Icono, { n: v, s: ancho ? 17 : 19 }), h('span', null, etiqueta), v === 'vivo' && punto))

  const rotulo = `Abrir la reunión en vivo: ${tituloDe(d)}`
  const dock = lado => h('button', { type: 'button', className: `mb-dock${lado ? ' lado' : ''}`, onClick: abrirVivo, 'aria-label': rotulo },
    !lado && h('span', { className: 'mb-dka' }, h(Sara), h('i')),
    h('span', { className: 'mb-dkt' }, h('b', null, tituloDe(d)), ultimaLinea && h('span', null, h('em', null, `${ultimaLinea.hablante}: `), ultimaLinea.texto)),
    h('span', { className: 'mb-dkr' }, h(Cronometro, { datos: d }), h(Onda)))

  const paso = !enCurso ? 1 : d.estado?.estado === 'sala_espera' ? 2 : d.estado?.estado === 'dentro' ? 3 : 1

  let contenido = null
  if (medida.w) {
    if (vista === 'agenda') {
      contenido = h(Agenda, {
        ag, lunes, semana, setSemana, ancho, w: medida.w, alto: Math.min(668, Math.max(380, medida.h - (compacto ? 250 : 130))),
        reintentar: () => setTickAgenda(n => n + 1), haySara: enCurso, ocupado: !!ocupado, entrar, abrirVivo, resumenDe, verResumen, ahora
      })
    } else if (vista === 'vivo') {
      contenido = h(EnVivo, { key: d?.reunion || 'nada', ctx, d, lineas, frescas, ancho, hilo, salir, ocupado, siguiente, ultima: { viendo: viendoUltima, ver: setViendoUltima } })
    } else {
      contenido = h(Historial, { ctx, hist, hoy: ag.hoy, ancho, sel, setSel })
    }
  }

  return h('div', { className: `mbr${ancho ? ' mb-ancho' : ''}`, ref: raiz, 'aria-label': 'Reuniones', role: 'region' },
    h('style', null, CSS),
    ancho && h('aside', { className: `mb-riel${compacto ? ' cp' : ''}` },
      h('div', { className: 'mb-marca' }, h(Sara), h('div', null, h('b', null, 'Reuniones'), h('span', null, ocupado?.tipo === 'entrar' ? 'Sara entrando…' : enCurso ? 'Sara dentro' : 'Sara disponible'))),
      h('nav', { 'aria-label': 'Secciones de Reuniones' }, nav),
      h('div', { className: 'mb-crece' }),
      enCurso && vista !== 'vivo' && (compacto
        ? h('button', { type: 'button', className: 'mb-mini', onClick: abrirVivo, 'aria-label': rotulo, title: `${tituloDe(d)} · en vivo` }, h('span', { className: 'mb-dka' }, h(Sara), h('i')), h(Cronometro, { datos: d }))
        : dock(true))),
    h('div', { className: 'mb-main' },
      // Nunca durante una reunión, ni antes de saber si la hay.
      nueva && nueva !== oculta && (d || errorEstado) && !enCurso && !ocupado &&
        h(Franja, { key: nueva, ctx, nueva, ocultar: () => compartido.version.set({ oculta: nueva }) }),
      ocupado && h('div', { className: 'mb-banner', role: 'status' }, h(Onda),
        ocupado.tipo === 'entrar'
          ? h('div', null, h('b', null, `Sara está entrando a «${ocupado.titulo}»`),
              h('div', { className: 'mb-pasos' }, ['Conectando', 'En sala de espera', 'Dentro'].map((p, i) =>
                h('span', { key: p, className: i + 1 === paso ? 'ya' : i + 1 < paso ? 'hecho' : '' }, `${i + 1 < paso ? '✓ ' : ''}${p}${i < 2 ? '  ›' : ''}`))))
          : h('b', null, 'Sacando a Sara de la reunión…')),
      msg && !ocupado && h('div', { className: `mb-banner res${msg.ok ? '' : ' mal'}`, role: msg.ok ? 'status' : 'alert' },
        h('span', null, msg.texto), h(Tecnico, { texto: msg.tecnico }), h(Boton, { tipo: 'chico fantasma', onClick: compartido.cerrarMensaje }, 'Cerrar')),
      errorEstado && h('div', { className: 'mb-banner res mal', role: 'alert' },
        h('span', null, `No llego al servidor de Reuniones. ${errorEstado.claro}`), h(Tecnico, { texto: errorEstado.tecnico }), h(Boton, { tipo: 'chico', onClick: compartido.reintentar }, 'Reintentar')),
      h('div', { className: 'mb-contenido' }, contenido),
      !ancho && enCurso && vista !== 'vivo' && dock(false),
      !ancho && h('nav', { className: 'mb-barra', 'aria-label': 'Secciones de Reuniones' }, nav)),
    pedido && h(Confirmar, { pedido, cerrar: () => setPedido(null) }))
}

/* ───────── Estilos (todo bajo .mbr) ───────── */

const CSS = `
.mbr{--mb-fg:var(--ui-base,var(--ui-text-primary,#888));--mb-bg:var(--ui-editor-surface-background,var(--ui-bg-editor,Canvas));--mb-card:var(--ui-bg-elevated,var(--mb-bg));
--mb-t1:var(--ui-text-primary,var(--mb-fg));--mb-t2:color-mix(in srgb,var(--mb-fg) 82%,transparent);--mb-t3:color-mix(in srgb,var(--mb-fg) 72%,transparent);
--mb-l1:var(--ui-stroke-secondary,color-mix(in srgb,var(--mb-fg) 16%,transparent));--mb-l2:var(--ui-stroke-tertiary,color-mix(in srgb,var(--mb-fg) 9%,transparent));
--mb-hover:var(--ui-control-hover-background,color-mix(in srgb,var(--mb-fg) 7%,transparent));
--mb-accent:#FF9800;--mb-on:#1b1100;--mb-atx:color-mix(in srgb,#FF9800 50%,var(--mb-fg));--mb-soft:color-mix(in srgb,#FF9800 14%,transparent);--mb-line:color-mix(in srgb,#FF9800 45%,transparent);
--mb-red:color-mix(in srgb,var(--ui-red,#cf2d56) 68%,var(--mb-fg));--mb-green:color-mix(in srgb,var(--ui-green,#1f8a65) 66%,var(--mb-fg));--mb-yellow:color-mix(in srgb,var(--ui-yellow,#c08532) 58%,var(--mb-fg));
--mb-blue:color-mix(in srgb,var(--ui-blue,#0053fd) 58%,var(--mb-fg));--mb-purple:color-mix(in srgb,var(--ui-purple,#9e94d5) 58%,var(--mb-fg));
--mb-shadow:0 10px 28px rgba(0,0,0,.22);
position:relative;height:100%;min-height:0;width:100%;display:flex;overflow:hidden;background:var(--mb-bg);color:var(--mb-t1);font-size:13px;line-height:1.5;text-align:left}
.mbr *,.mbr *::before,.mbr *::after{box-sizing:border-box}
.mbr h1,.mbr h2,.mbr h3,.mbr h4,.mbr p,.mbr ul,.mbr pre{margin:0;padding:0}
.mbr ul{list-style:none}
.mbr h1{font-size:22px;font-weight:700;letter-spacing:-.025em}
.mbr button{font:inherit;color:inherit;cursor:pointer;margin:0}
.mbr button:disabled{cursor:default}
.mbr :focus-visible{outline:2px solid var(--mb-accent);outline-offset:2px}
.mbr ::-webkit-scrollbar{width:10px;height:10px}
.mbr ::-webkit-scrollbar-thumb{background:var(--mb-l1);border-radius:10px;border:3px solid transparent;background-clip:content-box}
.mbr mark{background:color-mix(in srgb,var(--mb-accent) 32%,transparent);color:inherit;border-radius:3px;padding:0 1px}
.mbr .mb-ic{flex:none}
.mbr .mb-mono{font-family:var(--ui-font-mono,ui-monospace,SFMono-Regular,Menlo,monospace);font-variant-numeric:tabular-nums}
.mbr .mb-dim{color:var(--mb-t3)}
.mbr .mb-chico{font-size:12px}
.mbr .mb-mal{color:var(--mb-red)}
.mbr .mb-crece{flex:1}
.mbr .mb-fila{display:flex;align-items:center;gap:10px;min-width:0}
.mbr .mb-fila.entre{justify-content:space-between}
.mbr .mb-fila.envuelve{flex-wrap:wrap}
.mbr .mb-fila.fin{justify-content:flex-end;gap:8px}
.mbr .mb-fila.arriba{align-items:flex-start}
.mbr .mb-bh{font-size:11.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--mb-t3);margin:0 0 10px}

.mbr .mb-btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:34px;padding:0 14px;border-radius:9px;border:1px solid var(--mb-l1);background:transparent;color:var(--mb-t1);font-weight:550;white-space:nowrap}
.mbr .mb-btn:hover:not(:disabled){background:var(--mb-hover)}
.mbr .mb-btn.chico{min-height:30px;padding:0 11px;font-size:12.5px;border-radius:8px}
.mbr .mb-btn.fantasma{border-color:transparent}
.mbr .mb-btn.pri{background:var(--mb-accent);border-color:var(--mb-accent);color:var(--mb-on)}
.mbr .mb-btn.pri:hover:not(:disabled){background:color-mix(in srgb,var(--mb-accent) 86%,#fff)}
.mbr:not(.mb-ancho) .mb-lh .mb-fila.envuelve{column-gap:8px}
.mbr:not(.mb-ancho) .mb-lh .mb-crece{display:none}
.mbr:not(.mb-ancho) .mb-con{margin-left:auto}
.mbr .mb-btn.suave{background:var(--mb-soft);border-color:transparent;color:var(--mb-atx)}
.mbr .mb-btn.peligro{color:var(--mb-red);border-color:color-mix(in srgb,var(--mb-red) 40%,transparent)}
.mbr .mb-btn:disabled{background:var(--mb-hover);border-color:var(--mb-l2);color:var(--mb-t3)}
.mbr .mb-lnk{display:inline-flex;align-items:center;gap:6px;background:none;border:0;padding:4px 0;color:var(--mb-t2);font-size:12.5px;font-weight:550}
.mbr .mb-lnk:hover{text-decoration:underline}

.mbr .mb-plat{display:inline-flex;align-items:center;gap:5px;font-size:12px;font-weight:600;color:var(--mb-t2)}
.mbr .mb-plat i{display:grid;place-items:center;width:18px;height:18px;border-radius:5px;color:var(--mb-green);background:color-mix(in srgb,var(--mb-green) 15%,transparent)}
.mbr .mb-plat.zoom i{color:var(--mb-blue);background:color-mix(in srgb,var(--mb-blue) 15%,transparent)}
.mbr .mb-st{display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px;border-radius:99px;font-size:12px;font-weight:600;white-space:nowrap;flex:none}
.mbr .mb-st i{width:6px;height:6px;border-radius:50%;background:currentColor}
.mbr .mb-st.paso{color:var(--mb-t3);background:var(--mb-hover)}
.mbr .mb-st.prox{color:var(--mb-t2);border:1px solid var(--mb-l1)}
.mbr .mb-st.curso{color:var(--mb-atx);background:var(--mb-soft)}
.mbr .mb-st.vivo{color:var(--mb-red);background:color-mix(in srgb,var(--mb-red) 12%,transparent)}
.mbr .mb-chip{font-size:11.5px;font-weight:600;padding:1px 8px;border-radius:99px;background:var(--mb-hover);color:var(--mb-t2);white-space:nowrap}
.mbr .mb-chip.hoy{background:var(--mb-soft);color:var(--mb-atx)}

.mbr .mb-av{--s:28px;width:var(--s);height:var(--s);min-width:var(--s);border-radius:50%;flex:none;display:inline-grid;place-items:center;font-size:max(10px,calc(var(--s)*.38));font-weight:650;line-height:1;background:hsl(var(--h) 60% 50%/.18);color:color-mix(in srgb,hsl(var(--h) 80% 50%) 42%,var(--mb-fg))}
.mbr .mb-av.anon{background:transparent;border:1.5px dashed var(--mb-l1);color:var(--mb-t3)}
.mbr .mb-av.sara{background:#0a0a0a;border:1px solid var(--mb-l1);object-fit:cover}
.mbr .mb-av.mas{background:var(--mb-hover);color:var(--mb-t2);font-size:10.5px}
.mbr .mb-pila{display:inline-flex;gap:3px}
.mbr .mb-quien{color:color-mix(in srgb,hsl(var(--h) 75% 50%) 42%,var(--mb-fg));font-weight:650;font-size:12.5px;overflow-wrap:anywhere}
.mbr .mb-quien.anon{color:var(--mb-t2)}

/* estructura */
.mbr .mb-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.mbr .mb-contenido{flex:1;min-height:0;display:flex;flex-direction:column}
.mbr .mb-scroll{flex:1;min-height:0;overflow:auto}
.mbr .mb-pad{padding:20px 18px 28px;display:flex;flex-direction:column;gap:16px;max-width:1240px;margin:0 auto;width:100%}
.mbr.mb-ancho .mb-pad{padding:26px 24px 36px}
.mbr .mb-card{border:1px solid var(--mb-l2);border-radius:16px;background:var(--mb-card)}
.mbr .mb-riel{flex:none;width:204px;display:flex;flex-direction:column;gap:20px;padding:20px 14px 16px;border-right:1px solid var(--mb-l2);min-height:0}
.mbr .mb-marca{display:flex;align-items:center;gap:11px;padding:0 6px}
.mbr .mb-marca b{display:block;font-size:15px;font-weight:700;letter-spacing:-.015em}
.mbr .mb-marca span{font-size:12px;color:var(--mb-t3)}
.mbr .mb-riel nav{display:flex;flex-direction:column;gap:3px}
.mbr .mb-riel nav button{position:relative;display:flex;align-items:center;gap:11px;min-height:40px;padding:0 12px;border:0;border-radius:10px;background:transparent;color:var(--mb-t2);font-weight:560;font-size:13.5px;text-align:left}
.mbr .mb-riel nav button:hover,.mbr .mb-riel nav button[aria-current]{background:var(--mb-hover);color:var(--mb-t1)}
.mbr .mb-riel nav button[aria-current]::before{content:'';position:absolute;left:0;top:11px;bottom:11px;width:3px;border-radius:0 3px 3px 0;background:var(--mb-accent)}
.mbr .mb-rd{margin-left:auto;width:8px;height:8px;border-radius:50%;background:var(--mb-red);animation:mbr-pulso 1.8s infinite}
.mbr .mb-riel.cp{width:78px;padding:18px 8px 14px;align-items:center;gap:18px}
.mbr .mb-riel.cp .mb-marca{padding:0}
.mbr .mb-riel.cp .mb-marca div{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
.mbr .mb-riel.cp nav{width:100%}
.mbr .mb-riel.cp nav button{flex-direction:column;justify-content:center;gap:4px;min-height:56px;padding:6px 2px;font-size:11px;font-weight:600;text-align:center}
.mbr .mb-riel.cp .mb-rd{position:absolute;top:8px;right:12px;width:7px;height:7px}
.mbr .mb-barra{flex:none;display:grid;grid-template-columns:repeat(3,1fr);border-top:1px solid var(--mb-l2);padding:4px 8px 6px}
.mbr .mb-barra button{position:relative;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;min-height:50px;border:0;background:transparent;color:var(--mb-t3);font-size:11.5px;font-weight:600;border-radius:10px}
.mbr .mb-barra button[aria-current]{color:var(--mb-atx)}
.mbr .mb-barra .mb-rd{position:absolute;top:7px;left:calc(50% + 9px);width:7px;height:7px}

/* dock en vivo */
.mbr .mb-dock{display:flex;align-items:center;gap:12px;width:calc(100% - 20px);margin:0 10px 8px;padding:9px 14px 9px 10px;border-radius:16px;border:1px solid var(--mb-line);background:color-mix(in srgb,var(--mb-accent) 9%,var(--mb-card));text-align:left;box-shadow:var(--mb-shadow);flex:none}
.mbr .mb-dka{position:relative;display:grid;flex:none}
.mbr .mb-dka i{position:absolute;right:-1px;bottom:-1px;width:10px;height:10px;border-radius:50%;background:var(--mb-red);border:2px solid var(--mb-card)}
.mbr .mb-dkt{flex:1;min-width:0;display:flex;flex-direction:column;gap:1px}
.mbr .mb-dkt b,.mbr .mb-dkt>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.mbr .mb-dkt b{font-weight:650}
.mbr .mb-dkt>span{font-size:12px;color:var(--mb-t2)}
.mbr .mb-dkt em{font-style:normal;color:var(--mb-t1);font-weight:600}
.mbr .mb-dkr{display:flex;flex-direction:column;align-items:flex-end;gap:5px;font-size:12.5px;font-weight:600;flex:none}
.mbr .mb-dock.lado{width:100%;margin:0;flex-direction:column;align-items:stretch;gap:9px;padding:12px}
.mbr .mb-dock.lado .mb-dkt b,.mbr .mb-dock.lado .mb-dkt>span{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2}
.mbr .mb-dock.lado .mb-dkt>span{-webkit-line-clamp:3}
.mbr .mb-dock.lado .mb-dkr{flex-direction:row;justify-content:space-between;align-items:center}
.mbr .mb-mini{display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;padding:10px 4px;border-radius:14px;border:1px solid var(--mb-line);background:color-mix(in srgb,var(--mb-accent) 9%,var(--mb-card));font-size:11.5px;font-weight:600}

/* avisos generales */
.mbr .mb-banner{flex:none;display:flex;align-items:center;gap:12px;padding:10px 16px;background:var(--mb-soft);border-bottom:1px solid var(--mb-line);font-size:12.5px}
.mbr .mb-banner>div{min-width:0;flex:1}
.mbr .mb-banner.res{flex-wrap:wrap}
.mbr .mb-banner .mb-tec,.mbr .mb-nota .mb-tec,.mbr .mb-tmas .mb-tec{order:3;flex-basis:100%;max-width:none}
.mbr .mb-banner .mb-tec summary,.mbr .mb-nota .mb-tec summary,.mbr .mb-tmas .mb-tec summary{text-align:left}
.mbr .mb-tec pre{max-height:9em;overflow:auto}
.mbr .mb-tmas{flex:none;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;padding:8px 14px;border-bottom:1px solid var(--mb-l2);font-size:12px;color:var(--mb-t2);background:var(--mb-card)}
.mbr .mb-tp{display:flex;flex-direction:column;gap:20px;min-width:0}
.mbr:not(.mb-ancho) .mb-tp{gap:16px}
.mbr .mb-tp>*{flex-shrink:0}
.mbr .mb-tp.llena{flex:1;min-height:0;gap:0}
.mbr .mb-tp.llena>*{flex-shrink:1}
.mbr .mb-tp.llena.tx{min-height:232px}
.mbr .mb-ladoscroll.mas{-webkit-mask-image:linear-gradient(#000 calc(100% - 28px),transparent);mask-image:linear-gradient(#000 calc(100% - 28px),transparent)}
.mbr .mb-filtros{display:flex;flex-wrap:wrap;gap:6px}
.mbr .mb-filtros button{min-height:28px;padding:0 11px;border-radius:99px;border:1px solid var(--mb-l1);background:transparent;color:var(--mb-t2);font-size:12px;font-weight:600}
.mbr .mb-filtros button:hover{background:var(--mb-hover)}
.mbr .mb-filtros button[aria-pressed=true]{background:var(--mb-soft);border-color:var(--mb-line);color:var(--mb-atx)}
.mbr .mb-msg,.mbr .mb-inl{content-visibility:auto;contain-intrinsic-size:auto 64px}
.mbr .mb-tscroll .mb-msg,.mbr .mb-tp .mb-msg{margin:0 -6px;padding-left:6px;padding-right:6px}
.mbr .mb-banner.res{justify-content:space-between;background:var(--mb-hover);border-color:var(--mb-l2)}
.mbr .mb-banner.res>span{flex:1 1 200px;min-width:0;white-space:pre-wrap;overflow-wrap:anywhere;max-height:7.5em;overflow:auto}
.mbr .mb-banner.res.mal{background:color-mix(in srgb,var(--mb-red) 10%,transparent);border-color:color-mix(in srgb,var(--mb-red) 30%,transparent)}
.mbr .mb-banner.mb-act{gap:4px 12px;padding-top:6px;padding-bottom:6px}
.mbr .mb-banner.mb-act>div{flex:none;display:flex;gap:6px}
.mbr .mb-act .mb-btn.suave{color:color-mix(in srgb,var(--mb-atx) 70%,var(--mb-t1))}
.mbr .mb-act p{flex-basis:100%;display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;margin:0;color:var(--mb-t2)}
.mbr .mb-act code{flex-basis:100%;min-width:0;overflow-wrap:anywhere;user-select:all;font-size:11.5px;color:var(--mb-t1)}
.mbr .mb-pasos{display:flex;flex-wrap:wrap;gap:2px 10px;font-size:12px;color:var(--mb-t3);margin-top:1px;white-space:pre}
.mbr .mb-pasos .ya{color:var(--mb-atx);font-weight:650}
.mbr .mb-pasos .hecho{color:var(--mb-green)}
.mbr .mb-nota{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:10px 12px;border-radius:12px;border:1px solid var(--mb-l1);color:var(--mb-t2);font-size:12.5px}
.mbr .mb-nota>span{flex:1 1 180px;min-width:0;overflow-wrap:anywhere}
.mbr .mb-nota.mal{border-color:color-mix(in srgb,var(--mb-red) 35%,transparent);background:color-mix(in srgb,var(--mb-red) 8%,transparent);color:var(--mb-t1)}

/* vacíos */
.mbr .mb-vacio{display:flex;flex-direction:column;align-items:center;text-align:center;gap:10px;padding:34px 22px}
.mbr .mb-vacio h3{font-size:16px;font-weight:650;letter-spacing:-.01em;text-wrap:balance}
.mbr .mb-vacio p{color:var(--mb-t2);max-width:42ch;text-wrap:balance}
.mbr .mb-arte{display:grid;place-items:center;width:52px;height:52px;border-radius:50%;background:var(--mb-hover);outline:1.5px dashed var(--mb-l1);outline-offset:11px;margin:12px 0 16px;color:var(--mb-atx)}
.mbr .mb-arte.mal{color:var(--mb-red)}
.mbr .mb-nada{font-size:12.5px;color:var(--mb-t3);padding:10px 12px;border:1px dashed var(--mb-l1);border-radius:12px}
.mbr .mb-sig{display:flex;flex-direction:column;gap:4px;align-items:center;font-size:12.5px}
.mbr .mb-tec{width:100%;max-width:420px;text-align:left}
.mbr .mb-tec summary{cursor:pointer;font-size:12px;color:var(--mb-t3);text-align:center;list-style:none}
.mbr .mb-tec pre{margin:8px 0 0;padding:10px 12px;border-radius:9px;background:var(--mb-hover);font-size:11.5px;color:var(--mb-t2);white-space:pre-wrap;overflow-wrap:anywhere}

/* campos */
.mbr .mb-campo{display:flex;align-items:center;gap:9px;height:40px;flex:none;min-width:0;padding:0 12px;border-radius:11px;border:1px solid var(--mb-l1);background:var(--mb-card);color:var(--mb-t3)}
.mbr .mb-campo:focus-within{border-color:var(--mb-accent);box-shadow:0 0 0 3px var(--mb-soft)}
.mbr .mb-campo input{flex:1;min-width:0;width:100%;border:0;outline:0;background:transparent;color:var(--mb-t1);font:inherit;font-size:13.5px;padding:0;box-shadow:none}
.mbr .mb-campo input::placeholder{color:var(--mb-t3)}
.mbr .mb-campo input{text-overflow:ellipsis}
.mbr .mb-campo input::-webkit-search-cancel-button{filter:grayscale(1);cursor:pointer}
.mbr .mb-campo.chico{height:36px;margin-bottom:10px}

/* agenda */
.mbr .mb-ph{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px}
.mbr .mb-ph p{margin-top:2px}
.mbr .mb-semana{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.mbr .mb-rango{font-size:12.5px;margin-left:4px}
.mbr .mb-enlace{padding:16px 18px;display:flex;flex-direction:column;gap:8px}
.mbr .mb-enlace .mb-bh{margin:0 0 2px}
.mbr .mb-enlacefila{display:flex;flex-wrap:wrap;gap:10px}
.mbr .mb-enlacefila .mb-campo{flex:1 1 200px;background:var(--mb-bg)}
.mbr .mb-enlacefila .mb-btn{height:40px;flex:1 0 auto}
.mbr .mb-agw{display:grid;grid-template-columns:minmax(0,1fr) 300px;gap:24px;align-items:start}
.mbr .mb-agr{display:flex;flex-direction:column;gap:16px}
.mbr .mb-agb{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:18px;align-items:start}
.mbr.mb-ancho .mb-enlacefila{flex-direction:column}
.mbr.mb-ancho .mb-enlacefila .mb-campo,.mbr.mb-ancho .mb-enlacefila .mb-btn{flex:none;width:100%}
.mbr .mb-ev i{position:absolute;right:7px;top:8px;width:8px;height:8px;border-radius:50%;background:var(--mb-red)}
.mbr .mb-cal{display:flex;flex-direction:column;overflow:hidden;position:relative}
.mbr .mb-cab{flex:none;display:grid;grid-template-columns:52px minmax(0,1fr);border-bottom:1px solid var(--mb-l2)}
.mbr .mb-cab>div{display:grid}
.mbr .mb-cab>div>div{display:flex;align-items:center;justify-content:center;gap:7px;padding:9px 0;min-width:0}
.mbr .mb-cab small{font-size:11px;font-weight:650;text-transform:uppercase;letter-spacing:.06em;color:var(--mb-t3)}
.mbr .mb-cab b{font-size:16px;font-weight:650}
.mbr .mb-cab .hoy small{color:var(--mb-atx)}
.mbr .mb-cab .hoy b{display:inline-grid;place-items:center;min-width:28px;height:28px;border-radius:50%;background:var(--mb-accent);color:var(--mb-on);font-size:14px}
.mbr .mb-cab.todo{max-height:84px;overflow:auto}
.mbr .mb-cab.todo>span{align-self:center;text-align:right;padding-right:8px;font-size:10.5px}
.mbr .mb-cab.todo>div>div{flex-direction:column;align-items:stretch;gap:3px;padding:4px 3px}
.mbr .mb-cuerpo{flex:1;min-height:0;overflow:auto;display:grid;grid-template-columns:52px minmax(0,1fr)}
.mbr .mb-horas{position:relative}
.mbr .mb-horas span,.mbr .mb-horas em{position:absolute;right:8px;transform:translateY(-50%);font-size:10.5px;font-style:normal;color:var(--mb-t3);line-height:1.3}
.mbr .mb-horas em{right:4px;z-index:2;font-weight:700;padding:1px 6px;border-radius:99px;background:var(--mb-red);color:var(--mb-bg)}
.mbr .mb-cols{position:relative;display:grid}
.mbr .mb-cols u{position:absolute;left:0;right:0;height:1px;background:var(--mb-l2);text-decoration:none}
.mbr .mb-col{position:relative;border-left:1px solid var(--mb-l2)}
.mbr .mb-col.hoy{background:color-mix(in srgb,var(--mb-accent) 5%,transparent)}
.mbr .mb-ahora{position:absolute;left:0;right:0;height:2px;background:var(--mb-red);z-index:4;pointer-events:none}
.mbr .mb-ahora::before{content:'';position:absolute;left:-5px;top:-4px;width:10px;height:10px;border-radius:50%;background:var(--mb-red)}
.mbr .mb-ev{--tint:color-mix(in srgb,var(--mb-blue) 20%,transparent);position:absolute;z-index:3;display:flex;flex-direction:column;gap:2px;padding:5px 8px;border-radius:8px;border:0;border-left:3px solid var(--mb-blue);text-align:left;overflow:hidden;font-size:12px;line-height:1.3;background-color:var(--mb-bg);background-image:linear-gradient(var(--tint),var(--tint));color:var(--mb-t1)}
.mbr .mb-ev.corto{flex-direction:row;align-items:center;padding-top:3px;padding-bottom:3px}
.mbr .mb-ev b{font-weight:620;display:-webkit-box;-webkit-line-clamp:var(--ln,2);-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.mbr .mb-ev.corto b{-webkit-line-clamp:1}
.mbr .mb-ev span{color:var(--mb-t2);font-size:11px}
.mbr .mb-ev.paso{--tint:color-mix(in srgb,var(--mb-fg) 10%,transparent);border-left-color:var(--mb-t3);color:var(--mb-t2)}
.mbr .mb-ev.curso{--tint:var(--mb-soft);border-left-color:var(--mb-accent)}
.mbr .mb-ev.vivo{--tint:color-mix(in srgb,var(--mb-red) 16%,transparent);border-left-color:var(--mb-red)}
.mbr .mb-ev.sel{border-left-color:var(--mb-t1);box-shadow:inset 0 1.5px 0 var(--mb-t1),inset -1.5px 0 0 var(--mb-t1),inset 0 -1.5px 0 var(--mb-t1)}
.mbr .mb-ev.dia{position:static;flex-direction:row;padding:2px 6px;--ln:1}
.mbr .mb-evp{padding:20px;display:flex;flex-direction:column;gap:12px;min-width:0}
.mbr .mb-evp h3{font-size:16px;font-weight:680;letter-spacing:-.015em;text-wrap:balance;line-height:1.3;overflow-wrap:anywhere}
.mbr .mb-pers{display:flex;flex-direction:column;gap:9px;padding:12px 0;border-top:1px solid var(--mb-l2);border-bottom:1px solid var(--mb-l2)}
.mbr .mb-pers>div{display:flex;align-items:center;gap:10px;min-width:0;overflow-wrap:anywhere}
.mbr .mb-acc{display:flex;flex-direction:column;gap:8px}
.mbr .mb-sigue{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:14px;padding:16px 18px;border-radius:16px;border:1px solid var(--mb-line);background:color-mix(in srgb,var(--mb-accent) 8%,var(--mb-card))}
.mbr .mb-sigue>div{display:flex;flex-direction:column;gap:3px;min-width:0;font-size:12px}
.mbr .mb-sigue b{font-size:15px;font-weight:650;letter-spacing:-.01em;text-wrap:balance}
.mbr .mb-dias{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.mbr .mb-dias button{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-height:56px;padding:0;border-radius:12px;border:1px solid var(--mb-l2);background:transparent}
.mbr .mb-dias small{font-size:10.5px;font-weight:650;text-transform:uppercase;letter-spacing:.06em;color:var(--mb-t3)}
.mbr .mb-dias b{font-size:16px;font-weight:650}
.mbr .mb-dias .hoy b{color:var(--mb-atx)}
.mbr .mb-dias button[aria-pressed=true]{background:var(--mb-accent);border-color:var(--mb-accent);color:var(--mb-on)}
.mbr .mb-dias button[aria-pressed=true] small,.mbr .mb-dias button[aria-pressed=true] b{color:inherit}
.mbr .mb-filas{display:flex;flex-direction:column;gap:10px}
.mbr .mb-item{position:relative;display:grid;grid-template-columns:46px minmax(0,1fr);gap:0 12px;padding:15px 16px 15px 18px;border-radius:14px;border:1px solid var(--mb-l2);background:var(--mb-card);overflow:hidden}
.mbr .mb-item::before{content:'';position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--mb-l1)}
.mbr .mb-item.curso{border-color:var(--mb-line)}
.mbr .mb-item.curso::before{background:var(--mb-accent)}
.mbr .mb-item.vivo::before{background:var(--mb-red)}
.mbr .mb-item.prox::before{background:var(--mb-blue);opacity:.6}
.mbr .mb-item.paso h3{color:var(--mb-t2)}
.mbr .mb-item .mb-btn.fantasma{margin-left:-12px}
.mbr .mb-it{display:flex;flex-direction:column;line-height:1.3;padding-top:1px}
.mbr .mb-it b{font-size:13.5px;font-weight:650}
.mbr .mb-it span{font-size:11.5px;color:var(--mb-t3)}
.mbr .mb-ic2{display:flex;flex-direction:column;gap:10px;min-width:0}
.mbr .mb-ic2 h3{font-size:14.5px;font-weight:620;line-height:1.35;letter-spacing:-.01em;min-width:0;overflow-wrap:anywhere}

/* en vivo */
.mbr .mb-live{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px;padding:18px 14px 0;overflow:auto}
.mbr.mb-ancho .mb-live{padding:24px 26px 0;gap:14px}
.mbr .mb-lh{display:flex;flex-direction:column;gap:10px;flex:none}
.mbr .mb-lh h2{font-size:18px;font-weight:700;letter-spacing:-.022em;text-wrap:balance;line-height:1.3;overflow-wrap:anywhere}
.mbr.mb-ancho .mb-lh h2{font-size:20px}
.mbr .mb-pildora{display:inline-flex;align-items:center;gap:7px;height:24px;padding:0 10px;border-radius:99px;font-size:11px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;background:var(--mb-hover);color:var(--mb-t2)}
.mbr .mb-pildora i{width:7px;height:7px;border-radius:50%;background:currentColor}
.mbr .mb-pildora.vivo,.mbr .mb-pildora.mal{color:var(--mb-red);background:color-mix(in srgb,var(--mb-red) 13%,transparent)}
.mbr .mb-pildora.vivo i{animation:mbr-pulso 1.8s ease-in-out infinite}
.mbr .mb-pildora.espera{color:var(--mb-yellow);background:color-mix(in srgb,var(--mb-yellow) 13%,transparent)}
.mbr .mb-con i{width:7px;height:7px;border-radius:50%;background:var(--mb-green)}
.mbr .mb-con i.mal{background:var(--mb-red)}
.mbr .mb-salud{width:100%;border:1px solid var(--mb-l2);border-radius:12px;background:var(--mb-card);padding:4px 14px}
.mbr .mb-salud>div{display:flex;justify-content:space-between;gap:12px;padding:6px 0;font-size:12.5px;border-bottom:1px solid var(--mb-l2)}
.mbr .mb-salud>div:last-child{border:0}
.mbr .mb-salud span{color:var(--mb-t3)}
.mbr .mb-salud b{color:var(--mb-green);font-weight:600;text-align:right}
.mbr .mb-salud b.mal{color:var(--mb-red)}
.mbr .mb-lcols{flex:1;min-height:0;display:grid;grid-template-columns:minmax(0,1fr) clamp(250px,36%,340px);grid-template-rows:minmax(0,1fr);gap:22px;padding-bottom:22px}
.mbr .mb-lado{min-height:0;display:flex;flex-direction:column}
.mbr .mb-ladoscroll{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;gap:14px;padding:2px 2px 18px 0}
.mbr .mb-ladoscroll>*,.mbr .mb-scroll .mb-pad>*,.mbr .mb-hml>*,.mbr .mb-hmr>*{flex-shrink:0}
.mbr .mb-tpanel{position:relative;flex:1;min-height:0;display:flex;flex-direction:column;border:1px solid var(--mb-l2);border-radius:16px;overflow:hidden}
.mbr:not(.mb-ancho) .mb-tpanel{margin-bottom:12px;min-height:220px}
.mbr .mb-tscroll{flex:1;min-height:0;overflow:auto;padding:12px 14px 24px;-webkit-mask-image:linear-gradient(transparent,#000 28px);mask-image:linear-gradient(transparent,#000 28px)}
.mbr.mb-ancho .mb-tscroll{padding:12px 20px 24px}
.mbr .mb-tpie{flex:none;display:flex;align-items:center;gap:10px;padding:0 14px;min-height:42px;border-top:1px solid var(--mb-l2);font-size:12px;color:var(--mb-t2);background:var(--mb-card)}
.mbr .mb-tg{display:inline-flex;align-items:center;gap:8px;cursor:pointer}
.mbr .mb-tg input{accent-color:var(--mb-accent);width:15px;height:15px;margin:0}
.mbr .mb-pill{position:absolute;left:50%;bottom:52px;transform:translateX(-50%);height:32px;padding:0 14px;border-radius:99px;border:0;background:var(--mb-accent);color:var(--mb-on);font-weight:650;font-size:12.5px;box-shadow:var(--mb-shadow);display:inline-flex;align-items:center;gap:6px;z-index:3;white-space:nowrap}
.mbr .mb-pill:hover{filter:brightness(1.06)}
.mbr .mb-onda{display:inline-flex;align-items:center;gap:2px;height:14px;flex:none}
.mbr .mb-onda i{width:2.5px;height:100%;border-radius:2px;background:var(--mb-green);animation:mbr-onda 1.1s ease-in-out infinite}
.mbr .mb-onda i:nth-child(2){animation-delay:.15s}.mbr .mb-onda i:nth-child(3){animation-delay:.3s}.mbr .mb-onda i:nth-child(4){animation-delay:.45s}.mbr .mb-onda i:nth-child(5){animation-delay:.6s}
.mbr .mb-banner .mb-onda i{background:var(--mb-accent)}
.mbr .mb-seg{flex:none;display:flex;gap:2px;padding:3px;border-radius:11px;background:var(--mb-hover)}
.mbr.mb-ancho .mb-seg.corto{max-width:340px;width:100%}
.mbr .mb-seg button{flex:1 1 auto;min-height:34px;padding:0 9px;border:0;border-radius:8px;background:transparent;color:var(--mb-t2);font-weight:580;font-size:12.5px;display:inline-flex;align-items:center;justify-content:center;gap:6px;white-space:nowrap}
.mbr .mb-seg button[aria-selected=true]{background:var(--mb-card);color:var(--mb-t1);box-shadow:0 1px 3px rgba(0,0,0,.18)}
.mbr .mb-seg em{font-style:normal;font-size:11px;font-weight:700;min-width:18px;height:18px;padding:0 5px;border-radius:99px;background:var(--mb-t1);color:var(--mb-bg);display:inline-grid;place-items:center}

/* hilo */
.mbr .mb-msg{display:flex;gap:11px;padding:7px 0}
.mbr .mb-msg>div{min-width:0;flex:1}
.mbr .mb-mh{display:flex;align-items:baseline;gap:8px;margin-bottom:1px}
.mbr .mb-mh time,.mbr .mb-am time{font-size:11px;color:var(--mb-t3)}
.mbr .mb-msg p{max-width:72ch;font-size:13.5px;line-height:1.55;overflow-wrap:anywhere;text-wrap:pretty}
.mbr .mb-msg p+p{margin-top:3px}
.mbr .mb-msg p.mb-fresca{animation:mbr-fresca 1.8s ease-out}
.mbr .mb-inl{margin:12px 0 12px 41px}
.mbr .mb-aviso{--c:var(--mb-yellow);display:flex;gap:11px;padding:11px 13px;border-radius:12px;background:color-mix(in srgb,var(--c) 8%,var(--mb-card));border:1px solid color-mix(in srgb,var(--c) 30%,transparent)}
.mbr .mb-aviso.verde{--c:var(--mb-green)}.mbr .mb-aviso.rojo{--c:var(--mb-red)}.mbr .mb-aviso.morado{--c:var(--mb-purple)}.mbr .mb-aviso.azul{--c:var(--mb-blue)}
.mbr .mb-aviso>div{min-width:0;flex:1}
.mbr .mb-aic{width:24px;height:24px;border-radius:8px;display:grid;place-items:center;flex:none;color:var(--c);background:color-mix(in srgb,var(--c) 15%,transparent)}
.mbr .mb-am{display:flex;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:4px}
.mbr .mb-am b{font-size:11.5px;font-weight:700;letter-spacing:.055em;text-transform:uppercase;color:var(--c)}
.mbr .mb-aviso p{font-size:12.5px;overflow-wrap:anywhere;text-wrap:pretty}
.mbr .mb-tag{font-size:10.5px;font-weight:700;color:var(--mb-on);background:var(--mb-accent);border-radius:99px;padding:0 7px;line-height:17px}
.mbr .mb-aviso.nuevo{border-color:var(--mb-line);animation:mbr-brillo 2.4s ease-out 1}
.mbr .mb-avisos{display:flex;flex-direction:column;gap:10px}

/* hacia dónde va */
.mbr .mb-rumbo{display:flex;flex-direction:column;gap:22px}
.mbr .mb-rb h4{display:flex;align-items:center;gap:8px;margin:0 0 10px;font-size:11.5px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--mb-t3)}
.mbr .mb-rb h4 em{font-style:normal;margin-left:auto;font-weight:600;letter-spacing:0}
.mbr .mb-rb.d h4{color:var(--mb-green)}.mbr .mb-rb.k h4{color:var(--mb-atx)}.mbr .mb-rb.p h4{color:var(--mb-yellow)}
.mbr .mb-rb ul{display:flex;flex-direction:column;gap:8px}
.mbr .mb-rb li b{font-weight:620;font-size:13.5px;line-height:1.4}
.mbr .mb-rb li{overflow-wrap:anywhere;min-width:0}
.mbr .mb-tema p{font-size:12.5px;color:var(--mb-t2)}
.mbr .mb-tema{display:grid;grid-template-columns:40px minmax(0,1fr);gap:6px 8px;padding:0 0 8px;border-bottom:1px solid var(--mb-l2);align-items:start}
.mbr .mb-tema:last-child{border:0}
.mbr .mb-rh{font-size:11px;color:var(--mb-t3);padding-top:2px}
.mbr .mb-dec{display:flex;gap:11px;padding:12px 13px;border-radius:12px;background:color-mix(in srgb,var(--mb-green) 8%,var(--mb-card));border:1px solid color-mix(in srgb,var(--mb-green) 24%,transparent)}
.mbr .mb-dec>div{display:flex;flex-direction:column;min-width:0}
.mbr .mb-dok{width:22px;height:22px;border-radius:50%;flex:none;display:grid;place-items:center;background:var(--mb-green);color:var(--mb-bg);margin-top:1px}
.mbr .mb-tar{display:flex;gap:11px;padding:11px 13px;border-radius:12px;background:var(--mb-card);border:1px solid var(--mb-l2)}
.mbr .mb-tar>div{min-width:0;flex:1}
.mbr .mb-chk{width:18px;height:18px;border-radius:6px;border:1.5px solid var(--mb-t3);background:transparent;display:grid;place-items:center;padding:0;flex:none;margin-top:1px}
.mbr .mb-chk .mb-ic{visibility:hidden}
.mbr .mb-chk[aria-checked=true]{background:var(--mb-green);border-color:var(--mb-green);color:var(--mb-bg)}
.mbr .mb-chk[aria-checked=true] .mb-ic{visibility:visible}
.mbr .mb-tar.hecha b{text-decoration:line-through;color:var(--mb-t3);font-weight:500}
.mbr .mb-dueno{display:flex;align-items:center;flex-wrap:wrap;gap:7px;margin-top:7px;font-size:12px;color:var(--mb-t2)}
.mbr .mb-dueno .mb-chip{margin-left:auto}
.mbr .mb-texto{white-space:pre-wrap;overflow-wrap:anywhere;font-size:13.5px;line-height:1.65;max-width:66ch}

/* historial */
.mbr .mb-hm{flex:1;min-height:0;display:grid;grid-template-columns:clamp(270px,34%,350px) minmax(0,1fr);grid-template-rows:minmax(0,1fr)}
.mbr .mb-hml{overflow:auto;padding:26px 16px 28px;border-right:1px solid var(--mb-l2);display:flex;flex-direction:column;gap:14px}
.mbr .mb-hmr{overflow:auto;padding:28px 36px 40px;display:flex;flex-direction:column;gap:20px;min-width:0}
.mbr .mb-hmr>*{max-width:760px}
.mbr .mb-hr{display:flex;flex-direction:column;gap:7px;width:100%;text-align:left;padding:13px 14px;border-radius:13px;border:1px solid var(--mb-l2);background:var(--mb-card);margin-bottom:8px}
.mbr.mb-ancho .mb-hr{border-color:transparent;background:transparent;margin-bottom:2px}
.mbr .mb-hr:hover{background:var(--mb-hover)}
.mbr .mb-hr.sel,.mbr.mb-ancho .mb-hr.sel{background:var(--mb-card);border-color:var(--mb-line);box-shadow:inset 3px 0 0 var(--mb-accent)}
.mbr .mb-hrt{display:flex;justify-content:space-between;gap:10px;align-items:baseline}
.mbr .mb-hrt b{font-size:14px;font-weight:640;letter-spacing:-.01em;min-width:0;overflow-wrap:anywhere}
.mbr .mb-hrp{font-size:12.5px;color:var(--mb-t2);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.mbr .mb-hrp i{font-style:normal;font-weight:600}
.mbr .mb-hrf{display:flex;align-items:center;gap:9px;font-size:12px;flex-wrap:wrap}
.mbr .mb-atras{align-self:flex-start;margin-bottom:-6px}
.mbr .mb-dh h2{font-size:21px;font-weight:700;letter-spacing:-.022em;text-wrap:balance;margin-bottom:9px;line-height:1.3;overflow-wrap:anywhere}

.mbr .mb-modal{position:absolute;inset:0;z-index:20;display:flex;align-items:center;justify-content:center;padding:18px;background:color-mix(in srgb,var(--mb-bg) 68%,transparent);backdrop-filter:blur(2px)}
.mbr .mb-modal>div{width:100%;max-width:360px;max-height:100%;overflow:auto;background:var(--mb-card);border:1px solid var(--mb-l1);border-radius:16px;padding:20px;box-shadow:var(--mb-shadow)}
.mbr .mb-modal h3{font-size:15.5px;font-weight:650;margin-bottom:6px}
.mbr .mb-modal p{color:var(--mb-t2);margin-bottom:18px;overflow-wrap:anywhere}

@keyframes mbr-pulso{0%,100%{box-shadow:0 0 0 0 color-mix(in srgb,#cf2d56 45%,transparent)}60%{box-shadow:0 0 0 5px transparent}}
@keyframes mbr-onda{0%,100%{transform:scaleY(.3)}50%{transform:scaleY(1)}}
@keyframes mbr-fresca{0%{background:var(--mb-soft);box-shadow:-6px 0 0 var(--mb-soft)}100%{background:transparent;box-shadow:none}}
@keyframes mbr-brillo{0%{background:color-mix(in srgb,#FF9800 22%,var(--mb-card))}}
@media (prefers-reduced-motion:reduce){.mbr *,.mbr *::before{animation:none!important;transition:none!important}}
`

export default {
  id: ID,
  name: 'Reuniones',
  register(ctx) {
    const render = () => jsx(Panel, { ctx })
    ctx.register({
      id: 'pane',
      area: sdk.PANES_AREA || 'panes',
      title: 'Reuniones',
      data: { placement: 'right', width: '380px' },
      render
    })
    ctx.register({ id: 'page', area: sdk.ROUTES_AREA || 'routes', data: { path: RUTA }, render: () => jsx('div', { className: 'h-full', children: render() }) })
    ctx.register({
      id: 'nav',
      area: sdk.SIDEBAR_NAV_AREA || 'sidebar.nav',
      data: { path: RUTA, label: 'Reuniones', codicon: 'comment-discussion' }
    })
    const abrir = () => host.navigate(RUTA)
    ctx.register({
      id: 'abrir',
      area: sdk.PALETTE_AREA || 'palette',
      data: { id: `${ID}.abrir`, label: 'Reuniones: abrir panel en vivo', keywords: ['reunion', 'meet', 'transcripcion', 'vigia', 'agenda'], run: abrir }
    })
    ctx.register({
      id: 'abrir-pestana',
      area: sdk.PALETTE_AREA || 'palette',
      data: {
        id: `${ID}.pestana`,
        label: 'Reuniones: abrir como pestaña central',
        keywords: ['reunion', 'meet'],
        run: () =>
          typeof host.openWorkspace === 'function'
            ? host.openWorkspace(`${ID}:vivo`, { title: 'Reuniones', render })
            : abrir()
      }
    })
  }
}
