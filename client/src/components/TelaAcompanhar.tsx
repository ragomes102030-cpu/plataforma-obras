import { LineChart } from "lucide-react";
import { CurvaFisicaDashboard } from "./CurvaFisicaDashboard";
import { GuiaRapido } from "./GuiaRapido";
import { PainelLookahead } from "./PainelLookahead";

/**
 * A TELA DE ACOMPANHAMENTO.
 *
 * Duas perguntas, uma tela: "como a obra está contra o plano" (Curva S física,
 * ponderada pelos pesos aprovados) e "o que acontece nas próximas 4 semanas"
 * (lookahead + PPC). As duas leem a mesma base da tela Hoje — a Curva usa o
 * `activityAtualId` da produção e o lookahead usa os relatos de prazo — então o
 * número que aparece aqui é o mesmo que o Controle mostra.
 *
 * Nada de orçamento: a curva é física. A financeira continua na aba CURVA S para
 * quem tiver orçamento aprovado, mas ela não é requisito para acompanhar obra.
 */
export function TelaAcompanhar({
  projetoId,
  codigosExemplo,
  hoje,
  abrirAba,
}: {
  projetoId: number;
  codigosExemplo: ReadonlySet<string>;
  hoje: string;
  abrirAba: (aba: string) => void;
}) {
  return (
    <div className="xl-painel acompanhar" data-testid="tela-acompanhar">
      <header className="acompanhar-head">
        <div>
          <span className="xl-painel-kicker"><LineChart size={13} aria-hidden="true" /> ACOMPANHAR</span>
          <h2>Como a obra está e o que vem nas próximas 4 semanas</h2>
          <p>
            Curva S física e lookahead leem a mesma produção confirmada e os mesmos relatos de prazo da tela Hoje.
            Percentual aqui é o mesmo do Controle — não existe segunda conta.
          </p>
          {/* Um dono por bloco, com link para o vizinho: registrar é no HOJE,
              a grade dia × atividade é no CONTROLE. */}
          <div className="prod-atalhos">
            <button type="button" className="eap-btn" onClick={() => abrirAba("hoje")}>
              Registrar o dia (HOJE)
            </button>
            <button type="button" className="eap-btn" onClick={() => abrirAba("producao")}>
              Grade dos lançamentos (CONTROLE)
            </button>
            <GuiaRapido />
          </div>
        </div>
      </header>

      <CurvaFisicaDashboard
        projetoId={projetoId}
        codigosExemplo={codigosExemplo}
        hoje={hoje}
        abrirAba={abrirAba}
      />

      <PainelLookahead projetoId={projetoId} />
    </div>
  );
}
