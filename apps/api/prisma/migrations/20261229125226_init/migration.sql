BEGIN;

-- Esquema generado por Prisma Migrate.
-- CreateEnum
CREATE TYPE "adventure_run_status" AS ENUM ('ACTIVE', 'COMPLETED', 'FAILED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "combat_status" AS ENUM ('ACTIVE', 'VICTORY', 'DEFEAT');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "username" VARCHAR(50) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "parties" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "user_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "gold" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "characters" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "party_id" UUID NOT NULL,
    "name" VARCHAR(50) NOT NULL,
    "class_id" VARCHAR(50) NOT NULL,
    "companion_id" VARCHAR(100),
    "is_protagonist" BOOLEAN NOT NULL DEFAULT false,
    "party_slot" SMALLINT,
    "level" SMALLINT NOT NULL DEFAULT 1,
    "experience" INTEGER NOT NULL DEFAULT 0,
    "strength" SMALLINT NOT NULL,
    "dexterity" SMALLINT NOT NULL,
    "constitution" SMALLINT NOT NULL,
    "intelligence" SMALLINT NOT NULL,
    "wisdom" SMALLINT NOT NULL,
    "charisma" SMALLINT NOT NULL,
    "max_hp" SMALLINT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "characters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adventure_runs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "party_id" UUID NOT NULL,
    "adventure_id" VARCHAR(100) NOT NULL,
    "content_version" VARCHAR(30) NOT NULL,
    "status" "adventure_run_status" NOT NULL DEFAULT 'ACTIVE',
    "started_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "adventure_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "combats" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "adventure_run_id" UUID NOT NULL,
    "encounter_id" VARCHAR(100) NOT NULL,
    "encounter_index" SMALLINT NOT NULL,
    "status" "combat_status" NOT NULL DEFAULT 'ACTIVE',
    "snapshot" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "combats_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "parties_user_id_key" ON "parties"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "characters_party_id_party_slot_key" ON "characters"("party_id", "party_slot");

-- CreateIndex
CREATE UNIQUE INDEX "characters_party_id_companion_id_key" ON "characters"("party_id", "companion_id");

-- CreateIndex
CREATE INDEX "adventure_runs_party_id_idx" ON "adventure_runs"("party_id");

-- CreateIndex
CREATE UNIQUE INDEX "combats_adventure_run_id_encounter_index_key" ON "combats"("adventure_run_id", "encounter_index");

-- AddForeignKey
ALTER TABLE "parties" ADD CONSTRAINT "parties_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "characters" ADD CONSTRAINT "characters_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adventure_runs" ADD CONSTRAINT "adventure_runs_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "parties"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "combats" ADD CONSTRAINT "combats_adventure_run_id_fkey" FOREIGN KEY ("adventure_run_id") REFERENCES "adventure_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- SQL manual. Estos índices permiten conservar las filas que no cumplen el predicado.
-- La aplicación deberá crear el protagonista junto al grupo. Aquí se garantiza como máximo uno.
CREATE UNIQUE INDEX characters_one_protagonist_per_party
    ON characters (party_id) WHERE is_protagonist = TRUE;

-- El historial no impide iniciar otra aventura ni pasar al siguiente combate.
CREATE UNIQUE INDEX adventure_runs_one_active_per_party
    ON adventure_runs (party_id) WHERE status = 'ACTIVE';
CREATE UNIQUE INDEX combats_one_active_per_adventure
    ON combats (adventure_run_id) WHERE status = 'ACTIVE';

-- El saldo es común a todo el grupo y no admite deuda.
ALTER TABLE parties
    ADD CONSTRAINT parties_gold_check CHECK (gold >= 0);

-- Límites de progresión, salud y atributos. Las reservas carecen de posición.
-- Un protagonista no puede identificarse como compañero reclutable.
ALTER TABLE characters
    ADD CONSTRAINT characters_level_check CHECK (level BETWEEN 1 AND 20),
    ADD CONSTRAINT characters_experience_check CHECK (experience >= 0),
    ADD CONSTRAINT characters_max_hp_check CHECK (max_hp > 0),
    ADD CONSTRAINT characters_strength_check CHECK (strength > 0),
    ADD CONSTRAINT characters_dexterity_check CHECK (dexterity > 0),
    ADD CONSTRAINT characters_constitution_check CHECK (constitution > 0),
    ADD CONSTRAINT characters_intelligence_check CHECK (intelligence > 0),
    ADD CONSTRAINT characters_wisdom_check CHECK (wisdom > 0),
    ADD CONSTRAINT characters_charisma_check CHECK (charisma > 0),
    ADD CONSTRAINT characters_party_slot_check CHECK (party_slot IS NULL OR party_slot >= 0),
    ADD CONSTRAINT characters_protagonist_companion_check CHECK (NOT is_protagonist OR companion_id IS NULL);

-- El orden del encuentro y la revisión para concurrencia empiezan en cero.
ALTER TABLE combats
    ADD CONSTRAINT combats_encounter_index_check CHECK (encounter_index >= 0),
    ADD CONSTRAINT combats_version_check CHECK (version >= 0);

COMMIT;
