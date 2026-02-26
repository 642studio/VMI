import type { FastifyBaseLogger } from "fastify";
import { connect, JSONCodec, type NatsConnection, type Subscription } from "nats";

import { env } from "../../config/env.js";
import type { EventBus, EventEnvelope } from "./types.js";

export class NatsEventBus implements EventBus {
  private connection: NatsConnection | null = null;

  private readonly codec = JSONCodec<EventEnvelope>();

  private readonly subscriptions: Subscription[] = [];

  constructor(private readonly logger: FastifyBaseLogger) {}

  private async getConnection(): Promise<NatsConnection> {
    if (this.connection) {
      return this.connection;
    }

    this.connection = await connect({ servers: env.eventBus.natsUrl });
    this.logger.info({ url: env.eventBus.natsUrl }, "nats_connected");
    return this.connection;
  }

  async publish(topic: string, envelope: EventEnvelope): Promise<void> {
    const connection = await this.getConnection();
    connection.publish(topic, this.codec.encode(envelope));
  }

  async subscribe(
    topics: string[],
    handler: (topic: string, envelope: EventEnvelope) => Promise<void>,
  ): Promise<void> {
    const connection = await this.getConnection();

    for (const topic of topics) {
      const subscription = connection.subscribe(topic);
      this.subscriptions.push(subscription);

      void (async () => {
        for await (const message of subscription) {
          try {
            const envelope = this.codec.decode(message.data);
            await handler(topic, envelope);
          } catch (error) {
            this.logger.error({ error, topic }, "nats_subscriber_error");
          }
        }
      })();
    }
  }

  async close(): Promise<void> {
    for (const subscription of this.subscriptions) {
      subscription.unsubscribe();
    }

    if (this.connection) {
      await this.connection.close();
      this.connection = null;
    }
  }
}
