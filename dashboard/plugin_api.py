"""Backend del panel Reuniones (Hermes Desktop) → /api/plugins/meetbot-reuniones/…

Corre DENTRO del dashboard (detrás de su auth). Reglas:
- Lectura: solo la carpeta de reuniones del meet-bot (vía meetbot.mcp_servidor.resolver, que confina), id validado por regex.
- Handlers síncronos (`def`): FastAPI los corre en su threadpool, así la lectura de archivos y Calendar
  nunca bloquean el event loop del dashboard.
- Entrar/salir: las MISMAS funciones del MCP (mcp_servidor.conectar / salir) en un subproceso
  `systemd-run --scope` con timeout: el vigía que lanza `conectar` queda en su propio scope y no muere
  si se reinicia el dashboard, ni cuenta contra su MemoryHigh.
- Calendar: lectura, salvo crear un evento en dos pasos (revisar → crear con vale, meetbot.propuestas).
- Plataforma: solo escribe tareas, en dos pasos (revisar → crear con vale, meetbot.cierre).
  Nada se escribe en el chat de la reunión (el saludo lo pone la sesión al entrar).
"""
import hashlib
import importlib
import importlib.util
import json
import os
import re
import subprocess
import sys
import threading
import time
from datetime import date, datetime, timedelta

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

from meetbot import alertas, autoentrada, calendario, cierre, config, momento, propuestas  # noqa: E402
from meetbot import mcp_servidor as m  # noqa: E402
# fuente única de fecha, hora y emparejado evento <-> carpeta
from meetbot.momento import (RX_REUNION, _codigo, _dict, _edad, _estado_de, _evento_de, _inicio,  # noqa: E402
                             _marcar_sara, _propio, _reunion_en_curso, _reuniones_de, _viva, elegir)

PY = "/usr/bin/python3"
RX_EVENTO = re.compile(r"^[A-Za-z0-9_-]{1,200}$")
RX_VENTANA = re.compile(r"[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,99}")  # id que se inventa cada ventana del panel
RX_SESION = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}")  # id guardado de una sesión de Hermes
CAMPOS_MOMENTO = ("estado", "movida", "alargada", "cruza_con", "sara", "fin_fuente", "fin_real", "falta_min",
                  "rechazada")
CABECERA_MOMENTO = ("ahora_ms", "actuales", "proxima", "en_reunion", "vieja")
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
_cache_agenda = {}  # (desde, dias) -> (t, eventos)
TOPE_AGENDA = 32
_cache_fichas = {}  # ruta -> (firma, ficha del historial)
_cache_texto = {}  # ruta -> (firma, tamaño, líneas normalizadas), para buscar
TOPE_TEXTO = 8_000_000  # caracteres (+100 por línea) de transcripción en memoria
# ponytail: escaneo lineal; techo = las 200 reuniones más recientes (las anteriores no salen en historial ni
# búsqueda). Mejora: índice SQLite FTS.
TOPE_CARPETAS = 200
_cupo_busqueda = threading.BoundedSemaphore(2)  # búsquedas con texto a la vez; la tercera recibe 429
_candado_agenda = threading.Lock()
_candado_historial = threading.Lock()
_cache_siguiente = {}  # "s" -> (t, evento|None)
SIGUIENTE_S, SIGUIENTE_DIAS, SIGUIENTE_TRAMO = 300, 90, 15
_accion = threading.Lock()


class ErrorPanel(Exception):
    """Error con código HTTP sugerido."""

    def __init__(self, msg, codigo=400, detalle=None):
        super().__init__(msg)
        self.codigo = codigo
        self.detalle = detalle  # cuerpo del error cuando no basta el texto (cruces)


# ---------- puras ----------
def validar_reunion(reunion):
    if reunion in (None, ""):
        return None
    r = str(reunion).strip()
    if not RX_REUNION.match(r):
        raise ErrorPanel("Id de reunión no válido.")
    return r


def _entero(valor, nombre, minimo, maximo):
    try:
        v = int(valor)
    except (TypeError, ValueError):
        raise ErrorPanel(f"{nombre} debe ser un entero.")
    if v < minimo or v > maximo:
        raise ErrorPanel(f"{nombre} fuera de rango.")
    return v


def validar_desde(desde):
    return _entero(desde, "desde", 0, 10_000_000)


def validar_fecha(desde, hoy):
    """AAAA-MM-DD a no más de 370 días de hoy; vacío → hoy."""
    if desde in (None, ""):
        return hoy
    try:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(desde)):
            raise ValueError
        d = date.fromisoformat(desde)
    except ValueError:
        raise ErrorPanel("desde debe ser una fecha AAAA-MM-DD.")
    if abs((d - hoy).days) > 370:
        raise ErrorPanel("desde fuera de rango.")
    return d


def _hhmmss(iso):
    return iso[11:19] if isinstance(iso, str) else ""


def _leer_lineas(ruta):
    """leer_lineas del MCP, sin salirse de la carpeta; un JSON absurdamente anidado = archivo corrupto."""
    jsonl = os.path.lexists(os.path.join(ruta, "transcripcion.jsonl"))
    if not _propio(ruta, "transcripcion.jsonl" if jsonl else "transcripcion.txt"):
        return []
    try:
        return m.leer_lineas(ruta)
    except RecursionError:
        return []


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
    ls = _leer_lineas(ruta)
    if clave is not None:
        if len(_cache_lineas) > 8:
            _cache_lineas.clear()
        _cache_lineas[ruta] = (clave, ls)
    return ls


def avisos_de(ruta, k=60):
    out = []
    if not _propio(ruta, "avisos.jsonl"):
        return out
    try:
        with open(os.path.join(ruta, "avisos.jsonl"), encoding="utf-8", errors="replace") as f:
            for i, raw in enumerate(f):  # i = línea del archivo: estable porque solo se le añade
                try:
                    d = json.loads(raw)
                except (ValueError, RecursionError):
                    continue
                if isinstance(d, dict) and d.get("texto"):
                    tipo = str(d.get("tipo") or "")
                    out.append({"i": i, "hora": _hora_epoch(d.get("t")), "tipo": tipo,
                                "etiqueta": ETIQUETAS.get(tipo, tipo or "Aviso"),
                                "texto": str(d.get("texto"))[:800], "entregado": bool(d.get("entregado"))})
    except OSError:
        pass
    return out[-k:][::-1]  # más reciente primero


def _leer_resumen(ruta):
    """(hasta, cuerpo) de resumen.md."""
    if not _propio(ruta, "resumen.md"):
        return None, ""
    try:
        with open(os.path.join(ruta, "resumen.md"), encoding="utf-8", errors="replace") as f:
            txt = f.read(20000)
    except OSError:
        return None, ""
    primera, _, resto = txt.partition("\n")
    mh = m.RX_HASTA.match(primera)
    return (mh.group(1) if mh else None), (resto if mh else txt).strip()


def resumen_de(ruta):
    hasta, cuerpo = _leer_resumen(ruta)
    return {"hasta": hasta, "texto": cuerpo[:6000]}


def _sin_comentarios(s):
    """Quita los <!-- … --> cerrados en tiempo lineal (una regex con miles sin cerrar tarda segundos)."""
    partes, i = [], 0
    while True:
        a = s.find("<!--", i)
        b = s.find("-->", a + 4) if a >= 0 else -1
        if b < 0:
            return "".join(partes) + s[i:]
        partes.append(s[i:a])
        i = b + 3


# ---------- resumen.md → bloques ----------
BLOQUES = ("temas", "decisiones", "tareas", "preguntas", "pendientes", "lectura", "otros")
SECCIONES = (("tema", "temas"), ("decision", "decisiones"), ("compromiso", "tareas"), ("tarea", "tareas"),
             ("pregunta", "preguntas"), ("pendiente", "pendientes"), ("lectura", "lectura"),
             ("fechas y cifras", "otros"), ("cifras", "otros"))  # también en **negrita**, sin '#'
RX_VINETA = re.compile(r"^(?:[-*+•]|\d+[.)])\s+")
_HORA = r"\d{1,2}:\d{2}(?::\d{2})?"
# solo al FINAL de la viñeta: en medio es parte de la frase
RX_HORA = re.compile(rf"\(\s*({_HORA})(?:\s*(?:[-–—,/]|y|a)\s*{_HORA})*\s*\)(?=[\s.;,]*$)")
RX_SUFIJO = re.compile(r"\(\s*((?:responsable|fecha)\s*:(?:[^()]|\([^()]*\))*)\)", re.I)
_COSA = r"(?:decision(?:es)?|tareas?|compromisos?|preguntas?|pendientes?|temas?|novedades)(?: abiertas?)?"
RX_NADA = re.compile(  # la viñeta ENTERA dice que no hay nada ('Sin contrato no arranca' sí es un ítem)
    rf"[\s(_]*(?:(?:ningun[oa]?|nada|n/a)(?: {_COSA})?|sin {_COSA}|(?:(?:aun|todavia) )?no hay {_COSA})"
    r"(?:,? (?:por ahora|todavia|aun|hasta ahora|hasta el momento))*[\s.()_—–-]*")
NULOS = {"", "?", "-", "—", "–", "n/a", "null", "none", "ninguno", "ninguna", "desconocido", "sin definir",
         "no definido", "no definida", "por definir", "no dicho", "no dicha", "no se dijo", "no especificado",
         "no especificada", "sin fecha", "sin responsable", "no mencionado", "no mencionada", "por confirmar",
         "sin asignar", "nadie"}


def _limpio(s):
    """Sin énfasis markdown ni espacios sobrantes."""
    s = re.sub(r"\*\*|__|`|(?<![\w*])\*(?=\S)|(?<=\S)\*(?![\w*])", "", s)
    return re.sub(r"\s+([.,;])", r"\1", re.sub(r"\s+", " ", s)).strip(" \t;,—–")


def _sacar_hora(texto):
    h = RX_HORA.search(texto)
    return (_limpio(RX_HORA.sub("", texto)), h.group(1)) if h else (texto, None)


def _tarea(texto):
    datos = {"responsable": None, "fecha": None}
    for suf in RX_SUFIJO.findall(texto):
        clave = None
        for parte in re.split(r"(?:;|(?:[|,]|\s[-–—]|\sy\s)(?=\s*(?:responsable|fecha)\s*:))", suf):
            k, sep, v = parte.partition(":")
            if sep and k.strip().lower() in datos:
                clave = k.strip().lower()
                datos[clave] = v.strip(" \t,;|")
            elif clave:
                datos[clave] += "; " + parte.strip()
    datos = {k: None if v is None or m._sin_tildes(v).strip(" .") in NULOS else v for k, v in datos.items()}
    texto = _limpio(RX_SUFIJO.sub("", texto))
    sin_hora, hora = _sacar_hora(texto)  # el texto la conserva: puede ser la hora de la cita
    base = re.sub(r"[\W_]+", " ", m._sin_tildes(sin_hora)).strip()
    return {"id": hashlib.sha1(base.encode()).hexdigest()[:10], "texto": texto, **datos, "hora": hora}


def bloques_de(texto):
    """Parsea resumen.md (tolerante). Lo que no esté escrito queda en null: nunca se adivina."""
    out = {k: [] for k in BLOQUES}
    seccion, vistos = "otros", {}
    for cruda in _sin_comentarios(texto or "").splitlines():
        linea = cruda.strip()
        titulo = (re.match(r"#{1,6}(?:\s+(.*))?$", linea)
                  or re.fullmatch(r"(\*\*|__)((?:(?!\1).)+)\1:?", linea))
        if titulo:
            dicho = titulo.group(titulo.lastindex) if titulo.lastindex else ""
            nombre = re.sub(r"^[^a-z]+", "", m._sin_tildes(dicho)).strip(" *_:#")  # '1. Temas' → temas
            conocida = next((v for k, v in SECCIONES if nombre.startswith(k)), None)
            if conocida or linea.startswith("#"):
                seccion = conocida or "otros"
                continue
        if linea.startswith("```") or re.fullmatch(r"[-*_=\s]*", linea):
            continue
        item = _limpio(re.sub(r"^\[[ xX]?\](?:\s+|$)", "", RX_VINETA.sub("", linea)))
        if not item or RX_NADA.fullmatch(m._sin_tildes(item)):
            continue
        if seccion == "tareas":
            t = _tarea(item)
            if t["texto"]:
                n = vistos[t["id"]] = vistos.get(t["id"], 0) + 1
                if n > 1:  # mismo texto: ordinal estable por orden de aparición
                    t["id"] += f"-{n}"
                out[seccion].append(t)
        elif seccion in ("temas", "decisiones", "preguntas"):
            item, hora = _sacar_hora(item)
            if item:
                out[seccion].append({"texto": item, "hora": hora})
        else:
            out[seccion].append({"texto": item})
    return out


# ---------- lectura tolerante de una carpeta ----------
def _plataforma(codigo):
    if re.fullmatch(r"[a-z]{3}-[a-z]{4}-[a-z]{3}", codigo, re.I):
        return "meet"
    return "zoom" if re.fullmatch(r"(?:zoom-)?\d{9,11}", codigo) else None


def _sano(x):
    """Un sustituto UTF-16 suelto (\\ud800 en un JSON) no se puede serializar en UTF-8: daría 500."""
    if isinstance(x, str):
        return x.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    if isinstance(x, dict):
        return {_sano(k): _sano(v) for k, v in x.items()}
    return [_sano(v) for v in x] if isinstance(x, list) else x


def _titulo(ev, codigo):
    t = str(ev.get("titulo") or "").strip()
    return t if t and t != "(sin título)" else f"Reunión {codigo}"


def _linea(i, d):
    return {"i": i, "hora": str(d.get("hora") or ""), "hablante": str(d.get("hablante") or "?"),
            "texto": str(d.get("texto") or "")}


def _hablantes(ls):
    return list(dict.fromkeys(str(d.get("hablante") or "?") for d in ls))


def _duraciones(e, ls, ini):
    """(texto como el del MCP, segundos|None)."""
    fin = m._fecha(e.get("actualizado"))
    ini = ini or (m._fecha(ls[0].get("t")) if ls else None)
    fin = fin or (m._fecha(ls[-1].get("t")) if ls else None)
    try:
        return m._duracion({**e, "escucha": {"desde": ini and ini.isoformat()}}, ls), max(0, int((fin - ini).total_seconds()))
    except TypeError:  # falta una fecha o se mezclan con y sin zona
        return "?", None


def estado_reunion(reunion=None, desde=0, base=None, ahora=None, lineas=None):
    """Todo lo que pinta el panel en una sola respuesta. `desde` = líneas que el cliente ya tiene;
    `lineas=0` = sin líneas (detalle del historial)."""
    reunion = validar_reunion(reunion)
    desde = validar_desde(desde)
    sin_lineas = lineas not in (None, "") and _entero(lineas, "lineas", 0, 0) == 0
    base = m._base(base)
    ahora = ahora or datetime.now(calendario.BOGOTA)
    try:
        ruta, nombre = elegir(reunion, base, ahora)
    except m.ErrorReunion as e:
        return {"hay_reunion": False, "mensaje": str(e)}
    e = _estado_de(ruta)
    esc = e.get("escucha") or _dict(os.path.join(ruta, "escucha.json"))
    ctx = _dict(os.path.join(ruta, "contexto.json"))
    ev = _evento_de(ctx)
    ls = lineas_de(ruta)
    codigo = _codigo(e, nombre)
    ini_real = _inicio(e, nombre)
    inicio = ini_real and ini_real.isoformat(timespec="seconds")
    duracion, duracion_s = _duraciones(e, ls, ini_real)
    notas = ctx.get("notas") if isinstance(ctx.get("notas"), list) else []
    huecos = esc.get("huecos") if isinstance(esc.get("huecos"), list) else []
    total = len(ls)
    if desde > total:  # el archivo se reinició o es otra reunión: recarga completa
        desde = 0
    ini = max(desde, total - TOPE_PRIMERA) if desde == 0 else desde
    lote = [] if sin_lineas else ls[ini:ini + TOPE_LOTE]
    edad = _edad(e, ahora)
    est = e.get("estado") or "?"
    en_curso = _viva(e, ahora)
    vigia = m._pid_vivo(ruta) is not None
    return {
        "hay_reunion": True,
        "reunion": nombre,
        "en_curso": en_curso,
        "estado": {
            "codigo": codigo,
            "plataforma": _plataforma(codigo),
            "estado": est,
            "fecha": (inicio or nombre)[:10],
            "inicio_iso": inicio,
            "duracion_s": duracion_s,
            "desde": _hhmmss(e.get("desde")),
            "actualizado": _hhmmss(e.get("actualizado")),
            "edad_s": edad,
            "participantes": e.get("participantes"),
            "motivo_salida": e.get("motivo_salida"),
            "duracion": duracion,
            "escucha_activa": bool(esc.get("activa")),
            "escucha_conectada": bool(esc.get("conectado")),
            "latencia_p50_s": esc.get("latencia_p50_s"),
            "latencia_p95_s": esc.get("latencia_p95_s"),
            "huecos": len(huecos),
            "vigia": vigia,
        },
        "titulo": _titulo(ev, codigo),
        "evento": {"titulo": ev.get("titulo"), "hora": ev.get("hora"),
                   "fin": _hhmmss(str(ev.get("fin") or ""))[:5]} if ev else None,
        "notas": [{"hora": _hhmmss(str(x.get("t") or ""))[:5], "texto": str(x.get("texto", ""))[:500]}
                  for x in notas if isinstance(x, dict)],
        "avisos": avisos_de(ruta),
        "resumen": resumen_de(ruta),
        "bloques": bloques_de(_leer_resumen(ruta)[1]),
        "hablantes": _hablantes(ls),
        "total": total,
        "desde": ini,
        "lineas": [_linea(ini + k, d) for k, d in enumerate(lote)],
    }


def lineas_panel(reunion, desde=0, limite=500, base=None):
    """Tramo de la transcripción desde el principio (detalle del historial)."""
    reunion = validar_reunion(reunion)
    if reunion is None:
        raise ErrorPanel("Falta la reunión.")
    desde = validar_desde(desde)
    limite = _entero(limite, "limite", 1, 500)
    base = m._base(base)
    try:
        if reunion not in m._carpetas(base):
            raise m.ErrorReunion(f"No existe la reunión '{reunion}'.")
        ruta = m._confinar(base, reunion)
    except m.ErrorReunion as e:
        raise ErrorPanel(str(e), 404)
    ls = lineas_de(ruta)
    return {"reunion": reunion, "total": len(ls), "desde": desde,
            "lineas": [_linea(desde + k, d) for k, d in enumerate(ls[desde:desde + limite])]}


# ---------- historial y búsqueda ----------
FILTROS = {"": None, "meet": lambda r: r["plataforma"] == "meet", "zoom": lambda r: r["plataforma"] == "zoom",
           "tareas": lambda r: r["n_tareas"] > 0}
def _persona(a):
    """Nombre visible o la parte antes de la @: nunca un correo completo."""
    # recorte antes de las regex: un nombre enorme no puede costar segundos
    nombre = (re.sub(r"\s*<[^>]*>", "", str(a.get("displayName") or "")[:200]).strip()
              or str(a.get("email") or "")[:200])
    return re.sub(r"([^\s<>@,;]+)@[^\s<>,;]+", r"\1", nombre).strip()


def _personas(asistentes):
    """Nombres de los invitados, sin la cuenta del bot."""
    if not isinstance(asistentes, list):
        return []
    bot = config.EMAIL.lower()
    return [n for a in asistentes
            if isinstance(a, dict) and str(a.get("email") or "").lower() != bot and (n := _persona(a))]


def _firma(ruta):
    out = []
    for n in ("estado.json", "contexto.json", "transcripcion.jsonl", "transcripcion.txt", "resumen.md"):
        try:
            st = os.stat(os.path.join(ruta, n))
            out.append((st.st_size, st.st_mtime_ns))
        except OSError:
            out.append(None)
    return tuple(out)


def _ficha(ruta, nombre, ls):
    """Lo que no cambia mientras no cambien los archivos; `ls` = transcripción ya leída."""
    e = _estado_de(ruta)
    ev = _evento_de(_dict(os.path.join(ruta, "contexto.json")))
    b = bloques_de(_leer_resumen(ruta)[1])
    codigo = _codigo(e, nombre)
    titulo = _titulo(ev, codigo)
    ini_real = _inicio(e, nombre)
    inicio = ini_real.isoformat(timespec="seconds") if ini_real else ""
    duracion, duracion_s = _duraciones(e, ls, ini_real)
    hablantes = _hablantes(ls)
    hhmmss = nombre.rsplit("_", 1)[-1]
    hora = inicio[11:16] or (str(ls[0].get("hora") or "")[:5] if ls else "") or f"{hhmmss[:2]}:{hhmmss[2:4]}"
    fin = _hhmmss(e.get("actualizado"))[:5] or (str(ls[-1].get("hora") or "")[:5] if ls else "")
    corto = next(("; ".join(x["texto"] for x in b[k]) for k in
                  ("temas", "decisiones", "tareas", "lectura", "otros", "preguntas", "pendientes") if b[k]), "")
    items = [(x.get("hora"), " · ".join(v for v in (x["texto"], x.get("responsable"), x.get("fecha")) if v))
             for k in BLOQUES for x in b[k]]
    participantes = e.get("participantes")
    publica = {
        "reunion": nombre, "titulo": titulo, "codigo": codigo, "plataforma": _plataforma(codigo), "fecha": (inicio or nombre)[:10], "hora": hora,
        "fin": fin, "duracion": duracion, "duracion_s": duracion_s, "estado": str(e.get("estado") or "?"),
        "motivo_salida": e.get("motivo_salida"),
        "participantes": participantes if isinstance(participantes, int) else None,
        "hablantes": hablantes, "lineas": len(ls),
        "resumen_corto": corto if len(corto) <= 220 else corto[:219].rstrip() + "…",
        "n_decisiones": len(b["decisiones"]), "n_tareas": len(b["tareas"]),
    }
    personas = dict.fromkeys(hablantes + _personas(ev.get("asistentes")))
    fijos = [("titulo", None, titulo)] + [("persona", None, x) for x in personas] \
        + [("resumen", h, t) for h, t in items]
    return {"publica": publica, "actualizado": e.get("actualizado"),
            "fijos": [(d, h, t, m._sin_tildes(t)) for d, h, t in fijos]}


def _ficha_y_texto(ruta, nombre, buscar):
    """(ficha, líneas para buscar). Sin vaciar nunca la caché entera: cada escaneo recorre todas."""
    firma = _firma(ruta)
    ls = None
    c = _cache_fichas.get(ruta)
    if not c or c[0] != firma:
        ls = _leer_lineas(ruta)
        c = _cache_fichas[ruta] = (firma, _ficha(ruta, nombre, ls))
    if not buscar:
        return c[1], []
    t = _cache_texto.get(ruta)
    if t and t[0] == firma:
        return c[1], t[2]
    ls = _leer_lineas(ruta) if ls is None else ls
    texto = [("transcripcion", str(d.get("hora") or "") or None, x, m._sin_tildes(x))
             for d in ls for x in [str(d.get("texto") or "")]]
    tam = sum(len(x[2]) + 100 for x in texto)
    with _candado_historial:  # solo la cuenta del presupuesto, nunca la lectura
        _cache_texto.pop(ruta, None)
        if texto and tam + sum(v[1] for v in _cache_texto.values()) <= TOPE_TEXTO:  # lo que no cabe se relee
            _cache_texto[ruta] = (firma, tam, texto)
    return c[1], texto


def _fragmento(texto, norm, terminos, ancho=160):
    pos = min(i for t in terminos if (i := norm.find(t)) >= 0)
    ini = max(0, pos - 60)
    return ("…" if ini else "") + texto[ini:ini + ancho] + ("…" if len(texto) > ini + ancho else "")


def _escanear(base, terminos):
    """[(ruta, ficha, coincidencias)] más reciente primero. Sin candado mientras lee y busca."""
    halladas, vivas = [], set()
    for n in m._carpetas(base)[:TOPE_CARPETAS]:
        try:
            ruta = m._confinar(base, n)
            vivas.add(ruta)
            ficha, texto = _ficha_y_texto(ruta, n, bool(terminos))
        except Exception:  # una carpeta rota no tumba el historial
            continue
        hits = []
        if terminos:
            todo = ficha["fijos"] + texto
            if not all(any(t in x[3] for x in todo) for t in terminos):
                continue
            hits = [x for x in todo if any(t in x[3] for t in terminos)]
        halladas.append((ruta, ficha, hits))
    with _candado_historial:
        for cache in (_cache_fichas, _cache_texto):  # carpetas borradas (list: otro hilo puede estar añadiendo)
            for ruta in [r for r in list(cache) if r not in vivas]:
                cache.pop(ruta, None)
    return halladas


def historial_panel(q="", desde=0, limite=20, base=None, ahora=None, filtro=""):
    """Reuniones guardadas, más reciente primero. Con `q`: todas las palabras deben aparecer en la reunión."""
    desde = validar_desde(desde)
    limite = _entero(limite, "limite", 1, 50)
    if filtro not in FILTROS:
        raise ErrorPanel("filtro no válido (meet, zoom o tareas).")
    q = str(q or "")[:100].strip()
    terminos = m._sin_tildes(q).split()
    base = m._base(base)
    ahora = ahora or datetime.now(calendario.BOGOTA)
    if terminos and not _cupo_busqueda.acquire(blocking=False):
        raise ErrorPanel("Hay otras búsquedas en curso; inténtalo de nuevo en unos segundos.", 429)
    try:
        halladas = _escanear(base, terminos)
    finally:
        if terminos:
            _cupo_busqueda.release()
    if filtro:
        halladas = [h for h in halladas if FILTROS[filtro](h[1]["publica"])]
    reuniones = []
    for ruta, ficha, hits in halladas[desde:desde + limite]:
        r = dict(ficha["publica"])
        e = {"estado": r["estado"], "actualizado": ficha["actualizado"]}
        r["en_curso"] = _viva(e, ahora)
        if r["en_curso"]:
            r["fin"] = ""
        r["coincidencias"] = [{"donde": d, "hora": h, "texto": _fragmento(t, norm, terminos)}
                              for d, h, t, norm in hits[:3]]
        r["n_coincidencias"] = len(hits)
        reuniones.append(r)
    return {"ok": True, "total": len(halladas), "desde": desde, "q": q, "reuniones": reuniones}


# ---------- agenda ----------
def olvidar_agenda():
    with _candado_agenda:
        _cache_agenda.clear()
        _cache_siguiente.clear()


def _auto(vista, e):
    """`auto` de un evento del calendario o de una reunión de momento()."""
    if vista is None or e.get("todo_dia"):
        return None
    return vista.de(e.get("id"), e.get("recurringEventId") or e.get("serie_id"), e.get("inicio"), e.get("fin"),
                    e.get("enlace") or "")


def _evento_panel(e, ahora, sara=False, reunion=None, vista=None):
    fin = m._fecha(e.get("fin"))
    ini = m._fecha(e.get("inicio"))
    todo_dia = bool(e.get("todo_dia"))
    fecha = (e.get("inicio") or "")[:10]
    fecha_fin = (e.get("fin") or "")[:10] or fecha
    if todo_dia and fin and fecha_fin > fecha:  # el fin de Google es exclusivo
        fecha_fin = (fin - timedelta(days=1)).strftime("%Y-%m-%d")
    cronometrado = not todo_dia and ini and fin and ini.tzinfo and fin.tzinfo
    enlace = e.get("enlace") or ""
    return {"id": e.get("id", ""), "hora": e.get("hora") or "", "fin": (e.get("fin") or "")[11:16],
            "todo_dia": todo_dia, "titulo": e.get("titulo") or "(sin título)",
            "enlace": enlace, "asistentes": len(e.get("asistentes") or []),
            "terminado": fecha_fin < ahora.strftime("%Y-%m-%d") if todo_dia
            else bool(fin and fin.tzinfo and fin < ahora),
            "ahora": bool(ini and fin and ini.tzinfo and ini <= ahora <= fin),
            "fecha": fecha, "fecha_fin": fecha_fin,
            "minutos": int((fin - ini).total_seconds() // 60) if cronometrado else None,
            "personas": _personas(e.get("asistentes"))[:12], "sara_dentro": sara, "reunion": reunion,
            "serie": bool(e.get("recurringEventId") or e.get("serie_id")), "auto": _auto(vista, e)}


def _sumar_momento(eventos, mom, ahora, primero, ultimo, vista=None):
    """Los eventos con su estado, más las canceladas y las sesiones sin evento que caen en el rango pedido."""
    por_clave = {r["clave"]: r for r in mom.get("reuniones") or []}
    for e in eventos:
        r = por_clave.get(e["id"])
        e["momento"] = r and {k: r[k] for k in CAMPOS_MOMENTO}
    vistos = {e["id"] for e in eventos}
    nuevos = []
    for clave, r in por_clave.items():
        if clave in vistos or not (r["estado"] == "cancelada" or r["reunion"]):
            continue
        e = _evento_panel(r, ahora, r["sara"] == "dentro", r["reunion"], vista)
        if e["fecha"] > ultimo or e["fecha_fin"] < primero:
            continue
        e.update(id=clave, momento={k: r[k] for k in CAMPOS_MOMENTO},
                 ahora=r["estado"] in ("en_curso", "con_sara"), terminado=r["estado"] in ("terminada", "cancelada"))
        if r["estado"] == "cancelada":
            e["enlace"] = ""  # los paneles viejos no conocen `momento`: que no ofrezcan Entrar
        nuevos.append(e)
    if not nuevos:
        return eventos
    return sorted(eventos + nuevos, key=lambda e: (e["fecha"], "" if e["todo_dia"] else e["hora"]))


def agenda_panel(dias=1, http=None, ahora=None, env=None, cache_s=60, desde=None, base=None):
    """Eventos de `desde` (hoy) +dias-1 del calendario del usuario. SOLO lectura (calendario.eventos del MCP)."""
    try:
        dias = max(1, min(int(dias), 7))
    except (TypeError, ValueError):
        raise ErrorPanel("dias debe ser un entero (1-7).")
    ahora = (ahora or datetime.now(calendario.BOGOTA)).astimezone(calendario.BOGOTA)
    dia = validar_fecha(desde, ahora.date())
    cabecera = {"desde": dia.isoformat(), "dias": dias, "hoy": ahora.date().isoformat(),
                "ahora": ahora.strftime("%H:%M")}
    try:  # su propia caché de 60 s en disco, compartida con /alertas
        mom = momento.momento(base=base, http=http, ahora=ahora, env=env, cache_s=cache_s)
    except Exception:  # noqa: BLE001  (sin estado la agenda sigue como siempre)
        mom = {}
    cabecera.update((k, mom.get(k)) for k in CABECERA_MOMENTO)
    clave = (dia, dias)
    c = _cache_agenda.get(clave)
    if cache_s and c and time.monotonic() - c[0] < cache_s:
        evs = c[1]
    else:
        ini, fin = m._ventana(datetime(dia.year, dia.month, dia.day, tzinfo=calendario.BOGOTA), dias)
        try:
            evs = calendario.eventos(ini, fin, http=http, ahora=ahora, env=env)
        except calendario.ErrorCalendario as e:
            return {"ok": False, "error": "No pude leer el calendario: " + str(e), "eventos": [], **cabecera}
        if cache_s:
            with _candado_agenda:
                _cache_agenda.pop(clave, None)
                while len(_cache_agenda) >= TOPE_AGENDA:
                    del _cache_agenda[next(iter(_cache_agenda))]
                _cache_agenda[clave] = (time.monotonic(), evs)
    base = m._base(base)
    dentro = _marcar_sara(evs, _reunion_en_curso(base, ahora), ahora)
    vista = autoentrada.Vista(base, ahora)
    if vista.error:
        cabecera["auto_error"] = vista.error
    eventos = [_evento_panel(e, ahora, i in dentro, r, vista)
               for i, (e, r) in enumerate(zip(evs, _reuniones_de(evs, base)))]
    ultimo = (dia + timedelta(days=dias - 1)).isoformat()
    return {"ok": True, "eventos": _sumar_momento(eventos, mom, ahora, dia.isoformat(), ultimo, vista), **cabecera}


# ---------- momento y alertas (DEV-162) ----------
def _ahora(ahora):
    return (ahora or datetime.now(calendario.BOGOTA)).astimezone(calendario.BOGOTA)


def _ventana_valida(ventana):
    if not isinstance(ventana, str) or not RX_VENTANA.fullmatch(ventana):
        raise ErrorPanel("Id de ventana no válido.")
    return ventana


def momento_panel(base=None, http=None, ahora=None, env=None):
    base, ahora = m._base(base), _ahora(ahora)
    mom = momento.momento(base=base, http=http, ahora=ahora, env=env)
    vista = autoentrada.Vista(base, ahora)
    for r in mom["reuniones"]:
        r["auto"] = _auto(vista, r)
        r["serie"] = bool(r.pop("serie_id", None))
    if vista.error:
        mom["auto_error"] = vista.error
    return mom


def alertas_panel(ventana, base=None, http=None, ahora=None, env=None):
    """Sondeo del Desktop: deja el latido y dice si hay algo que tomar. Nunca lleva contenido."""
    _ventana_valida(ventana)
    base, ahora = m._base(base), _ahora(ahora)
    mom = momento_panel(base, http, ahora, env)
    pronto = any(r["estado"] in ("proxima", "por_empezar") and r["falta_min"] is not None and r["falta_min"] <= 15
                 and not r["rechazada"] for r in mom["reuniones"])
    return {"momento": {"ahora_ms": mom["ahora_ms"], "en_reunion": mom["en_reunion"]},
            "pendiente": bool(alertas.pendientes(mom, base, ahora)),
            "cada_s": 20 if mom["en_reunion"] or pronto else 60}


def tomar_panel(body, base=None, http=None, ahora=None, env=None):
    """{ventana} toma; {ventana, reintento: true} pide otra vez lo entregado si la respuesta se perdió."""
    extra = ("reintento",) if isinstance(body, dict) and "reintento" in body else ()
    ventana, *resto = _cuerpo(body, "ventana", *extra)
    _ventana_valida(ventana)
    reintento = resto[0] if resto else False
    if not isinstance(reintento, bool):
        raise ErrorPanel("reintento debe ser true o false.")
    base, ahora = m._base(base), _ahora(ahora)
    return alertas.tomar(base, ahora, ventana, momento_panel(base, http, ahora, env), reintento)


def prefs_panel(base=None):
    return alertas.prefs(m._base(base))


def guardar_prefs_panel(body, base=None, ahora=None):
    try:
        return alertas.guardar_prefs(m._base(base), body, ahora)
    except ValueError as e:
        raise ErrorPanel(str(e))


# ---------- entrada automática (DEV-163) ----------
def _releer(evento_id, http, ahora, env):
    try:
        return calendario.evento(evento_id, http=http, ahora=ahora, env=env)
    except (calendario.ErrorCalendario, OSError):
        raise ErrorPanel("No pude consultar el calendario; inténtalo de nuevo en un momento.", 502)


def _horas(ev):
    """(inicio, fin) con zona, o (None, None) si es de todo el día o no se entiende."""
    ini, fin = m._fecha(ev.get("inicio")), m._fecha(ev.get("fin"))
    ok = not ev.get("todo_dia") and ini and fin and ini.tzinfo and fin.tzinfo
    return (ini, fin) if ok else (None, None)


def _cruces_de(ev, ini, fin, http, ahora, env):
    try:
        evs = calendario.eventos(ini, fin, http=http, ahora=ahora, env=env)
    except (calendario.ErrorCalendario, OSError):
        return []
    out = []
    for e in evs:
        a, b = _horas(e)
        if a and e["id"] != ev["id"] and not e.get("rechazada") and a < fin and b > ini:
            out.append({"titulo": e["titulo"], "hora": e["hora"]})
    return out


def _marcas_ok(fn, *a, **k):
    try:
        return fn(*a, **k)
    except autoentrada.Corrupto as e:
        raise ErrorPanel(str(e), 503)
    except OSError:
        raise ErrorPanel("No pude guardar la marca en el servidor.", 500)


def auto_panel(body, base=None, http=None, ahora=None, env=None):
    """La única vía (con «Entra Sara» al crear) que pone una marca: un clic de Jheison."""
    evento_id, on, alcance = _cuerpo(body, "evento_id", "activa", "alcance")
    if not isinstance(evento_id, str) or not RX_EVENTO.fullmatch(evento_id):
        raise ErrorPanel("Id de evento no válido.")
    if not isinstance(on, bool):
        raise ErrorPanel("activa debe ser true o false.")
    if alcance not in ("instancia", "serie"):
        raise ErrorPanel("alcance debe ser instancia o serie.")
    base, ahora = m._base(base), _ahora(ahora)
    _marcas_ok(autoentrada.leer, base)
    en_sala = "Sara ya está entrando o dentro: usa Sacar a Sara."
    cruces = []
    if on:
        ev = _releer(evento_id, http, ahora, env)
        if ev is None:
            raise ErrorPanel("No encuentro ese evento en el calendario.", 404)
        if ev["cancelado"]:
            raise ErrorPanel("Ese evento está cancelado.", 409)
        ini, fin = _horas(ev)
        if not ini:
            raise ErrorPanel("Es un evento de todo el día: no hay hora a la que entrar.")
        if fin <= ahora:
            raise ErrorPanel("Esa reunión ya terminó.", 409)
        if not ev["enlace"]:
            raise ErrorPanel("El evento no tiene enlace de Meet o Zoom.")
        if alcance == "serie" and not ev.get("recurringEventId"):
            raise ErrorPanel("Ese evento no es parte de una serie.")
        _marcas_ok(autoentrada.marcar, base, ev, ahora, alcance)
        cruces = _cruces_de(ev, ini, fin, http, ahora, env)
    else:
        try:        # desactivar no exige que el evento exista
            ev, leido = calendario.evento(evento_id, http=http, ahora=ahora, env=env), True
        except (calendario.ErrorCalendario, OSError):
            ev, leido = None, False
    vista = _marcas_ok(autoentrada.Vista, base, ahora)
    marca = vista.marcas["instancias"].get(evento_id) or {}
    if not on and not leido and not marca and vista.marcas["series"]:
        # puede ser de una serie marcada y no hay de dónde saberlo: decir «listo» dejaría a Sara entrando
        raise ErrorPanel("No pude consultar el calendario y no sé si es de una serie marcada: no se quitó nada y "
                         "puede que siga marcada. Inténtalo de nuevo en un momento.", 502)
    serie = (ev or {}).get("recurringEventId") or marca.get("serie")
    con_hora = ev if ev and _horas(ev)[0] else marca
    actual = vista.de(evento_id, serie, con_hora["inicio"], con_hora["fin"], con_hora["enlace"]) if con_hora else None
    if not on:
        if actual and actual["estado"] in autoentrada.EN_SALA:
            raise ErrorPanel(en_sala, 409)
        try:
            hecho = _marcas_ok(autoentrada.desmarcar, base, evento_id, alcance, serie)
        except KeyError:        # instancia de serie sin registro propio: se guarda su excepción
            if not ev or not _horas(ev)[0]:
                raise ErrorPanel("No encuentro ese evento en el calendario.", 404)
            _marcas_ok(autoentrada.exceptuar, base, ev, ahora)
            hecho = _marcas_ok(autoentrada.desmarcar, base, evento_id, alcance, serie)
        if not hecho:
            raise ErrorPanel(en_sala, 409)
        actual = None
    olvidar_agenda()
    return {"ok": True, "auto": actual, "cruces": cruces}


def auto_revisar_panel(body, base=None, http=None, ahora=None, env=None):
    """Solo consulta, para la tarjeta del chat: qué reuniones hay hacia esa hora y qué se puede hacer."""
    fecha, hora = _cuerpo(body, "fecha", "hora")
    try:
        if not (isinstance(fecha, str) and isinstance(hora, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", fecha)
                and re.fullmatch(r"\d{2}:\d{2}", hora)):
            raise ValueError
        pedido = datetime.fromisoformat(f"{fecha}T{hora}:00").replace(tzinfo=calendario.BOGOTA)
    except ValueError:
        raise ErrorPanel("Envía fecha (AAAA-MM-DD) y hora (HH:MM).")
    base, ahora = m._base(base), _ahora(ahora)
    if abs((pedido.date() - ahora.date()).days) > 370:
        raise ErrorPanel("fecha fuera de rango.")
    dia = pedido.replace(hour=0, minute=0)
    try:
        evs = calendario.eventos(dia, dia + timedelta(days=1), http=http, ahora=ahora, env=env)
    except (calendario.ErrorCalendario, OSError):
        raise ErrorPanel("No pude consultar el calendario; inténtalo de nuevo en un momento.", 502)
    vista = autoentrada.Vista(base, ahora)
    if vista.error:
        raise ErrorPanel(vista.error, 503)
    out = []
    for e in evs:
        ini, fin = _horas(e)
        if not ini or ini.date() != pedido.date() \
                or abs((ini - pedido).total_seconds()) > calendario.TOLERANCIA_MIN * 60:
            continue
        auto = _auto(vista, e)
        pronto = ini - ahora <= timedelta(minutes=10)
        estado = auto and auto["estado"]
        motivo = "Sin enlace de Meet o Zoom." if not e["enlace"] else "Ya terminó." if fin <= ahora \
            else "Sara ya está entrando o dentro." if estado in autoentrada.EN_SALA \
            else "Ya está programada." if estado == "programada" and not pronto else None
        out.append({"id": e["id"], "titulo": e["titulo"], "fecha": e["inicio"][:10], "hora": e["hora"],
                    "fin": e["fin"][11:16], "puede": None if motivo else "entrar" if pronto else "programar",
                    "motivo": motivo, "auto": auto})
    return {"candidatas": out}


def _buscar_siguiente(http, ahora, env):
    ini = ahora
    tope = ahora + timedelta(days=SIGUIENTE_DIAS)
    while ini < tope:       # por tramos: 90 días de golpe pueden pasar del tope de páginas
        fin = min(ini + timedelta(days=SIGUIENTE_TRAMO), tope)
        for e in calendario.eventos(ini, fin, http=http, ahora=ahora, env=env):
            a, b = _horas(e)
            if a and b > ahora and not e.get("rechazada"):
                return e
        ini = fin
    return None


def siguiente_panel(base=None, http=None, ahora=None, env=None):
    base, ahora = m._base(base), _ahora(ahora)
    c = _cache_siguiente.get("s")
    if c and 0 <= ahora.timestamp() - c[0] < SIGUIENTE_S and (c[1] is None or _horas(c[1])[1] > ahora):
        ev = c[1]
    else:
        try:
            ev = _buscar_siguiente(http, ahora, env)
        except (calendario.ErrorCalendario, OSError):
            raise ErrorPanel("No pude consultar el calendario; inténtalo de nuevo en un momento.", 502)
        _cache_siguiente["s"] = (ahora.timestamp(), ev)
    if ev is None:
        return {"evento": None}
    dentro = _marcar_sara([ev], _reunion_en_curso(base, ahora), ahora)
    out = _evento_panel(ev, ahora, 0 in dentro, _reuniones_de([ev], base)[0], autoentrada.Vista(base, ahora))
    return {"evento": dict(out, momento=None)}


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


# ---------- crear evento (dos pasos) y capacidades ----------
def _propuesta(fn, *a, **k):
    try:
        return fn(*a, **k)
    except propuestas.ErrorPropuesta as e:
        raise ErrorPanel(str(e), e.codigo, {"mensaje": str(e), "cruces": e.cruces} if e.cruces else None)


def revisar_panel(body, http=None, ahora=None, env=None):
    return _propuesta(propuestas.revisar, body, http=http, ahora=ahora, env=env)


def crear_panel(body, http=None, ahora=None, env=None, base=None):
    """Del cuerpo solo cuentan el vale y acepta_cruce; cualquier otra clave se rechaza."""
    if not isinstance(body, dict) or set(body) - {"vale", "acepta_cruce"}:
        raise ErrorPanel("Para crear solo se envían vale y acepta_cruce.")
    try:
        r = _propuesta(propuestas.crear, body.get("vale"), body.get("acepta_cruce", False),
                       http=http, ahora=ahora, env=env)
    finally:
        olvidar_agenda()  # también si falló: pudo quedar creado
    if r.pop("entra_sara", False):      # la casilla de la propuesta que Jheison confirmó con este clic
        r.update(_marcar_creado(r, base, _ahora(ahora)))
    return r


def _marcar_creado(r, base, ahora):
    try:        # si repite el clic no se reinicia una marca que ya está
        base = m._base(base)
        autoentrada.marcar(base, r, ahora, solo_si_falta=True)
        return {"auto": autoentrada.Vista(base, ahora).de(r["id"], None, r["inicio"], r["fin"], r["enlace"])}
    except Exception:  # noqa: BLE001  (el evento ya existe: se dice, no se falla)
        return {"auto": None, "auto_error": "El evento quedó creado, pero no pude marcarlo para que Sara entre "
                                            "sola: actívalo desde la agenda."}


def version_plugin():
    try:
        with open(os.path.join(os.path.dirname(AQUI), "plugin.yaml"), encoding="utf-8") as f:
            v = re.search(r"^version:\s*(\S+)\s*$", f.read(), re.M)
    except OSError:
        return ""
    return v.group(1) if v else ""


def _modulo_guardia():
    """desktop-plugin/__init__.py (la mitad de agente): quién es del panel y qué reunión mira cada sesión."""
    nombre = "meetbot_reuniones_guardia_api"
    if nombre not in sys.modules:
        spec = importlib.util.spec_from_file_location(nombre, os.path.join(os.path.dirname(AQUI), "__init__.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        sys.modules[nombre] = mod
    return sys.modules[nombre]


def _sin_guardia(version, app=None):
    """None si el proceso que EJECUTA los turnos del chat tiene la guardia de esta versión; si no, el motivo.
    Con la retransmisión (`dashboard.sessions: gateway`) ese proceso es el gateway, no este. Ante la duda, motivo."""
    try:
        from hermes_cli.plugins import discover_plugins
        discover_plugins()  # idempotente; en modo legacy su register() deja la constancia de este proceso
        from gateway import status
        from hermes_cli import web_server_session_relay as relay
        from hermes_constants import get_hermes_home
        if app is None:
            en_gateway = not relay.desktop_pool_backend() and relay.sessions_mode() == "gateway"
        else:
            en_gateway = getattr(app.state, "session_relay", None) is not None
            if en_gateway != bool(relay._relay_wanted(app)):  # la configuración cambió desde el arranque
                return "gateway_sin_guardia"
        pid = status.get_running_pid(cleanup_stale=False) if en_gateway else os.getpid()
        if not pid:
            return "sin_gateway"
        ruta = os.path.join(str(get_hermes_home()), "reuniones", "_guardia", f"{int(pid)}.json")
        with open(ruta, encoding="utf-8") as f:
            c = json.load(f)
        inicio = status.get_process_start_time(pid)
        if inicio is None or c["pid"] != pid or c["inicio"] != inicio \
                or not set(_modulo_guardia().GANCHOS) <= set(c["ganchos"]):
            return "gateway_sin_guardia"
        return None if version and c["version"] == version else "version"
    except Exception:  # noqa: BLE001  (sin Hermes, sin archivo o ilegible: no hay chat)
        return "gateway_sin_guardia"


def capacidades(base=None, ahora=None, app=None):
    """`chat` y `contexto_servidor` solo si la guardia está donde corren los turnos (ver _sin_guardia)."""
    version = version_plugin()
    motivo = _sin_guardia(version, app)
    return {"version": version, "chat": motivo is None, "contexto_servidor": motivo is None, "chat_motivo": motivo,
            "crear_eventos": True, "ficha": True, "cierre": True,
            "momento": True, "alertas": True, "auto": True,
            "auto_activa": autoentrada.activa(m._base(base), _ahora(ahora)), "siguiente": True}


# ---------- contexto del chat (lo inyecta el gancho pre_llm_call) ----------
def chat_contexto_panel(body, base=None, http=None, ahora=None, env=None):
    """Guarda qué reunión mira una sesión del panel. Título, fecha y hora los pone el servidor."""
    sesion, rid = _cuerpo(body, "sesion", "reunion_id")
    if not isinstance(sesion, str) or not RX_SESION.fullmatch(sesion):
        raise ErrorPanel("Id de sesión no válido.")
    if rid is not None and not (isinstance(rid, str) and (
            RX_REUNION.fullmatch(rid) or (rid.startswith("ev:") and RX_EVENTO.fullmatch(rid[3:])))):
        raise ErrorPanel("Id de reunión no válido.")
    guardia = _modulo_guardia()
    try:
        del_panel = guardia._consultar(sesion)
    except Exception:  # noqa: BLE001
        raise ErrorPanel("No pude verificar la sesión; inténtalo de nuevo.", 503)
    if del_panel is False:  # None = aún sin fila: se registra antes de su primer turno
        raise ErrorPanel("Esa no es una sesión del chat del panel.", 404)
    datos = {"reunion_id": rid, "titulo": "", "fecha": "", "hora": ""}
    if rid and rid.startswith("ev:"):  # el gancho no usa la red: se deja aquí lo de eventos más lejanos
        try:
            ev = _evento_del_calendario(rid[3:], http=http, ahora=ahora, env=env)
            datos.update(titulo=str(ev.get("titulo") or "")[:200], fecha=str(ev.get("inicio") or "")[:10],
                         hora=str(ev.get("hora") or "")[:5])
        except ErrorPanel:
            pass
    try:
        guardia.guardar_contexto(m._base(base), sesion, datos, _ahora(ahora))
    except OSError:
        raise ErrorPanel("No pude guardar el contexto del chat.", 500)
    return {"ok": True}


# ---------- ficha del cliente y cierre (F3/F4) ----------
def _traducido(fn, *a, **k):
    """Errores de cierre, ficha y Plataforma (llevan .codigo) → ErrorPanel. Un 401/403 ajeno no es del panel."""
    try:
        return fn(*a, **k)
    except ErrorPanel:
        raise
    except ValueError:
        raise ErrorPanel("Petición no válida.")
    except Exception as e:  # noqa: BLE001
        if not hasattr(e, "codigo"):
            raise
        c = e.codigo
        raise ErrorPanel(str(e), c if type(c) is int and 400 <= c < 600 and c not in (401, 403) else 502)


def _cuerpo(body, *claves):
    """Exactamente esas claves, ni más ni menos."""
    if not isinstance(body, dict) or set(body) != set(claves):
        raise ErrorPanel("La petición debe llevar solo: " + ", ".join(claves) + ".")
    return [body[c] for c in claves]


def _modulo_ficha():
    try:
        return importlib.import_module("meetbot.ficha")  # perezoso: su falta no tumba el resto del panel
    except ImportError:
        raise ErrorPanel("La ficha no está disponible en este servidor.", 503)


def _evento_del_calendario(evento_id, http=None, ahora=None, env=None):
    """El evento lo pone el servidor, nunca el navegador: la caché de la agenda o, si no está, Calendar."""
    if not isinstance(evento_id, str) or not RX_EVENTO.fullmatch(evento_id):
        raise ErrorPanel("Id de evento no válido.")
    ahora = (ahora or datetime.now(calendario.BOGOTA)).astimezone(calendario.BOGOTA)
    with _candado_agenda:
        vistos = [e for t, evs in _cache_agenda.values() if time.monotonic() - t < 600 for e in evs]
    ev = next((e for e in vistos if e.get("id") == evento_id), None)
    if ev is None:
        try:
            evs = calendario.eventos(ahora - timedelta(days=7), ahora + timedelta(days=60), http=http, ahora=ahora,
                                     env=env)
        except (calendario.ErrorCalendario, OSError):
            raise ErrorPanel("No pude consultar el calendario; inténtalo de nuevo en un momento.", 502)
        ev = next((e for e in evs if e.get("id") == evento_id), None)
    if ev is None:
        raise ErrorPanel("No encuentro ese evento en el calendario.", 404)
    return ev


def ficha_panel(body, http=None, ahora=None, env=None):
    evento_id, = _cuerpo(body, "evento_id")
    mod = _modulo_ficha()
    ev = _evento_del_calendario(evento_id, http=http, ahora=ahora, env=env)
    return _traducido(mod.ficha, ev)


def ficha_elegir_panel(body, http=None, ahora=None, env=None):
    evento_id, slug = _cuerpo(body, "evento_id", "slug")
    if slug is not None and not (isinstance(slug, str) and m.RX_SLUG.fullmatch(slug)):
        raise ErrorPanel("Slug de cliente no válido.")
    mod = _modulo_ficha()
    ev = _evento_del_calendario(evento_id, http=http, ahora=ahora, env=env)
    r = _traducido(mod.elegir, ev["id"], slug, serie=ev.get("recurringEventId"))
    return {"ok": True} if r is None else r


def _terminada(reunion, base=None, ahora=None):
    """(id, base, bloques del resumen) de una reunión que ya terminó."""
    if not isinstance(reunion, str) or not RX_REUNION.fullmatch(reunion):
        raise ErrorPanel("Id de reunión no válido.")
    base = m._base(base)
    try:
        ruta = elegir(reunion, base, ahora)[0]
    except m.ErrorReunion:
        raise ErrorPanel("No existe esa reunión.", 404)
    if _viva(_estado_de(ruta), ahora or datetime.now(calendario.BOGOTA)):
        raise ErrorPanel("La reunión sigue en curso: el cierre se hace cuando termine.", 409)
    return reunion, base, bloques_de(_leer_resumen(ruta)[1])


def cierre_panel(reunion, base=None, ahora=None):
    reunion, base, bloques = _terminada(reunion, base, ahora)
    return _traducido(cierre.cierre, reunion, bloques, base=base)


def cierre_guardar_panel(body, base=None, ahora=None):
    reunion, version, cambios = _cuerpo(body, "reunion", "version", "cambios")
    reunion, base, bloques = _terminada(reunion, base, ahora)
    return _traducido(cierre.guardar, reunion, version, cambios, bloques, base=base)


def cierre_proyectos_panel(api=None):
    return _traducido(cierre.proyectos, api=api)


def tareas_revisar_panel(body, api=None, base=None, ahora=None):
    reunion, version, proyecto_id, ids = _cuerpo(body, "reunion", "version", "proyecto_id", "ids")
    reunion, base, bloques = _terminada(reunion, base, ahora)
    return _traducido(cierre.revisar_tareas, reunion, version, proyecto_id, ids, bloques, api=api, base=base,
                      ahora=ahora)


def tareas_crear_panel(body, api=None, ahora=None):
    vale, = _cuerpo(body, "vale")
    return _traducido(cierre.crear_tareas, vale, api=api, ahora=ahora)


# ---------- página móvil (misma API, sin Desktop) ----------
def pagina_movil():
    with open(os.path.join(AQUI, "movil.html"), encoding="utf-8") as f:
        return f.read()


# ---------- router (solo si hay FastAPI: los tests no lo necesitan) ----------
try:
    from fastapi import APIRouter, HTTPException, Request
    from fastapi.responses import HTMLResponse
except ImportError:  # pragma: no cover
    router = None
else:
    router = APIRouter()

    def _http(fn, *a, **k):
        try:
            return _sano(fn(*a, **k))  # único punto de saneado de la salida
        except ErrorPanel as e:
            raise HTTPException(status_code=e.codigo, detail=_sano(e.detalle) or str(e))

    @router.get("/estado")
    def ruta_estado(reunion: str = "", desde: int = 0, lineas: str = ""):
        return _http(estado_reunion, reunion or None, desde, lineas=lineas)

    @router.get("/agenda")
    def ruta_agenda(dias: str = "1", desde: str = ""):
        return _http(agenda_panel, dias, desde=desde)

    @router.get("/agenda/siguiente")
    def ruta_siguiente():
        return _http(siguiente_panel)

    @router.post("/auto")
    def ruta_auto(body: dict):
        return _http(auto_panel, body)

    @router.post("/auto/revisar")
    def ruta_auto_revisar(body: dict):
        return _http(auto_revisar_panel, body)

    @router.get("/momento")
    def ruta_momento():
        return _http(momento_panel)

    @router.get("/alertas")
    def ruta_alertas(ventana: str = ""):
        return _http(alertas_panel, ventana)

    @router.post("/alertas/tomar")
    def ruta_alertas_tomar(body: dict):
        return _http(tomar_panel, body)

    @router.get("/alertas/prefs")
    def ruta_prefs():
        return _http(prefs_panel)

    @router.post("/alertas/prefs")
    def ruta_prefs_guardar(body: dict):
        return _http(guardar_prefs_panel, body)

    @router.get("/lineas")
    def ruta_lineas(reunion: str = "", desde: str = "0", limite: str = "500"):
        return _http(lineas_panel, reunion, desde, limite)

    @router.get("/historial")
    def ruta_historial(q: str = "", desde: str = "0", limite: str = "20", filtro: str = ""):
        return _http(historial_panel, q, desde, limite, filtro=filtro)

    @router.post("/entrar")
    def ruta_entrar(body: dict):
        body = body if isinstance(body, dict) else {}
        destino = _http(validar_destino, body.get("enlace"), body.get("evento_id"))
        olvidar_agenda()
        return _http(ejecutar, "entrar", destino)

    @router.post("/salir")
    def ruta_salir(body: dict | None = None):
        olvidar_agenda()
        return _http(ejecutar, "salir")

    @router.post("/evento/revisar")
    def ruta_evento_revisar(body: dict):
        return _http(revisar_panel, body)

    @router.post("/evento/crear")
    def ruta_evento_crear(body: dict):
        return _http(crear_panel, body)

    @router.get("/capacidades")
    def ruta_capacidades(request: Request):
        return _http(capacidades, app=request.app)

    @router.post("/chat/contexto")
    def ruta_chat_contexto(body: dict):
        return _http(chat_contexto_panel, body)

    @router.post("/ficha")
    def ruta_ficha(body: dict):
        return _http(ficha_panel, body)

    @router.post("/ficha/elegir")
    def ruta_ficha_elegir(body: dict):
        return _http(ficha_elegir_panel, body)

    @router.get("/cierre")
    def ruta_cierre(reunion: str = ""):
        return _http(cierre_panel, reunion)

    @router.post("/cierre/guardar")
    def ruta_cierre_guardar(body: dict):
        return _http(cierre_guardar_panel, body)

    @router.get("/cierre/proyectos")
    def ruta_cierre_proyectos():
        return _http(cierre_proyectos_panel)

    @router.post("/cierre/tareas/revisar")
    def ruta_tareas_revisar(body: dict):
        return _http(tareas_revisar_panel, body)

    @router.post("/cierre/tareas/crear")
    def ruta_tareas_crear(body: dict):
        return _http(tareas_crear_panel, body)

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
