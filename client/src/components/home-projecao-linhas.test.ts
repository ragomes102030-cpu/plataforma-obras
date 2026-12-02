import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * A projeção de `Home.tsx` copia as linhas da grade campo por campo.
 *
 * Foi ali que a classificação de aplicabilidade na LOB morreu: `planning.grade`
 * devolvia `lobApplicability`, o servidor respondia certo, e a tela nunca via —
 * porque a projeção não copiava o campo. A Linha de Balanço seguia tratando
 * mobilização, administração e entrega como "aguardando localização".
 *
 * Este teste trava a projeção contra o esquecimento.
 */
const home = readFileSync("client/src/pages/Home.tsx", "utf8");

describe("projeção das linhas do cronograma em Home", () => {
  it("copia a classificação de aplicabilidade da LOB", () => {
    expect(home).toMatch(/lobApplicability:\s*l\.lobApplicability/);
    expect(home).toMatch(/lobApplicabilityReason:\s*l\.lobApplicabilityReason/);
  });

  it("copia os campos que as telas seguintes consomem", () => {
    for (const campo of ["activityId", "codigo", "atividade", "frente", "pavimento", "inicio", "duracao", "quantidade", "unidade", "executado", "marco"]) {
      expect(home).toMatch(new RegExp(`${campo}:\\s*l\\.${campo}`));
    }
  });
});
