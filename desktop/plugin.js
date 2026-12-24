// Reuniones — panel del meet-bot de Sara para Hermes Desktop.
// Disk plugin sin build: solo importa '@hermes/plugin-sdk', 'react' y 'react/jsx-runtime'.
// Backend: ../dashboard/plugin_api.py en /api/plugins/meetbot-reuniones/ (detrás del auth del gateway).
import * as sdk from '@hermes/plugin-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'
import { jsx, jsxs, Fragment } from 'react/jsx-runtime'

const ID = 'meetbot-reuniones'
const RUTA = '/reuniones'
const SONDEO_VIVO_MS = 2000 // reunión en curso: < 5 s de punta a punta
const SONDEO_QUIETO_MS = 15000 // sin reunión activa
const SONDEO_AGENDA_MS = 120000
const host = sdk.host

const css = `
.mbr{height:100%;min-height:0;display:flex;flex-direction:column;font-size:12.5px;line-height:1.45;color:var(--ui-text-primary)}
.mbr *{box-sizing:border-box}.mbr button{font:inherit;cursor:pointer}
.mbr .hd{display:flex;align-items:center;gap:8px;padding:10px 12px 8px;border-bottom:1px solid var(--ui-stroke-tertiary)}
.mbr .hd .t{font-weight:600;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mbr .dot{width:8px;height:8px;border-radius:50%;flex:none;background:var(--ui-text-quaternary)}
.mbr .dot.vivo{background:var(--ui-green);box-shadow:0 0 0 3px color-mix(in srgb,var(--ui-green) 22%,transparent);animation:mbrp 2s ease-in-out infinite}
.mbr .dot.espera{background:var(--ui-yellow)}.mbr .dot.mal{background:var(--ui-red)}
@keyframes mbrp{50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--ui-green) 8%,transparent)}}
@media (prefers-reduced-motion:reduce){.mbr .dot.vivo{animation:none}}
.mbr .chips{display:flex;flex-wrap:wrap;gap:4px 10px;padding:6px 12px 8px;color:var(--ui-text-tertiary);font-size:11.5px;border-bottom:1px solid var(--ui-stroke-tertiary)}
.mbr .chips b{color:var(--ui-text-secondary);font-weight:500;font-variant-numeric:tabular-nums}
.mbr .chips .warn b{color:var(--ui-yellow)}.mbr .chips .bad b{color:var(--ui-red)}
.mbr .btn{border:1px solid var(--ui-stroke-secondary);background:transparent;color:var(--ui-text-secondary);border-radius:6px;padding:3px 9px;font-size:12px;white-space:nowrap}
.mbr .btn:hover:not(:disabled){background:var(--ui-control-hover-background);color:var(--ui-text-primary)}
.mbr .btn:disabled{opacity:.5;cursor:default}
.mbr .btn.pri{border-color:color-mix(in srgb,var(--ui-accent) 55%,transparent);color:var(--ui-accent)}
.mbr .btn.pel{border-color:color-mix(in srgb,var(--ui-red) 45%,transparent);color:var(--ui-red)}
.mbr :focus-visible{outline:2px solid var(--ui-accent);outline-offset:1px}
.mbr .sc{flex:1;min-height:0;overflow:auto}
.mbr .sec{padding:10px 12px;border-bottom:1px solid var(--ui-stroke-tertiary)}
.mbr .sec:last-child{border-bottom:0}
.mbr h3{margin:0 0 6px;font-size:10.5px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--ui-text-tertiary);display:flex;align-items:center;gap:6px}
.mbr h3 .n{font-weight:500;letter-spacing:0;text-transform:none;color:var(--ui-text-quaternary)}
.mbr .av{border-left:3px solid var(--ui-yellow);background:color-mix(in srgb,var(--ui-yellow) 10%,transparent);border-radius:0 6px 6px 0;padding:6px 8px;margin-bottom:6px}
.mbr .av.compromiso{border-color:var(--ui-green);background:color-mix(in srgb,var(--ui-green) 10%,transparent)}
.mbr .av.contradiccion_ficha{border-color:var(--ui-red);background:color-mix(in srgb,var(--ui-red) 10%,transparent)}
.mbr .av.pendiente_jheison{border-color:var(--ui-accent);background:color-mix(in srgb,var(--ui-accent) 10%,transparent)}
.mbr .av.recomendacion{border-color:var(--ui-text-tertiary);background:color-mix(in srgb,var(--ui-text-tertiary) 8%,transparent)}
.mbr .av.nuevo{animation:mbrn 1.2s ease-out 2}
@keyframes mbrn{0%{filter:brightness(1.6)}100%{filter:none}}
.mbr .av .m{font-size:11px;color:var(--ui-text-tertiary);display:flex;gap:6px;margin-bottom:2px}
.mbr .av .m b{color:var(--ui-text-secondary);font-weight:600}
.mbr .tx{white-space:pre-wrap;overflow-wrap:anywhere}
.mbr .res{color:var(--ui-text-secondary);max-height:9.5em;overflow:hidden;position:relative}
.mbr .res.abierto{max-height:none}
.mbr .res:not(.abierto)::after{content:'';position:absolute;inset:auto 0 0 0;height:2.2em;background:linear-gradient(transparent,var(--ui-editor-surface-background,var(--ui-bg-primary)))}
.mbr .lnk{background:none;border:0;padding:0;color:var(--ui-accent);font-size:11.5px}
.mbr .nota{color:var(--ui-text-secondary);font-size:12px}.mbr .nota span{color:var(--ui-text-quaternary);font-variant-numeric:tabular-nums;margin-right:6px}
.mbr .trw{flex:1;min-height:120px;display:flex;flex-direction:column;position:relative;border-top:1px solid var(--ui-stroke-tertiary)}
.mbr .trw h3{padding:8px 12px 0}
.mbr .tr{flex:1;min-height:0;overflow:auto;padding:2px 12px 12px}
.mbr .ln{padding:4px 0;border-bottom:1px solid color-mix(in srgb,var(--ui-stroke-tertiary) 50%,transparent)}
.mbr .ln:last-child{border-bottom:0}
.mbr .ln .m{display:flex;gap:6px;align-items:baseline;font-size:11px}
.mbr .ln .h{color:var(--ui-text-quaternary);font-variant-numeric:tabular-nums}
.mbr .ln .w{font-weight:600}
.mbr .ln.fresca{animation:mbrf 1.6s ease-out}
@keyframes mbrf{0%{background:color-mix(in srgb,var(--ui-accent) 14%,transparent)}100%{background:transparent}}
.mbr .pill{position:absolute;left:50%;bottom:10px;transform:translateX(-50%);border-radius:999px;border:1px solid var(--ui-stroke-secondary);background:var(--ui-bg-elevated);color:var(--ui-text-primary);padding:3px 12px;font-size:11.5px;box-shadow:0 4px 14px rgba(0,0,0,.18)}
.mbr .ev{display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid color-mix(in srgb,var(--ui-stroke-tertiary) 50%,transparent)}
.mbr .ev:last-child{border-bottom:0}
.mbr .ev .h{font-variant-numeric:tabular-nums;color:var(--ui-text-tertiary);width:44px;flex:none;font-size:11.5px}
.mbr .ev .ti{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.mbr .ev.pasado{opacity:.5}.mbr .ev.ya .h{color:var(--ui-green);font-weight:600}
.mbr .vac{color:var(--ui-text-tertiary);font-size:12px}
.mbr .err{margin:8px 12px 0;padding:6px 8px;border-radius:6px;font-size:12px;color:var(--ui-red);background:color-mix(in srgb,var(--ui-red) 9%,transparent)}
.mbr .ok{margin:8px 12px 0;padding:6px 8px;border-radius:6px;font-size:12px;color:var(--ui-text-secondary);background:var(--ui-control-hover-background);white-space:pre-wrap;max-height:8em;overflow:auto}
.mbr .row{display:flex;gap:6px;align-items:center}
.mbr input.url{flex:1;min-width:0;border:1px solid var(--ui-stroke-secondary);background:transparent;color:inherit;border-radius:6px;padding:3px 8px;font:inherit;font-size:12px}
.mbr .modal{position:absolute;inset:0;background:color-mix(in srgb,var(--ui-bg-primary,#000) 55%,transparent);display:flex;align-items:center;justify-content:center;padding:16px;z-index:5}
.mbr .modal>div{background:var(--ui-bg-elevated);border:1px solid var(--ui-stroke-secondary);border-radius:10px;padding:14px;max-width:320px;width:100%;box-shadow:0 10px 30px rgba(0,0,0,.25)}
.mbr .modal p{margin:0 0 12px;color:var(--ui-text-secondary)}.mbr .modal .row{justify-content:flex-end}
`

const PALETA_HABLANTES = ['--ui-accent', '--ui-green', '--ui-purple', '--ui-orange', '--ui-cyan', '--ui-blue', '--ui-yellow', '--ui-red']
const colorHablante = quien => {
  let h = 0
  for (const ch of String(quien || '')) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return `var(${PALETA_HABLANTES[h % PALETA_HABLANTES.length]})`
}

const ESTADOS = {
  dentro: ['vivo', 'Dentro'],
  sala_espera: ['espera', 'Sala de espera'],
  conectando: ['espera', 'Conectando…'],
  iniciando: ['espera', 'Iniciando…'],
  desconocido: ['espera', 'Entrando…'],
  terminado: ['', 'Terminó'],
  terminada: ['', 'Terminó'],
  rechazado: ['mal', 'Rechazado'],
  bloqueado: ['mal', 'Bloqueado'],
  error: ['mal', 'Error']
}

const mensajeError = e => {
  const t = String(e?.message || e || '')
  try {
    return JSON.parse(t.slice(t.indexOf('{'))).detail || t
  } catch {
    return t || 'Algo falló.'
  }
}

// Confirmación propia: no depende de que esta versión de la app exporte ConfirmDialog.
function Confirmar({ pedido, onCerrar }) {
  if (!pedido) return null
  return jsx('div', {
    className: 'modal',
    role: 'dialog',
    'aria-modal': 'true',
    onKeyDown: e => e.key === 'Escape' && onCerrar(),
    children: jsxs('div', {
      children: [
        jsx('p', { children: pedido.texto }),
        jsxs('div', {
          className: 'row',
          children: [
            jsx('button', { className: 'btn', onClick: onCerrar, children: 'Cancelar' }),
            jsx('button', {
              className: `btn ${pedido.peligro ? 'pel' : 'pri'}`,
              autoFocus: true,
              onClick: () => {
                onCerrar()
                pedido.si()
              },
              children: pedido.boton
            })
          ]
        })
      ]
    })
  })
}

function Panel({ ctx }) {
  const [datos, setDatos] = useState(null)
  const [lineas, setLineas] = useState([])
  const [agenda, setAgenda] = useState(null)
  const [error, setError] = useState('')
  const [msg, setMsg] = useState('')
  const [ocupado, setOcupado] = useState('')
  const [pedido, setPedido] = useState(null)
  const [resAbierto, setResAbierto] = useState(false)
  const [nuevas, setNuevas] = useState(0)
  const [enlace, setEnlace] = useState('')
  const tr = useRef(null)
  const pegado = useRef(true)
  const estadoRef = useRef({ reunion: null, total: 0 })
  const vistos = useRef(new Set())
  const frescas = useRef(0)
  const [tick, setTick] = useState(0)

  // Sondeo de la reunión: incremental (?desde=N) para que la transcripción baje sola.
  useEffect(() => {
    let vivo = true
    let timer
    async function sondear() {
      let espera = SONDEO_QUIETO_MS
      try {
        const s = estadoRef.current
        const r = await ctx.rest(`/estado?desde=${s.total}`, { timeoutMs: 8000 })
        if (!vivo) return
        setError('')
        if (!r.hay_reunion) {
          estadoRef.current = { reunion: null, total: 0 }
          setDatos(r)
          setLineas([])
        } else {
          const otra = r.reunion !== s.reunion || r.desde < s.total
          estadoRef.current = { reunion: r.reunion, total: r.desde + r.lineas.length }
          setDatos(r)
          if (otra) {
            frescas.current = 0
            setLineas(r.lineas)
          } else if (r.lineas.length) {
            frescas.current = r.lineas.length
            setLineas(prev => prev.concat(r.lineas).slice(-1500))
            if (!pegado.current) setNuevas(n => n + r.lineas.length)
          }
          if (r.en_curso) espera = SONDEO_VIVO_MS
        }
      } catch (e) {
        if (vivo) setError('No llego al backend de Reuniones: ' + mensajeError(e))
      } finally {
        if (vivo) timer = setTimeout(sondear, espera)
      }
    }
    sondear()
    return () => {
      vivo = false
      clearTimeout(timer)
    }
  }, [ctx, tick])

  // Agenda: cada 2 min (el backend la cachea 60 s; Calendar solo lectura).
  useEffect(() => {
    let vivo = true
    let timer
    async function cargar() {
      try {
        const r = await ctx.rest('/agenda?dias=1', { timeoutMs: 30000 })
        if (vivo) setAgenda(r)
      } catch (e) {
        if (vivo) setAgenda({ ok: false, error: mensajeError(e), eventos: [] })
      } finally {
        if (vivo) timer = setTimeout(cargar, SONDEO_AGENDA_MS)
      }
    }
    cargar()
    return () => {
      vivo = false
      clearTimeout(timer)
    }
  }, [ctx, tick])

  // Baja sola si el usuario está abajo; si subió a leer, no lo arrastra (muestra "N nuevas").
  useEffect(() => {
    const el = tr.current
    if (el && pegado.current) el.scrollTop = el.scrollHeight
  }, [lineas])

  const alScroll = useCallback(() => {
    const el = tr.current
    if (!el) return
    pegado.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40
    if (pegado.current) setNuevas(0)
  }, [])

  const bajar = () => {
    const el = tr.current
    if (el) el.scrollTop = el.scrollHeight
    pegado.current = true
    setNuevas(0)
  }

  async function accion(ruta, body, etiqueta) {
    setOcupado(etiqueta)
    setMsg('')
    try {
      const r = await ctx.rest(ruta, { method: 'POST', body: body || {}, timeoutMs: 240000 })
      setMsg(r.salida || (r.ok ? 'Listo.' : 'No pude.'))
      if (!r.ok) host?.notify?.({ kind: 'warning', title: 'Reuniones', message: (r.salida || 'No pude.').slice(0, 160) })
    } catch (e) {
      setMsg('')
      setError(mensajeError(e))
    } finally {
      setOcupado('')
      estadoRef.current = { reunion: null, total: 0 }
      setTick(n => n + 1)
    }
  }

  const pedirEntrar = ev =>
    setPedido({
      texto: `¿Mando a Sara a entrar a “${ev.titulo}”${ev.hora ? ` (${ev.hora})` : ''}? Saludará en el chat de la reunión y empezará a transcribir.`,
      boton: 'Entrar',
      si: () => accion('/entrar', ev.enlace ? { enlace: ev.enlace } : { evento_id: ev.id }, 'Entrando… (hasta 90 s)')
    })

  const pedirEntrarEnlace = () =>
    setPedido({
      texto: `¿Mando a Sara a entrar a ${enlace.trim()}? Saludará en el chat de la reunión.`,
      boton: 'Entrar',
      si: () => accion('/entrar', { enlace: enlace.trim() }, 'Entrando… (hasta 90 s)')
    })

  const pedirSalir = () =>
    setPedido({
      texto: '¿Saco a Sara de la reunión? Se detiene la transcripción y el vigía.',
      boton: 'Salir',
      peligro: true,
      si: () => accion('/salir', {}, 'Saliendo…')
    })

  const d = datos
  const e = d?.estado || {}
  const enCurso = !!d?.en_curso
  const [tono, etiqueta] = ESTADOS[e.estado] || ['', e.estado || '—']
  const viejo = enCurso && typeof e.edad_s === 'number' && e.edad_s > 90
  const avisos = d?.avisos || []
  const avisoNuevo = avisos.length ? `${avisos[0].hora}|${avisos[0].texto.slice(0, 40)}` : ''

  useEffect(() => {
    if (!avisoNuevo) return
    if (vistos.current.size && !vistos.current.has(avisoNuevo)) {
      host?.notify?.({ kind: 'info', title: 'Aviso del vigía', message: avisos[0].texto.slice(0, 180) })
    }
    vistos.current.add(avisoNuevo)
  }, [avisoNuevo])

  const cabecera = jsxs('div', {
    className: 'hd',
    children: [
      jsx('span', { className: `dot ${viejo ? 'mal' : tono}`, title: etiqueta }),
      jsx('span', {
        className: 't',
        title: d?.reunion || '',
        children: d?.hay_reunion
          ? `${enCurso ? '' : 'Última · '}${d.evento?.titulo || e.codigo || d.reunion}`
          : 'Reuniones'
      }),
      enCurso &&
        jsx('button', { className: 'btn pel', disabled: !!ocupado, onClick: pedirSalir, children: 'Salir' })
    ]
  })

  const chips = d?.hay_reunion
    ? jsxs('div', {
        className: 'chips',
        children: [
          jsxs('span', { children: [jsx('b', { children: etiqueta }), e.desde ? ` desde ${e.desde.slice(0, 5)}` : ''] }),
          jsxs('span', { children: [jsx('b', { children: e.participantes ?? '?' }), ' participantes'] }),
          jsxs('span', { children: [jsx('b', { children: d.total }), ' líneas · ', e.duracion] }),
          e.latencia_p50_s != null &&
            jsxs('span', {
              className: e.latencia_p95_s > 5 ? 'warn' : '',
              children: ['latencia ', jsx('b', { children: `${e.latencia_p50_s}/${e.latencia_p95_s} s` })]
            }),
          enCurso &&
            jsxs('span', {
              className: e.escucha_conectada ? '' : 'bad',
              children: ['escucha ', jsx('b', { children: e.escucha_conectada ? 'ok' : 'caída' })]
            }),
          enCurso && jsxs('span', { className: e.vigia ? '' : 'warn', children: ['vigía ', jsx('b', { children: e.vigia ? 'activo' : 'apagado' })] }),
          e.huecos > 0 && jsxs('span', { className: 'warn', children: [jsx('b', { children: e.huecos }), ' huecos de audio'] }),
          viejo && jsxs('span', { className: 'bad', children: [jsx('b', { children: 'sin datos' }), ` hace ${e.edad_s}s`] }),
          e.motivo_salida && jsxs('span', { children: ['salida: ', jsx('b', { children: e.motivo_salida })] })
        ]
      })
    : null

  const seccionAvisos =
    d?.hay_reunion &&
    jsxs('div', {
      className: 'sec',
      children: [
        jsxs('h3', { children: ['Avisos del vigía', jsx('span', { className: 'n', children: avisos.length || '' })] }),
        avisos.length
          ? avisos.slice(0, 5).map((a, k) =>
              jsxs(
                'div',
                {
                  className: `av ${a.tipo}${k === 0 ? ' nuevo' : ''}`,
                  children: [
                    jsxs('div', { className: 'm', children: [jsx('b', { children: a.etiqueta }), jsx('span', { children: a.hora })] }),
                    jsx('div', { className: 'tx', children: a.texto })
                  ]
                },
                `${a.hora}${k}`
              )
            )
          : jsx('div', { className: 'vac', children: enCurso ? 'Sin avisos por ahora.' : 'No hubo avisos.' })
      ]
    })

  const res = d?.resumen
  const seccionResumen =
    d?.hay_reunion &&
    jsxs('div', {
      className: 'sec',
      children: [
        jsxs('h3', { children: ['Hacia dónde va', res?.hasta && jsx('span', { className: 'n', children: `hasta ${res.hasta.slice(0, 5)}` })] }),
        res?.texto
          ? jsxs(Fragment, {
              children: [
                jsx('div', { className: `tx res${resAbierto ? ' abierto' : ''}`, children: res.texto }),
                jsx('button', { className: 'lnk', onClick: () => setResAbierto(v => !v), children: resAbierto ? 'Ver menos' : 'Ver todo' })
              ]
            })
          : jsx('div', { className: 'vac', children: 'El vigía aún no ha escrito el resumen.' }),
        (d.notas || []).length > 0 &&
          jsx('div', {
            style: { marginTop: 8 },
            children: d.notas.map((n, k) => jsxs('div', { className: 'nota', children: [jsx('span', { children: n.hora }), n.texto] }, k))
          })
      ]
    })

  const nFrescas = frescas.current
  const transcripcion =
    d?.hay_reunion &&
    jsxs('div', {
      className: 'trw',
      children: [
        jsxs('h3', { children: ['Transcripción', jsx('span', { className: 'n', children: enCurso ? 'en vivo' : '' })] }),
        jsx('div', {
          className: 'tr',
          ref: tr,
          onScroll: alScroll,
          'aria-live': 'polite',
          children: lineas.length
            ? lineas.map((l, k) =>
                jsxs(
                  'div',
                  {
                    className: `ln${k >= lineas.length - nFrescas ? ' fresca' : ''}`,
                    children: [
                      jsxs('div', {
                        className: 'm',
                        children: [
                          jsx('span', { className: 'h', children: l.hora }),
                          jsx('span', { className: 'w', style: { color: colorHablante(l.hablante) }, children: l.hablante })
                        ]
                      }),
                      jsx('div', { className: 'tx', children: l.texto })
                    ]
                  },
                  l.i
                )
              )
            : jsx('div', { className: 'vac', children: 'Aún no hay líneas transcritas.' })
        }),
        nuevas > 0 && jsx('button', { className: 'pill', onClick: bajar, children: `${nuevas} nuevas ↓` })
      ]
    })

  const evs = agenda?.eventos || []
  const seccionAgenda = jsxs('div', {
    className: 'sec',
    children: [
      jsx('h3', { children: 'Agenda de hoy' }),
      !agenda
        ? jsx('div', { className: 'vac', children: 'Cargando…' })
        : !agenda.ok
          ? jsx('div', { className: 'vac', children: agenda.error })
          : !evs.length
            ? jsx('div', { className: 'vac', children: 'Sin eventos hoy.' })
            : evs.map(ev =>
                jsxs(
                  'div',
                  {
                    className: `ev${ev.terminado ? ' pasado' : ''}${ev.ahora ? ' ya' : ''}`,
                    children: [
                      jsx('span', { className: 'h', children: ev.todo_dia ? 'día' : ev.hora }),
                      jsx('span', { className: 'ti', title: ev.titulo, children: ev.titulo }),
                      ev.enlace && !ev.terminado && !enCurso
                        ? jsx('button', { className: 'btn pri', disabled: !!ocupado, onClick: () => pedirEntrar(ev), children: 'Entrar' })
                        : null
                    ]
                  },
                  ev.id
                )
              ),
      !enCurso &&
        jsxs('div', {
          className: 'row',
          style: { marginTop: 8 },
          children: [
            jsx('input', {
              className: 'url',
              placeholder: 'o pega un enlace de Meet/Zoom',
              value: enlace,
              onChange: ev => setEnlace(ev.target.value),
              'aria-label': 'Enlace de la reunión'
            }),
            jsx('button', { className: 'btn pri', disabled: !!ocupado || !enlace.trim(), onClick: pedirEntrarEnlace, children: 'Entrar' })
          ]
        })
    ]
  })

  return jsxs('div', {
    className: 'mbr',
    style: { position: 'relative' },
    'aria-label': 'Reuniones',
    children: [
      jsx('style', { children: css }),
      cabecera,
      chips,
      error && jsx('div', { className: 'err', role: 'alert', children: error }),
      ocupado && jsx('div', { className: 'ok', role: 'status', children: ocupado }),
      msg && !ocupado && jsx('div', { className: 'ok', role: 'status', children: msg }),
      enCurso
        ? jsxs(Fragment, {
            children: [
              jsxs('div', { style: { flex: 'none', maxHeight: '45%', overflow: 'auto' }, children: [seccionAvisos, seccionResumen] }),
              transcripcion
            ]
          })
        : jsxs('div', {
            className: 'sc',
            children: [
              d && !d.hay_reunion && jsx('div', { className: 'sec vac', children: d.mensaje || 'No hay reuniones guardadas.' }),
              seccionAgenda,
              d?.hay_reunion && seccionAvisos,
              d?.hay_reunion && seccionResumen,
              d?.hay_reunion &&
                jsxs('div', {
                  className: 'sec',
                  children: [
                    jsxs('h3', { children: ['Últimas líneas', jsx('span', { className: 'n', children: d.reunion })] }),
                    lineas.slice(-12).map(l =>
                      jsxs('div', { className: 'ln', children: [jsxs('div', { className: 'm', children: [jsx('span', { className: 'h', children: l.hora }), jsx('span', { className: 'w', style: { color: colorHablante(l.hablante) }, children: l.hablante })] }), jsx('div', { className: 'tx', children: l.texto })] }, l.i)
                    )
                  ]
                })
            ]
          }),
      jsx(Confirmar, { pedido, onCerrar: () => setPedido(null) })
    ]
  })
}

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
