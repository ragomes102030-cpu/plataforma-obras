import { useEffect } from "react";
import { Link } from "wouter";
import {
  ArrowDownToLine,
  ArrowLeft,
  Check,
  Download,
  HardHat,
  ShieldCheck,
} from "lucide-react";
import { SKILL_DOWNLOADS, TOTAL_SKILL_DOWNLOADS } from "../skills/downloads";
import "../skills.css";

export default function PaginaSkillDownloads() {
  useEffect(() => {
    document.title = "Downloads de skills · Arquimedes";
  }, []);

  return (
    <main className="skills-page downloads-page" id="conteudo-principal">
      <a className="skills-skip" href="#conteudo-principal">
        Ir para o conteúdo
      </a>

      <header className="skills-topo">
        <Link
          className="skills-mark"
          href="/"
          aria-label="Arquimedes, página inicial"
        >
          <span className="skills-mark-symbol" aria-hidden="true">
            A
          </span>
          <span className="skills-mark-texto">
            <strong>ARQUIMEDES</strong>
            <small>ACERVO DE SKILLS</small>
          </span>
        </Link>
        <nav className="skills-nav" aria-label="Navegação do acervo">
          <Link href="/">Sistema</Link>
          <Link href="/skills">Acervo</Link>
          <Link href="/skills/downloads">Downloads</Link>
        </nav>
        <Link className="skills-cta" href="/login">
          Acessar a plataforma
        </Link>
      </header>

      <section className="skills-hero downloads-hero">
        <div className="skills-hero-inner downloads-hero-inner">
          <div>
            <p className="skills-kicker">Downloads · uso livre com créditos</p>
            <h1>Skills para baixar e instalar.</h1>
            <p className="skills-lede">
              {TOTAL_SKILL_DOWNLOADS} skills canônicas de engenharia civil e
              planejamento, em formato Agent Skills. Baixe o ZIP, instale na
              pasta de skills do seu agente e teste com um caso real.
            </p>
            <div className="skills-hero-actions">
              <a className="skills-btn" href="#downloads">
                <Download size={18} /> Ver skills
              </a>
              <Link className="skills-btn secondary" href="/skills">
                <ArrowLeft size={18} /> Ver acervo
              </Link>
            </div>
          </div>

          <aside className="skills-board" aria-label="Resumo dos downloads">
            <div className="skills-board-topo">
              <span>DOWNLOADS / PACKAGE</span>
              <span>
                {TOTAL_SKILL_DOWNLOADS} / {TOTAL_SKILL_DOWNLOADS}
              </span>
            </div>
            <div className="skills-stats">
              <div className="skills-stat">
                <strong>{TOTAL_SKILL_DOWNLOADS}</strong>
                <span>ZIPs independentes</span>
              </div>
              <div className="skills-stat">
                <strong>0</strong>
                <span>cobrança por download</span>
              </div>
              <div className="skills-stat">
                <strong>3</strong>
                <span>agentes mapeados</span>
              </div>
              <div className="skills-stat">
                <strong>100%</strong>
                <span>com INSTALL.md</span>
              </div>
            </div>
            <p className="skills-board-note">
              Cada ZIP tem SKILL.md, referências quando existirem, INSTALL.md e
              manifest.json. Extraia e instale a pasta, não o ZIP.
            </p>
            <div className="skills-board-rodape">
              <span>USO LIVRE + CRÉDITOS</span>
              <span>SEM AUTOCAD</span>
            </div>
          </aside>
        </div>
      </section>

      <section className="skills-catalogo downloads-section" id="downloads">
        <div className="skills-toolbar downloads-toolbar">
          <div>
            <p className="skills-kicker">Pacotes</p>
            <h2 className="downloads-title">
              Baixe a skill que você quer usar.
            </h2>
          </div>
          <a
            className="downloads-all"
            href="/downloads/skills/Skills-Engenharia-Downloads.zip"
            download
          >
            <ArrowDownToLine size={18} /> Baixar pacote completo
          </a>
        </div>

        <div className="downloads-grid">
          {SKILL_DOWNLOADS.map((skill, index) => (
            <article className="downloads-card" key={skill.slug}>
              <div className="downloads-card-top">
                <span className="downloads-numero">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span className="downloads-badge">Livre + créditos</span>
              </div>
              <div className="downloads-icon">
                <HardHat size={22} strokeWidth={1.6} />
              </div>
              <h3>{skill.title}</h3>
              <p className="downloads-slug">{skill.slug}</p>
              <p>{skill.description}</p>
              <div className="downloads-card-foot">
                <span>ZIP · SKILL.md + INSTALL.md</span>
                <a
                  href={skill.zip}
                  download
                  aria-label={`Baixar ${skill.title}`}
                >
                  <Download size={18} />
                </a>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section className="downloads-info">
        <div className="downloads-info-inner">
          <p className="skills-kicker">Instalação</p>
          <h2>Como instalar e testar.</h2>
          <div className="downloads-steps">
            <div>
              <span className="downloads-step-numero">1</span>
              <h3>Extraia e copie a pasta</h3>
              <p>
                Baixe o ZIP, extraia e copie a pasta que contém{" "}
                <code>SKILL.md</code>. Não instale o ZIP como se fosse a skill.
              </p>
            </div>
            <div>
              <span className="downloads-step-numero">2</span>
              <h3>Coloque na pasta do agente</h3>
              <p>
                <strong>AionUi:</strong> copie e importe/registre a pasta.
                Copiar para o disco não basta; confirme em{" "}
                <code>config skills list</code>.
              </p>
              <p>
                <strong>Hermes:</strong> copie para a pasta de skills do Hermes
                e reinicie.
              </p>
              <p>
                <strong>Outros agentes:</strong> use o instalador oficial ou
                copie a pasta para o diretório de skills, mantendo{" "}
                <code>SKILL.md</code> e subpastas.
              </p>
            </div>
            <div>
              <span className="downloads-step-numero">3</span>
              <h3>Teste com um caso real</h3>
              <p>
                Peça um pedido pequeno e confira se a skill aciona, usa os dados
                corretos e entrega o formato esperado. Se não acionar, reinicie
                e confira o caminho/registro.
              </p>
            </div>
          </div>
          <p className="downloads-note">
            <ShieldCheck size={18} />
            <span>
              Não renomeie a pasta sem atualizar o <code>name</code> do
              SKILL.md. Em Linux/macOS, maiúsculas e minúsculas importam.
            </span>
          </p>
        </div>
      </section>

      <section className="downloads-credits">
        <div className="downloads-credits-inner">
          <p className="skills-kicker">Créditos e licença</p>
          <h2>Uso livre, com crédito.</h2>
          <p>
            Estas 23 skills são de uso livre para clientes e consultores do Arquimedes, sem cobrança por download.
            Mantenha os créditos aos autores e fontes ao redistribuir.
            <a href="/downloads/skills/CREDITOS.md">Ver créditos completos</a>.
          </p>
          <ul>
            <li>
              <strong>Skills canônicas:</strong> 17 de construção e 6 de
              engenharia, em
              <code> 07-skills-elevadas</code>, baseadas no acervo AionUi e
              Hermes.
            </li>
            <li>
              <strong>Autorias/metadados:</strong> AIONUICLONE,
              datadrivenconstruction, AionUi e Hermes, além dos contribuidores
              dos acervos originais.
            </li>
            <li>
              <strong>Pacote portátil:</strong> gerado por{" "}
              <code>06-ferramentas/exportar_pacote_portatil.py</code>a partir da
              fonte canônica.
            </li>
            <li>
              <strong>Licença:</strong> MIT declarada nas skills com metadado;
              as demais estão disponibilizadas por uso livre com créditos. Esta
              página não substitui uma licença legal.
            </li>
          </ul>
          <p className="downloads-fine">
            Não é AutoCAD, não executa a skill e não substitui revisão técnica,
            aprovação ou controle formal. Dados de exemplo são fictícios.
          </p>
        </div>
      </section>

      <footer className="skill-footer">
        <span>ARQUIMEDES / DOWNLOADS DE SKILLS</span>
        <span>{TOTAL_SKILL_DOWNLOADS} skills · uso livre com créditos</span>
        <span>
          <Check size={13} style={{ verticalAlign: "-2px", marginRight: 6 }} />
          Pacote Agent Skills
        </span>
      </footer>
    </main>
  );
}
