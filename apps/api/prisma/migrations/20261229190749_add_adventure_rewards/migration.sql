-- CreateTable
CREATE TABLE "adventure_rewards" (
    "adventure_run_id" UUID NOT NULL,
    "gold" INTEGER NOT NULL,
    "experience_grants" JSONB NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adventure_rewards_pkey" PRIMARY KEY ("adventure_run_id"),
    CONSTRAINT "adventure_rewards_gold_check" CHECK ("gold" >= 0),
    CONSTRAINT "adventure_rewards_experience_grants_check" CHECK (jsonb_typeof("experience_grants") = 'object')
);

-- AddForeignKey
ALTER TABLE "adventure_rewards" ADD CONSTRAINT "adventure_rewards_adventure_run_id_fkey" FOREIGN KEY ("adventure_run_id") REFERENCES "adventure_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
