import { describe, expect, it } from "vitest";
import { avaliarProntidaoObra } from "./obra-readiness";

/**
 * LINHA DE BALANÇO NÃO SE APLICA À OBRA DE UNIDADE ÚNICA.
 *
 * Loja, casa e reforma não têm pavimentos para repetir o serviço. A decisão de
 * "se aplica" mora no snapshot (que conhece unidades físicas e a classificação
 * declarada pelo engenheiro); a prontidão apenas respeita o número que recebe.
 * Sem essa separação, a LOB virava manchete permanente de quem só quer planejar
 * prazo, e uma segunda regra aqui divergia da primeira.
 */

const base = {
  inicioPlanejado: true,
  escopo: { declarado: true, validado: true },
  eap: { existe: true, aprovada: true, folhas: 8 },
  orcamento: { existe: false, aprovado: false, itens: 0 },
  atividades: { total: 8, semLocal: 8, semDuracao: 0 },
  rede: { totalAtividades: 8, totalDependencias: 7, ciclos: 0, desconectada: false },
  cpm: { calculadoEm: new Date().toISOString(), alteradoDepois: false, atividadesCalculadas: 8 },
  baseline: { existe: true, aprovada: true },
  execucao: { medicoes: 0 },
} as const;

describe("prontidão da obra e Linha de Balanço", () => {
  it("obra de unidade única chega com zero pendência de LOB e não é barrada", () => {
    const resultado = avaliarProntidaoObra({
      ...base,
      lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0, unidadesFisicas: 0, atividadesSemLocalOperacional: 0 },
    });
    expect(resultado.etapas.execucao.bloqueios.map(item => item.codigo)).not.toContain("LOB_ATIVIDADES_SEM_UNIDADE");
    expect(resultado.prontoParaPlanejamento).toBe(true);
  });

  it("obra com repetição declarada mantém o aviso de serviço sem unidade física", () => {
    const resultado = avaliarProntidaoObra({
      ...base,
      lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0, unidadesFisicas: 12, atividadesSemLocalOperacional: 5 },
    });
    expect(resultado.etapas.execucao.bloqueios.map(item => item.codigo)).toContain("LOB_ATIVIDADES_SEM_UNIDADE");
  });
});
