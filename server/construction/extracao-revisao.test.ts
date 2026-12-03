import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projects, projectPlanVersions, users, wbsNodes } from "../../drizzle/schema";
import { pgliteComSchema } from "../test-helpers/pglite";

/**
 * FILA DE REVISAO DA EXTRACAO.
 *
 * O desenho do produto e: planta -> extrator -> servicos e prazos. Nenhum
 * extrator serio acerta tudo, entao o que ele produz precisa chegar como
 * CANDIDATO com confianca e origem, e passar por revisao humana antes de virar
 * plano.
 *
 * Duas travas ficam no servidor, onde a tela nao pode esquecer:
 *   1. item recusado na revisao nao entra, e recusar um pai com filho aceito e
 *      conflito;
 *   2. candidato abaixo da confianca minima exige confirmacao explicita.
 */

const estado = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("../db", async importOriginal => {
  const real = await importOriginal<typeof import("../db")>();
  return { ...real, getDb: async () => estado.db };
});

const { applyEapProposalToDraft } = await import("./eap-proposal-apply");

let pg: PGlite;

const proposta = (extra: Record<string, unknown> = {}) => ({
  action: "propose_eap",
  basis: ["Extracao da planta DWG (camada PAREDES)"],
  assumptions: [],
  missingInformation: [],
  nodes: [
    { operation: "create", code: "1", parentCode: null, name: "Servicos extraidos da planta", nodeType: "grupo", rationale: "Raiz da extracao.", confidence: 0.95 },
    { operation: "create", code: "1.1", parentCode: "1", name: "Alvenaria de bloco", nodeType: "pacote", unit: "m²", plannedQuantity: 120, rationale: "Camada ALVENARIA, 120 m2 medidos.", confidence: 0.92, evidence: "DWG camada ALVENARIA, 3 polilinhas, 120,00 m2" },
    { operation: "create", code: "1.2", parentCode: "1", name: "Esquadrias (indefinido)", nodeType: "pacote", unit: "un", plannedQuantity: 4, rationale: "Bloco sem atributo de medida; contagem pelo desenho.", confidence: 0.35, evidence: "DWG camada ESQUADRIAS, 4 insercoes sem bloco catalogado" },
  ],
  ...extra,
});

describe("fila de revisao da extracao", () => {
  let projectId: number;
  let userId: number;

  beforeEach(async () => {
    pg = await pgliteComSchema();
    const db = drizzlePglite(pg);
    estado.db = db;

    const [dono] = await db.insert(users).values({ openId: "extra-dono", name: "Engenheiro" }).returning({ id: users.id });
    userId = dono!.id;
    const [obra] = await db.insert(projects).values({
      ownerUserId: userId, code: "EXT-1", name: "Obra extraida", location: "Fortaleza",
      descricao: "Escopo", tipoDeObra: "reforma", plannedStart: new Date("2027-01-11T00:00:00Z"),
    }).returning({ id: projects.id });
    projectId = obra!.id;
    await db.insert(projectPlanVersions).values({ projectId, versionNumber: 1, status: "draft" });
  });

  afterEach(async () => {
    await pg.close();
    estado.db = null;
  });

  const nosDaObra = async () => {
    const db = drizzlePglite(pg);
    return db.select().from(wbsNodes).where(eq(wbsNodes.projectId, projectId));
  };

  it("aplica o que foi aceito e devolve a trilha do que foi recusado", async () => {
    const resultado = await applyEapProposalToDraft({
      projectId, userId,
      proposal: proposta({ rejeitados: ["1.2"], aceitarBaixaConfianca: false }) as never,
    });

    expect(resultado.revisao.aplicados).toBe(2);
    expect(resultado.revisao.rejeitados).toEqual(["1.2"]);
    expect(resultado.created).toBe(2);
    expect((await nosDaObra()).map(no => no.code).sort()).toEqual(["1", "1.1"]);
  });

  it("recusa aplicar candidato de baixa confianca sem confirmacao explicita", async () => {
    await expect(applyEapProposalToDraft({
      projectId, userId,
      proposal: proposta() as never,
    })).rejects.toThrow(/abaixo da confian.+m[ií]nima.*35%/i);
  });

  it("confirmacao explicita libera o candidato de baixa confianca", async () => {
    const resultado = await applyEapProposalToDraft({
      projectId, userId,
      proposal: proposta({ aceitarBaixaConfianca: true }) as never,
    });
    expect(resultado.created).toBe(3);
    expect(resultado.revisao.baixaConfiancaConfirmada).toEqual(["1.2"]);
  });

  it("recusar o pai mantendo o filho aceito e conflito", async () => {
    await expect(applyEapProposalToDraft({
      projectId, userId,
      proposal: proposta({ rejeitados: ["1"], aceitarBaixaConfianca: true }) as never,
    })).rejects.toThrow(/recusado mas o filho/i);
  });

  it("recusar tudo nao grava nada", async () => {
    await expect(applyEapProposalToDraft({
      projectId, userId,
      proposal: proposta({ rejeitados: ["1"], aceitarBaixaConfianca: true }) as never,
    })).rejects.toThrow();
    expect(await nosDaObra()).toHaveLength(0);
  });
});
