import { describe, expect, it } from "vitest";
import { extrairDeDxf } from "./extrator-dxf";

/**
 * Planta mínima em DXF: uma sala de 4 x 3 m em PAREDES (polilinha fechada), duas
 * portas como bloco e o texto do ambiente. Unidade declarada em metros.
 */
const par = (codigo: number | string, valor: string | number) => `${codigo}\n${valor}`;

function dxfExemplo(insunits = 6, escala = 1): string {
  const v = (valor: number) => valor * escala;
  return [
    par(0, "SECTION"), par(2, "HEADER"),
    par(9, "$INSUNITS"), par(70, insunits),
    par(0, "ENDSEC"),
    par(0, "SECTION"), par(2, "ENTITIES"),
    // parede: retângulo 4 x 3 (na unidade do desenho)
    par(0, "LWPOLYLINE"), par(8, "PAREDES"), par(90, 4), par(70, 1),
    par(10, v(0)), par(20, v(0)),
    par(10, v(4)), par(20, v(0)),
    par(10, v(4)), par(20, v(3)),
    par(10, v(0)), par(20, v(3)),
    // duas portas
    par(0, "INSERT"), par(8, "ESQUADRIAS"), par(2, "PORTA-0.80"), par(10, v(1)), par(20, v(0)),
    par(0, "INSERT"), par(8, "ESQUADRIAS"), par(2, "PORTA-0.80"), par(10, v(2)), par(20, v(0)),
    // texto do ambiente
    par(0, "TEXT"), par(8, "AMBIENTES"), par(1, "SALA DE AULA"), par(10, v(2)), par(20, v(1.5)),
    // camada técnica que não é serviço
    par(0, "LINE"), par(8, "DEFPOINTS"), par(10, v(0)), par(20, v(0)), par(11, v(5)), par(21, v(5)),
    par(0, "ENDSEC"),
    par(0, "EOF"),
  ].join("\n");
}

describe("extrator de DXF", () => {
  it("mede a área da camada de parede e conta os blocos de porta", () => {
    const resultado = extrairDeDxf(dxfExemplo(), "planta.dxf");

    const parede = resultado.itens.find(item => item.descricao === "PAREDES");
    expect(parede).toMatchObject({ unidade: "m²", quantidade: 12, grupo: "Alvenaria" });
    expect(parede!.confianca).toBeGreaterThan(0.8);

    const portas = resultado.itens.filter(item => item.grupo === "Esquadrias");
    expect(portas).toHaveLength(1);
    expect(portas[0]).toMatchObject({ descricao: "PORTA-0.80", unidade: "un", quantidade: 2 });

    expect(resultado.resumo.ambientes).toContain("SALA DE AULA");
    expect(resultado.pendencias.join(" ")).toContain("DEFPOINTS");
  });

  it("não converte quantidade quando o desenho não declara unidade", () => {
    const resultado = extrairDeDxf(dxfExemplo(0), "sem-unidade.dxf");
    const parede = resultado.itens.find(item => item.descricao === "PAREDES");
    expect(parede?.quantidade).toBe(12);
    expect(resultado.pendencias.join(" ")).toContain("$INSUNITS");
    expect(parede!.evidencia).toContain("unid² do desenho");
  });

  it("converte milímetro para metro em comprimento e área", () => {
    // Desenho em milímetros: 4000 x 3000 mm = 12 m².
    const resultado = extrairDeDxf(dxfExemplo(4, 1000), "milimetros.dxf");
    const parede = resultado.itens.find(item => item.descricao === "PAREDES");
    expect(parede?.quantidade).toBeCloseTo(12, 3);
    expect(parede!.evidencia).toContain("m²");
  });

  /**
   * Revisão de 08/12/2026: um círculo por ponto É a medida do desenho elétrico.
   *
   * O teste anterior travava `quantidade: null` para camada de ponto. Na prova
   * com a planta da loja 12×8 isso significou 12 tomadas desenhadas virando
   * "sem quantidade" — e 4 de 12 atividades que não podiam ser criadas. Agora o
   * símbolo é contado, com confiança abaixo do limite de aplicação automática
   * (o engenheiro confirma) e com a contagem declarada na evidência.
   */
  it("conta o símbolo da camada de ponto como quantidade, exigindo confirmação", () => {
    const comEletrica = [
      par(0, "SECTION"), par(2, "ENTITIES"),
      par(0, "CIRCLE"), par(8, "ELETRICA-TOMADAS"), par(10, 1), par(20, 1), par(40, 0.1),
      par(0, "CIRCLE"), par(8, "ELETRICA-TOMADAS"), par(10, 3), par(20, 1), par(40, 0.1),
      par(0, "ENDSEC"), par(0, "EOF"),
    ].join("\n");
    const resultado = extrairDeDxf(comEletrica, "eletrica.dxf");
    const tomadas = resultado.itens.find(item => item.descricao === "ELETRICA-TOMADAS");
    expect(tomadas).toMatchObject({ grupo: "Instalações elétricas", unidade: "pt", quantidade: 2 });
    expect(tomadas!.confianca).toBeLessThan(0.6);
    expect(tomadas!.evidencia).toContain("2 símbolo(s)");
    expect(resultado.pendencias.join(" ")).toContain("um círculo = um ponto");
  });

  it("camada de ponto com tubulação desenhada e sem símbolo não inventa ponto", () => {
    const comHidraulica = [
      par(0, "SECTION"), par(2, "ENTITIES"),
      par(0, "LINE"), par(8, "HIDRAULICA-AGUA-FRIA"), par(10, 0), par(20, 0), par(11, 3), par(21, 0),
      par(0, "ENDSEC"), par(0, "EOF"),
    ].join("\n");
    const resultado = extrairDeDxf(comHidraulica, "hidraulica.dxf");
    const agua = resultado.itens.find(item => item.descricao === "HIDRAULICA-AGUA-FRIA");
    // O desenho mede TUBULAÇÃO: a quantidade sai em metro, não em ponto inventado.
    expect(agua).toMatchObject({ unidade: "ml", quantidade: 3 });
    expect(agua!.confianca).toBeLessThan(0.6);
    expect(agua!.evidencia).toContain("o desenho mede tubulacao");
    expect(resultado.pendencias.join(" ")).toContain("medido em metro (ml) ou em ponto (pt)");
  });

  it("devolve pendência clara quando nada é reconhecido", () => {    const semServico = [
      par(0, "SECTION"), par(2, "ENTITIES"),
      par(0, "LINE"), par(8, "X-123"), par(10, 0), par(20, 0), par(11, 1), par(21, 1),
      par(0, "ENDSEC"), par(0, "EOF"),
    ].join("\n");
    const resultado = extrairDeDxf(semServico, "vazio.dxf");
    expect(resultado.itens).toHaveLength(0);
    expect(resultado.pendencias.join(" ")).toContain("Nomeie as camadas por serviço");
  });
});
