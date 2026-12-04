import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * OS CAMPOS DO ESCOPO NÃO PODEM SER APAGADOS ENQUANTO A PESSOA DIGITA.
 *
 * Bloqueador 4 do teste de 04/12/2026: "os campos de data não aceitam digitação
 * direta". O efeito de sincronização rodava a cada mudança de prop e reescrevia
 * os campos com o valor do servidor. Como qualquer mutation da obra invalida a
 * lista e dispara um refetch, cada tecla era apagada no meio da digitação — e a
 * data, que precisa de vários caracteres, era o caso mais visível.
 *
 * O formulário também não tinha layout: `<label>` é inline por padrão, então os
 * campos corriam como texto na mesma linha e o textarea passava por cima dos
 * rótulos vizinhos.
 */
const home = readFileSync(resolve("client/src/pages/Home.tsx"), "utf8");
const css = readFileSync(resolve("client/src/index.css"), "utf8");

describe("formulário de escopo", () => {
  it("não sincroniza os campos por cima do que está sendo digitado", () => {
    const efeito = home.slice(home.indexOf("const [inicioObraEditado"), home.indexOf("const salvarEscopo"));
    expect(efeito).toContain("if (editando) return;");
    expect(efeito).toContain("setInicioObraEditado(dataIsoDoProjeto(plannedStart))");
    // O guarda vem antes de qualquer escrita de campo.
    expect(efeito.indexOf("if (editando) return;")).toBeLessThan(efeito.indexOf("setDescricaoEditada(descricao)"));
  });

  it("tem grade de verdade, em vez de labels inline correndo como texto", () => {
    expect(css).toContain(".scopo-edit-form .scopo-detail-body");
    expect(css).toMatch(/\.scopo-edit-form \.scopo-detail-body \{[\s\S]*display:grid/);
    expect(css).toContain(".scopo-edit-form .scopo-detail-body > .scopo-campo-largo");
    // O campo largo (descrição) está marcado no JSX.
    expect(home).toContain('className="scopo-campo-largo"><strong>Descrição de referência');
  });
});
