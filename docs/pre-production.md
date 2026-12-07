# Guía de preproducción — Your Gear

Objetivo: validar el producto instalado como lo usaría un desarrollador, no un conjunto de comandos aislados. El desarrollo de 9.D debe estar integrado y el CI del commit exacto verde antes de construir el candidato. No distribuir a producción ni declarar aceptación sin evidencia humana.

## Preparación del candidato

Responsable de release: desde main limpio, ejecutar el procedimiento de [release](operations/release.md), guardar versión, SHA del commit, hash del tarball y manifiesto, CI y procedencia. Instalar ese mismo tarball en prefijo de usuario/VM de prueba de cada OS; no enlazar el checkout ni reutilizar perfil de desarrollo. Utilizar cuenta de suscripción autorizada, login Pi externo o API explícitamente aprobada; nunca copiar tokens. Preparar dos proyectos desechables equivalentes y pruebas deterministas, fixtures OpenSpec y YTK aprobados según [aceptación de componentes](component-manager-acceptance.md). Las tareas se realizan abriendo el ejecutable `your-gear tui`, escribiendo solicitudes reales y navegando las vistas. Los comandos de preparación/instalación y diagnóstico avanzado no sustituyen el recorrido de uso.

Matriz mínima: Windows Terminal/PowerShell x64, Linux x64, macOS ARM64 y terminal integrada VS Code (registrar host). Propuesta: dos devs como mínimo, no participantes asignados. Registrar Node/npm, versión, OS, terminal, tamaño de pantalla y modelo por rol. Repetir con perfil limpio; no usar credenciales ni datos reales de negocio en evidencia.

## Recorrido C01–C12 de configuración

| Caso | Acciones desde ejecutable instalado | Criterio observado |
|---|---|---|
| C01 | Abrir perfil limpio, recorrer wizard; cancelar y reabrir | Sin mutación al rechazar, setup explícito, guía de login y doctor coherentes |
| C02 | Autenticación/modelos, elegir Pi o API con autorización; comprobar almacén OS | Sin token visible ni API fallback; modelo/rol y origen efectivos, fallo seguro |
| C03 | Settings Modelos: guardar en usuario y proyecto, reabrir, F8 heredar proyecto | Separación física, valor guardado y efectivo; override de entorno/proyecto/rol según schema |
| C04 | Cambiar límites, ventana retry, tokens y herencia; provocar valores inválidos | Gate, error accionable, sin replay ni mutación; deadline cooperativo y uso desconocido visible |
| C05 | Configurar telemetría, retención, cuota, ventana y apariencia; reabrir | Opt-in, guardado, fuente, colores NO_COLOR, defaults aplican solo a nueva TUI |
| C06 | Cambiar ruta inicial, usar Direct/Auto/Plan; seleccionar task/SDD explícitamente | Flags prevalecen; ninguna ruta concede permisos implícitos |
| C07 | General → portabilidad: exportar runtime/models, cambiar valores, preview e importar subconjunto | Archivo schema 1 sin secretos, preview no escribe, rechazo preserva, restaura solo seleccionado, null hereda |
| C08 | Intentar bundle inválido/oversize/enlace, campo excluido y cambio concurrente en fixture | Bloqueo sin sobrescribir ni ejecutar conectores; otro ámbito intacto |
| C09 | Agent Memory: ejecutar G01–G14 de guía YTK; suspender global/workspace, reactivar | Release real aprobado, DB preservada, cero nuevas llamadas deshabilitado, aislamiento y recuperación |
| C10 | MCP, RAG lab sintético, SDD: consultar elegibilidad/inventario, negar y aprobar acciones reales | Política no concede permisos, fallos y cleanup controlados; RAG productivo bloqueado |
| C11 | Historial y Métricas: consultar detalle, seleccionar ventana, exportar local, rechazar y aprobar OTLP de prueba | Datos reportados/desconocidos, consentimiento, sin prompts/credenciales en payload, no export accidental desde detalle |
| C12 | Teclado/resize/scroll, Ctrl+C, reabrir, actualización/rollback candidato y restaurar preferencias | Gates visibles, cancelación y cleanup, sin replay; datos/registro conservados, no confundir rollback binario con rollback de efectos |

Usar [matriz de configuración](configuration-acceptance.md) para cada campo y excepción. Marcar PASS/FAIL/BLOCKED/PENDING por plataforma. No atribuir una prueba simulada a una terminal real.

## Experimentos de uso real

Elegir historias acotadas que se puedan verificar (p. ej. agregar validación de entradas y tests a una biblioteca TS de fixture). Crear copias limpias equivalentes desde el mismo commit. Con el mismo modelo/rol y presupuesto, ejecutar cada variante al menos tres veces en orden alternado, sin reutilizar memoria salvo en la variante correspondiente. No mezclar tareas de distinta complejidad en un promedio.

| Variante | Recorrido |
|---|---|
| A | Direct/Auto sin SDD ni memoria, tarea real con verificación humana |
| B | Task con plan/aprobaciones y pruebas equivalentes, sin SDD ni memoria |
| C | SDD con OpenSpec explícito, requisitos/escenarios, plan, ejecución, tests y revisión final, sin memoria |
| D | Repetir B/C con memoria YTK aprobada y recall/checkpoints consentidos, comparar baseline |
| E | Tareas de recuperación: rechazo, cancelación, fallo recuperable, límite, reapertura desde Historial |

Para cada ejecución registrar tiempo de pared (incluye gates), tiempo activo si se dispone, tiempos de modelo y gates observados, intentos/reintentos, tokens reportados, uso desconocido/ausente, roles/modelos, herramientas/conectores, tests, criterios respaldados y resultado humano. Medir con la vista de sesión/inspector y Métricas de la instalación; exportar agregados localmente si se requiere. Registrar id de run/workflow en evidencia privada. Comparar medianas y rangos por variante en condiciones equivalentes; no imputar cero al uso desconocido, no inferir facturación de tokens, no mezclar ventanas superpuestas ni CPU/RSS de hijos con mediciones de Gear. Comparar tiempo, calidad, correcciones manuales y no regresión; SDD debe demostrar trazabilidad y revisión, no solo exit 0. Acordar umbrales con el responsable antes de decidir.

## Evidencia y decisión

Una fila por caso/variante y plataforma: candidato (versión, commit y hash); fecha UTC; OS/terminal; ID anónimo fixture; modelo/roles; configuración no sensible; pasos de UI; esperado; observado; PASS/FAIL/BLOCKED/PENDING; tiempos y uso; resultado de tests y revisión humana; referencia EV-n y responsable. Si falta modelo, release YTK, firma, collector, entorno o persona, marcar BLOCKED con razón. No adjuntar prompts, código propietario, bases reales, tokens, credenciales, rutas privadas, logs brutos. Conservar originales en almacenamiento protegido; redacción antes de compartir.

Completar [readiness](operations/readiness.md) usando el template generado para el commit exacto, incluyendo configuration-regression y configuration-onboarding-pilot y los requisitos de G. No dar PASS automático por CI. El gate local sigue hold mientras exista evidencia pendiente, fallo, bloqueo o falta de aprobación humana. No genera release ni otorga permiso de distribución.
