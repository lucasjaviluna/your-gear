# Guía de distribución, actualización y rollback

## Estado y requisitos

Candidato privado 0.1.0-rc.1; no publicado. No se concede licencia de distribución a terceros (UNLICENSED, private:true). No ejecutar npm publish, ni instalar por nombre desde un registro público: podría resolver un paquete ajeno. Solo usar un tarball local confiable, con autorización. Para builds de candidato: Git, Node.js 22.19.0 (referencia CI), npm 10/11 y acceso al registro/cache aprobado de dependencias. La CLI requiere Node >=22.19.0; npm 12 no honra shrinkwrap y queda fuera del contrato de candidato. No se requieren credenciales de modelo para build, verificación ni smoke.

## Preparar y verificar

Desde un checkout limpio y revisado del commit deseado:

```sh
node --version
npm --version
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
npm test
npm run pack:check
npm run test:release
npm run release:pack
npm run release:check -- release-artifacts/0.1.0-rc.1
```

El candidato se genera dos veces desde staging fresco; comparar bytes en mismo host/toolchain. El resultado es:

```text
release-artifacts/0.1.0-rc.1/
  your-gear-0.1.0-rc.1.tgz
  release.json
  licenses.json
```

Conservar los tres juntos; release.json no es firma, verificar procedencia y obtener hash por un canal independiente confiable. La salida de CI no distribuye automáticamente. Ejemplos de comprobación manual del hash:

```powershell
Get-FileHash .\release-artifacts\0.1.0-rc.1\your-gear-0.1.0-rc.1.tgz -Algorithm SHA256
```

```sh
# Linux
sha256sum release-artifacts/0.1.0-rc.1/your-gear-0.1.0-rc.1.tgz
# macOS
shasum -a 256 release-artifacts/0.1.0-rc.1/your-gear-0.1.0-rc.1.tgz
```

No sobrescribir un directorio existente. Revisar y retirar manualmente solo el candidato incompleto si el build falla; cambiar versión al generar un candidato distinto que deba distribuirse. No incluir release-artifacts en Git.

## Instalar (previa autorización)

Preferir prefijo npm del usuario, sin sudo ni permisos de administrador. Comprobar npm prefix -g y que PATH apunte al binario correcto. Para evitar modificar instalación global, usar proyecto temporal con npm init -y y npm install --ignore-scripts --omit=dev --save-exact RUTA_ABSOLUTA_AL_TARBALL; ejecutar npx --no-install your-gear --version (no permitir descargas de paquetes ajenos). Si se opta por instalación global:

```sh
npm install -g --ignore-scripts --omit=dev ./release-artifacts/0.1.0-rc.1/your-gear-0.1.0-rc.1.tgz
your-gear --version
your-gear --help
your-gear setup --preview
your-gear doctor
your-gear tui --preview
```

Si falla una dependencia que necesita script de instalación, revisar versión y riesgo antes de habilitarlo; no quitar --ignore-scripts indiscriminadamente. El smoke usa instalación local, no prueba el PATH global de cada máquina.

Ejecutar Pi y /login → OpenAI → Sign in with ChatGPT para suscripción, si corresponde. Your Gear no administra tokens OAuth. Confirmar con auth status, models o doctor --models; estos consultan Pi, no equivalen a inferencia exitosa. Probar un prompt simple en un workspace descartable autorizado; TUI requiere terminal compatible. API de pago solo con modo explícito y key en entorno; no pegar claves en config, diagnósticos o issues.

## Actualizar / volver atrás

1. Detener CLI/TUI y procesos asociados, revisar workspace status; si hay cleanup incierto no limpiar locks a ciegas. Conservar tarball/manifest anterior y nuevo verificados; consultar changelog, formatos y guía del proveedor.
2. Respaldar preferencias, políticas, journal, telemetría y sesiones que corresponda con permisos restringidos (datos potencialmente sensibles); separar backup de Pi/YTK/RAG según su propia documentación. No copiar credenciales sin necesidad. Evitar respaldo de base activa; validar restauración de backup en entorno aislado.
3. Instalar el tarball nuevo con el mismo modo/prefijo elegido. Confirmar versión, doctor, config show, tui --preview y lectura de workflows/telemetry report; hacer prueba descartable y verificar política.
4. Ante falla, detener ejecución; reinstalar el tarball anterior confiable con npm install y los mismos flags. Confirmar versión y funcionamiento. Restaurar datos únicamente si hace falta y si se confirmó compatibilidad/formato; no restaurar estados o permisos automáticamente. No es rollback de cambios de código ni de efectos remotos. No usar npm uninstall como borrado de datos.
5. Si persisten errores, revisar paths de binarios (Get-Command your-gear en PowerShell o command -v your-gear en shell), Node/npm, doctor, locks y versión del paquete. Conservar evidencias mínimas; no compartir logs crudos, prompts, IDs sensibles o claves.

## Ensayo automatizado de actualización

El CI Linux usa el checkout histórico pre-10.A. Para repetir, preparar un segundo checkout del commit 1fe48d9df3b3c27c0f97cc33ab23ca2943916ea5 en otra carpeta (no dentro del candidato), npm ci --ignore-scripts, npm run build, npm pack --ignore-scripts. Luego desde el candidato:

```sh
npm run release:upgrade-check -- /ruta/al/baseline/your-gear-0.0.0.tgz release-artifacts/0.1.0-rc.1
```

Ensayo crea HOME/USERPROFILE y proyecto temporales, instala baseline → candidato → baseline y verifica preferencias y traza previa con hashes. No modifica instalación global, no llama a modelo ni prueba bases remotas. La versión no incluye migración de schema; verificar manualmente instalaciones globales y plataformas reales antes de aprobar release. La aceptación, firma/procedencia avanzada, auditoría de licencias y seguridad y canal de distribución corporativo quedan para los siguientes incrementos.

## Referencias

- [npm package.json (private/UNLICENSED)](https://docs.npmjs.com/cli/v10/configuring-npm/package-json/)
- [npm shrinkwrap v10](https://docs.npmjs.com/cli/v10/commands/npm-shrinkwrap/)
- [Cambios de npm](https://docs.npmjs.com/cli/using-npm/changelog/)
- [Hito 10](../milestones/milestone-10.md)
