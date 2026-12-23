import {
  ArrowDown,
  ArrowRight,
  BarChart3,
  CalendarDays,
  Check,
  Layers3,
  Network,
  Scan,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/_core/hooks/useAuth";
import "../entrada.css";
import "../landing.css";
import { DemonstradorPlanta } from "../components/DemonstradorPlanta";

const FLUXO = [
  {
    numero: "01",
    titulo: "Planta e quantitativo",
    texto:
      "Envie o DXF ou a planilha de serviços. Camadas, blocos e geometria viram uma proposta para revisão; o que não está no desenho não vira plano.",
    dica: "DXF / PLANILHA",
  },
  {
    numero: "02",
    titulo: "EAP e atividades",
    texto:
      "Organize o escopo por fases e serviços, com atividades, durações e dependências. A referência de trabalho fica rastreável do começo ao fim.",
    dica: "ESCOPO / DURAÇÃO",
  },
  {
    numero: "03",
    titulo: "Prazo e baseline",
    texto:
      "Calcule a rede, o caminho crítico e uma referência aprovada. O acompanhamento compara o executado com o planejado, não com uma memória.",
    dica: "CPM / BASELINE",
  },
  {
    numero: "04",
    titulo: "Execução e balanço",
    texto:
      "Registre início, conclusão, duração restante e bloqueios. Quando houver unidades físicas, a Linha de Balanço mede a produção contra o serviço.",
    dica: "RELATÓRIO / LOB",
  },
];

const LEITURAS = [
  {
    numero: "01",
    titulo: "Blueprint",
    texto: "Camadas, serviços, áreas, comprimentos e quantidades da planta.",
    icone: Layers3,
    slug: "blueprint",
  },
  {
    numero: "02",
    titulo: "Canteiro",
    texto: "Serviços, relatórios, quantidades, durações e bloqueios no campo.",
    icone: Scan,
    slug: "canteiro",
  },
  {
    numero: "03",
    titulo: "Operação",
    texto: "CPM, baseline, Gantt, LOB e acompanhamento da execução.",
    icone: Network,
    slug: "operacao",
  },
];

function IlustracaoPlanejamento() {
  const atividades = [
    { nome: "Preparação", inicio: 0, duracao: 14, meta: 18 },
    { nome: "Infraestrutura", inicio: 10, duracao: 30, meta: 42 },
    { nome: "Estrutura", inicio: 34, duracao: 38, meta: 62 },
    { nome: "Acabamento", inicio: 60, duracao: 30, meta: 92 },
  ];

  return (
    <div className="lp-board" role="img" aria-label="Painel de planejamento com EAP e CPM, comparando o plano com a linha de base">
      <div className="lp-board-topo">
        <span>PLANO BASE / OBRA 01</span>
        <span>REV 00</span>
      </div>
      <div className="lp-board-corpo">
        <div className="lp-board-eap">
          <div className="lp-board-titulo">EAP / ESCOPO</div>
          <div className="lp-eap-raiz">OBRA</div>
          <div className="lp-eap-linha" />
          <div className="lp-eap-filhos">
            <div><span>01</span><b>Estrutura</b></div>
            <div><span>02</span><b>Instalações</b></div>
            <div><span>03</span><b>Acabamento</b></div>
          </div>
        </div>

        <div className="lp-board-cpm">
          <div className="lp-board-titulo">CPM / CAMINHO CRÍTICO</div>
          <div className="lp-cpm-lista">
            {atividades.map((item, index) => (
              <div className="lp-cpm-linha" key={item.nome}>
                <span>{item.nome}</span>
                <div className="lp-cpm-trilho">
                  <i
                    className={`lp-cpm-barra ${index % 2 ? "alt" : ""}`}
                    style={{ left: `${item.inicio}%`, width: `${item.duracao}%`, animationDelay: `${0.35 + index * 0.14}s` }}
                  />
                  <i className="lp-cpm-base" style={{ left: `${item.meta}%` }} />
                </div>
                <span>{item.inicio}–{item.inicio + item.duracao}</span>
              </div>
            ))}
          </div>
          <div className="lp-board-leyenda">
            <i /> PLANO
            <i /> BASELINE
          </div>
        </div>
      </div>
      <div className="lp-board-rodape">
        <span>DXF → EAP → CPM → EXECUÇÃO</span>
        <span>BASELINE 12/2026</span>
      </div>
      <span className="lp-live">BASELINE</span>
    </div>
  );
}
export default function PaginaInicial() {
  const { user } = useAuth();
  const autenticado = Boolean(user);

  return (
    <main className="lp-landing" id="conteudo-principal">
      <a className="lp-skip" href="#conteudo-principal">Ir para o conteúdo</a>

      <header className="lp-header">
        <a className="lp-mark" href="/" aria-label="Arquimedes, página inicial">
          <span className="lp-mark-symbol" aria-hidden="true">A</span>
          <span className="lp-mark-texto">
            <strong>ARQUIMEDES</strong>
            <small>PLANEJAMENTO</small>
          </span>
        </a>
        <nav className="lp-nav" aria-label="Navegação principal">
          <a href="#sistema">O sistema</a>
          <a href="#demo">Demo</a>
          <a href="#leituras">Leituras</a>
          <a href="/skills">Acervo</a>
        </nav>
        <div className="lp-header-actions">
          <a className="lp-login" href="/login">Entrar</a>
          <a className="lp-cta" href={autenticado ? "/obras" : "/login"}>
            {autenticado ? "Minhas obras" : "Acessar"}
            <ArrowRight size={16} />
          </a>
        </div>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-copy">
          <p className="lp-kicker">Planejamento de obras · piloto</p>
          <h1>A obra começa<br />antes do canteiro.</h1>
          <p className="lp-lede">
            Do DXF à EAP, do CPM ao acompanhamento. Um planejamento por serviços, com a planta, o prazo e a execução na mesma visão. Orçamento e custos são opcionais para programar o prazo.
          </p>
          <div className="lp-actions">
            <a className="lp-btn" href={autenticado ? "/obras" : "/login"}>
              {autenticado ? "Acessar minhas obras" : "Acessar a plataforma"}
              <ArrowRight size={18} />
            </a>
            <a className="lp-text-link" href="#demo">
              Ver a planta sendo desenhada
              <ArrowRight size={15} />
            </a>
          </div>
          <div className="lp-pilares">
            <span><Check size={14} /> EAP estruturada</span>
            <span><Check size={14} /> CPM e linha de base</span>
            <span><Check size={14} /> Atualização por serviço</span>
          </div>
        </div>

        <div className="lp-hero-visual">
          <IlustracaoPlanejamento />
        </div>
      </section>

      <div className="lp-strip">
        <span>DXF / PLANILHA</span><span>→</span>
        <span>EAP</span><span>→</span>
        <span>CPM</span><span>→</span>
        <span>BASELINE</span><span>→</span>
        <span>EXECUÇÃO</span>
        <span>UMA VISÃO</span>
      </div>

      <section className="lp-sistema" id="sistema">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">O sistema</p>
            <h2>Um fluxo,<br />quatro decisões.</h2>
          </div>
          <p>
            Não é um monte de telas soltas: é o mesmo planejamento passando por planta, escopo, prazo e execução, com a informação ligada entre os etapas.
          </p>
        </div>

        <div className="lp-fluxo">
          {FLUXO.map((item) => (
            <article className="lp-linha" key={item.numero}>
              <span className="lp-numero">{item.numero}</span>
              <div>
                <h3>{item.titulo}</h3>
                <p>{item.texto}</p>
              </div>
              <span className="lp-linha-dica">{item.dica}</span>
            </article>
          ))}
        </div>
      </section>

      <section className="lp-demo" id="demo">
        <div className="lp-demo-inner">
          <div className="lp-demo-cabeca">
            <div>
              <p className="lp-kicker lp-kicker-dark">Demo interativa</p>
              <h2>A planta se desenhando.</h2>
            </div>
            <p>
              Gravação real da interface da plataforma: paredes, tomadas e cotas aparecem em ordem. Depois, experimente a mesma demonstração; ao lado, a planilha do Excel mostra o quantitativo que o extrator leria do DXF.
            </p>
          </div>
          <div className="lp-video">
            <div className="lp-video-topo">
              <span className="lp-video-tag">Gravação real</span>
              <span>Planta sendo desenhada · 14 s</span>
            </div>
            <video
              className="lp-video-elemento"
              controls
              muted
              playsInline
              preload="metadata"
              poster="/video-planta-poster.jpg"
              aria-label="Gravação da planta sendo desenhada na plataforma"
            >
              <source src="/video-planta.mp4" type="video/mp4" />
              Seu navegador não reproduz vídeo.
            </video>
            <p className="lp-video-legenda">
              Gravação real da interface, sem recriação. A demonstração desenha paredes, tomadas e cotas; o produto real lê o DXF e passa o quantitativo por revisão do engenheiro.
            </p>
          </div>
          <div className="lp-demo-camada">
            <DemonstradorPlanta />
          </div>
          <p className="lp-demo-nota">
            SIMULAÇÃO · NÃO É AUTOCAD · O PRODUTO REAL LÊ O DXF E PASSA O QUANTITATIVO POR REVISÃO DO ENGENHEIRO
          </p>
        </div>
      </section>

      <section className="lp-leituras" id="leituras">
        <div className="lp-section-head">
          <div>
            <p className="lp-kicker">Leituras</p>
            <h2>Três olhares,<br />uma informação.</h2>
          </div>
          <p>
            As “skins” de engenharia são recortes visuais do mesmo planejamento: não são produtos separados nem temas trocáveis dentro do app.
          </p>
        </div>
        <div className="lp-leituras-lista">
          {LEITURAS.map((item) => {
            const Icone = item.icone;
            return (
              <article className="lp-leitura" key={item.numero}>
                <span>{item.numero}</span>
                <span className="lp-leitura-icone"><Icone size={34} strokeWidth={1.5} /></span>
                <h3>{item.titulo}</h3>
                <p>{item.texto}</p>
                <a className="lp-download" href={`/downloads/skins/${item.slug}.zip`} download>
                  Baixar skin
                  <ArrowDown size={14} />
                </a>
              </article>
            );
          })}
        </div>
        <div className="lp-leituras-baixar">
          <span>Skins autocontidas em HTML/CSS · dados fictícios · sem integração CAD</span>
          <a href="/downloads/skins/engenharia-skins.zip" download>
            Baixar pacote completo
            <ArrowDown size={14} />
          </a>
        </div>
      </section>

      <section className="lp-acervo" id="acervo">
        <div className="lp-acervo-inner">
          <div>
            <p className="lp-kicker">Acervo de skills</p>
            <h2>52 skills,<br />cada uma explicada.</h2>
            <p>
              Do EAP ao CPM, do custo à documentação, o acervo traz skills de construção, planejamento, engenharia e melhoria com descrição, gatilhos, escopo e estrutura do SKILL.md. Abra uma para ver o que ela faz e onde serve.
            </p>
          </div>
          <a className="lp-acervo-link" href="/skills">
            Ver o acervo
            <ArrowRight size={20} />
          </a>
        </div>
      </section>

      <footer className="lp-footer">
        <div className="lp-footer-inner">
          <div className="lp-footer-top">
            <div className="lp-footer-word">ARQUIMEDES</div>
            <p>
              Planejamento e controle de obras. No piloto, orçamento e documentos podem aparecer vazios quando a obra não tem esses dados; isso é esperado, não é erro de tela.
            </p>
          </div>
          <div className="lp-footer-bottom">
            <span>© 2026 ARQUIMEDES</span>
            <span>PLANO DE PLANEJAMENTO · SEM DECISÕES CONTRATUAIS</span>
            <a href="/login">ACESSAR A PLATAFORMA</a>
          </div>
        </div>
      </footer>
    </main>
  );
}