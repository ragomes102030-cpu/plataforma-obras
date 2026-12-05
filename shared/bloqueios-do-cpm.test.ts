import { describe, expect, it } from "vitest";
import { bloqueioAntesDoCpm } from "./bloqueios-do-cpm";

/**
 * O CPM AVISA ANTES DO CLIQUE.
 *
 * O motor recusa calcular sem atividades com duração válida, sem o início
 * planejado da obra e sem rede. O que faltava era a tela dizer isso antes: o
 * botão ficava habilitado, o engenheiro clicava e recebia uma recusa — ou nada.
 */
describe("bloqueio antes do CPM", () => {
  const base = {
    totalAtividades: 5,
    atividadesComDuracaoValida: 5,
    inicioDefinido: true,
    totalDependencias: 4,
  };

  it("sem atividades, pede atividades primeiro", () => {
    expect(bloqueioAntesDoCpm({ ...base, totalAtividades: 0, atividadesComDuracaoValida: 0, totalDependencias: 0 }))
      .toMatch(/Crie atividades/i);
  });

  it("com duração inválida, diz quantas faltam", () => {
    expect(bloqueioAntesDoCpm({ ...base, atividadesComDuracaoValida: 3 })).toMatch(/2 atividade\(s\)/);
  });

  it("sem início planejado, explica o dia zero e manda para a aba ESCOPO", () => {
    const mensagem = bloqueioAntesDoCpm({ ...base, inicioDefinido: false });
    expect(mensagem).toMatch(/início planejado da obra/i);
    expect(mensagem).toMatch(/ESCOPO/);
    expect(mensagem).toMatch(/dia zero/i);
  });

  it("com uma atividade só, não exige rede", () => {
    expect(bloqueioAntesDoCpm({ ...base, totalAtividades: 1, atividadesComDuracaoValida: 1, totalDependencias: 0 })).toBeNull();
  });

  it("com várias atividades e nenhum vínculo, pede a rede", () => {
    expect(bloqueioAntesDoCpm({ ...base, totalDependencias: 0 })).toMatch(/não possui dependências/i);
  });

  it("o início planejado vem antes da rede: sem dia zero não há o que calcular", () => {
    const mensagem = bloqueioAntesDoCpm({ ...base, inicioDefinido: false, totalDependencias: 0 });
    expect(mensagem).toMatch(/início planejado/i);
  });

  it("com tudo pronto, não bloqueia", () => {
    expect(bloqueioAntesDoCpm(base)).toBeNull();
  });
});
