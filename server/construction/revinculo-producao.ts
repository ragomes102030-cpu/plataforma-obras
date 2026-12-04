import { eq } from "drizzle-orm";
import { productionEntries, scheduleActivities } from "../../drizzle/schema";
import type { getDb } from "../db";
import { indexarAtividadesPorCodigo } from "../../shared/producao-vinculo";

/**
 * APONTAR A PRODUÇÃO PARA A VERSÃO DO PLANO QUE ACABOU DE SER APROVADA.
 *
 * O lançamento guarda `activityId`, e atividade é linha de UMA versão: ao abrir
 * a versão de trabalho (ou reimportar a EAP) as atividades nascem com ids novos
 * e todo lançamento antigo passa a apontar para o passado. As telas que somam
 * avanço **pelo código da EAP** seguem certas (o Controle mostrava 48,3%), mas
 * as que filtram **por id** perdem a produção inteira — a curva física dizia
 * "0 de 19 atividades têm produção confirmada" na mesma obra.
 *
 * A regra é a mesma da grade: o **código da EAP** é a identidade que sobrevive
 * à versão. Código repetido não é adivinhado — melhor deixar o lançamento
 * pendente e visível ("plano anterior") do que gravá-lo na atividade errada.
 *
 * Roda na aprovação da versão, e não na abertura: enquanto a versão é rascunho o
 * plano ainda pode ser descartado, e mover o histórico para um plano que ninguém
 * aprovou é reescrever a medição por conta própria.
 */
export type ResultadoRevinculoProducao = {
  /** Lançamentos que já estavam na versão corrente. */
  jaNaVersao: number;
  /** Lançamentos reescritos para a atividade do mesmo código na versão corrente. */
  relinked: number;
  /** Lançamentos sem correspondência (código saiu do plano, duplicado ou sem código). */
  unresolved: number;
};

export async function revincularProducaoAVersao(
  db: NonNullable<Awaited<ReturnType<typeof getDb>>>,
  projectId: number,
  versionId: number | null
): Promise<ResultadoRevinculoProducao> {
  const vazio: ResultadoRevinculoProducao = { jaNaVersao: 0, relinked: 0, unresolved: 0 };

  const lancamentos = await db
    .select({ id: productionEntries.id, activityId: productionEntries.activityId })
    .from(productionEntries)
    .where(eq(productionEntries.projectId, projectId));
  if (!lancamentos.length) return vazio;

  const atividades = await db
    .select({
      id: scheduleActivities.id,
      versionId: scheduleActivities.versionId,
      wbsCode: scheduleActivities.wbsCode,
    })
    .from(scheduleActivities)
    .where(eq(scheduleActivities.projectId, projectId));
  if (!atividades.length) {
    return { ...vazio, unresolved: lancamentos.length };
  }

  const porId = new Map(atividades.map(atividade => [atividade.id, atividade]));
  const idPorCodigo = indexarAtividadesPorCodigo(
    atividades.filter(atividade =>
      versionId === null ? atividade.versionId === null : atividade.versionId === versionId
    )
  );

  const resultado: ResultadoRevinculoProducao = { ...vazio };
  for (const lancamento of lancamentos) {
    const origem = porId.get(lancamento.activityId);
    if (!origem) {
      resultado.unresolved += 1;
      continue;
    }
    const jaNaVersao =
      versionId === null ? origem.versionId === null : origem.versionId === versionId;
    if (jaNaVersao) {
      resultado.jaNaVersao += 1;
      continue;
    }
    const codigo = (origem.wbsCode ?? "").trim();
    const destino = codigo ? idPorCodigo.get(codigo) : undefined;
    if (destino == null || destino === lancamento.activityId) {
      resultado.unresolved += 1;
      continue;
    }
    await db
      .update(productionEntries)
      .set({ activityId: destino, updatedAt: new Date() })
      .where(eq(productionEntries.id, lancamento.id));
    resultado.relinked += 1;
  }
  return resultado;
}
