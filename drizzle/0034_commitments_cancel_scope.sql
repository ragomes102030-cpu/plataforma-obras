-- COMPROMISSO CANCELADO NAO OCUPA A SEMANA:
-- depois de cancelar, a nova previsao pode reutilizar a mesma atividade/equipe/frente.
DROP INDEX IF EXISTS "weekly_commitments_scope_uq";
--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_commitments_scope_uq" ON "weekly_commitments" USING btree ("activityId","weekStart",coalesce("teamId",0),coalesce("frontId",0)) WHERE "status" <> 'cancelado';
--> statement-breakpoint