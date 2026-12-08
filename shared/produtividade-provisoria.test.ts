import { describe, expect, it } from "vitest";
import {
  duracaoProvisoria,
  INDICES_PROVISORIOS,
  produtividadeProvisoriaDoServico,
} from "./produtividade-provisoria";

/**
 * A planta entrega quantidade; o cronograma precisa de dia. Este índice é a
 * resposta padrão do sistema — e precisa ser honesto: por equipe, na faixa usual,
 * arredondado para cima, e AUSENTE quando o serviço não se mede por dia.
 */
describe("produtividade provisória por serviço", () => {
  it("reconhece o serviço pelo nome da atividade, não só pelo grupo", () => {
    expect(produtividadeProvisoriaDoServico("PAREDES-ALVENARIA")?.grupo).toBe("Alvenaria");
    expect(produtividadeProvisoriaDoServico("Pintura acrílica nas paredes")?.grupo).toBe("Pintura");
    expect(produtividadeProvisoriaDoServico("PORTA-0.80")?.grupo).toBe("Esquadrias");
    expect(produtividadeProvisoriaDoServico("Tomada elétrica 2P+T")?.grupo).toBe("Instalações elétricas");
  });

  it("não sugere índice quando a unidade não fecha com a do serviço", () => {
    // Alvenaria é m²/dia: uma atividade de alvenaria medida em metro linear não
    // pode receber o índice de m² sem mais nem menos.
    expect(produtividadeProvisoriaDoServico("PAREDES-ALVENARIA", "ml")).toBeNull();
    expect(produtividadeProvisoriaDoServico("PAREDES-ALVENARIA", "m²")?.porDia).toBe(12);
  });

  it("devolve null para verba e serviço desconhecido, em vez de número redondo", () => {
    expect(produtividadeProvisoriaDoServico("Administração da obra", "vb")).toBeNull();
    expect(produtividadeProvisoriaDoServico("X-123", "m²")).toBeNull();
  });

  it("calcula dias arredondando para cima e nunca abaixo de 1", () => {
    expect(duracaoProvisoria(96, 12)).toBe(8);
    expect(duracaoProvisoria(100, 12)).toBe(9);
    expect(duracaoProvisoria(0.5, 12)).toBe(1);
    expect(duracaoProvisoria(0, 12)).toBeNull();
    expect(duracaoProvisoria(null, 12)).toBeNull();
    expect(duracaoProvisoria(96, 0)).toBeNull();
  });

  it("todo índice declara faixa e referência, para a tela poder explicar", () => {
    for (const indice of INDICES_PROVISORIOS) {
      expect(indice.porDia).toBeGreaterThan(0);
      expect(indice.faixa.length).toBeGreaterThan(3);
      expect(indice.referencia).toContain("provisório");
    }
  });

  /**
   * O MESMO SERVIÇO EM DUAS UNIDADES (08/12/2026).
   *
   * A planta hidráulica desenha TUBULAÇÃO: o arquivo dá metro, não ponto. Com um
   * índice por grupo só havia ponto, a atividade nascia sem duração sugerida. O
   * índice agora é por grupo + unidade, e quem manda é o que o arquivo mede.
   */
  it("aceita metro e ponto no mesmo serviço, seguindo a unidade pedida", () => {
    expect(produtividadeProvisoriaDoServico("Instalações hidrossanitárias", "ml")).toMatchObject({ unidade: "ml", porDia: 12 });
    expect(produtividadeProvisoriaDoServico("Instalações hidrossanitárias", "pt")).toMatchObject({ unidade: "pt", porDia: 5 });
    expect(produtividadeProvisoriaDoServico("Instalações elétricas", "ml")?.unidade).toBe("ml");
  });

  it("sem unidade declarada responde o índice principal do grupo", () => {
    // "Tomada elétrica 2P+T" sem unidade sempre respondeu pelo índice em ponto;
    // com o índice em metro no grupo, quem decide é o principal declarado.
    expect(produtividadeProvisoriaDoServico("Instalações hidrossanitárias")?.unidade).toBe("pt");
    expect(produtividadeProvisoriaDoServico("Alvenaria")?.porDia).toBe(12);
  });
});
