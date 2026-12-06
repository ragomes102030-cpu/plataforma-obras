import { describe, expect, it } from "vitest";
import {
  CAMPOS_DE_COMPROMISSO,
  CAMPOS_DE_MEDICAO,
  decidirEdicaoDaAtividade,
  type CampoDeAtividade,
} from "./edicao-em-vigor";

/**
 * O RAMON NÃO QUER CRIAR VERSÃO PARA CORRIGIR "m²" PARA "un".
 *
 * O ciclo antigo era: reabrir (duplica a EAP com ids novos) → editar na versão de
 * trabalho → aprovar de novo → capturar nova baseline. Quatro etapas para um dado
 * básico, e a medição já lançada ficava órfã no meio do caminho.
 */
describe("onde a edição da atividade cai", () => {
  const decidir = (campo: CampoDeAtividade, statusDaVersao: "draft" | "proposed" | "approved" | "superseded", temProducaoConfirmada = false) =>
    decidirEdicaoDaAtividade({ campo, statusDaVersao, temProducaoConfirmada });

  it("unidade, quantidade, duração e produtividade corrigem na versão aprovada", () => {
    for (const campo of ["unidade", "quantidade", "duracao", "produtividade"] as const) {
      expect(decidir(campo, "approved").destino).toBe("em_vigor");
    }
    expect(CAMPOS_DE_MEDICAO).toEqual(expect.arrayContaining(["unidade", "quantidade", "duracao", "produtividade"]));
  });

  it("nome, frente e local não criam versão em nenhuma situação", () => {
    for (const campo of ["atividade", "frente", "pavimento"] as const) {
      expect(decidir(campo, "approved", true).destino).toBe("em_vigor");
    }
  });

  it("início declarado e marco abrem versão de trabalho, porque são prazo/estrutura", () => {
    for (const campo of CAMPOS_DE_COMPROMISSO) {
      expect(decidir(campo, "approved").destino).toBe("versao_de_trabalho");
    }
  });

  it("com produção confirmada, mudar base de medição abre versão em vez de reescrever o realizado", () => {
    for (const campo of CAMPOS_DE_MEDICAO) {
      expect(decidir(campo, "approved", true).destino).toBe("versao_de_trabalho");
      expect(decidir(campo, "approved", true).motivo).toMatch(/produção confirmada/i);
    }
  });

  it("versão de trabalho aberta recebe tudo direto, sem criar outra versão", () => {
    for (const campo of [...CAMPOS_DE_MEDICAO, ...CAMPOS_DE_COMPROMISSO, "atividade"] as const) {
      expect(decidir(campo, "draft").destino).toBe("em_vigor");
      expect(decidir(campo, "proposed").destino).toBe("em_vigor");
    }
  });

  it("versão substituída manda a edição para a versão corrente", () => {
    expect(decidir("quantidade", "superseded").destino).toBe("versao_de_trabalho");
    expect(decidir("quantidade", "superseded").motivo).toMatch(/substituída/i);
  });

  it("toda decisão explica o motivo — a tela repete isso ao engenheiro", () => {
    for (const campo of ["unidade", "inicio", "atividade", "peso_fisico"] as const) {
      for (const status of ["draft", "approved", "superseded"] as const) {
        const decisao = decidir(campo, status);
        expect(decisao.motivo.length).toBeGreaterThan(20);
      }
    }
  });

  it("avisa antes de abrir versão quando há produção confirmada e traz resumo (Fase B #7)", () => {
    const comProducao = decidir("quantidade", "approved", true);
    expect(comProducao.destino).toBe("versao_de_trabalho");
    expect(comProducao.avisarAntesDeAbrirVersao).toBe(true);
    expect(comProducao.resumo.length).toBeGreaterThan(10);

    const compromisso = decidir("inicio", "approved", true);
    expect(compromisso.destino).toBe("versao_de_trabalho");
    expect(compromisso.avisarAntesDeAbrirVersao).toBe(true);
    expect(compromisso.resumo).toMatch(/aprovação/i);

    const semProducao = decidir("inicio", "approved");
    expect(semProducao.destino).toBe("versao_de_trabalho");
    expect(semProducao.avisarAntesDeAbrirVersao).toBe(false);

    const noLugar = decidir("unidade", "approved");
    expect(noLugar.destino).toBe("em_vigor");
    expect(noLugar.avisarAntesDeAbrirVersao).toBe(false);
    expect(noLugar.resumo.length).toBeGreaterThan(10);
  });
});
