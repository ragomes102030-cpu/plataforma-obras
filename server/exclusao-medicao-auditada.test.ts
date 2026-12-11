import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  productionEntries, projectAuditEvents, projects, projectPlanVersions,
  scheduleActivities, users, wbsNodes,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * EXCLUIR MEDIÇÃO DEIXA RASTRO (11/12/2026).
 *
 * O `deleteEntry` apagava a linha e recalculava o avanço sem registrar nada. Numa
 * conversão de unidades eu apaguei uma medição da obra 7, a regravação foi
 * recusada por saldo e a data, a equipe e a observação desapareceram com ela —
 * sem como reconstruir. O relato de prazo tem invalidação com histórico; a
 * medição não tinha nada.
 *
 * O teste garante que o conteúdo vai para a auditoria na mesma transação da
 * exclusão: ou some o dado e fica o rastro, ou não acontece nada.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("exclusão de medição auditada", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let atividadeId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "medicao", name: "Encarregado" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "MED-1", name: "Loja", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2026-11-02T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.1",
      name: "Bancadas", phase: "Acabamento", startOffset: 0, durationDays: 5,
      unit: "m", plannedQuantity: "220.000",
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "medicao", name: "Encarregado" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("guarda o conteúdo apagado na auditoria, com data e equipe", async () => {
    const db = drizzlePglite(pg);
    const [medicao] = await db.insert(productionEntries).values({
      projectId, activityId: atividadeId, productionDate: new Date("2026-12-04T00:00:00Z"),
      quantity: "22.000", measurementUnit: "vb", notes: "medição de teste", status: "rascunho",
    }).returning({ id: productionEntries.id });

    const resultado = await caller.production.deleteEntry({ projectId, entryId: medicao!.id });
    expect(resultado.deleted).toBe(true);

    // A linha sumiu do livro-razão...
    expect(await db.select().from(productionEntries).where(eq(productionEntries.id, medicao!.id))).toHaveLength(0);
    // ...mas o conteúdo está na auditoria.
    const [evento] = await db.select().from(projectAuditEvents).where(and(
      eq(projectAuditEvents.projectId, projectId),
      eq(projectAuditEvents.action, "production_entry_deleted"),
    ));
    expect(evento).toBeDefined();
    const payload = evento!.payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      entryId: medicao!.id,
      activityId: atividadeId,
      productionDate: "2026-12-04",
      quantity: "22.000",
      measurementUnit: "vb",
      notes: "medição de teste",
      status: "rascunho",
    });
  });

  it("medição confirmada continua exigindo desfazer a confirmação", async () => {
    const db = drizzlePglite(pg);
    const [medicao] = await db.insert(productionEntries).values({
      projectId, activityId: atividadeId, productionDate: new Date("2026-12-04T00:00:00Z"),
      quantity: "10.000", measurementUnit: "m", status: "confirmada",
    }).returning({ id: productionEntries.id });
    await expect(caller.production.deleteEntry({ projectId, entryId: medicao!.id }))
      .rejects.toThrow(/Desfaça a confirmação/);
  });
});
