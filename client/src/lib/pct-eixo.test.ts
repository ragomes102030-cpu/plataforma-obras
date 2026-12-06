import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { pctEixo } from "./pct-eixo";

const lerFonte = (relativo: string) =>
  readFileSync(fileURLToPath(new URL(relativo, import.meta.url)), "utf8");

describe("pctEixo — eixo Y da Curva S (Fase C, #10)", () => {
  it("arredonda 100.00000000000001 para 100.0% (pesos que somam 100 com erro de ponto flutuante)", () => {
    expect(pctEixo(100.00000000000001)).toBe("100.0%");
  });

  it("mantém 1 casa decimal nos demais valores", () => {
    expect(pctEixo(0)).toBe("0.0%");
    expect(pctEixo(50)).toBe("50.0%");
    expect(pctEixo(33.333)).toBe("33.3%");
  });

  it("não deixa escapar o ruído binário de somas de pesos que totalizam 100", () => {
    const soma = [33.33333333333333, 33.33333333333333, 33.33333333333333].reduce((a, b) => a + b, 0);
    expect(pctEixo(soma)).toBe("100.0%");
    expect(pctEixo(soma)).not.toContain("100.00000000000001");
  });

  it("Control Tower, curva física e AbaCurvaS usam pctEixo no eixo/tooltip (nada de n + \"%\")", () => {
    for (const arquivo of [
      "../components/CurvaSControlTower.tsx",
      "../components/CurvaFisicaDashboard.tsx",
      "../components/AbaCurvaS.tsx",
    ]) {
      const fonte = lerFonte(arquivo);
      expect(fonte).toContain("pctEixo");
      expect(fonte).not.toContain('n + "%"');
    }
  });
});
