BEGIN;

ALTER TABLE "campaign_runs"
    ADD COLUMN "current_node_id" TEXT,
    ADD COLUMN "narrative_state" JSONB,
    ADD CONSTRAINT "campaign_runs_narrative_pair_check" CHECK (
        (current_node_id IS NULL AND narrative_state IS NULL) IS TRUE
        OR (
            current_node_id IS NOT NULL AND narrative_state IS NOT NULL
            AND char_length(current_node_id) BETWEEN 1 AND 64
            AND current_node_id COLLATE "C" ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$'
            AND current_node_id NOT IN ('constructor', 'prototype')
            AND jsonb_typeof(narrative_state) = 'object'
            AND narrative_state ? 'schemaVersion'
            AND narrative_state ? 'variables'
            AND jsonb_typeof(narrative_state->'variables') = 'object'
            AND jsonb_typeof(narrative_state->'schemaVersion') = 'number'
            AND narrative_state->'schemaVersion' = '1'::jsonb
            AND narrative_state->>'schemaVersion' = '1'
        ) IS TRUE
    );

CREATE TABLE "campaign_decisions" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "campaign_run_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "content_version" TEXT NOT NULL,
    "from_node_id" TEXT NOT NULL,
    "choice_id" TEXT NOT NULL,
    "to_node_id" TEXT NOT NULL,
    "version_before" INTEGER NOT NULL,
    "version_after" INTEGER NOT NULL,
    "request_key" UUID NOT NULL,
    "request_fingerprint" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "campaign_decisions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "campaign_decisions_content_version_check" CHECK (btrim(content_version, E' \t\r\n') <> ''),
    CONSTRAINT "campaign_decisions_from_node_id_check" CHECK (
        char_length(from_node_id) BETWEEN 1 AND 64
        AND from_node_id COLLATE "C" ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$'
        AND from_node_id NOT IN ('constructor', 'prototype')
    ),
    CONSTRAINT "campaign_decisions_choice_id_check" CHECK (
        char_length(choice_id) BETWEEN 1 AND 64
        AND choice_id COLLATE "C" ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$'
        AND choice_id NOT IN ('constructor', 'prototype')
    ),
    CONSTRAINT "campaign_decisions_to_node_id_check" CHECK (
        char_length(to_node_id) BETWEEN 1 AND 64
        AND to_node_id COLLATE "C" ~ '^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$'
        AND to_node_id NOT IN ('constructor', 'prototype')
    ),
    CONSTRAINT "campaign_decisions_distinct_nodes_check" CHECK (from_node_id <> to_node_id),
    CONSTRAINT "campaign_decisions_request_fingerprint_check" CHECK (
        request_fingerprint COLLATE "C" ~ '^[0-9a-f]{64}$'
    ),
    CONSTRAINT "campaign_decisions_version_before_check" CHECK (version_before BETWEEN 0 AND 2147483646),
    CONSTRAINT "campaign_decisions_version_after_check" CHECK (version_after BETWEEN 1 AND 2147483647),
    CONSTRAINT "campaign_decisions_version_step_check" CHECK (version_after::bigint = version_before::bigint + 1)
);

CREATE UNIQUE INDEX "campaign_decisions_user_request_key_key" ON "campaign_decisions"("user_id", "request_key");

CREATE UNIQUE INDEX "campaign_decisions_run_version_after_key" ON "campaign_decisions"("campaign_run_id", "version_after");

ALTER TABLE "campaign_decisions" ADD CONSTRAINT "campaign_decisions_campaign_run_id_user_id_fkey" FOREIGN KEY ("campaign_run_id", "user_id") REFERENCES "campaign_runs"("id", "user_id") MATCH SIMPLE ON DELETE RESTRICT ON UPDATE RESTRICT;

CREATE FUNCTION reject_campaign_decisions_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Campaign decisions are append-only'
        USING ERRCODE = '23514', CONSTRAINT = 'campaign_decisions_append_only';
END;
$$;

CREATE TRIGGER campaign_decisions_append_only
    BEFORE UPDATE OR DELETE ON campaign_decisions
    FOR EACH ROW EXECUTE FUNCTION reject_campaign_decisions_mutation();

COMMIT;
