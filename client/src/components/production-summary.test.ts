import { describe, expect, it } from "vitest";
import {
  calcularAvancoMedioDasAtividadesMedidas,
  calcularAvancoPonderadoDasAtividadesMedidas,
} from "./production-summary";

describe("calcularAvancoMedioDasAtividadesMedidas", () => {
  it("não informa 0% quando ainda não há atividade com produção confirmada", () => {
    expect(calcularAvancoMedioDasAtividadesMedidas([
      { plannedQuantity: 101, confirmedQuantity: null },
      { plannedQuantity: 35, confirmedQuantity: null },
    ])).toBeNull();
  });

  it("preserves 0% when a confirmed production entry exists with zero quantity", () => {
    expect(calcularAvancoMedioDasAtividadesMedidas([
      { plannedQuantity: 100, confirmedQuantity: 0 },
    ])).toBe(0);
  });

  it("calcula a média somente nas atividades medidas com quantidade planejada", () => {
    expect(calcularAvancoMedioDasAtividadesMedidas([
      { plannedQuantity: 100, confirmedQuantity: 25 },
      { plannedQuantity: 50, confirmedQuantity: null },
      { plannedQuantity: 20, confirmedQuantity: 10 },
      { plannedQuantity: null, confirmedQuantity: 8 },
    ])).toBe(37.5);
  });
});

describe("calcularAvancoPonderadoDasAtividadesMedidas", () => {
  const aprovado = new Date("2026-12-01T00:00:00Z");

  it("sem peso físico aprovado não existe agregado — devolve null", () => {
    expect(calcularAvancoPonderadoDasAtividadesMedidas([
      { plannedQuantity: 100, confirmedQuantity: 100, physicalWeight: null, physicalWeightApprovedAt: null },
      { plannedQuantity: 1, confirmedQuantity: 0, physicalWeight: 0.5, physicalWeightApprovedAt: null },
    ])).toBeNull();
  });

  it("pondera pelo peso aprovado em vez de dar peso igual a cada atividade", () => {
    // Média simples daria 50%. Ponderado por peso: 0,9 × 100% + 0,1 × 0% = 90%.
    const atividades = [
      { plannedQuantity: 40, confirmedQuantity: 40, physicalWeight: 0.9, physicalWeightApprovedAt: aprovado },
      { plannedQuantity: 1, confirmedQuantity: 0, physicalWeight: 0.1, physicalWeightApprovedAt: aprovado },
    ];
    expect(calcularAvancoMedioDasAtividadesMedidas(atividades)).toBe(50);
    expect(calcularAvancoPonderadoDasAtividadesMedidas(atividades)).toBe(90);
  });

  it("atividade sem lançamento entra com zero, não fica fora do denominador", () => {
    // Regressão da obra 27: o cartão dizia 98% porque só contava o que tinha
    // lançamento. Com a atividade não medida valendo zero, cai para 45%.
    const atividades = [
      { plannedQuantity: 10, confirmedQuantity: 10, physicalWeight: 0.45, physicalWeightApprovedAt: aprovado },
      { plannedQuantity: 10, confirmedQuantity: null, physicalWeight: 0.55, physicalWeightApprovedAt: aprovado },
    ];
    expect(calcularAvancoPonderadoDasAtividadesMedidas(atividades)).toBe(45);
  });

  it("cobertura incompleta de peso não publica percentual", () => {
    const atividades = [
      { plannedQuantity: 100, confirmedQuantity: 100, physicalWeight: 0.5, physicalWeightApprovedAt: aprovado },
      { plannedQuantity: 100, confirmedQuantity: 0, physicalWeight: 0.5, physicalWeightApprovedAt: null },
    ];
    expect(calcularAvancoPonderadoDasAtividadesMedidas(atividades)).toBeNull();
  });

  it("não passa de 100% quando o executado excede o planejado", () => {
    const atividades = [
      { plannedQuantity: 2, confirmedQuantity: 3, physicalWeight: 1, physicalWeightApprovedAt: aprovado },
    ];
    expect(calcularAvancoPonderadoDasAtividadesMedidas(atividades)).toBe(100);
  });
});
