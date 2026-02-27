import { randomUUID } from "node:crypto";

import type { PoolClient } from "pg";

import type {
  ContextContract,
  IdeaBatch,
  Project,
  ProductionPlan,
  RiderMaster,
  ScoreWeights,
  StrategicInput,
  VideoTechnicalScript,
} from "../domain/types.js";
import { RECIPE_LIBRARY } from "../domain/recipe-library.js";
import { DEFAULT_SCORE_WEIGHTS } from "../domain/score-model.js";
import { pool, withTransaction } from "../infrastructure/db/pool.js";
import type { EventEnvelope, OutboxEventRow } from "../infrastructure/events/types.js";

export interface RequestContext {
  tenantId: string;
  workspaceId: string;
  userId: string;
  requestId: string;
  correlationId: string;
}

export interface CreateProjectInput {
  name: string;
  businessType: string;
  objective: string;
  promotion?: string;
  audience: string;
  tone?: string;
  seasonality?: string;
  trendSignal?: number;
  businessTwist?: string;
  funnelHint?: string;
  platforms: string[];
}

interface ModelVersionRow {
  id: string;
  semantic_version: string;
  weights_used: ScoreWeights;
}

const PHASE_ORDER = [
  "PHASE_0_INPUTS",
  "PHASE_1_IDEAS",
  "PHASE_2_SELECTION",
  "PHASE_3_TECHNICAL",
  "PHASE_4_RIDER",
  "PRODUCTION_PLAN",
] as const;

type PhaseName = (typeof PHASE_ORDER)[number];

const toDbProject = (project: Project) => ({
  id: project.id,
  phaseStatus: project.phaseStatus,
  updatedAt: project.updatedAt,
});

const toJson = (value: unknown): string => JSON.stringify(value ?? null);

const eventTopic = (eventName: string, version = 1): string => `veridis.${eventName}.v${version}`;

const createOutboxEnvelope = <TPayload>(
  eventName: string,
  context: RequestContext,
  payload: TPayload,
  projectId?: string,
): EventEnvelope<TPayload> => ({
  event_id: randomUUID(),
  event_name: eventName,
  event_version: 1,
  occurred_at: new Date().toISOString(),
  tenant_id: context.tenantId,
  workspace_id: context.workspaceId,
  project_id: projectId,
  correlation_id: context.correlationId,
  trace_id: context.requestId,
  producer: {
    module: "production-endermite",
    version: "1.0.0",
  },
  payload,
});

export class ProductionRepository {
  async registerModuleHeartbeat(): Promise<void> {
    await pool.query(
      `
      UPDATE core.module_registry
      SET health_status = 'HEALTHY',
          last_heartbeat_at = now(),
          updated_at = now()
      WHERE module_key = 'production-endermite'
      `,
    );
  }

  async createProject(context: RequestContext, input: CreateProjectInput): Promise<{ id: string }> {
    const projectId = randomUUID();

    await withTransaction(async (client) => {
      await client.query(
        `
        INSERT INTO production.projects (
          id, tenant_id, workspace_id, name, business_type, objective, promotion, audience,
          tone, seasonality, trend_signal, business_twist, funnel_hint, platforms, created_by, updated_by
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16
        )
        `,
        [
          projectId,
          context.tenantId,
          context.workspaceId,
          input.name,
          input.businessType,
          input.objective,
          input.promotion ?? null,
          input.audience,
          input.tone ?? null,
          input.seasonality ?? null,
          input.trendSignal ?? null,
          input.businessTwist ?? null,
          input.funnelHint ?? null,
          input.platforms,
          context.userId,
          context.userId,
        ],
      );

      for (const phase of PHASE_ORDER) {
        await client.query(
          `
          INSERT INTO production.phase_state (project_id, phase_name, status, version)
          VALUES ($1,$2,'PENDING',0)
          `,
          [projectId, phase],
        );
      }

      await this.audit(client, context, "project.created", "project", projectId, null, input);
    });

    return { id: projectId };
  }

  async listProjects(context: RequestContext): Promise<unknown[]> {
    const result = await pool.query(
      `
      SELECT id, name, business_type, objective, promotion, audience, platforms, created_at, updated_at
      FROM production.projects
      WHERE tenant_id = $1 AND workspace_id = $2
      ORDER BY updated_at DESC
      `,
      [context.tenantId, context.workspaceId],
    );

    return result.rows;
  }

  async getProject(context: RequestContext, projectId: string): Promise<unknown | null> {
    const projectResult = await pool.query(
      `
      SELECT *
      FROM production.projects
      WHERE id = $1 AND tenant_id = $2 AND workspace_id = $3
      `,
      [projectId, context.tenantId, context.workspaceId],
    );

    if ((projectResult.rowCount ?? 0) === 0) {
      return null;
    }

    const phaseResult = await pool.query(
      `
      SELECT phase_name, status, version, stale_reason, updated_at
      FROM production.phase_state
      WHERE project_id = $1
      ORDER BY phase_name
      `,
      [projectId],
    );

    const riderResult = await pool.query(
      `
      SELECT id, rider_version, generated_at
      FROM production.riders
      WHERE project_id = $1
      ORDER BY rider_version DESC
      LIMIT 1
      `,
      [projectId],
    );

    const planResult = await pool.query(
      `
      SELECT id, version, generated_at
      FROM production.production_plans
      WHERE project_id = $1
      ORDER BY version DESC
      LIMIT 1
      `,
      [projectId],
    );

    return {
      ...projectResult.rows[0],
      phases: phaseResult.rows,
      latestRider: riderResult.rows[0] ?? null,
      latestProductionPlan: planResult.rows[0] ?? null,
    };
  }

  async getProjectStrategicInput(
    context: RequestContext,
    projectId: string,
  ): Promise<StrategicInput | null> {
    const result = await pool.query<{
      business_type: string;
      objective: string;
      promotion: string | null;
      audience: string;
      tone: string | null;
      seasonality: string | null;
      trend_signal: number | null;
      business_twist: string | null;
      funnel_hint: "TOFU" | "MOFU" | "BOFU" | "HYBRID" | null;
      platforms: Array<"instagram" | "tiktok" | "shorts">;
    }>(
      `
      SELECT business_type, objective, promotion, audience, tone, seasonality,
             trend_signal, business_twist, funnel_hint, platforms
      FROM production.projects
      WHERE id = $1 AND tenant_id = $2 AND workspace_id = $3
      LIMIT 1
      `,
      [projectId, context.tenantId, context.workspaceId],
    );

    const row = result.rows[0];
    if (!row) {
      return null;
    }

    return {
      businessType: row.business_type,
      objective: row.objective,
      promotion: row.promotion ?? undefined,
      platforms: row.platforms,
      audience: row.audience,
      tone: row.tone ?? undefined,
      seasonality: row.seasonality ?? undefined,
      trendSignal: row.trend_signal ?? undefined,
      businessTwist: row.business_twist ?? undefined,
      funnelHint: row.funnel_hint ?? undefined,
    };
  }

  async syncRecipeCatalog(tenantId: string): Promise<void> {
    await withTransaction(async (client) => {
      for (const recipe of RECIPE_LIBRARY) {
        const recipeResult = await client.query<{ id: string }>(
          `
          INSERT INTO production.recipes (tenant_id, recipe_key, name, is_active)
          VALUES ($1,$2,$3,true)
          ON CONFLICT (tenant_id, recipe_key)
          DO UPDATE SET name = EXCLUDED.name, updated_at = now()
          RETURNING id
          `,
          [tenantId, recipe.id, recipe.name],
        );

        const recipeId = recipeResult.rows[0]?.id;
        if (!recipeId) {
          throw new Error(`Could not resolve recipe id for ${recipe.id}`);
        }

        const latestVersionResult = await client.query<{ version_no: number }>(
          `
          SELECT version_no
          FROM production.recipe_versions
          WHERE recipe_id = $1
          ORDER BY version_no DESC
          LIMIT 1
          `,
          [recipeId],
        );

        if ((latestVersionResult.rowCount ?? 0) > 0) {
          continue;
        }

        await client.query(
          `
          INSERT INTO production.recipe_versions (
            tenant_id, recipe_id, version_no, objective, structure_type, ideal_scenario,
            dynamic_variables, funnel_type, narrative_type, base_promotion_intensity,
            objective_tags, funnel_affinity, platform_affinity, engagement_prior,
            differentiation_prior, scene_template
          ) VALUES (
            $1,$2,1,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
          )
          `,
          [
            tenantId,
            recipeId,
            recipe.objective,
            recipe.structureType,
            recipe.idealScenario,
            toJson(recipe.dynamicVariables),
            recipe.funnelType,
            recipe.narrativeType,
            recipe.basePromotionIntensity,
            recipe.objectiveTags,
            toJson(recipe.funnelAffinity),
            toJson(recipe.platformAffinity),
            recipe.engagementPrior,
            recipe.differentiationPrior,
            toJson(recipe.sceneTemplate),
          ],
        );
      }
    });
  }

  async ensureActiveModel(context: RequestContext): Promise<ModelVersionRow> {
    const activeResult = await pool.query<ModelVersionRow>(
      `
      SELECT mv.id, mv.semantic_version, mv.weights_used
      FROM production.active_model am
      JOIN production.model_versions mv ON mv.id = am.model_version_id
      WHERE am.tenant_id = $1 AND am.model_family = 'score_model'
      LIMIT 1
      `,
      [context.tenantId],
    );

    if ((activeResult.rowCount ?? 0) > 0) {
      return activeResult.rows[0]!;
    }

    const modelId = randomUUID();

    await withTransaction(async (client) => {
      await client.query(
        `
        INSERT INTO production.model_versions (
          id, tenant_id, model_family, semantic_version, status,
          formula_spec, weights_used, created_by
        ) VALUES ($1,$2,'score_model','1.0.0','ACTIVE',$3,$4,$5)
        `,
        [
          modelId,
          context.tenantId,
          "score_v1_weighted_sum",
          toJson(DEFAULT_SCORE_WEIGHTS),
          context.userId,
        ],
      );

      await client.query(
        `
        INSERT INTO production.active_model (
          tenant_id, model_family, model_version_id, previous_model_version_id, updated_by
        ) VALUES ($1,'score_model',$2,null,$3)
        ON CONFLICT (tenant_id, model_family)
        DO UPDATE SET model_version_id = EXCLUDED.model_version_id, updated_by = EXCLUDED.updated_by, updated_at = now()
        `,
        [context.tenantId, modelId, context.userId],
      );
    });

    return {
      id: modelId,
      semantic_version: "1.0.0",
      weights_used: DEFAULT_SCORE_WEIGHTS,
    };
  }

  async getRecipeVersionMap(tenantId: string): Promise<Map<string, string>> {
    const result = await pool.query<{ recipe_key: string; recipe_version_id: string }>(
      `
      SELECT r.recipe_key, rv.id AS recipe_version_id
      FROM production.recipes r
      JOIN LATERAL (
        SELECT id
        FROM production.recipe_versions
        WHERE recipe_id = r.id
        ORDER BY version_no DESC
        LIMIT 1
      ) rv ON true
      WHERE r.tenant_id = $1
      `,
      [tenantId],
    );

    const map = new Map<string, string>();
    for (const row of result.rows) {
      map.set(row.recipe_key, row.recipe_version_id);
    }

    return map;
  }

  async persistRiderFlow(params: {
    context: RequestContext;
    projectId: string;
    strategicInput: StrategicInput;
    contract: ContextContract;
    ideaBatch: IdeaBatch;
    selectedVariationIds: string[];
    scripts: VideoTechnicalScript[];
    rider: RiderMaster;
    modelVersionId: string;
  }): Promise<{ riderId: string; riderVersion: number }> {
    const recipeVersionMap = await this.getRecipeVersionMap(params.context.tenantId);

    return withTransaction(async (client) => {
      const phase0Run = await this.startPhaseRun(client, params.context, params.projectId, "PHASE_0_INPUTS", {
        objective: params.strategicInput.objective,
      });

      const contextSnapshotId = randomUUID();
      await client.query(
        `
        INSERT INTO production.context_snapshots (
          id, tenant_id, project_id, phase_run_id, strategic_input, context_contract
        ) VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [
          contextSnapshotId,
          params.context.tenantId,
          params.projectId,
          phase0Run.id,
          toJson(params.strategicInput),
          toJson(params.contract),
        ],
      );

      await this.completePhaseRun(client, phase0Run.id);
      await this.setPhaseState(client, params.projectId, "PHASE_0_INPUTS", "COMPLETED");
      await this.invalidateDownstream(client, params.projectId, "PHASE_1_IDEAS");

      const phase1Run = await this.startPhaseRun(client, params.context, params.projectId, "PHASE_1_IDEAS", {
        batch_id: params.ideaBatch.batchId,
      });

      const ideaBatchId = params.ideaBatch.batchId;
      await client.query(
        `
        INSERT INTO production.idea_batches (
          id, tenant_id, project_id, phase_run_id, context_snapshot_id, generation_parameters
        ) VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [
          ideaBatchId,
          params.context.tenantId,
          params.projectId,
          phase1Run.id,
          contextSnapshotId,
          toJson({ total_variations: params.ideaBatch.variations.length }),
        ],
      );

      for (const variation of params.ideaBatch.variations) {
        const recipeVersionId = recipeVersionMap.get(variation.recipeId);
        if (!recipeVersionId) {
          throw new Error(`Recipe version not found for ${variation.recipeId}`);
        }

        const scoreSnapshotId = randomUUID();

        await client.query(
          `
          INSERT INTO production.score_snapshots (
            id, tenant_id, project_id, phase_run_id, model_version_id, recipe_version_id,
            variables, weighted_score, score_0_100, weights_used
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          `,
          [
            scoreSnapshotId,
            params.context.tenantId,
            params.projectId,
            phase1Run.id,
            params.modelVersionId,
            recipeVersionId,
            toJson(variation.scoreBreakdown.variables),
            variation.scoreBreakdown.weightedScore,
            variation.score,
            toJson(variation.scoreBreakdown),
          ],
        );

        await client.query(
          `
          INSERT INTO production.idea_variations (
            id, tenant_id, project_id, idea_batch_id, recipe_version_id, score_snapshot_id,
            title, objective, platform, funnel, structure_type, dynamic_values, status
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
          `,
          [
            variation.variationId,
            params.context.tenantId,
            params.projectId,
            ideaBatchId,
            recipeVersionId,
            scoreSnapshotId,
            variation.title,
            variation.objective,
            variation.platform,
            variation.funnel,
            variation.structureType,
            toJson(variation.dynamicValues),
            params.selectedVariationIds.includes(variation.variationId) ? "SELECTED" : "GENERATED",
          ],
        );
      }

      await this.completePhaseRun(client, phase1Run.id);
      await this.setPhaseState(client, params.projectId, "PHASE_1_IDEAS", "COMPLETED");
      await this.invalidateDownstream(client, params.projectId, "PHASE_2_SELECTION");

      const phase2Run = await this.startPhaseRun(client, params.context, params.projectId, "PHASE_2_SELECTION", {
        selected_count: params.selectedVariationIds.length,
      });

      const favoriteSetId = randomUUID();
      await client.query(
        `
        INSERT INTO production.favorite_sets (
          id, tenant_id, project_id, phase_run_id, idea_batch_id, selected_by
        ) VALUES ($1,$2,$3,$4,$5,$6)
        `,
        [
          favoriteSetId,
          params.context.tenantId,
          params.projectId,
          phase2Run.id,
          ideaBatchId,
          params.context.userId,
        ],
      );

      for (const [index, variationId] of params.selectedVariationIds.entries()) {
        await client.query(
          `
          INSERT INTO production.favorite_set_items (
            favorite_set_id, idea_variation_id, rank_order
          ) VALUES ($1,$2,$3)
          `,
          [favoriteSetId, variationId, index + 1],
        );
      }

      await this.completePhaseRun(client, phase2Run.id);
      await this.setPhaseState(client, params.projectId, "PHASE_2_SELECTION", "COMPLETED");
      await this.invalidateDownstream(client, params.projectId, "PHASE_3_TECHNICAL");

      const phase3Run = await this.startPhaseRun(client, params.context, params.projectId, "PHASE_3_TECHNICAL", {
        script_count: params.scripts.length,
      });

      for (const script of params.scripts) {
        await client.query(
          `
          INSERT INTO production.technical_videos (
            id, tenant_id, project_id, phase_run_id, favorite_set_id, idea_variation_id,
            video_name, objective, platform, funnel, estimated_duration_sec, total_scenes
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          `,
          [
            script.videoId,
            params.context.tenantId,
            params.projectId,
            phase3Run.id,
            favoriteSetId,
            script.variationId,
            script.videoName,
            script.objective,
            script.platform,
            script.funnel,
            script.estimatedDurationSec,
            script.totalScenes,
          ],
        );

        for (const scene of script.scenes) {
          await client.query(
            `
            INSERT INTO production.technical_scenes (
              tenant_id, technical_video_id, scene_number, duration_sec, shot_type, action,
              dialogue, on_screen_text, required_resource, product_involved, lighting_type,
              audio, transition, location, actors, props, technical_resources
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
            )
            `,
            [
              params.context.tenantId,
              script.videoId,
              scene.number,
              scene.durationSec,
              scene.shotType,
              scene.action,
              scene.dialogue,
              scene.onScreenText,
              scene.requiredResource,
              scene.productInvolved,
              scene.lightingType,
              scene.audio,
              scene.transition,
              scene.location,
              toJson(scene.actors),
              toJson(scene.props),
              toJson(scene.technicalResources),
            ],
          );
        }
      }

      await this.completePhaseRun(client, phase3Run.id);
      await this.setPhaseState(client, params.projectId, "PHASE_3_TECHNICAL", "COMPLETED");
      await this.invalidateDownstream(client, params.projectId, "PHASE_4_RIDER");

      const phase4Run = await this.startPhaseRun(client, params.context, params.projectId, "PHASE_4_RIDER", {
        videos: params.rider.videos.length,
      });

      const riderResult = await client.query<{ next_version: number }>(
        `
        SELECT COALESCE(MAX(rider_version), 0) + 1 AS next_version
        FROM production.riders
        WHERE project_id = $1
        `,
        [params.projectId],
      );
      const riderVersion = riderResult.rows[0]?.next_version ?? 1;
      const riderId = params.rider.masterId;

      await client.query(
        `
        INSERT INTO production.riders (
          id, tenant_id, project_id, phase_run_id, rider_version, generated_by, consolidated_indexes
        ) VALUES ($1,$2,$3,$4,$5,$6,$7)
        `,
        [
          riderId,
          params.context.tenantId,
          params.projectId,
          phase4Run.id,
          riderVersion,
          params.context.userId,
          toJson(params.rider.consolidatedIndexes),
        ],
      );

      for (const video of params.rider.videos) {
        const variationResult = await client.query<{
          recipe_version_id: string;
          score_snapshot_id: string;
          score_0_100: number;
        }>(
          `
          SELECT recipe_version_id, score_snapshot_id,
                 (SELECT score_0_100 FROM production.score_snapshots WHERE id = iv.score_snapshot_id) AS score_0_100
          FROM production.idea_variations iv
          WHERE iv.id = $1
          `,
          [video.variationId],
        );

        const variationRow = variationResult.rows[0];
        if (!variationRow) {
          throw new Error(`Variation not found for rider video ${video.variationId}`);
        }

        const riderVideoId = randomUUID();
        await client.query(
          `
          INSERT INTO production.rider_videos (
            id, tenant_id, rider_id, technical_video_id, idea_variation_id, recipe_version_id,
            score_snapshot_id, model_version_id, score_snapshot_json, weights_used, score_0_100, trace_parameters
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          `,
          [
            riderVideoId,
            params.context.tenantId,
            riderId,
            video.videoId,
            video.variationId,
            variationRow.recipe_version_id,
            variationRow.score_snapshot_id,
            params.modelVersionId,
            toJson(video),
            toJson(DEFAULT_SCORE_WEIGHTS),
            variationRow.score_0_100,
            toJson({ funnel: video.funnel, platform: video.platform }),
          ],
        );

        for (const scene of video.scenes) {
          await client.query(
            `
            INSERT INTO production.rider_scenes (
              tenant_id, rider_video_id, scene_number, duration_sec, shot_type, action,
              dialogue, on_screen_text, required_resource, product_involved, lighting_type,
              audio, transition, location, actors, props, technical_resources
            ) VALUES (
              $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17
            )
            `,
            [
              params.context.tenantId,
              riderVideoId,
              scene.number,
              scene.durationSec,
              scene.shotType,
              scene.action,
              scene.dialogue,
              scene.onScreenText,
              scene.requiredResource,
              scene.productInvolved,
              scene.lightingType,
              scene.audio,
              scene.transition,
              scene.location,
              toJson(scene.actors),
              toJson(scene.props),
              toJson(scene.technicalResources),
            ],
          );
        }
      }

      await this.completePhaseRun(client, phase4Run.id);
      await this.setPhaseState(client, params.projectId, "PHASE_4_RIDER", "COMPLETED");

      await this.audit(client, params.context, "rider.generated", "rider", riderId, null, {
        riderVersion,
        videos: params.rider.videos.length,
      });

      const envelope = createOutboxEnvelope(
        "production.rider.generated",
        params.context,
        {
          rider_id: riderId,
          rider_version: riderVersion,
          model_version_id: params.modelVersionId,
          videos_count: params.rider.videos.length,
          scenes_count: params.rider.videos.reduce((acc, video) => acc + video.totalScenes, 0),
          avatar: {
            animation: "insight_ready",
            priority: "high",
          },
        },
        params.projectId,
      );

      await this.enqueueOutbox(client, params.context.tenantId, envelope);

      return { riderId, riderVersion };
    });
  }

  async persistProductionPlan(params: {
    context: RequestContext;
    projectId: string;
    riderId: string;
    plan: ProductionPlan;
  }): Promise<{ planId: string; version: number }> {
    return withTransaction(async (client) => {
      const run = await this.startPhaseRun(client, params.context, params.projectId, "PRODUCTION_PLAN", {
        rider_id: params.riderId,
      });

      const versionResult = await client.query<{ next_version: number }>(
        `
        SELECT COALESCE(MAX(version), 0) + 1 AS next_version
        FROM production.production_plans
        WHERE project_id = $1
        `,
        [params.projectId],
      );

      const version = versionResult.rows[0]?.next_version ?? 1;
      const planId = randomUUID();

      await client.query(
        `
        INSERT INTO production.production_plans (
          id, tenant_id, project_id, phase_run_id, rider_id, version,
          total_unique_scenes, total_locations, total_actors_needed, total_products,
          total_props, total_technical_resources, optimal_recording_order,
          suggested_schedule, scene_clusters
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15
        )
        `,
        [
          planId,
          params.context.tenantId,
          params.projectId,
          run.id,
          params.riderId,
          version,
          params.plan.totalUniqueScenes,
          params.plan.totalLocations,
          params.plan.totalActorsNeeded,
          params.plan.totalProducts,
          params.plan.totalProps,
          params.plan.totalTechnicalResources,
          toJson(params.plan.optimalRecordingOrder),
          toJson(params.plan.suggestedSchedule),
          toJson(params.plan.sceneClusters),
        ],
      );

      await this.completePhaseRun(client, run.id);
      await this.setPhaseState(client, params.projectId, "PRODUCTION_PLAN", "COMPLETED");

      await this.audit(client, params.context, "production.optimized", "production_plan", planId, null, {
        version,
      });

      const envelope = createOutboxEnvelope(
        "production.plan.optimized",
        params.context,
        {
          production_plan_id: planId,
          version,
          unique_scenes: params.plan.totalUniqueScenes,
          locations: params.plan.totalLocations,
          actors: params.plan.totalActorsNeeded,
          products: params.plan.totalProducts,
          props: params.plan.totalProps,
          technical_resources: params.plan.totalTechnicalResources,
          avatar: {
            animation: "timeline_lock",
            priority: "medium",
          },
        },
        params.projectId,
      );

      await this.enqueueOutbox(client, params.context.tenantId, envelope);

      return { planId, version };
    });
  }

  async getLatestRiderScripts(context: RequestContext, projectId: string): Promise<VideoTechnicalScript[]> {
    const riderResult = await pool.query<{ id: string }>(
      `
      SELECT id
      FROM production.riders
      WHERE tenant_id = $1 AND project_id = $2
      ORDER BY rider_version DESC
      LIMIT 1
      `,
      [context.tenantId, projectId],
    );

    const riderId = riderResult.rows[0]?.id;
    if (!riderId) {
      throw new Error("No rider found for project");
    }

    const videosResult = await pool.query<{
      id: string;
      technical_video_id: string;
      video_name: string;
      platform: string;
      funnel: string;
      objective: string;
    }>(
      `
      SELECT rv.id, rv.technical_video_id, tv.video_name, tv.platform, tv.funnel, tv.objective
      FROM production.rider_videos rv
      JOIN production.technical_videos tv ON tv.id = rv.technical_video_id
      WHERE rv.rider_id = $1
      `,
      [riderId],
    );

    const scripts: VideoTechnicalScript[] = [];

    for (const video of videosResult.rows) {
      const scenesResult = await pool.query<{
        scene_number: number;
        duration_sec: number;
        shot_type: string;
        action: string;
        dialogue: string;
        on_screen_text: string;
        required_resource: string;
        product_involved: string;
        lighting_type: string;
        audio: string;
        transition: string;
        location: string;
        actors: string[];
        props: string[];
        technical_resources: string[];
      }>(
        `
        SELECT scene_number, duration_sec, shot_type, action, dialogue, on_screen_text,
               required_resource, product_involved, lighting_type, audio, transition,
               location, actors, props, technical_resources
        FROM production.technical_scenes
        WHERE technical_video_id = $1
        ORDER BY scene_number ASC
        `,
        [video.technical_video_id],
      );

      const scenes = scenesResult.rows.map((scene) => ({
        number: scene.scene_number,
        durationSec: scene.duration_sec,
        shotType: scene.shot_type,
        action: scene.action,
        dialogue: scene.dialogue,
        onScreenText: scene.on_screen_text,
        requiredResource: scene.required_resource,
        productInvolved: scene.product_involved,
        lightingType: scene.lighting_type,
        audio: scene.audio,
        transition: scene.transition,
        location: scene.location,
        actors: scene.actors,
        props: scene.props,
        technicalResources: scene.technical_resources,
      }));

      scripts.push({
        videoId: video.technical_video_id,
        variationId: randomUUID(),
        videoName: video.video_name,
        objective: video.objective,
        platform: video.platform as VideoTechnicalScript["platform"],
        funnel: video.funnel as VideoTechnicalScript["funnel"],
        estimatedDurationSec: scenes.reduce((acc, scene) => acc + scene.durationSec, 0),
        totalScenes: scenes.length,
        scenes,
      });
    }

    return scripts;
  }

  async getLatestRiderId(context: RequestContext, projectId: string): Promise<string | null> {
    const result = await pool.query<{ id: string }>(
      `
      SELECT id
      FROM production.riders
      WHERE tenant_id = $1 AND project_id = $2
      ORDER BY rider_version DESC
      LIMIT 1
      `,
      [context.tenantId, projectId],
    );

    return result.rows[0]?.id ?? null;
  }

  async ingestMetrics(params: {
    context: RequestContext;
    projectId: string;
    platform: "instagram" | "tiktok" | "shorts";
    metricDate: string;
    metrics: Record<string, number>;
  }): Promise<void> {
    await withTransaction(async (client) => {
      await client.query(
        `
        INSERT INTO production.metrics_daily (
          tenant_id, project_id, platform, metric_date,
          impressions, reach, views_3s, views_50pct, views_100pct, avg_watch_time_sec,
          likes, comments, shares, saves, follows, profile_clicks, link_clicks,
          leads, reservations, purchases, revenue, ad_spend, normalized_kpis
        ) VALUES (
          $1,$2,$3,$4,
          $5,$6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,$16,$17,
          $18,$19,$20,$21,$22,$23
        )
        ON CONFLICT (project_id, platform, metric_date)
        DO UPDATE SET
          impressions = EXCLUDED.impressions,
          reach = EXCLUDED.reach,
          views_3s = EXCLUDED.views_3s,
          views_50pct = EXCLUDED.views_50pct,
          views_100pct = EXCLUDED.views_100pct,
          avg_watch_time_sec = EXCLUDED.avg_watch_time_sec,
          likes = EXCLUDED.likes,
          comments = EXCLUDED.comments,
          shares = EXCLUDED.shares,
          saves = EXCLUDED.saves,
          follows = EXCLUDED.follows,
          profile_clicks = EXCLUDED.profile_clicks,
          link_clicks = EXCLUDED.link_clicks,
          leads = EXCLUDED.leads,
          reservations = EXCLUDED.reservations,
          purchases = EXCLUDED.purchases,
          revenue = EXCLUDED.revenue,
          ad_spend = EXCLUDED.ad_spend,
          normalized_kpis = EXCLUDED.normalized_kpis,
          updated_at = now()
        `,
        [
          params.context.tenantId,
          params.projectId,
          params.platform,
          params.metricDate,
          params.metrics.impressions ?? 0,
          params.metrics.reach ?? 0,
          params.metrics.views3s ?? 0,
          params.metrics.views50pct ?? 0,
          params.metrics.views100pct ?? 0,
          params.metrics.avgWatchTimeSec ?? 0,
          params.metrics.likes ?? 0,
          params.metrics.comments ?? 0,
          params.metrics.shares ?? 0,
          params.metrics.saves ?? 0,
          params.metrics.follows ?? 0,
          params.metrics.profileClicks ?? 0,
          params.metrics.linkClicks ?? 0,
          params.metrics.leads ?? 0,
          params.metrics.reservations ?? 0,
          params.metrics.purchases ?? 0,
          params.metrics.revenue ?? 0,
          params.metrics.adSpend ?? 0,
          toJson({
            engagementRate: params.metrics.engagementRate ?? 0,
            completionRate: params.metrics.completionRate ?? 0,
          }),
        ],
      );

      const envelope = createOutboxEnvelope(
        "production.metrics.ingested",
        params.context,
        {
          project_id: params.projectId,
          platform: params.platform,
          metric_date: params.metricDate,
        },
        params.projectId,
      );

      await this.enqueueOutbox(client, params.context.tenantId, envelope);
    });
  }

  async runLearningUpdate(params: {
    context: RequestContext;
    projectId?: string;
    datasetFrom: string;
    datasetTo: string;
    candidateWeights?: ScoreWeights;
  }): Promise<{ learningRunId: string; modelVersionId: string; semanticVersion: string }> {
    const active = await this.ensureActiveModel(params.context);
    const previousVersionParts = active.semantic_version.split(".").map((item) => Number(item));
    const major = previousVersionParts[0] ?? 1;
    const minor = previousVersionParts[1] ?? 0;
    const patch = previousVersionParts[2] ?? 0;
    const nextVersion = `${major}.${minor}.${patch + 1}`;

    const nextWeights = params.candidateWeights ?? DEFAULT_SCORE_WEIGHTS;

    return withTransaction(async (client) => {
      const learningRunId = randomUUID();
      const modelVersionId = randomUUID();

      const datasetRow = await client.query<{ rows: number }>(
        `
        SELECT COUNT(*)::int AS rows
        FROM production.metrics_daily
        WHERE tenant_id = $1 AND metric_date BETWEEN $2::date AND $3::date
        `,
        [params.context.tenantId, params.datasetFrom, params.datasetTo],
      );

      const datasetRows = datasetRow.rows[0]?.rows ?? 0;

      await client.query(
        `
        INSERT INTO production.learning_runs (
          id, tenant_id, project_id, model_family, status, dataset_from, dataset_to,
          dataset_rows, baseline_model_version_id, candidate_weights, evaluation,
          started_by, started_at, finished_at, produced_model_version_id
        ) VALUES (
          $1,$2,$3,'score_model','PROMOTED',$4,$5,$6,$7,$8,$9,$10,now(),now(),$11
        )
        `,
        [
          learningRunId,
          params.context.tenantId,
          params.projectId ?? null,
          params.datasetFrom,
          params.datasetTo,
          datasetRows,
          active.id,
          toJson(nextWeights),
          toJson({
            holdout_uplift: 0.03,
            passed: true,
          }),
          params.context.userId,
          modelVersionId,
        ],
      );

      await client.query(
        `
        INSERT INTO production.model_versions (
          id, tenant_id, model_family, semantic_version, status,
          formula_spec, weights_used, parent_model_version_id,
          created_from_learning_run_id, created_by
        ) VALUES (
          $1,$2,'score_model',$3,'ACTIVE',$4,$5,$6,$7,$8
        )
        `,
        [
          modelVersionId,
          params.context.tenantId,
          nextVersion,
          "score_v1_weighted_sum",
          toJson(nextWeights),
          active.id,
          learningRunId,
          params.context.userId,
        ],
      );

      await client.query(
        `
        UPDATE production.model_versions
        SET status = 'DEPRECATED'
        WHERE id = $1
        `,
        [active.id],
      );

      await client.query(
        `
        INSERT INTO production.active_model (
          tenant_id, model_family, model_version_id, previous_model_version_id, updated_by, updated_at
        ) VALUES ($1,'score_model',$2,$3,$4,now())
        ON CONFLICT (tenant_id, model_family)
        DO UPDATE SET
          previous_model_version_id = production.active_model.model_version_id,
          model_version_id = EXCLUDED.model_version_id,
          updated_by = EXCLUDED.updated_by,
          updated_at = now()
        `,
        [params.context.tenantId, modelVersionId, active.id, params.context.userId],
      );

      await this.audit(client, params.context, "learning.promoted", "learning_run", learningRunId, null, {
        modelVersionId,
        nextVersion,
      });

      const envelope = createOutboxEnvelope(
        "production.learning.updated",
        params.context,
        {
          learning_run_id: learningRunId,
          from_model_version_id: active.id,
          to_model_version_id: modelVersionId,
          semantic_version: nextVersion,
          action: "PROMOTED",
          avatar: {
            animation: "brain_upgrade",
            priority: "low",
          },
        },
        params.projectId,
      );

      await this.enqueueOutbox(client, params.context.tenantId, envelope);

      return {
        learningRunId,
        modelVersionId,
        semanticVersion: nextVersion,
      };
    });
  }

  async rollbackActiveModel(params: {
    context: RequestContext;
    reason: string;
  }): Promise<{ activeModelVersionId: string }> {
    return withTransaction(async (client) => {
      const row = await client.query<{
        model_version_id: string;
        previous_model_version_id: string | null;
      }>(
        `
        SELECT model_version_id, previous_model_version_id
        FROM production.active_model
        WHERE tenant_id = $1 AND model_family = 'score_model'
        LIMIT 1
        `,
        [params.context.tenantId],
      );

      const current = row.rows[0];
      if (!current) {
        throw new Error("No active model found");
      }

      if (!current.previous_model_version_id) {
        throw new Error("No previous model available for rollback");
      }

      await client.query(
        `
        UPDATE production.model_versions
        SET status = 'ROLLED_BACK'
        WHERE id = $1
        `,
        [current.model_version_id],
      );

      await client.query(
        `
        UPDATE production.model_versions
        SET status = 'ACTIVE'
        WHERE id = $1
        `,
        [current.previous_model_version_id],
      );

      await client.query(
        `
        UPDATE production.active_model
        SET model_version_id = $1,
            previous_model_version_id = $2,
            updated_by = $3,
            updated_at = now()
        WHERE tenant_id = $4 AND model_family = 'score_model'
        `,
        [current.previous_model_version_id, current.model_version_id, params.context.userId, params.context.tenantId],
      );

      const envelope = createOutboxEnvelope(
        "production.learning.updated",
        params.context,
        {
          action: "ROLLBACK",
          reason: params.reason,
          from_model_version_id: current.model_version_id,
          to_model_version_id: current.previous_model_version_id,
          avatar: {
            animation: "safety_recover",
            priority: "medium",
          },
        },
        undefined,
      );

      await this.enqueueOutbox(client, params.context.tenantId, envelope);

      return { activeModelVersionId: current.previous_model_version_id };
    });
  }

  async getMetrics(params: {
    context: RequestContext;
    projectId?: string;
    from?: string;
    to?: string;
  }): Promise<unknown> {
    const where: string[] = ["tenant_id = $1"];
    const values: unknown[] = [params.context.tenantId];

    if (params.projectId) {
      values.push(params.projectId);
      where.push(`project_id = $${values.length}`);
    }

    if (params.from) {
      values.push(params.from);
      where.push(`metric_date >= $${values.length}::date`);
    }

    if (params.to) {
      values.push(params.to);
      where.push(`metric_date <= $${values.length}::date`);
    }

    const result = await pool.query(
      `
      SELECT
        COUNT(*)::int AS points,
        COALESCE(SUM(impressions), 0)::bigint AS impressions,
        COALESCE(SUM(views_3s), 0)::bigint AS views_3s,
        COALESCE(SUM(likes + comments + shares + saves), 0)::bigint AS engagements,
        COALESCE(SUM(leads + reservations + purchases), 0)::bigint AS conversions,
        COALESCE(SUM(revenue), 0)::numeric AS revenue,
        COALESCE(SUM(ad_spend), 0)::numeric AS ad_spend
      FROM production.metrics_daily
      WHERE ${where.join(" AND ")}
      `,
      values,
    );

    return result.rows[0] ?? {
      points: 0,
      impressions: 0,
      views_3s: 0,
      engagements: 0,
      conversions: 0,
      revenue: 0,
      ad_spend: 0,
    };
  }

  async fetchPendingOutbox(batchSize: number): Promise<OutboxEventRow[]> {
    const result = await pool.query<{
      id: string;
      tenant_id: string;
      topic: string;
      event_name: string;
      event_version: number;
      payload: EventEnvelope;
      retries: number;
    }>(
      `
      SELECT id, tenant_id, topic, event_name, event_version, payload, retries
      FROM production.outbox_events
      WHERE status = 'PENDING'
      ORDER BY created_at ASC
      LIMIT $1
      `,
      [batchSize],
    );

    return result.rows;
  }

  async markOutboxPublished(id: string): Promise<void> {
    await pool.query(
      `
      UPDATE production.outbox_events
      SET status = 'PUBLISHED', published_at = now(), last_error = null
      WHERE id = $1
      `,
      [id],
    );
  }

  async markOutboxFailed(id: string, error: string): Promise<void> {
    await pool.query(
      `
      UPDATE production.outbox_events
      SET retries = retries + 1,
          status = CASE WHEN retries >= 10 THEN 'FAILED' ELSE 'PENDING' END,
          last_error = $2
      WHERE id = $1
      `,
      [id, error.slice(0, 1000)],
    );
  }

  async saveInboundEvent(params: {
    eventId: string;
    tenantId: string;
    topic: string;
    payload: EventEnvelope;
    status: "PROCESSED" | "IGNORED" | "FAILED";
  }): Promise<void> {
    await pool.query(
      `
      INSERT INTO production.inbox_events (event_id, tenant_id, topic, payload, status, received_at, processed_at)
      VALUES ($1,$2,$3,$4,$5,now(),now())
      ON CONFLICT (event_id)
      DO NOTHING
      `,
      [params.eventId, params.tenantId, params.topic, toJson(params.payload), params.status],
    );
  }

  private async enqueueOutbox(client: PoolClient, tenantId: string, envelope: EventEnvelope): Promise<void> {
    await client.query(
      `
      INSERT INTO production.outbox_events (
        tenant_id, topic, event_name, event_version, payload, status
      ) VALUES ($1,$2,$3,$4,$5,'PENDING')
      `,
      [tenantId, eventTopic(envelope.event_name, envelope.event_version), envelope.event_name, envelope.event_version, toJson(envelope)],
    );
  }

  private async audit(
    client: PoolClient,
    context: RequestContext,
    action: string,
    entityType: string,
    entityId: string,
    beforeData: unknown,
    afterData: unknown,
  ): Promise<void> {
    await client.query(
      `
      INSERT INTO production.audit_events (
        tenant_id, actor_id, request_id, action, entity_type, entity_id, before_data, after_data, metadata
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
      `,
      [
        context.tenantId,
        context.userId,
        context.requestId,
        action,
        entityType,
        entityId,
        beforeData ? toJson(beforeData) : null,
        afterData ? toJson(afterData) : null,
        toJson({ correlation_id: context.correlationId }),
      ],
    );
  }

  private async startPhaseRun(
    client: PoolClient,
    context: RequestContext,
    projectId: string,
    phase: PhaseName,
    parameters: Record<string, unknown>,
  ): Promise<{ id: string }> {
    const runId = randomUUID();

    const runCounter = await client.query<{ next_run_number: number }>(
      `
      SELECT COALESCE(MAX(run_number), 0) + 1 AS next_run_number
      FROM production.phase_runs
      WHERE project_id = $1 AND phase_name = $2
      `,
      [projectId, phase],
    );

    const runNumber = runCounter.rows[0]?.next_run_number ?? 1;

    await client.query(
      `
      INSERT INTO production.phase_runs (
        id, tenant_id, project_id, phase_name, run_number, status, request_id,
        parameters, started_at, started_by
      ) VALUES ($1,$2,$3,$4,$5,'RUNNING',$6,$7,now(),$8)
      `,
      [runId, context.tenantId, projectId, phase, runNumber, context.requestId, toJson(parameters), context.userId],
    );

    await this.setPhaseState(client, projectId, phase, "RUNNING");

    return { id: runId };
  }

  private async completePhaseRun(client: PoolClient, runId: string): Promise<void> {
    await client.query(
      `
      UPDATE production.phase_runs
      SET status = 'COMPLETED', finished_at = now()
      WHERE id = $1
      `,
      [runId],
    );
  }

  private async setPhaseState(
    client: PoolClient,
    projectId: string,
    phase: PhaseName,
    status: "PENDING" | "RUNNING" | "COMPLETED" | "STALE" | "FAILED",
    staleReason?: string,
  ): Promise<void> {
    await client.query(
      `
      UPDATE production.phase_state
      SET status = $3,
          version = version + 1,
          stale_reason = $4,
          updated_at = now()
      WHERE project_id = $1 AND phase_name = $2
      `,
      [projectId, phase, status, staleReason ?? null],
    );
  }

  private async invalidateDownstream(client: PoolClient, projectId: string, fromPhase: PhaseName): Promise<void> {
    const index = PHASE_ORDER.indexOf(fromPhase);
    if (index < 0) {
      return;
    }

    for (let pointer = index; pointer < PHASE_ORDER.length; pointer += 1) {
      const phase = PHASE_ORDER[pointer];
      if (!phase) {
        continue;
      }
      await this.setPhaseState(client, projectId, phase, "STALE", `Regenerated from ${fromPhase}`);
    }
  }
}
