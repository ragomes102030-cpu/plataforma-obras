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

  it("estrutura sem nível em obra TÉRREA não vira achado — só declaração de alcance", () => {
    const atividades: AtividadeParaCoerencia[] = [
      { id: 1, wbsCode: "1.3", name: "Estrutura de concreto", durationDays: 30, unit: "m3", pavimento: null },
    ];
    const resultado = validarCoerenciaEngenharia({ obra, itens: [], composicoes: [], atividades });
    // Obra sem número de pavimentos declarado (galpão/casa térrea): não existe
    // ciclo de pavimento a decompor. O aviso antigo aparecia em TODA verificação
    // e ensinava a ignorar a lista.
    expect(resultado.issues.map(i => i.code)).not.toContain("eng_estrutura_sem_ciclo_pavimento");
    const alcance = resultado.resumo.cobertura.find(c => c.regra.startsWith("8."));
    expect(alcance?.motivo).toContain("nao ha ciclo a comparar");
  });

  it("obra que DECLARA vários pavimentos continua sendo cobrada, e agora como error", () => {
    const obraComPavimentos = { ...obra, pavimentos: 6 } as typeof obra;
    const atividades: AtividadeParaCoerencia[] = [
      { id: 1, wbsCode: "1.3", name: "Estrutura de concreto", durationDays: 34, unit: "m3", pavimento: null },
    ];
    const resultado = validarCoerenciaEngenharia({ obra: obraComPavimentos, itens: [], composicoes: [], atividades });
    const achado = resultado.issues.find(i => i.code === "eng_estrutura_sem_ciclo_pavimento");
    expect(achado).toBeDefined();
    expect(achado!.severity).toBe("error");
    expect(achado!.message).toContain("6 pavimentos");
    expect(achado!.message).toContain("nem pelo local da atividade");
  });

  it("estrutura separada por LOCAL (pavimento) não é acusada de não decomposta", () => {
    const atividades: AtividadeParaCoerencia[] = [
      { id: 1, wbsCode: "1.3.1", name: "Estrutura de concreto", durationDays: 30, unit: "m3", pavimento: "Térreo" },
      { id: 2, wbsCode: "1.3.2", name: "Estrutura de concreto", durationDays: 30, unit: "m3", pavimento: "Pavimento 1" },
    ];
    const resultado = validarCoerenciaEngenharia({ obra, itens: [], composicoes: [], atividades });
    expect(resultado.issues.map(i => i.code)).not.toContain("eng_estrutura_sem_ciclo_pavimento");
    const alcance = resultado.resumo.cobertura.find(c => c.regra.startsWith("8."));
    expect(alcance?.motivo).toContain("local da atividade");
  });
});
