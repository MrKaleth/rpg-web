BEGIN;

-- CreateEnum
CREATE TYPE "campaign_run_status" AS ENUM ('ACTIVE', 'SUCCESSION_PENDING', 'ENDED');

-- AlterTable
ALTER TABLE "characters" ADD COLUMN "protagonist_ordinal" INTEGER;

-- AlterTable
ALTER TABLE "parties" ADD COLUMN "campaign_run_id" UUID;

-- CreateTable
CREATE TABLE "campaign_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "campaign_id" TEXT NOT NULL,
    "content_version" TEXT NOT NULL,
    "ruleset_version" TEXT NOT NULL,
    "progression_mode" TEXT NOT NULL,
    "status" "campaign_run_status" NOT NULL DEFAULT 'ACTIVE',
    "outcome" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "creation_key" UUID NOT NULL,
    "creation_fingerprint" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "ended_at" TIMESTAMPTZ(3),

    CONSTRAINT "campaign_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaign_runs_user_id_created_at_id_idx" ON "campaign_runs"("user_id", "created_at" DESC, "id" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "campaign_runs_id_user_id_key" ON "campaign_runs"("id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_runs_user_creation_key_key" ON "campaign_runs"("user_id", "creation_key");

-- CreateIndex
CREATE UNIQUE INDEX "characters_party_id_protagonist_ordinal_key" ON "characters"("party_id", "protagonist_ordinal");

-- CreateIndex
CREATE UNIQUE INDEX "parties_campaign_run_id_key" ON "parties"("campaign_run_id");

-- CreateIndex
CREATE INDEX "parties_user_id_idx" ON "parties"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "parties_campaign_run_id_user_id_key" ON "parties"("campaign_run_id", "user_id");

-- AddForeignKey
ALTER TABLE "campaign_runs" ADD CONSTRAINT "campaign_runs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_campaign_run_id_user_id_fkey" FOREIGN KEY ("campaign_run_id", "user_id") REFERENCES "campaign_runs"("id", "user_id") MATCH SIMPLE ON DELETE RESTRICT ON UPDATE RESTRICT;

-- Garantías manuales que el esquema Prisma no representa.
ALTER TABLE campaign_runs
    ADD CONSTRAINT campaign_runs_version_check CHECK (version >= 0),
    ADD CONSTRAINT campaign_runs_campaign_id_check CHECK (btrim(campaign_id, E' \t\r\n') <> ''),
    ADD CONSTRAINT campaign_runs_content_version_check CHECK (btrim(content_version, E' \t\r\n') <> ''),
    ADD CONSTRAINT campaign_runs_ruleset_version_check CHECK (btrim(ruleset_version, E' \t\r\n') <> ''),
    ADD CONSTRAINT campaign_runs_progression_mode_check CHECK (progression_mode = 'XP'),
    ADD CONSTRAINT campaign_runs_creation_fingerprint_check CHECK (creation_fingerprint ~ '^[0-9a-f]{64}$'),
    ADD CONSTRAINT campaign_runs_updated_at_check CHECK (updated_at >= created_at),
    ADD CONSTRAINT campaign_runs_status_check CHECK (
        (status IN ('ACTIVE', 'SUCCESSION_PENDING') AND outcome IS NULL AND ended_at IS NULL)
        OR (status = 'ENDED' AND outcome IS NOT NULL AND btrim(outcome, E' \t\r\n') <> ''
            AND ended_at IS NOT NULL AND ended_at >= created_at)
    );

ALTER TABLE characters
    ADD CONSTRAINT characters_protagonist_ordinal_check CHECK (protagonist_ordinal IS NULL OR protagonist_ordinal >= 1),
    ADD CONSTRAINT characters_ordinal_companion_check CHECK (protagonist_ordinal IS NULL OR companion_id IS NULL),
    ADD CONSTRAINT characters_ordinal_historical_slot_check CHECK (protagonist_ordinal IS NULL OR is_protagonist OR party_slot IS NULL),
    ADD CONSTRAINT characters_ordinal_current_slot_check CHECK (
        protagonist_ordinal IS NULL OR NOT is_protagonist OR party_slot IS NOT DISTINCT FROM 0
    );

ALTER TABLE parties
    ADD CONSTRAINT parties_campaign_gold_check CHECK (campaign_run_id IS NULL OR gold = 0);

-- La exclusividad del modo clásico queda protegida antes de retirar el índice global de 7C.
CREATE UNIQUE INDEX parties_one_classic_per_user ON parties (user_id) WHERE campaign_run_id IS NULL;
DROP INDEX "parties_user_id_key";

COMMIT;
