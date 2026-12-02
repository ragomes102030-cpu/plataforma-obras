import { describe, expect, it } from "vitest";
import { isStoredCpmCurrent } from "./cpm-validity";

describe("CPM freshness contract", () => {
  // O resultado derivado (`earlyStart`/`earlyFinish`) é o que diz se há CPM
  // vigente. Carimbo de `updatedAt` não decide: o trigger de banco grava em
  // qualquer UPDATE, inclusive quando a produção registra avanço.
  const activity = (
    updatedAt: string,
    cpmCalculatedAt: string | null,
    derivados: { earlyStart: number | null; earlyFinish: number | null } = { earlyStart: 0, earlyFinish: 5 },
  ) => ({
    durationDays: 5,
    updatedAt,
    cpmCalculatedAt,
    ...derivados,
  });

  const semResultado = { earlyStart: null, earlyFinish: null };

  it("is current immediately after calculation", () => {
    expect(isStoredCpmCurrent([
      activity("2026-10-06T10:00:00Z", "2026-10-06T10:00:01Z"),
    ])).toBe(true);
  });

  it("stays current when only the progress is written after the calculation", () => {
    // Regressão de produção: confirmar RDO reescreve a atividade e carimba
    // updatedAt. Isso não invalida o cronograma.
    expect(isStoredCpmCurrent([
      activity("2026-10-06T18:00:00Z", "2026-10-06T10:00:01Z"),
    ])).toBe(true);
  });

  it("becomes stale when a schedule input changes after CPM", () => {
    // Alteração de rede limpa os campos derivados (markCpmStaleForVersion).
    expect(isStoredCpmCurrent([
      activity("2026-10-06T10:00:02Z", "2026-10-06T10:00:01Z", semResultado),
    ])).toBe(false);
  });

  it("requires recalculation for every activity in the network", () => {
    expect(isStoredCpmCurrent([
      activity("2026-10-06T10:00:00Z", "2026-10-06T10:00:01Z"),
      activity("2026-10-06T10:00:00Z", null),
    ])).toBe(false);
  });

  it("treats a relationship mutation as stale when the derived fields are cleared", () => {
    const afterDependencyChange = [
      activity("2026-10-06T10:00:05Z", "2026-10-06T10:00:01Z", semResultado),
      activity("2026-10-06T10:00:05Z", "2026-10-06T10:00:01Z", semResultado),
    ];
    expect(isStoredCpmCurrent(afterDependencyChange)).toBe(false);
  });
});
