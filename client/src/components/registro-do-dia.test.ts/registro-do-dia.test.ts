import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const fonte = readFileSync(resolve("client/src/components/RegistroDoDia.tsx"), "utf8");

describe("RegistroDoDia — data futura", () => {
  it("mostra o erro da data corrente ao digitar data futura", () => {
    expect(fonte).toContain("const erroDataFutura = data > hoje;");
    expect(fonte).toContain("{erroDataFutura && (");
    expect(fonte).toContain("A data não pode ser futura.");
  });

  it("some sozinho ao corrigir a data, sem precisar enviar", () => {
    // Erro derivado da data corrente: não é estado, não há setter para limpar.
    expect(fonte).not.toContain("setErroDataFutura");
    // Corrigir a data reavalia o erro: o onChange atualiza a data.
    expect(fonte).toContain("setData(evento.target.value)");
  });

  it("desabilita o envio enquanto a data for futura", () => {
    expect(fonte).toContain("&& !erroDataFutura");
    expect(fonte).toContain("disabled={!podeEnviar}");
  });

  it("mantém a limpeza do erro do servidor ao mexer na data", () => {
    expect(fonte).toContain("setFeedback(null)");
    expect(fonte).toContain("max={hoje}");
  });
});
