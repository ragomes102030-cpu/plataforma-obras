import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * O CALENDÁRIO DA OBRA PRECISA RESPONDER (Fase 4).
 *
 * O motor de datas conta dias úteis da semana e desconta exceções (feriado,
 * facultativo, dia trabalhado). Esse calendário existia no banco e no cálculo,
 * mas não tinha tela: o engenheiro via a data mudar sem saber por quê e não
 * conseguia dizer "sábado é dia de trabalho nesta obra".
 */
const painel = readFileSync(resolve("client/src/components/PainelCalendarioDaObra.tsx"), "utf8");
const cronograma = readFileSync(resolve("client/src/components/CronogramaOperacional.tsx"), "utf8");

describe("calendário da obra", () => {
  it("aparece na tela do cronograma, que é onde a data é questionada", () => {
    expect(cronograma).toContain("PainelCalendarioDaObra projetoId={projetoId}");
    expect(painel).toContain('data-testid="calendario-da-obra"');
  });

  it("deixa editar os dias úteis, registrar e remover exceções", () => {
    expect(painel).toContain("planning.saveCalendar.useMutation");
    expect(painel).toContain("planning.addCalendarException.useMutation");
    expect(painel).toContain("planning.removeCalendarException.useMutation");
    expect(painel).toContain("planning.seedCalendarFromDefault.useMutation");
  });

  it("a data da exceção é digitável (input type=date)", () => {
    expect(painel).toContain('type="date"');
    expect(painel).toContain("aria-label=\"Data da exceção\"");
  });

  it("toda alteração invalida o que mostra data, não só a consulta do calendário", () => {
    for (const chave of [
      "planning.getCalendar.invalidate",
      "planning.getCalendarForCurve.invalidate",
      "planning.grade.invalidate",
      "planning.list.invalidate",
    ]) {
      expect(painel).toContain(chave);
    }
  });

  it("não deixa a semana sem nenhum dia útil", () => {
    expect(painel).toContain("pelo menos um dia útil");
  });
});
