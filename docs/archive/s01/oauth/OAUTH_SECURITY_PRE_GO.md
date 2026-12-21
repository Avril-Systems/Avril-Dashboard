# Pendientes de seguridad antes del GO comercial — OAuth Action Gateway

**Estado:** lista de bloqueo/cierre para producción. Nada de esto impide la prueba local en
dev; todo esto debe resolverse o aceptarse por escrito antes de un GO comercial.

Prioridad: **P0** = bloquea el GO · **P1** = resolver en el mismo ciclo · **P2** = deuda
controlada con responsable y fecha.

---

## P0 — bloqueantes

### 1. Endpoint por organización, no global
`DIGITALOCEAN_OAUTH_ENDPOINT_URL` es una variable global: si se define, todas las
organizaciones apuntan al mismo endpoint MCP. Con cuentas de DigitalOcean distintas falla
cerrado (404/403), pero con la misma cuenta dos organizaciones comparten datos del proveedor.
**Cierre:** eliminar la variable global y guardar el endpoint en la conexión (ya existe la
columna); documentar que cada organización debe usar su propio endpoint o `X-Actor-Id`.

### 2. Rotación de la clave de cifrado
No hay `encryptedVersion` en `oauthConnections`. Rotar `OAUTH_TOKEN_ENCRYPTION_KEY` deja
ilegibles todas las conexiones y obliga a reconectar a cada organización.
**Cierre:** añadir versión de cifrado, soportar dos claves durante la transición y documentar
el procedimiento de rotación.

### 3. Revocación remota garantizada
Si `POST /v1/oauth/revoke` falla, hoy se borra la fila local y se pierde el token: el
consentimiento remoto queda vivo y no se puede reintentar.
**Cierre:** conservar la conexión en estado `revocation_pending` con reintento y alerta; el
borrado definitivo solo tras confirmación (o decisión explícita del operador con registro).

### 4. Auditoría de conexión y desconexión
Hoy solo se guardan `createdBy`/`updatedBy` en la fila. No hay entrada en `auditLogs`.
**Cierre:** registrar en `auditLogs` quién conecta, reconecta, descubre y desconecta, con
organización, proveedor, cuenta/equipo y resultado (sin tokens).

### 5. Divulgación al usuario y tratamiento de datos
El consentimiento otorga a Avril acceso al Action Gateway de DigitalOcean; las tools procesan
datos en el proveedor. Falta texto de consentimiento y base legal.
**Cierre:** aviso en la UI antes de conectar (qué se accede, para qué, cómo se revoca) y
revisión de privacidad/DPA con DigitalOcean.

### 6. Alcance mínimo real
El scope solicitado es `action_gateway:execute`, que permite ejecutar herramientas del
endpoint. La defensa de Avril es read-only + política del endpoint.
**Cierre:** documentar el endpoint recomendado con política `deny` por defecto y allowlist de
tools; verificar que las tools de escritura nunca se registran (ya implementado) y que el
endpoint no las expone.

### 7. Monitoreo de fallos de renovación
Un refresh fallido deja la conexión en `error` hasta que alguien reconecta. No hay alerta.
**Cierre:** métrica/alerta por `lastError` y por antigüedad de `expiresAt`; panel operativo.

---

## P1 — mismo ciclo

### 8. Reintentos en estado `error`
Una conexión en `error` sigue intentando refresh en cada invocación. **Cierre:** bloquear
hasta reconexión o backoff con límite.

### 9. Endurecer `isSameOriginRequest`
Compara `Origin` con el origen de `req.url`; en dev `localhost` vs `127.0.0.1` dio 403 y
detrás de proxies con host interno podría rechazar inicios válidos. **Cierre:** comparar con
`Host`/`NEXT_PUBLIC_APP_URL` y cubrir con pruebas de proxy.

### 10. Rate limiting distribuido
El límite es un `Map` en memoria por instancia. **Cierre:** límite compartido (Redis/Convex)
para inicio, callback y descubrimiento.

### 11. Retención de states OAuth
Solo se limpian states vencidos al registrar uno nuevo. **Cierre:** tarea programada con
índice `by_expires_at` y límite por lote (ya existe el índice).

### 12. Prueba de seguridad del flujo OAuth
**Cierre:** revisión adversarial de PKCE/state/CSRF/open-redirect, replay de callback,
manipulación de cookie, y pruebas de carga del refresh concurrente.

### 13. Separación de clientes por entorno
Un solo `client_id` para dev y producción mezcla consentimientos. **Cierre:** clientes OAuth
distintos por entorno y callback exacto por entorno.

### 14. Custodia de secretos
`OAUTH_TOKEN_ENCRYPTION_KEY` debe vivir en el gestor de secretos del hosting y del worker, no
en `.env.local` de producción. **Cierre:** checklist de despliegue y rotación; prohibir la
clave en logs/CI.

---

## P2 — deuda controlada

- **`X-Actor-Id`** si se comparten endpoints entre organizaciones.
- **Estado `revoked` muerto** en el esquema: usarlo (P0-3) o eliminarlo.
- **Claves derivadas por dominio** (tokens vs cookie de state) en lugar de una sola clave.
- **Códigos de error de configuración** en el worker (`OAuthConfigError` → código propio).
- **Límite de intentos de conexión por organización**, no solo por IP.
- **Borrado de datos del proveedor** al desconectar (hoy solo se revoca el token).

---

## Runbooks necesarios antes del GO

1. Revocar todas las conexiones de una organización.
2. Rotar `OAUTH_TOKEN_ENCRYPTION_KEY` sin perder conexiones.
3. Rotar/eliminar un cliente OAuth (incluye `registration_access_token`).
4. Incidente: token comprometido → revocar, borrar conexión, auditar Runs.
5. Desactivar el proveedor completo (feature flag) sin desplegar.

---

## Criterio de GO

- Todos los P0 cerrados con evidencia.
- P1 cerrados o aceptados por el responsable de seguridad con fecha.
- Runbooks probados en staging.
- Flujo completo validado con consentimiento real y una tool read-only, con Run auditable.
