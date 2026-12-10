import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  lobActivityLocations, productionUnits, projects, projectPlanVersions,
  scheduleActivities, users, wbsNodes,
} from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * LOB GRAVA NA VERSÃO EM VIGOR (11/12/2026).
 *
 * Achado ao vivo, tentando distribuir uma atividade da obra 26 por pavimento:
 * "A versão aprovada/histórica não permite distribuir serviços." A regra de
 * 07/12 é UMA VERSÃO SÓ — atividade, duração, peso, local e dependência gravam
 * na versão aprovada. A LOB era a única porta que ainda pedia versão nova, e
 * obra aprovada é o estado normal de uma obra em execução: não havia como
 * declarar parcela por pavimento nela.
 *
 * O teste garante o caminho: versão APROVADA + parcela por local = grava, e
 * remover a parcela também funciona sem abrir versão.
 *
 * De quebra, ele pegou um deadlock: o calendário era lido pela conexão externa
 * com a transação aberta. Com pool de Postgres isso passa; com um único cliente
 * (PGlite, e qualquer driver de conexão única) a chamada trava para sempre.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("distribuição LOB em versão aprovada", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let atividadeId: number;
  let unidadeId: number;
  let versaoId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "lob-aprovada", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "LOB-AP", name: "Torre aprovada", location: "Fortaleza",
      descricao: "14 pavimentos", tipoDeObra: "edificacao",
      plannedStart: new Date("2026-11-02T00:00:00Z"), plannedFinish: new Date("2027-12-31T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    // Versão APROVADA: estado normal de uma obra em execução.
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved" })
      .returning({ id: projectPlanVersions.id });
    versaoId = versao!.id;

    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versaoId, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versaoId, wbsNodeId: raiz!.id, wbsCode: "1.1",
      name: "Alvenaria por pavimento", phase: "Execucao", startOffset: 0, durationDays: 10,
      unit: "m2", plannedQuantity: "100.000", earlyStart: 0, earlyFinish: 10,
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    const [unidade] = await db.insert(productionUnits).values({
      projectId, code: "P1", name: "Pavimento 1", unitType: "pavimento", sortOrder: 1,
    }).returning({ id: productionUnits.id });
    unidadeId = unidade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "lob-aprovada", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava parcela por local sem exigir versão em rascunho", async () => {
    const resultado = await caller.planning.salvarDistribuicaoLob({
      projectId, activityId: atividadeId, unitId: unidadeId,
      plannedQuantity: 40, startDate: "2026-11-03", finishDate: "2026-11-09",
    });
    expect(resultado.ok).toBe(true);
    expect(resultado.restante).toBe(60);

    const db = drizzlePglite(pg);
    const parcelas = await db.select().from(lobActivityLocations).where(
      and(eq(lobActivityLocations.projectId, projectId), eq(lobActivityLocations.activityId, atividadeId)),
    );
    expect(parcelas).toHaveLength(1);
    expect(Number(parcelas[0]!.plannedQuantity)).toBe(40);
    // Gravou na versão existente — nenhuma versão nova nasceu.
    expect(parcelas[0]!.versionId).toBe(versaoId);
    const versoes = await db.select().from(projectPlanVersions).where(eq(projectPlanVersions.projectId, projectId));
    expect(versoes).toHaveLength(1);
  });

  it("remove a parcela sem abrir versão", async () => {
    await caller.planning.salvarDistribuicaoLob({
      projectId, activityId: atividadeId, unitId: unidadeId,
      plannedQuantity: 40, startDate: "2026-11-03", finishDate: "2026-11-09",
    });
    const db = drizzlePglite(pg);
    const [parcela] = await db.select().from(lobActivityLocations).where(eq(lobActivityLocations.projectId, projectId));

    const remocao = await caller.planning.removerDistribuicaoLob({ projectId, id: parcela!.id });
    expect(remocao.ok).toBe(true);
    expect(await db.select().from(lobActivityLocations).where(eq(lobActivityLocations.projectId, projectId))).toHaveLength(0);
    expect(await db.select().from(projectPlanVersions).where(eq(projectPlanVersions.projectId, projectId))).toHaveLength(1);
  });

  it("continua recusando parcela fora da janela do CPM", async () => {
    await expect(caller.planning.salvarDistribuicaoLob({
      projectId, activityId: atividadeId, unitId: unidadeId,
      plannedQuantity: 40, startDate: "2026-12-01", finishDate: "2026-12-04",
    })).rejects.toThrow(/janela oficial do CPM/);
  });
});
