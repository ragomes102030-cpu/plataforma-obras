import { describe, expect, it } from "vitest";
import { classificarServico } from "./extracao-planta";
import { esforcoProvisorioDoServico } from "./peso-fisico-provisorio";

/**
 * TODO SERVIÇO DA REFORMA PADRÃO PRECISA DE PESO.
 *
 * O peso físico depende de (grupo da EAP + unidade). Quando um serviço não tem
 * grupo ou não tem índice, ele fica FORA da conta e o avanço físico nunca fecha:
 * `proporPesosFisicos` normaliza só os cobertos para 100% e `aprovarPesosFisicos`
 * recusa porque falta peso — a Curva S física fica indisponível para sempre.
 *
 * Foi o que a prova da Fase 5 mostrou: 9 dos 20 serviços da proposta de reforma
 * sem índice (mobilização sem grupo por causa do plural, proteção, conduítes,
 * balcão, rejuntes, testes finais, limpeza fina...).
 */
const SERVICOS_DA_REFORMA: Array<[string, string, string]> = [
  ["1.1.1", "Mobilização, canteiro e sinalização", "m²"],
  ["1.1.2", "Proteção da loja e das áreas comuns do edifício", "m²"],
  ["1.2.1", "Demolição de alvenarias internas", "m²"],
  ["1.2.2", "Remoção de revestimentos, louças e metais", "m²"],
  ["1.2.3", "Remoção de esquadrias e forros existentes", "m²"],
  ["1.3.1", "Adequação da rede de água fria", "pt"],
  ["1.3.2", "Adequação da rede de esgoto e ventilação", "pt"],
  ["1.3.3", "Testes de estanqueidade", "pt"],
  ["1.4.1", "Adequação de circuitos e quadro de distribuição", "un"],
  ["1.4.2", "Infraestrutura de conduítes, caixas e pontos", "pt"],
  ["1.5.1", "Alvenaria de vedação e encunhamento", "m²"],
  ["1.5.2", "Forro de gesso, sancas e iluminação", "m²"],
  ["1.6.1", "Revestimento cerâmico de piso", "m²"],
  ["1.6.2", "Revestimento cerâmico de parede", "m²"],
  ["1.7.1", "Instalação de esquadrias de alumínio", "un"],
  ["1.7.2", "Instalação de balcão e mobiliário fixo do atendimento", "un"],
  ["1.8.1", "Preparação de superfícies e pintura", "m²"],
  ["1.8.2", "Rejuntes, silicone e acabamentos", "m²"],
  ["1.9.1", "Limpeza fina", "m²"],
  ["1.9.2", "Testes finais e entrega", "m²"],
];

describe("peso físico dos serviços da reforma", () => {
  it("todo serviço tem grupo de EAP e índice de esforço", () => {
    const semIndice = SERVICOS_DA_REFORMA
      .filter(([, nome, unidade]) => !esforcoProvisorioDoServico(nome, unidade))
      .map(([codigo, nome, unidade]) => `${codigo} ${nome} (${unidade}) → ${classificarServico(nome)?.grupo ?? "sem grupo"}`);
    expect(semIndice).toEqual([]);
  });

  it("limpeza final é fechamento da obra, não serviço preliminar", () => {
    expect(classificarServico("Limpeza final e entrega")?.grupo).toBe("Limpeza e entrega");
    // "limpeza" sozinha continua sendo o começo da obra.
    expect(classificarServico("Limpeza do terreno")?.grupo).toBe("Serviços preliminares");
  });

  it("conduíte e mobiliário entram nas disciplinas certas", () => {
    expect(classificarServico("Infraestrutura de conduítes, caixas e pontos")?.grupo).toBe("Instalações elétricas");
    expect(classificarServico("Instalação de balcão e mobiliário fixo")?.grupo).toBe("Esquadrias");
  });

  it("serviço desconhecido continua sem índice: nada é inventado", () => {
    expect(esforcoProvisorioDoServico("Serviço exótico de jateamento", "m²")).toBeNull();
  });
});
