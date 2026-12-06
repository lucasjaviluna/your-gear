# Hito 10 — Production Readiness

## Objetivo y estado

Consolidar Your Gear como herramienta instalable y mantenible por cada desarrollador, con seguridad, recuperación, observabilidad y soporte comprobados. Se continúa por decisión expresa tras PR #59 integrado, CI #143 (47469270955) verde. Esto no cierra los pilotos de Hitos 3–9. Un candidato es un artefacto de ensayo, no una autorización para distribuir/publicar ni declaración de producción.

| Incremento | Entrega | Estado |
|---|---|---|
| 10.A.1 | Versionado, licencias, changelog | Integrado; CI verde |
| 10.A.2 | Packaging npm, distribución controlada, builds reproducibles | Integrado; CI verde |
| 10.A.3 | Instalación, actualización, migraciones y rollback | Integrado; CI verde, piloto pendiente |
| 10.A.4 | Guía de instalación, configuración y operación | Integrado; CI verde |
| 10.B.1 | Auditoría de seguridad y modelo de amenazas | Integrado; aceptación pendiente |
| 10.B.2 | Aislamiento, permisos y concurrencia | Integrado; aceptación pendiente |
| 10.B.3 | Protección de datos, credenciales y retención | Integrado; aceptación pendiente |
| 10.B.4 | Compatibilidad, dependencias y vulnerabilidades | Integrado; aceptación pendiente |
| 10.C.1 | E2E y aceptación de funcionalidades de hitos previos | Entrega en revisión; evidencia real pendiente |
| 10.C.2 | Rendimiento, recursos y estrés | Entrega en revisión; evidencia real pendiente |
| 10.C.3 | Piloto con desarrolladores, plataformas, modelos y conectores reales | Entrega en revisión; evidencia real pendiente |
| 10.C.4 | Soporte, mantenimiento y decisión de release | Entrega en revisión; evidencia real pendiente |

## 10.A — Distribution & Release Management

### 10.A.1 Versionado y licencia

- Primer candidato local 0.1.0-rc.1 (SemVer prerelease), reemplaza baseline 0.0.0 en package.json/lockfile; CLI --version usa el mismo manifiesto. No reutilizar un identificador para bytes publicados diferentes; incrementar rc al cambiar un candidato ya distribuido. Los builds de desarrollo/PR no constituyen releases.
- CHANGELOG.md registra cambios relevantes y límites. NOTICE.md registra estado de distribución y dependencias; no se adopta MIT, Apache ni otra licencia sin decisión del titular. private:true y UNLICENSED mantienen publicación bloqueada; no se presupone que GitHub sea privado. Revisar autorización de distribución, obligaciones de dependencias y avisos antes de entrega a terceros.
- No crear tags, releases GitHub, publicar npm, distribuir artefactos CI ni configurar credenciales de registro en este incremento. El canal actual es tarball npm local para pruebas autorizadas. Un futuro registro privado exige decisión de scope/nombre/registro, licencia, acceso y release.

### 10.A.2 Candidato reproducible e integridad

```mermaid
flowchart LR
  G["Checkout limpio + lock"] --> A["Build A en staging nuevo"]
  G --> B["Build B en staging nuevo"]
  A --> P["npm pack sin scripts"]
  B --> Q["npm pack sin scripts"]
  P --> H["Comparar SHA-256"]
  Q --> H
  H --> R["Tarball + release.json + licenses.json"]
  R --> V["Verificación local"]
  V --> I["Instalación aislada / piloto"]
```

- Node 22.19.0 como referencia CI; npm 10/11 para el candidato, por contrato de npm-shrinkwrap (npm 12 lo elimina). npm ci --ignore-scripts para preparar checkout. release:pack requiere Git y árbol limpio; usa TSC local y dos salidas nuevas, no dist anterior. Copia únicamente manifiesto, README, CHANGELOG, NOTICE y Markdown de docs versionado con nombre permitido. npm pack --ignore-scripts en cada staging y valida archivos permitidos. npm-shrinkwrap generado desde package-lock v3 solo en staging; las dependencias directas siguen fijadas. No incluir node_modules, datos locales, .env, credenciales, fixtures o registros.
- Comparar SHA-256 de tarballs de dos builds independientes en el mismo host/toolchain; si difieren, no crear candidato. No garantiza reproducibilidad bit a bit entre plataformas, versiones npm/Node ni instalaciones de dependencias opcionales nativas. npm 10/11 debe respetar shrinkwrap; no asumir npm 12 ni instalación offline. Dependencias se descargan de registros aprobados o cache, bajo responsabilidad del operador. npm pack habitual sigue disponible para desarrollo, no equivale al candidato verificable.
- Salida release-artifacts/VERSION (ignorada en Git) contiene tarball, licenses.json (declaraciones de lockfile, también dev/optional y missing, revisión pendiente) y release.json (SHA-256, tamaño, source commit, lock hash, toolchain/plataforma y alcance de comparación). El directorio debe ser nuevo, no sobrescribir; ante fallo parcial descartar manualmente solo ese directorio tras revisar. release:check comprueba nombres exactos, archivos regulares, tamaños/hashes; no verifica firma, cadena de confianza, que el código sea seguro, ni autoriza instalación. Comparar hashes/manifest con una fuente confiable independiente antes de instalar. No se firman candidatos ni se distribuyen desde CI.
- Job CI Linux adicional compila y verifica dos candidatos; las pruebas del paquete npm habitual siguen en matriz Linux/Windows/macOS. CI no sube tarballs ni publica. La evidencia de build es el log, no un canal de distribución.

### 10.A.3 Actualización, compatibilidad de datos y rollback

- Ensayo release:upgrade-check utiliza el tarball real de baseline 0.0.0 (commit 1fe48d9df3b3c27c0f97cc33ab23ca2943916ea5) y candidato verificado. Instala ambos mediante npm en workspace temporal con espacios, HOME/USERPROFILE aislado, sin scripts, sin inferencia. Verifica versión/binario/help/TUI preview/config, genera traza de baseline por error de configuración temprano, compara hashes de preferencias/flags y telemetría y su lectura tras actualización y reversión. CI Linux ejecuta el ensayo; validación global y en terminales Windows/macOS pendiente. No usar el usuario real para ensayar.
- En 0.1.0-rc.1 no se introduce ningún schema nuevo de persistencia ni migración automática. No convertir rollback de binario en rollback de cambios del repositorio, memoria remota, credenciales Pi o tareas. No prometer que futuros formatos sean retrocompatibles. Antes de actualizar, detener instancias, confirmar locks/cleanup, conservar tarball anterior confiable y respaldo de datos del usuario/proyecto fuera del workspace, con ACL apropiadas. Revisar versiones y schemas antes de restaurar. No borrar locks activos ni restaurar automáticamente journal o estados remotos.
- La prueba automatizada cubre archivos de configuración/telemetría del fixture; no prueba restauración de sesiones Pi, bases YTK/RAG ni todas las variantes de journal. Esos escenarios se registran para 10.C.1/3. Política futura: migraciones explícitas, versionadas y respaldadas, no silenciosas, con ensayo de compatibilidad y procedimiento de reversión antes de aprobar cada release.

### 10.A.4 Guía

[Guía de release e instalación](../operations/release.md): build local, verificar candidato, instalación en prefijo de usuario/checkout aislado, upgrade y rollback, diagnóstico, datos y compatibilidad. README enlaza la guía. Cinco tests de contrato adicionales; CI y pruebas reales pendientes en el PR. No elegir licencia, registro corporativo ni publicación sin aprobación.

## 10.B — Security & Hardening (integrado)

- B.1: inventario de activos/flujos/trust boundaries, amenazas y bypass por prompt injection, symlink/TOCTOU, shell, procesos/SDK y conectores, ejecución local confiable vs código no confiable; pruebas negativas y riesgos residuales priorizados. No afirmar sandbox OS si no existe.
- B.2: revisar límites, política de paths, scopes MCP, secretos, grants humanos, concurrencia y recuperación; corregir bypass reproducible con pruebas. Evaluar aislamiento OS con evidencia y compatibilidad; no ampliar permisos.
- B.3: matriz de datos (local/proveedor/terceros), default deny, almacenamiento/retención, permisos y limpieza, logs/error y export; auditoría de filtraciones con fixtures sintéticos. No cambiar auth de Pi ni enviar datos reales sin decisión.
- B.4: inventario de licencias y dependencias, npm audit y revisión de avisos fechada, actualización pinneada con CI/rollback, plataformas/Node/npm y dependencias opcionales. No equiparar ausencia de alertas a seguridad.

Entrega B: [modelo de amenazas, evidencia, matriz de datos, dependencias y controles](../operations/security-review.md). PR #60 integrado y CI 47522035736 verde en main. Los nuevos controles y tests no certifican sandbox ni cierran riesgos residuales. PR #61 integrado, CI de PR 47550835877 exitoso; auditoría externa de advisories y piloto pendientes.

## 10.C — Validation & Production Readiness

**Dependencia aprobada 2026-12-05:** [Hito 9.D — Configuration & Developer Onboarding](milestone-9.md#9d--configuration--developer-onboarding-plan-aprobado-pendiente) pendiente de implementación. Completarlo antes del candidato para el piloto integral de preproducción; la aceptación real de 9.D se realiza sobre ese candidato y bloquea la decisión de producción (10.C.4). No invalida pruebas focalizadas ni evidencia histórica. En 9.D.9 actualizar matriz, guía de preproducción y checklist ejecutable; la anotación documental no equivale a un nuevo gate automatizado.

- C.1: matriz de evidencias de Hitos 0–9, cerrar A7/3.E.4.C y pilotos de task, auto, SDD, YTK, RAG lab, recovery, presupuesto, observabilidad y TUI. Separar fixture automatizado de modelo/conector real y validar fallos/cancelación. Registrar escenarios bloqueados por proveedor/credenciales/datos, no inventar aceptación. RAG productivo requiere su backend y auth reales; el laboratorio no los sustituye.
- C.2: baseline de latencia/CPU/RSS y límites de recursos, tamaños y cuotas, stress/concurrencia y larga sesión con cancelación; reproducibilidad de medición, umbrales acordados tras observar datos, no cifras ficticias.
- C.3: piloto opt-in con desarrolladores y workspaces descartables, Windows/Linux/macOS/VS Code, suscripción/credenciales autorizadas, conectores y Collector real; recopilar evidencia mínima sin prompts ni secretos. Usabilidad, instalación/update/rollback real, privacidad y recuperación. No lanzar a toda la organización por aprobar el CI.
- C.4: guía de soporte, triage, diagnóstico y recuperación, responsables, compatibilidad, changelog/seguridad, checklist release con decisión humana de licencia, registro y distribución. Gate de release explícito; CI verde necesario, no suficiente. Si hay bloqueo crítico o piloto no ejecutado, no declarar listo para producción.

### Entrega 10.C

[Validación y piloto](../operations/readiness.md) reúne la matriz de hitos, comandos, criterios, evidencia mínima y bloqueos. `npm run eval:readiness` mide y comprueba límites funcionales de contexto, gates, exclusión entre procesos, almacenamiento y sesión TUI sintética. `npm run test:readiness` verifica el checklist cerrado por defecto, y `npm run release:readiness -- --template` genera un registro vinculado al commit y versión. [Runbook de soporte](../operations/support.md) establece triage, recuperación y decisión de release. No ejecutar modelos, instalar conectores reales, elegir responsables/licencia ni distribuir automáticamente. Aceptación de 10.C y producción siguen pendientes hasta evidencia real.
