import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activityScheduleUpdates, dailyOperations, planningConstraints, productionEntries, productionFronts, productionTeams, projectAuditEvents, projects, projectPlanVersions, scheduleActivities, users, wbsNodes, weeklyCommitments } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";
import { hojeNoBrasil } from "./construction/calendario-obra";

/**
 * ROTINA DO CANTEIRO NO SERVIDOR.
 *
 * O mestre registra "quanto executou" e "como está o serviço" numa ação só. O
 * teste garante que as duas gravações caem juntas, com a mesma data, e que o
 * relato alimenta o resumo de prazo (que é o que vira previsão e PPC).
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

describe("production.registrarDia", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let atividadeId: number;
  // "Hoje" é o dia no BRASIL, não o dia em UTC. À noite o UTC já virou o dia
  // seguinte e o registro do dia era recusado como "data no futuro" — o teste
  // quebrava todo dia depois das 21h locais.
  const HOJE = hojeNoBrasil();

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "canteiro", name: "Mestre" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "RD-1", name: "Loja", location: "Fortaleza",
      descricao: "Reforma", tipoDeObra: "reforma", plannedStart: new Date("2026-10-05T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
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
      user: { id: dono!.id, openId: "canteiro", name: "Mestre" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("grava produção confirmada e relato na mesma chamada", async () => {
    const resultado = await caller.production.registrarDia({
      projectId,
      activityId: atividadeId,
      data: HOJE,
      quantidade: 12,
      unidade: "m²",
      status: "em_andamento",
      previsaoTermino: HOJE,
      observacao: "Equipe própria, 3 pedreiros.",
    });

    expect(resultado.lancamentoId).not.toBeNull();
    expect(resultado.relatoId).not.toBeNull();

    const db = drizzlePglite(pg);
    const [lancamento] = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(lancamento).toMatchObject({ status: "confirmada", measurementUnit: "m²" });
    expect(Number(lancamento!.quantity)).toBe(12);

    const [relato] = await db.select().from(activityScheduleUpdates).where(eq(activityScheduleUpdates.projectId, projectId));
    expect(relato).toMatchObject({ status: "em_andamento", positionDate: HOJE, actualStartDate: HOJE });

    const eventos = await db.select().from(projectAuditEvents).where(and(
      eq(projectAuditEvents.projectId, projectId),
      eq(projectAuditEvents.action, "registro_do_dia"),
    ));
    expect(eventos).toHaveLength(1);

    // O relato entra no resumo que alimenta previsão de término e PPC.
    const situacao = await caller.planning.activityScheduleStatusSummary({ projectId, asOf: HOJE });
    expect(situacao.activitiesWithUpdate).toBe(1);
  });

  it("aceita dia só com relato (equipe parada) e recusa bloqueio sem motivo", async () => {
    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, status: "bloqueada",
    })).rejects.toThrow(/motivo/);

    const resultado = await caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE,
      status: "bloqueada", motivoBloqueio: "Quadro elétrico não entregue.",
    });
    expect(resultado.lancamentoId).toBeNull();
    expect(resultado.relatoId).not.toBeNull();
  });

  it("recusa data futura e unidade divergente da atividade", async () => {
    const amanha = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: amanha, quantidade: 4, unidade: "m²",
    })).rejects.toThrow(/futuro/);

    await expect(caller.production.registrarDia({
      projectId, activityId: atividadeId, data: HOJE, quantidade: 4, unidade: "un",
    })).rejects.toThrow(/compatível/);
  });

  it("não aceita atividade de outra obra", async () => {
    const db = drizzlePglite(pg);
    const [outroDono] = await db.insert(users).values({ openId: "outro", name: "Outro" }).returning({ id: users.id });
    const [outraObra] = await db.insert(projects).values({
      ownerUserId: outroDono!.id, code: "RD-2", name: "Outra", location: "Fortaleza", descricao: "x", tipoDeObra: "reforma",
    }).returning({ id: projects.id });
    await expect(caller.production.registrarDia({
      projectId: outraObra!.id, activityId: atividadeId, data: HOJE, quantidade: 1, unidade: "m²",
    })).rejects.toThrow();
  });

  it("retry com a mesma operationId não duplica produção nem relato", async () => {
    const entrada = {
      projectId,
      activityId: atividadeId,
      data: HOJE,
      quantidade: 12,
      unidade: "m²",
      status: "em_andamento" as const,
      previsaoTermino: HOJE,
      operationId: "op-e2e-0001",
    };

    const primeiro = await caller.production.registrarDia(entrada);
    const segundo = await caller.production.registrarDia(entrada);

    expect(segundo.idempotente).toBe(true);
    expect(segundo.lancamentoId).toBe(primeiro.lancamentoId);
    expect(segundo.relatoId).toBe(primeiro.relatoId);

    const db = drizzlePglite(pg);
    const operacoes = await db.select().from(dailyOperations).where(eq(dailyOperations.operationId, "op-e2e-0001"));
    expect(operacoes).toHaveLength(1);
    expect(operacoes[0]?.productionEntryId).toBe(primeiro.lancamentoId);
    expect(operacoes[0]?.scheduleUpdateId).toBe(primeiro.relatoId);

    const producao = await db.select().from(productionEntries).where(eq(productionEntries.projectId, projectId));
    expect(producao).toHaveLength(1);
    const relatos = await db.select().from(activityScheduleUpdates).where(eq(activityScheduleUpdates.projectId, projectId));
    expect(relatos).toHaveLength(1);
  });

  it("recusa reutilizar operationId com outro conteúdo", async () => {
    const base = {
      projectId,
      activityId: atividadeId,
      data: HOJE,
      quantidade: 12,
      unidade: "m²",
      status: "em_andamento" as const,
      previsaoTermino: HOJE,
      operationId: "op-e2e-conflito",
    };

    await caller.production.registrarDia(base);
    await expect(
      caller.production.registrarDia({ ...base, quantidade: 13, observacao: "conteudo diferente" }),
    ).rejects.toThrow(/outro conte/);
  });

  it("dá compromisso próprio por equipe/frente e o PPC conta cada linha", async () => {
    const db = drizzlePglite(pg);
    const [equipeA] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Pedreiros A", trade: "construção", memberCount: 4 })
      .returning({ id: productionTeams.id });
    const [equipeB] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Pedreiros B", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const [frente] = await db
      .insert(productionFronts)
      .values({ projectId, code: "F1", name: "Frente 1" })
      .returning({ id: productionFronts.id });

    const primeira = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 50,
      teamId: equipeA!.id,
      frontId: frente!.id,
    });
    const segunda = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 50,
      teamId: equipeB!.id,
    });

    // Editar o mesmo compromisso (mesma atividade/equipe/frente/semana) atualiza
    // a linha, não cria uma segunda.
    const atualizada = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 60,
      teamId: equipeA!.id,
      frontId: frente!.id,
    });
    expect(atualizada.id).toBe(primeira.id);

    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: primeira.id,
      status: "nao_concluido",
      reason: "material",
      executedQuantity: 50,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: segunda.id,
      status: "concluido",
      executedQuantity: 50,
    });

    // Avaliação feita não volta para planejado: o PPC não pode refazer a semana.
    await expect(
      caller.planning.avaliarCompromisso({
        projectId,
        commitmentId: primeira.id,
        status: "planejado",
      }),
    ).rejects.toThrow(/reabrir/);

    const lookahead = await caller.planning.lookahead({
      projectId,
      semanaBase: "2026-10-19",
      hoje: "2026-10-21",
    });
    const semana = lookahead.semanas.find(item => item.inicio === "2026-10-19")!;
    expect(semana.compromissos).toHaveLength(2);
    expect(semana.compromissos.map(item => item.teamId)).toEqual(
      expect.arrayContaining([equipeA!.id, equipeB!.id]),
    );
    expect(semana.concluidos).toBe(1);
    expect(semana.naoConcluidos).toBe(1);
    expect(semana.ppc).toBe(50);
  });

  it("fecha a semana com resumo e é idempotente", async () => {
    const db = drizzlePglite(pg);
    await db.update(projects)
      .set({ plannedStart: new Date("2026-10-01T00:00:00Z") })
      .where(eq(projects.id, projectId));
    const [equipe] = await db.insert(productionTeams)
      .values({ projectId, name: "Fechamento A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const [equipeB] = await db.insert(productionTeams)
      .values({ projectId, name: "Fechamento B", trade: "construção", memberCount: 2 })
      .returning({ id: productionTeams.id });
    const compromisso = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 10,
      teamId: equipe!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: compromisso.id,
      status: "nao_concluido",
      reason: "material",
    });
    await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 5,
      teamId: equipeB!.id,
    });

    await expect(
      caller.planning.fecharSemana({ projectId, semanaBase: "2026-10-19" }),
    ).rejects.toThrow(/confirme/i);

    const fechamento = await caller.planning.fecharSemana({
      projectId,
      semanaBase: "2026-10-19",
      confirmarPendentes: true,
    });
    expect(fechamento.jaFechada).toBe(false);
    expect(fechamento.closing.resumo.naoConcluidos).toBe(1);
    expect(fechamento.closing.resumo.pendentes).toBe(1);
    expect(fechamento.closing.resumo.acoes).toHaveLength(1);
    expect(fechamento.closing.resumo.acoes[0].activityName).toBeTruthy();

    const deNovo = await caller.planning.fecharSemana({
      projectId,
      semanaBase: "2026-10-19",
    });
    expect(deNovo.jaFechada).toBe(true);
    expect(deNovo.closing.id).toBe(fechamento.closing.id);
  });

  it("replaneja não cumprimento em nova previsão e é idempotente", async () => {
    const db = drizzlePglite(pg);
    const [equipe] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Replanejamento A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const compromisso = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 10,
      teamId: equipe!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: compromisso.id,
      status: "nao_concluido",
      reason: "material",
    });

    const proposalId = "3f1c2a5e-1111-4a2a-9b3c-1234567890ab";
    const sugerida = await caller.planning.sugerirReplanejamento({
      projectId,
      proposalId,
      tipo: "nova_previsao",
      commitmentId: compromisso.id,
      proposta: { semanaAlvo: "2026-12-21", plannedQuantity: 15 },
      motivo: "Material faltou; nova previsão na próxima semana.",
    });
    expect(sugerida.status).toBe("sugerida");
    expect(sugerida.impacto.semanaAlvo).toBe("2026-12-21");

    const aplicada = await caller.planning.aplicarReplanejamento({
      projectId,
      proposalId,
    });
    expect(aplicada.jaAplicada).toBe(false);
    const novoId = Number(aplicada.impacto.novoCompromissoId);
    expect(novoId).toBeGreaterThan(0);

    const [nova] = await drizzlePglite(pg)
      .select()
      .from(weeklyCommitments)
      .where(eq(weeklyCommitments.id, novoId));
    expect(nova).toMatchObject({ status: "planejado" });
    expect(new Date(nova!.weekStart).toISOString().slice(0, 10)).toBe("2026-12-21");
    expect(Number(nova!.plannedQuantity)).toBe(15);

    const deNovo = await caller.planning.aplicarReplanejamento({
      projectId,
      proposalId,
    });
    expect(deNovo.jaAplicada).toBe(true);

    const todas = await drizzlePglite(pg)
      .select()
      .from(weeklyCommitments)
      .where(
        and(
          eq(weeklyCommitments.activityId, atividadeId),
          eq(weeklyCommitments.weekStart, new Date("2026-12-21T00:00:00Z"))
        )
      );
    expect(todas).toHaveLength(1);

    const lista = await caller.planning.replanejamentos({ projectId });
    expect(lista.itens).toHaveLength(1);
    const item = lista.itens[0];
    expect(item?.status).toBe("aplicada");
    expect(item?.motivo).toBe("Material faltou; nova previsão na próxima semana.");
    expect(item?.impacto).toMatchObject({ semanaAlvo: "2026-12-21" });
    expect(item?.aplicadaEm).toBeInstanceOf(Date);
  });

  it("libera a semana para nova previsão quando o compromisso anterior foi cancelado", async () => {
    const db = drizzlePglite(pg);
    const [equipe] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Cancelamento A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });

    const origem = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 10,
      teamId: equipe!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: origem.id,
      status: "nao_concluido",
      reason: "material",
    });

    const cancelado = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-12-21",
      plannedQuantity: 20,
      teamId: equipe!.id,
    });
    await db.update(weeklyCommitments)
      .set({ status: "cancelado" })
      .where(eq(weeklyCommitments.id, cancelado.id));

    const proposalId = "5b7c8d9e-3333-4c4d-8e5f-9a0b1c2d3e4f";
    await caller.planning.sugerirReplanejamento({
      projectId,
      proposalId,
      tipo: "nova_previsao",
      commitmentId: origem.id,
      proposta: { semanaAlvo: "2026-12-21", plannedQuantity: 15 },
      motivo: "Compromisso anterior cancelado; nova previsão na mesma semana.",
    });

    const aplicada = await caller.planning.aplicarReplanejamento({
      projectId,
      proposalId,
    });
    expect(aplicada.jaAplicada).toBe(false);
    expect(Number(aplicada.impacto.novoCompromissoId)).toBeGreaterThan(0);

    const [nova] = await drizzlePglite(pg)
      .select()
      .from(weeklyCommitments)
      .where(eq(weeklyCommitments.id, Number(aplicada.impacto.novoCompromissoId)));
    expect(nova).toMatchObject({ status: "planejado" });
    expect(new Date(nova!.weekStart).toISOString().slice(0, 10)).toBe("2026-12-21");
  });

  it("registra restrição por replanejamento e não duplica na aplicação", async () => {
    const db = drizzlePglite(pg);
    const [equipe] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Restrição A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const compromisso = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 10,
      teamId: equipe!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: compromisso.id,
      status: "nao_concluido",
      reason: "material",
    });

    const proposalId = "4a2d3b6f-2222-4b3b-8c4d-2345678901cd";
    const sugerida = await caller.planning.sugerirReplanejamento({
      projectId,
      proposalId,
      tipo: "restricao",
      commitmentId: compromisso.id,
      proposta: {
        constraint: {
          type: "material",
          description: "aço CA-50 do 3º lote não chegou",
          responsible: "Compras",
          neededBy: "2026-12-22",
        },
      },
      motivo: "Material em falta para a frente.",
    });
    expect(sugerida.status).toBe("sugerida");

    const aplicada = await caller.planning.aplicarReplanejamento({
      projectId,
      proposalId,
    });
    expect(aplicada.jaAplicada).toBe(false);
    expect(aplicada.impacto.restricaoId).toBeTruthy();

    const restricoes = await drizzlePglite(pg)
      .select()
      .from(planningConstraints)
      .where(eq(planningConstraints.activityId, atividadeId));
    expect(restricoes).toHaveLength(1);
    expect(restricoes[0]).toMatchObject({
      type: "material",
      description: "aço CA-50 do 3º lote não chegou",
      responsible: "Compras",
      status: "aberta",
    });

    const deNovo = await caller.planning.aplicarReplanejamento({
      projectId,
      proposalId,
    });
    expect(deNovo.jaAplicada).toBe(true);
    expect(
      (
        await drizzlePglite(pg)
          .select()
          .from(planningConstraints)
          .where(eq(planningConstraints.activityId, atividadeId))
      ).length
    ).toBe(1);
  });

  it("não reabre compromisso avaliado por quantidade e exige nova previsão", async () => {
    const db = drizzlePglite(pg);
    const [equipe] = await db
      .insert(productionTeams)
      .values({ projectId, name: "Quantidade A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const compromisso = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 10,
      teamId: equipe!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: compromisso.id,
      status: "nao_concluido",
      reason: "material",
    });

    const proposalId = "5b3e4c70-3333-4c4c-9d5e-3456789012de";
    await caller.planning.sugerirReplanejamento({
      projectId,
      proposalId,
      tipo: "quantidade",
      commitmentId: compromisso.id,
      proposta: { plannedQuantity: 20 },
      motivo: "Quantidade revisada para o novo lote.",
    });

    await expect(
      caller.planning.aplicarReplanejamento({ projectId, proposalId }),
    ).rejects.toThrow(/não volta para planejado/);
  });

  it("preenche o executado pelo lançamento da semana e recusa concluir abaixo do planejado", async () => {
    const db = drizzlePglite(pg);
    const [equipeA] = await db.insert(productionTeams)
      .values({ projectId, name: "Pedreiros Exec A", trade: "construção", memberCount: 3 })
      .returning({ id: productionTeams.id });
    const [equipeB] = await db.insert(productionTeams)
      .values({ projectId, name: "Pedreiros Exec B", trade: "construção", memberCount: 2 })
      .returning({ id: productionTeams.id });
    const [frente] = await db.insert(productionFronts)
      .values({ projectId, code: "F9", name: "Frente 9" })
      .returning({ id: productionFronts.id });

    await db.insert(productionEntries).values({
      projectId,
      activityId: atividadeId,
      teamId: equipeA!.id,
      frontId: frente!.id,
      productionDate: new Date("2026-10-20T12:00:00Z"),
      quantity: "10.000",
      measurementUnit: "m²",
      status: "confirmada",
      exemplo: 0,
    });

    const comExecucao = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 50,
      teamId: equipeA!.id,
      frontId: frente!.id,
    });
    await caller.planning.avaliarCompromisso({
      projectId,
      commitmentId: comExecucao.id,
      status: "nao_concluido",
      reason: "material",
    });

    const [salvo] = await db.select().from(weeklyCommitments).where(eq(weeklyCommitments.id, comExecucao.id));
    expect(Number(salvo.executedQuantity)).toBe(10);

    const semExecucao = await caller.planning.salvarCompromisso({
      projectId,
      activityId: atividadeId,
      weekStart: "2026-10-19",
      plannedQuantity: 50,
      teamId: equipeB!.id,
      frontId: frente!.id,
    });
    await expect(
      caller.planning.avaliarCompromisso({
        projectId,
        commitmentId: semExecucao.id,
        status: "concluido",
      }),
    ).rejects.toThrow(/abaixo do planejado/);
  });
});
