import { describe, expect, it } from "vitest";
import {
  esforcoProvisorioDoServico,
  INDICES_DE_ESFORCO,
  memoriaDoPeso,
  pesosProporcionaisAoEsforco,
} from "./peso-fisico-provisorio";

/**
 * PESO FÍSICO A PARTIR DE QUANTIDADE × ESFORÇO.
 *
 * Peso é participação no TRABALHO da obra. A conta é homem-hora por unidade; o
 * conjunto fecha 100% sem sobra de dízima, e cada peso leva a memória de cálculo
 * que o engenheiro confere antes de aprovar.
 */
describe("peso físico provisório por esforço", () => {
  it("reconhece o serviço pelo nome e exige a unidade compatível", () => {
    expect(esforcoProvisorioDoServico("Alvenaria de bloco cerâmico 14 cm", "m²")?.hhPorUnidade).toBe(0.55);
    expect(esforcoProvisorioDoServico("Rodapé em porcelanato", "ml")?.hhPorUnidade).toBe(0.3);
    expect(esforcoProvisorioDoServico("Tomada 2P+T", "pt")?.hhPorUnidade).toBe(2.5);
    // Unidade sem coeficiente no grupo não vira peso: alvenaria medida em m³
    // (parede curva, graute) não usa o coeficiente de m².
    expect(esforcoProvisorioDoServico("Alvenaria de bloco", "m³")).toBeNull();
    expect(esforcoProvisorioDoServico("Serviço sem grupo", "m²")).toBeNull();
  });

  it("distribui 100% proporcionalmente ao esforço", () => {
    const pesos = pesosProporcionaisAoEsforco([
      { id: 1, esforco: 30 },
      { id: 2, esforco: 60 },
      { id: 3, esforco: 10 },
    ]);
    expect(pesos.get(2)).toBeCloseTo(60, 6);
    expect(pesos.get(1)).toBeCloseTo(30, 6);
    expect([...pesos.values()].reduce((soma, peso) => soma + peso, 0)).toBeCloseTo(100, 6);
  });

  it("fecha 100 exatamente mesmo com dízima (resíduo no maior peso)", () => {
    const pesos = pesosProporcionaisAoEsforco([
      { id: 1, esforco: 1 },
      { id: 2, esforco: 1 },
      { id: 3, esforco: 1 },
    ]);
    const soma = [...pesos.values()].reduce((acc, peso) => acc + peso, 0);
    expect(Number(soma.toFixed(6))).toBe(100);
  });

  it("ignora esforço zero e devolve vazio quando nada é calculável", () => {
    expect(pesosProporcionaisAoEsforco([{ id: 1, esforco: 0 }]).size).toBe(0);
    expect(pesosProporcionaisAoEsforco([]).size).toBe(0);
    const comZero = pesosProporcionaisAoEsforco([{ id: 1, esforco: 0 }, { id: 2, esforco: 10 }]);
    expect(comZero.has(1)).toBe(false);
    expect(comZero.get(2)).toBeCloseTo(100, 6);
  });

  it("a memória de cálculo mostra a conta inteira, não só o percentual", () => {
    const texto = memoriaDoPeso({ quantidade: 62, unidade: "m²", hhPorUnidade: 0.55, esforco: 34.1, esforcoTotal: 769.65, peso: 4.4306 });
    expect(texto).toContain("62 m² × 0.55 hh/unidade = 34.10 hh");
    expect(texto).toContain("de 769.65 hh totais");
    expect(texto).toContain("4.4306%");
    expect(texto.length).toBeGreaterThan(12);
  });

  it("cobre as unidades que a obra real traz (quadro elétrico em un, vidro em m²)", () => {
    expect(esforcoProvisorioDoServico("Quadro de distribuição com disjuntores", "un")).toMatchObject({
      grupo: "Instalações elétricas", hhPorUnidade: 8,
    });
    expect(esforcoProvisorioDoServico("Vidro temperado da fachada", "m²")).toMatchObject({
      grupo: "Esquadrias", hhPorUnidade: 0.8,
    });
    expect(esforcoProvisorioDoServico("Rodapé em porcelanato", "ml")?.hhPorUnidade).toBe(0.3);
  });

  it("todo índice declara referência e valor positivo", () => {
    for (const indice of INDICES_DE_ESFORCO) {
      expect(indice.hhPorUnidade).toBeGreaterThan(0);
      expect(indice.referencia).toContain("provisório");
    }
  });
});
