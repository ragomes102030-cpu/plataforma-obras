/**
 * TODA CORREÇÃO SE GRAVA NA VERSÃO EM VIGOR. NÃO EXISTE "ABRIR VERSÃO" PARA
 * CORRIGIR NADA. (Regra definitiva do Ramon, 07/12/2026: uma versão só.)
 *
 * O modelo anterior tratava a versão aprovada como intocável de duas maneiras:
 * para dado de medição exigia "Reabrir planejamento" se houvesse produção, e
 * para prazo/marco/dependência abria uma versão de trabalho AUTOMATICAMENTE, por
 * cópia. As duas coisas saíram: o engenheiro via a v2, v3, v4 nascerem sozinhas
 * a cada correção, com a EAP inteira duplicada, ids novos e a medição a religar.
 *
 * O que acontece agora:
 *
 *  • A versão em vigor é a única. Unidade, quantidade, duração, produtividade,
 *    peso, prazo declarado, marco, dependência — tudo é corrigido NELA, com o
 *    registro do que mudou (`project_audit_events`, campo a campo) e com a
 *    versão dita na resposta ("alterado na versão vN").
 *  • Produção confirmada deixa de ser motivo para abrir versão: a medição é
 *    ligada ao CÓDIGO da EAP e continua válida atravessando a correção. O que a
 *    correção pode fazer é mudar a base de cálculo do avanço, e isso a tela
 *    avisa (`avisoDeProducaoConfirmada`) em vez de duplicar o plano.
 *  • Versão nova só por ato explícito do engenheiro, ao aprovar uma baseline
 *    nova. Nenhum ramo deste arquivo cria versão.
 */

export type CampoDeAtividade =
  | "atividade"
  | "frente"
  | "pavimento"
  | "inicio"
  | "inicio_obrigatorio"
  | "duracao"
  | "otimista"
  | "pessimista"
  | "quantidade"
  | "produtividade"
  | "unidade"
  | "peso_fisico"
  | "marco";

export type StatusDaVersao = "draft" | "proposed" | "approved" | "superseded";

/** Descreve o serviço: muda no lugar, sem criar versão. */
export const CAMPOS_DE_MEDICAO: readonly CampoDeAtividade[] = [
  "unidade",
  "quantidade",
  "duracao",
  "otimista",
  "pessimista",
  "produtividade",
  "peso_fisico",
];

/** Nomeia o serviço: não altera medição nem prazo. */
export const CAMPOS_DE_IDENTIFICACAO: readonly CampoDeAtividade[] = [
  "atividade",
  "frente",
  "pavimento",
];

/**
 * Campos de compromisso. Continuam sendo os que mexem no prazo de referência —
 * mas agora o efeito é AVISO (a baseline vai divergir), não criação de versão.
 */
export const CAMPOS_DE_COMPROMISSO: readonly CampoDeAtividade[] = ["inicio", "inicio_obrigatorio", "marco"];

export type DecisaoDeEdicao = {
  /**
   * `em_vigor` grava na linha da versão corrente.
   * `versao_vigente` reencontra a linha da versão corrente PELO CÓDIGO da EAP
   * (a tela pode estar mostrando a linha de uma geração antiga). Nenhum dos dois
   * cria versão.
   */
  destino: "em_vigor" | "versao_vigente";
  /** Por que essa escolha — a resposta da API e a tela repetem isto ao engenheiro. */
  motivo: string;
  /**
   * Verdadeiro quando a atividade já tem produção confirmada e o campo é base de
   * medição: a tela avisa que a correção altera a base do avanço já medido. Não
   * abre versão nem pede confirmação de abertura — só diz o que muda.
   */
  avisoDeProducaoConfirmada: boolean;
  /** Resumo de uma linha para a tela, dizendo em qual versão a mudança cai. (Fase B #7) */
  resumo: string;
  /** Verdadeiro quando a mudança faz a baseline vigente divergir do plano. */
  alteraReferenciaDaBaseline: boolean;
};

const ROTULO_DO_CAMPO: Record<CampoDeAtividade, string> = {
  atividade: "O nome",
  frente: "A frente",
  pavimento: "O local",
  inicio: "O início declarado",
  inicio_obrigatorio: "O início obrigatório",
  duracao: "A duração",
  otimista: "O prazo otimista",
  pessimista: "O prazo pessimista",
  quantidade: "A quantidade",
  produtividade: "A produtividade",
  unidade: "A unidade",
  peso_fisico: "O peso físico",
  marco: "A marcação de marco",
};

export function ehCampoDeMedicao(campo: CampoDeAtividade): boolean {
  return CAMPOS_DE_MEDICAO.includes(campo);
}

export function ehCampoDeCompromisso(campo: CampoDeAtividade): boolean {
  return CAMPOS_DE_COMPROMISSO.includes(campo);
}

/**
 * Onde a edição vai cair. Função pura de propósito: a regra é do domínio, não do
 * router, e precisa ser testável sem banco.
 */
export function decidirEdicaoDaAtividade(input: {
  campo: CampoDeAtividade;
  statusDaVersao: StatusDaVersao;
  /** Já existe lançamento CONFIRMADO para este serviço (código da EAP). */
  temProducaoConfirmada: boolean;
  /** Número da versão em vigor, só para a frase que a tela mostra. */
  versaoEmVigor?: number | null;
}): DecisaoDeEdicao {
  const campo = input.campo;
  const versao = input.versaoEmVigor ? `v${input.versaoEmVigor}` : "em vigor";
  const ehCompromisso = ehCampoDeCompromisso(campo);
  const avisoProducao = ehCampoDeMedicao(campo) && input.temProducaoConfirmada;

  // Versão histórica: a linha existe, mas a gravação vai para a versão corrente,
  // encontrada pelo código da EAP. Isso não é abrir versão — é achar a certa.
  if (input.statusDaVersao === "superseded") {
    return {
      destino: "versao_vigente",
      motivo: `Esta linha pertence a uma versão histórica; a correção é aplicada na versão ${versao}, encontrada pelo código da EAP. Nenhuma versão nova é criada.`,
      avisoDeProducaoConfirmada: avisoProducao,
      resumo: `${ROTULO_DO_CAMPO[campo]} corrige na versão ${versao} (a linha era de versão anterior).`,
      alteraReferenciaDaBaseline: ehCompromisso,
    };
  }

  if (avisoProducao) {
    return {
      destino: "em_vigor",
      motivo: `${ROTULO_DO_CAMPO[campo]} é base de medição e esta atividade já tem produção confirmada: a correção é gravada na versão ${versao} e a produção continua ligada pelo código da EAP. O avanço já medido passa a ser lido sobre a nova base — confira o Controle.`,
      avisoDeProducaoConfirmada: true,
      resumo: `${ROTULO_DO_CAMPO[campo]} corrige na versão ${versao}; a produção confirmada permanece ligada pelo código da EAP.`,
      alteraReferenciaDaBaseline: false,
    };
  }

  if (ehCompromisso) {
    return {
      destino: "em_vigor",
      motivo: `${ROTULO_DO_CAMPO[campo]} muda o prazo de referência: a correção é gravada na versão ${versao} e registrada na auditoria. A baseline vigente continua congelada como estava; a divergência aparece na comparação com a baseline.`,
      avisoDeProducaoConfirmada: false,
      resumo: `${ROTULO_DO_CAMPO[campo]} corrige na versão ${versao}; a baseline vigente não muda.`,
      alteraReferenciaDaBaseline: true,
    };
  }

  return {
    destino: "em_vigor",
    motivo: ehCampoDeMedicao(campo)
      ? `${ROTULO_DO_CAMPO[campo]} é dado de medição do serviço: corrige na versão ${versao}, fica registrado na auditoria e não cria versão nem baseline.`
      : `${ROTULO_DO_CAMPO[campo]} não altera medição nem prazo: corrige na versão ${versao}, com registro em auditoria.`,
    avisoDeProducaoConfirmada: false,
    resumo: `${ROTULO_DO_CAMPO[campo]} corrige na versão ${versao}, sem criar versão.`,
    alteraReferenciaDaBaseline: false,
  };
}
