import { useEffect } from "react";
import { Link, useParams } from "wouter";
import { ArrowLeft, Check, FileCode2 } from "lucide-react";
import { SKILL_BY_SLUG, TOTAL_CANONICAS, TOTAL_REGISTROS, TOTAL_SKILLS, type SkillCategoria } from "../skills/catalog";
import "../skills.css";

const CATEGORY_LABEL: Record<SkillCategoria, string> = {
  construcao: "Construção",
  engenharia: "Engenharia",
  operacao: "Operação",
  plataforma: "Plataforma",
  oficina: "Oficina",
};

export default function PaginaSkillDetalhe() {
  const { slug } = useParams<{ slug: string }>();
  const skill = slug ? SKILL_BY_SLUG.get(slug) : undefined;

  useEffect(() => {
    document.title = skill ? `${skill.title} · Acervo de skills` : "Skill não encontrada · Arquimedes";
  }, [skill]);

  if (!skill) {
    return (
      <main className="skills-page">
        <header className="skills-topo">
          <Link className="skills-mark" href="/" aria-label="Arquimedes, página inicial">
            <span className="skills-mark-symbol" aria-hidden="true">A</span>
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
        </header>
        <div className="skill-empty-detail">
          <p className="skills-kicker">404 / skill</p>
          <h1>Skill não encontrada.</h1>
          <p>O caminho pode ter mudado. Volte ao acervo para buscar outra.</p>
          <Link className="skills-btn" href="/skills" style={{ marginTop: 24 }}>
            <ArrowLeft size={18} /> Voltar ao acervo
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="skills-page skill-detalhe" id="conteudo-principal">
      <a className="skills-skip" href="#conteudo-principal">Ir para o conteúdo</a>

      <header className="skills-topo">
        <Link className="skills-mark" href="/" aria-label="Arquimedes, página inicial">
          <span className="skills-mark-symbol" aria-hidden="true">A</span>
          <span className="skills-mark-texto">
            <strong>ARQUIMEDES</strong>
            <small>ACERVO DE SKILLS</small>
          </span>
        </Link>
        <nav className="skills-nav" aria-label="Navegação do acervo">
          <Link href="/">Sistema</Link>
          <Link href="/skills">Acervo</Link>
        </nav>
        <Link className="skills-cta" href="/login">Acessar a plataforma</Link>
      </header>

      <section className="skill-detalhe-hero">
        <div className="skill-detalhe-inner">
          <div>
            <Link className="skill-back" href="/skills">
              <ArrowLeft size={16} /> Voltar ao acervo
            </Link>
            <p className="skills-kicker">{CATEGORY_LABEL[skill.categoria]} / {skill.origem}</p>
            <h1>{skill.title}</h1>
            <p className="skill-descricao">{skill.descricao}</p>
            <div className="skill-meta">
              <span>{skill.canonica ? "Canônica" : "Registro"}</span>
              <span>{skill.linhas} linhas</span>
              <span>{skill.arquivos} arquivos</span>
              <span>{skill.registros} registros</span>
            </div>
          </div>

          <aside className="skill-ficha">
            <h2>Ficha técnica</h2>
            <dl>
              <div>
                <dt>Origem</dt>
                <dd>{skill.origem}{skill.canonica ? " · 07-skills-elevadas" : ""}</dd>
              </div>
              <div>
                <dt>Categoria</dt>
                <dd>{CATEGORY_LABEL[skill.categoria]}</dd>
              </div>
              <div>
                <dt>Dependências</dt>
                <dd>{skill.dependencias || "Nenhuma declarada no frontmatter."}</dd>
              </div>
              <div>
                <dt>Fonte</dt>
                <dd><code>{skill.fonte || "—"}</code></dd>
              </div>
              <div>
                <dt>Consolidação</dt>
                <dd>{TOTAL_SKILLS} skills · {TOTAL_CANONICAS} canônicas · {TOTAL_REGISTROS} registros</dd>
              </div>
            </dl>
          </aside>
        </div>
      </section>

      <div className="skill-corpo">
        <section className="skill-secao">
          <h2>O que é</h2>
          <p>{skill.descricao}</p>
        </section>

        <section className="skill-secao">
          <h2>Quando usar</h2>
          {skill.quandoUsar.length > 0 ? (
            <ul>
              {skill.quandoUsar.map((item) => <li key={item}>{item}</li>)}
            </ul>
          ) : (
            <p>Leia o SKILL.md para o gatilho exato. Este acervo indexa a descrição e as seções disponíveis; quando não há seção estruturada, a descrição é o resumo confiável.</p>
          )}
        </section>

        {skill.naoUsar ? (
          <section className="skill-secao skill-aviso">
            <h2>Não usar para</h2>
            <p>{skill.naoUsar}</p>
          </section>
        ) : (
          <section className="skill-secao">
            <h2>Escopo</h2>
            <p>Mantenha o escopo do SKILL.md: se o pedido não cai no que este skill descreve, use outra skill ou trate como trabalho de engenharia fora do acervo.</p>
          </section>
        )}

        {skill.fluxo.length > 0 ? (
          <section className="skill-secao">
            <h2>Fluxo</h2>
            <ol>
              {skill.fluxo.map((item) => <li key={item}>{item}</li>)}
            </ol>
          </section>
        ) : (
          <section className="skill-secao">
            <h2>Fluxo</h2>
            <p>O SKILL.md não traz um fluxo numerado separado. Siga a sequência de execução descrita no próprio arquivo e valide o resultado antes de entregar.</p>
          </section>
        )}

        {skill.secoes.length > 0 ? (
          <section className="skill-secao">
            <h2>Estrutura do SKILL.md</h2>
            <div className="skill-secoes">
              {skill.secoes.map((secao) => <span key={secao}>{secao}</span>)}
            </div>
          </section>
        ) : null}

        {skill.dependencias ? (
          <section className="skill-secao">
            <h2>Dependências</h2>
            <p>{skill.dependencias}</p>
          </section>
        ) : null}

        <details className="skill-secao">
          <summary>Registros no acervo <span>({skill.registros})</span></summary>
          <div className="skill-secoes" style={{ marginTop: 16 }}>
            {skill.fontes.map((fonte) => <span key={fonte}>{fonte}</span>)}
          </div>
        </details>
      </div>

      <footer className="skill-footer">
        <span>ARQUIMEDES / ACERVO DE SKILLS</span>
        <span>{TOTAL_SKILLS} skills únicas · {TOTAL_CANONICAS} canônicas · {TOTAL_REGISTROS} registros</span>
        <span>
          <Link className="skills-footer-link" href="/skills/downloads">Downloads</Link>
          <Check size={13} style={{ verticalAlign: "-2px", marginRight: 6 }} />
          Fonte local indexada
        </span>
      </footer>
    </main>
  );
}
