import { describe, expect, it } from "vitest";
import { rotuloDaBase, validarBaseDoPeso } from "./base-do-peso";

/**
 * Teste ao vivo de 07/12/2026 (obra 49): 7 pesos somando 100% aprovados com
 * 3 atividades medidas por esforço (hh) e 4 por duração. A soma fechou; a medida
 * não existiu. A partir daqui a aprovação recusa a mistura.
 */
describe("base do peso físico", () => {
  it("aceita quando todas as atividades têm a mesma base", () => {
    const resultado = validarBaseDoPeso([
      { codigo: "1.1", base: "hh", peso: 10 },
      { codigo: "1.2", base: "hh", peso: 90 },
    ]);
    expect(resultado).toMatchObject({ ok: true, base: "hh" });
    expect(resultado.problema).toBeNull();
  });

  it("recusa base misturada e diz quem está de cada lado", () => {
    const resultado = validarBaseDoPeso([
      { codigo: "1.1", base: "hh", peso: 10 },
      { codigo: "1.5", base: "duracao", peso: 40 },
      { codigo: "1.6", base: "duracao", peso: 50 },
    ]);
    expect(resultado.ok).toBe(false);
    expect(resultado.problema).toContain("bases diferentes");
    expect(resultado.problema).toContain("1.1");
    expect(resultado.problema).toContain("1.5, 1.6");
    expect(resultado.problema).toContain("Escolha UMA base");
  });

  it("recusa peso sem base declarada", () => {
    const resultado = validarBaseDoPeso([
      { codigo: "1.1", base: "hh", peso: 50 },
      { codigo: "1.2", base: null, peso: 50 },
    ]);
    expect(resultado.ok).toBe(false);
    expect(resultado.problema).toContain("sem base declarada");
    expect(resultado.problema).toContain("1.2");
  });

  it("ignora atividade sem peso na conta da base", () => {
    const resultado = validarBaseDoPeso([
      { codigo: "1.1", base: "duracao", peso: 100 },
      { codigo: "1.9", base: null, peso: 0 },
    ]);
    expect(resultado).toMatchObject({ ok: true, base: "duracao" });
  });

  it("sem nenhum peso não há o que aprovar", () => {
    expect(validarBaseDoPeso([])).toMatchObject({ ok: false, base: null });
  });

  it("o rótulo diz o que a base significa", () => {
    expect(rotuloDaBase("hh")).toContain("esforço");
    expect(rotuloDaBase("duracao")).toContain("duração");
  });
});
