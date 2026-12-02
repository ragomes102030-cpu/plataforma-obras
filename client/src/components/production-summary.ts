type ActivityProduction = {
  plannedQuantity: number | string | null | undefined;
  confirmedQuantity: number | string | null | undefined;
};

type ActivityComPeso = ActivityProduction & {
  physicalWeight?: number | string | null;
  physicalWeightApprovedAt?: Date | string | null;
};

function medidas<T extends ActivityProduction>(activities: T[]): T[] {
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
 * Avanço físico consolidado, ponderado pelo peso físico APROVADO de cada
 * atividade.
 *
 * Por que não a média simples: ela soma percentuais de unidades diferentes
 * (vb, m², m³, un, pt, m) e dá peso igual a uma demolição de 40 m² e a uma
 * administração de 1 vb. Na obra 27 isso exibia "avanço médio 95,6%" no mesmo
 * dia em que a Curva S — que pondera — mostrava 24,8%.
 *
 * Sem nenhum peso aprovado não existe agregado honesto: devolve `null` e a tela
 * diz o que falta, em vez de inventar um número.
 */
export function calcularAvancoPonderadoDasAtividadesMedidas(
  activities: ActivityComPeso[],
): number | null {
  const measured = medidas(activities);
  const comPeso = measured.filter(activity =>
    activity.physicalWeightApprovedAt != null &&
    Number.isFinite(Number(activity.physicalWeight)) &&
    Number(activity.physicalWeight) > 0
  );
  if (comPeso.length === 0) return null;

  let somaPesos = 0;
  let somaPonderada = 0;
  for (const activity of comPeso) {
    const peso = Number(activity.physicalWeight);
    const avanco = Number(activity.confirmedQuantity) / Number(activity.plannedQuantity);
    somaPesos += peso;
    somaPonderada += peso * Math.max(0, Math.min(1, avanco));
  }
  if (somaPesos <= 0) return null;
  return Math.round((somaPonderada / somaPesos) * 1000) / 10;
}
