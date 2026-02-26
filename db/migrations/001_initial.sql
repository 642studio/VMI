CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS core;
CREATE SCHEMA IF NOT EXISTS production;

CREATE TABLE IF NOT EXISTS core.module_registry (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module_key text NOT NULL UNIQUE,
  display_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('ENABLED','DISABLED','MAINTENANCE')),
  health_status text NOT NULL CHECK (health_status IN ('HEALTHY','DEGRADED','DOWN','UNKNOWN')),
  module_version text NOT NULL,
  dependencies jsonb NOT NULL DEFAULT '[]'::jsonb,
  event_contract_version text NOT NULL,
  last_heartbeat_at timestamptz,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  workspace_id uuid NOT NULL,
  name text NOT NULL,
  business_type text NOT NULL,
  objective text NOT NULL,
  promotion text,
  audience text NOT NULL,
  tone text,
  seasonality text,
  trend_signal numeric(5,4) CHECK (trend_signal IS NULL OR (trend_signal >= 0 AND trend_signal <= 1)),
  business_twist text,
  funnel_hint text CHECK (funnel_hint IN ('TOFU','MOFU','BOFU','HYBRID')),
  platforms text[] NOT NULL,
  created_by text NOT NULL,
  updated_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_projects_tenant_workspace ON production.projects (tenant_id, workspace_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS production.phase_state (
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_name text NOT NULL,
  status text NOT NULL CHECK (status IN ('PENDING','RUNNING','COMPLETED','STALE','FAILED')),
  version integer NOT NULL DEFAULT 0,
  stale_reason text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (project_id, phase_name)
);

CREATE TABLE IF NOT EXISTS production.phase_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_name text NOT NULL,
  run_number integer NOT NULL,
  status text NOT NULL CHECK (status IN ('RUNNING','COMPLETED','FAILED','CANCELED')),
  request_id text,
  parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  error_code text,
  error_message text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  started_by text,
  UNIQUE (project_id, phase_name, run_number)
);

CREATE INDEX IF NOT EXISTS idx_phase_runs_project_phase ON production.phase_runs (project_id, phase_name, run_number DESC);

CREATE TABLE IF NOT EXISTS production.context_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  strategic_input jsonb NOT NULL,
  context_contract jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (phase_run_id)
);

CREATE TABLE IF NOT EXISTS production.recipes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  recipe_key text NOT NULL,
  name text NOT NULL,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, recipe_key)
);

CREATE TABLE IF NOT EXISTS production.recipe_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  recipe_id uuid NOT NULL REFERENCES production.recipes(id) ON DELETE CASCADE,
  version_no integer NOT NULL,
  objective text NOT NULL,
  structure_type text NOT NULL,
  ideal_scenario text NOT NULL,
  dynamic_variables jsonb NOT NULL,
  funnel_type text NOT NULL CHECK (funnel_type IN ('TOFU','MOFU','BOFU','HYBRID')),
  narrative_type text NOT NULL,
  base_promotion_intensity numeric(5,4) NOT NULL,
  objective_tags text[] NOT NULL,
  funnel_affinity jsonb NOT NULL,
  platform_affinity jsonb NOT NULL,
  engagement_prior numeric(5,4) NOT NULL,
  differentiation_prior numeric(5,4) NOT NULL,
  scene_template jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (recipe_id, version_no)
);

CREATE TABLE IF NOT EXISTS production.model_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  model_family text NOT NULL,
  semantic_version text NOT NULL,
  status text NOT NULL CHECK (status IN ('DRAFT','ACTIVE','DEPRECATED','ROLLED_BACK')),
  formula_spec text NOT NULL,
  weights_used jsonb NOT NULL,
  parent_model_version_id uuid,
  created_from_learning_run_id uuid,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, model_family, semantic_version)
);

CREATE TABLE IF NOT EXISTS production.active_model (
  tenant_id uuid NOT NULL,
  model_family text NOT NULL,
  model_version_id uuid NOT NULL REFERENCES production.model_versions(id),
  previous_model_version_id uuid REFERENCES production.model_versions(id),
  updated_by text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, model_family)
);

CREATE TABLE IF NOT EXISTS production.idea_batches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL UNIQUE REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  context_snapshot_id uuid NOT NULL REFERENCES production.context_snapshots(id),
  generation_parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.score_snapshots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  model_version_id uuid NOT NULL REFERENCES production.model_versions(id),
  recipe_version_id uuid NOT NULL REFERENCES production.recipe_versions(id),
  variables jsonb NOT NULL,
  weighted_score numeric(10,6) NOT NULL,
  score_0_100 numeric(6,2) NOT NULL,
  weights_used jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_score_snapshots_project ON production.score_snapshots (project_id, score_0_100 DESC);

CREATE TABLE IF NOT EXISTS production.idea_variations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  idea_batch_id uuid NOT NULL REFERENCES production.idea_batches(id) ON DELETE CASCADE,
  recipe_version_id uuid NOT NULL REFERENCES production.recipe_versions(id),
  score_snapshot_id uuid NOT NULL REFERENCES production.score_snapshots(id),
  title text NOT NULL,
  objective text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','shorts')),
  funnel text NOT NULL CHECK (funnel IN ('TOFU','MOFU','BOFU','HYBRID')),
  structure_type text NOT NULL,
  dynamic_values jsonb NOT NULL,
  status text NOT NULL DEFAULT 'GENERATED' CHECK (status IN ('GENERATED','SELECTED','DISCARDED')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.favorite_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL UNIQUE REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  idea_batch_id uuid NOT NULL REFERENCES production.idea_batches(id),
  selected_by text NOT NULL,
  selected_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.favorite_set_items (
  favorite_set_id uuid NOT NULL REFERENCES production.favorite_sets(id) ON DELETE CASCADE,
  idea_variation_id uuid NOT NULL REFERENCES production.idea_variations(id) ON DELETE CASCADE,
  rank_order integer NOT NULL,
  PRIMARY KEY (favorite_set_id, idea_variation_id)
);

CREATE TABLE IF NOT EXISTS production.technical_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  favorite_set_id uuid NOT NULL REFERENCES production.favorite_sets(id) ON DELETE CASCADE,
  idea_variation_id uuid NOT NULL REFERENCES production.idea_variations(id),
  video_name text NOT NULL,
  objective text NOT NULL,
  platform text NOT NULL,
  funnel text NOT NULL,
  estimated_duration_sec integer NOT NULL,
  total_scenes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.technical_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  technical_video_id uuid NOT NULL REFERENCES production.technical_videos(id) ON DELETE CASCADE,
  scene_number integer NOT NULL,
  duration_sec integer NOT NULL,
  shot_type text NOT NULL,
  action text NOT NULL,
  dialogue text NOT NULL,
  on_screen_text text NOT NULL,
  required_resource text NOT NULL,
  product_involved text NOT NULL,
  lighting_type text NOT NULL,
  audio text NOT NULL,
  transition text NOT NULL,
  location text NOT NULL,
  actors jsonb NOT NULL,
  props jsonb NOT NULL,
  technical_resources jsonb NOT NULL,
  UNIQUE (technical_video_id, scene_number)
);

CREATE TABLE IF NOT EXISTS production.riders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL UNIQUE REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  rider_version integer NOT NULL,
  generated_by text NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  consolidated_indexes jsonb NOT NULL,
  UNIQUE (project_id, rider_version)
);

CREATE TABLE IF NOT EXISTS production.rider_videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  rider_id uuid NOT NULL REFERENCES production.riders(id) ON DELETE CASCADE,
  technical_video_id uuid NOT NULL REFERENCES production.technical_videos(id),
  idea_variation_id uuid NOT NULL REFERENCES production.idea_variations(id),
  recipe_version_id uuid NOT NULL REFERENCES production.recipe_versions(id),
  score_snapshot_id uuid NOT NULL REFERENCES production.score_snapshots(id),
  model_version_id uuid NOT NULL REFERENCES production.model_versions(id),
  score_snapshot_json jsonb NOT NULL,
  weights_used jsonb NOT NULL,
  score_0_100 numeric(6,2) NOT NULL,
  trace_parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS production.rider_scenes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  rider_video_id uuid NOT NULL REFERENCES production.rider_videos(id) ON DELETE CASCADE,
  scene_number integer NOT NULL,
  duration_sec integer NOT NULL,
  shot_type text NOT NULL,
  action text NOT NULL,
  dialogue text NOT NULL,
  on_screen_text text NOT NULL,
  required_resource text NOT NULL,
  product_involved text NOT NULL,
  lighting_type text NOT NULL,
  audio text NOT NULL,
  transition text NOT NULL,
  location text NOT NULL,
  actors jsonb NOT NULL,
  props jsonb NOT NULL,
  technical_resources jsonb NOT NULL,
  UNIQUE (rider_video_id, scene_number)
);

CREATE TABLE IF NOT EXISTS production.production_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  phase_run_id uuid NOT NULL UNIQUE REFERENCES production.phase_runs(id) ON DELETE CASCADE,
  rider_id uuid NOT NULL REFERENCES production.riders(id),
  version integer NOT NULL,
  total_unique_scenes integer NOT NULL,
  total_locations integer NOT NULL,
  total_actors_needed integer NOT NULL,
  total_products integer NOT NULL,
  total_props integer NOT NULL,
  total_technical_resources integer NOT NULL,
  optimal_recording_order jsonb NOT NULL,
  suggested_schedule jsonb NOT NULL,
  scene_clusters jsonb NOT NULL,
  generated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, version)
);

CREATE TABLE IF NOT EXISTS production.metrics_daily (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES production.projects(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('instagram','tiktok','shorts')),
  metric_date date NOT NULL,
  impressions bigint NOT NULL DEFAULT 0,
  reach bigint NOT NULL DEFAULT 0,
  views_3s bigint NOT NULL DEFAULT 0,
  views_50pct bigint NOT NULL DEFAULT 0,
  views_100pct bigint NOT NULL DEFAULT 0,
  avg_watch_time_sec numeric(12,4) NOT NULL DEFAULT 0,
  likes bigint NOT NULL DEFAULT 0,
  comments bigint NOT NULL DEFAULT 0,
  shares bigint NOT NULL DEFAULT 0,
  saves bigint NOT NULL DEFAULT 0,
  follows bigint NOT NULL DEFAULT 0,
  profile_clicks bigint NOT NULL DEFAULT 0,
  link_clicks bigint NOT NULL DEFAULT 0,
  leads bigint NOT NULL DEFAULT 0,
  reservations bigint NOT NULL DEFAULT 0,
  purchases bigint NOT NULL DEFAULT 0,
  revenue numeric(14,2) NOT NULL DEFAULT 0,
  ad_spend numeric(14,2) NOT NULL DEFAULT 0,
  normalized_kpis jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, platform, metric_date)
);

CREATE TABLE IF NOT EXISTS production.learning_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  project_id uuid,
  model_family text NOT NULL,
  status text NOT NULL CHECK (status IN ('RUNNING','FAILED','COMPLETED','PROMOTED','REJECTED')),
  dataset_from date NOT NULL,
  dataset_to date NOT NULL,
  dataset_rows bigint NOT NULL,
  baseline_model_version_id uuid REFERENCES production.model_versions(id),
  produced_model_version_id uuid REFERENCES production.model_versions(id),
  candidate_weights jsonb NOT NULL,
  evaluation jsonb NOT NULL,
  started_by text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

CREATE TABLE IF NOT EXISTS production.outbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  topic text NOT NULL,
  event_name text NOT NULL,
  event_version integer NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','PUBLISHED','FAILED')),
  retries integer NOT NULL DEFAULT 0,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_outbox_pending ON production.outbox_events (status, created_at);

CREATE TABLE IF NOT EXISTS production.inbox_events (
  event_id uuid PRIMARY KEY,
  tenant_id uuid NOT NULL,
  topic text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL CHECK (status IN ('PROCESSED','IGNORED','FAILED')),
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz
);

CREATE TABLE IF NOT EXISTS production.audit_events (
  id bigserial PRIMARY KEY,
  tenant_id uuid NOT NULL,
  happened_at timestamptz NOT NULL DEFAULT now(),
  actor_id text,
  request_id text,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  before_data jsonb,
  after_data jsonb,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);

INSERT INTO core.module_registry (
  module_key,
  display_name,
  status,
  health_status,
  module_version,
  dependencies,
  event_contract_version,
  metadata
)
VALUES (
  'production-endermite',
  'VERIDIS Production Intelligence',
  'ENABLED',
  'HEALTHY',
  '1.0.0',
  '["vision","news","social-metrics"]'::jsonb,
  'v1',
  '{"owner":"642studio","runtime":"node"}'::jsonb
)
ON CONFLICT (module_key)
DO UPDATE SET
  updated_at = now(),
  module_version = EXCLUDED.module_version,
  dependencies = EXCLUDED.dependencies,
  event_contract_version = EXCLUDED.event_contract_version;
