// Curva S física: avanço físico planejado por atividade.
//
// Chave de identidade: o código EAP (wbsCode). O id interno da atividade
// muda quando o plano é refeito (nova versão/fork); o código EAP não.
// Por isso os dois motores — o planejado (aqui) e o realizado
// (shared/curva-realizado.ts, alimentado pelo `codigoEap` dos lançamentos)
// — são chaveados por wbsCode, nunca por id.
//
// Curva parcial: uma atividade sem insumo válido não apaga a curva
// inteira. Ela é excluída, listada em `excluidas`, explicada em `avisos`
// e os pesos das atividades válidas são renormalizados para somar 100%.
// Sem nenhuma atividade válida a curva continua indisponível.
export type InsumoFisico = {
  activityId: number;
  /** Código EAP da atividade (ex.: "1.2.3"). É a chave da curva. */
  wbsCode: string;
  quantidade: number | null;
  pesoFisico: number | null;
  pesoFisicoAprovado: boolean;
};

export type PreparacaoCurvaFisica = {
  /** true quando pelo menos uma atividade válida compõe a curva. */
  disponivel: boolean;
  /**
   * Código do motivo quando a curva está vazia (`peso_fisico_pendente`
   * ou `quantidade_ausente`); aviso legível quando a curva é parcial;
   * vazio quando a curva é completa.
   */
  motivo: string;
  /** Avisos por atividade excluída — a curva segue parcial, nunca some. */
  avisos: string[];
  /** Códigos EAP excluídos por falta de insumo válido (peso ou quantidade). */
  excluidas: string[];
  /** Peso físico (renormalizado para somar 100) por código EAP. */
  porAtividade: Map<string, { peso: number; planejado: number }>;
};

export function prepararInsumosDaCurvaFisica(
  atividades: readonly InsumoFisico[],
): PreparacaoCurvaFisica {
  const avisos: string[] = [];
  const excluidas: string[] = [];
  const validas: InsumoFisico[] = [];
  const vistos = new Set<string>();
  for (const a of atividades) {
    const codigo = (a.wbsCode ?? "").trim();
    if (!codigo) {
      avisos.push(`Atividade ${a.activityId} sem código EAP: fora da Curva S física.`);
      continue;
    }
    if (vistos.has(codigo)) {
      avisos.push(`Código EAP ${codigo} duplicado: só a primeira atividade entra na Curva S física.`);
      continue;
    }
    vistos.add(codigo);
    if (
      !a.pesoFisicoAprovado ||
      !Number.isFinite(a.pesoFisico) ||
      !(Number(a.pesoFisico) > 0)
    ) {
      excluidas.push(codigo);
      avisos.push(`Atividade ${codigo} sem peso físico aprovado: fora da Curva S física.`);
      continue;
    }
    if (!Number.isFinite(a.quantidade) || !(Number(a.quantidade) > 0)) {
      excluidas.push(codigo);
      avisos.push(`Atividade ${codigo} sem quantidade válida: fora da Curva S física.`);
      continue;
    }
    validas.push(a);
  }
  if (validas.length === 0) {
    const motivo = atividades.some(
      a => !Number.isFinite(a.quantidade) || !(Number(a.quantidade) > 0),
    )
      ? "quantidade_ausente"
      : "peso_fisico_pendente";
    return { disponivel: false, motivo, avisos, excluidas, porAtividade: new Map() };
  }
  // Curva parcial: os pesos das atividades válidas são renormalizados
  // para somar 100%, para o planejado chegar a 100% no fim da obra.
  const soma = validas.reduce((s, a) => s + Number(a.pesoFisico), 0);
  const porAtividade = new Map<string, { peso: number; planejado: number }>(
    validas.map(a => {
      const codigo = (a.wbsCode ?? "").trim();
      return [
        codigo,
        {
          peso: (Number(a.pesoFisico) / soma) * 100,
          planejado: Number(a.quantidade),
        },
      ];
    }),
  );
  // O aviso conta toda atividade fora da curva — inclusive a sem código EAP
  // e a duplicada, que não têm código para listar em `excluidas` (a
  // duplicada, aliás, está na curva pela primeira atividade com o código).
  const foraDaCurva = atividades.length - validas.length;
  const motivo =
    foraDaCurva > 0
      ? `Curva S física parcial: ${foraDaCurva} ${foraDaCurva === 1 ? "atividade excluída" : "atividades excluídas"} por falta de insumo válido; pesos renormalizados para 100%.`
      : "";
  return { disponivel: true, motivo, avisos, excluidas, porAtividade };
}

export function acumularProducaoFisica(
  entradas: readonly { wbsCode: string; quantidade: number; dia: number }[],
  pesos: ReadonlyMap<string, { peso: number; planejado: number }>,
) {
  const totais = new Map<string, number>();
  const porDia = new Map<number, number>();
  for (const entrada of [...entradas].sort((a, b) => a.dia - b.dia)) {
    const codigo = (entrada.wbsCode ?? "").trim();
    const base = codigo ? pesos.get(codigo) : undefined;
    if (
      !base ||
      !Number.isFinite(entrada.quantidade) ||
      entrada.quantidade < 0 ||
      !Number.isFinite(entrada.dia)
    )
      continue;
    const anterior = totais.get(codigo) ?? 0;
    const atual = Math.min(base.planejado, anterior + entrada.quantidade);
    totais.set(codigo, atual);
    const dia = Math.max(0, entrada.dia);
    porDia.set(
      dia,
      (porDia.get(dia) ?? 0) + ((atual - anterior) / base.planejado) * base.peso,
    );
  }
  let total = 0;
  return [...porDia]
    .sort(([a], [b]) => a - b)
    .map(([dia, incremento]) => ({ dia, percentual: (total += incremento) }));
}

/** Cobertura mede atividades com apontamento, não a parcela executada da obra. */
export function coberturaDeProducao(
  entradas: readonly { wbsCode: string; dia: number }[],
  pesos: ReadonlyMap<string, { peso: number; planejado: number }>,
  dia: number,
) {
  const codigos = new Set(
    entradas
      .filter(e => Number.isFinite(e.dia) && e.dia <= dia && pesos.has((e.wbsCode ?? "").trim()))
      .map(e => (e.wbsCode ?? "").trim()),
  );
  return {
    registradas: codigos.size,
    total: pesos.size,
    completa: pesos.size > 0 && codigos.size === pesos.size,
  };
}
