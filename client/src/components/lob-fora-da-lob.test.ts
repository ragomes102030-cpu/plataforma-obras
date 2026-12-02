import { describe, expect, it } from "vitest";
import { atividadesForaDaEscadinhaLob } from "./linha-balanco-modelo";

/**
 * "Fora da LOB" não é "sem localização".
 *
 * Regressão do teste ao vivo (obra 28): mobilização, administração, testes,
 * correção de pendências e documentação foram classificadas como fora da LOB,
 * com justificativa registrada — e a tela continuava listando as cinco como
 * "aguardando localização", pedindo local para serviço que não se repete.
 */

const linha = (activityId: number, extra: Record<string, unknown> = {}) => ({
  activityId,
  codigo: `1.1.${activityId}`,
  atividade: `Atividade ${activityId}`,
  frente: "Execução",
  pavimento: null,
  inicio: "2027-01-11",
  duracao: 3,
  quantidade: 10,
  unidade: "m2",
  executado: 0,
  ...extra,
});

// A LOB usa o término calculado pelo CPM, indexado pelo código da EAP.
const fins = { "1.1.1": "2027-01-13", "1.1.2": "2027-01-13", "1.1.3": "2027-01-13" };

describe("atividades fora da escadinha na Linha de Balanço", () => {
  it("separa serviço global de atividade pendente de local", () => {
    const grupos = atividadesForaDaEscadinhaLob(
      [
        linha(1, { lobApplicability: "fora_lob", lobApplicabilityReason: "Serviço de abrangência da obra inteira." }),
        linha(2),
      ],
      fins,
      [],
    );
    const global = grupos.find(g => g.chave === "fora-da-lob");
    const pendente = grupos.find(g => g.chave !== "fora-da-lob");
    expect(global?.pontos).toHaveLength(1);
    expect(global?.pontos[0]?.foraLob).toBe(true);
    expect(global?.pontos[0]?.motivoForaLob).toContain("abrangência");
    expect(global?.nome).toContain("fora da LOB");
    expect(pendente?.pontos[0]?.foraLob).toBeFalsy();
  });

  it("sem classificação, nada muda: segue agrupado pela frente", () => {
    const grupos = atividadesForaDaEscadinhaLob([linha(1), linha(2)], fins, []);
    expect(grupos).toHaveLength(1);
    expect(grupos[0]?.chave).toBe("execução");
    expect(grupos[0]?.pontos.every(p => !p.foraLob)).toBe(true);
  });
});
