import { describe, expect, it } from "vitest";
import { avaliarProntidaoObra } from "@shared/obra-readiness";
import { ehBarreiraFinanceira, primeiraBarreiraDoContexto } from "./readiness-gate";

/**
 * Custo não é manchete de quem planeja prazo.
 *
 * Na obra 28 (planejamento completo, sem orçamento) o painel abria com
 * "PLANEJAMENTO LIBERADO · CONTROLE FINANCEIRO EM REVISÃO — Orçamento
 * inexistente", mesmo com escopo, EAP, CPM e baseline aprovados. O orçamento
 * continua existindo como módulo; ele só não é mais a primeira coisa que o
 * engenheiro vê ao abrir uma obra que não controla custo.
 */

const obra = (orcamento: { existe: boolean; aprovado: boolean; itens: number; semComposicao: number; itensComBloqueioDeAprovacao: number }) =>
  avaliarProntidaoObra({
    inicioPlanejado: true,
    escopo: { declarado: true, validado: true },
    eap: { existe: true, aprovada: true, folhas: 32 },
    orcamento,
    atividades: { total: 32, semLocal: 0, semDuracao: 0 },
    rede: { totalAtividades: 32, totalDependencias: 35, ciclos: 0, desconectada: false },
    cpm: { calculadoEm: new Date().toISOString(), alteradoDepois: false, atividadesCalculadas: 32 },
    baseline: { existe: true, aprovada: true },
    execucao: { medicoes: 0, comUnidade: 0, confirmadas: 0 },
    lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0, atividadesSemLocalOperacional: 0 },
  });

describe("painel da obra com planejamento liberado", () => {
  it("não abre com cobrança de orçamento quando o prazo está liberado", () => {
    const prontidao = obra({ existe: false, aprovado: false, itens: 0, semComposicao: 0, itensComBloqueioDeAprovacao: 0 });
    expect(prontidao.prontoParaPlanejamento).toBe(true);
    const barreira = primeiraBarreiraDoContexto(prontidao, "dashboard");
    expect(barreira === null || !ehBarreiraFinanceira(barreira)).toBe(true);
  });

  it("o módulo financeiro continua apontando o que falta", () => {
    const prontidao = obra({ existe: false, aprovado: false, itens: 0, semComposicao: 0, itensComBloqueioDeAprovacao: 0 });
    const financeiro = primeiraBarreiraDoContexto(prontidao, "financeiro");
    expect(financeiro?.codigo).toBe("ORCAMENTO_AUSENTE");
  });

  it("quando o planejamento NÃO está liberado, a barreira estrutural manda", () => {
    const travada = avaliarProntidaoObra({
      inicioPlanejado: true,
      escopo: { declarado: true, validado: false },
      eap: { existe: true, aprovada: false, folhas: 32 },
      orcamento: { existe: false, aprovado: false, itens: 0, semComposicao: 0, itensComBloqueioDeAprovacao: 0 },
      atividades: { total: 32, semLocal: 0, semDuracao: 0 },
      rede: { totalAtividades: 32, totalDependencias: 35, ciclos: 0 },
      cpm: { calculadoEm: null, alteradoDepois: false, atividadesCalculadas: 0 },
      baseline: { existe: false, aprovada: false },
      execucao: { medicoes: 0, comUnidade: 0, confirmadas: 0 },
      lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0 },
    });
    expect(travada.prontoParaPlanejamento).toBe(false);
    const barreira = primeiraBarreiraDoContexto(travada, "dashboard");
    expect(barreira?.codigo).toBe("ESCOPO_NAO_VALIDADO");
  });
});
