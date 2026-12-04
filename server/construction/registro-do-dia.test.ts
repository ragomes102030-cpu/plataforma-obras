import { describe, expect, it } from "vitest";
import { planejarRegistroDoDia, type AtividadeDoDia, type RegistrarDiaInput } from "./registro-do-dia";

/**
 * REGISTRO DO DIA — duas perguntas, duas gravações.
 *
 * A rotina do mestre de obras grava produção e relato de prazo juntos. O que
 * estes testes protegem é o que o canteiro não pode perder:
 *   - quantidade sem unidade compatível não entra;
 *   - "em andamento" sem previsão não entra (senão a previsão de término mente);
 *   - "parado" sem motivo não entra (senão o PPC não tem causa);
 *   - data futura não entra por nenhum dos dois caminhos;
 *   - início e término reais vêm do que já está registrado, não do palpite.
 */

const atividade: AtividadeDoDia = { id: 10, versionId: 3, unidade: "m²", exemplo: 0, nome: "Alvenaria" };

const base = (extra: Partial<RegistrarDiaInput> = {}): RegistrarDiaInput => ({
  projectId: 1,
  activityId: 10,
  data: "2026-12-04",
  ...extra,
});

const hoje = "2026-12-04";

describe("registro do dia", () => {
  it("grava produção e relato na mesma ação", () => {
    const plano = planejarRegistroDoDia({
      input: base({ quantidade: 12, status: "em_andamento", previsaoTermino: "2026-12-11" }),
      atividade,
      hoje,
      inicioReal: null,
      ultimaProducao: null,
    });
    expect(plano.ok).toBe(true);
    if (!plano.ok) return;
    expect(plano.lancamento).toMatchObject({ quantity: 12, measurementUnit: "m²", productionDate: "2026-12-04" });
    expect(plano.relato).toMatchObject({
      status: "em_andamento",
      actualStartDate: "2026-12-04",
      forecastFinishDate: "2026-12-11",
    });
  });

  it("aceita só o relato, sem quantidade do dia", () => {
    const plano = planejarRegistroDoDia({
      input: base({ status: "bloqueada", motivoBloqueio: "Falta material" }),
      atividade,
      hoje,
      inicioReal: "2026-11-20",
      ultimaProducao: "2026-11-27",
    });
    expect(plano.ok).toBe(true);
    if (!plano.ok) return;
    expect(plano.lancamento).toBeNull();
    expect(plano.relato).toMatchObject({ status: "bloqueada", actualStartDate: "2026-11-20", blockerReason: "Falta material" });
  });

  it("mantém o início real que já existe e fecha o término com a última produção", () => {
    const plano = planejarRegistroDoDia({
      input: base({ status: "concluida" }),
      atividade,
      hoje,
      inicioReal: "2026-11-02",
      ultimaProducao: "2026-12-03",
    });
    expect(plano.ok).toBe(true);
    if (!plano.ok) return;
    expect(plano.relato).toMatchObject({ status: "concluida", actualStartDate: "2026-11-02", actualFinishDate: "2026-12-03" });
  });

  it("recusa data futura e registro vazio", () => {
    const futuro = planejarRegistroDoDia({
      input: base({ data: "2026-12-10", quantidade: 5 }),
      atividade, hoje, inicioReal: null, ultimaProducao: null,
    });
    expect(futuro).toEqual({ ok: false, erro: expect.stringContaining("futuro") });

    const vazio = planejarRegistroDoDia({ input: base(), atividade, hoje, inicioReal: null, ultimaProducao: null });
    expect(vazio).toEqual({ ok: false, erro: expect.stringContaining("um dos dois") });
  });

  it("recusa unidade incompatível com a da atividade", () => {
    const plano = planejarRegistroDoDia({
      input: base({ quantidade: 3, unidade: "un" }),
      atividade, hoje, inicioReal: null, ultimaProducao: null,
    });
    expect(plano.ok).toBe(false);
    if (plano.ok) return;
    expect(plano.erro).toContain("un");
  });

  it("exige previsão para em andamento e motivo para bloqueio", () => {
    const semPrevisao = planejarRegistroDoDia({
      input: base({ status: "em_andamento" }), atividade, hoje, inicioReal: null, ultimaProducao: null,
    });
    expect(semPrevisao).toEqual({ ok: false, erro: expect.stringContaining("previsão") });

    const semMotivo = planejarRegistroDoDia({
      input: base({ status: "bloqueada" }), atividade, hoje, inicioReal: "2026-11-20", ultimaProducao: null,
    });
    expect(semMotivo).toEqual({ ok: false, erro: expect.stringContaining("motivo") });
  });

  it("aceita bloqueio ANTES do início, mas exige início para em andamento", () => {
    // Material que não chegou trava a semana mesmo com o serviço sem começar:
    // exigir início real aqui esconderia justamente a parada que importa.
    const bloqueioAntes = planejarRegistroDoDia({
      input: base({ status: "bloqueada", motivoBloqueio: "Falta material" }),
      atividade, hoje, inicioReal: null, ultimaProducao: null,
    });
    expect(bloqueioAntes.ok).toBe(true);
    if (!bloqueioAntes.ok) return;
    expect(bloqueioAntes.relato).toMatchObject({ status: "bloqueada", actualStartDate: null });

    const emAndamentoSemInicio = planejarRegistroDoDia({
      input: base({ status: "em_andamento", previsaoTermino: "2026-12-11" }),
      atividade, hoje, inicioReal: null, ultimaProducao: null,
    });
    // Sem produção anterior, o próprio dia vira o início real.
    expect(emAndamentoSemInicio.ok).toBe(true);
  });
});
