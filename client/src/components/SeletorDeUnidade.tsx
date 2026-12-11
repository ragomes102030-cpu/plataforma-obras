import { OPCOES_DE_UNIDADE, descricaoDaUnidade, unidadeMedeQuantidadeFisica } from "@shared/unidade-do-plano";
import { normalizarUnidade } from "@shared/extracao-planta";

/**
 * SELETOR DE UNIDADE — lista fechada, com significado.
 *
 * Era `<input type="text">` em quatro telas. A validação do servidor recusava
 * "banana", mas o campo livre obrigava a pessoa a adivinhar o símbolo ("m2",
 * "m²", "mq") e não dizia o que cada unidade mede. Quem não sabia deixava "vb" —
 * e serviço de concreto acabava medido em verba, onde não existe produtividade.
 *
 * Agora a escolha é a lista do vocabulário (`OPCOES_DE_UNIDADE`), com a
 * descrição no texto de cada opção e o aviso quando a unidade não mede
 * quantidade física.
 */
export function SeletorDeUnidade({
  valor,
  aoMudar,
  aoConfirmar,
  rotulo,
  permiteVazio = true,
  className = "pl-duracao-input",
  id,
  testId,
  /** Coluna estreita (grade, lista de lançamentos): mostra só o símbolo. */
  compacto = false,
}: {
  valor: string;
  aoMudar?: (valor: string) => void;
  /** Gravação imediata (telas que salvam no blur). */
  aoConfirmar?: (valor: string) => void;
  rotulo: string;
  permiteVazio?: boolean;
  className?: string;
  id?: string;
  testId?: string;
  compacto?: boolean;
}) {
  const fisica = unidadeMedeQuantidadeFisica(valor);
  const dica = descricaoDaUnidade(valor)
    ?? "Escolha a unidade de medida do serviço. Verba e conjunto não medem produtividade.";
  /**
   * O banco tem as duas formas: o catálogo e a extração gravaram "m2", a
   * validação da API grava "m²". Comparar já é tolerante (`unitsCompatible`
   * normaliza), mas o `<select>` compara valor LITERAL — sem normalizar aqui,
   * metade do plano aparecia como "fora do vocabulário" no próprio campo que
   * existe para escolher a unidade.
   */
  const canonica = normalizarUnidade(valor) ?? String(valor ?? "");
  return (
    <>
      <select
        id={id}
        className={className}
        value={canonica}
        aria-label={rotulo}
        title={dica}
        data-testid={testId}
        onChange={evento => {
          aoMudar?.(evento.target.value);
          aoConfirmar?.(evento.target.value);
        }}
        onBlur={evento => aoConfirmar?.(evento.target.value)}
      >
        {permiteVazio && <option value="">— sem unidade —</option>}
        {OPCOES_DE_UNIDADE.map(opcao => (
          <option key={opcao.valor} value={opcao.valor} title={opcao.descricao}>
            {compacto ? opcao.rotulo : `${opcao.rotulo} · ${opcao.descricao}`}
          </option>
        ))}
        {/* Unidade fora do vocabulário que já esteja no dado (histórico) continua
            visível: esconder faria a tela mentir sobre o que está gravado. */}
        {canonica && !OPCOES_DE_UNIDADE.some(opcao => opcao.valor === canonica) && (
          <option value={canonica}>{valor} · fora do vocabulário</option>
        )}
      </select>
      {fisica === false && (
        <small className="pl-unidade-aviso" role="note">
          Não mede quantidade física nem rende ritmo por unidade — use em coordenação,
          canteiro ou ensaio, não em serviço executado.
        </small>
      )}
    </>
  );
}
