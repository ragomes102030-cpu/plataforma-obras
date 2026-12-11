import { describe, expect, it } from "vitest";
import { auditarIntegridadeDoPlano, type EntradaDaAuditoria } from "./integridade-do-plano";

/**
 * O PLANO AUDITA A SI MESMO.
 *
 * Cada caso abaixo corresponde a um defeito que já aconteceu de verdade nesta
 * plataforma e só foi descoberto por acidente. O teste fixa a régua: cada um vira
 * achado com nome, e plano limpo não inventa problema.
 */

const atividade = (extra: Partial<EntradaDaAuditoria["atividades"][number]> = {}) => ({
  id: 1,
  wbsCode: "1.1",
  name: "Alvenaria",
  unit: "m²",
  plannedQuantity: 100,
  physicalWeight: 100,
  physicalWeightApprovedAt: "2026-12-01T00:00:00Z",
  exemplo: 0,
  ...extra,
});

const entrada = (extra: Partial<EntradaDaAuditoria> = {}): EntradaDaAuditoria => ({
  atividades: [atividade()],
  lancamentos: [],
  relatos: [],
  cpmValido: true,
  ...extra,
});

describe("auditoria de integridade do plano", () => {
  it("plano limpo não gera achado nem resumo", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      lancamentos: [{ activityId: 1, measurementUnit: "m²", quantity: 40, status: "confirmada" }],
      relatos: [{ activityId: 1, positionDate: "2026-12-10", vigente: true }],
    }));
    expect(resultado.achados).toEqual([]);
    expect(resultado.total).toBe(0);
    expect(resultado.resumo).toBeNull();
  });

  it("unidade fora do vocabulário é aviso, não crítico", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({ atividades: [atividade({ unit: "m2" })] }));
    expect(resultado.achados).toHaveLength(1);
    expect(resultado.achados[0]).toMatchObject({ tipo: "unidade_fora_do_vocabulario", severidade: "atencao", total: 1 });
    expect(resultado.achados[0]!.mensagem).toContain("m2");
    expect(resultado.criticos).toBe(0);
  });

  it("m2 do lançamento casa com m² da atividade — não é divergência", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      lancamentos: [{ activityId: 1, measurementUnit: "m2", quantity: 10, status: "confirmada" }],
    }));
    expect(resultado.achados).toEqual([]);
  });

  it("unidade diferente da atividade é crítico: sai do avanço", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      lancamentos: [{ activityId: 1, measurementUnit: "un", quantity: 3, status: "confirmada" }],
    }));
    expect(resultado.achados[0]).toMatchObject({ tipo: "lancamento_divergente", severidade: "critico", total: 1 });
    expect(resultado.achados[0]!.mensagem).toContain("NÃO entram no avanço");
  });

  it("medição acima do planejado é crítico", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      lancamentos: [
        { activityId: 1, measurementUnit: "m²", quantity: 60, status: "confirmada" },
        { activityId: 1, measurementUnit: "m²", quantity: 60, status: "confirmada" },
      ],
    }));
    expect(resultado.achados[0]).toMatchObject({ tipo: "acima_do_planejado", severidade: "critico" });
  });

  it("rascunho não conta como produção medida", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      atividades: [atividade({ unit: null })],
      lancamentos: [{ activityId: 1, measurementUnit: "m²", quantity: 500, status: "rascunho" }],
    }));
    expect(resultado.achados.map(achado => achado.tipo)).not.toContain("producao_sem_unidade");
    expect(resultado.achados.map(achado => achado.tipo)).not.toContain("acima_do_planejado");
  });

  it("produção sem unidade planejada é crítico", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      atividades: [atividade({ unit: null })],
      lancamentos: [{ activityId: 1, measurementUnit: "m²", quantity: 10, status: "confirmada" }],
    }));
    expect(resultado.achados.map(achado => achado.tipo)).toContain("producao_sem_unidade");
  });

  it("dois relatos vigentes no mesmo dia são críticos", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      relatos: [
        { activityId: 1, positionDate: "2026-12-10", vigente: true },
        { activityId: 1, positionDate: "2026-12-10", vigente: true },
        { activityId: 1, positionDate: "2026-12-09", vigente: true },
        { activityId: 1, positionDate: "2026-12-10", vigente: false },
      ],
    }));
    expect(resultado.achados[0]).toMatchObject({ tipo: "relato_duplicado", severidade: "critico", total: 1 });
  });

  it("pesos fora de 100% e CPM inválido entram como achados próprios", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      atividades: [atividade({ physicalWeight: 60 }), atividade({ id: 2, wbsCode: "1.2", physicalWeight: 30 })],
      cpmValido: false,
    }));
    const tipos = resultado.achados.map(achado => achado.tipo);
    expect(tipos).toContain("peso_fora_de_100");
    expect(tipos).toContain("cpm_invalido");
    expect(resultado.criticos).toBe(1);
    expect(resultado.resumo).toContain("crítico");
  });

  it("atividade de exemplo (QA) fica fora da auditoria", () => {
    const resultado = auditarIntegridadeDoPlano(entrada({
      atividades: [atividade({ exemplo: 1, unit: "banana" })],
    }));
    expect(resultado.achados).toEqual([]);
  });
});
