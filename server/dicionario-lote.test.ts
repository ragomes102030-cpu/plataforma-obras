import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, users, wbsNodes } from "../drizzle/schema";
import type { TrpcContext } from "./_core/context";
import { pgliteComSchema } from "./test-helpers/pglite";

/**
 * DICIONÁRIO EM LOTE — o degrau que impedia uma obra de sair do lugar.
 *
 * Na obra 27 (e de novo na 28, no teste ao vivo), a EAP nascia com 32 folhas
 * sem inclusões, sem exclusões, sem critério de aceitação e sem responsável.
 * Sem esses campos a versão não é aprovada; sem aprovação não há atividade,
 * CPM, baseline nem produção. O engenheiro teria que digitar ~160 campos, um
 * por um, no meio do caminho.
 *
 * `completarDicionarioDasFolhas` copia o texto que o template da tipologia já
 * escreve, nunca sobrescreve o que o engenheiro digitou e não inventa unidade
 * nem quantidade (essas pertencem ao levantamento quantitativo).
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("./db", async importOriginal => {
  const real = await importOriginal<typeof import("./db")>();
  return { ...real, getDb: async () => estado.db };
});

const { appRouter } = await import("./routers");

let pg: PGlite;

describe("completar dicionário das folhas a partir do template", () => {
  let caller: ReturnType<typeof appRouter.createCaller>;
  let projectId: number;
  let versaoId: number;
  let folhaDemolicao: number;
  let folhaEscrita: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [usuario] = await db.insert(users)
      .values({ openId: "dicionario-user", name: "Engenheiro" })
      .returning({ id: users.id });
    const [obra] = await db.insert(projects)
      .values({ ownerUserId: usuario.id, code: "DIC-1", name: "Reforma teste", location: "Fortaleza", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z") })
      .returning({ id: projects.id });
    projectId = obra.id;
    const [versao] = await db.insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    versaoId = versao.id;

    const [raiz] = await db.insert(wbsNodes)
      .values({ projectId, versionId: versaoId, code: "1", name: "Reforma teste", level: 1, nodeType: "grupo", sortOrder: 0 })
      .returning({ id: wbsNodes.id });

    // Duas folhas com nomes que existem no template de reforma: uma vazia,
    // outra já escrita pelo engenheiro (não pode ser sobrescrita).
    const [vazia, escrita] = await db.insert(wbsNodes)
      .values([
        { projectId, versionId: versaoId, parentId: raiz.id, code: "1.1", name: "Demolições", level: 2, nodeType: "pacote", sortOrder: 1, inclusions: "", exclusions: "", acceptanceCriteria: "", description: "" },
        { projectId, versionId: versaoId, parentId: raiz.id, code: "1.2", name: "Instalações elétricas", level: 2, nodeType: "pacote", sortOrder: 2, inclusions: "Texto do engenheiro", exclusions: "", acceptanceCriteria: "", description: "" },
      ])
      .returning({ id: wbsNodes.id });
    folhaDemolicao = vazia.id;
    folhaEscrita = escrita.id;

    caller = appRouter.createCaller({
      user: { id: usuario.id, openId: "dicionario-user", name: "Engenheiro" },
      req: { headers: {} },
      res: {},
    } as TrpcContext);
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  it("preenche as folhas vazias com o texto do template e aplica o responsável", async () => {
    const db = drizzlePglite(pg);
    const resultado = await caller.eap.completarDicionarioDasFolhas({
      projectId,
      responsavel: "Engenharia de planejamento",
    });

    expect(resultado.folhas).toBe(2);
    expect(resultado.atualizadas).toBe(2);
    expect(resultado.camposPreenchidos).toBeGreaterThan(0);

    const [vazia] = await db.select().from(wbsNodes).where(eq(wbsNodes.id, folhaDemolicao));
    expect(vazia.inclusions?.trim()).not.toBe("");
    expect(vazia.exclusions?.trim()).not.toBe("");
    expect(vazia.acceptanceCriteria?.trim()).not.toBe("");
    expect(vazia.responsible).toBe("Engenharia de planejamento");
  });

  it("não sobrescreve o que o engenheiro já escreveu", async () => {
    const db = drizzlePglite(pg);
    await caller.eap.completarDicionarioDasFolhas({ projectId, responsavel: "Engenharia" });

    const [escrita] = await db.select().from(wbsNodes).where(eq(wbsNodes.id, folhaEscrita));
    expect(escrita.inclusions).toBe("Texto do engenheiro");
    // Os campos que estavam vazios foram completados.
    expect(escrita.exclusions?.trim()).not.toBe("");
    expect(escrita.acceptanceCriteria?.trim()).not.toBe("");
  });

  it("não inventa unidade nem quantidade", async () => {
    const db = drizzlePglite(pg);
    await caller.eap.completarDicionarioDasFolhas({ projectId, responsavel: "Engenharia" });

    const folhas = await db.select().from(wbsNodes).where(and(eq(wbsNodes.projectId, projectId), eq(wbsNodes.versionId, versaoId)));
    expect(folhas.every(folha => folha.unit == null)).toBe(true);
    expect(folhas.every(folha => folha.plannedQuantity == null)).toBe(true);
  });

  it("é idempotente: rodar de novo não altera nada", async () => {
    await caller.eap.completarDicionarioDasFolhas({ projectId, responsavel: "Engenharia" });
    const segunda = await caller.eap.completarDicionarioDasFolhas({ projectId, responsavel: "Engenharia" });
    expect(segunda.camposPreenchidos).toBe(0);
    expect(segunda.atualizadas).toBe(0);
  });

  it("com a EAP completa, a versão deixa de ser bloqueada pelo dicionário", async () => {
    await caller.eap.completarDicionarioDasFolhas({ projectId, responsavel: "Engenharia" });
    const validacao = await caller.eap.validateWbsStructure({ projectId });
    const bloqueiosDeFolha = (validacao.issues ?? []).filter(i => i.code === "eap_leaf_not_ready");
    expect(bloqueiosDeFolha).toHaveLength(0);
  });
});
