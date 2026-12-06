import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const routers = readFileSync(resolve("server/routers.ts"), "utf8");
const orchestrator = readFileSync(resolve("server/orchestrator.ts"), "utf8");

describe("Fase da atividade — nó-pai na EAP (regra do #6)", () => {
  it("criarAtividadeDaFolha usa o nó-pai, não \"Execução\" fixo", () => {
    expect(routers).toContain("nomeDaFasePai(nosDaVersao, writableNode)");
    expect(routers).toContain("const faseDaAtividade = nomeDaFasePai(nosDaVersao, writableNode) ?? writableNode.name;");
    expect(routers).toContain("phase: faseDaAtividade,");
    expect(routers).not.toContain('phase: "Execução"');
  });

  it("createLocalAgentActivity usa o nó-pai, não o prefixo do código EAP", () => {
    expect(orchestrator).toContain('import { nomeDaFasePai, resolveActivityDuration } from "./construction/activity-planning";');
    expect(orchestrator).toContain("nomeDaFasePai(nosDaVersao, writableNode)");
    expect(orchestrator).toContain("const faseDaAtividade = nomeDaFasePai(nosDaVersao, writableNode) ?? writableNode.name;");
    expect(orchestrator).toContain("phase: faseDaAtividade,");
    expect(orchestrator).not.toContain('eapRef.split(".").slice(0, 2).join(".")');
  });
});
