# 9.D.5.G — Component Manager: aceptación integral

Estado histórico: F integrado mediante PR #90, CI verde (47746450803), merge 53cd73563f770b6c54d027066c9244ec18dfd650. Contrato nativo YTK revisado en a2f5d263d7370c5f251348c1bf2168186f2a3030. G automatizado integrado #91 (CI 47752242459 verde); el CI de #94 también tuvo éxito en los tres jobs native-component. Confianza y piloto humano siguen pendientes; exigir nuevamente los tres jobs del candidato exacto. Esta guía no acredita pilotos ejecutados.

## 1. Evidencia automática (sin confianza de producción)

El job Installed Component Manager with native YTK de CI hace checkout por SHA de YTK, compila el helper de release Go y empaqueta dos versiones de fixture (0.0.901 y 0.0.902) del MISMO código. Genera una clave Ed25519 descartable en memoria, no usa secretos de distribución, verifica manifests y archivos con el verificador de Gear e instala el tarball npm de Gear en un perfil temporal. El transporte de descarga es una fixture local, no acceso remoto. Las llamadas a servicios internos instalados reciben pins explícitos de prueba; la CLI y TUI reales conservan el deny de producción. El proceso MCP y SQLite son reales, no mocks.

Matriz obligatoria: Linux x64, Windows x64 y macOS arm64; el job rechaza targets no soportados. Versiones de fixture no son releases históricos ni prueban migración entre dos esquemas diferentes. No se publican artefactos/keys ni se usan cuentas de modelos.

Evidencia: referencia al run completo para el commit exacto de Gear, los tres jobs PASS, versiones y SHA exactos, fases PASS y JSON final con productionAcceptance:false. No aceptar si un target fue cancelado o no ejecutado. Los resultados sintéticos anteriores siguen exigidos: firma/archivo alterados, errores de instalación, cancelación, gates, scope, composición de prompt/toolset por ruta, optional/required failure, locks, cambios de registro, shared DB, recuperación y conservación de datos.

## 2. Preparar confianza de distribución (revisión humana)

- Confirmar con responsable de YTK la clave pública Ed25519 de distribución (32 bytes), su huella SHA-256 y vigencia/revocación por canal independiente de los assets descargados. No enviar ni almacenar clave privada en Gear.
- Confirmar que el workflow de YTK tiene secret y variable pública configurados bajo la política de firma; NO generar una clave nueva por cada release. La publicación de un tag real es una decisión separada del responsable.
- Elegir versiones semánticas nuevas que incluyan standalone init, storage-doctor, storage-backup y storage-migrate-copy, con código y CI revisados. Para validar update/rollback se necesitan al menos dos versiones aprobadas. Para declarar migración entre esquemas diferentes se exige una pareja real de esquemas y preservación de contenido, no solo dos etiquetas.
- Descargar las cinco piezas por target desde el release publicado, verificar firma y archivo contra raíz independiente, extraer estrictamente y obtener SHA-256 del ejecutable. Registrar versión, OS/arch, commit/tag, hash de archivo, hash de binario, fingerprint de clave, compatibilidad de schema/protocol y contratos nativos. Revisión humana separada de la salida del workflow; no aprobar un recibo local como raíz de confianza.
- PR de promoción en Gear con pins de distribución/binario por plataforma y rutas migrationFrom revisadas; elegir catálogo candidato correspondiente. Verificar onboarding y Doctor con la versión aprobada; no habilitar un target no validado. No permitir pins configurados por env, workspace o assets.
- Generar el candidato Gear destinado al piloto después del CI exacto de 9.D.8–9.D.9 integrado #94 y promoción de pins. Registrar SHA, versión y hash del paquete exacto; no usar checkout de desarrollo para dar PASS al recorrido instalado.

## 3. Piloto humano desde ejecutable instalado

Usar perfil limpio, proyecto de prueba realista, memoria desechable sin datos personales, terminal normal y VS Code según matriz de 9.D.9. No ejecutar comandos de mantenimiento aislados como sustituto del recorrido. Abrir Gear y navegar Config / Settings / Agent Memory. En cada paso anotar PASS, FAIL o BLOCKED, motivo y referencia protegida EV-n. Las pruebas pueden comenzar en build focalizado, pero repetir sobre candidato final.

| ID | Interacción | Criterio |
| --- | --- | --- |
| G01 | Abrir sin memoria ni credenciales de YTK; ejecutar tarea directa y tarea con plan | No se instala ni inicia YTK, rutas sin memoria funcionan. |
| G02 | Instalar YTK desde onboarding/Settings, rechazar primero y después aceptar | Rechazo sin efecto; firma y binario verificados; instalación no registra ni arranca MCP. Repetir instalación no reemplaza slot. |
| G03 | Registrar DB nueva, luego probar reuse con ID/área previos y probe | Scope exacto, no configuración de otros hosts, no DB inesperada; aprobación separada. |
| G04 | Guardar nota técnica y checkpoint en tareas reales, volver a abrir y recuperar | Persisten sesión/referencia exacta, contexto solo con consentimiento. Otro workspace/proyecto/área no recupera dato ajeno. |
| G05 | Suspender workspace, luego globalmente; reactivar | Misma DB/registro y memoria histórica; global deny prevalece, no se inicia proveedor suspendido ni se agrega prompt/toolset de memoria. |
| G06 | Tareas directas, plan, task y SDD con/sin memoria; aceptar/rechazar bootstrap/checkpoints | Clasificador/toolsets mantienen aislamiento; ofertas y prompts efectivos respetan política y gates; captura no automática. |
| G07 | Inducir proveedor no disponible con memoria opcional/obligatoria | Opcional degrada explícitamente; obligatorio bloquea sin ejecutar efectos no autorizados. Recuperar sin replay incierto. |
| G08 | Backup con memoria de prueba y restauración a copia nueva | Contenido preservado, DB original y registro intactos; comprobar falta de base original con copia desechable, nunca mover DB de producción. |
| G09 | Check updates, update y rollback de binario | Metadata firmada aprobada, backup, doctors, gate, versión y misma base preservadas; intento de destino no aprobado bloqueado. |
| G10 | Migrate-copy y migrate-activate con dos versiones permitidas | Nueva DB, contenido verificado, original/backup conservados; detener escritores y comprobar bloqueo de sidecars/cambios y referencias compartidas. Repetir con estado fresco. |
| G11 | Crear memoria posterior a actualización y recuperar snapshot histórico | Nueva base activa refleja snapshot seleccionado; escrituras posteriores siguen en original y backup de seguridad; confirmación explícita y registro de intención. |
| G12 | Detach, reattach, intentar retirar binario referenciado y después retirar sin referencias | Registro por workspace, política/DB preservadas; reattach exacto aprobado; retiro no borra datos ni afecta otra instalación. |
| G13 | Interrumpir/rechazar en gates de instalación, registro y cutover | No reemplazar archivos ni reejecutar automáticamente; comparar intención before/after con registro real; conservar copias inciertas. |
| G14 | Reiniciar Gear tras cada cambio relevante | Estado efectivo y fuentes correctas, uso normal desde TUI, ningún secreto visible. |

Repetir G01–G14 en cada plataforma soportada. Las pruebas de fallo que requieren manipular archivos o procesos deben usar exclusivamente fixtures desechables. Si falta un release, modelo, contrato, firma o capacidad, marcar BLOCKED con razón; no reemplazarla por un mock y marcar PASS.

## 4. Registro de evidencia

Por cada ejecución: commit y hash Gear, versión/hash YTK, fingerprint, OS/arquitectura/terminal, fecha, identificador anónimo del proyecto, selección de memoria/área no sensible, caso Gxx, resultado, duración y observaciones. Para tareas comparar modelo por rol, tokens reportados/desconocidos, tiempos, gates y resultado funcional con/sin memoria, con/sin SDD. Guardar evidencia privada y solo referenciar EV-n en readiness; no adjuntar prompts, credenciales, bases, paths privados ni logs brutos.

Readiness separa:
- component-native-fixture (automated): job multiplataforma del mismo candidato.
- ytk-release-trust (review): revisión independiente de releases y pins.
- component-manager-pilot (pilot): G01–G14 sobre candidato instalado en los tres targets.
- ytk-recovery y demás requisitos anteriores: conservan su alcance.

G queda abierto hasta CI, promoción y piloto PASS. No existe permiso de distribución automática; la decisión final del readiness sigue siendo humana.

## Evidencia de promoción v0.1.14 — primera versión

El titular proporcionó directamente la clave pública Ed25519 `46c0ef6d2611cb5200bd048a5e3a495a7758eddc14c38b30989f1bfce50d3d3a` el 9/12/2026. SHA-256 de sus 32 bytes decodificados: `9719f27be374283cbf64ab1c7d9ea0a0d17d95c1ed2993c9c88f71261c13b772`; coincide con la nota del release v0.1.14 (commit fuente declarado dc40ebedac01053cde72c1f02df408ba23222a57). No se tomó la clave de los assets. La aprobación de la raíz no constituye aprobación del binario.

Nuevo job **Published YTK 0.1.14 evidence** ejecuta el verificador y el instalador de Gear sobre los artefactos publicados por HTTPS, con la raíz confirmada. En los tres targets se verifica firma, hash de archivo, extracción, hash de binario, rechazo/instalación y no overwrite, init/storage-doctor/registro, MCP real con datos sintéticos, aislamiento, suspensión, reactivación, backup/restore y reuse. Al completar, imprime `YTK_RELEASE_EVIDENCE` con los hashes y fases. No se publica ni se autoaprueba. No usa clave privada, credenciales de modelos ni datos reales.

**Pendiente:** obtener CI verde del commit exacto y revisar los tres registros antes de incorporar hashes al catálogo y a los pins nativos en otro PR. No se pudo descargar directamente desde el entorno de revisión (sin acceso de red); por ello no se inventan hashes ni se activa instalación ahora. Una sola versión no acredita update/rollback ni migración entre esquemas; mantener esas transiciones bloqueadas. Tras promoción, convertir las pruebas que esperan catálogo vacío en pruebas explícitas de fail-closed con pin ausente/inválido, conservar fixtures independientes y revalidar TUI/Doctor y candidato instalado.
