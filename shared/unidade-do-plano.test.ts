import { describe, expect, it } from "vitest";
import {
  OPCOES_DE_UNIDADE,
  descricaoDaUnidade,
  unidadeMedeQuantidadeFisica,
  validarUnidadeDoPlano,
} from "./unidade-do-plano";

/**
 * A unidade `"null"` entrou no plano por um script meu (`String(null)`) e passou
 * em silêncio: a folha e a atividade diziam "null", então o lançamento de
 * 6.938 m² foi aceito como compatível. Ao corrigir a unidade para m², o
 * lançamento ficou órfão. Quem digita "m2", "mq" ou "verba" continua aceito.
 */
describe("unidade do plano", () => {
  it("aceita o vocabulário e os sinônimos de digitação", () => {
    expect(validarUnidadeDoPlano("m²")).toEqual({ unidade: "m²", erro: null });
    expect(validarUnidadeDoPlano("m2")).toEqual({ unidade: "m²", erro: null });
    expect(validarUnidadeDoPlano("MQ")).toEqual({ unidade: "m²", erro: null });
    expect(validarUnidadeDoPlano("verba")).toEqual({ unidade: "vb", erro: null });
    expect(validarUnidadeDoPlano("unid")).toEqual({ unidade: "un", erro: null });
    expect(validarUnidadeDoPlano("pontos")).toEqual({ unidade: "pt", erro: null });
  });

  it("recusa texto que não é unidade, nomeando o que vale", () => {
    const nulo = validarUnidadeDoPlano("null");
    expect(nulo.unidade).toBeNull();
    expect(nulo.erro).toContain('"null"');
    expect(nulo.erro).toContain("m²");
    expect(validarUnidadeDoPlano("banana").erro).toContain("não é reconhecida");
  });

  it("vazio é ausência de unidade, não erro", () => {
    expect(validarUnidadeDoPlano(null)).toEqual({ unidade: null, erro: null });
    expect(validarUnidadeDoPlano("   ")).toEqual({ unidade: null, erro: null });
  });
});

/**
 * A LISTA DA TELA (11/12/2026).
 *
 * A validação fechava a porta, mas a pessoa ainda precisava adivinhar o símbolo.
 * Quem não sabia deixava "vb" — e cinco serviços de fundação da obra 26 ficaram
 * medidos em verba, sem como acompanhar produtividade. A lista é a mesma do
 * vocabulário, com significado ao lado.
 */
describe("lista de unidades da tela", () => {
  it("cobre exatamente o vocabulário aceito — nem mais, nem menos", () => {
    const valores = OPCOES_DE_UNIDADE.map(opcao => opcao.valor);
    expect(valores.sort()).toEqual(["conj", "kg", "ml", "m²", "m³", "pt", "un", "vb"].sort());
    // Toda opção precisa passar na própria validação do servidor.
    for (const valor of valores) {
      expect(validarUnidadeDoPlano(valor)).toEqual({ unidade: valor, erro: null });
    }
  });

  it("toda unidade tem significado e rótulo", () => {
    for (const opcao of OPCOES_DE_UNIDADE) {
      expect(opcao.rotulo.trim().length).toBeGreaterThan(0);
      expect(opcao.descricao.length).toBeGreaterThan(10);
    }
  });

  it("separa unidade física de verba/conjunto", () => {
    expect(unidadeMedeQuantidadeFisica("m²")).toBe(true);
    expect(unidadeMedeQuantidadeFisica("m3")).toBe(true);
    expect(unidadeMedeQuantidadeFisica("kg")).toBe(true);
    expect(unidadeMedeQuantidadeFisica("vb")).toBe(false);
    expect(unidadeMedeQuantidadeFisica("conj")).toBe(false);
    // Fora do vocabulário não é "física" nem "verba": é desconhecida.
    expect(unidadeMedeQuantidadeFisica("banana")).toBeNull();
    expect(unidadeMedeQuantidadeFisica(null)).toBeNull();
  });

  it("explica a unidade mesmo quando vem escrita de outro jeito", () => {
    expect(descricaoDaUnidade("m2")).toContain("área");
    expect(descricaoDaUnidade("verba")).toContain("verba");
    expect(descricaoDaUnidade("banana")).toBeNull();
  });

  /**
   * O banco tem as duas formas: o catálogo/extração gravaram "m2"; a validação
   * da API grava "m²". O `<select>` compara valor literal — sem normalizar,
   * metade da obra 26 aparecia como "fora do vocabulário" no próprio campo que
   * existe para escolher a unidade.
   */
  it("a forma antiga é reconhecida como a canônica", () => {
    expect(validarUnidadeDoPlano("m2").unidade).toBe("m²");
    expect(validarUnidadeDoPlano("m3").unidade).toBe("m³");
    expect(validarUnidadeDoPlano("und").unidade).toBe("un");
    expect(unidadeMedeQuantidadeFisica("m2")).toBe(true);
    expect(descricaoDaUnidade("m2")).toBe(descricaoDaUnidade("m²"));
  });
});
