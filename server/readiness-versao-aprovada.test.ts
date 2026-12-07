import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { projectPlanVersions, projects, users, wbsNodes } from "../drizzle/schema";

const estado = { db: null as Awaited<ReturnType<typeof drizzlePglite>> | null };
vi.mock("./db", async importOriginal => { const real = await importOriginal<typeof import("./db")>(); return { ...real, getDb: async () => estado.db }; });

const pasta = path.resolve(__dirname, "../drizzle");

// Abertura explícita de versão: os testes deste arquivo exercitam a leitura da
// referência aprovada mesmo com uma versão nova acima dela — situação que, sob
// a regra da versão única, só existe por ato explícito do engenheiro.
const { abrirVersaoNovaExplicita } = await import("./construction/plan-versions");

/**
 * O cartão "EAP aguardando aprovação" lia o status da versão MAIS RECENTE
 * do plano. A versão aprovada continuava sendo a referência, mas bastava
 * abrir a versão de trabalho seguinte — qualquer edição depois da aprovação —
 * para o cartão voltar, como se a EAP nunca tivesse sido aprovada.
 *
 * A fonte agora é a mesma do cartão de prazo: um estado aprovado persistente
 * (a baseline ativa, no prazo; a versão aprovada, na EAP), não o status da
 * versão corrente.
 */
describe("readiness da EAP lê a versão aprovada", () => {
  let caller: ReturnType<import("./routers").appRouter.createCaller>;  let projectId: number;
  let donoId: number;

  beforeEach(async () => {
    const pg = new PGlite();
    estado.db = drizzlePglite(pg);
    await migrate(estado.db, { migrationsFolder: pasta });

    const { appRouter } = await import("./routers");
    // openId único por teste: com o mesmo identificador em dois bancos que
    // compartilham o mesmo diretório temporário, o insert colide em
    // `users_openId_unique` e a suíte inteira cai por um detalhe do fixture.
    const openId = `dono-readiness-eap-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const [dono] = await estado.db
      .insert(users)
      .values({ openId, name: "Dono", email: `${openId}@exemplo.com` })
      .returning({ id: users.id });
    donoId = dono.id;

    caller = appRouter.createCaller({
      user: { id: dono.id, openId: dono.openId, name: dono.name, email: dono.email, role: "user" as const },
      req: { headers: {} },
      res: { clearCookie: () => undefined, cookie: () => undefined },
    } as never);

    const [project] = await estado.db
      .insert(projects)
      .values({
        // Código único por teste: o mesmo código em dois bancos que compartilham
        // diretório temporário colide em `projects_code_unique` e derruba a suíte
        // por um detalhe do fixture, não por defeito do produto.
        code: `READINESS-EAP-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: "Obra da prontidão da EAP",
        ownerUserId: dono.id,
        location: "Fortaleza",
        descricao: "Escopo",
        tipoDeObra: "reforma",
        status: "Planejamento",
        plannedStart: new Date("2026-01-01T00:00:00Z"),
      })
      .returning({ id: projects.id });
    projectId = project.id;

    const [versao] = await estado.db
      .insert(projectPlanVersions)
      .values({ projectId, versionNumber: 1, status: "approved" })
      .returning({ id: projectPlanVersions.id });

    await estado.db.insert(wbsNodes).values([
      { projectId, code: "1", name: "Serviços preliminares", level: 1, nodeType: "grupo", parentId: null, sortOrder: 0, scopeStatus: "aprovado", versionId: versao.id },
      { projectId, code: "1.1", name: "Canteiro e mobilização", level: 2, nodeType: "pacote", parentId: null, sortOrder: 0, scopeStatus: "aprovado", versionId: versao.id },
      { projectId, code: "1.2", name: "Fundação", level: 2, nodeType: "pacote", parentId: null, sortOrder: 1, scopeStatus: "aprovado", versionId: versao.id },
    ]);
  });

  it("a versão aprovada continua valendo depois de abrir a versão de trabalho", async () => {
    const antes = await caller.planning.readiness({ projectId });
    expect(antes.etapas?.escopo?.estado).toBe("aprovado");
    expect(antes.etapas?.eap?.estado).toBe("aprovado");
    expect(antes.etapas?.escopo?.bloqueios.map(item => item.codigo)).not.toContain("ESCOPO_NAO_VALIDADO");
    expect(antes.etapas?.eap?.bloqueios.map(item => item.codigo)).not.toContain("EAP_NAO_APROVADA");

    const versaoNova = await abrirVersaoNovaExplicita(projectId, donoId, "teste: abertura explícita de versão para exercitar o fork");
    expect(versaoNova.versionNumber).toBe(2);

    const depois = await caller.planning.readiness({ projectId });
    expect(depois.etapas?.escopo?.estado).toBe("aprovado");
    expect(depois.etapas?.eap?.estado).toBe("aprovado");
    expect(depois.etapas?.escopo?.bloqueios.map(item => item.codigo)).not.toContain("ESCOPO_NAO_VALIDADO");
    expect(depois.etapas?.eap?.bloqueios.map(item => item.codigo)).not.toContain("EAP_NAO_APROVADA");
  });

  it("sem nenhuma versão aprovada o cartão continua cobrando a aprovação", async () => {
    if (!estado.db) throw new Error("Banco de dados não configurado.");
    const db = estado.db;
    const [obra] = await db
      .insert(projects)
      .values({
        code: "READINESS-EAP-RASCUNHO",
        name: "Obra sem EAP aprovada",
        ownerUserId: donoId,
        location: "Fortaleza",
        descricao: "Escopo",
        tipoDeObra: "reforma",
        status: "Planejamento",
        plannedStart: new Date("2026-01-01T00:00:00Z"),
      })
      .returning({ id: projects.id });
    const [rascunho] = await db
      .insert(projectPlanVersions)
      .values({ projectId: obra.id, versionNumber: 1, status: "draft" })
      .returning({ id: projectPlanVersions.id });
    await db.insert(wbsNodes).values([
      { projectId: obra.id, code: "1", name: "Serviços preliminares", level: 1, nodeType: "grupo", parentId: null, sortOrder: 0, scopeStatus: "aprovado", versionId: rascunho.id },
      { projectId: obra.id, code: "1.1", name: "Canteiro e mobilização", level: 2, nodeType: "pacote", parentId: null, sortOrder: 0, scopeStatus: "aprovado", versionId: rascunho.id },
    ]);

    const prontidao = await caller.planning.readiness({ projectId: obra.id });
    expect(prontidao.etapas?.escopo?.estado).toBe("pronto_revisao");
    expect(prontidao.etapas?.escopo?.bloqueios.map(item => item.codigo)).toContain("ESCOPO_NAO_VALIDADO");
    expect(prontidao.etapas?.eap?.estado).toBe("pronto_revisao");
    expect(prontidao.etapas?.eap?.bloqueios.map(item => item.codigo)).toContain("EAP_NAO_APROVADA");
  });
});
