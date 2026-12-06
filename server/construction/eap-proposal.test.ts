import { describe, expect, it } from "vitest";
import {
  buildInitialEapProposal,
  extrairAreaDoEscopo, extrairExclusoes,
  extrairQuantidadesDoEscopo,
  quantidadeDaAtividade,
} from "./eap-proposal";

/**
 * Regressão do #2 (teste ao vivo 3, 06/12/2026): a proposta do Arquimedes
 * nascia sem unidade nem quantidade — as colunas Un. e Qtde existiam, mas
 * todos os nós mostravam "—".
 *
 * O escopo de reforma de loja usado aqui é REPRESENTATIVO do modo de falha da
 * obra 46 (reforma de loja, 60 m²): o escopo real da obra 46 vive nos dados
 * de produção e não está no repositório. O que o teste garante é o contrato:
 * todo nó de entrega nasce com unidade e, sempre que o escopo permite, com
 * quantidade — explícita, estimada pela área ou null com motivo.
 */
const ESCOPO_LOJA_60M2 =
  "Reforma de loja de 60 m²: troca do piso cerâmico (45 m²), pintura das paredes, adequação de 12 pontos de elétrica e troca de esquadrias.";

describe("extrairQuantidadesDoEscopo", () => {
  it("encontra o par número+unidade mais perto do nome da atividade", () => {
    const pares = extrairQuantidadesDoEscopo(ESCOPO_LOJA_60M2, ["revestimento", "ceramico", "piso"]);
    expect(pares.filter(par => par.unidade === "m²").map(par => par.valor)).toContain(45);
    const maisPerto = [...pares].sort((a, b) => a.distancia - b.distancia)[0];
    expect(maisPerto.valor).toBe(45);
    expect(maisPerto.unidade).toBe("m²");
    expect(maisPerto.trecho).toBe("45 m²");
  });

  it("lê números em pt-BR (ponto de milhar e vírgula decimal)", () => {
    const pares = extrairQuantidadesDoEscopo("Piso de 1.200,50 m² e 12 pontos de elétrica.", ["piso"]);
    expect(pares).toContainEqual(expect.objectContaining({ valor: 1200.5, unidade: "m²" }));
    const pontos = extrairQuantidadesDoEscopo("Adequação de 12 pontos de elétrica.", ["pontos"]);
    expect(pontos).toContainEqual(expect.objectContaining({ valor: 12, unidade: "pt" }));
  });

  it("não inventa par quando não há número+unidade perto das palavras", () => {
    expect(extrairQuantidadesDoEscopo("Reforma de loja sem metragem.", ["revestimento"])).toEqual([]);
    expect(extrairQuantidadesDoEscopo("", ["revestimento"])).toEqual([]);
  });
});

describe("extrairExclusoes", () => { it("extrai a exclusão da cláusula 'não inclui' com ponto final", () => { expect(extrairExclusoes("Reforma de loja. Não inclui pintura nem esquadrias.")).toEqual(["esquadrias", "pintura"]); }); it("extrai a exclusão mesmo sem ponto final no fim do texto", () => { expect(extrairExclusoes("Reforma sem troca de esquadrias")).toEqual(["esquadrias"]); }); it("não inventa exclusão fora da cláusula", () => { expect(extrairExclusoes("Reforma de loja com pintura nova.")).toEqual([]); expect(extrairExclusoes("")).toEqual([]); expect(extrairExclusoes(null)).toEqual([]); }); }); describe("extrairAreaDoEscopo", () => {
  it("lê a área total do escopo", () => {
    expect(extrairAreaDoEscopo(ESCOPO_LOJA_60M2)).toBe(60);
    expect(extrairAreaDoEscopo("Obra com área total de 1.200 m².")).toBe(1200);
  });

  it("devolve null sem área no escopo", () => {
    expect(extrairAreaDoEscopo("Reforma sem metragem.")).toBeNull();
  });
});

describe("quantidadeDaAtividade", () => {
  it("usa o par explícito do escopo, com confiança 0,9 e a origem em evidence", () => {
    const levantamento = quantidadeDaAtividade(
      { nome: "Revestimento cerâmico de piso", rationale: "Entrega a base de piso acabada e nivelada.", unidade: "m²" as const },
      ESCOPO_LOJA_60M2,
    );
    expect(levantamento.quantidade).toBe(45);
    expect(levantamento.origem).toBe("escopo");
    expect(levantamento.confidence).toBe(0.9);
    expect(levantamento.evidence).toContain("45 m²");
  });

  it("estima pela área do escopo quando não há par explícito para o serviço", () => {
    const levantamento = quantidadeDaAtividade(
      { nome: "Preparação de superfícies e pintura", rationale: "Corrige imperfeições e aplica o acabamento final.", unidade: "m²" as const },
      "Reforma de loja de 60 m² com demolição completa, instalações hidrossanitárias e elétricas novas, vedações em alvenaria, revestimentos cerâmicos, esquadrias de alumínio e pintura.",
    );
    expect(levantamento.quantidade).toBe(60);
    expect(levantamento.origem).toBe("estimativa");
    expect(levantamento.confidence).toBeNull();
    expect(levantamento.evidence).toContain("Estimativa pela área do escopo");
  });

  it("devolve null com motivo quando não há base nenhuma no escopo", () => {
    const levantamento = quantidadeDaAtividade(
      { nome: "Testes de estanqueidade", rationale: "Verifica vedação antes do fechamento de paredes e pisos.", unidade: "pt" as const },
      ESCOPO_LOJA_60M2,
    );
    expect(levantamento.quantidade).toBeNull();
    expect(levantamento.origem).toBe("ausente");
    expect(levantamento.motivoSemQuantidade).toBeTruthy();
  });
});

describe("buildInitialEapProposal (regressão #2)", () => {
  it("preenche unidade e quantidade nos nós de entrega da reforma de loja", () => {
    const proposta = buildInitialEapProposal(
      {
        name: "Reforma de loja",
        descricao: ESCOPO_LOJA_60M2,
        tipoDeObra: "reforma comercial",
      },
      false,
    );
    const entregas = proposta.nodes.filter(no => no.nodeType === "entrega");
    expect(entregas).toHaveLength(20);
    // O defeito do teste ao vivo: todos os nós mostravam "—" em Un. e Qtde.
    expect(entregas.every(no => no.unit != null)).toBe(true);
    const piso = entregas.find(no => no.name === "Revestimento cerâmico de piso");
    expect(piso?.unit).toBe("m²");
    expect(piso?.plannedQuantity).toBe(45);
    expect(piso?.evidence).toContain("45 m²");
    const pontos = entregas.find(no => no.name === "Infraestrutura de conduítes, caixas e pontos");
    expect(pontos?.unit).toBe("pt");
    expect(pontos?.plannedQuantity).toBe(12);
    // Serviço em m² sempre nasce com quantidade (explícita ou estimada pela área).
    expect(entregas.filter(no => no.unit === "m²").every(no => no.plannedQuantity != null)).toBe(true);
    // Sem base no escopo, a quantidade fica null E o motivo vai no rationale.
    const estanqueidade = entregas.find(no => no.name === "Testes de estanqueidade");
    expect(estanqueidade?.plannedQuantity).toBeNull();
    expect(estanqueidade?.rationale).toContain("ainda não levantada");
    const circuitos = entregas.find(no => no.name === "Adequação de circuitos e quadro de distribuição");
    expect(circuitos?.plannedQuantity).toBeNull();
    expect(circuitos?.rationale).toContain("ainda não levantada");
  });

  it("mantém unit e plannedQuantity null com motivo nos pacotes do caminho não-reforma", () => {
    const proposta = buildInitialEapProposal(
      {
        name: "Edifício residencial",
        descricao: "Construção de edifício residencial de 8 pavimentos em concreto.",
        tipoDeObra: "edifício residencial",
      },
      false,
    );
    const pacotes = proposta.nodes.filter(no => no.nodeType === "pacote");
    expect(pacotes.length).toBeGreaterThan(0);
    expect(pacotes.every(no => no.unit === null && no.plannedQuantity === null)).toBe(true);
  });
});
