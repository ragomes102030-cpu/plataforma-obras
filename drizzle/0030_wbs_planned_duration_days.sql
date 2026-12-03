-- Prazo lido no documento da obra (planilha, memorial) guardado no pacote da EAP.
-- Sem esta coluna o prazo existia na extração e morria antes de virar duração da
-- atividade, e o engenheiro redigitava o número que já estava no arquivo.
ALTER TABLE "wbs_nodes" ADD COLUMN "plannedDurationDays" integer;
