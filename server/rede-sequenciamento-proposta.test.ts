import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectPlanVersions, projects, scheduleActivities, scheduleDependencies, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * A REDE NASCIA VAZIA. A obra não planejava.
 *
 * Obra 37, criada do zero a partir da planilha de serviços: 19 atividades, ZERO
 * dependências, a validação apontando 19 blocos separados e o CPM devolvendo
 * "0 dias úteis · inválido". A obra 35 tinha o defeito espelhado: uma cadeia
 * única na ordem dos códigos da EAP, todas as 19 atividades críticas e "Limpeza
 * final e entrega" em 3º lugar, no dia 7, antes da alvenaria e da pintura.
 *
 * Este teste usa os mesmos serviços e prova que a rede criada com as atividades
 * é conexa, respeita a fase de execução e produz CPM válido com folga real.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");
let pg: PGlite;

/** Serviços na ordem em que o código da EAP os numerou (a ordem do orçamento). */
const SERVICOS = [
  { codigo: "1.1", nome: "Serviços preliminares: tapume, placa de obra e limpeza", duracao: 2 },
  { codigo: "1.2", nome: "Demolição de divisórias existentes e retirada de entulho", duracao: 3 },
  { codigo: "1.3", nome: "Limpeza final e entrega", duracao: 2 },
  { codigo: "1.4", nome: "Alvenaria de bloco cerâmico 14 cm", duracao: 6 },
  { codigo: "1.5", nome: "Chapisco e reboco interno das paredes", duracao: 6 },
  { codigo: "1.6", nome: "Piso porcelanato 90x90", duracao: 8 },
  { codigo: "1.7", nome: "Instalação elétrica: tomadas 2P+T", duracao: 4 },
  { codigo: "1.8", nome: "Instalação hidráulica: água fria", duracao: 3 },
  { codigo: "1.9", nome: "Pintura látex acrílica nas paredes e forro", duracao: 5 },
];

describe("rede de precedências criada com as atividades", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "rede-fase", name: "Engenheiro" }).returning({ id: users.id });
    const [obra] = await db.insert(projects).values({
      ownerUserId: dono!.id, code: "RE-1", name: "Loja 60 m²", location: "Fortaleza",
      descricao: "Reforma de loja", tipoDeObra: "reforma",
      plannedStart: new Date("2027-01-11T00:00:00Z"), plannedFinish: new Date("2027-06-30T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;

    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved", approvedAt: new Date() })
      .returning({ id: projectPlanVersions.id });
    const [raiz] = await db.insert(wbsNodes).values({
      projectId, versionId: versao!.id, code: "1", name: "Escopo da reforma", level: 1, nodeType: "grupo", sortOrder: 0,
    }).returning({ id: wbsNodes.id });
    for (const [indice, servico] of SERVICOS.entries()) {
      await db.insert(wbsNodes).values({
        projectId, versionId: versao!.id, parentId: raiz!.id, code: servico.codigo, name: servico.nome,
        level: 2, nodeType: "pacote", unit: "m²", plannedQuantity: "10.000", sortOrder: indice + 1,
      });
    }

    caller = appRouter.createCaller({
      user: { id: dono!.id, openId: "rede-fase", name: "Engenheiro" },
      req: { headers: {} }, res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const criarAtividades = () =>
    caller.planning.criarAtividadesDaProposta({
      projectId,
      itens: SERVICOS.map(servico => ({ codigo: servico.codigo, durationDays: servico.duracao, plannedQuantity: 10 })),
    });

  it("cria as precedências junto com as atividades, sem deixar bloco solto", async () => {
    const resultado = await criarAtividades();
    expect(resultado.criadas).toHaveLength(SERVICOS.length);
    expect(resultado.dependenciasCriadas).toBeGreaterThan(0);
    expect(resultado.semFase).toEqual([]);

    const db = drizzlePglite(pg);
    const vinculos = await db.select().from(scheduleDependencies).where(eq(scheduleDependencies.projectId, projectId));
    expect(vinculos.length).toBe(resultado.dependenciasCriadas);
    expect(vinculos.every(item => item.type === "FS" && item.lag === 0)).toBe(true);
    expect(new Set(vinculos.map(item => item.versionId))).toEqual(new Set([resultado.versionId]));

    // A rede é UMA só: nenhuma atividade fica sem ligação.
    const plano = await caller.planning.list({ projectId });
    expect(plano.networkValidation?.valid).toBe(true);
  });

  it("a limpeza final fecha a obra, depois de alvenaria, revestimento e pintura", async () => {
    const resultado = await criarAtividades();
    const plano = await caller.planning.list({ projectId });
    const cpm = await caller.planning.calculateCpm({ projectId });
    expect(cpm.valid).toBe(true);
    expect(cpm.projectDuration).toBeGreaterThan(0);

    const atividades = (await caller.planning.list({ projectId })).activities ?? [];
    const porCodigo = new Map(atividades.map(atividade => [atividade.wbsCode, atividade]));
    const limpeza = porCodigo.get("1.3")!;
    for (const codigo of ["1.4", "1.5", "1.6", "1.9"]) {
      const anterior = porCodigo.get(codigo)!;
      expect(limpeza.earlyStart!).toBeGreaterThanOrEqual(anterior.earlyFinish!);
    }
    // Ordem de EXECUÇÃO, não de código: a limpeza é a última das nove.
    const ultima = atividades.slice().sort((a, b) => (b.earlyFinish ?? 0) - (a.earlyFinish ?? 0))[0]!;
    expect(ultima.wbsCode).toBe("1.3");
    expect(plano.activities).toHaveLength(SERVICOS.length);
    expect(resultado.fases.at(-1)?.chave).toBe("limpeza_entrega");
  });

  it("não transforma toda a obra em caminho crítico: serviços da mesma fase correm em paralelo", async () => {
    await criarAtividades();
    await caller.planning.calculateCpm({ projectId });
    const atividades = (await caller.planning.list({ projectId })).activities ?? [];
    const comFolga = atividades.filter(atividade => Number(atividade.totalFloat ?? 0) > 0);
    expect(comFolga.length).toBeGreaterThan(0);
    // Elétrica (4 dias) e hidráulica (3 dias) abrem juntas: a mais curta tem folga.
    const eletrica = atividades.find(atividade => atividade.wbsCode === "1.7")!;
    const hidraulica = atividades.find(atividade => atividade.wbsCode === "1.8")!;
    expect(eletrica.earlyStart).toBe(hidraulica.earlyStart);
    expect(Number(hidraulica.totalFloat ?? 0)).toBeGreaterThan(0);
  });

  it("recusa acrescentar vínculo que já existe quando roda de novo", async () => {
    const primeira = await criarAtividades();
    const segunda = await caller.planning.gerarRedeDePrecedencias({ projectId });
    expect(primeira.dependenciasCriadas).toBeGreaterThan(0);
    expect(segunda.vinculos).toBe(0);
    const db = drizzlePglite(pg);
    const vinculos = await db.select().from(scheduleDependencies).where(eq(scheduleDependencies.projectId, projectId));
    expect(vinculos).toHaveLength(primeira.dependenciasCriadas);
  });
});
