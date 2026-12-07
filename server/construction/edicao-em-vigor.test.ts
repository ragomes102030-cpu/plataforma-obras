import { describe, expect, it } from "vitest";
import {
  CAMPOS_DE_COMPROMISSO,
  CAMPOS_DE_MEDICAO,
  decidirEdicaoDaAtividade,
  type CampoDeAtividade,
} from "./edicao-em-vigor";

/**
 * REGRA DEFINITIVA (Ramon, 07/12/2026): UMA VERSÃO SÓ.
 *
 * "Quero uma versão em vigor, e se estiver errado, continuar corrigindo essa
 * mesma versão, com registro do que mudou, sem criar v2, v3, v4 por cada
 * correção. Versão nova só quando eu aprovar uma baseline nova."
 *
 * O ciclo antigo era: reabrir (duplica a EAP com ids novos) → editar na versão de
 * trabalho → aprovar de novo → capturar nova baseline. Quatro etapas para trocar
 * "m²" por "un", e a versão aparecendo sozinha a cada correção.
 *
 * Nenhum campo, em nenhum status, abre versão. O que existe é: onde gravar
 * (sempre a versão em vigor) e o que avisar.
 */
describe("onde a edição da atividade cai", () => {
  const decidir = (
    campo: CampoDeAtividade,
    statusDaVersao: "draft" | "proposed" | "approved" | "superseded",
    temProducaoConfirmada = false,
  ) => decidirEdicaoDaAtividade({ campo, statusDaVersao, temProducaoConfirmada, versaoEmVigor: 1 });

  it("nenhum campo cria versão: toda edição de atividade aprovada está em vigor", () => {
    const todosCampos: CampoDeAtividade[] = [
      ...CAMPOS_DE_MEDICAO,
      ...CAMPOS_DE_COMPROMISSO,
      "atividade",
      "frente",
      "pavimento",
    ];
    for (const campo of todosCampos) {
      expect(decidir(campo, "approved").destino, campo).toBe("em_vigor");
      expect(decidir(campo, "approved", true).destino, `${campo} com produção`).toBe("em_vigor");
    }
  });

  it("unidade, quantidade, duração e produtividade corrigem na versão em vigor", () => {
    for (const campo of ["unidade", "quantidade", "duracao", "produtividade"] as const) {
      const decisao = decidir(campo, "approved");
      expect(decisao.destino).toBe("em_vigor");
      expect(decisao.resumo).toContain("v1");
      expect(decisao.alteraReferenciaDaBaseline).toBe(false);
    }
  });

  it("início declarado e marco corrigem na mesma versão e avisam que a baseline diverge", () => {
    for (const campo of CAMPOS_DE_COMPROMISSO) {
      const decisao = decidir(campo, "approved");
      expect(decisao.destino).toBe("em_vigor");
      expect(decisao.alteraReferenciaDaBaseline).toBe(true);
      expect(decisao.motivo).toMatch(/baseline/i);
    }
  });

  it("com produção confirmada, a correção continua na mesma versão e o aviso aparece", () => {
    for (const campo of CAMPOS_DE_MEDICAO) {
      const decisao = decidir(campo, "approved", true);
      expect(decisao.destino, campo).toBe("em_vigor");
      expect(decisao.avisoDeProducaoConfirmada, campo).toBe(true);
      expect(decisao.motivo).toMatch(/produção confirmada/i);
      // A produção é religada pelo CÓDIGO da EAP; nada de duplicar o plano.
      expect(decisao.motivo).toMatch(/código da EAP/i);
    }
  });

  it("versão em elaboração recebe tudo direto", () => {
    for (const campo of [...CAMPOS_DE_MEDICAO, ...CAMPOS_DE_COMPROMISSO, "atividade"] as const) {
      expect(decidir(campo, "draft").destino).toBe("em_vigor");
      expect(decidir(campo, "proposed").destino).toBe("em_vigor");
    }
  });

  it("linha de versão histórica é reencontrada na versão em vigor (rota, não criação)", () => {
    const decisao = decidir("quantidade", "superseded");
    expect(decisao.destino).toBe("versao_vigente");
    expect(decisao.motivo).toMatch(/histórica/i);
    expect(decisao.motivo).toMatch(/Nenhuma versão nova/i);
  });

  it("toda decisão diz em qual versão a mudança cai", () => {
    for (const campo of ["unidade", "inicio", "atividade", "peso_fisico"] as const) {
      for (const status of ["draft", "approved", "superseded"] as const) {
        const decisao = decidir(campo, status);
        expect(decisao.motivo.length).toBeGreaterThan(20);
        expect(decisao.resumo).toContain("v1");
      }
    }
  });
});
