# Archivo histórico S01

**Fecha de archivo:** 2026-12-21.

Este directorio conserva documentación histórica de ramas S01 que fueron cerradas y
eliminadas tras la consolidación en `main`. **No es documentación operativa:** puede
mencionar endpoints, tablas o decisiones ya sustituidas. La fuente vigente es `main` y
la trazabilidad de qué se conservó/descartó está en
[`docs/TEAM_CONTRIBUTIONS.md`](../../TEAM_CONTRIBUTIONS.md).

## Contenido

| Documento archivado | Rama de origen | Tag de código |
|---|---|---|
| `oauth/OAUTH_LOCAL_TEST_RUNBOOK.md` | `archive/oauth-do-per-cliente` | `archive/s01/2026-12-21/archive-oauth-do-per-cliente` |
| `oauth/OAUTH_SECURITY_PRE_GO.md` | `archive/oauth-do-per-cliente` | mismo tag |
| `oauth/DIGITALOCEAN_OAUTH_REVIEW.md` | `origin/feat/digitalocean-oauth` (PR #14) | `archive/s01/2026-12-21/origin-feat-digitalocean-oauth` |
| `mcp/B2B_ACTION_GATEWAY_CONTRACT.md` | `origin/feat/s01-mcp` (PR #6) | `archive/s01/2026-12-21/origin-feat-s01-mcp` |
| `mcp/DIGITALOCEAN_ACTION_GATEWAY_STAGING_RUNBOOK.md` | `origin/feat/s01-mcp` | mismo tag |
| `mcp/S01-EXTENSIONS-CLOSEOUT.md` | `origin/feat/s01-mcp` | mismo tag |
| `mcp/AVRIL-SWARMY-S01-MCP-HANDOFF.md` | `origin/feat/s01-mcp` | mismo tag |
| `mcp/evidence/trello-live-check-2026-12-11.txt` | `origin/feat/s01-mcp` | mismo tag |
| `legacy/SWARMY-S01-BACKEND.md` | `pr/10` (contenido idéntico en `alejandro/feat/swarmy-s01` y `kevin/prueba-s01-final`) | tag de la rama respectiva |
| `legacy/SWARMY-S01-DASHBOARD.md` | `pr/8` (idéntico en `kevin/feat/s01-dashboard` y `kevin/prueba-s01-final`) | tag de la rama respectiva |
| `legacy/SOPORTE_HARNESS_DASHBOARD.md` | `kevin/kevin-e2e-main` (versión con la nota corregida; `kevin/prueba-s01-final` tiene una variante anterior) | `archive/s01/2026-12-21/kevin-kevin-e2e-main` |

Los documentos de este directorio se extrajeron de las ramas antes de eliminarlas. El
código y la historia de todas las ramas no mergeadas se conservan como tags bajo
`archive/s01/2026-12-21/*`; las ramas ya mergeadas en `main` no necesitan tags.

## Contexto

La consolidación S01 se hizo por recuperación selectiva (no por merge literal) y está
documentada en `docs/TEAM_CONTRIBUTIONS.md`, `docs/KEVIN_S01_RECOVERY.md`,
`docs/SOPORTE_HARNESS_VALIDATION.md`, `docs/QA-MARKETING-VENICE-S01.md` y
`docs/PROSPECTING_AND_HERMES_INTEGRATION.md`. Los PRs #6–#10, #12, #13 y #14 se cerraron
como superseded.

La única rama activa del repositorio es `main`; `feat/avril-harness` se integró en `main` el 2026-12-21 y se eliminó.
