import { describe, expect, it } from "vitest";
import { avaliarProntidaoObra, referenciaDoPlano } from "./obra-readiness";

/**
 * Regressão do teste ao vivo de 05/12 (obra 46): depois de aprovar a EAP e o
 * plano, corrigir um peso abriu a versão de trabalho v3 acima da v2 aprovada.
 * A prontidão lia o status do topo da pilha e o cartão voltava a dizer "EAP
 * aguardando aprovação" enquanto o Dashboard, na mesma tela, dizia "EAP
 * aprovada". Aprovação é da referência, não do topo.
 */
describe("referência aprovada do plano", () => {
  it("rascunho acima da aprovada não desfaz a aprovação da referência", () => {
    const referencia = referenciaDoPlano([
      { versionNumber: 1, status: "superseded" },
      { versionNumber: 2, status: "approved" },
      { versionNumber: 3, status: "draft" },
    ]);
    expect(referencia.aprovada).toBe(true);
    expect(referencia.versaoAprovada).toBe(2);
    expect(referencia.versaoDeTrabalho).toBe(3);
    expect(referencia.rascunhoMaisNovoQueAprovada).toBe(true);
  });

  it("obra sem versão aprovada continua não aprovada", () => {
    const referencia = referenciaDoPlano([{ versionNumber: 1, status: "draft" }]);
    expect(referencia.aprovada).toBe(false);
    expect(referencia.versaoAprovada).toBeNull();
    expect(referencia.rascunhoMaisNovoQueAprovada).toBe(false);
  });

  it("aprovar o topo da pilha não inventa rascunho pendente", () => {
    const referencia = referenciaDoPlano([
      { versionNumber: 1, status: "superseded" },
      { versionNumber: 2, status: "superseded" },
      { versionNumber: 3, status: "approved" },
    ]);
    expect(referencia.aprovada).toBe(true);
    expect(referencia.versaoAprovada).toBe(3);
    expect(referencia.rascunhoMaisNovoQueAprovada).toBe(false);
  });

  it("prontidão com escopo declarado e referência aprovada não acusa EAP pendente", () => {
    const referencia = referenciaDoPlano([
      { versionNumber: 2, status: "approved" },
      { versionNumber: 3, status: "draft" },
    ]);
    const resultado = avaliarProntidaoObra({
      inicioPlanejado: true,
      escopo: { declarado: true, validado: referencia.aprovada },
      eap: { existe: true, aprovada: referencia.aprovada, folhas: 7 },
    });
    expect(resultado.etapas.escopo.bloqueios).toHaveLength(0);
    expect(resultado.etapas.eap.bloqueios).toHaveLength(0);
    expect(resultado.etapas.escopo.estado).toBe("aprovado");
    expect(resultado.primeiraBarreira?.titulo).not.toBe("EAP aguardando aprovação");
  });
});
