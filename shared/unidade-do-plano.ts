import { normalizarUnidade } from "./extracao-planta";

/**
 * A UNIDADE É DO VOCABULÁRIO, NÃO TEXTO LIVRE.
 *
 * O campo aceitava qualquer string de até 32 caracteres. Num script meu,
 * `String(null)` virou a unidade `"null"`: a folha da EAP e a atividade ficaram
 * com unidade `"null"`, a grade mostrou `unidade "null"` ao lado de 6.938 m², e o
 * lançamento de 6.938 m² passou na validação porque as duas pontas diziam
 * "null" — compatível com ela mesma. Quando a unidade foi corrigida para m², o
 * lançamento deixou de contar: ficou órfão de unidade.
 *
 * Aceitar sinônimo (m2, mq, unid, verba) é bom para quem digita; aceitar
 * qualquer coisa é o que deixa o dado errado entrar em silêncio.
 */
const VOCABULARIO_DE_UNIDADE = new Set(["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"]);

/** Devolve a unidade canônica ou um erro que nomeia o que foi enviado e o que vale. */
export function validarUnidadeDoPlano(valor: string | null | undefined): { unidade: string | null; erro: string | null } {
  if (valor == null || !String(valor).trim()) return { unidade: null, erro: null };
  const normalizada = normalizarUnidade(String(valor));
  if (!normalizada) {
    return {
      unidade: null,
      erro: `Unidade "${String(valor).trim()}" não é reconhecida. Use uma destas: ${[...VOCABULARIO_DE_UNIDADE].join(", ")}.`,
    };
  }
  return { unidade: normalizada, erro: null };
}
