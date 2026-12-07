import { describe, expect, it } from "vitest";
import {
  buildInitialEapProposal,
  extrairAreaDoEscopo, extrairExclusoes,
  extrairQuantidadesDoEscopo,
  preencherQuantidadesDaProposta,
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
// Escopo da obra 48 do teste ao vivo 4 (06/12/2026): loja térrea de 96 m².
const ESCOPO_LOJA_96M2 = "Loja térrea de 12 x 8 m (96 m²), com alvenaria 120 m²; cobertura 96 m²; piso cerâmico 96 m²; revestimento 60 m²; pintura 180 m²; esquadrias 12 m²; fachada em ACM 20 m².";
// Escopo da obra 49 do teste ao vivo 5 (07/12/2026): galpão de 480 m², com as
// quantidades declaradas serviço por serviço — m³ na sapata, pt nas instalações.
const ESCOPO_GALPAO_VALIDACAO =
  "Construção de um galpão comercial térreo de 480 m² em Fortaleza/CE, sem orçamento. "
  + "Serviços: serviços preliminares e canteiro (480 m²); escavação e fundação em sapatas de concreto armado (36 m³); "
  + "estrutura metálica e laje de piso (480 m²); alvenaria de vedação em bloco cerâmico (260 m²); "
  + "instalações elétricas (48 pontos); instalações hidrossanitárias (12 pontos); "
  + "revestimento cerâmico de piso (480 m²); pintura interna e externa (720 m²); "
  + "esquadrias de alumínio (14 unidades); limpeza final e entrega (480 m²).";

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

  it("casa o plural do nome da fase com o singular do escopo", () => {
    const pares = extrairQuantidadesDoEscopo(ESCOPO_LOJA_96M2, ["revestimentos"]);
    // Sem a expansão para o singular, "revestimentos" não ocorreria no escopo e a lista viria vazia.
    expect(pares).toContainEqual(expect.objectContaining({ valor: 60, unidade: "m²" }));
  });

  it("casa o sinônimo vedação com alvenaria do escopo", () => {
    const pares = extrairQuantidadesDoEscopo(ESCOPO_LOJA_96M2, ["vedação"]);
    // Sem o sinônimo, "vedação" não ocorreria no escopo e a lista viria vazia.
    expect(pares).toContainEqual(expect.objectContaining({ valor: 120, unidade: "m²" }));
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

  it("fase sem grandeza declarada nasce em branco, com o motivo dito", () => {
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
    const encerramento = pacotes.find(no => no.name.includes("Comissionamento"));
    expect(encerramento?.unit).toBe("vb");
    expect(encerramento?.plannedQuantity).toBe(1);
    // Antes, serviço em m² sem par explícito recebia a ÁREA DA OBRA como
    // "estimativa" — e a fundação (m³) aparecia com a metragem do edifício.
    // Agora fica em branco, dizendo por quê, e o engenheiro preenche na revisão.
    const semQuantidade = pacotes.filter(no => no.plannedQuantity === null);
    expect(semQuantidade.length).toBeGreaterThan(0);
    expect(semQuantidade.every(no => no.rationale.includes("não declarada no escopo"))).toBe(true);
    expect(pacotes.every(no => no.evidence?.includes("Estimativa pela área") !== true)).toBe(true);
  });

  it("lê a quantidade de cada fase do serviço declarado (obra 48)", () => {
    const proposta = buildInitialEapProposal(
      {
        name: "Loja térrea",
        descricao: ESCOPO_LOJA_96M2,
        tipoDeObra: "construção de loja",
      },
      false,
      );
    const pacotes = proposta.nodes.filter(no => no.nodeType === "pacote");
    expect(pacotes).toHaveLength(7);
    const vedacoes = pacotes.find(no => no.code === "1.4");
    expect(vedacoes?.unit).toBe("m²");
    expect(vedacoes?.plannedQuantity).toBe(120);
    expect(vedacoes?.confidence).toBe(0.9);
    expect(vedacoes?.evidence).toContain("120 m²");
    // A fase nomeia revestimento: soma piso 96 + revestimento 60 (pintura e
    // esquadrias têm fase própria neste ramo).
    const revestimentos = pacotes.find(no => no.code === "1.5");
    expect(revestimentos?.unit).toBe("m²");
    expect(revestimentos?.plannedQuantity).toBe(156);
    expect(revestimentos?.confidence).toBe(0.9);
    // Fundação não recebe a área da loja: o escopo não declara sapata nenhuma.
    const fundacao = pacotes.find(no => no.code === "1.2");
    expect(fundacao?.plannedQuantity).toBeNull();
    expect(fundacao?.rationale).toContain("não declarada no escopo");
    const encerramento = pacotes.find(no => no.code === "1.7");
    expect(encerramento?.unit).toBe("vb");
    expect(encerramento?.plannedQuantity).toBe(1);
    expect(encerramento?.evidence).toBe("Etapa de encerramento medida por verba (1 vb).");
  });

  it("lê a quantidade de cada fase do serviço declarado (ramo edifício, obra 48)", () => {
    const proposta = buildInitialEapProposal(
      {
        name: "Loja térrea",
        descricao: ESCOPO_LOJA_96M2,
        tipoDeObra: "loja comercial",
      },
      false,
      );
    const pacotes = proposta.nodes.filter(no => no.nodeType === "pacote");
    expect(pacotes).toHaveLength(7);
    const vedacoes = pacotes.find(no => no.code === "1.4");
    expect(vedacoes?.name).toBe("Vedações em alvenaria");
    expect(vedacoes?.unit).toBe("m²");
    expect(vedacoes?.plannedQuantity).toBe(120);
    expect(vedacoes?.confidence).toBe(0.9);
    const acabamentos = pacotes.find(no => no.code === "1.6");
    expect(acabamentos?.unit).toBe("m²");
    expect(acabamentos?.plannedQuantity).toBe(348);
    // Instalações: o escopo da obra 48 não declara ponto elétrico nenhum.
    expect(pacotes.find(no => no.code === "1.5")?.plannedQuantity).toBeNull();
    expect(pacotes.find(no => no.code === "1.2")?.plannedQuantity).toBeNull();
    const encerramento = pacotes.find(no => no.code === "1.7");
    expect(encerramento?.unit).toBe("vb");
    expect(encerramento?.plannedQuantity).toBe(1);
  });

  /**
   * Regressão do teste ao vivo de 07/12/2026 (obra 49): a proposta gravou a ÁREA
   * DO GALPÃO em fases que o escopo media em outra unidade — 480 m² na fundação
   * (que era 36 m³) e 260 m² nas instalações (que eram 60 pontos).
   */
  it("quantidade da fase respeita a unidade do serviço declarado (obra 49)", () => {
    const proposta = buildInitialEapProposal(
      {
        name: "Galpão comercial",
        descricao: ESCOPO_GALPAO_VALIDACAO,
        tipoDeObra: "edificio",
      },
      false,
    );
    const porCodigo = new Map(proposta.nodes.map(no => [no.code, no]));
    expect(porCodigo.get("1.2")).toMatchObject({ unit: "m³", plannedQuantity: 36 });
    expect(porCodigo.get("1.4")).toMatchObject({ unit: "m²", plannedQuantity: 260 });
    expect(porCodigo.get("1.5")).toMatchObject({ unit: "pt", plannedQuantity: 60 });
    expect(porCodigo.get("1.6")).toMatchObject({ unit: "m²", plannedQuantity: 1200 });
    expect(porCodigo.get("1.7")).toMatchObject({ unit: "vb", plannedQuantity: 1 });
  });
});

type PropostaDoAgente = Parameters<typeof preencherQuantidadesDaProposta>[0];

describe("preencherQuantidadesDaProposta (regressão #2, caminho do agente)", () => {
  // Nomes ao vivo da proposta gerada pelo agente na obra 48 (06/12/2026).
         function propostaDoAgente(): PropostaDoAgente {
           const raiz: PropostaDoAgente["nodes"][number] = {
             operation: "propose_eap",
             parentCode: null,
             code: "1",
             name: "Escopo da obra",
             nodeType: "grupo",
             rationale: "Raiz da EAP.",
             unit: null,
             plannedQuantity: null,
           };
           const pacotes: PropostaDoAgente["nodes"] = [
             ["1.1", "Implantação e suporte de obra"],
             ["1.2", "Infraestrutura e fundações"],
             ["1.3", "Estrutura e vedação"],
             ["1.4", "Instalações prediais"],
             ["1.5", "Acabamentos e revestimentos"],
             ["1.6", "Esquadrias e pintura"],
             ["1.7", "Entrega e desmobilização"],
             ].map(([code, name]) => ({
               operation: "propose_eap",
               parentCode: "1",
               code,
               name,
               nodeType: "pacote",
               rationale: `Pacote ${code}.`,
               unit: null,
               plannedQuantity: null,
             }));
           return {
             action: "propose_eap",
             nodes: [raiz, ...pacotes],
             basis: "Escopo da obra 48.",
             assumptions: [],
             missingInformation: [],
           };
         }

         it("preenche unidade e quantidade nos pacotes que o agente deixou em branco (obra 48)", () => {
           const proposta = preencherQuantidadesDaProposta(propostaDoAgente(), {
             name: "Loja térrea",
             descricao: ESCOPO_LOJA_96M2,
             tipoDeObra: "construção de loja",
           });
           const raiz = proposta.nodes.find(no => no.code === "1");
           expect(raiz?.unit).toBeNull();
           expect(raiz?.plannedQuantity).toBeNull();
           const pacotes = proposta.nodes.filter(no => no.nodeType === "pacote");
           expect(pacotes).toHaveLength(7);
           // "Estrutura e vedação" mede-se pela alvenaria declarada (120 m²).
           const estrutura = pacotes.find(no => no.code === "1.3");
           expect(estrutura?.unit).toBe("m²");
           expect(estrutura?.plannedQuantity).toBe(120);
           expect(estrutura?.confidence).toBe(0.9);
           expect(estrutura?.evidence).toContain("120 m²");
           // "Acabamentos e revestimentos" nomeia revestimento: piso 96 + revestimento 60.
           const acabamentos = pacotes.find(no => no.code === "1.5");
           expect(acabamentos?.unit).toBe("m²");
           expect(acabamentos?.plannedQuantity).toBe(156);
           expect(acabamentos?.confidence).toBe(0.9);
           // "Esquadrias e pintura": 12 + 180 = 192 m² (as duas em m², mesma fase).
           const esquadrias = pacotes.find(no => no.code === "1.6");
           expect(esquadrias?.unit).toBe("m²");
           expect(esquadrias?.plannedQuantity).toBe(192);
           expect(esquadrias?.confidence).toBe(0.9);
           // Sem grandeza declarada, fica em branco com o motivo — nunca a área da loja.
           const semBase = pacotes.filter(no => ["1.1", "1.2", "1.4"].includes(no.code ?? ""));
           expect(semBase).toHaveLength(3);
           expect(semBase.every(no => no.plannedQuantity === null && no.rationale.includes("não declarada no escopo"))).toBe(true);
           const entrega = pacotes.find(no => no.code === "1.7");
           expect(entrega?.unit).toBe("vb");
           expect(entrega?.plannedQuantity).toBe(1);
         });

         it("não mexe em nó que já tem unidade e quantidade", () => {
           const proposta = propostaDoAgente();
           const estrutura = proposta.nodes.find(no => no.code === "1.3");
           estrutura!.unit = "m²";
           estrutura!.plannedQuantity = 50;
           const preenchida = preencherQuantidadesDaProposta(proposta, {
             name: "Loja térrea",
             descricao: ESCOPO_LOJA_96M2,
             tipoDeObra: "construção de loja",
           });
           const mantida = preenchida.nodes.find(no => no.code === "1.3");
           expect(mantida?.unit).toBe("m²");
           expect(mantida?.plannedQuantity).toBe(50);
         });
});
