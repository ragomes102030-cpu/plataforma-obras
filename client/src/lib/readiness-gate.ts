import type { BloqueioProntidao, ResultadoProntidao } from "@shared/obra-readiness";

export type ContextoReadinessGate = "dashboard" | "cronograma" | "baseline" | "financeiro" | "linha-balanco";

/** Pendência de custo/contrato, não de planejamento de prazo. */
export function ehBarreiraFinanceira(barreira: BloqueioProntidao): boolean {
  return barreira.codigo.startsWith("ORCAMENTO_") || barreira.codigo.startsWith("MEDICAO_");
}

export function primeiraBarreiraDoContexto(
  readiness: ResultadoProntidao,
  contexto: ContextoReadinessGate,
): BloqueioProntidao | null {
  if (contexto === "cronograma") return readiness.dominios.cronograma.bloqueios[0] ?? null;
  if (contexto === "baseline") return readiness.dominios.baseline.bloqueios[0] ?? null;
  if (contexto === "financeiro") return readiness.dominios.financeiro.bloqueios[0] ?? null;
  if (contexto === "linha-balanco") return readiness.dominios.linhaDeBalanco.bloqueios[0] ?? null;
  // Painel da obra: com o planejamento liberado, pendência de orçamento ou de
  // boletim contratual não ocupa o topo da tela. Os módulos de custo continuam
  // na barra lateral e no painel de prontidão — eles só não são mais a manchete
  // de quem está planejando prazo.
  const planejamentoLiberado = readiness.prontoParaPlanejamento === true;
  const candidatos = [
    ...readiness.dominios.cronograma.bloqueios,
    ...Object.values(readiness.etapas).flatMap(etapa => etapa.bloqueios),
  ];
  const primeira = candidatos[0] ?? null;
  if (!planejamentoLiberado || !primeira || !ehBarreiraFinanceira(primeira)) return primeira;
  return candidatos.find(item => !ehBarreiraFinanceira(item)) ?? null;
}

const ABA_POR_ETAPA = {
  escopo: "escopo",
  eap: "eap",
  orcamento: "financeiro",
  atividades: "atividades",
  rede: "dependencias",
  cpm: "cpm",
  baseline: "baseline",
  execucao: "producao",
} as const;

export function destinoDaBarreira(barreira: BloqueioProntidao): string {
  if (barreira.codigo.startsWith("LOB_")) return "linha-balanco";
  if (barreira.codigo.startsWith("MEDICAO_")) return "financeiro";
  return ABA_POR_ETAPA[barreira.impacta[0]] ?? "escopo";
}

export function rotuloDaBarreira(barreira: BloqueioProntidao, planejamentoLiberado: boolean): string {
  if (!planejamentoLiberado) return "GOVERNANÇA DO PLANEJAMENTO";
  if (barreira.codigo.startsWith("LOB_")) return "PLANEJAMENTO LIBERADO · LINHA DE BALANÇO EM REVISÃO";
  if (barreira.codigo.startsWith("MEDICAO_")) return "PLANEJAMENTO LIBERADO · MEDIÇÃO CONTRATUAL EM REVISÃO";
  if (barreira.impacta.includes("orcamento")) return "PLANEJAMENTO LIBERADO · CONTROLE FINANCEIRO EM REVISÃO";
  if (barreira.impacta.includes("baseline")) return "PLANEJAMENTO LIBERADO · BASELINE DE PRAZO PENDENTE";
  return "PLANEJAMENTO LIBERADO · PRÓXIMA ETAPA EM REVISÃO";
}
