import type { FastifyBaseLogger } from "fastify";

import { env } from "../config/env.js";
import type { EventBus } from "../infrastructure/events/types.js";
import { ProductionRepository } from "../persistence/production-repository.js";

export class OutboxPublisher {
  private timer: NodeJS.Timeout | null = null;

  private running = false;

  constructor(
    private readonly repository: ProductionRepository,
    private readonly eventBus: EventBus,
    private readonly logger: FastifyBaseLogger,
  ) {}

  start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.flush();
    }, env.outbox.publishIntervalMs);

    this.timer.unref();
  }

  async flush(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      const events = await this.repository.fetchPendingOutbox(env.outbox.batchSize);

      for (const event of events) {
        try {
          await this.eventBus.publish(event.topic, event.payload);
          await this.repository.markOutboxPublished(event.id);
        } catch (error) {
          await this.repository.markOutboxFailed(event.id, (error as Error).message);
          this.logger.error(
            {
              outbox_event_id: event.id,
              topic: event.topic,
              error,
            },
            "outbox_publish_failed",
          );
        }
      }
    } catch (error) {
      this.logger.error({ error }, "outbox_flush_failed");
    } finally {
      this.running = false;
    }
  }

  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}
