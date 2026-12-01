# 3.E.4.C — Trazabilidad de requisitos y ciclo de vida separado

## Alcance inicial

El módulo `src/openspec-requirement-verifier.ts` propone una capa pura para extraer Requirements y Scenarios de delta specs `ADDED`, `MODIFIED`, `REMOVED` y `RENAMED`, y asociar manualmente cada escenario con archivos y pruebas seleccionados. Los identificadores se derivan de ruta, tipo de delta y encabezados para mantener trazabilidad entre una revisión y otra sin confiar en el texto como instrucción.

La evaluación informa si el mapeo falta, si los archivos/tests no están seleccionados, si una prueba no produjo resultado o falló, o si las fuentes están disponibles para revisión humana. `ready-for-human-review` significa disponibilidad de evidencia únicamente: no afirma que el escenario se implemente, que la prueba sea pertinente, ni que cubra el requisito. La relevancia semántica, escenarios negativos, regresiones y cobertura necesitan revisión humana y evidencia observada. Ningún estado de esta API equivale a `accepted`.

La asociación escenario/evidencia se proporciona explícitamente; no se infiere con similitud textual ni se deriva del `isComplete` de OpenSpec. La futura integración deberá enlazarla con el plan/aprobación actual y con resultados del workflow del mismo intento. No importar aprobaciones ni resultados históricos. Presupuestos iniciales: hasta ocho specs, rutas dentro de `openspec/changes/<change>/specs/` y 8 KiB por spec, concordantes con la lectura acotada del Context Engine.

## Contrato que queda para integrar

La integración futura puede:

1. Parsear las specs delta ya revisadas y mostrar lista de Requirements/Scenarios antes de planificar.
2. Obtener del usuario una matriz explícita de escenarios a archivos y pruebas existentes, revisar su contenido y requerir consentimiento antes de divulgarla al modelo.
3. Al verificar, producir `ready-for-human-review` solo cuando las fuentes declaradas están presentes y las pruebas seleccionadas terminaron con código cero y salida completa; conservar la decisión del Verifier sobre criterios por separado.
4. Mostrar cobertura sin datos sensibles en el resumen y pedir aceptación humana del resultado observado.

La matriz no concede autorización de lectura/escritura, no amplía el scope de ejecución y no reemplaza el contrato `evidenceRequirements` del plan. No convertir texto OpenSpec en comandos de pruebas ejecutables.

## Sync y archive

Quedan fuera de este corte y deben evaluarse por separado con la versión fijada del CLI en copias descartables. Antes de una implementación, determinar exactamente qué archivos modifica cada comando y qué ocurre con cambios concurrentes, artefactos incompletos, archivo previo y repetición. Registrar hash/listado antes y después y revisar el diff completo. Diseñar gates propios por operación y cancelar por defecto; el consentimiento de ejecución o aceptación no autoriza sync/archive. No ejecutarlos automáticamente al completar un workflow y no asumir que son reversibles.

## Estado

El primer corte aislado se integró mediante PR #32 con una prueba automatizada de trazabilidad. Sigue sin integración en CLI ni ejecución o evaluación real de sync/archive. No declara completo 3.E.4.C ni el Hito 3.
