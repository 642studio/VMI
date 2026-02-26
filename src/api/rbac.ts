import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from "fastify";

import { getRole } from "./request-context.js";

const POLICY: Record<string, string[]> = {
  "projects:create": ["core.admin", "production.strategist"],
  "projects:read": ["core.admin", "production.strategist", "production.producer", "production.analyst", "viewer"],
  "rider:generate": ["core.admin", "production.strategist"],
  "optimize:generate": ["core.admin", "production.producer", "production.strategist"],
  "learn:run": ["core.admin", "production.analyst"],
  "learn:rollback": ["core.admin"],
  "metrics:read": ["core.admin", "production.strategist", "production.producer", "production.analyst", "viewer"],
  "metrics:write": ["core.admin", "production.analyst"],
};

export const requirePermission = (permission: keyof typeof POLICY): preHandlerHookHandler => {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const role = getRole(request);
    const allowed = POLICY[permission] ?? [];

    if (!allowed.includes(role)) {
      reply.code(403).send({
        message: "Forbidden",
        role,
        permission,
      });
      return;
    }
  };
};

export const hasPermission = (role: string, permission: keyof typeof POLICY): boolean => {
  const allowed = POLICY[permission] ?? [];
  return allowed.includes(role);
};
