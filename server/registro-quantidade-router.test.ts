import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionEntries, projectPlanVersions, projects, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * Simulação de medições de 07/12/2026 (obra 51): 999 m² lançados numa atividade
 * de 120 m² já concluída foram ACEITOS e o cronograma passou a mostrar 1.119,5 m²
 * executados (932% do planejado). O endpoint passa a recusar.
 */
const estado = { db: null as unknown };
vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("registro do dia não aceita quantidade acima do restante", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let activityId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;
    const sufixo = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const [dono] = await db.insert(users).values({ openId: `qtd-${sufixo}`, name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: `QTD-${sufixo}`, name: "Galpão", location: "Fortaleza",
      descricao: "Galpão", tipoDeObra: "edificio", plannedStart: new Date("2026-10-05T12:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    const [no] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1.1", name: "Alvenaria", level: 2, nodeType: "pacote",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: no!.id, wbsCode: "1.1", eapRef: "1.1",
      name: "Alvenaria de vedação", phase: "Execução", startOffset: 0, durationDays: 12,
      plannedQuantity: "120.000", unit: "m²",
    }).returning({ id: scheduleActivities.id });
    activityId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "eng", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as never);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("recusa quantidade que passa do restante e diz quanto falta", async () => {
    await expect(caller.production.registrarDia({
      projectId, activityId, data: "2026-10-06", quantidade: 999,
    })).rejects.toThrow(/passa do que falta/i);

    const db = drizzlePglite(pg);
    const entradas = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(entradas).toHaveLength(0);
  });

  it("aceita a quantidade que fecha o serviço no planejado", async () => {
    await expect(caller.production.registrarDia({
      projectId, activityId, data: "2026-10-06", quantidade: 120,
    })).resolves.toBeTruthy();
    // E recusa o dia seguinte: já não falta nada.
    await expect(caller.production.registrarDia({
      projectId, activityId, data: "2026-10-07", quantidade: 10,
    })).rejects.toThrow(/passa do que falta/i);
  });

  it("soma o já executado para calcular o restante", async () => {
    await caller.production.registrarDia({ projectId, activityId, data: "2026-10-06", quantidade: 100 });
    const db = drizzlePglite(pg);
    const [linha] = await db.select().from(productionEntries)
      .where(and(eq(productionEntries.projectId, projectId), eq(productionEntries.activityId, activityId)));
    expect(Number(linha!.quantity)).toBe(100);
    // Restam 20: 30 passa, 20 fecha.
    await expect(caller.production.registrarDia({ projectId, activityId, data: "2026-10-07", quantidade: 30 }))
      .rejects.toThrow(/20,00 de 120,00 planejados/i);
    await expect(caller.production.registrarDia({ projectId, activityId, data: "2026-10-07", quantidade: 20 }))
      .resolves.toBeTruthy();
  });
});
