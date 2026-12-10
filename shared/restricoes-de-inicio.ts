/**
 * INÍCIO OBRIGATÓRIO × REDE — quem briga com quem.
 *
 * O CPM respeita a data declarada pelo planejador (é o que ele pediu) e, quando
 * essa data contradiz a sequência, a contradição precisa ser NOMEADA: qual
 * atividade, qual predecessora, quantos dias. Sem isso a grade mostra o serviço
 * começando antes de a frente existir e ninguém sabe de quem é o erro.
 *
 * Este módulo lê o resultado PERSISTIDO do CPM (`earlyStart`/`earlyFinish` em
 * dias úteis) e as dependências — é o que a tela tem depois de recarregar, sem
 * depender da resposta da última mutação. A definição de "liberado" é a mesma do
 * motor (`shared/cpm.ts`): FS/SS/FF/SF, cada um com seu lag.
 */

export type DependenciaDaRede = {
  predecessorId: number;
  successorId: number;
  type: "FS" | "SS" | "FF" | "SF";
  lag?: number | null;
};

export type AtividadeDaRede = {
  id: number;
  wbsCode?: string | null;
  name?: string | null;
  durationDays: number;
  isMilestone?: boolean | null;
  /** Restrição declarada. `null` = a atividade segue só a rede. */
  mustStartOn: Date | string | null;
  earlyStart: number | null;
  earlyFinish: number | null;
};

export type ConflitoDeInicio = {
  activityId: number;
  codigo: string;
  nome: string;
  /** Dia útil do início declarado. */
  declarado: number;
  /** Dia útil em que a predecessora mais restritiva libera. */
  liberadoPor: number;
  diasDeConflito: number;
  /** Códigos das predecessoras que liberam depois do início declarado. */
  predecessoras: string[];
};

/** Duração que o CPM usa: marco é ponto, não barra. */
function duracaoDa(atividade: AtividadeDaRede): number {
  return atividade.isMilestone ? 0 : Math.max(0, Number(atividade.durationDays ?? 0));
}

/**
 * Quando a predecessora libera a sucessora, em dia útil.
 *
 * `null` quando falta o dado persistido: sem `earlyStart`/`earlyFinish` não há
 * o que comparar, e inventar zero produziria conflito falso em toda a obra.
 */
export function diaLiberadoPelaPredecessora(
  dependencia: DependenciaDaRede,
  predecessora: AtividadeDaRede,
  sucessora: AtividadeDaRede
): number | null {
  const lag = Number(dependencia.lag ?? 0);
  const es = predecessora.earlyStart;
  const ef = predecessora.earlyFinish;
  if (es == null || ef == null) return null;
  const duracao = duracaoDa(sucessora);
  switch (dependencia.type) {
    case "FS":
      return ef + lag;
    case "SS":
      return es + lag;
    case "FF":
      return ef + lag - duracao;
    case "SF":
      return es + lag - duracao;
    default:
      return null;
  }
}

/**
 * Conflitos de início obrigatório, do maior para o menor.
 *
 * O `declarado` sai do próprio `earlyStart` persistido: o motor já gravou ali a
 * data que respeitou. Recalcular a partir de `mustStartOn` exigiria o calendário
 * (data → índice de dia útil), que a tela não tem.
 */
export function violacoesDeInicioObrigatorio(
  atividades: readonly AtividadeDaRede[],
  dependencias: readonly DependenciaDaRede[]
): ConflitoDeInicio[] {
  const porId = new Map(atividades.map(atividade => [atividade.id, atividade]));
  const conflitos: ConflitoDeInicio[] = [];
  for (const sucessora of atividades) {
    if (sucessora.mustStartOn == null || sucessora.earlyStart == null) continue;
    const declarado = Number(sucessora.earlyStart);
    let liberadoPor = declarado;
    const culpadas: string[] = [];
    for (const dependencia of dependencias) {
      if (Number(dependencia.successorId) !== Number(sucessora.id)) continue;
      const predecessora = porId.get(Number(dependencia.predecessorId));
      if (!predecessora) continue;
      const liberado = diaLiberadoPelaPredecessora(dependencia, predecessora, sucessora);
      if (liberado == null) continue;
      if (liberado > declarado) {
        culpadas.push(String(predecessora.wbsCode ?? predecessora.id));
        liberadoPor = Math.max(liberadoPor, liberado);
      }
    }
    if (culpadas.length === 0) continue;
    conflitos.push({
      activityId: sucessora.id,
      codigo: String(sucessora.wbsCode ?? sucessora.id),
      nome: String(sucessora.name ?? ""),
      declarado,
      liberadoPor,
      diasDeConflito: liberadoPor - declarado,
      predecessoras: culpadas.sort(),
    });
  }
  return conflitos.sort((a, b) => b.diasDeConflito - a.diasDeConflito || a.codigo.localeCompare(b.codigo));
}
