import type { FastifyBaseLogger } from "fastify";
import { Redis, type Redis as RedisClient } from "ioredis";

import { env } from "../../config/env.js";
import type { EventBus, EventEnvelope } from "./types.js";

const topicToStream = (topic: string): string => topic.replace(/\./g, ":");

export class RedisEventBus implements EventBus {
  private readonly publisher: RedisClient;

  private readonly subscriber: RedisClient;

  constructor(private readonly logger: FastifyBaseLogger) {
    this.publisher = new Redis(env.eventBus.redisUrl);
    this.subscriber = new Redis(env.eventBus.redisUrl);
  }

  async publish(topic: string, envelope: EventEnvelope): Promise<void> {
    const channel = topicToStream(topic);
    await this.publisher.publish(channel, JSON.stringify(envelope));
  }

  async subscribe(
    topics: string[],
    handler: (topic: string, envelope: EventEnvelope) => Promise<void>,
  ): Promise<void> {
    for (const topic of topics) {
      const channel = topicToStream(topic);
      await this.subscriber.subscribe(channel);
    }

    this.subscriber.on("message", (channel: string, message: string) => {
      const topic = channel.replace(/:/g, ".");
      let envelope: EventEnvelope;

      try {
        envelope = JSON.parse(message) as EventEnvelope;
      } catch (error) {
        this.logger.error({ error, channel }, "redis_subscriber_parse_error");
        return;
      }

      void handler(topic, envelope).catch((error) => {
        this.logger.error({ error, topic }, "redis_subscriber_handler_error");
      });
    });
  }

  async close(): Promise<void> {
    await this.publisher.quit();
    await this.subscriber.quit();
  }
}
