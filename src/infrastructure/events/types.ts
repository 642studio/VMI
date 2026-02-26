export interface EventEnvelope<TPayload = unknown> {
  event_id: string;
  event_name: string;
  event_version: number;
  occurred_at: string;
  tenant_id: string;
  workspace_id: string;
  project_id?: string;
  correlation_id: string;
  causation_id?: string;
  trace_id?: string;
  producer: {
    module: string;
    version: string;
  };
  payload: TPayload;
}

export interface EventBus {
  publish(topic: string, envelope: EventEnvelope): Promise<void>;
  subscribe(
    topics: string[],
    handler: (topic: string, envelope: EventEnvelope) => Promise<void>,
  ): Promise<void>;
  close(): Promise<void>;
}

export interface OutboxEventRow {
  id: string;
  tenant_id: string;
  topic: string;
  event_name: string;
  event_version: number;
  payload: EventEnvelope;
  retries: number;
}
