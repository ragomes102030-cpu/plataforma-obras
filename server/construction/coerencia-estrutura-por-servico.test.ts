import { describe, expect, it } from "vitest";
import { validarCoerenciaEngenharia, type AtividadeParaCoerencia } from "./coerencia-engenharia";

/**
 * Teste ao vivo de 07/12/2026 (obra 49, galpão térreo): a coerência avisava
 * "a superestrutura não está decomposta por nível" apontando para o código 1.4 —
 * que nessa EAP é "Vedações em alvenaria", não estrutura. A regra identificava a
 * superestrutura pela POSIÇÃO na árvore (1.4), que só é estrutura no template
 * genérico de edificação.
 */
const obra = {
  id: 1,
  code: "COER-1",
  name: "Galpão",
  tipoDeObra: "edificio",
  pavimentos: null,
  areaM2: 480,
} as unknown as Parameters<typeof validarCoerenciaEngenharia>[0]["obra"];

describe("regra do ciclo de pavimento identifica estrutura pelo serviço", () => {
  it("vedações no código 1.4 não são tratadas como superestrutura", () => {
    const atividades: AtividadeParaCoerencia[] = [
      { id: 1, wbsCode: "1.4", name: "Vedações em alvenaria", durationDays: 22, unit: "m2" },
      { id: 2, wbsCode: "1.6", name: "Acabamentos e componentes internos", durationDays: 80, unit: "m2" },
    ];
    const resultado = validarCoerenciaEngenharia({ obra, itens: [], composicoes: [], atividades });
    expect(resultado.issues.map(i => i.code)).not.toContain("eng_estrutura_sem_ciclo_pavimento");
  });

  it("estrutura continua sendo cobrada quando existe e não tem nível", () => {
    const atividades: AtividadeParaCoerencia[] = [
      { id: 1, wbsCode: "1.3", name: "Estrutura de concreto", durationDays: 30, unit: "m3" },
    ];
    const resultado = validarCoerenciaEngenharia({ obra, itens: [], composicoes: [], atividades });
    const achado = resultado.issues.find(i => i.code === "eng_estrutura_sem_ciclo_pavimento");
    expect(achado).toBeDefined();
    expect(achado!.severity).toBe("warning");
  });
});
