type ActivityProduction = {
  plannedQuantity: number | string | null | undefined;
  confirmedQuantity: number | string | null | undefined;
};

type ActivityComPeso = ActivityProduction & {
  physicalWeight?: number | string | null;
  physicalWeightApprovedAt?: Date | string | null;
};

function medidas(activities: ActivityProduction[]) {
  return activities.filter(activity =>
    Number(activity.plannedQuantity) > 0 &&
    activity.confirmedQuantity !== null &&
    activity.confirmedQuantity !== undefined &&
    Number.isFinite(Number(activity.confirmedQuantity))
  );
}

/** Média entre atividades que têm base quantitativa e produção confirmada. */
export function calcularAvancoMedioDasAtividadesMedidas(
  activities: ActivityProduction[],
): number | null {
  const measured = medidas(activities);
  if (measured.length === 0) return null;

  return measured.reduce((sum, activity) =>
    sum + Number(activity.confirmedQuantity) / Number(activity.plannedQuantity) * 100,
  0) / measured.length;
}

/**
 * Avanço físico consolidado, ponderado pelo peso físico APROVADO.
 *
 * Duas regras, iguais às do servidor (`consolidateControlProgress`):
 *
 * 1. Atividade **sem lançamento entra com zero**, não fica fora da conta.
 *    Filtrar só as medidas fazia o cartão dizer 98% enquanto a Curva S e o
 *    consolidado diziam 45,2% — o número subia porque as atividades ainda não
 *    executadas simplesmente desapareciam do denominador.
 * 2. Sem peso aprovado (ou sem quantidade) em **qualquer** atividade, não se
 *    publica percentual: cobertura parcial seria confundida com 100%.
 *
 * Quantidades de unidades diferentes nunca são somadas — o peso é que pondera.
 */
export function calcularAvancoPonderadoDasAtividadesMedidas(
  activities: ActivityComPeso[],
): number | null {
  if (activities.length === 0) return null;

  const elegivel = (activity: ActivityComPeso) =>
    Number(activity.plannedQuantity) > 0 &&
    activity.physicalWeightApprovedAt != null &&
    Number.isFinite(Number(activity.physicalWeight)) &&
    Number(activity.physicalWeight) > 0;

  // Cobertura completa ou nada: mesma trava do consolidado no servidor.
  if (!activities.every(elegivel)) return null;

  let somaPesos = 0;
  let somaPonderada = 0;
  for (const activity of activities) {
    const peso = Number(activity.physicalWeight);
    const executado = Number(activity.confirmedQuantity ?? 0);
    const avanco = Math.max(0, Math.min(1, executado / Number(activity.plannedQuantity)));
    somaPesos += peso;
    somaPonderada += peso * avanco;
  }
  if (somaPesos <= 0) return null;
  return Math.round((somaPonderada / somaPesos) * 1000) / 10;
}
