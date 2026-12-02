/**
 * Consolidação do avanço físico da obra.
 *
 * DUAS BASES POSSÍVEIS, NUNCA UMA MISTURA
 *
 * Quantidades em m², m³ e unidades nunca são somadas entre serviços — somar
 * m² com m³ é o erro que produzia "avanço médio 95,6%" numa obra com 24,8% na
 * Curva S. O consolidado precisa de um peso por atividade.
 *
 * 1. `approved_budget_value`: peso = quantidade × preço do orçamento aprovado.
 *    É a base preferida quando existe custo, porque o mesmo peso serve ao EVM.
 * 2. `approved_physical_weight`: peso = participação aprovada pelo engenheiro
 *    (memória de cálculo, soma ~100%). Existe para a obra de planejamento puro:
 *    prazo, avanço e desvio sem depender de orçamento.
 *
 * A base usada vai SEMPRE declarada no retorno. E, em qualquer das duas, se
 * faltar peso para QUALQUER atividade operacional não se publica percentual
 * consolidado: cobertura parcial seria confundida com 100%.
 */
export type ControlProgressRow = {
  id: number;
  budgetItemId: number | null;
  plannedQuantity: number;
  plannedProgress: number | null;
  actualProgress: number;
  /** Peso físico aprovado (0..1 ou 0..100 — normalizado pela soma). */
  physicalWeight?: number | null;
  /** Só peso com aprovação explícita pode alimentar o consolidado. */
  physicalWeightApproved?: boolean;
};
export type ApprovedBudgetWeight = { id: number; unitPrice: string | number };
export type ControlProgressBasis = "approved_budget_value" | "approved_physical_weight";

export function consolidateControlProgress(
  rows: readonly ControlProgressRow[],
  approvedItems: readonly ApprovedBudgetWeight[] | null
) {
  const count = rows.length;
  const empty = (reason: string, coveredActivities = 0, basis: ControlProgressBasis = "approved_budget_value") => ({
    plannedProgress: null as number | null,
    actualProgress: null as number | null,
    variance: null as number | null,
    basis,
    coveredActivities,
    totalActivities: count,
    reason,
  });

  if (!count) return empty("sem_atividades");

  const round = (n: number) => Math.round(n * 10) / 10;

  const publicar = (
    basis: ControlProgressBasis,
    covered: number,
    weightedPlanned: number,
    weightedActual: number,
    totalWeight: number,
  ) => {
    if (rows.some(row => row.plannedProgress == null)) {
      return {
        plannedProgress: null,
        actualProgress: round(weightedActual / totalWeight),
        variance: null,
        basis,
        coveredActivities: covered,
        totalActivities: count,
        reason: "inicio_planejado_ausente" as string | null,
      };
    }
    const planned = round(weightedPlanned / totalWeight);
    const actual = round(weightedActual / totalWeight);
    return {
      plannedProgress: planned,
      actualProgress: actual,
      variance: round(actual - planned),
      basis,
      coveredActivities: covered,
      totalActivities: count,
      reason: null as string | null,
    };
  };

  // 1) base de valor: exige orçamento aprovado e cobertura completa.
  let coberturaOrcamento = 0;
  if (approvedItems) {
    const prices = new Map(approvedItems.map(item => [item.id, Number(item.unitPrice)]));
    let weightedPlanned = 0, weightedActual = 0, totalWeight = 0, covered = 0;
    for (const row of rows) {
      const price = row.budgetItemId == null ? undefined : prices.get(row.budgetItemId);
      if (row.plannedQuantity <= 0 || !Number.isFinite(row.plannedQuantity) ||
          price === undefined || !Number.isFinite(price) || price <= 0) continue;
      const weight = row.plannedQuantity * price;
      if (!Number.isFinite(weight) || weight <= 0) continue;
      covered++;
      totalWeight += weight;
      weightedPlanned += weight * (row.plannedProgress ?? 0);
      weightedActual += weight * row.actualProgress;
    }
    coberturaOrcamento = covered;
    if (covered === count && totalWeight > 0) {
      return publicar("approved_budget_value", covered, weightedPlanned, weightedActual, totalWeight);
    }
    // Orçamento existe mas não cobre tudo: tenta a base de peso físico antes de
    // declarar o consolidado indisponível.
  }

  // 2) base de peso físico aprovado — a saída para obra planejada sem orçamento.
  const comPeso = rows.filter(row => row.physicalWeightApproved === true);
  if (comPeso.length === count) {
    let weightedPlanned = 0, weightedActual = 0, totalWeight = 0;
    for (const row of rows) {
      const peso = Number(row.physicalWeight ?? 0);
      if (!Number.isFinite(peso) || peso <= 0) {
        return empty("peso_fisico_incompleto", totalWeight > 0 ? comPeso.length : 0, "approved_physical_weight");
      }
      totalWeight += peso;
      weightedPlanned += peso * (row.plannedProgress ?? 0);
      weightedActual += peso * row.actualProgress;
    }
    if (totalWeight <= 0) return empty("peso_fisico_incompleto", comPeso.length, "approved_physical_weight");
    return publicar("approved_physical_weight", count, weightedPlanned, weightedActual, totalWeight);
  }

  if (approvedItems) return empty("cobertura_incompleta", coberturaOrcamento);
  return empty("sem_orcamento_aprovado");
}
