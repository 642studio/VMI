import type { FastifyBaseLogger } from "fastify";

import type { EventBus, EventEnvelope } from "./types.js";

export class NoopEventBus implements EventBus {
  constructor(private readonly logger: FastifyBaseLogger) {}

  async publish(topic: string, envelope: EventEnvelope): Promise<void> {
    this.logger.info(
      {
        topic,
        event_name: envelope.event_name,
        event_id: envelope.event_id,
      },
      "noop_event_bus_publish",
    );
  }

  async subscribe(): Promise<void> {
    this.logger.info("noop_event_bus_subscribe");
  }

  async close(): Promise<void> {
    this.logger.info("noop_event_bus_close");
  }
}
