import { z } from "zod";
import { validarAtualizacaoDePrazo, type ActivityScheduleStatus } from "../../shared/activity-schedule-update";
import { unitsCompatible } from "../../shared/price-sources/reconciliation";

/**
 * REGISTRO DO DIA — a rotina do mestre de obras em duas perguntas.
 *
 * "Quanto executou?" e "como está o serviço?" sempre foram duas telas: produção
 * em `production.createEntry`, relato de prazo em
 * `planning.registerActivityScheduleUpdate`. No canteiro isso vira duas visitas
 * ao sistema, e o relato — que é o que alimenta previsão de término e PPC — é o
 * primeiro a ser esquecido.
 *
 * Aqui as duas coisas entram juntas, com as mesmas regras de antes:
 *   - quantidade > 0 grava apontamento confirmado (quem mede é o mestre);
 *   - o estado do serviço grava o relato de prazo, com início e término real
 *     preenchidos a partir do que já está registrado;
 *   - data futura é recusada nos dois caminhos;
 *   - nada é inventado: "em andamento" exige previsão, "parado" exige motivo.
 *
 * A validação é pura e recebe o que já existe no banco (início real, última
 * produção), para poder ser testada sem servidor.
 */

export const STATUS_DO_DIA = ["nao_iniciada", "em_andamento", "concluida", "bloqueada"] as const;
export type StatusDoDia = (typeof STATUS_DO_DIA)[number];

export const registrarDiaInput = z.object({
  projectId: z.number().int().positive(),
  activityId: z.number().int().positive(),
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Data no formato AAAA-MM-DD."),
  quantidade: z.number().positive().max(999999).nullable().optional(),
  unidade: z.string().trim().min(1).max(32).nullable().optional(),
  status: z.enum(STATUS_DO_DIA).nullable().optional(),
  previsaoTermino: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Previsão no formato AAAA-MM-DD.").nullable().optional(),
  duracaoRestanteDias: z.number().int().positive().max(3650).nullable().optional(),
  motivoBloqueio: z.string().trim().max(2000).nullable().optional(),
  observacao: z.string().trim().max(2000).nullable().optional(),
  /**
   * EQUIPE QUE EXECUTOU (10/12/2026).
   *
   * O registro do dia respondia "quanto" e "como está" — nunca "quem fez".
   * Sem isso não existe produtividade por equipe, não existe fechar pacote com
   * os funcionários e não existe saber qual equipe liberar para outra frente.
   * A coluna `production_entries.teamId` já existia; faltava a porta.
   */
  equipeId: z.number().int().positive().nullable().optional(),
  /**
   * Idempotência (17/12/2026). O cliente gera a chave antes de enviar e a
   * reaproveita em retry. Se o servidor já gravou a mesma chave, retorna o
   * resultado em vez de criar um segundo dia.
   */
  operationId: z.string().trim().min(8).max(128).optional(),
});

export type RegistrarDiaInput = z.infer<typeof registrarDiaInput>;

export type AtividadeDoDia = {
  id: number;
  versionId: number | null;
  unidade: string | null;
  exemplo: number;
  nome: string;
};

export type LancamentoDoDia = {
  productionDate: string;
  quantity: number;
  measurementUnit: string;
  notes: string | null;
  exemplo: number;
  /** Equipe que executou o serviço no dia (opcional, mas é o que permite medir por equipe). */
  equipeId: number | null;
};

export type RelatoDoDia = {
  status: ActivityScheduleStatus;
  positionDate: string;
  actualStartDate: string | null;
  actualFinishDate: string | null;
  remainingDurationDays: number | null;
  forecastFinishDate: string | null;
  blockerReason: string | null;
  note: string | null;
};

export type PlanoDoDia =
  | { ok: false; erro: string }
  | { ok: true; lancamento: LancamentoDoDia | null; relato: RelatoDoDia | null };

/**
 * Assinatura do conteúdo de um registro do dia (17/12/2026).
 *
 * A operationId é a chave de idempotência; a assinatura garante que a mesma
 * chave não possa ser reusada com outro conteúdo. Sem isso, um retry com campo
 * alterado poderia devolver o registro antigo como se fosse o novo.
 */
export function assinaturaRegistroDoDia(input: RegistrarDiaInput): string {
  return JSON.stringify({
    projectId: input.projectId,
    activityId: input.activityId,
    data: input.data,
    quantidade: input.quantidade ?? null,
    unidade: input.unidade ?? null,
    status: input.status ?? null,
    previsaoTermino: input.previsaoTermino ?? null,
    duracaoRestanteDias: input.duracaoRestanteDias ?? null,
    motivoBloqueio: input.motivoBloqueio ?? null,
    observacao: input.observacao ?? null,
    equipeId: input.equipeId ?? null,
  });
}

/**
 * Monta os dois registros do dia. `inicioReal` é o primeiro dia com produção
 * confirmada e `ultimaProducao` o último — os dois vêm do banco.
 */
export function planejarRegistroDoDia(args: {
  input: RegistrarDiaInput;
  atividade: AtividadeDoDia;
  hoje: string;
  inicioReal: string | null;
  ultimaProducao: string | null;
}): PlanoDoDia {
  const { input, atividade, hoje } = args;

  if (input.data > hoje) {
    return { ok: false, erro: "A data está no futuro. Produção e relato registram o que já aconteceu." };
  }

  const quantidade = input.quantidade ?? null;
  const temQuantidade = quantidade != null && quantidade > 0;
  if (!temQuantidade && !input.status) {
    return { ok: false, erro: "Informe quanto executou ou como o serviço está: um dos dois é obrigatório." };
  }

  let lancamento: LancamentoDoDia | null = null;
  if (temQuantidade) {
    const unidade = (input.unidade ?? atividade.unidade ?? "").trim();
    if (!unidade) {
      return { ok: false, erro: "A atividade está sem unidade de medida; informe a unidade do apontamento." };
    }
    if (atividade.unidade && !unitsCompatible(unidade, atividade.unidade)) {
      return {
        ok: false,
        erro: `A unidade do apontamento (${unidade}) não é compatível com a unidade da atividade (${atividade.unidade}).`,
      };
    }
    lancamento = {
      productionDate: input.data,
      quantity: Number(quantidade),
      measurementUnit: unidade,
      notes: input.observacao ?? null,
      exemplo: Number(atividade.exemplo ?? 0) === 1 ? 1 : 0,
      equipeId: input.equipeId ?? null,
    };
  }

  let relato: RelatoDoDia | null = null;
  if (input.status) {
    const status = input.status;
    // Início real: o que já existe no banco manda; o dia de hoje só vale como
    // início quando o serviço começou agora e não há produção anterior.
    const inicioReal = status === "nao_iniciada"
      ? null
      : args.inicioReal ?? (status === "bloqueada" ? null : input.data);
    const actualFinishDate = status === "concluida"
      ? args.ultimaProducao ?? (temQuantidade ? input.data : null)
      : null;
    const remainingDurationDays = status === "em_andamento" ? input.duracaoRestanteDias ?? null : null;
    const forecastFinishDate = status === "em_andamento" ? input.previsaoTermino ?? null : null;
    const blockerReason = status === "bloqueada" ? input.motivoBloqueio?.trim() ?? null : null;

    // Bloqueio pode ser ANTES do início (material não chegou, frente não
    // liberada): exigir início real ali impediria o mestre de registrar a parada
    // que trava a semana. Em andamento e concluída, sim: esses estados afirmam
    // que o serviço começou.
    const exigeInicio = status === "em_andamento" || status === "concluida";
    if (exigeInicio && !inicioReal) {
      return {
        ok: false,
        erro: "Serviço já começou? Informe a data de início real para registrar o estado deste serviço.",
      };
    }
    if (status === "concluida" && !actualFinishDate) {
      return { ok: false, erro: "Para concluir, registre a quantidade executada do dia ou o término real." };
    }

    const candidato = {
      positionDate: input.data,
      status,
      actualStartDate: inicioReal,
      actualFinishDate,
      remainingDurationDays,
      forecastFinishDate,
      blockerReason,
    };
    const erro = validarAtualizacaoDePrazo(candidato);
    if (erro) return { ok: false, erro };

    relato = { ...candidato, note: input.observacao ?? null };
  }

  return { ok: true, lancamento, relato };
}
