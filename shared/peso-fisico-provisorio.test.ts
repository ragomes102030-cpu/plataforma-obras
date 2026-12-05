import { describe, expect, it } from "vitest";
import {
  esforcoPorDuracao,
  esforcoProvisorioDoServico,
  HH_POR_DIA_PESO_POR_DURACAO,
  INDICES_DE_ESFORCO,
  memoriaDoPeso,
  memoriaDoPesoPorDuracao,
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

  it("novos índices: forma e armação da estrutura, metro linear das instalações e teste por ponto", () => {
    // Forma de madeira (m²) e armação de aço (kg): a estrutura medida fora do
    // volume ficava sem peso.
    expect(esforcoProvisorioDoServico("Estrutura", "m²")).toMatchObject({
      grupo: "Estrutura", hhPorUnidade: 1.2,
    });
    expect(esforcoProvisorioDoServico("Estrutura", "kg")).toMatchObject({
      grupo: "Estrutura", hhPorUnidade: 0.08,
    });
    // Eletroduto e cabo por metro linear; tubulação por metro linear.
    expect(esforcoProvisorioDoServico("Instalações elétricas", "ml")).toMatchObject({
      grupo: "Instalações elétricas", hhPorUnidade: 0.4,
    });
    expect(esforcoProvisorioDoServico("Instalações hidrossanitárias", "ml")).toMatchObject({
      grupo: "Instalações hidrossanitárias", hhPorUnidade: 0.5,
    });
    // Teste final por ponto de verificação. O rótulo é o serviço ("Testes finais"): o nome do grupo ("Limpeza e entrega") classifica como preliminares, pelo termo "limpeza".
    expect(esforcoProvisorioDoServico("Testes finais", "pt")).toMatchObject({
      grupo: "Limpeza e entrega", hhPorUnidade: 2,
    });
  });

  it("peso por duração: 8 hh por dia, com memória de cálculo própria", () => {
    expect(HH_POR_DIA_PESO_POR_DURACAO).toBe(8);
    expect(esforcoPorDuracao(5)).toBe(40);
    expect(esforcoPorDuracao(0)).toBe(0);
    const texto = memoriaDoPesoPorDuracao({ duracaoDias: 5, esforco: 40, esforcoTotal: 165.1, peso: 24.2271 });
    expect(texto).toContain("Peso por duração: 5 dias × 8 hh/dia = 40.00 hh");
    expect(texto).toContain("de 165.10 hh totais");
    expect(texto).toContain("24.2271%");
    expect(texto).toContain("duração da atividade a 1 pessoa");
  });
});
