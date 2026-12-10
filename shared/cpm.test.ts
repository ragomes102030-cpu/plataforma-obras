import { describe, expect, it } from "vitest";
import { calculateCpm } from "./cpm";

describe("calculateCpm", () => {
  it("calcula datas, duração e caminho crítico em rede simples", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 3 },
        { id: "B", duration: 5 },
        { id: "C", duration: 2 },
      ],
      [
        { predecessorId: "A", successorId: "B", type: "FS" },
        { predecessorId: "A", successorId: "C", type: "FS" },
      ]
    );
    expect(result.projectDuration).toBe(8);
    expect(result.activities.find(item => item.id === "B")).toMatchObject({
      earlyStart: 3,
      earlyFinish: 8,
      totalFloat: 0,
      critical: true,
    });
    expect(result.activities.find(item => item.id === "C")).toMatchObject({
      earlyStart: 3,
      earlyFinish: 5,
      totalFloat: 3,
      critical: false,
    });
    expect(result.criticalPath).toEqual(["A", "B"]);
  });

  it("aplica SS e lag de forma determinística", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 4 },
        { id: "B", duration: 3 },
      ],
      [{ predecessorId: "A", successorId: "B", type: "SS", lag: 2 }]
    );
    expect(result.activities.find(item => item.id === "B")).toMatchObject({
      earlyStart: 2,
      earlyFinish: 5,
    });
    expect(result.projectDuration).toBe(5);
  });

  it("retorna cadeia crítica contínua com atividades sobrepostas por SS", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 17, startOffsetDay: 3 },
        { id: "B", duration: 2 },
        { id: "X", duration: 18, startOffsetDay: 3 },
      ],
      [{ predecessorId: "A", successorId: "B", type: "SS", lag: 16 }]
    );

    expect(result.projectDuration).toBe(21);
    expect(result.criticalPath).toEqual(["A", "B"]);
    expect(result.criticalPath.every(id =>
      result.activities.find(activity => activity.id === id)?.critical
    )).toBe(true);
  });

  it("aplica SF usando o início da predecessora", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 4 },
        { id: "B", duration: 3 },
      ],
      [{ predecessorId: "A", successorId: "B", type: "SF" }]
    );

    expect(result.activities.find(item => item.id === "B")).toMatchObject({
      earlyStart: 0,
      earlyFinish: 3,
    });
  });

  it("rejeita ciclos antes de calcular", () => {
    expect(() =>
      calculateCpm(
        [
          { id: "A", duration: 1 },
          { id: "B", duration: 1 },
        ],
        [
          { predecessorId: "A", successorId: "B", type: "FS" },
          { predecessorId: "B", successorId: "A", type: "FS" },
        ]
      )
    ).toThrow("A rede possui ciclo");
  });

  // ---- free float ----
  it("calcula freeFloat para atividade terminal sem sucessoras", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 2 }],
      []
    );
    // projectDuration = 2, earlyFinish = 2, freeFloat = 0
    expect(result.activities[0].freeFloat).toBe(0);
  });

  it("calcula freeFloat de atividade não crítica com sucessora", () => {
    // A dur=2 -> B dur=3 (FS). A->C dur=1 (FS). C is terminal.
    // A: ES=0, EF=2. B: ES=2, EF=5. C: ES=2, EF=3. projectDuration=max(5,3)=5.
    // freeFloat(A) = min(B.ES, C.ES) - A.EF = min(2,2) - 2 = 0.
    // freeFloat(B) = projectDuration - B.EF = 5 - 5 = 0 (terminal, critical).
    // freeFloat(C) = projectDuration - C.EF = 5 - 3 = 2 (terminal, not critical).
    const result = calculateCpm(
      [{ id: "A", duration: 2 }, { id: "B", duration: 3 }, { id: "C", duration: 1 }],
      [
        { predecessorId: "A", successorId: "B", type: "FS" },
        { predecessorId: "A", successorId: "C", type: "FS" },
      ]
    );
    expect(result.activities.find(item => item.id === "C")!.freeFloat).toBe(2);
    expect(result.activities.find(item => item.id === "B")!.freeFloat).toBe(0);
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(0);
  });

  // ---- mustStartOn constraint ----
  it("mustStartOn PUXA a atividade para a data declarada, mesmo antes da rede", () => {
    // O caso real (obra 26): o shaft foi declarado para 09/12, mas a
    // predecessora só termina no dia 40. Com a semântica antiga (piso,
    // `Math.max`) a data declarada era ignorada e a atividade ia para o dia 40.
    const result = calculateCpm(
      [
        { id: "A", duration: 40 },
        { id: "B", duration: 5, mustStartOn: 3 },
      ],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    const b = result.activities.find(item => item.id === "B")!;
    expect(b.earlyStart).toBe(3);
    expect(b.earlyFinish).toBe(8);

    // E a contradição é declarada, com nome e dias.
    expect(result.constraintViolations).toHaveLength(1);
    expect(result.constraintViolations[0]).toMatchObject({
      id: "B",
      declarado: 3,
      redeStart: 40,
      diasDeConflito: 37,
      predecessoras: ["A"],
    });
  });

  it("sem conflito, não inventa violação", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 2 },
        { id: "B", duration: 3, mustStartOn: 7 },
      ],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    expect(result.activities.find(item => item.id === "B")!.earlyStart).toBe(7);
    expect(result.constraintViolations).toEqual([]);
  });

  it("mustStartOn força earlyStart = lateStart = mustStartOn", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 3, mustStartOn: 5 }],
      []
    );
    const a = result.activities[0];
    expect(a.earlyStart).toBe(5);
    expect(a.lateStart).toBe(5);
    expect(a.earlyFinish).toBe(8);
    expect(a.totalFloat).toBe(0);
    expect(a.critical).toBe(true);
  });

  it("mustStartOn empurra a sucessora no mesmo índice de dia útil", () => {
    // A dur=2, mustStartOn=5 -> ES=5, EF=7. B (FS) começa em 7.
    const result = calculateCpm(
      [{ id: "A", duration: 2, mustStartOn: 5 }, { id: "B", duration: 3 }],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    const a = result.activities.find(item => item.id === "A")!;
    expect(a.earlyStart).toBe(5);
    expect(a.earlyFinish).toBe(7);
    const b = result.activities.find(item => item.id === "B")!;
    expect(b.earlyStart).toBe(7);
    expect(b.earlyFinish).toBe(10);
    expect(result.projectDuration).toBe(10);
  });

  // ---- finishNoLaterThan constraint ----
  it("finishNoLaterThan limita lateFinish quando é mais restritivo que o natural", () => {
    // A dur=2, B dur=3, A->B FS. projectDuration=5.
    // Sem constraint: A lateFinish=2 (B.lateStart=2), A totalFloat=0 (já é crítica).
    // Com finishNoLaterThan=1 em A: A LF=min(2,1)=1, A LS=1-2=-1. totalFloat=-1 (inviável).
    const result = calculateCpm(
      [{ id: "A", duration: 2, finishNoLaterThan: 1 }, { id: "B", duration: 3 }],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    const a = result.activities.find(item => item.id === "A")!;
    expect(a.lateFinish).toBe(1);
    expect(a.totalFloat).toBe(-1);
    expect(a.critical).toBe(true); // totalFloat <= 0
  });

  it("freeFloat é presente em todos os resultados", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 2 }, { id: "B", duration: 3 }],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(0);
    expect(result.activities.find(item => item.id === "B")!.freeFloat).toBe(0);
  });

  it("sinaliza folga total negativa quando as restrições são incompatíveis", () => {
    // A: mustStartOn=5, duration=2, finishNoLaterThan=6 -> ES=5, EF=7.
    // lateFinish = min(projectDuration=7, 6) = 6 -> LS=4. totalFloat = 4-5 = -1.
    const result = calculateCpm(
      [{ id: "A", duration: 2, mustStartOn: 5, finishNoLaterThan: 6 }],
      []
    );
    const a = result.activities[0];
    expect(a.totalFloat).toBe(-1);
    expect(a.infeasible).toBe(true);
    expect(a.critical).toBe(true);
    expect(result.infeasibleActivities).toEqual(["A"]);
  });

  it("rede viável não lista atividades infeasíveis", () => {
    // A dur=2, mustStartOn=5, finishNoLaterThan=9 -> ES=5, EF=7, LF=min(7,9)=7, LS=5, TF=0.
    const result = calculateCpm(
      [{ id: "A", duration: 2, mustStartOn: 5, finishNoLaterThan: 9 }],
      []
    );
    expect(result.activities[0].infeasible).toBe(false);
    expect(result.infeasibleActivities).toEqual([]);
  });

  it("rede sem restrições permanece viável", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 3 }, { id: "B", duration: 2 }],
      [{ predecessorId: "A", successorId: "B", type: "FS" }]
    );
    expect(result.activities.every(a => !a.infeasible)).toBe(true);
    expect(result.infeasibleActivities).toEqual([]);
  });

  it("freeFloat permanece zero mesmo quando a atividade é inviável", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 2, mustStartOn: 5, finishNoLaterThan: 6 }],
      []
    );
    expect(result.activities[0].freeFloat).toBe(0);
  });

  it("respeita o início planejado de uma atividade sem predecessoras", () => {
    const result = calculateCpm([{ id: "A", duration: 3, startOffsetDay: 7 }], []);
    expect(result.projectDuration).toBe(10);
    expect(result.activities[0]).toMatchObject({ earlyStart: 7, earlyFinish: 10 });
  });

  it("calcula folga livre SS usando início-início e lag", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 5 }, { id: "B", duration: 2, startOffsetDay: 6 }],
      [{ predecessorId: "A", successorId: "B", type: "SS", lag: 2 }]
    );
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(4);
  });

  it("calcula folga livre FF usando término-término e lag", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 5 }, { id: "B", duration: 3, startOffsetDay: 7 }],
      [{ predecessorId: "A", successorId: "B", type: "FF", lag: 1 }]
    );
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(4);
  });

  it("calcula folga livre SF usando início-término e lag", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 4 }, { id: "B", duration: 3, startOffsetDay: 5 }],
      [{ predecessorId: "A", successorId: "B", type: "SF", lag: 1 }]
    );
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(7);
  });

  it("calcula folga livre FS descontando o lag", () => {
    const result = calculateCpm(
      [{ id: "A", duration: 3 }, { id: "B", duration: 2, startOffsetDay: 6 }],
      [{ predecessorId: "A", successorId: "B", type: "FS", lag: 2 }]
    );
    expect(result.activities.find(item => item.id === "A")!.freeFloat).toBe(1);
  });

  it("rejeita início planejado negativo ou não inteiro", () => {
    expect(() => calculateCpm([{ id: "A", duration: 1, startOffsetDay: -1 }], [])).toThrow("Índice de início planejado inválido");
    expect(() => calculateCpm([{ id: "A", duration: 1, startOffsetDay: 1.5 }], [])).toThrow("Índice de início planejado inválido");
  });


  it("escolhe uma cadeia contínua determinística entre caminhos críticos paralelos", () => {
    const result = calculateCpm(
      [
        { id: "A", duration: 1 },
        { id: "B", duration: 5 },
        { id: "C", duration: 5 },
        { id: "D", duration: 1 },
      ],
      [
        { predecessorId: "A", successorId: "B", type: "FS" },
        { predecessorId: "A", successorId: "C", type: "FS" },
        { predecessorId: "B", successorId: "D", type: "FS" },
        { predecessorId: "C", successorId: "D", type: "FS" },
      ]
    );

    expect(result.projectDuration).toBe(7);
    expect(result.criticalPath).toEqual(["A", "B", "D"]);
    expect(result.criticalPath.every(id =>
      result.activities.find(activity => activity.id === id)?.critical
    )).toBe(true);
  });

});

  it("rejeita duração negativa, duração fracionária e atividade operacional com 0 dia", () => {
    expect(() => calculateCpm([{ id: "A", duration: -1 }], [])).toThrow("Duração inválida");
    expect(() => calculateCpm([{ id: "A", duration: 1.5 }], [])).toThrow("Duração inválida");
    expect(() => calculateCpm([{ id: "A", duration: 0 }], [])).toThrow("atividade operacional precisa");
  });

  it("marco (duração 0) termina no mesmo dia e não empurra a sucessora", () => {
    const resultado = calculateCpm(
      [
        { id: "A", duration: 5 },
        { id: "M", duration: 0, isMilestone: true },
        { id: "B", duration: 2 },
      ],
      [
        { predecessorId: "A", successorId: "M", type: "FS", lag: 0 },
        { predecessorId: "M", successorId: "B", type: "FS", lag: 0 },
      ]
    );
    const marco = resultado.activities.find(a => a.id === "M")!;
    const sucessora = resultado.activities.find(a => a.id === "B")!;
    expect(marco.earlyStart).toBe(5);
    expect(marco.earlyFinish).toBe(5);
    expect(sucessora.earlyStart).toBe(5);
  });
