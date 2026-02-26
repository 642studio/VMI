import Fastify, { type FastifyInstance } from "fastify";

import { InboundEventConsumer } from "./application/inbound-event-consumer.js";
import { OutboxPublisher } from "./application/outbox-publisher.js";
import { ProductionService } from "./application/production-service.js";
import { registerRoutes } from "./api/routes.js";
import { runMigrations } from "./infrastructure/db/migrator.js";
import { pool } from "./infrastructure/db/pool.js";
import { createEventBus } from "./infrastructure/events/event-bus-factory.js";
import { ProductionRepository } from "./persistence/production-repository.js";

export const buildApp = async (): Promise<FastifyInstance> => {
  const app = Fastify({ logger: true });

  if (process.env.AUTO_MIGRATE !== "false") {
    const applied = await runMigrations();
    if (applied.length > 0) {
      app.log.info({ applied }, "db_migrations_applied");
    }
  }

  const repository = new ProductionRepository();
  const service = new ProductionService(repository);
  const eventBus = createEventBus(app.log);
  const outboxPublisher = new OutboxPublisher(repository, eventBus, app.log);
  const inboundConsumer = new InboundEventConsumer(repository, eventBus, app.log);

  registerRoutes(app, service);

  outboxPublisher.start();
  void inboundConsumer.start().catch((error) => {
    app.log.error({ error }, "inbound_consumer_start_failed");
  });

  app.addHook("onClose", async () => {
    await outboxPublisher.stop();
    await eventBus.close();
    await pool.end();
  });

  return app;
};
