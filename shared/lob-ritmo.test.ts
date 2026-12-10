import { describe, expect, it } from "vitest";
import {
  analisarRitmoDaEquipe,
  diasCorridos,
  produtividadeMedidaDaOperacao,
  ritmoMedidoDaOperacao,
  ritmoPlanejadoDaOperacao,
} from "./lob-ritmo";

/**
 * RITMO DE EQUIPE NA LOB (11/12/2026).
 *
 * A LOB compara ritmo entre operações: quem anda mais rápido que a predecessora
 * termina a unidade e fica parado. O teste fixa a régua (dias por unidade
 * física), a conversão da medição para a mesma régua e o silêncio quando falta
 * dado — inventar produtividade é a única coisa que a tela não pode fazer.
 */

const operacao = (extra: Partial<Parameters<typeof ritmoPlanejadoDaOperacao>[0]> = {}) => ({
  atividadeId: 1,
  codigo: "1.1",
  nome: "Alvenaria por pavimento",
  unidade: "m2",
  unidades: 4,
  // 4 pavimentos em 12 dias corridos = 3 dias por pavimento.
  inicio: "2026-11-02",
  fim: "2026-11-13",
  ...extra,
});

describe("dias corridos e ritmo planejado", () => {
  it("conta as duas pontas", () => {
    expect(diasCorridos("2026-11-02", "2026-11-02")).toBe(1);
    expect(diasCorridos("2026-11-02", "2026-11-13")).toBe(12);
  });

  it("data invertida não vira ritmo negativo", () => {
    expect(diasCorridos("2026-11-13", "2026-11-02")).toBeNull();
    expect(ritmoPlanejadoDaOperacao(operacao({ inicio: "2026-11-13", fim: "2026-11-02" }))).toBeNull();
  });

  it("divide os dias pelas unidades físicas", () => {
    expect(ritmoPlanejadoDaOperacao(operacao())).toBe(3);
  });

  it("sem unidade física não há ritmo", () => {
    expect(ritmoPlanejadoDaOperacao(operacao({ unidades: 0 }))).toBeNull();
  });
});

describe("ritmo medido", () => {
  it("converte a produtividade medida para dias por unidade física", () => {
    // 800 m² planejados nos 4 pavimentos = 200 m² por pavimento.
    // A equipe fez 500 m² em 10 dias = 50 m²/dia → 4 dias por pavimento.
    const ritmo = ritmoMedidoDaOperacao(operacao({
      quantidadePlanejada: 800, diasTrabalhados: 10, quantidadeExecutada: 500,
    }));
    expect(ritmo).toBe(4);
  });

  it("sem medição, sem planejado ou sem unidade não inventa ritmo", () => {
    expect(ritmoMedidoDaOperacao(operacao({ quantidadePlanejada: 800 }))).toBeNull();
    expect(ritmoMedidoDaOperacao(operacao({ diasTrabalhados: 10, quantidadeExecutada: 500 }))).toBeNull();
    expect(ritmoMedidoDaOperacao(operacao({ unidades: 0, quantidadePlanejada: 800, diasTrabalhados: 10, quantidadeExecutada: 500 }))).toBeNull();
  });

  it("produtividade medida é quantidade por dia, em unidade de serviço", () => {
    expect(produtividadeMedidaDaOperacao(operacao({ diasTrabalhados: 10, quantidadeExecutada: 500 }))).toBe(50);
  });
});

describe("balanceamento da equipe", () => {
  const alvenaria = operacao({ atividadeId: 1, codigo: "1.3", unidades: 4, inicio: "2026-11-02", fim: "2026-11-13" });
  // Reboco: 4 pavimentos em 20 dias = 5 dias por pavimento (MAIS LENTO que a alvenaria).
  const rebocoLento = operacao({ atividadeId: 2, codigo: "1.5", nome: "Reboco", inicio: "2026-11-16", fim: "2026-12-11" });
  // Reboco rápido: 4 pavimentos em 6 dias = 1,5 dia por pavimento.
  const rebocoRapido = operacao({ atividadeId: 3, codigo: "1.5", nome: "Reboco", inicio: "2026-11-16", fim: "2026-11-21" });

  it("sucessora mais rápida gera risco de espera, com nome e dias", () => {
    const analise = analisarRitmoDaEquipe([alvenaria, rebocoRapido]);
    expect(analise.riscoDeEspera).toEqual({ anterior: "1.3", sucessora: "1.5", diferencaDias: 1.5 });
    expect(analise.alerta).toContain("Ritmo desequilibrado");
    expect(analise.alerta).toContain("1.5");
    expect(analise.alerta).toContain("fica esperando");
  });

  it("sucessora mais lenta é a configuração segura: silêncio", () => {
    const analise = analisarRitmoDaEquipe([alvenaria, rebocoLento]);
    expect(analise.riscoDeEspera).toBeNull();
    expect(analise.alerta).toBeNull();
  });

  it("diferença dentro da tolerância não vira alarme", () => {
    // 3,0 vs 3,2 dias por unidade: arredondamento de data, não desequilíbrio.
    const quaseIgual = operacao({ atividadeId: 4, codigo: "1.6", inicio: "2026-11-16", fim: "2026-11-29" });
    expect(analisarRitmoDaEquipe([alvenaria, quaseIgual]).riscoDeEspera).toBeNull();
  });

  it("operação sem ritmo planejado é pulada, não tratada como zero", () => {
    const semUnidade = operacao({ atividadeId: 5, codigo: "1.9", unidades: 0 });
    const analise = analisarRitmoDaEquipe([semUnidade, rebocoRapido]);
    expect(analise.riscoDeEspera).toBeNull();
    expect(analise.operacoes[0]!.ritmoPlanejado).toBeNull();
  });

  it("desvio medido aparece quando há planejado e medido", () => {
    const comMedicao = { ...alvenaria, quantidadePlanejada: 800, diasTrabalhados: 10, quantidadeExecutada: 500 };
    const analise = analisarRitmoDaEquipe([comMedicao]);
    // Planejado 3 dias/pavimento; medido 4 dias/pavimento → 33,3% mais lento.
    expect(analise.operacoes[0]!.ritmoMedido).toBe(4);
    expect(analise.operacoes[0]!.desvioPercentual).toBe(33.3);
  });
});
