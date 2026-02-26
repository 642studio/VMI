const required = (key: string, fallback?: string): string => {
  const value = process.env[key] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
};

export const env = {
  nodeEnv: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 4000),
  db: {
    host: required("DB_HOST", "127.0.0.1"),
    port: Number(process.env.DB_PORT ?? 5432),
    name: required("DB_NAME", "veridis"),
    user: required("DB_USER", "postgres"),
    password: required("DB_PASSWORD", "postgres"),
    ssl: process.env.DB_SSL === "true",
  },
  eventBus: {
    driver: process.env.EVENT_BUS_DRIVER ?? "noop",
    natsUrl: process.env.NATS_URL ?? "nats://127.0.0.1:4222",
    redisUrl: process.env.REDIS_URL ?? "redis://127.0.0.1:6379",
  },
  outbox: {
    publishIntervalMs: Number(process.env.OUTBOX_PUBLISH_INTERVAL_MS ?? 2000),
    batchSize: Number(process.env.OUTBOX_BATCH_SIZE ?? 50),
  },
};
