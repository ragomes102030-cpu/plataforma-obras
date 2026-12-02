import { describe, expect, it } from "vitest";
import { avaliarPrazoDashboard } from "./prazo-dashboard";

// O CPM está vigente quando o resultado derivado existe — `updatedAt` não
// decide, porque o trigger de banco carimba em qualquer UPDATE (inclusive o
// lançamento de produção).
const atual = {
  cpmCalculatedAt: "2026-11-03T12:00:00Z",
  updatedAt: "2026-11-03T11:00:00Z",
  earlyStart: 0,
  earlyFinish: 5,
};

const semResultado = {
  cpmCalculatedAt: "2026-11-03T10:00:00Z",
  updatedAt: "2026-11-03T11:00:00Z",
  earlyStart: null,
  earlyFinish: null,
};

describe("prazo no Dashboard", () => {
  it("não trata data de EAP em elaboração como prazo validado", () => {
    expect(avaliarPrazoDashboard({ fim: "2027-09-02", eapApproved: false, atividades: [atual] })).toEqual({
      confiavel: false,
      motivo: "EAP em elaboração",
    });
  });

  it("não valida prazo quando a rede mudou depois do CPM", () => {
    const resultado = avaliarPrazoDashboard({
      fim: "2027-09-02", eapApproved: true, atividades: [semResultado],
    });
    expect(resultado.confiavel).toBe(false);
    expect(resultado.motivo).toContain("CPM pendente ou desatualizado");
  });

  it("continua confiável depois de gravar avanço (produção) sem mexer na rede", () => {
    // Regressão de produção: confirmar RDO reescreve a atividade e carimba
    // updatedAt mais novo que o cálculo. O painel dizia "PLANO NÃO CALCULADO".
    const comAvancoGravado = { ...atual, updatedAt: "2026-11-10T18:00:00Z", progress: 100 };
    expect(avaliarPrazoDashboard({ fim: "2027-09-02", eapApproved: true, atividades: [comAvancoGravado] }).confiavel).toBe(true);
  });

  it("mostra prazo calculado apenas com EAP aprovada e CPM atual em todas as atividades", () => {
    expect(avaliarPrazoDashboard({ fim: "2027-09-02", eapApproved: true, atividades: [atual] }).confiavel).toBe(true);
    expect(avaliarPrazoDashboard({
      fim: "2027-09-02", eapApproved: true,
      atividades: [atual, { cpmCalculatedAt: null, updatedAt: null, earlyStart: null, earlyFinish: null }],
    }).confiavel).toBe(false);
  });
});
