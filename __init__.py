"""Mitad de agente: guardia `pre_tool_call` de las sesiones que abre el panel (source='meetbot-panel'), que solo
pueden consultar. El resto del trabajo está en dashboard/plugin_api.py y desktop/plugin.js.

Corre en cada tool call de TODAS las sesiones: fuera del panel devuelve None y, tras la primera vez, sin tocar disco.
"""
import fnmatch
import logging
import os
import re
import sqlite3
import sys
import types
from pathlib import Path

ORIGEN = "meetbot-panel"
MAX_NIVELES = 20          # padres que se suben (hijos por compactación)
MAX_CACHE = 2048
# Nombres EXACTOS. tool_call solo envuelve: Hermes repite el hook con la herramienta real.
PERMITIDAS = frozenset(
    # sin web_extract: la URL que se pide puede llevar datos hacia fuera
    ["read_file", "search_files", "web_search", "session_search", "skill_view", "skills_list",
     "tool_search", "tool_describe", "tool_call"]
    + [f"mcp__meetbot__reunion_{n}" for n in ("agenda", "estado", "vivo", "ultimas", "desde", "buscar", "listar",
                                              "transcripcion", "resumen_base")]
    + [f"mcp__plataforma__{n}" for n in ("ver_cliente", "ver_proyecto", "ver_lead", "ver_documento", "ver_fuentes",
                                         "listar_clientes", "listar_proyectos", "listar_tareas", "listar_leads",
                                         "listar_documentos", "mis_tareas")])
RAICES = ("reuniones", "notes", "skills")      # bajo HERMES_HOME: lo único que se lee del disco
CARPETAS_SECRETAS = {".secrets", "secrets"}
ARCHIVOS_SECRETOS = (".env", "*.env", "auth.json", "credentials*", "*.pem", "*.key", "id_rsa*", "id_ed25519*")
BLOQUEO = ("Bloqueado: desde el panel solo se consulta. Si hay que crear una reunión, propón la tarjeta. "
           "No lo reintentes por otra vía.")
BLOQUEO_SECRETO = "Bloqueado: esa ruta es de secretos; desde el panel solo se consulta. No lo reintentes por otra vía."
BLOQUEO_RUTA = ("Bloqueado: desde el panel solo se lee dentro de las carpetas reuniones, notes y skills de Hermes. "
                "Indica en `path` una ruta completa de ahí (al buscar, una que exista). No lo reintentes por otra vía.")
SIN_VERIFICAR = ("Bloqueado: no pude verificar el origen de esta sesión (state.db no responde). "
                 "Reintenta en unos segundos; no uses otra vía.")

_cache = {}               # session_id -> ¿es del panel?


def _home():
    return os.environ.get("HERMES_HOME", "").strip() or os.path.expanduser("~/.hermes")


def _consultar(sid):
    """True/False según `source`, propio o de un padre; None si la sesión no tiene fila."""
    uri = Path(os.path.abspath(os.path.join(_home(), "state.db"))).as_uri() + "?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=1)
    try:
        actual = sid
        for _ in range(MAX_NIVELES + 1):
            fila = con.execute("SELECT source, parent_session_id FROM sessions WHERE id = ?", (actual,)).fetchone()
            if fila is None:
                return None if actual == sid else False
            if fila[0] == ORIGEN:
                return True
            actual = fila[1]
            if not actual:
                break
        return False
    finally:
        con.close()


def _es_panel(sid):
    """Con caché de síes y noes (nunca de 'sin fila'). Un reintento; si vuelve a fallar, lanza."""
    panel = _cache.get(sid)
    if panel is None:
        try:
            panel = _consultar(sid)
        except Exception:  # noqa: BLE001
            panel = _consultar(sid)
        if panel is not None:
            if len(_cache) >= MAX_CACHE:
                _cache.clear()
            _cache[sid] = panel
    return panel


def _es_secreta(texto):
    try:
        ruta = os.path.expanduser(os.path.expandvars(texto))
        for r in (ruta, os.path.realpath(ruta)):
            p = Path(r.lower())
            if CARPETAS_SECRETAS.intersection(p.parts) or any(fnmatch.fnmatch(p.name, x) for x in ARCHIVOS_SECRETOS):
                return True
    except (OSError, ValueError):     # ruta que no se puede resolver: no se lee
        return True
    return False


def _en_raices(ruta, debe_existir):
    """¿Ruta absoluta que, ya resuelta, cae dentro de una de las RAICES (también resueltas)?"""
    try:
        # sin expandir `~`: Hermes puede resolverlo a otro HOME y leer una ruta distinta de la revisada
        if not os.path.isabs(ruta) or (debe_existir and not os.path.exists(ruta)):
            return False
        real = Path(os.path.realpath(ruta))
        return any(real.is_relative_to(os.path.realpath(os.path.join(_home(), r))) for r in RAICES)
    except (OSError, TypeError, ValueError):
        return False


def guardia(tool_name, args, task_id=None, **kwargs):
    sid = kwargs.get("session_id")
    if not sid:
        return None
    try:
        if not _es_panel(sid):
            return None
        if tool_name not in PERMITIDAS:
            return {"action": "block", "message": BLOQUEO}
        if tool_name in ("read_file", "search_files"):
            a = args or {}
            # `pattern` es una ruta solo al buscar nombres de archivo; al buscar contenido es una regex
            omitir = () if a.get("target") in ("files", "find") else ("pattern",)
            if any(isinstance(v, str) and _es_secreta(v) for k, v in a.items() if k not in omitir):
                return {"action": "block", "message": BLOQUEO_SECRETO}
            # search_files con una ruta que no existe la parte por espacios o comas y busca en cada trozo
            if not _en_raices(a.get("path"), tool_name == "search_files"):
                return {"action": "block", "message": BLOQUEO_RUTA}
        return None
    except Exception:  # noqa: BLE001  (falla cerrado y sin lanzar)
        return {"action": "block", "message": SIN_VERIFICAR}


def register(ctx):
    ctx.register_hook("pre_tool_call", guardia)
    # Marca EN ESTE proceso: capacidades() del panel la lee para saber que la guardia está cargada aquí.
    try:
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "plugin.yaml"), encoding="utf-8") as f:
            version = re.search(r"^version:[ \t]*(\S+)", f.read(), re.M).group(1)
        sys.modules["_meetbot_guardia"] = types.SimpleNamespace(version=version)
    except Exception as e:  # noqa: BLE001  (sin marca la guardia sigue puesta)
        logging.getLogger(__name__).warning("meetbot: no pude leer la versión del plugin (%s)", type(e).__name__)
