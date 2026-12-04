import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * "APLICAR EAP" NÃO PODE DEPENDER DE UM DIÁLOGO DO NAVEGADOR.
 *
 * O bloqueador 2 do teste de 04/12/2026: "Aplicar 30 aceitos como rascunho" não
 * fazia nada — cinco cliques, espera de até 60s, recarga, e a proposta continuava
 * "RASCUNHO · NÃO APLICADA". A causa não era o servidor: o clique abria um
 * `window.confirm`, e o navegador (ou o driver de automação) devolvia `false`
 * sem mostrar nada. O mesmo valia para "Aplicar template genérico".
 *
 * A decisão precisa estar na página: visível, cancelável e testável.
 */
const fonte = readFileSync(resolve("client/src/components/AbaEap.tsx"), "utf8");

describe("aplicação da EAP", () => {
  it("não usa window.confirm: o diálogo nativo pode ser suprimido e engolir a ação", () => {
    // O comentário do componente cita o diálogo de propósito; o que não pode
    // existir é a CHAMADA.
    expect(fonte).not.toMatch(/window\.confirm\s*\(/);
    expect(fonte).not.toMatch(/[^.\w]confirm\s*\(/);
  });

  it("confirma na própria tela, com rótulo e ação explícita", () => {
    expect(fonte).toContain('data-testid="confirmacao-aplicacao"');
    expect(fonte).toContain('data-testid="confirmar-aplicacao"');
    expect(fonte).toContain('role="alertdialog"');
    // A confirmação é o único caminho até a mutação de aplicação.
    expect(fonte).toContain('onClick={() => setConfirmacao("proposta")}');
    expect(fonte).toContain('onClick={() => setConfirmacao("template")}');
  });

  it("mostra o resultado da aplicação e o erro do template", () => {
    expect(fonte).toContain('data-testid="proposta-aplicada"');
    expect(fonte).toContain("Template não aplicado.");
  });
});
