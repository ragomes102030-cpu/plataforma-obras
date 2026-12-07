/**
 * BASE DO PESO FÍSICO: UMA POR OBRA, DECLARADA.
 *
 * Peso é participação no avanço físico. Existem três bases — custo, esforço
 * (quantidade × hh/unidade) e duração — e elas NÃO são intercambiáveis: "10% das
 * horas" e "10% dos dias" não são a mesma coisa.
 *
 * No teste ao vivo de 07/12/2026 (obra 49) a obra aprovou 7 pesos somando 100%
 * com 3 atividades medidas por esforço e 4 por duração. A conta fechou; a medida
 * não existiu. A aprovação passa a recusar a mistura e a dizer quem está de cada
 * lado.
 */
export type BaseDoPeso = "hh" | "duracao";

export type AtividadeComBase = {
  codigo: string | null;
  base: string | null;
  peso?: number | null;
};

export type ResultadoDaBase = {
  ok: boolean;
  base: BaseDoPeso | null;
  /** Explicação quando não fecha. Sempre nomeia as atividades envolvidas. */
  problema: string | null;
};

const ROTULO: Record<BaseDoPeso, string> = {
  hh: "esforço (quantidade × hh por unidade)",
  duracao: "duração (dias da atividade)",
};

const ehBaseValida = (valor: string | null): valor is BaseDoPeso => valor === "hh" || valor === "duracao";

export function validarBaseDoPeso(atividades: readonly AtividadeComBase[]): ResultadoDaBase {
  const comPeso = atividades.filter(item => Number(item.peso ?? 0) > 0);
  if (!comPeso.length) {
    return { ok: false, base: null, problema: "Nenhuma atividade tem peso para aprovar." };
  }

  const semBase = comPeso.filter(item => !ehBaseValida(item.base));
  if (semBase.length) {
    const codigos = semBase.map(item => item.codigo ?? "?").slice(0, 8).join(", ");
    return {
      ok: false,
      base: null,
      problema:
        `${semBase.length} atividade(s) com peso sem base declarada (${codigos}). `
        + "Recalcule os pesos com a base escolhida antes de aprovar.",
    };
  }

  const porBase = new Map<BaseDoPeso, string[]>();
  for (const item of comPeso) {
    const base = item.base as BaseDoPeso;
    porBase.set(base, [...(porBase.get(base) ?? []), item.codigo ?? "?"]);
  }

  if (porBase.size > 1) {
    const detalhe = [...porBase.entries()]
      .map(([base, codigos]) => `${ROTULO[base]} em ${codigos.slice(0, 6).join(", ")}${codigos.length > 6 ? ` (+${codigos.length - 6})` : ""}`)
      .join("; ");
    return {
      ok: false,
      base: null,
      problema:
        "A obra está com pesos de bases diferentes, e somar bases diferentes não mede avanço: "
        + `${detalhe}. Escolha UMA base e recalcule todos os pesos.`,
    };
  }

  const [base] = [...porBase.keys()];
  return { ok: true, base: base ?? null, problema: null };
}

export function rotuloDaBase(base: BaseDoPeso): string {
  return ROTULO[base];
}
