import { describe, expect, it } from "vitest";
import { avaliarCpmGantt } from "./gantt-cpm-validade";

const a = (v: {
  durationDays?: number;
  cpmCalculatedAt?: string | null;
  earlyStart?: number | null;
  earlyFinish?: number | null;
} = {}) => ({
  durationDays: v.durationDays ?? 4,
  cpmCalculatedAt: v.cpmCalculatedAt === undefined ? "2026-10-27T12:30:00Z" : v.cpmCalculatedAt,
  earlyStart: v.earlyStart === undefined ? 0 : v.earlyStart,
  earlyFinish: v.earlyFinish === undefined ? 4 : v.earlyFinish,
});

describe("CPM no Gantt — gate de toda a rede", () => {
  it("não considera vazio, parcial ou duração inválida como CPM válido", () => {
    expect(avaliarCpmGantt([]).valido).toBe(false);
    expect(avaliarCpmGantt([a(), a({ cpmCalculatedAt: null })]).semCalculo).toBe(1);
    expect(avaliarCpmGantt([a(), a({ cpmCalculatedAt: null })]).valido).toBe(false);
    expect(avaliarCpmGantt([a({ durationDays: 0 })]).duracoesInvalidas).toBe(1);
  });

  it("reprova quando a rede mudou (campos derivados limpos)", () => {
    // É o que `markCpmStaleForVersion` grava ao editar duração/dependência.
    expect(avaliarCpmGantt([a(), a({ earlyStart: null, earlyFinish: null })])).toMatchObject({
      valido: false,
      desatualizadas: 1,
    });
  });

  it("NÃO reprova por gravação de avanço — o carimbo de updatedAt não decide", () => {
    // Regressão de produção: confirmar um RDO reescreve a atividade e o trigger
    // carimba updatedAt. Se o gate olhasse o carimbo, o Gantt esconderia o
    // caminho crítico depois de todo dia de campo.
    const comAvancoGravado = { ...a(), progress: 100, status: "Concluído" };
    expect(avaliarCpmGantt([a(), comAvancoGravado]).valido).toBe(true);
  });

  it("valida quando todas têm CPM íntegro e vigente", () => {
    expect(avaliarCpmGantt([a(), a()]).valido).toBe(true);
  });
});
