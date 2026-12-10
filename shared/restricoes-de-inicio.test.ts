import { describe, expect, it } from "vitest";
import { calculateCpm } from "./cpm";
import { violacoesDeInicioObrigatorio } from "./restricoes-de-inicio";

/**
 * A tela e o motor precisam contar a MESMA história sobre início obrigatório.
 *
 * O motor (`shared/cpm.ts`) decide e devolve `constraintViolations`; a tela lê o
 * resultado persistido e reconstrói a lista. Duas implementações da mesma regra
 * só são aceitáveis se houver um teste que as obrigue a concordar — é este.
 */
describe("violações de início obrigatório", () => {
  it("aponta a predecessora que libera depois da data declarada", () => {
    const atividades = [
      { id: 1, wbsCode: "1.1", name: "Estrutura", durationDays: 40, mustStartOn: null, earlyStart: 0, earlyFinish: 40 },
      // O motor fixou o shaft no dia 3 (declarado), mesmo com a estrutura indo até 40.
      { id: 2, wbsCode: "1.2", name: "Shaft", durationDays: 5, mustStartOn: new Date("2026-12-09T00:00:00Z"), earlyStart: 3, earlyFinish: 8 },
    ];
    const dependencias = [{ predecessorId: 1, successorId: 2, type: "FS" as const, lag: 0 }];

    const conflitos = violacoesDeInicioObrigatorio(atividades, dependencias);
    expect(conflitos).toHaveLength(1);
    expect(conflitos[0]).toMatchObject({
      activityId: 2,
      codigo: "1.2",
      declarado: 3,
      liberadoPor: 40,
      diasDeConflito: 37,
      predecessoras: ["1.1"],
    });
  });

  it("não acusa nada quando a rede libera antes da data declarada", () => {
    const atividades = [
      { id: 1, wbsCode: "1.1", durationDays: 2, mustStartOn: null, earlyStart: 0, earlyFinish: 2 },
      { id: 2, wbsCode: "1.2", durationDays: 3, mustStartOn: new Date("2026-12-09T00:00:00Z"), earlyStart: 7, earlyFinish: 10 },
    ];
    expect(violacoesDeInicioObrigatorio(atividades, [{ predecessorId: 1, successorId: 2, type: "FS" }])).toEqual([]);
  });

  it("atividade sem restrição nunca entra na lista", () => {
    const atividades = [
      { id: 1, wbsCode: "1.1", durationDays: 40, mustStartOn: null, earlyStart: 0, earlyFinish: 40 },
      { id: 2, wbsCode: "1.2", durationDays: 5, mustStartOn: null, earlyStart: 3, earlyFinish: 8 },
    ];
    expect(violacoesDeInicioObrigatorio(atividades, [{ predecessorId: 1, successorId: 2, type: "FS" }])).toEqual([]);
  });

  it("respeita o tipo de vínculo e o lag, como o motor", () => {
    // SS com lag 2: a sucessora pode começar 2 dias depois do início da
    // predecessora — mesmo que a predecessora ainda esteja em execução.
    const atividades = [
      { id: 1, wbsCode: "1.1", durationDays: 40, mustStartOn: null, earlyStart: 0, earlyFinish: 40 },
      { id: 2, wbsCode: "1.2", durationDays: 5, mustStartOn: new Date("2026-12-09T00:00:00Z"), earlyStart: 3, earlyFinish: 8 },
    ];
    expect(violacoesDeInicioObrigatorio(atividades, [{ predecessorId: 1, successorId: 2, type: "SS", lag: 2 }])).toEqual([]);
    expect(violacoesDeInicioObrigatorio(atividades, [{ predecessorId: 1, successorId: 2, type: "SS", lag: 10 }])[0])
      .toMatchObject({ diasDeConflito: 7, predecessoras: ["1.1"] });
  });

  it("motor e tela concordam no mesmo conjunto", () => {
    // A rede equivalente em ids de texto, do jeito que o motor recebe.
    const motor = calculateCpm(
      [
        { id: "1.1", duration: 40 },
        { id: "1.2", duration: 5, mustStartOn: 3 },
        { id: "1.3", duration: 2 },
      ],
      [
        { predecessorId: "1.1", successorId: "1.2", type: "FS" },
        { predecessorId: "1.2", successorId: "1.3", type: "FS" },
      ]
    );
    const tela = violacoesDeInicioObrigatorio(
      motor.activities.map(atividade => ({
        id: Number(atividade.id.split(".")[1]),
        wbsCode: atividade.id,
        name: atividade.id,
        durationDays: atividade.duration,
        mustStartOn: atividade.mustStartOn == null ? null : new Date("2026-12-09T00:00:00Z"),
        earlyStart: atividade.earlyStart,
        earlyFinish: atividade.earlyFinish,
      })),
      [
        { predecessorId: 1, successorId: 2, type: "FS" },
        { predecessorId: 2, successorId: 3, type: "FS" },
      ]
    );
    expect(motor.constraintViolations).toHaveLength(1);
    expect(tela).toHaveLength(1);
    expect(tela[0]!.declarado).toBe(motor.constraintViolations[0]!.declarado);
    expect(tela[0]!.liberadoPor).toBe(motor.constraintViolations[0]!.redeStart);
    expect(tela[0]!.diasDeConflito).toBe(motor.constraintViolations[0]!.diasDeConflito);
    expect(tela[0]!.predecessoras).toEqual(motor.constraintViolations[0]!.predecessoras);
  });

  it("sem resultado de CPM não inventa conflito", () => {
    const atividades = [
      { id: 1, wbsCode: "1.1", durationDays: 40, mustStartOn: null, earlyStart: null, earlyFinish: null },
      { id: 2, wbsCode: "1.2", durationDays: 5, mustStartOn: new Date("2026-12-09T00:00:00Z"), earlyStart: 3, earlyFinish: 8 },
    ];
    expect(violacoesDeInicioObrigatorio(atividades, [{ predecessorId: 1, successorId: 2, type: "FS" }])).toEqual([]);
  });
});
