# Reuniones — plugin de Hermes Desktop para el meet-bot

Panel de **Reuniones** para Hermes Desktop: transcripción en vivo, avisos del vigía, resumen por temas, decisiones y tareas, estado de la sesión, agenda de la semana, historial con búsqueda y filtros (Meet, Zoom o con tareas), botones para entrar o salir de una reunión, entrada automática a las reuniones que marques, chat con Sara, propuestas para crear reuniones, ficha previa del cliente y cierre de la reunión con tareas a la Plataforma.

## Qué necesita

Este paquete es solo la interfaz. Para funcionar necesita el **backend meet-bot** (paquete Python `meetbot`) en el servidor donde corre el dashboard de Hermes. Sin él, el backend del panel no arranca y dice qué falta. Si `meetbot` no está dos niveles por encima de `dashboard/`, define la variable de entorno `MEETBOT_REPO` con la carpeta que lo contiene.

El **chat con Sara**, **crear reuniones**, la **ficha previa** y el **cierre** necesitan además el servidor actualizado a la v0.5.0 y su panel reiniciado: el chat, para cargar la guardia de solo consulta; crear reuniones, para cargar las rutas nuevas; la ficha y el cierre, para cargar sus rutas y módulos. Hasta entonces el panel nuevo muestra un aviso y el resto del panel sigue funcionando.

## Estructura

| Ruta | Qué es |
|---|---|
| `plugin.yaml`, `__init__.py` | mitad de agente: guardia `pre_tool_call` que limita el chat del panel a solo consulta y le da el contexto de la reunión (`pre_llm_call`); no añade tools |
| `dashboard/manifest.json` | declara el backend (pestaña oculta en el dashboard web) |
| `dashboard/plugin_api.py` | backend en `/api/plugins/meetbot-reuniones/…`, detrás de la autenticación del gateway; incluye `/capacidades`, `/evento/revisar`, `/evento/crear`, `/ficha`, `/ficha/elegir`, `/cierre`, `/cierre/guardar`, `/cierre/proyectos`, `/cierre/tareas/revisar`, `/cierre/tareas/crear`, `/momento`, `/alertas`, `/alertas/tomar`, `/alertas/prefs`, `/auto`, `/auto/revisar`, `/agenda/siguiente` y `/chat/contexto` |
| `dashboard/index.js`, `dashboard/movil.html` | interfaz del dashboard y página de solo lectura para el celular |
| `desktop/plugin.js` | mitad de escritorio: panel lateral, página `/reuniones` (Agenda, En vivo, Historial), comandos de paleta, chat con Sara, tarjetas para crear reuniones, ficha previa del cliente y cierre de la reunión |
| `docs/index.html` | página de actualización (GitHub Pages): abre el diálogo de instalación de Hermes |

## Chat con Sara y crear reuniones (v0.4.0)

- **Chat:** responde el perfil principal de Hermes (Sara, perfil `default`) por el gateway, en una sesión propia y oculta por reunión, separada del chat principal. La respuesta llega en streaming; el dictado aparece si Hermes Desktop lo ofrece y hay sugerencias según el momento (antes, en vivo, después).
- **Solo consulta:** una guardia del plugin (`pre_tool_call`) permite solo una lista de herramientas de consulta (reuniones, Plataforma, búsqueda web y lectura de skills) y leer archivos dentro de las carpetas de reuniones, notas y skills de Hermes. Lo demás se bloquea, igual que las rutas de secretos.
- **Crear reuniones:** Sara propone una tarjeta; nada se crea hasta pulsar **Confirmar y crear**. El servidor revisa la propuesta y entrega un vale de un solo uso que vence a los 10 minutos, avisa de cruces de horario y evita duplicados. Los correos de invitación están apagados por defecto. No edita ni borra eventos existentes.
- **Pruebas:** el chat se probó contra el gateway simulado del arnés y con pruebas unitarias; aún no se ha probado en Hermes Desktop real.

## Ficha previa y cierre (v0.5.0)

- **Ficha previa:** en las reuniones próximas, el panel muestra al cliente de la reunión con quién es, acuerdos, pendientes y qué lograr, y cada dato lleva su fuente (la Plataforma o una reunión anterior). Identifica al cliente por la elección guardada para ese evento o su serie, por la reunión anterior del mismo evento, o por el nombre completo de un solo cliente en el título; si hay duda, muestra los candidatos y pregunta antes de dar datos por hechos. Solo lee la Plataforma y las reuniones guardadas: no escribe en la Plataforma. Si una fuente falla, lo avisa en lugar de tomarlo por «no hay».
- **Cierre:** cuando la reunión terminó, el panel deja editar el resumen, las decisiones, las tareas y el seguimiento; todo se guarda en la carpeta de la reunión. Un cambio desde otra ventana se detecta al guardar para no pisar lo escrito.
- **Tareas a la Plataforma:** se eligen las tareas y el proyecto, se revisa y solo entonces se confirma; el servidor entrega un vale de un solo uso que vence a los 10 minutos. Antes de crear busca en la Plataforma la marca de la tarea para no duplicarla; si una tarea queda «sin confirmar», se espera un par de minutos y se vuelve a revisar y confirmar desde el panel, porque la nueva revisión busca primero. El responsable va escrito en la descripción y no se asigna en la Plataforma. Editar después una tarea ya creada no la cambia en la Plataforma.
- **Seguimiento:** es un borrador editable para copiar. El panel no envía mensajes ni correos.

## Estado real y alertas (v0.6.0)

- **Estado y reloj:** el servidor dice la hora y el estado de cada reunión (próxima, por empezar, en curso, con Sara, terminada, cancelada o movida) y la agenda avisa de cruces. No depende del reloj del PC.
- **Alertas sin abrir el panel:** 10 minutos antes (solo reuniones con enlace que no hayas rechazado), si Sara queda fuera, preguntas sin responder, contradicciones y resumen listo. Dentro de Hermes salen como aviso durante 60 segundos; fuera, como notificación del sistema. La primera consulta sale 5 segundos después de cargar.
- **Privacidad:** por si se está compartiendo pantalla, solo dicen «Sara tiene un aviso» durante una reunión, en el último minuto antes de que empiece otra, hasta 30 minutos después de una cuyo fin no está confirmado y cuando el calendario no está al día.
- **Sin repetidos:** cada hecho avisa una vez. Si hay varios a la vez se juntan, y el de 10 minutos antes va primero con su botón **Entrar**. Si la respuesta se pierde por la red, el panel la pide de nuevo una sola vez.
- **Silencios:** desde la campana, por una hora, por reunión, todo o por tipo de alerta. El aviso de 10 minutos antes que caiga en el silencio de una hora sale al terminar, si todavía sirve.
- Necesita el servidor actualizado a la v0.6.0 y su panel reiniciado. Las alertas aún no se han probado en Hermes Desktop real.

## Entrada automática y chat (v0.7.0)

- **Entrar ahora** entra en el momento, con confirmación. El interruptor **Entra Sara** la programa para la hora de la reunión.
- **Solo entra sola donde tú la marques** (con el interruptor, con la casilla al crear la reunión o con el botón de la tarjeta del chat). Que alguien invite a su cuenta no la hace entrar. En una serie marca solo esa fecha, salvo que elijas toda la serie.
- **Funciona con Hermes Desktop cerrado**, desde el servidor, si su temporizador está activado. Si no lo está, el panel lo dice en vez de prometer una hora. Relee el evento justo antes de entrar, reintenta con límite, no abandona otra reunión en curso y no vuelve a entrar si la sacaste.
- **Chat:** en pantalla ancha se abre a la derecha y se pliega a una pestaña; en angosta se escribe en el campo de abajo. Tu mensaje aparece al instante y el contexto de la reunión lo pone el servidor. «Entra a la de las 3» muestra una tarjeta: nada ocurre sin pulsar.
- **Versión a la vista**, aviso de una sola vez al actualizar y, sin reuniones próximas en la semana, la siguiente que haya.
- Necesita el servidor actualizado a la v0.7.0, con su panel **y su gateway** reiniciados. Mientras el gateway no se reinicie, el chat avisa que espera una recarga.
- **La entrada automática y el chat nuevo aún no se han probado en una reunión real ni en Hermes Desktop de Windows.** Se probaron con pruebas automáticas y datos ficticios.

## Instalar en Hermes Desktop (con el backend ya activo en el servidor)

1. Abre este enlace (pégalo en la barra del navegador o en Win+R):

   `hermes://plugin-desktop/install?repo=Math-300/hermes-plugin-reuniones&force=1`

2. En el diálogo, pulsa **Install** (*Instalar*).
3. En **Capabilities → Plugins**, enciende el interruptor de escritorio de **Reuniones**. La primera vez queda apagado.

El enlace `plugin-desktop` instala solo la mitad de escritorio y no toca el servidor. Con el botón *Install from Git* también se intenta la mitad de agente: si el servidor ya la tiene, el diálogo termina en error aunque la de escritorio haya quedado instalada.

## Actualizar

Desde la v0.3.1 el panel avisa cuando hay una versión más nueva en este repo. Pulsa **Actualizar**: se abre [la página de actualización](https://math-300.github.io/hermes-plugin-reuniones/) en el navegador, ahí **Abrir Hermes** y en el diálogo **Install**. Para saberlo, el panel lee `plugin.yaml` de este repo como mucho cada 6 horas (1 hora si falla) y no envía datos propios.

Para que el chat, la guardia de solo consulta, la entrada automática y las rutas de crear reuniones, ficha previa y cierre funcionen hay que actualizar también el servidor y reiniciar su panel y su gateway. Mientras falte, el panel nuevo muestra un aviso y el resto sigue funcionando.

A mano: abre el mismo enlace de arriba y pulsa **Install**; `force=1` reemplaza la copia anterior. *Rescan* no descarga versiones nuevas de la mitad de escritorio cuando el backend es remoto.
