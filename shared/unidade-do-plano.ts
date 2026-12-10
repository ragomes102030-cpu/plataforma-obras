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
 *
 * EM 11/12/2026 O CAMPO VIROU ESCOLHA, NÃO DIGITAÇÃO.
 *
 * A validação fechava a porta, mas a pessoa ainda precisava ADIVINHAR o símbolo
 * certo: "m2" passava, "m²" passava, "m quadrado" não. Pior: quem não sabia o
 * que escolher deixava "vb" (verba) — e cinco serviços de fundação da obra 26
 * ficaram medidos em verba, sem como acompanhar produtividade. A lista abaixo é
 * a mesma do vocabulário, com o significado ao lado, e é ela que as telas
 * mostram.
 */
const VOCABULARIO_DE_UNIDADE = new Set(["m²", "m³", "ml", "un", "pt", "vb", "conj", "kg"]);

export type OpcaoDeUnidade = {
  /** Valor canônico gravado no banco. */
  valor: string;
  /** Como aparece no seletor. */
  rotulo: string;
  /** O que a unidade mede — é o que evita escolher "verba" por não saber. */
  descricao: string;
  /** Unidades com quantidade física: servem para medir produtividade e LOB. */
  fisica: boolean;
};

/**
 * A LISTA, na ordem em que o engenheiro pensa.
 *
 * `fisica: false` em verba e conjunto não é preciosismo: é o que a tela usa para
 * avisar que aquele serviço não vai render ritmo por unidade nem medir
 * produtividade. Verba serve para coordenação, canteiro, ensaio — não para
 * concreto.
 */
export const OPCOES_DE_UNIDADE: readonly OpcaoDeUnidade[] = [
  { valor: "m²", rotulo: "m²", descricao: "metro quadrado — área (alvenaria, piso, pintura)", fisica: true },
  { valor: "m³", rotulo: "m³", descricao: "metro cúbico — volume (concreto, escavação)", fisica: true },
  { valor: "ml", rotulo: "m", descricao: "metro linear — comprimento (estaca, tubo, guia)", fisica: true },
  { valor: "un", rotulo: "un", descricao: "unidade — peça contável (porta, aparelho)", fisica: true },
  { valor: "pt", rotulo: "pt", descricao: "ponto — tomada, interruptor, ponto hidráulico", fisica: true },
  { valor: "kg", rotulo: "kg", descricao: "quilograma — aço, armadura, material a granel", fisica: true },
  { valor: "conj", rotulo: "conj", descricao: "conjunto — kit instalado de uma vez", fisica: false },
  { valor: "vb", rotulo: "vb", descricao: "verba — serviço global, sem medição física", fisica: false },
];

/** Descrição de uma unidade para tooltip/ajuda. */
export function descricaoDaUnidade(valor: string | null | undefined): string | null {
  const normalizada = normalizarUnidade(String(valor ?? "")) ?? String(valor ?? "");
  return OPCOES_DE_UNIDADE.find(opcao => opcao.valor === normalizada)?.descricao ?? null;
}

/** A unidade mede quantidade física? `null` quando não é do vocabulário. */
export function unidadeMedeQuantidadeFisica(valor: string | null | undefined): boolean | null {
  const normalizada = normalizarUnidade(String(valor ?? ""));
  if (!normalizada) return null;
  return OPCOES_DE_UNIDADE.find(opcao => opcao.valor === normalizada)?.fisica ?? null;
}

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
