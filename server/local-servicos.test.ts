import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionUnits, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * LOCAL DE EXECUÇÃO EM BLOCO.
 *
 * Obra de unidade única tem UM local para todos os serviços. O teste cobre o que
 * a tela precisa depois: atividade com `pavimento`, pacote com `location` e
 * unidade física cadastrada — sem unidade cadastrada o local não é reconhecido
 * como operacional e a Linha de Balanço continua cobrando vínculo.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("planning.definirLocalDosServicos", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "local", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "LC-1", name: "Loja térrea", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    for (const [indice, code] of ["1.1", "1.2"].entries()) {
      const [folha] = await db.insert(wbsNodes).values({
        projectId, versionId: versao!.id, parentId: raiz!.id, code, name: `Serviço ${code}`,
        level: 2, nodeType: "pacote", unit: "m²", plannedQuantity: "10.000",
      }).returning({ id: wbsNodes.id });
      await db.insert(scheduleActivities).values({
        projectId, versionId: versao!.id, wbsNodeId: folha!.id, wbsCode: code, name: `Serviço ${code}`,
        phase: "Execução", startOffset: 0, durationDays: 3, plannedQuantity: "10.000", unit: "m²", sortOrder: indice,
      });
    }

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "local", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava o local nas atividades, nos pacotes da EAP e cadastra a unidade física", async () => {
    const resultado = await caller.planning.definirLocalDosServicos({ projectId, local: "Térreo" });
    expect(resultado).toMatchObject({ unidadeCriada: true, atividadesAtualizadas: 2, eapAtualizadas: 3 });

    const db = drizzlePglite(pg);
    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    expect(atividades.every(atividade => atividade.pavimento === "Térreo")).toBe(true);

    const pacotes = await db.select().from(wbsNodes).where(eq(wbsNodes.projectId, projectId));
    expect(pacotes.every(no => no.location === "Térreo")).toBe(true);

    const unidades = await db.select().from(productionUnits).where(eq(productionUnits.projectId, projectId));
    expect(unidades).toHaveLength(1);
    expect(unidades[0]!.name).toBe("Térreo");
  });

  it("não duplica a unidade quando o local já existe e respeita quem já tem local", async () => {
    await caller.planning.definirLocalDosServicos({ projectId, local: "Térreo" });
    const db = drizzlePglite(pg);
    const [atividade] = await db.select().from(scheduleActivities).where(and(
      eq(scheduleActivities.projectId, projectId),
      eq(scheduleActivities.wbsCode, "1.2"),
    ));
    await db.update(scheduleActivities).set({ pavimento: "Fachada" }).where(eq(scheduleActivities.id, atividade!.id));

    const segunda = await caller.planning.definirLocalDosServicos({ projectId, local: "Térreo" });
    expect(segunda.unidadeCriada).toBe(false);
    expect(segunda.atividadesAtualizadas).toBe(0);

    const atividades = await db.select().from(scheduleActivities).where(eq(scheduleActivities.projectId, projectId));
    const daFachada = atividades.find(item => item.wbsCode === "1.2")!;
    expect(daFachada.pavimento).toBe("Fachada");

    // Com "sobrescrever", o local vale para todos.
    const terceira = await caller.planning.definirLocalDosServicos({ projectId, local: "Térreo", sobrescrever: true });
    expect(terceira.atividadesAtualizadas).toBe(2);
  });

  it("define o local na versão aprovada, sem criar versão nova", async () => {
    // O local é identificação do serviço: não muda medição nem prazo. Antes esta
    // rota exigia reabrir o planejamento (fork completo) só para escrever
    // "Térreo" em dez atividades.
    const db = drizzlePglite(pg);
    await db.update(projectPlanVersions).set({ status: "approved" }).where(eq(projectPlanVersions.projectId, projectId));
    const resultado = await caller.planning.definirLocalDosServicos({ projectId, local: "Térreo" });
    expect(resultado.atividadesAtualizadas).toBeGreaterThan(0);
    const versoes = await db.select().from(projectPlanVersions).where(eq(projectPlanVersions.projectId, projectId));
    expect(versoes).toHaveLength(1);
    expect(versoes[0]!.status).toBe("approved");
  });
});
