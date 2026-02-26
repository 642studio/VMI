import type { FastifyBaseLogger } from "fastify";

import type { EventBus, EventEnvelope } from "../infrastructure/events/types.js";
import { ProductionRepository } from "../persistence/production-repository.js";

const SUBSCRIBED_TOPICS = [
  "veridis.vision.detection.v1",
  "veridis.news.generated.v1",
  "veridis.social.metrics.updated.v1",
  "veridis.core.user.action.v1",
];

export class InboundEventConsumer {
  constructor(
    private readonly repository: ProductionRepository,
    private readonly eventBus: EventBus,
    private readonly logger: FastifyBaseLogger,
  ) {}

  async start(): Promise<void> {
    await this.eventBus.subscribe(SUBSCRIBED_TOPICS, async (topic, envelope) => {
      await this.handle(topic, envelope);
    });

    this.logger.info({ topics: SUBSCRIBED_TOPICS }, "inbound_event_consumer_started");
  }

  private async handle(topic: string, envelope: EventEnvelope): Promise<void> {
    const tenantId = envelope.tenant_id;

    if (!tenantId) {
      this.logger.warn({ topic, event_id: envelope.event_id }, "inbound_event_missing_tenant");
      return;
    }

    let status: "PROCESSED" | "IGNORED" | "FAILED" = "PROCESSED";

    try {
      if (topic === "veridis.core.user.action.v1") {
        this.logger.info(
          {
            topic,
            event_id: envelope.event_id,
            action: (envelope.payload as Record<string, unknown>)?.action,
          },
          "core_user_action_received",
        );
      }

      await this.repository.saveInboundEvent({
        eventId: envelope.event_id,
        tenantId,
        topic,
        payload: envelope,
        status,
      });
    } catch (error) {
      status = "FAILED";
      await this.repository.saveInboundEvent({
        eventId: envelope.event_id,
        tenantId,
        topic,
        payload: envelope,
        status,
      });

      this.logger.error(
        {
          topic,
          event_id: envelope.event_id,
          error,
        },
        "inbound_event_failed",
      );
    }
  }
}
