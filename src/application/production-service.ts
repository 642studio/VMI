import { deterministicFilter } from "../domain/deterministic-filter.js";
import { optimizeProduction } from "../domain/production-optimizer.js";
import { buildIdeaBatch } from "../domain/recipe-engine.js";
import { consolidateRider } from "../domain/rider-consolidator.js";
import { generateTechnicalScripts } from "../domain/structured-generator.js";
import type { ScoreWeights } from "../domain/types.js";
import { ProductionRepository, type CreateProjectInput, type RequestContext } from "../persistence/production-repository.js";

interface GenerateRiderInput {
  projectId: string;
  maxRecipes?: number;
  variationsPerRecipe?: number;
  selectTop?: number;
  scoreWeights?: ScoreWeights;
}

interface OptimizeInput {
  projectId: string;
  riderId?: string;
}

interface LearnInput {
  projectId?: string;
  datasetFrom: string;
  datasetTo: string;
  candidateWeights?: ScoreWeights;
  action?: "promote" | "rollback";
  reason?: string;
}

interface IngestMetricsInput {
  projectId: string;
  platform: "instagram" | "tiktok" | "shorts";
  metricDate: string;
  metrics: Record<string, number>;
}

export class ProductionService {
  constructor(private readonly repository: ProductionRepository) {}

  async healthcheck(): Promise<void> {
    await this.repository.registerModuleHeartbeat();
  }

  async createProject(context: RequestContext, input: CreateProjectInput): Promise<{ id: string }> {
    await this.repository.syncRecipeCatalog(context.tenantId);
    await this.repository.ensureActiveModel(context);

    return this.repository.createProject(context, input);
  }

  async listProjects(context: RequestContext): Promise<unknown[]> {
    return this.repository.listProjects(context);
  }

  async getProject(context: RequestContext, projectId: string): Promise<unknown | null> {
    return this.repository.getProject(context, projectId);
  }

  async generateRider(context: RequestContext, input: GenerateRiderInput): Promise<{
    riderId: string;
    riderVersion: number;
    selectedVariationIds: string[];
    totalVariations: number;
    totalVideos: number;
  }> {
    await this.repository.syncRecipeCatalog(context.tenantId);

    const strategicInput = await this.repository.getProjectStrategicInput(context, input.projectId);
    if (!strategicInput) {
      throw new Error(`Project ${input.projectId} not found`);
    }

    const contract = deterministicFilter(strategicInput);
    if (!contract.valid) {
      throw new Error(
        `Deterministic filter failed: ${contract.violations.map((item) => item.message).join(" | ")}`,
      );
    }

    const activeModel = await this.repository.ensureActiveModel(context);
    const effectiveWeights = input.scoreWeights ?? activeModel.weights_used;

    const ideaBatch = buildIdeaBatch(contract, {
      strategicInput,
      maxRecipes: input.maxRecipes,
      variationsPerRecipe: input.variationsPerRecipe,
      weights: effectiveWeights,
    });

    const selectTop = input.selectTop ?? 3;
    const selectedVariationIds = [...ideaBatch.variations]
      .sort((left, right) => right.score - left.score)
      .slice(0, selectTop)
      .map((variation) => variation.variationId);

    const selected = ideaBatch.variations.filter((variation) => selectedVariationIds.includes(variation.variationId));

    const scripts = generateTechnicalScripts(contract, selected);
    const rider = consolidateRider(
      input.projectId,
      contract.businessType,
      contract.normalizedObjective,
      scripts,
      1,
    );

    const persisted = await this.repository.persistRiderFlow({
      context,
      projectId: input.projectId,
      strategicInput,
      contract,
      ideaBatch,
      selectedVariationIds,
      scripts,
      rider,
      modelVersionId: activeModel.id,
    });

    return {
      riderId: persisted.riderId,
      riderVersion: persisted.riderVersion,
      selectedVariationIds,
      totalVariations: ideaBatch.variations.length,
      totalVideos: scripts.length,
    };
  }

  async optimize(context: RequestContext, input: OptimizeInput): Promise<{
    planId: string;
    version: number;
    totals: {
      uniqueScenes: number;
      locations: number;
      actors: number;
      products: number;
      props: number;
      technicalResources: number;
    };
  }> {
    const scripts = await this.repository.getLatestRiderScripts(context, input.projectId);
    const riderId = input.riderId ?? (await this.repository.getLatestRiderId(context, input.projectId));

    if (!riderId) {
      throw new Error("No rider found for optimization");
    }

    const plan = optimizeProduction(scripts);

    const persisted = await this.repository.persistProductionPlan({
      context,
      projectId: input.projectId,
      riderId,
      plan,
    });

    return {
      planId: persisted.planId,
      version: persisted.version,
      totals: {
        uniqueScenes: plan.totalUniqueScenes,
        locations: plan.totalLocations,
        actors: plan.totalActorsNeeded,
        products: plan.totalProducts,
        props: plan.totalProps,
        technicalResources: plan.totalTechnicalResources,
      },
    };
  }

  async learn(context: RequestContext, input: LearnInput): Promise<unknown> {
    if (input.action === "rollback") {
      return this.repository.rollbackActiveModel({
        context,
        reason: input.reason ?? "Manual rollback",
      });
    }

    return this.repository.runLearningUpdate({
      context,
      projectId: input.projectId,
      datasetFrom: input.datasetFrom,
      datasetTo: input.datasetTo,
      candidateWeights: input.candidateWeights,
    });
  }

  async ingestMetrics(context: RequestContext, input: IngestMetricsInput): Promise<void> {
    await this.repository.ingestMetrics({
      context,
      projectId: input.projectId,
      platform: input.platform,
      metricDate: input.metricDate,
      metrics: input.metrics,
    });
  }

  async metrics(context: RequestContext, filters: {
    projectId?: string;
    from?: string;
    to?: string;
  }): Promise<unknown> {
    return this.repository.getMetrics({
      context,
      projectId: filters.projectId,
      from: filters.from,
      to: filters.to,
    });
  }
}
