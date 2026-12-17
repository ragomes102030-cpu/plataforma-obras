-- COMPROMISSO SEMANAL POR EQUIPE/FRONTE: a mesma atividade pode ter um
-- compromisso por equipe e uma por frente na mesma semana. A antiga chave
-- única (atividade/semana) somava duas equipes num só voto no PPC.
ALTER TABLE "weekly_commitments" ADD COLUMN "teamId" integer REFERENCES "public"."production_teams"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "weekly_commitments" ADD COLUMN "frontId" integer REFERENCES "public"."production_fronts"("id") ON DELETE SET NULL;
--> statement-breakpoint
DROP INDEX IF EXISTS "weekly_commitments_activity_week_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_commitments_scope_uq" ON "weekly_commitments" USING btree ("activityId","weekStart",coalesce("teamId",0),coalesce("frontId",0));
--> statement-breakpoint