import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const router = readFileSync("server/routers.ts", "utf-8");
const painel = readFileSync("client/src/components/PainelPlanejamento.tsx", "utf-8");

describe("activity editing regression contract", () => {
  it("keeps the activity update mutation auditable and CPM-safe", () => {
    const start = router.indexOf("atualizarAtividade: protectedProcedure");
    const end = router.indexOf("control: protectedProcedure", start);
    const block = router.slice(start, end);

    // A ação de auditoria continua "activity_updated" na edição comum; quando a
    // gravação cai na versão aprovada ela é marcada
    // "activity_updated_in_approved_version" — as duas formas estão no bloco.
    expect(block).toContain('"activity_updated"');
    expect(block).toContain("activity_updated_in_approved_version");
    expect(block).toContain("motivoDaDecisao");
    expect(block).toContain("cpmInvalidated");
    expect(block).toContain("cpmCalculatedAt: null");
    expect(block).toContain("wbsNodeId: activity.wbsNodeId");
    expect(block).toContain("eapRef: activity.eapRef");
    expect(block).toContain("planVersionId: activity.versionId");
  });

  it("recalculates duration when quantity changes against an existing productivity", () => {
    const start = router.indexOf("atualizarAtividade: protectedProcedure");
    const end = router.indexOf("control: protectedProcedure", start);
    const block = router.slice(start, end);

    const quantityStart = block.indexOf('if (input.campo === "quantidade")');
    const productivityStart = block.indexOf('if (input.campo === "produtividade")', quantityStart);
    const quantityBranch = block.slice(quantityStart, productivityStart);
    expect(quantityBranch).toContain("activity.productivity");
    expect(quantityBranch).toContain("resolveActivityDuration");
    expect(block).toContain("quantityChangedDuration");
    expect(block).toMatch(/invalidatesCpm\s*=\s*\[[^\]]*\]\.includes\(input\.campo\)\s*\|\|\s*quantityChangedDuration/);
  });

  it("keeps existing activities editable in the real activities page", () => {
    expect(painel).toContain("atualizarAtividade.useMutation");
    expect(painel).toContain('aria-label={"Duração de " + activity.name}');
    expect(painel).toContain('aria-label={"Quantidade de " + activity.name}');
    expect(painel).toContain('aria-label={"Produtividade de " + activity.name}');
    expect(painel).toContain('aria-label={"Unidade de " + activity.name}');
    expect(painel).toContain('onBlur={() => salvarEdicao(activity.id, "duracao")}');
  });
});
