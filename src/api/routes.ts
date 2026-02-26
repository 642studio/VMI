import type { FastifyInstance } from "fastify";

import type { ProductionService } from "../application/production-service.js";
import { buildRequestContext, getRole } from "./request-context.js";
import { hasPermission, requirePermission } from "./rbac.js";

const platformEnum = ["instagram", "tiktok", "shorts"];

export const registerRoutes = (app: FastifyInstance, service: ProductionService): void => {
  app.get("/health", async (_request, reply) => {
    await service.healthcheck();
    return reply.send({ status: "ok", module: "production-endermite" });
  });

  app.post<{
    Body: {
      name: string;
      businessType: string;
      objective: string;
      promotion?: string;
      audience: string;
      tone?: string;
      seasonality?: string;
      trendSignal?: number;
      businessTwist?: string;
      funnelHint?: "TOFU" | "MOFU" | "BOFU" | "HYBRID";
      platforms: Array<"instagram" | "tiktok" | "shorts">;
    };
  }>(
    "/production/projects",
    {
      preHandler: requirePermission("projects:create"),
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["name", "businessType", "objective", "audience", "platforms"],
          properties: {
            name: { type: "string", minLength: 1 },
            businessType: { type: "string", minLength: 1 },
            objective: { type: "string", minLength: 1 },
            promotion: { type: "string" },
            audience: { type: "string", minLength: 1 },
            tone: { type: "string" },
            seasonality: { type: "string" },
            trendSignal: { type: "number", minimum: 0, maximum: 1 },
            businessTwist: { type: "string" },
            funnelHint: { type: "string", enum: ["TOFU", "MOFU", "BOFU", "HYBRID"] },
            platforms: {
              type: "array",
              minItems: 1,
              items: { type: "string", enum: platformEnum },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const result = await service.createProject(context, request.body);
        return reply.code(201).send(result);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.get("/production/projects", { preHandler: requirePermission("projects:read") }, async (request, reply) => {
    try {
      const context = buildRequestContext(request);
      const projects = await service.listProjects(context);
      return reply.send({ projects });
    } catch (error) {
      return reply.code(400).send({ message: (error as Error).message });
    }
  });

  app.get<{ Params: { projectId: string } }>(
    "/production/projects/:projectId",
    { preHandler: requirePermission("projects:read") },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const project = await service.getProject(context, request.params.projectId);
        if (!project) {
          return reply.code(404).send({ message: "Project not found" });
        }
        return reply.send(project);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.post<{
    Body: {
      projectId: string;
      maxRecipes?: number;
      variationsPerRecipe?: number;
      selectTop?: number;
      scoreWeights?: {
        relevance: number;
        promoIntensity: number;
        platformAffinity: number;
        funnelAffinity: number;
        temporality: number;
        engagementPotential: number;
        differentiation: number;
      };
    };
  }>(
    "/production/rider",
    {
      preHandler: requirePermission("rider:generate"),
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["projectId"],
          properties: {
            projectId: { type: "string", minLength: 8 },
            maxRecipes: { type: "number", minimum: 1, maximum: 20 },
            variationsPerRecipe: { type: "number", minimum: 1, maximum: 20 },
            selectTop: { type: "number", minimum: 1, maximum: 20 },
            scoreWeights: {
              type: "object",
              additionalProperties: false,
              required: [
                "relevance",
                "promoIntensity",
                "platformAffinity",
                "funnelAffinity",
                "temporality",
                "engagementPotential",
                "differentiation",
              ],
              properties: {
                relevance: { type: "number", minimum: 0 },
                promoIntensity: { type: "number", minimum: 0 },
                platformAffinity: { type: "number", minimum: 0 },
                funnelAffinity: { type: "number", minimum: 0 },
                temporality: { type: "number", minimum: 0 },
                engagementPotential: { type: "number", minimum: 0 },
                differentiation: { type: "number", minimum: 0 },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const result = await service.generateRider(context, request.body);
        return reply.send(result);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.post<{
    Body: { projectId: string; riderId?: string };
  }>(
    "/production/optimize",
    {
      preHandler: requirePermission("optimize:generate"),
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["projectId"],
          properties: {
            projectId: { type: "string", minLength: 8 },
            riderId: { type: "string", minLength: 8 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const result = await service.optimize(context, request.body);
        return reply.send(result);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.post<{
    Body: {
      projectId?: string;
      datasetFrom: string;
      datasetTo: string;
      candidateWeights?: {
        relevance: number;
        promoIntensity: number;
        platformAffinity: number;
        funnelAffinity: number;
        temporality: number;
        engagementPotential: number;
        differentiation: number;
      };
      action?: "promote" | "rollback";
      reason?: string;
    };
  }>(
    "/production/learn",
    {
      preHandler: async (request, reply) => {
        const body = request.body as { action?: string };
        const role = getRole(request);

        if (body?.action === "rollback") {
          if (!hasPermission(role, "learn:rollback")) {
            return reply.code(403).send({ message: "Forbidden", role, permission: "learn:rollback" });
          }
          return;
        }

        if (!hasPermission(role, "learn:run")) {
          return reply.code(403).send({ message: "Forbidden", role, permission: "learn:run" });
        }
      },
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["datasetFrom", "datasetTo"],
          properties: {
            projectId: { type: "string" },
            datasetFrom: { type: "string", format: "date" },
            datasetTo: { type: "string", format: "date" },
            action: { type: "string", enum: ["promote", "rollback"] },
            reason: { type: "string" },
            candidateWeights: {
              type: "object",
              additionalProperties: false,
              required: [
                "relevance",
                "promoIntensity",
                "platformAffinity",
                "funnelAffinity",
                "temporality",
                "engagementPotential",
                "differentiation",
              ],
              properties: {
                relevance: { type: "number", minimum: 0 },
                promoIntensity: { type: "number", minimum: 0 },
                platformAffinity: { type: "number", minimum: 0 },
                funnelAffinity: { type: "number", minimum: 0 },
                temporality: { type: "number", minimum: 0 },
                engagementPotential: { type: "number", minimum: 0 },
                differentiation: { type: "number", minimum: 0 },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const result = await service.learn(context, request.body);
        return reply.send(result);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.post<{
    Body: {
      projectId: string;
      platform: "instagram" | "tiktok" | "shorts";
      metricDate: string;
      metrics: Record<string, number>;
    };
  }>(
    "/production/metrics",
    {
      preHandler: requirePermission("metrics:write"),
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["projectId", "platform", "metricDate", "metrics"],
          properties: {
            projectId: { type: "string", minLength: 8 },
            platform: { type: "string", enum: platformEnum },
            metricDate: { type: "string", format: "date" },
            metrics: { type: "object" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        await service.ingestMetrics(context, request.body);
        return reply.code(202).send({ status: "accepted" });
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );

  app.get<{
    Querystring: {
      projectId?: string;
      from?: string;
      to?: string;
    };
  }>(
    "/production/metrics",
    {
      preHandler: requirePermission("metrics:read"),
      schema: {
        querystring: {
          type: "object",
          additionalProperties: false,
          properties: {
            projectId: { type: "string" },
            from: { type: "string", format: "date" },
            to: { type: "string", format: "date" },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const context = buildRequestContext(request);
        const metrics = await service.metrics(context, request.query);
        return reply.send(metrics);
      } catch (error) {
        return reply.code(400).send({ message: (error as Error).message });
      }
    },
  );
};
