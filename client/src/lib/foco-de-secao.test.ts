import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { consumirFoco, EVENTO_FOCO_DE_SECAO, limparFoco, pedirFoco } from "./foco-de-secao";

/**
 * Item 12 do teste ao vivo de 05/12: o botão "Revisar e aprovar EAP" não
 * produzia efeito visível. Ele só trocava de aba — e o botão que aprova mora
 * dentro de "Governança da EAP", um `<details>` fechado abaixo da dobra. Quem já
 * estava na EAP não via nada acontecer.
 */
const orientacao = readFileSync(resolve("client/src/components/OrientacaoDeEtapa.tsx"), "utf8");
const eap = readFileSync(resolve("client/src/components/AbaEap.tsx"), "utf8");

describe("foco entre abas", () => {
  it("guarda o pedido até a seção montar e entrega uma vez só", () => {
    limparFoco();
    pedirFoco("eap-governanca");
    expect(consumirFoco("eap-governanca")).toBe(true);
    expect(consumirFoco("eap-governanca")).toBe(false);
  });

  it("descarta pedido de outra seção", () => {
    limparFoco();
    pedirFoco("eap-governanca");
    expect(consumirFoco("outra-coisa" as never)).toBe(false);
    expect(consumirFoco("eap-governanca")).toBe(true);
  });
});

describe("botão Revisar e aprovar EAP", () => {
  it("pede foco na governança quando o destino é a EAP", () => {
    expect(orientacao).toContain('pedirFoco("eap-governanca")');
    expect(orientacao).toContain('orientacao.abaDestino === "eap"');
  });

  it("a tela da EAP escuta o pedido, abre o bloco e rola até ele", () => {
    expect(eap).toContain("EVENTO_FOCO_DE_SECAO");
    expect(eap).toContain('consumirFoco("eap-governanca")');
    expect(eap).toContain("scrollIntoView");
    expect(eap).toContain('id="eap-governanca"');
    // O bloco precisa ser controlado: só `scrollIntoView` num `<details>`
    // fechado leva a pessoa até uma linha de resumo.
    expect(eap).toContain("open={controleAberto}");
    expect(EVENTO_FOCO_DE_SECAO).toBe("focar-secao");
  });
});
