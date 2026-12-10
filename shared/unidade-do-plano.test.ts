import { describe, expect, it } from "vitest";
import { validarUnidadeDoPlano } from "./unidade-do-plano";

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
