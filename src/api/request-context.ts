import type { FastifyRequest } from "fastify";

import type { RequestContext } from "../persistence/production-repository.js";

const getHeader = (request: FastifyRequest, name: string): string | undefined => {
  const value = request.headers[name.toLowerCase()];
  if (Array.isArray(value)) {
    return value[0];
  }
  if (typeof value === "string") {
    return value;
  }
  return undefined;
};

export const buildRequestContext = (request: FastifyRequest): RequestContext => {
  const tenantId = getHeader(request, "x-tenant-id") ?? "00000000-0000-0000-0000-000000000001";
  const workspaceId = getHeader(request, "x-workspace-id") ?? "00000000-0000-0000-0000-000000000001";
  const userId = getHeader(request, "x-user-id") ?? "system";
  const requestId = request.id;
  const correlationId = getHeader(request, "x-correlation-id") ?? request.id;

  return {
    tenantId,
    workspaceId,
    userId,
    requestId,
    correlationId,
  };
};

export const getRole = (request: FastifyRequest): string => {
  return getHeader(request, "x-role") ?? "viewer";
};
