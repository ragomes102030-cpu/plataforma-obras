import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { productionEntries, projects, projectPlanVersions, scheduleActivities, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";
import { hojeNoBrasil } from "./construction/calendario-obra";

/**
 * EQUIPE NO LANÇAMENTO DO DIA.
 *
 * Até 10/12/2026 o registro do dia respondia "quanto executou" e não "quem
 * executou". Sem essa dimensão não existia pacote fechado com os funcionários:
 * a obra somava m² sem saber quantas equipes produziram, quanto cada uma
 * entregou nem quem já terminou e está livre.
 *
 * O teste cobre as três garantias que fazem o número ser confiável:
 *   1. a equipe informada é gravada no lançamento (`teamId`);
 *   2. equipe de OUTRA obra é recusada (senão o pacote vaza entre contratos);
 *   3. o resumo por equipe soma só lançamento confirmado e não-exemplo, e diz
 *      quantos lançamentos ficaram sem equipe — dívida de cadastro, em número.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("produção por equipe", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let outraObraId: number;
  let atividadeId: number;
  const HOJE = hojeNoBrasil();

  const dia = (deslocamento: number) => {
    const base = new Date(`${HOJE}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() - deslocamento);
    return base.toISOString().slice(0, 10);
  };

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "encarregado", name: "Encarregado" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "EQ-1", name: "Torre A", location: "Fortaleza",
      descricao: "Estrutura", tipoDeObra: "edificacao", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    const [outra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "EQ-2", name: "Torre B", location: "Fortaleza",
      descricao: "Estrutura", tipoDeObra: "edificacao", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    outraObraId = outra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo", level: 1, nodeType: "grupo",
    }).returning({ id: wbsNodes.id });
    const [atividade] = await db.insert(scheduleActivities).values({
      projectId, versionId: versao!.id, wbsNodeId: raiz!.id, wbsCode: "1.1", name: "Alvenaria de bloco",
      phase: "Execução", startOffset: 0, durationDays: 8, plannedQuantity: "96.000", unit: "m²",
    }).returning({ id: scheduleActivities.id });
    atividadeId = atividade!.id;

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "encarregado", name: "Encarregado" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava a equipe no lançamento e fecha o pacote no resumo", async () => {
    const equipe = await caller.production.createTeam({
      projectId, name: "Equipe de alvenaria", trade: "alvenaria", memberCount: 6,
    });

    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: dia(1),
      quantidade: 20, unidade: "m²", equipeId: equipe.id,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE,
      quantidade: 25, unidade: "m²", equipeId: equipe.id, status: "concluida",
    });

    const db = drizzlePglite(pg);
    const lancamentos = await db.select().from(productionEntries);
    expect(lancamentos).toHaveLength(2);
    expect(lancamentos.every(l => l.teamId === equipe.id)).toBe(true);

    const resumo = await caller.production.porEquipe({ projectId });
    expect(resumo.equipes).toHaveLength(1);
    const [pacote] = resumo.equipes;
    expect(pacote).toMatchObject({
      equipeId: equipe.id,
      equipe: "Equipe de alvenaria",
      oficio: "alvenaria",
      integrantes: 6,
      lancamentos: 2,
      diasTrabalhados: 2,
      ultimoDia: HOJE,
    });
    expect(pacote!.porUnidade).toEqual([{ unidade: "m²", quantidade: 45 }]);
    expect(pacote!.pacotes).toHaveLength(1);
    // 45 de 96 m² não fecha o serviço, mesmo com o campo dizendo "concluí":
    // o pacote registra a divergência em vez de dar o serviço por encerrado.
    expect(pacote!.pacotes[0]).toMatchObject({
      codigo: "1.1",
      quantidade: 45,
      planejado: 96,
      percentual: 46.9,
      concluida: false,
      relatoConcluido: true,
      fechado: false,
      divergencia: true,
    });
    expect(resumo.semEquipe).toEqual({ lancamentos: 0, atividades: 0 });
  });

  it("fecha o pacote quando a quantidade chega ao planejado e o campo confirma", async () => {
    const equipe = await caller.production.createTeam({
      projectId, name: "Equipe de alvenaria", trade: "alvenaria", memberCount: 6,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: dia(1), quantidade: 60, unidade: "m²", equipeId: equipe.id,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 36, unidade: "m²",
      equipeId: equipe.id, status: "concluida",
    });

    const resumo = await caller.production.porEquipe({ projectId });
    const [pacote] = resumo.equipes[0]!.pacotes;
    expect(pacote).toMatchObject({
      quantidade: 96,
      planejado: 96,
      percentual: 100,
      fechado: true,
      divergencia: false,
    });
  });

  it("mede o percentual do SERVIÇO, não a fatia da equipe", async () => {
    // Caso real (obra 26, 10/12/2026): o serviço já tinha 0,121 vb lançado sem
    // equipe; a equipe fechou os 0,879 vb restantes. O percentual saía 87,9%
    // (fatia da equipe ÷ planejado) ao lado de um pacote FECHADO — o painel
    // contradizia a si mesmo.
    const equipe = await caller.production.createTeam({
      projectId, name: "Equipe de apoio", trade: "apoio", memberCount: 3,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: dia(2), quantidade: 12, unidade: "m²",
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 84, unidade: "m²",
      equipeId: equipe.id, status: "concluida",
    });

    const resumo = await caller.production.porEquipe({ projectId });
    const [pacote] = resumo.equipes[0]!.pacotes;
    expect(pacote).toMatchObject({
      quantidade: 84,
      totalObra: 96,
      planejado: 96,
      percentual: 100,
      fechado: true,
      divergencia: false,
    });
    expect(resumo.semEquipe).toEqual({ lancamentos: 1, atividades: 1 });
  });

  it("não fecha pacote com quantidade faltando, mesmo com relato de conclusão", async () => {
    const equipe = await caller.production.createTeam({
      projectId, name: "Equipe de alvenaria", trade: "alvenaria", memberCount: 6,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 45, unidade: "m²",
      equipeId: equipe.id, status: "concluida",
    });

    const resumo = await caller.production.porEquipe({ projectId });
    const [pacote] = resumo.equipes[0]!.pacotes;
    expect(pacote).toMatchObject({ percentual: 46.9, fechado: false, divergencia: true });
  });

  it("separa quem não informou equipe em vez de somar no pacote de alguém", async () => {    const equipe = await caller.production.createTeam({
      projectId, name: "Equipe de estrutura", trade: "estrutura", memberCount: 4,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 10, unidade: "m²", equipeId: equipe.id,
    });
    await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: dia(1), quantidade: 7, unidade: "m²",
    });

    const resumo = await caller.production.porEquipe({ projectId });
    expect(resumo.equipes).toHaveLength(1);
    expect(resumo.equipes[0]!.porUnidade).toEqual([{ unidade: "m²", quantidade: 10 }]);
    expect(resumo.semEquipe).toEqual({ lancamentos: 1, atividades: 1 });
  });

  it("recusa equipe de outra obra", async () => {
    // A equipe existe, mas pertence a outra obra: o pacote não pode vazar.
    const db = drizzlePglite(pg);
    const { productionTeams } = await import("../drizzle/schema");
    const [equipeDeOutra] = await db.insert(productionTeams)
      .values({ projectId: outraObraId, name: "Equipe da outra obra", trade: "pintura", memberCount: 2 })
      .returning({ id: productionTeams.id });

    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE,
      quantidade: 5, unidade: "m²", equipeId: equipeDeOutra!.id,
    })).rejects.toThrow(/equipe/i);

    const lancamentos = await db.select().from(productionEntries);
    expect(lancamentos).toHaveLength(0);
  });
});
