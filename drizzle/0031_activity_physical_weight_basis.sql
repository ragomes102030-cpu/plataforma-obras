-- BASE DO PESO FÍSICO: uma por obra, declarada, nunca misturada.
--
-- Até aqui o peso podia sair por esforço (quantidade × hh/unidade) em parte das
-- atividades e por duração no resto — e a soma fechava 100% misturando "horas"
-- com "dias". O teste ao vivo de 07/12/2026 (obra 49) tinha 3 pesos por esforço
-- e 4 por duração aprovados como se fossem uma medida só.
--
-- `physicalWeightBasis` guarda de onde o peso veio ("hh" ou "duracao"), para a
-- aprovação recusar mistura e para a curva saber o que está somando.
ALTER TABLE "schedule_activities" ADD COLUMN "physicalWeightBasis" varchar(16);
