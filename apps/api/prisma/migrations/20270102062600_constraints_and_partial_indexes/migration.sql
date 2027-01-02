CREATE UNIQUE INDEX "events_endpoint_id_idempotency_key_key"
  ON "events" ("endpoint_id", "idempotency_key")
  WHERE "idempotency_key" IS NOT NULL;

CREATE INDEX "deliveries_pending_unsent_idx"
  ON "deliveries" ("created_at")
  WHERE "status" = 'PENDING' AND "enqueued_at" IS NULL;

CREATE INDEX "deliveries_processing_stale_idx"
  ON "deliveries" ("updated_at")
  WHERE "status" = 'PROCESSING';

ALTER TABLE "destinations"
  ADD CONSTRAINT "destinations_timeout_ms_check"
  CHECK ("timeout_ms" BETWEEN 1000 AND 30000);

ALTER TABLE "destinations"
  ADD CONSTRAINT "destinations_max_attempts_check"
  CHECK ("max_attempts" BETWEEN 1 AND 20);

ALTER TABLE "destinations"
  ADD CONSTRAINT "destinations_rate_limit_per_sec_check"
  CHECK ("rate_limit_per_sec" IS NULL OR "rate_limit_per_sec" BETWEEN 1 AND 1000);
