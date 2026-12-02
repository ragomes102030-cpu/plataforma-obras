import { describe, expect, it } from "vitest";
import { consolidateControlProgress } from "./control-summary";

/**
 * CONS consolidado sem orçamento — a obra de planejamento puro.
 *
 * O consolidado do Controle só sabia ponderar por valor de orçamento aprovado.
 * Sem orçamento ele devolvia "sem_orcamento_aprovado" e a tela ficava sem
 * agregado — mesmo quando o engenheiro já tinha aprovado os pesos físicos com
 * memória de cálculo. Este teste trava a segunda base.
 */

const pesos = (valores: number[]) => valores.map((peso, indice) => ({
  id: indice + 1,
  budgetItemId: null,
  plannedQuantity: 100,
  plannedProgress: 40,
  actualProgress: 30,
  physicalWeight: peso,
  physicalWeightApproved: true,
}));

describe("controle: base de peso físico aprovado", () => {
  it("consolida sem orçamento quando todo o escopo tem peso aprovado", () => {
    const total = consolidateControlProgress(pesos([0.7, 0.3]), null);
    expect(total).toMatchObject({
      plannedProgress: 40,
      actualProgress: 30,
      variance: -10,
      basis: "approved_physical_weight",
      coveredActivities: 2,
      totalActivities: 2,
      reason: null,
    });
  });

  it("pondera pelo peso, não pela média simples", () => {
    const desiguais = [
      { id: 1, budgetItemId: null, plannedQuantity: 10, plannedProgress: 100, actualProgress: 100, physicalWeight: 0.9, physicalWeightApproved: true },
      { id: 2, budgetItemId: null, plannedQuantity: 10, plannedProgress: 0, actualProgress: 0, physicalWeight: 0.1, physicalWeightApproved: true },
    ];
    // Média simples daria 50; ponderado dá 90.
    expect(consolidateControlProgress(desiguais, null).actualProgress).toBe(90);
  });

  it("não publica consolidado se alguma atividade não tem peso aprovado", () => {
    const parcial = pesos([0.6, 0.4]);
    parcial[1]!.physicalWeightApproved = false;
    expect(consolidateControlProgress(parcial, null)).toMatchObject({
      plannedProgress: null,
      reason: "sem_orcamento_aprovado",
    });
  });

  it("não publica se o peso aprovado é zero em alguma atividade", () => {
    expect(consolidateControlProgress(pesos([1, 0]), null)).toMatchObject({
      plannedProgress: null,
      basis: "approved_physical_weight",
      reason: "peso_fisico_incompleto",
    });
  });

  it("orçamento aprovado tem precedência sobre o peso físico", () => {
    const rows = [
      { id: 1, budgetItemId: 11, plannedQuantity: 10, plannedProgress: 50, actualProgress: 50, physicalWeight: 0.5, physicalWeightApproved: true },
    ];
    const total = consolidateControlProgress(rows, [{ id: 11, unitPrice: 100 }]);
    expect(total.basis).toBe("approved_budget_value");
  });

  it("orçamento que não cobre tudo cai para o peso físico aprovado", () => {
    const rows = pesos([0.5, 0.5]);
    rows[0]!.budgetItemId = 11 as never;
    const total = consolidateControlProgress(rows, [{ id: 11, unitPrice: 100 }]);
    expect(total).toMatchObject({ basis: "approved_physical_weight", plannedProgress: 40, reason: null });
  });

  it("sem peso e sem orçamento continua sem agregado", () => {
    expect(consolidateControlProgress(pesos([0.5]), null).basis).toBe("approved_physical_weight");
    const semNada = [{ id: 1, budgetItemId: null, plannedQuantity: 10, plannedProgress: 10, actualProgress: 10 }];
    expect(consolidateControlProgress(semNada, null)).toMatchObject({
      plannedProgress: null, reason: "sem_orcamento_aprovado",
    });
  });
});
