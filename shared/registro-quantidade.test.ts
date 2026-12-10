import { describe, expect, it } from "vitest";
import { saldoDoServico, servicoEsgotado, validarQuantidadeDoDia } from "./registro-quantidade";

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

/**
 * A lista do dia oferecia serviço já medido por completo e a recusa só aparecia
 * no envio. `servicoEsgotado` é a mesma régua da validação, aplicada ANTES.
 */
describe("saldo do serviço para a lista do dia", () => {
  it("reconhece serviço medido por completo", () => {
    expect(servicoEsgotado({ planejada: 120, executada: 120 })).toBe(true);
    // Arredondamento de medição não deixa 0,004 pendente para sempre.
    expect(servicoEsgotado({ planejada: 1, executada: 0.995 })).toBe(true);
  });

  it("não chama de esgotado quem ainda tem saldo", () => {
    expect(servicoEsgotado({ planejada: 120, executada: 60 })).toBe(false);
    expect(saldoDoServico({ planejada: 120, executada: 60 })).toBe(60);
  });

  it("nunca devolve saldo negativo", () => {
    expect(saldoDoServico({ planejada: 120, executada: 999 })).toBe(0);
  });

  it("sem planejado não afirma nada — nem esgotado, nem disponível", () => {
    expect(servicoEsgotado({ planejada: null, executada: 10 })).toBe(false);
    expect(saldoDoServico({ planejada: null, executada: 10 })).toBeNull();
    expect(saldoDoServico({ planejada: 0, executada: 0 })).toBeNull();
  });
});
