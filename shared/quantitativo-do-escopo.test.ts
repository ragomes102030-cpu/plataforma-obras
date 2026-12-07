import { describe, expect, it } from "vitest";
import { lerQuantitativosDoEscopo, quantitativoDaFase } from "./quantitativo-do-escopo";

/**
 * Teste ao vivo de 07/12/2026 (obra 49): a proposta gravou 480 m² (área da obra)
 * para "Infraestrutura e fundações" e 260 m² (alvenaria) para "Instalações
 * prediais". O escopo dizia 36 m³ de sapata, 260 m² de alvenaria e 60 pontos.
 */
const ESCOPO_GALPAO =
  "Construção de um galpão comercial térreo de 480 m² em Fortaleza/CE, sem orçamento. "
  + "Serviços: serviços preliminares e canteiro (480 m²); escavação e fundação em sapatas de concreto armado (36 m³); "
  + "estrutura metálica e laje de piso (480 m²); alvenaria de vedação em bloco cerâmico (260 m²); "
  + "instalações elétricas (48 pontos); instalações hidrossanitárias (12 pontos); "
  + "revestimento cerâmico de piso (480 m²); pintura interna e externa (720 m²); "
  + "esquadrias de alumínio (14 unidades); limpeza final e entrega (480 m²).";

describe("quantitativo declarado no escopo", () => {
  const lidos = lerQuantitativosDoEscopo(ESCOPO_GALPAO);

  it("lê os pares declarados com a unidade certa", () => {
    const resumo = lidos.map(item => `${item.quantidade} ${item.unidade}`);
    expect(resumo).toContain("36 m³");
    expect(resumo).toContain("260 m²");
    expect(resumo).toContain("48 pt");
    expect(resumo).toContain("14 un");
  });

  it("fundação usa a grandeza em m³ do escopo, não a área da obra", () => {
    expect(quantitativoDaFase("Infraestrutura e fundações", lidos))
      .toMatchObject({ unidade: "m³", quantidade: 36 });
  });

  it("instalações somam os pontos das duas disciplinas", () => {
    expect(quantitativoDaFase("Instalações prediais (sistemas a confirmar)", lidos))
      .toMatchObject({ unidade: "pt", quantidade: 60 });
  });

  it("vedações usam a metragem da alvenaria", () => {
    expect(quantitativoDaFase("Vedações em alvenaria", lidos))
      .toMatchObject({ unidade: "m²", quantidade: 260 });
  });

  it("acabamentos somam piso e pintura, deixando a esquadria fora da soma", () => {
    const acabamentos = quantitativoDaFase("Acabamentos e componentes internos (escopo a confirmar)", lidos);
    expect(acabamentos).toMatchObject({ unidade: "m²", quantidade: 1200 });
    expect(acabamentos?.foraDaSoma).toHaveLength(1);
  });

  it("entrega não herda a metragem de limpeza final", () => {
    expect(quantitativoDaFase("Comissionamento, documentação e entrega", lidos)).toBeNull();
  });

  it("fase sem grandeza declarada fica em branco", () => {
    expect(quantitativoDaFase("Implantação e suporte de obra", lidos)).not.toBeNull(); // 480 m² de canteiro
    expect(quantitativoDaFase("Cobertura e impermeabilização", lidos)).toBeNull();
  });

  it("escopo sem números não inventa quantidade", () => {
    expect(lerQuantitativosDoEscopo("Reforma de loja: pintura geral e revisão elétrica.")).toHaveLength(0);
    expect(lerQuantitativosDoEscopo(null)).toHaveLength(0);
  });
});
