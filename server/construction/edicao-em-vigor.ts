/**
 * O DADO BÁSICO DO PLANO SE CORRIGE ONDE ELE ESTÁ — NÃO ABRINDO OUTRA VERSÃO.
 *
 * O modelo antigo tratava a versão aprovada como intocável: para corrigir a
 * unidade de um serviço era preciso "Reabrir planejamento" (que duplica a EAP
 * inteira com ids novos), editar na versão de trabalho, aprovar de novo e
 * capturar nova baseline. Quatro etapas para trocar "m²" por "un" — e a medição
 * já lançada ficava apontando para a geração anterior no meio do caminho.
 *
 * A separação que vale agora:
 *
 *  • DADO DE MEDIÇÃO — unidade, quantidade, duração, produtividade, peso físico.
 *    É o que descreve o SERVIÇO, não o que a obra se comprometeu a fazer. Muda
 *    no lugar, na própria versão aprovada, com registro em auditoria.
 *  • IDENTIFICAÇÃO — nome, frente, local de execução. Não altera número nenhum;
 *    muda no lugar sempre.
 *  • COMPROMISSO — início declarado, marco e dependências. Muda o prazo
 *    aprovado, então abre versão de trabalho: a anterior continua congelada
 *    como referência e a baseline antiga segue comparável.
 *
 * Uma trava fica de pé, e é a única: se a atividade JÁ TEM PRODUÇÃO CONFIRMADA,
 * mexer na base de medição dentro da versão aprovada reescreveria o realizado
 * que o engenheiro já mediu. Nesse caso o sistema abre a versão de trabalho
 * sozinho — sem pedir que ele faça isso à mão — e a produção é religada pelo
 * código da EAP.
 *
 * Fase B #7: a decisão também diz se a tela precisa AVISAR antes de abrir a
 * versão (avisarAntesDeAbrirVersao, quando há produção confirmada) e traz um
 * resumo de uma linha (resumo) para o aviso "Nova versão vN criada por <ação>"
 * e para o diff na tela de Baseline.
 */

export type CampoDeAtividade =
  | "atividade"
  | "frente"
  | "pavimento"
  | "inicio"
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

/** Muda o compromisso de prazo ou a estrutura da rede: abre versão de trabalho. */
export const CAMPOS_DE_COMPROMISSO: readonly CampoDeAtividade[] = ["inicio", "marco"];

export type DecisaoDeEdicao = {
  /** `em_vigor` grava na versão corrente; `versao_de_trabalho` abre/usa uma de trabalho. */
  destino: "em_vigor" | "versao_de_trabalho";
  /** Por que essa escolha — a resposta da API e a tela repetem isto ao engenheiro. */
  motivo: string;
  /**
   * Verdadeiro quando a edição vai abrir uma versão de trabalho e já existe
   * produção confirmada: a tela avisa ANTES de abrir a versão e mostra o diff.
   * A mudança só vale após aprovação do Ramon. (Fase B #7)
   */
  avisarAntesDeAbrirVersao: boolean;
  /** Resumo de uma linha para a tela (aviso de abertura de versão / diff). (Fase B #7) */
  resumo: string;
};

const ROTULO_DO_CAMPO: Record<CampoDeAtividade, string> = {
  atividade: "O nome",
  frente: "A frente",
  pavimento: "O local",
  inicio: "O início declarado",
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
}): DecisaoDeEdicao {
  const campo = input.campo;

  // Versão de trabalho aberta: é nela que o planejamento acontece.
  if (input.statusDaVersao === "draft" || input.statusDaVersao === "proposed") {
    return {
      destino: "em_vigor",
      motivo: "A versão de trabalho já está aberta; a edição é gravada nela.",
      avisarAntesDeAbrirVersao: false,
      resumo: `${ROTULO_DO_CAMPO[campo]} grava na versão de trabalho já aberta.`,
    };
  }

  // Versão histórica: a linha existe, mas quem manda é a versão corrente.
  if (input.statusDaVersao === "superseded") {
    return {
      destino: "versao_de_trabalho",
      motivo: "Esta atividade pertence a uma versão substituída; a edição vai para a versão corrente, encontrada pelo código da EAP.",
      avisarAntesDeAbrirVersao: input.temProducaoConfirmada,
      resumo: `${ROTULO_DO_CAMPO[campo]} vai para a versão corrente, encontrada pelo código da EAP.`,
    };
  }

  // Versão aprovada — o caso que originou a mudança de modelo.
  if (ehCampoDeCompromisso(campo)) {
    return {
      destino: "versao_de_trabalho",
      motivo: `${ROTULO_DO_CAMPO[campo]} muda o compromisso de prazo aprovado; a versão de trabalho é aberta automaticamente e a aprovada continua congelada para comparação.`,
      avisarAntesDeAbrirVersao: input.temProducaoConfirmada,
      resumo: `${ROTULO_DO_CAMPO[campo]} abre a versão de trabalho; só vale após aprovação.`,
    };
  }

  if (ehCampoDeMedicao(campo) && input.temProducaoConfirmada) {
    return {
      destino: "versao_de_trabalho",
      motivo: `${ROTULO_DO_CAMPO[campo]} é base de medição e esta atividade já tem produção confirmada; alterar na versão aprovada reescreveria o realizado. A versão de trabalho é aberta automaticamente e a produção é religada pelo código da EAP.`,
      avisarAntesDeAbrirVersao: true,
      resumo: `${ROTULO_DO_CAMPO[campo]} abre a versão de trabalho; a produção confirmada é religada pelo código da EAP e a mudança só vale após aprovação.`,
    };
  }

  return {
    destino: "em_vigor",
    motivo: ehCampoDeMedicao(campo)
      ? `${ROTULO_DO_CAMPO[campo]} é dado de medição sem produção confirmada: corrige na versão aprovada, fica registrado na auditoria e não cria versão nem baseline.`
      : `${ROTULO_DO_CAMPO[campo]} não altera medição nem prazo: corrige na própria versão, com registro em auditoria.`,
    avisarAntesDeAbrirVersao: false,
    resumo: `${ROTULO_DO_CAMPO[campo]} corrige na versão vigente, sem criar versão.`,
  };
}
