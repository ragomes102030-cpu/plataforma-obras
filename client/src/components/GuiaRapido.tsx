import { useEffect, useState } from "react";
import { CheckCircle2, HelpCircle, X } from "lucide-react";

const PASSOS = [
  {
    titulo: "1. Registrar o dia",
    texto:
      "Na tela HOJE, escolha o serviço, informe a quantidade executada e como está o serviço. O apontamento entra confirmado e o relato alimenta previsão e PPC.",
  },
  {
    titulo: "2. Avaliar o compromisso",
    texto:
      "Na tela ACOMPANHAR, procure o compromisso da semana e use Avaliar. Se não houver compromisso, cadastre equipe/frente no CONTROLE e use Comprometer atividade. Se não saiu, escolha o motivo e considere Replanejar para uma nova previsão.",
  },
  {
    titulo: "3. Fechar a semana",
    texto:
      "Na tela ACOMPANHAR, use Fechar semana. Confira o resumo e confirme. O fechamento gera um registro na auditoria e não altera compromissos, produção nem baseline.",
  },
];

export function GuiaRapido() {
  const [aberto, setAberto] = useState(false);

  useEffect(() => {
    if (!aberto) return;
    const tecla = (evento: KeyboardEvent) => {
      if (evento.key === "Escape") setAberto(false);
    };
    window.addEventListener("keydown", tecla);
    return () => window.removeEventListener("keydown", tecla);
  }, [aberto]);

  return (
    <>
      <button
        type="button"
        className="eap-btn guia-rapido-gatilho"
        onClick={() => setAberto(true)}
        aria-label="Abrir guia rápido de uso"
      >
        <HelpCircle size={16} aria-hidden="true" /> Ajuda
      </button>

      {aberto && (
        <div
          className="guia-rapido-fundo"
          role="dialog"
          aria-modal="true"
          aria-labelledby="guia-rapido-titulo"
          onClick={(evento) => {
            if (evento.target === evento.currentTarget) setAberto(false);
          }}
        >
          <section className="guia-rapido">
            <header>
              <div>
                <span className="guia-rapido-kicker">Arquimedes</span>
                <h2 id="guia-rapido-titulo">Como usar em 3 passos</h2>
              </div>
              <button
                type="button"
                className="guia-rapido-fechar"
                onClick={() => setAberto(false)}
                aria-label="Fechar guia"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            <ol className="guia-rapido-lista">
              {PASSOS.map((passo) => (
                <li key={passo.titulo}>
                  <CheckCircle2 size={18} aria-hidden="true" />
                  <div>
                    <strong>{passo.titulo}</strong>
                    <p>{passo.texto}</p>
                  </div>
                </li>
              ))}
            </ol>

            <footer className="guia-rapido-rodape">
              <span>
                <HelpCircle size={15} aria-hidden="true" />
                Dúvida específica? Abra o menu da obra e use a aba correspondente.
              </span>
              <button
                type="button"
                className="pl-look-botao"
                onClick={() => setAberto(false)}
              >
                Entendi
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  );
}