# VERIDIS Production Endermite

Endermite oficial de Producción Inteligente para el ecosistema VERIDIS (642 Studio).

Este servicio implementa el motor creativo completo (recetas + score + rider + optimizador), con persistencia PostgreSQL, integración por Event Bus (NATS/Redis), RBAC por fases y operación multiempresa.

## Tabla de Contenidos

1. [Estado del proyecto](#estado-del-proyecto)
2. [Objetivo funcional](#objetivo-funcional)
3. [Arquitectura técnica](#arquitectura-técnica)
4. [Pipeline creativo (fases)](#pipeline-creativo-fases)
5. [Motor de inteligencia interno](#motor-de-inteligencia-interno)
6. [Catálogo de recetas incluido](#catálogo-de-recetas-incluido)
7. [Contratos de API](#contratos-de-api)
8. [RBAC](#rbac)
9. [Event Bus](#event-bus)
10. [Integración con Avatar Digital](#integración-con-avatar-digital)
11. [Persistencia PostgreSQL](#persistencia-postgresql)
12. [Variables de entorno](#variables-de-entorno)
13. [Instalación y arranque](#instalación-y-arranque)
14. [Operación y observabilidad](#operación-y-observabilidad)
15. [Automatizaciones externas (n8n / Make)](#automatizaciones-externas-n8n--make)
16. [Mapa de código](#mapa-de-código)
17. [Limitaciones actuales y próximos pasos](#limitaciones-actuales-y-próximos-pasos)

## Estado del proyecto

Implementado y compilando (`npm run check` y `npm run build` OK):

- API `/production/*` compatible con Core.
- Persistencia SQL transaccional (sin in-memory).
- Registro oficial de módulo en `core.module_registry`.
- Pipeline creativo faseado y trazable.
- Outbox/Inbox para integración desacoplada.
- Drivers de bus: `noop`, `nats`, `redis`.

Nota de entorno local: si falla `npm run migrate` con `role "postgres" does not exist`, ajustar `.env` con credenciales reales de PostgreSQL.

## Objetivo funcional

Transformar inputs estratégicos de negocio en:

1. Variaciones de ideas basadas en recetas universales.
2. Guiones técnicos por escena.
3. RIDER de producción consolidado y versionado.
4. Plan de producción optimizado (escenas únicas, orden de grabación, cronograma).
5. Ciclo de aprendizaje para ajustar pesos del modelo de score.

## Arquitectura técnica

Stack:

- Runtime: Node.js + TypeScript
- API: Fastify
- DB: PostgreSQL
- Event Bus: NATS o Redis (según config)
- Persistencia de integración: Outbox/Inbox en DB

Capas:

1. Domain: reglas de negocio puras (`src/domain/*`).
2. Persistence: repositorio SQL + transacciones (`src/persistence/production-repository.ts`).
3. Application: orquestación de casos de uso (`src/application/*`).
4. API: endpoints, contexto multi-tenant y RBAC (`src/api/*`).
5. Infrastructure: DB pool/migraciones + event bus adapters (`src/infrastructure/*`).

Principios:

- Desacoplamiento por eventos, no por DB compartida.
- Trazabilidad por `tenant_id`, `request_id`, `correlation_id`, `phase_run`.
- Versionado explícito de modelo y rider.

## Pipeline creativo (fases)

Fases persistidas en `production.phase_state` y ejecuciones en `production.phase_runs`:

1. `PHASE_0_INPUTS`
- Valida y normaliza el input estratégico (filtro determinístico).
- Guarda `context_snapshot` con contrato validado.

2. `PHASE_1_IDEAS`
- Selecciona recetas, calcula score, genera variaciones.
- Guarda `idea_batch`, `score_snapshots`, `idea_variations`.

3. `PHASE_2_SELECTION`
- Selección de favoritas.
- Guarda `favorite_sets`, `favorite_set_items`.

4. `PHASE_3_TECHNICAL`
- Generación técnica por escena.
- Guarda `technical_videos`, `technical_scenes`.

5. `PHASE_4_RIDER`
- Consolidación final de rider versionado.
- Guarda `riders`, `rider_videos`, `rider_scenes`.

6. `PRODUCTION_PLAN`
- Dedupe/cluster de escenas y optimización logística.
- Guarda `production_plans`.

## Motor de inteligencia interno

Se ejecuta en 4 niveles:

1. Nivel 1: filtro determinístico (`deterministic-filter.ts`)
- Valida reglas duras y normaliza input.
- Deriva probabilidad de embudo (`TOFU/MOFU/BOFU`) y señal temporal.

2. Nivel 2: selección estructural de recetas (`recipe-engine.ts`)
- Filtra recetas por contexto/plataforma/embudo.
- Genera variaciones con variables dinámicas por receta.

3. Nivel 3: score matemático (`score-model.ts`)
- Fórmula ponderada y normalizada en escala 0–100.
- Variables:
  - `relevance`
  - `promoIntensity`
  - `platformAffinity`
  - `funnelAffinity`
  - `temporality`
  - `engagementPotential`
  - `differentiation`

Fórmula implementada:

`score = clamp(sum(w_i * x_i), 0..1) * 100`

Pesos por defecto:

```json
{
  "relevance": 0.23,
  "promoIntensity": 0.12,
  "platformAffinity": 0.15,
  "funnelAffinity": 0.16,
  "temporality": 0.10,
  "engagementPotential": 0.16,
  "differentiation": 0.08
}
```

4. Nivel 4: generación estructurada (`structured-generator.ts`)
- Produce guiones técnicos por escena con contrato fijo:
`Hook -> Contexto -> Desarrollo -> Giro -> Oferta -> CTA`

## Catálogo de recetas incluido

Se cargan automáticamente 12 recetas universales por tenant (`syncRecipeCatalog`):

- `tofu_interrupt_insight`
- `tofu_myth_reality`
- `tofu_daily_scene`
- `mofu_before_after`
- `mofu_criteria_compare`
- `mofu_mini_method`
- `bofu_anchor_bonus`
- `bofu_objection_resolved`
- `bofu_social_close`
- `hybrid_tutorial_offer`
- `hybrid_customer_story_promo`
- `hybrid_trend_adapted`

## Contratos de API

Base URL local: `http://localhost:4000`

### Headers de contexto (obligatorios en producción)

- `x-tenant-id`
- `x-workspace-id`
- `x-user-id`
- `x-role`
- `x-correlation-id` (recomendado)

Fallbacks actuales si faltan headers:

- `tenant_id`: `00000000-0000-0000-0000-000000000001`
- `workspace_id`: `00000000-0000-0000-0000-000000000001`
- `user_id`: `system`
- `role`: `viewer`

### Endpoints

1. `GET /health`
- Heartbeat del módulo y actualización de `module_registry.health_status`.

2. `POST /production/projects`
- Crea proyecto estratégico.

Body:
```json
{
  "name": "Parrilladas Q1",
  "businessType": "Restaurante parrillero",
  "objective": "Resaltar parrilladas familiares",
  "promotion": "Cubeta de cerveza",
  "audience": "Familias y grupos de amigos",
  "platforms": ["instagram"],
  "tone": "cercano",
  "seasonality": "fin de semana",
  "trendSignal": 0.7,
  "funnelHint": "MOFU"
}
```

3. `GET /production/projects`
- Lista proyectos del `tenant/workspace`.

4. `GET /production/projects/:projectId`
- Estado del proyecto + fases + último rider + último plan.

5. `POST /production/rider`
- Ejecuta flujo completo de rider (fases 0 a 4).

Body:
```json
{
  "projectId": "<uuid>",
  "maxRecipes": 8,
  "variationsPerRecipe": 3,
  "selectTop": 3,
  "scoreWeights": {
    "relevance": 0.23,
    "promoIntensity": 0.12,
    "platformAffinity": 0.15,
    "funnelAffinity": 0.16,
    "temporality": 0.1,
    "engagementPotential": 0.16,
    "differentiation": 0.08
  }
}
```

6. `POST /production/optimize`
- Optimiza producción en base al rider más reciente.

Body:
```json
{
  "projectId": "<uuid>"
}
```

7. `POST /production/learn`
- Reentrena/promueve modelo o rollback.

Promote:
```json
{
  "projectId": "<uuid>",
  "datasetFrom": "2026-01-01",
  "datasetTo": "2026-02-26"
}
```

Rollback:
```json
{
  "datasetFrom": "2026-01-01",
  "datasetTo": "2026-02-26",
  "action": "rollback",
  "reason": "KPI regression"
}
```

8. `POST /production/metrics`
- Ingesta de métricas históricas por plataforma.

Body:
```json
{
  "projectId": "<uuid>",
  "platform": "instagram",
  "metricDate": "2026-02-26",
  "metrics": {
    "impressions": 12000,
    "reach": 8800,
    "views3s": 7400,
    "views50pct": 3200,
    "views100pct": 1300,
    "avgWatchTimeSec": 11.2,
    "likes": 420,
    "comments": 73,
    "shares": 41,
    "saves": 66,
    "follows": 19,
    "profileClicks": 150,
    "linkClicks": 87,
    "leads": 14,
    "reservations": 9,
    "purchases": 4,
    "revenue": 950.5,
    "adSpend": 120,
    "engagementRate": 0.068,
    "completionRate": 0.176
  }
}
```

9. `GET /production/metrics?projectId=<uuid>&from=YYYY-MM-DD&to=YYYY-MM-DD`
- Retorna agregados para dashboard.

## RBAC

Política actual (`src/api/rbac.ts`):

- `projects:create`: `core.admin`, `production.strategist`
- `projects:read`: `core.admin`, `production.strategist`, `production.producer`, `production.analyst`, `viewer`
- `rider:generate`: `core.admin`, `production.strategist`
- `optimize:generate`: `core.admin`, `production.producer`, `production.strategist`
- `learn:run`: `core.admin`, `production.analyst`
- `learn:rollback`: `core.admin`
- `metrics:read`: `core.admin`, `production.strategist`, `production.producer`, `production.analyst`, `viewer`
- `metrics:write`: `core.admin`, `production.analyst`

## Event Bus

### Drivers soportados

- `noop`: logs sin broker (default dev)
- `nats`: publicación/suscripción por subjects
- `redis`: publicación/suscripción por pub/sub

Config: `EVENT_BUS_DRIVER=noop|nats|redis`

### Eventos publicados (outbox)

Topics versionados:

- `veridis.production.rider.generated.v1`
- `veridis.production.plan.optimized.v1`
- `veridis.production.learning.updated.v1`
- `veridis.production.metrics.ingested.v1`

### Eventos escuchados

- `veridis.vision.detection.v1`
- `veridis.news.generated.v1`
- `veridis.social.metrics.updated.v1`
- `veridis.core.user.action.v1`

### Envelope estándar

```json
{
  "event_id": "uuid",
  "event_name": "production.rider.generated",
  "event_version": 1,
  "occurred_at": "2026-02-26T21:25:00.000Z",
  "tenant_id": "uuid",
  "workspace_id": "uuid",
  "project_id": "uuid",
  "correlation_id": "req-123",
  "trace_id": "req-123",
  "producer": {
    "module": "production-endermite",
    "version": "1.0.0"
  },
  "payload": {}
}
```

### Ejemplo payload `production.rider.generated`

```json
{
  "rider_id": "uuid",
  "rider_version": 3,
  "model_version_id": "uuid",
  "videos_count": 6,
  "scenes_count": 34,
  "avatar": {
    "animation": "insight_ready",
    "priority": "high"
  }
}
```

## Integración con Avatar Digital

El módulo incluye señalización para avatar vía payload de eventos:

- `production.rider.generated` -> `avatar.animation = insight_ready`
- `production.plan.optimized` -> `avatar.animation = timeline_lock`
- `production.learning.updated` (promote) -> `avatar.animation = brain_upgrade`
- `production.learning.updated` (rollback) -> `avatar.animation = safety_recover`

Estos eventos se consumen en Core/WebSocket Gateway para renderizar feedback en tiempo real.

## Persistencia PostgreSQL

Migración principal: [db/migrations/001_initial.sql](/Users/642studio/VeridisMI/db/migrations/001_initial.sql)

Incluye tablas:

- `core.module_registry`
- `production.projects`
- `production.phase_state`
- `production.phase_runs`
- `production.context_snapshots`
- `production.recipes`
- `production.recipe_versions`
- `production.model_versions`
- `production.active_model`
- `production.idea_batches`
- `production.score_snapshots`
- `production.idea_variations`
- `production.favorite_sets`
- `production.favorite_set_items`
- `production.technical_videos`
- `production.technical_scenes`
- `production.riders`
- `production.rider_videos`
- `production.rider_scenes`
- `production.production_plans`
- `production.metrics_daily`
- `production.learning_runs`
- `production.outbox_events`
- `production.inbox_events`
- `production.audit_events`

Características de trazabilidad:

- Versionado de rider por proyecto (`rider_version`).
- Snapshot de score y pesos usados en `rider_videos`.
- Modelo activo y rollback en `active_model`.
- Historial de ejecución por fase en `phase_runs`.
- Auditoría operacional en `audit_events`.

## Variables de entorno

Archivo de ejemplo: [.env.example](/Users/642studio/VeridisMI/.env.example)

- `PORT`
- `AUTO_MIGRATE`
- `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_SSL`
- `EVENT_BUS_DRIVER`, `NATS_URL`, `REDIS_URL`
- `OUTBOX_PUBLISH_INTERVAL_MS`, `OUTBOX_BATCH_SIZE`

## Instalación y arranque

```bash
npm install
cp .env.example .env
npm run db:up
npm run migrate
npm run dev
```


Comandos útiles:

- `npm run check` (type-check)
- `npm run build` (compila a `dist/`)
- `npm start` (ejecuta compilado)

## Operación y observabilidad

### Health

- `GET /health`
- Marca heartbeat en `core.module_registry`.

### Outbox

- Worker periódico (`OUTBOX_PUBLISH_INTERVAL_MS`) publica `production.outbox_events` pendientes.
- Reintentos automáticos y estado `FAILED` tras 10 errores.

### Inbox

- Eventos entrantes se guardan en `production.inbox_events` para idempotencia y trazabilidad.

### Logs

Fastify + logs estructurados para:

- arranque y migraciones
- fallos de publicación outbox
- fallos de consumo de eventos
- errores de request

### Auditoría

`production.audit_events` registra acciones clave:

- `project.created`
- `rider.generated`
- `production.optimized`
- `learning.promoted`

## Automatizaciones externas (n8n / Make)

Patrón recomendado:

1. Core/Event Gateway subscribe a `veridis.production.*`.
2. Reenvía webhook a n8n/Make con firma HMAC.
3. Workflows externos:
- notificar Slack al generar rider
- crear tareas de producción al optimizar plan
- reportar cambios de modelo al equipo de datos

Este servicio ya deja los eventos listos; el bridge de webhooks vive fuera de este repo (lado Core/integraciones).

## Mapa de código

- API: [src/api/routes.ts](/Users/642studio/VeridisMI/src/api/routes.ts)
- RBAC: [src/api/rbac.ts](/Users/642studio/VeridisMI/src/api/rbac.ts)
- Contexto request: [src/api/request-context.ts](/Users/642studio/VeridisMI/src/api/request-context.ts)
- App bootstrap: [src/app.ts](/Users/642studio/VeridisMI/src/app.ts)
- Service layer: [src/application/production-service.ts](/Users/642studio/VeridisMI/src/application/production-service.ts)
- Outbox worker: [src/application/outbox-publisher.ts](/Users/642studio/VeridisMI/src/application/outbox-publisher.ts)
- Inbound consumer: [src/application/inbound-event-consumer.ts](/Users/642studio/VeridisMI/src/application/inbound-event-consumer.ts)
- Repositorio SQL: [src/persistence/production-repository.ts](/Users/642studio/VeridisMI/src/persistence/production-repository.ts)
- Dominio: `src/domain/*`
- DB migration: [db/migrations/001_initial.sql](/Users/642studio/VeridisMI/db/migrations/001_initial.sql)

## Limitaciones actuales y próximos pasos

Limitaciones actuales:

- No hay suite de tests automatizados aún.
- No hay RLS configurado todavía (hay `tenant_id` en diseño y consultas).
- WebSocket Gateway no vive en este repo (se integra por eventos).

Próximos pasos recomendados:

1. Agregar RLS + policies por `tenant_id`.
2. Implementar tests de integración (DB + API + outbox).
3. Incorporar Schema Registry de eventos y validación JSON Schema en publish/consume.
4. Agregar métricas Prometheus/OpenTelemetry.
5. Añadir `docker-compose` para entorno local completo (Postgres + NATS/Redis).
