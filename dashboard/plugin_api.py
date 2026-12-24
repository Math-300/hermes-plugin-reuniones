"""Backend del panel Reuniones (Hermes Desktop) → /api/plugins/meetbot-reuniones/…

Corre DENTRO del dashboard (detrás de su auth). Reglas:
- Lectura: solo la carpeta de reuniones del meet-bot (vía meetbot.mcp_servidor.resolver, que confina), id validado por regex.
- Handlers síncronos (`def`): FastAPI los corre en su threadpool, así la lectura de archivos y Calendar
  nunca bloquean el event loop del dashboard.
- Entrar/salir: las MISMAS funciones del MCP (mcp_servidor.conectar / salir) en un subproceso
  `systemd-run --scope` con timeout: el vigía que lanza `conectar` queda en su propio scope y no muere
  si se reinicia el dashboard, ni cuenta contra su MemoryHigh.
- Calendar solo lectura. Nada se escribe en el chat de la reunión (el saludo lo pone la sesión al entrar).
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import datetime

AQUI = os.path.dirname(os.path.realpath(__file__))


def _localizar_repo(aqui, env):
    """Raíz que contiene el paquete `meetbot`: MEETBOT_REPO, o dos niveles arriba si lo tiene."""
    if env.get("MEETBOT_REPO"):
        return env["MEETBOT_REPO"]
    arriba = os.path.dirname(os.path.dirname(aqui))
    if os.path.isdir(os.path.join(arriba, "meetbot")):
        return arriba
    raise ImportError("No se encuentra el paquete `meetbot` (backend meet-bot): defina MEETBOT_REPO con la "
                      f"carpeta que lo contiene; se buscó en {arriba}")


REPO = _localizar_repo(AQUI, os.environ)
if REPO not in sys.path:
    sys.path.append(REPO)  # append: nunca sombrea módulos del dashboard

from meetbot import calendario  # noqa: E402
from meetbot import mcp_servidor as m  # noqa: E402

PY = "/usr/bin/python3"
RX_REUNION = re.compile(r"^\d{4}-\d{2}-\d{2}_[a-z0-9-]{3,40}_\d{6}$")
RX_EVENTO = re.compile(r"^[A-Za-z0-9_-]{1,200}$")
ACTIVOS = ("dentro", "sala_espera", "conectando", "iniciando", "desconocido")
TOPE_PRIMERA = 200  # líneas que se mandan en la primera carga
TOPE_LOTE = 500
ETIQUETAS = {
    "pregunta_sin_responder": "Pregunta sin responder",
    "compromiso": "Compromiso",
    "contradiccion_ficha": "Contradice la ficha",
    "pendiente_jheison": "Pendiente tuyo",
    "recomendacion": "Tip",
}
_cache_lineas = {}
_cache_agenda = {"t": 0.0, "dias": 0, "datos": None}
_accion = threading.Lock()


class ErrorPanel(Exception):
    """Error con código HTTP sugerido."""

    def __init__(self, msg, codigo=400):
        super().__init__(msg)
        self.codigo = codigo


# ---------- puras ----------
def validar_reunion(reunion):
    if reunion in (None, ""):
        return None
    r = str(reunion).strip()
    if not RX_REUNION.match(r):
        raise ErrorPanel("Id de reunión no válido.")
    return r


def validar_desde(desde):
    try:
        d = int(desde)
    except (TypeError, ValueError):
        raise ErrorPanel("desde debe ser un entero.")
    if d < 0 or d > 10_000_000:
        raise ErrorPanel("desde fuera de rango.")
    return d


def _hhmmss(iso):
    return (iso or "")[11:19]


def _hora_epoch(t):
    try:
        return datetime.fromtimestamp(float(t), calendario.BOGOTA).strftime("%H:%M:%S")
    except (TypeError, ValueError, OSError, OverflowError):
        return ""


def lineas_de(ruta):
    """leer_lineas del MCP con caché por (tamaño, mtime): el panel sondea cada pocos segundos."""
    p = os.path.join(ruta, "transcripcion.jsonl")
    try:
        st = os.stat(p)
        clave = (st.st_size, st.st_mtime_ns)
    except OSError:
        clave = None
    c = _cache_lineas.get(ruta)
    if clave is not None and c and c[0] == clave:
        return c[1]
    ls = m.leer_lineas(ruta)
    if clave is not None:
        if len(_cache_lineas) > 8:
            _cache_lineas.clear()
        _cache_lineas[ruta] = (clave, ls)
    return ls


def avisos_de(ruta, k=10):
    out = []
    try:
        with open(os.path.join(ruta, "avisos.jsonl"), encoding="utf-8", errors="replace") as f:
            for raw in f:
                try:
                    d = json.loads(raw)
                except ValueError:
                    continue
                if isinstance(d, dict) and d.get("texto"):
                    tipo = str(d.get("tipo") or "")
                    out.append({"hora": _hora_epoch(d.get("t")), "tipo": tipo,
                                "etiqueta": ETIQUETAS.get(tipo, tipo or "Aviso"),
                                "texto": str(d.get("texto"))[:800], "entregado": bool(d.get("entregado"))})
    except OSError:
        pass
    return out[-k:][::-1]  # más reciente primero


def resumen_de(ruta):
    try:
        with open(os.path.join(ruta, "resumen.md"), encoding="utf-8", errors="replace") as f:
            txt = f.read()
    except OSError:
        return {"hasta": None, "texto": ""}
    primera, _, resto = txt.partition("\n")
    mh = m.RX_HASTA.match(primera)
    cuerpo = (resto if mh else txt).strip()
    return {"hasta": mh.group(1) if mh else None, "texto": cuerpo[:6000]}


FRESCO_S = 180  # estado.json actualizado hace menos de esto = la sesión sigue viva


def _es_actual(base, ruta):
    a = os.path.join(base, "actual")
    return os.path.islink(a) and os.path.realpath(a) == os.path.realpath(ruta)


def _edad(e, ahora):
    act = m._fecha((e or {}).get("actualizado"))
    return int((ahora - act).total_seconds()) if act and act.tzinfo else None


def _activa_fresca(e, ahora):
    edad = _edad(e, ahora)
    return (e or {}).get("estado") in ACTIVOS and edad is not None and edad < FRESCO_S


def elegir(reunion, base, ahora):
    """Carpeta a mostrar. Con id → esa. Sin id → `actual`; si el enlace falta (pasa: la sesión lo quita o
    nunca llegó a ponerlo) la carpeta más reciente cuyo estado.json está activo y fresco; si no, la última
    (mismo orden que mcp_servidor.resolver)."""
    if reunion is None and not os.path.islink(os.path.join(base, "actual")):
        for n in m._carpetas(base)[:3]:
            e = m._json(os.path.join(base, n, "estado.json"))
            if _activa_fresca(e, ahora):
                return m._confinar(base, n), n
    return m.resolver(reunion, base)


def estado_reunion(reunion=None, desde=0, base=None, ahora=None):
    """Todo lo que pinta el panel en una sola respuesta. `desde` = líneas que el cliente ya tiene."""
    reunion = validar_reunion(reunion)
    desde = validar_desde(desde)
    base = m._base(base)
    ahora = ahora or datetime.now(calendario.BOGOTA)
    try:
        ruta, nombre = elegir(reunion, base, ahora)
    except m.ErrorReunion as e:
        return {"hay_reunion": False, "mensaje": str(e)}
    e = m._json(os.path.join(ruta, "estado.json")) or {}
    esc = e.get("escucha") or m._json(os.path.join(ruta, "escucha.json")) or {}
    ctx = m._json(os.path.join(ruta, "contexto.json")) or {}
    ev = ctx.get("evento") if isinstance(ctx.get("evento"), dict) else None
    ls = lineas_de(ruta)
    total = len(ls)
    if desde > total:  # el archivo se reinició o es otra reunión: recarga completa
        desde = 0
    ini = max(desde, total - TOPE_PRIMERA) if desde == 0 else desde
    lote = ls[ini:ini + TOPE_LOTE]
    edad = _edad(e, ahora)
    est = e.get("estado") or "?"
    en_curso = est in ACTIVOS and (_es_actual(base, ruta) or _activa_fresca(e, ahora))
    vigia = m._pid_vivo(ruta) is not None
    return {
        "hay_reunion": True,
        "reunion": nombre,
        "en_curso": en_curso,
        "estado": {
            "codigo": e.get("codigo") or (nombre.split("_")[1] if "_" in nombre else ""),
            "estado": est,
            "desde": _hhmmss(e.get("desde")),
            "actualizado": _hhmmss(e.get("actualizado")),
            "edad_s": edad,
            "participantes": e.get("participantes"),
            "motivo_salida": e.get("motivo_salida"),
            "duracion": m._duracion(e, ls),
            "escucha_activa": bool(esc.get("activa")),
            "escucha_conectada": bool(esc.get("conectado")),
            "latencia_p50_s": esc.get("latencia_p50_s"),
            "latencia_p95_s": esc.get("latencia_p95_s"),
            "huecos": len(esc.get("huecos") or []),
            "vigia": vigia,
        },
        "evento": {"titulo": ev.get("titulo"), "hora": ev.get("hora"), "fin": _hhmmss(ev.get("fin"))[:5]} if ev else None,
        "notas": [{"hora": _hhmmss(x.get("t"))[:5], "texto": str(x.get("texto", ""))[:500]}
                  for x in (ctx.get("notas") or []) if isinstance(x, dict)],
        "avisos": avisos_de(ruta),
        "resumen": resumen_de(ruta),
        "total": total,
        "desde": ini,
        "lineas": [{"i": ini + k, "hora": d.get("hora", ""), "hablante": d.get("hablante", "?"),
                    "texto": d.get("texto", "")} for k, d in enumerate(lote)],
    }


def _evento_panel(e, ahora):
    fin = m._fecha(e.get("fin"))
    ini = m._fecha(e.get("inicio"))
    return {"id": e.get("id", ""), "hora": e.get("hora") or "", "fin": (e.get("fin") or "")[11:16],
            "todo_dia": bool(e.get("todo_dia")), "titulo": e.get("titulo") or "(sin título)",
            "enlace": e.get("enlace") or "", "asistentes": len(e.get("asistentes") or []),
            "terminado": bool(fin and fin.tzinfo and fin < ahora),
            "ahora": bool(ini and fin and ini.tzinfo and ini <= ahora <= fin)}


def agenda_panel(dias=1, http=None, ahora=None, env=None, cache_s=60):
    """Eventos de hoy (+dias-1) del calendario del usuario. SOLO lectura (calendario.eventos del MCP)."""
    try:
        dias = max(1, min(int(dias), 7))
    except (TypeError, ValueError):
        raise ErrorPanel("dias debe ser un entero (1-7).")
    ahora = ahora or datetime.now(calendario.BOGOTA)
    c = _cache_agenda
    if cache_s and c["datos"] is not None and c["dias"] == dias and time.monotonic() - c["t"] < cache_s:
        datos = c["datos"]
    else:
        ini, fin = m._ventana(ahora, dias)
        try:
            evs = calendario.eventos(ini, fin, http=http, ahora=ahora, env=env)
        except calendario.ErrorCalendario as e:
            return {"ok": False, "error": "No pude leer el calendario: " + str(e), "eventos": []}
        datos = evs
        if cache_s:
            c.update(t=time.monotonic(), dias=dias, datos=evs)
    return {"ok": True, "eventos": [_evento_panel(e, ahora) for e in datos]}


def validar_destino(enlace=None, evento_id=None):
    """Lo que se le pasa a mcp_servidor.conectar: un enlace Meet/Zoom o el id de un evento del calendario."""
    enlace = (enlace or "").strip()
    evento_id = (evento_id or "").strip()
    if enlace:
        if len(enlace) > 400 or not (m.RX_ENLACE.match(enlace) or m.zoom.canonica(enlace)):
            raise ErrorPanel("Enlace no válido: usa https://meet.google.com/abc-defg-hij o un enlace de Zoom.")
        return enlace
    if evento_id:
        if not RX_EVENTO.match(evento_id):
            raise ErrorPanel("Id de evento no válido.")
        return evento_id
    raise ErrorPanel("Falta el enlace o el evento.")


CODIGO_ACCION = (
    "import sys\n"
    "from meetbot import mcp_servidor as m\n"
    "a = sys.argv[1]\n"
    "print(m.conectar(sys.argv[2]) if a == 'entrar' else m.salir())\n"
)


def comando_accion(accion, arg=None, ts=None):
    if accion not in ("entrar", "salir"):
        raise ErrorPanel("Acción no válida.")
    unidad = f"meetbot-panel-{accion}-{int(ts or time.time())}"
    cmd = ["systemd-run", "--scope", "--quiet", "--collect", f"--unit={unidad}", PY, "-c", CODIGO_ACCION, accion]
    if accion == "entrar":
        cmd.append(arg)
    return cmd


def _runner_real(cmd, timeout):
    try:
        r = subprocess.run(cmd, cwd=REPO, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
    except subprocess.TimeoutExpired:
        return 124, "Tiempo agotado; la sesión puede seguir en segundo plano: mira el estado en el panel."
    except OSError as e:
        return 1, f"No pude lanzar la acción ({type(e).__name__})."
    return r.returncode, ((r.stdout or "") + (r.stderr or "")).strip()[-2000:]


def ejecutar(accion, arg=None, runner=None):
    """Una acción a la vez (lock no bloqueante: doble clic → 409)."""
    if not _accion.acquire(blocking=False):
        raise ErrorPanel("Ya hay una acción en curso; espera a que termine.", 409)
    try:
        rc, out = (runner or _runner_real)(comando_accion(accion, arg), 210 if accion == "entrar" else 130)
    finally:
        _accion.release()
    return {"ok": rc == 0 and not out.startswith("No pude"), "salida": out}


# ---------- página móvil (misma API, sin Desktop) ----------
def pagina_movil():
    with open(os.path.join(AQUI, "movil.html"), encoding="utf-8") as f:
        return f.read()


# ---------- router (solo si hay FastAPI: los tests no lo necesitan) ----------
try:
    from fastapi import APIRouter, HTTPException
    from fastapi.responses import HTMLResponse
except ImportError:  # pragma: no cover
    router = None
else:
    router = APIRouter()

    def _http(fn, *a, **k):
        try:
            return fn(*a, **k)
        except ErrorPanel as e:
            raise HTTPException(status_code=e.codigo, detail=str(e))

    @router.get("/estado")
    def ruta_estado(reunion: str = "", desde: int = 0):
        return _http(estado_reunion, reunion or None, desde)

    @router.get("/agenda")
    def ruta_agenda(dias: int = 1):
        return _http(agenda_panel, dias)

    @router.post("/entrar")
    def ruta_entrar(body: dict):
        body = body if isinstance(body, dict) else {}
        destino = _http(validar_destino, body.get("enlace"), body.get("evento_id"))
        _cache_agenda["datos"] = None
        return _http(ejecutar, "entrar", destino)

    @router.post("/salir")
    def ruta_salir(body: dict | None = None):
        return _http(ejecutar, "salir")

    @router.get("/movil", response_class=HTMLResponse)
    def ruta_movil():
        return HTMLResponse(pagina_movil(), headers={"Cache-Control": "no-store"})

    @router.get("/descargar/plugin.js")
    def ruta_descargar():
        """La mitad de escritorio, para copiarla al PC donde corre Hermes Desktop (backend remoto)."""
        from fastapi.responses import Response
        with open(os.path.join(os.path.dirname(AQUI), "desktop", "plugin.js"), encoding="utf-8") as f:
            js = f.read()
        return Response(js, media_type="text/javascript; charset=utf-8",
                        headers={"Content-Disposition": 'attachment; filename="plugin.js"', "Cache-Control": "no-store"})
