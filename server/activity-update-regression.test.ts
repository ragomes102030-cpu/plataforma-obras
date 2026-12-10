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
    // A unidade passou de `<input type="text">` para o seletor fechado
    // (11/12/2026): digitar símbolo à mão fazia "vb" ser o que sobrava para
    // quem não sabia a unidade, e serviço de concreto ficou medido em verba.
    expect(painel).toContain("SeletorDeUnidade");
    expect(painel).toContain("rotulo={`Unidade de ${activity.name}`}");
    // O seletor grava no onChange: `setEdicoes` é assíncrono, então o valor
    // precisa chegar EXPLÍCITO em `salvarEdicao` — ler o estado gravava o valor
    // anterior e a escolha de unidade não pegava (achado na prova ao vivo).
    expect(painel).toContain('aoConfirmar={valor => salvarEdicao(activity.id, "unidade", valor)}');
    expect(painel).toContain("const salvarEdicao = (activityId: number, campo: CampoEditavel, valor?: string)");
    expect(painel).not.toContain('type="text"\n                    value={valorEdicao(activity, "unidade")}');
    expect(painel).toContain('onBlur={() => salvarEdicao(activity.id, "duracao")}');
  });

  it("a unidade é escolha, não digitação — em todas as telas que a definem", () => {
    const seletor = readFileSync("client/src/components/SeletorDeUnidade.tsx", "utf-8");
    const grade = readFileSync("client/src/components/GradeCronograma.tsx", "utf-8");
    const lancamentos = readFileSync("client/src/components/ListaLancamentosProducao.tsx", "utf-8");
    const vocabulario = readFileSync("shared/unidade-do-plano.ts", "utf-8");

    // O seletor lê a lista do vocabulário do servidor — não uma cópia local.
    expect(seletor).toContain("OPCOES_DE_UNIDADE");
    expect(seletor).toContain("unidadeMedeQuantidadeFisica");
    expect(vocabulario).toContain("export const OPCOES_DE_UNIDADE");
    // Verba e conjunto avisam que não medem quantidade física.
    expect(seletor).toContain("Não mede quantidade física");

    // Grade do cronograma (coluna I) e correção do livro-razão usam o seletor.
    expect(grade).toContain('campo: "unidade", tipo: "unidade"');
    expect(grade).toContain("<SeletorDeUnidade");
    expect(lancamentos).toContain("<SeletorDeUnidade");
    expect(lancamentos).not.toContain('aria-label="Unidade registrada"\n                            value={unidadeEdicao}');
  });
});
