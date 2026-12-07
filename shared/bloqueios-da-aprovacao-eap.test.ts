import { describe, expect, it } from "vitest";
import { motivoDoBloqueioDaAprovacao } from "./bloqueios-da-aprovacao-eap";

/**
 * Teste ao vivo de 07/12/2026 (obra 49): o botão "Aprovar EAP" veio desabilitado
 * com a frase "A estrutura da EAP tem 0 erro(s) a corrigir" enquanto sete folhas
 * sem responsável bloqueavam a aprovação. A tela contava uma coisa, o gate usava
 * outra. A mensagem agora nasce da lista de bloqueios do servidor.
 */
describe("mensagem do bloqueio da aprovação da EAP", () => {
  const folhaSemResponsavel = (codigo: string) => ({
    code: "eap_leaf_not_ready",
    severity: "warning" as const,
    message: `Folha ${codigo} (Pacote ${codigo}) ainda não está pronta para virar pacote de trabalho: falta(m) responsável.`,
  });

  it("nunca diz '0 erro(s)': conta as folhas incompletas e diz o campo que falta", () => {
    const msg = motivoDoBloqueioDaAprovacao([folhaSemResponsavel("1.1"), folhaSemResponsavel("1.2")]);
    expect(msg).not.toMatch(/0 erro/i);
    expect(msg).toContain("2 folhas com o dicionário incompleto");
    expect(msg).toContain("falta(m) responsável");
    expect(msg).toContain("1.1");
  });

  it("agrupa campos faltantes repetidos", () => {
    const msg = motivoDoBloqueioDaAprovacao([
      { code: "eap_leaf_not_ready", message: "Folha 1.1 (A) ainda não está pronta: falta(m) responsável, descrição." },
      { code: "eap_leaf_not_ready", message: "Folha 1.2 (B) ainda não está pronta: falta(m) responsável." },
    ]);
    expect(msg).toContain("responsável, descrição");
    expect(msg?.match(/responsável/g)).toHaveLength(1);
  });

  it("resume a lista quando há muitas folhas", () => {
    const msg = motivoDoBloqueioDaAprovacao(["1.1", "1.2", "1.3", "1.4", "1.5"].map(folhaSemResponsavel));
    expect(msg).toContain("5 folhas");
    expect(msg).toContain("e mais 2");
  });

  it("bloqueio que não é de folha é nomeado, não resumido a 'há erros'", () => {
    const msg = motivoDoBloqueioDaAprovacao([
      { code: "eap_group_without_decomposition", severity: "error", message: "Grupo 1 não tem decomposição." },
    ]);
    expect(msg).toContain("grupo sem decomposição");
    expect(msg).toContain("Grupo 1 não tem decomposição");
  });

  it("sem bloqueios não há mensagem", () => {
    expect(motivoDoBloqueioDaAprovacao([])).toBeNull();
  });

  it("singular quando é uma só folha", () => {
    expect(motivoDoBloqueioDaAprovacao([folhaSemResponsavel("1.1")])).toContain("1 folha com");
  });
});
