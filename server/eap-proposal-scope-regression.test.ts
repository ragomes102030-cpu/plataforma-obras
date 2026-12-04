import { describe, expect, it } from "vitest";
import { buildInitialEapProposal } from "./construction/eap-proposal";
import { validateAndNormalizeEapProposal, validateEapScope } from "./construction/eap-validator";
import { validateEapForApproval } from "./construction/eap-approval-validator";

/**
 * A PROPOSTA TEM QUE SER APLICÁVEL, NÃO SÓ BONITA.
 *
 * O botão "Aplicar 30 aceitos como rascunho" nunca aplicava nada — e não era (só)
 * o `window.confirm`: as nove fases da reforma nasciam como `pacote` e recebiam
 * vinte filhos embaixo. O validador de aplicação recusa filho de pacote de
 * trabalho ("um pacote é terminal"), então a proposta de 30 nós era reprovada
 * com 20 erros na hora de gravar. A tela mostrava `validation.valid: true`
 * porque a validação que o gerador anexa é outra, mais fraca.
 *
 * Este teste roda a validação REAL de aplicação sobre a proposta.
 */
describe("proposta de reforma aplicável", () => {
  const casos = [
    { nome: "loja", descricao: "Reforma de loja de 60 m²: demolição, instalações, forro, piso e vitrine.", tipoDeObra: "reforma" },
    { nome: "apartamento", descricao: "Reforma de apartamento com sala, dois banheiros e cozinha.", tipoDeObra: "reforma" },
    { nome: "edificação nova", descricao: "Edifício residencial com quatro pavimentos.", tipoDeObra: "Edificação / construção nova" },
  ] as const;

  for (const caso of casos) {
    it(`passa na validação de aplicação: ${caso.nome}`, () => {
      const proposta = buildInitialEapProposal(
        { name: `Obra — ${caso.nome}`, descricao: caso.descricao, tipoDeObra: caso.tipoDeObra },
        false
      );
      const normalizada = validateAndNormalizeEapProposal([], proposta);
      const erros = (normalizada.validation?.issues ?? []).filter(item => item.severity === "error");
      expect(erros.map(item => `${item.code}: ${item.message}`)).toEqual([]);
      expect(normalizada.validation?.valid).toBe(true);
      // Grupo com filhos, não pacote: o pacote de trabalho é terminal.
      const fases = proposta.nodes.filter(node => node.code && node.code.split(".").length === 2);
      expect(fases.length).toBeGreaterThan(0);
      const comFilhos = fases.filter(fase =>
        proposta.nodes.some(node => node.parentCode === fase.code)
      );
      expect(comFilhos.every(fase => fase.nodeType === "grupo")).toBe(true);
      // A reforma desce até atividade; a edificação nova para nas macros fases.
      if (caso.tipoDeObra === "reforma") expect(comFilhos).toHaveLength(fases.length);
    });
  }

  /**
   * APLICAR NÃO BASTA: A OBRA DO ZERO TEM QUE CONSEGUIR APROVAR.
   *
   * A proposta chegava com as folhas sem dicionário. Aplicar dava certo e a
   * aprovação recusava com 20 × "folha ainda não está pronta"; o botão
   * "completar dicionário" não cobria esses nomes (a proposta de reforma não é
   * o template da tipologia) e a obra travava antes da primeira atividade.
   * Este teste materializa a proposta como nós da EAP e roda o validador de
   * aprovação real, do jeito que o servidor roda.
   */
  it("a proposta de reforma vira EAP aprovável, com o dicionário das folhas", () => {
    for (const caso of [
      { nome: "Loja 60 m² — Reforma", descricao: "Reforma de loja: demolição, instalações, piso, pintura e vitrine.", tipoDeObra: "reforma" },
      { nome: "Edifício residencial", descricao: "Edificação residencial com quatro pavimentos.", tipoDeObra: "Edificação / construção nova" },
    ] as const) {
      const proposta = buildInitialEapProposal(caso, false);
      const nos = proposta.nodes.map((item, indice) => {
        const id = indice + 1;
        return {
          id,
          projectId: 1,
          code: item.code ?? "",
          name: item.name,
          parentId: item.parentCode == null ? null : (proposta.nodes.findIndex(outro => outro.code === item.parentCode) + 1),
          level: (item.code ?? "").split(".").length,
          nodeType: item.nodeType,
          unit: item.unit ?? null,
          plannedQuantity: item.plannedQuantity == null ? null : String(item.plannedQuantity),
          sortOrder: indice,
          description: item.description ?? null,
          inclusions: item.inclusions ?? null,
          exclusions: item.exclusions ?? null,
          acceptanceCriteria: item.acceptanceCriteria ?? null,
          responsible: item.responsible ?? null,
          location: item.location ?? null,
          scopeStatus: "rascunho",
          decompositionBasis: item.decompositionBasis ?? null,
        };
      });

      // Padrão de dicionário que a tela oferece por padrão nesta obra.
      const aprovacao = validateEapForApproval(nos as never, [
        "description", "inclusions", "exclusions", "acceptanceCriteria",
      ]);
      const bloqueios = aprovacao.issues.filter(item => item.code === "eap_leaf_not_ready" || item.severity === "error");
      expect({ caso: caso.nome, bloqueios: bloqueios.map(item => item.message) }).toEqual({ caso: caso.nome, bloqueios: [] });
      expect(aprovacao.valid).toBe(true);
    }

    // O que continua pendente de propósito é o que é decisão do engenheiro.
    const proposta = buildInitialEapProposal(
      { name: "Loja", descricao: "Reforma de loja.", tipoDeObra: "reforma" },
      false
    );
    const nos = proposta.nodes.map((item, indice) => ({
      id: indice + 1, projectId: 1, code: item.code ?? "", name: item.name,
      parentId: item.parentCode == null ? null : (proposta.nodes.findIndex(outro => outro.code === item.parentCode) + 1),
      level: (item.code ?? "").split(".").length, nodeType: item.nodeType,
      unit: item.unit ?? null, plannedQuantity: null, sortOrder: indice,
      description: item.description ?? null, inclusions: item.inclusions ?? null,
      exclusions: item.exclusions ?? null, acceptanceCriteria: item.acceptanceCriteria ?? null,
      responsible: item.responsible ?? null, location: item.location ?? null,
      scopeStatus: "rascunho", decompositionBasis: item.decompositionBasis ?? null,
    }));
    const escopo = validateEapScope(nos as never, {
      requireDictionaryForLeaves: true,
      requiredDictionaryFields: ["responsible"],
    });
    expect(escopo.issues.some(item => item.code === "eap_leaf_not_ready")).toBe(true);
  });

  /**
   * A RAIZ PRECISA DECLARAR ESCOPO PARA A BASELINE.
   *
   * A captura de baseline recusa quando o pai não tem descrição/inclusões ("a
   * regra dos 100% não é comprovada só pela hierarquia"). A proposta nascia só
   * com `rationale` na raiz, então a obra do zero aprovava a versão e travava
   * exatamente no passo que o engenheiro pede uma vez: congelar a baseline.
   */
  it("a raiz da proposta declara o escopo que os filhos cobrem", () => {
    for (const caso of [
      { name: "Loja 60 m²", descricao: "Reforma de loja: demolição, instalações, piso, pintura.", tipoDeObra: "reforma" },
      { name: "Edifício", descricao: "Edificação residencial com quatro pavimentos.", tipoDeObra: "Edificação / construção nova" },
    ] as const) {
      const proposta = buildInitialEapProposal(caso, false);
      const raiz = proposta.nodes.find(node => node.code === "1")!;
      expect(String(raiz.description ?? "").trim().length).toBeGreaterThan(20);
      expect(String(raiz.inclusions ?? "").trim().length).toBeGreaterThan(20);
    }
  });
});

describe("proposta inicial de EAP sensível ao escopo", () => {
  it("mantém sistemas construtivos declarados sem presumir contenções ou áreas externas", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Residencial Multifamiliar 6 Pavimentos",
        descricao:
          "Edificação residencial com seis pavimentos, fundações, estrutura de concreto, alvenaria, instalações e acabamentos.",
        tipoDeObra: "Edificação residencial multifamiliar",
      },
      false
    );

    expect(proposal.nodes).toHaveLength(8);
    expect(proposal.nodes[0]).toMatchObject({
      code: "1",
      nodeType: "grupo",
      parentCode: null,
    });

    const phases = proposal.nodes.slice(1);
    expect(phases).toHaveLength(7);
    expect(phases.every((node) => node.parentCode === "1")).toBe(true);
    expect(phases.every((node) => node.nodeType === "pacote")).toBe(true);

    const names = phases.map((node) => node.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "Infraestrutura e fundações",
        "Estrutura de concreto",
        "Vedações em alvenaria",
        "Instalações prediais (sistemas a confirmar)",
        "Acabamentos e componentes internos (escopo a confirmar)",
        "Comissionamento, documentação e entrega",
      ])
    );
    expect(names).not.toContain("Fundações e contenções");
    expect(names).not.toContain("Áreas externas e urbanização");
  });

  it("deixa sistemas e serviços externos em aberto quando o escopo não os define", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "PROJETO ESCOLA ARQUIMEDES",
        descricao: "Obra didática: edifício residencial, térreo e três pavimentos, 12 apartamentos, sem subsolo. Lote, projetos e sistemas construtivos não definidos.",
        tipoDeObra: "Edificação / construção nova",
      },
      false
    );

    const names = proposal.nodes.map(node => node.name);
    expect(names).toContain("Estrutura resistente (sistema a definir)");
    expect(names).toContain("Vedações e envoltória (sistema a definir)");
    expect(names).not.toContain("Estrutura de concreto");
    expect(names).not.toContain("Vedações em alvenaria");
    expect(names).not.toContain("Fundações e contenções");
    expect(names).not.toContain("Áreas externas e urbanização");
    expect(proposal.assumptions.join(" ")).toContain("não presume sistemas construtivos");
    expect(proposal.missingInformation.join(" ")).toContain("lote e sondagem");
  });

  it("usa uma decomposição macro conservadora quando o escopo não identifica uma edificação", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Pavimentação de Via Urbana",
        descricao: "Implantação de pavimento asfáltico, drenagem e sinalização.",
        tipoDeObra: "Infraestrutura viária",
      },
      false
    );

    const names = proposal.nodes.map((node) => node.name);
    expect(names).toContain("Infraestrutura");
    expect(names).toContain("Estrutura e sistemas principais");
    expect(names).not.toContain("Fundações e contenções");
  });

  it("trata reforma de unidade existente como reforma, sem fundação, estrutura nova nem áreas externas", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "PILOTO — Reforma Apartamento Meireles 92m²",
        descricao:
          "Reforma de apartamento de 92 m² em edifício existente, 3 quartos, 2 banheiros, sala e cozinha. " +
          "Inclui demolição de alvenarias internas, revisão das instalações hidráulicas e elétricas, troca de " +
          "revestimentos de piso e parede, forro de gesso, pintura, esquadrias de alumínio e mobiliário fixo da " +
          "cozinha. Não inclui fachada, área comum do condomínio nem estrutura. Prazo previsto de 4 meses.",
        tipoDeObra: "reforma",
      },
      false
    );

    const nomes = proposal.nodes.map(node => node.name);
    // O erro que originou este teste: "apartamento" fazia o gerador usar o
    // modelo de construção nova e propor fundação/estrutura para uma reforma.
    expect(nomes).not.toContain("Fundações e contenções");
    expect(nomes).not.toContain("Estrutura de concreto");
    expect(nomes).not.toContain("Áreas externas e urbanização");
    expect(nomes).not.toContain("Cobertura");

    expect(nomes).toEqual(
      expect.arrayContaining([
        "Demolições e remoções",
        "Instalações hidrossanitárias",
        "Instalações elétricas",
        "Vedações, forros e gesso",
        "Revestimentos",
        "Esquadrias e mobiliário fixo",
        "Pintura e acabamentos finais",
        "Limpeza, testes e entrega",
      ])
    );

    // A proposta de reforma desce até atividade (folha), não para em macrofase.
    const fases = proposal.nodes.filter(node => node.parentCode === "1");
    const atividades = proposal.nodes.filter(node => (node.code ?? "").split(".").length === 3);
    expect(fases).toHaveLength(9);
    expect(atividades).toHaveLength(20);
    expect(proposal.nodes).toHaveLength(30);
    for (const atividade of atividades) {
      expect(proposal.nodes.some(node => node.code === atividade.parentCode)).toBe(true);
      expect(atividade.nodeType).toBe("entrega");
    }

    expect(proposal.basis.join(" ")).toContain("reforma");
    expect(proposal.basis.join(" ")).toContain("estrutura");
    expect(proposal.validation?.issues.map(item => item.code)).toContain(
      "eap_estrutura_base_por_tipologia"
    );
  });

  it("descreve uma loja como loja, não como apartamento com cozinha", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Loja 60 m² — Reforma",
        descricao:
          "Reforma de loja de 60 m² em shopping: demolição de divisórias, novas instalações elétricas e " +
          "hidráulicas, forro, piso porcelanato, pintura e vitrine. Não inclui fachada.",
        tipoDeObra: "reforma",
      },
      false
    );

    const nomes = proposal.nodes.map(node => node.name);
    expect(nomes).not.toContain("Proteção do apartamento e das áreas comuns");
    expect(nomes).not.toContain("Instalação de mobiliário fixo da cozinha");
    expect(nomes).toContain("Proteção da loja e das áreas comuns do edifício");
    expect(nomes).toContain("Instalação de balcão e mobiliário fixo do atendimento");
    expect(proposal.basis.join(" ")).toContain("unidade comercial");
    expect(proposal.missingInformation.join(" ")).toContain("vitrine");
    // A estrutura da proposta é a mesma da reforma residencial: só o texto muda.
    expect(proposal.nodes.filter(node => node.parentCode === "1")).toHaveLength(9);
  });

  it("mantém o texto residencial quando a unidade é um apartamento", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Reforma Apartamento Meireles",
        descricao: "Reforma de apartamento com cozinha, banheiros e sala.",
        tipoDeObra: "reforma",
      },
      false
    );
    const nomes = proposal.nodes.map(node => node.name);
    expect(nomes).toContain("Proteção do apartamento e das áreas comuns");
    expect(nomes).toContain("Instalação de mobiliário fixo da cozinha");
    expect(proposal.basis.join(" ")).toContain("unidade residencial");
  });

  it("remove a fase quando o escopo exclui explicitamente aquele serviço", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Reforma de sala comercial",
        descricao:
          "Reforma de sala comercial com demolição de divisórias, instalações elétricas e forro. Não inclui pintura.",
        tipoDeObra: "reforma",
      },
      false
    );

    const nomes = proposal.nodes.map(node => node.name);
    expect(nomes).toContain("Demolições e remoções");
    expect(nomes).not.toContain("Pintura e acabamentos finais");
    expect(nomes).not.toContain("Preparação de superfícies e pintura");
  });

  it("não cria proposta inicial quando a obra já possui EAP", () => {
    const proposal = buildInitialEapProposal(
      {
        name: "Residencial já estruturado",
        descricao: "Obra com EAP existente.",
        tipoDeObra: "Residencial",
      },
      true
    );

    expect(proposal.nodes).toEqual([]);
  });
});
