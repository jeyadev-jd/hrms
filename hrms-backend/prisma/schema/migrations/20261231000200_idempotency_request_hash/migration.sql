-- D-07: same Idempotency-Key + same body replays; same key + different body is rejected.
ALTER TABLE "idempotency_keys" ADD COLUMN "request_hash" CHAR(64);
