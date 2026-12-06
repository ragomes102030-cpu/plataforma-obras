import { describe, expect, it } from "vitest";
import { applyEapProposalToDraft, criadasDaPropostaAplicada } from "./eap-proposal-apply";

describe("applyEapProposalToDraft", () => {
  it("returns the exact missing field when a structured EAP update is rejected", async () => {
    await expect(applyEapProposalToDraft({
      projectId: 25,
      userId: 42,
      proposal: {
        action: "propose_eap",
        basis: ["Escopo declarado"],
        assumptions: [],
        missingInformation: [],
        nodes: [{
          operation: "update",
          code: "1.6.1",
          parentCode: "1.6",
          name: "Acabamentos das unidades habitacionais — padrão a definir",
          nodeType: "pacote",
          rationale: undefined,
        }],
      } as never,
    })).rejects.toThrow(/nodes\.0\.rationale/);
  });
});

describe("criadasDaPropostaAplicada", () => {
  it("devolve codigo, wbsNodeId, activityId e durationDays — null quando a atividade ainda não existe", async () => {
    const dbFalso = {
      select: () => ({ from: () => ({ where: () => Promise.resolve([{ id: 77, wbsNodeId: 5 }]) }) }),
    };
    const criadas = await criadasDaPropostaAplicada(
      dbFalso as never,
      25,
      3,
      [
        { operation: "create", code: "1.6.1" },
        { operation: "update", nodeId: 9 },
        { operation: "create", code: "9.9.9" },
      ],
      new Map([["1.6.1", { id: 5, code: "1.6.1", plannedDurationDays: 5 }]]),
      new Map([[9, { id: 9, code: "1.6.2", plannedDurationDays: null }]]),
    );
    expect(criadas).toEqual([
      { codigo: "1.6.1", wbsNodeId: 5, activityId: 77, durationDays: 5 },
      { codigo: "1.6.2", wbsNodeId: 9, activityId: null, durationDays: null },
    ]);
  });
});
