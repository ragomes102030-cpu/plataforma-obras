import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  projectPlanVersions,
  projects,
  scheduleActivities,
  users,
  wbsNodes,
} from "../drizzle/schema";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * UMA BASE POR OBRA — recusada na aprovação.
 *
 * Teste ao vivo de 07/12/2026 (obra 49): 7 pesos somando 100% aprovados com 3
 * atividades medidas por esforço (quantidade × hh/unidade) e 4 por duração. A
 * conta fechava e a medida não existia. A aprovação passa a recusar a mistura e
 * a dizer quem está de cada lado.
 */
const estado = { db: null as unknown };
vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
const { validarBaseDoPeso } = await import("../shared/base-do-peso");
let pg: PGlite;

describe("aprovação dos pesos exige uma base só", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let versaoId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: `base-peso-${Date.now()}`, name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: `BASE-${Date.now()}`, name: "Galpão", location: "Fortaleza",
      descricao: "Galpão", tipoDeObra: "edificio", plannedStart: new Date("2026-12-14T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    versaoId = versao!.id;

    const [no] = await db.insert(wbsNodes).values({
      projectId, versionId: versaoId, code: "1.1", name: "Estrutura", level: 2, nodeType: "pacote",
    }).returning({ id: wbsNodes.id });

    const evidencia = "Memória de cálculo do peso com fonte e critério de medição.";
    await db.insert(scheduleActivities).values([
      {
        projectId, versionId: versaoId, wbsNodeId: no!.id, wbsCode: "1.1", eapRef: "1.1",
        name: "Estrutura de concreto", phase: "Execução", startOffset: 0, durationDays: 10,
        plannedQuantity: "100.000", unit: "m3", physicalWeight: "60.000000",
        physicalWeightEvidence: evidencia, physicalWeightBasis: "hh",
      },
      {
        projectId, versionId: versaoId, wbsNodeId: no!.id, wbsCode: "1.2", eapRef: "1.2",
        name: "Acabamentos", phase: "Execução", startOffset: 0, durationDays: 40,
        plannedQuantity: "500.000", unit: "m2", physicalWeight: "40.000000",
        physicalWeightEvidence: evidencia, physicalWeightBasis: "duracao",
      },
    ]);

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "eng", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as never);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("recusa aprovar pesos de bases diferentes e nomeia as atividades", async () => {
    await expect(caller.planning.aprovarPesosFisicos({ projectId }))
      .rejects.toThrow(/bases diferentes/i);
    const db = drizzlePglite(pg);
    const [atividade] = await db.select().from(scheduleActivities)
      .where(and(eq(scheduleActivities.projectId, projectId), eq(scheduleActivities.wbsCode, "1.1")));
    // Nada foi aprovado.
    expect(atividade!.physicalWeightApprovedAt).toBeNull();
  });

  it("aprova quando a obra inteira está na mesma base", async () => {
    const db = drizzlePglite(pg);
    await db.update(scheduleActivities).set({ physicalWeightBasis: "hh" }).where(eq(scheduleActivities.projectId, projectId));
    await expect(caller.planning.aprovarPesosFisicos({ projectId })).resolves.toBeTruthy();
  });

  it("recusa aprovar peso sem base declarada", async () => {
    const db = drizzlePglite(pg);
    await db.update(scheduleActivities).set({ physicalWeightBasis: null }).where(eq(scheduleActivities.projectId, projectId));
    await expect(caller.planning.aprovarPesosFisicos({ projectId }))
      .rejects.toThrow(/sem base declarada/i);
  });

  it("a regra pura não deixa passar mistura nem base ausente", () => {
    expect(validarBaseDoPeso([{ codigo: "1.1", base: "hh", peso: 100 }]).ok).toBe(true);
    expect(validarBaseDoPeso([
      { codigo: "1.1", base: "hh", peso: 50 },
      { codigo: "1.2", base: "duracao", peso: 50 },
    ]).ok).toBe(false);
    expect(validarBaseDoPeso([{ codigo: "1.1", base: null, peso: 100 }]).ok).toBe(false);
  });
});
