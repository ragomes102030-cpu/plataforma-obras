import { describe, expect, it } from "vitest";
import { validarQuantidadeDoDia } from "./registro-quantidade";

/**
 * Simulação de medições de 07/12/2026 (obra 51): 999 m² lançados numa atividade
 * de 120 m² já concluída foram ACEITOS, e o cronograma passou a mostrar 1.119,5 m²
 * executados. O dado ficou errado mesmo com a tela travando em 100%.
 */
describe("quantidade do dia contra o restante do serviço", () => {
  it("aceita quantidade dentro do restante", () => {
    expect(validarQuantidadeDoDia({ quantidade: 40, planejada: 120, executada: 60 })).toBeNull();
  });

  it("aceita fechar o serviço exatamente no planejado", () => {
    expect(validarQuantidadeDoDia({ quantidade: 60, planejada: 120, executada: 60 })).toBeNull();
  });

  it("recusa passar do restante e diz quanto falta", () => {
    const erro = validarQuantidadeDoDia({ quantidade: 999, planejada: 120, executada: 120 });
    expect(erro).toContain("passa do que falta");
    expect(erro).toContain("0,00 de 120,00 planejados");
    expect(erro).toContain("120,00 já executados");
  });

  it("tolerância cobre arredondamento de medição", () => {
    expect(validarQuantidadeDoDia({ quantidade: 60.005, planejada: 120, executada: 60 })).toBeNull();
  });

  it("sem planejado não julga (a falta de quantitativo é tratada na atividade)", () => {
    expect(validarQuantidadeDoDia({ quantidade: 999, planejada: null, executada: 0 })).toBeNull();
    expect(validarQuantidadeDoDia({ quantidade: 999, planejada: 0, executada: 0 })).toBeNull();
  });

  it("sem quantidade (só relato de prazo) não há o que validar", () => {
    expect(validarQuantidadeDoDia({ quantidade: null, planejada: 120, executada: 0 })).toBeNull();
  });
});
