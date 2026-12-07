import { describe, expect, it } from "vitest";
import {
  resolveWritablePlanVersion,
  type PlanVersionSummary,
} from "./plan-versions";

const base = (over: Partial<PlanVersionSummary> = {}): PlanVersionSummary => ({
  id: 1,
  versionNumber: 1,
  status: "draft",
  baseVersionId: null,
  decisionId: null,
  approvedAt: null,
  ...over,
});

/**
 * UMA VERSÃO SÓ — regra definitiva do Ramon (07/12/2026).
 *
 * "Quero uma versão em vigor, e se estiver errado, continuar corrigindo essa
 * mesma versão, com registro do que mudou, sem criar v2, v3, v4 por cada
 * correção. Versão nova só quando eu aprovar uma baseline nova, explicitamente."
 *
 * A decisão de versão gravável é o único ponto que podia criar versão sozinho.
 * Ela agora só cria quando a obra ainda não tem NENHUMA versão. Todo o resto é
 * reuso — inclusive depois de aprovada.
 */
describe("plano: regra de versão gravável", () => {
  it("cria a versão 1 quando o projeto ainda não possui versões", () => {
    const result = resolveWritablePlanVersion([]);
    expect(result.kind).toBe("create");
    if (result.kind === "create") {
      expect(result.nextNumber).toBe(1);
      expect(result.baseVersionId).toBeNull();
    }
  });

  it("reutiliza a última versão enquanto ela estiver em draft", () => {
    const result = resolveWritablePlanVersion([
      base({ id: 1, versionNumber: 1, status: "draft" }),
      base({ id: 2, versionNumber: 2, status: "draft" }),
    ]);
    expect(result.kind).toBe("reuse");
    if (result.kind === "reuse") {
      expect(result.version.versionNumber).toBe(2);
    }
  });

  it("com versão aprovada e rascunho legado, a em vigor é a APROVADA", () => {
    // Estado que só existe em obra antiga (o modelo anterior deixava um rascunho
    // aberto acima da aprovada). A versão em vigor é a aprovada — ler o rascunho
    // como se fosse o plano reabria "EAP aguardando aprovação" para sempre.
    const result = resolveWritablePlanVersion([
      base({ id: 1, versionNumber: 1, status: "approved" }),
      base({ id: 2, versionNumber: 2, status: "proposed" }),
    ]);
    expect(result.kind).toBe("reuse");
    if (result.kind === "reuse") {
      expect(result.version.versionNumber).toBe(1);
    }
  });

  it("versão aprovada continua gravável: correção não abre v2", () => {
    // O caso que o Ramon viu ao vivo: corrigir um peso depois de aprovar criava
    // a v2 sozinha, com a EAP inteira duplicada e a medição a religar.
    const result = resolveWritablePlanVersion([
      base({ id: 1, versionNumber: 1, status: "approved" }),
    ]);
    expect(result.kind).toBe("reuse");
    if (result.kind === "reuse") {
      expect(result.version.versionNumber).toBe(1);
      expect(result.motivo).toMatch(/versão em vigor é a v1/i);
      expect(result.motivo).toMatch(/Nenhuma versão nova/i);
    }
  });

  it("depois de aprovada e arquivada, grava na versão em vigor (a aprovada)", () => {
    const result = resolveWritablePlanVersion([
      base({ id: 1, versionNumber: 1, status: "approved" }),
      base({ id: 2, versionNumber: 2, status: "superseded" }),
    ]);
    expect(result.kind).toBe("reuse");
    if (result.kind === "reuse") {
      expect(result.version.versionNumber).toBe(1);
    }
  });

  it("nenhuma combinação de versões existentes faz a regra criar versão nova", () => {
    const combinacoes: PlanVersionSummary[][] = [
      [base({ status: "approved" })],
      [base({ status: "superseded" })],
      [base({ status: "proposed" })],
      [base({ id: 1, status: "approved" }), base({ id: 2, versionNumber: 2, status: "superseded" })],
      [base({ id: 1, status: "superseded" }), base({ id: 2, versionNumber: 2, status: "approved" })],
      [base({ id: 1, status: "approved" }), base({ id: 2, versionNumber: 2, status: "draft" })],
    ];
    for (const combinacao of combinacoes) {
      expect(resolveWritablePlanVersion(combinacao).kind, JSON.stringify(combinacao.map(v => v.status))).toBe("reuse");
    }
  });

  it("toda decisão traz motivo — nenhuma versão nasce silenciosa (Fase B #7)", () => {
    const criar = resolveWritablePlanVersion([]);
    expect(criar.motivo.length).toBeGreaterThan(10);

    const reutilizar = resolveWritablePlanVersion([
      base({ id: 1, versionNumber: 1, status: "draft" }),
    ]);
    expect(reutilizar.motivo.length).toBeGreaterThan(10);
    expect(reutilizar.motivo).toMatch(/versão em vigor é a v1/i);
  });
});
