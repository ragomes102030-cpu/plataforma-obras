import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Teste ao vivo de 07/12/2026 (obra 49): a Linha de Balanço dizia
 * "0 com ao menos um vínculo cadastrado · 7 sem vínculo cadastrado" numa obra com
 * SEIS precedências gravadas e CPM calculado. O engenheiro lê "vínculo" como
 * precedência e a tela contradizia a aba Dependências.
 *
 * O número sempre foi de vínculo com UNIDADE FÍSICA (LOB). Agora o rótulo diz isso.
 */
const fonte = readFileSync("client/src/components/AuroraLinhaBalanco.tsx", "utf8");

describe("rótulo da Linha de Balanço", () => {
  it("diz que o vínculo é com a unidade física, não com a precedência", () => {
    expect(fonte).toContain("com vínculo de unidade física (LOB)");
    expect(fonte).toContain("sem vínculo de unidade física");
    expect(fonte).not.toContain("com ao menos um vínculo cadastrado");
    expect(fonte).not.toContain("sem vínculo cadastrado");
  });
});
