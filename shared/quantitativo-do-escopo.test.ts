import { describe, expect, it } from "vitest";
import { lerQuantitativosDoEscopo, quantitativoDaFase } from "./quantitativo-do-escopo";

/**
 * Item 2 do teste ao vivo de 05/12 (obra 46): a proposta de EAP chegou com sete
 * fases e nenhuma unidade/quantidade, embora o escopo declarado dissesse
 * "fundação em sapatas de concreto armado (12 m³); alvenaria de vedação em
 * bloco cerâmico (120 m²); ...". O engenheiro teve de redigitar tudo na tela de
 * Atividades — e a folha da EAP continuou sem quantitativo.
 */
const ESCOPO_MUSE =
  "Construção de uma loja térrea de 60 m² em Fortaleza/CE, sem orçamento. " +
  "Serviços: fundação em sapatas de concreto armado (12 m³); alvenaria de vedação em bloco cerâmico (120 m²); " +
  "laje pré-moldada (60 m²); cobertura em telha cerâmica (70 m²); instalações elétricas (24 pontos); " +
  "instalações hidráulicas (8 pontos); revestimento cerâmico de piso (60 m²); pintura interna e externa (180 m²); " +
  "esquadrias de alumínio (6 unidades); limpeza final (60 m²).";

describe("leitura de quantitativo no escopo", () => {
  it("lê número e unidade declarados no texto", () => {
    const lidos = lerQuantitativosDoEscopo(ESCOPO_MUSE);
    const trechos = lidos.map(item => `${item.quantidade} ${item.unidade}`);
    expect(trechos).toContain("12 m³");
    expect(trechos).toContain("120 m²");
    expect(trechos).toContain("6 un");
    expect(trechos).toContain("24 pt");
  });

  it("não inventa quantidade quando o trecho não declara número", () => {
    const lidos = lerQuantitativosDoEscopo("Reforma de loja: pintura geral, troca de esquadrias e revisão elétrica.");
    expect(lidos).toHaveLength(0);
  });

  it("texto vazio devolve lista vazia", () => {
    expect(lerQuantitativosDoEscopo(null)).toEqual([]);
    expect(lerQuantitativosDoEscopo("")).toEqual([]);
  });
});

describe("quantitativo por fase da proposta", () => {
  const lidos = lerQuantitativosDoEscopo(ESCOPO_MUSE);

  it("fase de fundação recebe a grandeza do trecho de sapata", () => {
    // "fundação em sapatas de concreto armado" é classificado como Estrutura
    // pelo dicionário (termo mais longo vence), mas a grandeza declarada é da
    // fundação: a ligação é pela palavra escrita no trecho.
    const fundacao = quantitativoDaFase("Infraestrutura e fundações", lidos);
    expect(fundacao).toMatchObject({ unidade: "m³", quantidade: 12 });
  });

  it("soma unidades iguais dentro da fase", () => {
    // Piso 60 m² + pintura 180 m² = 240 m²; as esquadrias (6 un) ficam de fora
    // da soma e são devolvidas para a tela mostrar.
    const acabamentos = quantitativoDaFase("Acabamentos e componentes internos (escopo a confirmar)", lidos);
    expect(acabamentos).toMatchObject({ unidade: "m²", quantidade: 240 });
    expect(acabamentos?.foraDaSoma).toHaveLength(1);
  });

  it("soma os pontos das duas instalações", () => {
    expect(quantitativoDaFase("Instalações prediais (sistemas a confirmar)", lidos))
      .toMatchObject({ unidade: "pt", quantidade: 32 });
  });

  it("empate entre unidades deixa a fase em branco em vez de escolher uma", () => {
    const mistas = [
      { trecho: "sapata de concreto", grupo: "Fundação", unidade: "m³" as const, quantidade: 12 },
      { trecho: "laje de concreto", grupo: "Estrutura", unidade: "m²" as const, quantidade: 60 },
    ];
    expect(quantitativoDaFase("Estrutura e fundações", mistas)).toBeNull();
  });

  it("entrega não herda a metragem de limpeza final", () => {
    // "Comissionamento, documentação e entrega" é fechamento administrativo e
    // verificação; 60 m² de limpeza não são quantidade de entrega.
    expect(quantitativoDaFase("Comissionamento, documentação e entrega", lidos)).toBeNull();
  });

  it("fase sem serviço declarado fica em branco", () => {
    // Nada no escopo fala de implantação/canteiro: a fase não recebe verba "1"
    // inventada só para fechar a conta.
    expect(quantitativoDaFase("Implantação e suporte de obra", lidos)).toBeNull();
    expect(quantitativoDaFase("Fase inventada", lidos)).toBeNull();
  });
});
