-- C-01 (design change doc p40): the 2-step ticket is single-use and short-lived.
-- Each ticket is a row; verify consumes it once (row-level, race-safe). Wrong codes count toward lockout.
CREATE TABLE "mfa_tickets" (
    "jti"         UUID        NOT NULL,
    "user_id"     BIGINT      NOT NULL,
    "expires_at"  TIMESTAMPTZ NOT NULL,
    "consumed_at" TIMESTAMPTZ,
    "created_at"  TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "mfa_tickets_pkey" PRIMARY KEY ("jti"),
    CONSTRAINT "mfa_tickets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "mfa_tickets_user_id_idx" ON "mfa_tickets"("user_id");
