import { describe, expect, it } from "vitest";
import { avaliarProntidaoObra } from "./obra-readiness";

/**
 * LINHA DE BALANÇO NÃO SE APLICA À OBRA DE UNIDADE ÚNICA.
 *
 * Loja, casa e reforma não têm pavimentos para repetir o serviço. Cobrar vínculo
 * com unidade física ali transformava a ausência de unidades em barreira
 * permanente, com a LOB na manchete do painel de quem só quer planejar prazo.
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
  it("obra sem unidade física não é barrada por falta de vínculo na LOB", () => {
    // Mesmo que a contagem chegue com serviços sem vínculo, sem unidade física
    // não há o que distribuir: a LOB está fora de escopo nesta obra.
    const resultado = avaliarProntidaoObra({
      ...base,
      lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0, unidadesFisicas: 0, atividadesSemLocalOperacional: 8 },
    });
    expect(resultado.etapas.execucao.bloqueios.map(item => item.codigo)).not.toContain("LOB_ATIVIDADES_SEM_UNIDADE");
    expect(resultado.prontoParaPlanejamento).toBe(true);
  });

  it("obra com unidades físicas e serviços sem vínculo continua avisando", () => {
    const resultado = avaliarProntidaoObra({
      ...base,
      lob: { parcelas: 0, foraJanelaCpm: 0, orfas: 0, unidadesFisicas: 12, atividadesSemLocalOperacional: 5 },
    });
    expect(resultado.etapas.execucao.bloqueios.map(item => item.codigo)).toContain("LOB_ATIVIDADES_SEM_UNIDADE");
  });
});
