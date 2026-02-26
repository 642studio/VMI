import type { FastifyBaseLogger } from "fastify";

import { env } from "../../config/env.js";
import { NatsEventBus } from "./nats-event-bus.js";
import { NoopEventBus } from "./noop-event-bus.js";
import { RedisEventBus } from "./redis-event-bus.js";
import type { EventBus } from "./types.js";

export const createEventBus = (logger: FastifyBaseLogger): EventBus => {
  if (env.eventBus.driver === "nats") {
    return new NatsEventBus(logger);
  }

  if (env.eventBus.driver === "redis") {
    return new RedisEventBus(logger);
  }

  return new NoopEventBus(logger);
};
