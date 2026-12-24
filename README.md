# Reuniones — plugin de Hermes Desktop para el meet-bot

Panel de **Reuniones** para Hermes Desktop: transcripción en vivo, avisos del vigía, resumen por temas, decisiones y tareas, estado de la sesión, agenda de la semana, historial con búsqueda y filtros (Meet, Zoom o con tareas) y botones para entrar o salir de una reunión.

## Qué necesita

Este paquete es solo la interfaz. Para funcionar necesita el **backend meet-bot** (paquete Python `meetbot`) en el servidor donde corre el dashboard de Hermes. Sin él, el backend del panel no arranca y dice qué falta. Si `meetbot` no está dos niveles por encima de `dashboard/`, define la variable de entorno `MEETBOT_REPO` con la carpeta que lo contiene.

## Estructura

| Ruta | Qué es |
|---|---|
| `plugin.yaml`, `__init__.py` | mitad de agente (vacía: no añade tools ni hooks) |
| `dashboard/manifest.json` | declara el backend (pestaña oculta en el dashboard web) |
| `dashboard/plugin_api.py` | backend en `/api/plugins/meetbot-reuniones/…`, detrás de la autenticación del gateway |
| `dashboard/index.js`, `dashboard/movil.html` | interfaz del dashboard y página de solo lectura para el celular |
| `desktop/plugin.js` | mitad de escritorio: panel lateral, página `/reuniones` (Agenda, En vivo, Historial) y comandos de paleta |

## Instalar en Hermes Desktop (con el backend ya activo en el servidor)

1. Abre este enlace (pégalo en la barra del navegador o en Win+R):

   `hermes://plugin-desktop/install?repo=Math-300/hermes-plugin-reuniones&force=1`

2. En el diálogo, pulsa **Install** (*Instalar*).
3. En **Capabilities → Plugins**, enciende el interruptor de escritorio de **Reuniones**. La primera vez queda apagado.

El enlace `plugin-desktop` instala solo la mitad de escritorio y no toca el servidor. Con el botón *Install from Git* también se intenta la mitad de agente: si el servidor ya la tiene, el diálogo termina en error aunque la de escritorio haya quedado instalada.

## Actualizar

Abre el mismo enlace y pulsa **Install**: `force=1` reemplaza la copia anterior. *Rescan* no descarga versiones nuevas de la mitad de escritorio cuando el backend es remoto.
