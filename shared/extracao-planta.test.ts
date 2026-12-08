import { describe, expect, it } from "vitest";
import { nomeDoServicoExtraido, propostaDaExtracao, type ResultadoDaExtracao } from "./extracao-planta";

/**
 * NOME DE SERVIÇO, NÃO NOME DE CAMADA (08/12/2026).
 *
 * Na prova com a planta da loja 12×8 (obra 53), a EAP nasceu com
 * `PAREDES-ALVENARIA`, `ELETRICA-TOMADAS` — fiel ao CAD e ilegível como serviço.
 * O dicionário do escopo não reconheceu nenhuma das 12 folhas, porque procura
 * nome de serviço: `semTemplate` listou as 12.
 */
describe("nome do serviço extraído", () => {
  it("monta grupo + qualificador legível", () => {
    expect(nomeDoServicoExtraido({ descricao: "PAREDES-ALVENARIA", grupo: "Alvenaria" }))
      .toBe("Alvenaria — Paredes");
    expect(nomeDoServicoExtraido({ descricao: "PISO-ACABADO", grupo: "Revestimentos" }))
      .toBe("Revestimentos — Piso acabado");
    expect(nomeDoServicoExtraido({ descricao: "FORRO-GESSO", grupo: "Revestimentos" }))
      .toBe("Revestimentos — Forro gesso");
  });

  it("não repete a disciplina quando a camada diz o mesmo em singular", () => {
    // O grupo diz "Instalações elétricas"; a camada diz "ELETRICA-TOMADAS".
    expect(nomeDoServicoExtraido({ descricao: "ELETRICA-TOMADAS", grupo: "Instalações elétricas" }))
      .toBe("Instalações elétricas — Tomadas");
    // "hidrossanitárias" e "hidráulica" são a mesma família, com radicais diferentes.
    expect(nomeDoServicoExtraido({ descricao: "HIDRAULICA-AGUA-FRIA", grupo: "Instalações hidrossanitárias" }))
      .toBe("Instalações hidrossanitárias — Água fria");
  });

  it("devolve acento às palavras do desenho e vírgula à medida", () => {
    expect(nomeDoServicoExtraido({ descricao: "PORTA-0.90", grupo: "Esquadrias" }))
      .toBe("Esquadrias — Porta 0,90");
    expect(nomeDoServicoExtraido({ descricao: "HIDRAULICA-ESGOTO", grupo: "Instalações hidrossanitárias" }))
      .toBe("Instalações hidrossanitárias — Esgoto");
  });

  it("não duplica o nome quando a camada é só o grupo", () => {
    expect(nomeDoServicoExtraido({ descricao: "ALVENARIA", grupo: "Alvenaria" })).toBe("Alvenaria");
  });

  /**
   * Planilha de serviços já vem com nome de serviço — traduzir ali destrói
   * informação. Só rótulo técnico de CAD é traduzido.
   */
  it("preserva a descrição que já é nome de serviço", () => {
    expect(nomeDoServicoExtraido({ descricao: "Alvenaria de bloco cerâmico", grupo: "Alvenaria" }))
      .toBe("Alvenaria de bloco cerâmico");
    expect(nomeDoServicoExtraido({ descricao: "Pintura acrílica nas paredes", grupo: "Pintura" }))
      .toBe("Pintura acrílica nas paredes");
  });

  it("a folha da proposta usa o nome do serviço e a camada crua fica na evidência", () => {
    const resultado: ResultadoDaExtracao = {
      fonte: "dxf",
      arquivo: "planta.dxf",
      resumo: { camadas: 1, camadasComGeometria: 1, textos: 0, blocos: 0, ambientes: [] },
      pendencias: [],
      itens: [{
        codigo: null,
        descricao: "ELETRICA-TOMADAS",
        unidade: "pt",
        quantidade: 12,
        duracaoDias: null,
        grupo: "Instalações elétricas",
        origem: "camada ELETRICA-TOMADAS",
        confianca: 0.55,
        evidencia: "12 símbolo(s) em círculo na camada ELETRICA-TOMADAS.",
      }],
    };
    const proposta = propostaDaExtracao(resultado, { raiz: "Escopo extraído" });
    const folha = proposta.nodes.find(no => no.nodeType === "pacote")!;
    expect(folha.name).toBe("Instalações elétricas — Tomadas");
    expect(folha.plannedQuantity).toBe(12);
    expect(folha.unit).toBe("pt");
    // Nada se perde: a camada continua identificável.
    expect(folha.rationale).toContain("ELETRICA-TOMADAS");
    expect(folha.evidence).toContain("ELETRICA-TOMADAS");
  });

  /**
   * IRMÃO DECLARADO NA EXCLUSÃO (08/12/2026).
   *
   * Numa EAP vinda de planta os irmãos diferem só pelo tamanho ("Porta 0,90" ×
   * "Porta 0,80") e o validador de escopo avisava "possível sobreposição" em
   * cada par — 6 avisos para o engenheiro descartar um a um. A validação aceita
   * a fronteira quando cada irmão exclui o código do outro; a proposta passou a
   * declarar isso, e é verdade: este pacote não cobre aquele serviço.
   */
  it("cada folha exclui os irmãos pelo código", () => {
    const resultado: ResultadoDaExtracao = {
      fonte: "dxf",
      arquivo: "planta.dxf",
      resumo: { camadas: 1, camadasComGeometria: 1, textos: 0, blocos: 2, ambientes: [] },
      pendencias: [],
      itens: [
        { codigo: null, descricao: "PORTA-0.90", unidade: "un", quantidade: 2, duracaoDias: null, grupo: "Esquadrias", origem: "bloco PORTA-0.90", confianca: 0.9, evidencia: "2 inserções" },
        { codigo: null, descricao: "PORTA-0.80", unidade: "un", quantidade: 1, duracaoDias: null, grupo: "Esquadrias", origem: "bloco PORTA-0.80", confianca: 0.9, evidencia: "1 inserção" },
      ],
    };
    const proposta = propostaDaExtracao(resultado, { raiz: "Escopo extraído" });
    const folhas = proposta.nodes.filter(no => no.nodeType === "pacote");
    expect(folhas).toHaveLength(2);
    expect(folhas[0]!.exclusions).toContain(folhas[1]!.code);
    expect(folhas[1]!.exclusions).toContain(folhas[0]!.code);
  });
});
