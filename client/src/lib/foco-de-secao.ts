/**
 * Foco de seção entre abas.
 *
 * O botão "Revisar e aprovar EAP" só trocava de aba. Quando a tela já era a
 * EAP, o clique não produzia efeito visível: o controle de aprovação mora
 * dentro de um `<details>` fechado, abaixo da dobra. O pedido de foco atravessa
 * a troca de aba de dois jeitos, porque os dois casos existem: o evento cobre a
 * seção já montada, e o pendente cobre a seção que ainda vai montar.
 */
export type SecaoFocavel = "eap-governanca";

export const EVENTO_FOCO_DE_SECAO = "focar-secao";

let pendente: SecaoFocavel | null = null;

export function pedirFoco(secao: SecaoFocavel): void {
  pendente = secao;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(EVENTO_FOCO_DE_SECAO, { detail: { secao } }));
  }
}

export function consumirFoco(secao: SecaoFocavel): boolean {
  if (pendente !== secao) return false;
  pendente = null;
  return true;
}

export function limparFoco(): void {
  pendente = null;
}
