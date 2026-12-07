/**
 * MENSAGEM DO BLOQUEIO DA APROVAÇÃO DA EAP — DERIVADA DO BLOQUEIO, NÃO CONTADA.
 *
 * No teste ao vivo de 07/12/2026 (obra 49) o botão de aprovar ficou desabilitado
 * dizendo "A estrutura da EAP tem 0 erro(s) a corrigir". Havia sete folhas sem
 * responsável. A tela contava `severity === "error"` (zero) enquanto a aprovação
 * tratava `eap_leaf_not_ready` como bloqueio (sete).
 *
 * Agora a lista de bloqueios vem pronta do servidor e esta função só a traduz.
 * Sem número, sem contagem paralela, sem "0 erro(s)".
 */
export type IssueDaEap = {
  code: string;
  severity?: string | null;
  message: string;
};

const ROTULO_DO_BLOQUEIO: Record<string, string> = {
  eap_leaf_not_ready: "folha(s) com o dicionário incompleto",
  eap_scope_coverage_not_evidenced: "escopo da obra sem cobertura declarada",
  eap_child_scope_not_evidenced: "filho sem escopo declarado",
  eap_group_without_decomposition: "grupo sem decomposição",
};

/** "falta(m) responsável, descrição." → ["responsável", "descrição"] */
function camposFaltantes(message: string): string[] {
  const trecho = /falta\(m\)\s+([^.:]+)/i.exec(message)?.[1] ?? "";
  return trecho
    .split(/,| e /)
    .map(item => item.trim())
    .filter(Boolean);
}

const plural = (n: number, singular: string, plural_: string) => `${n} ${n === 1 ? singular : plural_}`;

/**
 * Frase única para a tela. `null` quando não bloqueia nada.
 * Sempre diz QUANTOS e POR QUÊ — nunca apenas "há erros".
 */
export function motivoDoBloqueioDaAprovacao(bloqueios: readonly IssueDaEap[]): string | null {
  if (!bloqueios.length) return null;

  const folhas = bloqueios.filter(item => item.code === "eap_leaf_not_ready");
  if (folhas.length) {
    const faltando = [...new Set(folhas.flatMap(item => camposFaltantes(item.message)))];
    const codigos = folhas
      .map(item => /Folha\s+([\w.]+)/i.exec(item.message)?.[1])
      .filter((codigo): codigo is string => Boolean(codigo));
    const amostra = codigos.slice(0, 3).join(", ");
    const resto = codigos.length > 3 ? ` e mais ${codigos.length - 3}` : "";
    const campos = faltando.length
      ? ` — falta(m) ${faltando.join(", ")}`
      : "";
    const onde = amostra ? ` (ex.: ${amostra}${resto})` : "";
    return `${plural(folhas.length, "folha", "folhas")} com o dicionário incompleto${campos}${onde}. `
      + "Complete o dicionário na governança da EAP ou pelo template da tipologia.";
  }

  const primeiro = bloqueios[0]!;
  const rotulo = ROTULO_DO_BLOQUEIO[primeiro.code] ?? "pendência de estrutura ou escopo";
  const total = bloqueios.length > 1 ? ` (+${bloqueios.length - 1} outra(s) pendência(s))` : "";
  return `A EAP não pode ser aprovada: ${rotulo}${total}. ${primeiro.message}`.trim();
}
