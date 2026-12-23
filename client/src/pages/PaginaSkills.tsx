import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "wouter";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Boxes,
  Cpu,
  HardHat,
  Search,
  Wrench,
  Workflow,
} from "lucide-react";
import {
  SKILLS,
  SKILL_BY_SLUG,
  TOTAL_CANONICAS,
  TOTAL_REGISTROS,
  TOTAL_SKILLS,
  type SkillCategoria,
} from "../skills/catalog";
import "../skills.css";

const CATEGORIAS: Array<{
  key: SkillCategoria | "todas";
  label: string;
  icon: typeof Boxes;
}> = [
  { key: "todas", label: "Todas", icon: BookOpen },
  { key: "construcao", label: "Construção", icon: Boxes },
  { key: "engenharia", label: "Engenharia", icon: HardHat },
  { key: "operacao", label: "Operação", icon: Workflow },
  { key: "plataforma", label: "Plataforma", icon: Cpu },
];

const CATEGORY_LABEL: Record<SkillCategoria, string> = {
  construcao: "Construção",
  engenharia: "Engenharia",
  operacao: "Operação",
  plataforma: "Plataforma",
  oficina: "Oficina",
};

function CategoriaIcon({ categoria }: { categoria: SkillCategoria }) {
  if (categoria === "construcao") return <Boxes size={22} strokeWidth={1.6} />;
  if (categoria === "engenharia") return <HardHat size={22} strokeWidth={1.6} />;
  if (categoria === "operacao") return <Workflow size={22} strokeWidth={1.6} />;
  if (categoria === "plataforma") return <Cpu size={22} strokeWidth={1.6} />;
  return <Wrench size={22} strokeWidth={1.6} />;
}

export default function PaginaSkills() {
  const [busca, setBusca] = useState("");
  const [categoria, setCategoria] = useState<SkillCategoria | "todas">("todas");

  useEffect(() => {
    document.title = `Acervo de skills · Arquimedes`;
  }, []);

  const filtradas = useMemo(() => {
    const alvo = busca.trim().toLowerCase();
    return SKILLS.filter((skill) => {
      const okCategoria = categoria === "todas" || skill.categoria === categoria;
      const alvoTexto = `${skill.name} ${skill.title} ${skill.descricao} ${skill.fonte}`.toLowerCase();
      return okCategoria && (!alvo || alvoTexto.includes(alvo));
    });
  }, [busca, categoria]);

  return (
    <main className="skills-page" id="conteudo-principal">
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
          <Link href="/skills/downloads">Downloads</Link>
        </nav>
        <Link className="skills-cta" href="/login">Acessar a plataforma</Link>
      </header>

      <section className="skills-hero">
        <div className="skills-hero-inner">
          <div>
            <p className="skills-kicker">Acervo · engenharia e planejamento</p>
            <h1>Cada skill com um escopo. Nenhuma no escuro.</h1>
            <p className="skills-lede">
              {TOTAL_SKILLS} skills únicas, {TOTAL_CANONICAS} canônicas e {TOTAL_REGISTROS} registros no acervo.
              Abra uma skill para ver o que ela faz, quando usar, o que não fazer e de onde vem.
            </p>
            <div className="skills-hero-actions">
              <a className="skills-btn" href="#catalogo">
                Explorar skills
                <ArrowRight size={18} />
              </a>
              <Link className="skills-btn secondary" href="/skills/downloads">
                <ArrowDownToLine size={18} /> Baixar skills
              </Link>
              <Link className="skills-btn secondary" href="/">
                Voltar ao sistema
              </Link>
            </div>
          </div>

          <aside className="skills-board" aria-label="Resumo do acervo">
            <div className="skills-board-topo">
              <span>ACERVO / 2026</span>
              <span>{TOTAL_SKILLS} / {TOTAL_SKILLS}</span>
            </div>
            <div className="skills-stats">
              <div className="skills-stat">
                <strong>{TOTAL_SKILLS}</strong>
                <span>skills únicas</span>
              </div>
              <div className="skills-stat">
                <strong>{TOTAL_CANONICAS}</strong>
                <span>canônicas em 07-skills-elevadas</span>
              </div>
              <div className="skills-stat">
                <strong>{TOTAL_REGISTROS}</strong>
                <span>registros de SKILL.md no acervo</span>
              </div>
              <div className="skills-stat">
                <strong>4</strong>
                <span>frentes de categoria</span>
              </div>
            </div>
            <p className="skills-board-note">
              O acervo é indexado a partir dos SKILL.md. A página não executa a skill nem substitui a leitura do arquivo original.
            </p>
            <div className="skills-board-rodape">
              <span>FONTE LOCAL / CATALOGO</span>
              <span>{TOTAL_SKILLS} ENTRADAS ÚNICAS</span>
            </div>
          </aside>
        </div>
      </section>

      <section className="skills-catalogo" id="catalogo">
        <div className="skills-toolbar">
          <label className="skills-search">
            <Search size={18} />
            <input
              type="search"
              value={busca}
              onChange={(event) => setBusca(event.target.value)}
              placeholder="Buscar por nome, descrição ou caminho..."
              aria-label="Buscar skill"
            />
          </label>
          <div className="skills-filters" role="group" aria-label="Filtrar por categoria">
            {CATEGORIAS.map((item) => {
              const Icone = item.icon;
              return (
                <button
                  key={item.key}
                  type="button"
                  className={`skills-filter${categoria === item.key ? " active" : ""}`}
                  onClick={() => setCategoria(item.key)}
                  aria-pressed={categoria === item.key}
                >
                  <Icone size={14} style={{ verticalAlign: "-2px", marginRight: 6 }} />
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="skills-result">
          <span><strong>{filtradas.length}</strong> skills no resultado</span>
          <span>Ordem: acervo</span>
        </div>

        {filtradas.length > 0 ? (
          <div className="skills-grid">
            {filtradas.map((skill, index) => (
              <Link className="skill-card" href={`/skills/${skill.slug}`} key={skill.slug}>
                <div className="skill-card-top">
                  <span className="skill-numero">{String(index + 1).padStart(2, "0")}</span>
                  <span className="skill-badge">{skill.canonica ? "Canônica" : skill.origem}</span>
                </div>
                <div className="skill-icon"><CategoriaIcon categoria={skill.categoria} /></div>
                <h2>{skill.title}</h2>
                <p>{skill.descricao}</p>
                <div className="skill-card-foot">
                  <span>{CATEGORY_LABEL[skill.categoria]} · {skill.registros} reg.</span>
                  <ArrowRight size={18} />
                </div>
              </Link>
            ))}
          </div>
        ) : (
          <div className="skill-empty">
            Nenhuma skill encontrada para esse filtro. Limpe a busca ou escolha “Todas”.
          </div>
        )}
      </section>

      <footer className="skill-footer">
        <span>ARQUIMEDES / ACERVO DE SKILLS</span>
        <span>{TOTAL_SKILLS} skills únicas · {TOTAL_CANONICAS} canônicas · {TOTAL_REGISTROS} registros</span>
        <span>NÃO É AUTOCAD · NÃO EXECUTA SKILL</span>
      </footer>
    </main>
  );
}
