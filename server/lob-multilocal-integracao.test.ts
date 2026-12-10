import {describe,it,expect} from "vitest";
import {readFileSync} from "node:fs";

/** Travar invariantes de segurança/versionamento da distribuição física. */
describe("LOB multi-local — contrato de persistência seguro",()=>{
  const router=readFileSync("server/routers.ts","utf8");
  const schema=readFileSync("drizzle/schema.ts","utf8");
  const sql=readFileSync("drizzle/0021_lob_activity_locations.sql","utf8");
  const perm=readFileSync("scripts/sql/lob-supabase-permissions.sql","utf8");
  const versions=readFileSync("server/construction/plan-versions.ts","utf8");
  const purge=readFileSync("server/trash-retention.ts","utf8");
  const ui=readFileSync("client/src/components/VisualizacaoPlanejamento.tsx","utf8");
  it("usa endpoints autenticados, verificação de obra, de versão e limite de quantitativo",()=>{
    for(const op of ["listarDistribuicoesLob","salvarDistribuicaoLob","removerDistribuicaoLob"]){
      const part=router.split(op+": protectedProcedure")[1];
      expect(part).toBeDefined();
      expect(part?.split(".query(async")[0]||part?.split(".mutation(async")[0]).toContain("projectId");
    }
    const save=router.split("salvarDistribuicaoLob: protectedProcedure")[1]?.split("removerDistribuicaoLob:")[0]??"";
    expect(save).toContain("assertAccessibleProject");
    /**
     * 11/12/2026 — a versão deixou de ser exigida em `draft`/`proposed`.
     *
     * A regra de 07/12 é UMA VERSÃO SÓ: atividade, duração, peso, local e
     * dependência gravam na versão aprovada, com auditoria. A distribuição por
     * local era a ÚNICA porta que ainda pedia "crie uma versão nova" — e numa
     * obra aprovada (o estado normal da obra em execução) não havia como
     * declarar parcela por pavimento. Agora usa `ensureWritablePlanVersion`,
     * que reusa a versão existente.
     */
    expect(save).toContain("ensureWritablePlanVersion");
    expect(save).not.toContain('["draft","proposed"]');
    expect(save).toContain("activity.exemplo===1");
    expect(save).toContain("usado+qtdMil>total");
    expect(save).toContain("unitId:input.unitId");
    expect(save).toContain("productionUnits.name");
    expect(save).toContain('did[aá]tic');
    expect(save).toContain("Local didático não é uma frente física comprovada");
    expect(save).not.toContain("delete(lobActivityLocations)");
    expect(save).not.toContain("update(scheduleActivities)");
    expect(save).not.toContain("scheduleBaselines");
  });
  it("barra setor didatico antes de qualquer insert de parcela",()=>{
    const save=router.split("salvarDistribuicaoLob: protectedProcedure")[1]?.split("removerDistribuicaoLob:")[0]??"";
    const guard=save.indexOf('if(/did[aá]tic/i.test(unit.name))');
    const write=save.indexOf('await tx.insert(lobActivityLocations)');
    expect(guard).toBeGreaterThan(0);
    expect(write).toBeGreaterThan(guard);
    expect(save).toContain('if(!unit)throw forbidden("Local físico não pertence à obra.")');
    expect(save).toContain("ensureWritablePlanVersion(input.projectId, ctx.user.id");
  });
  it("mantém a distribuição em cada fork e apaga ao eliminar a obra",()=>{
    expect(versions).toContain("parcelasBase");
    expect(versions).toContain("activityIdMap.get(parcela.activityId)");
    expect(purge).toContain('DELETE FROM "lob_activity_locations"');
  });
  it("migração exclusiva do backend, sem acesso da Data API anônima",()=>{
    expect(perm).toContain("ENABLE ROW LEVEL SECURITY");
    expect(perm).toContain("TO arquimedes_app");
    expect(perm).toContain("FROM anon,authenticated,PUBLIC");
    expect(sql).toContain("lob_activity_locations_unique_idx");
    expect(schema).toContain("export const lobActivityLocations");
  });
  it("a LOB consulta e edita as parcelas e preserva o Gantt",()=>{
    expect(ui).toContain("trpc.planning.listarDistribuicoesLob.useQuery");
    expect(ui).toContain("<LobDistribuicaoPainel");
    expect(ui).toContain("view === \"gantt\"");
  });
});
