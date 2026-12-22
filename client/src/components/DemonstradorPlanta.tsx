import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";

const DURACAO_MS = 9000;

export function DemonstradorPlanta() {
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const progressRef = useRef(0);
  const reduceMotion = useRef(false);

  useEffect(() => {
    reduceMotion.current = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduceMotion.current) {
      progressRef.current = 100;
      setProgress(100);
      setRunning(false);
    }
  }, []);

  useEffect(() => {
    if (!running) return;
    const inicio = performance.now() - (progressRef.current / 100) * DURACAO_MS;
    let frame = 0;

    const tick = (agora: number) => {
      const proximo = Math.min(100, ((agora - inicio) / DURACAO_MS) * 100);
      progressRef.current = proximo;
      setProgress(proximo);
      if (proximo < 100) {
        frame = requestAnimationFrame(tick);
      } else {
        setRunning(false);
      }
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [running, epoch]);

  const desenhar = () => {
    progressRef.current = 0;
    setProgress(0);
    setRunning(true);
    setEpoch(value => value + 1);
  };

  const alternar = () => {
    if (progressRef.current >= 100) {
      desenhar();
    } else {
      setRunning(value => !value);
    }
  };

  const pct = Math.round(progress);
  const status =
    progress < 1
      ? "Iniciando a planta"
      : progress < 55
        ? "Desenhando paredes e ambientes"
        : progress < 80
          ? "Marcando tomadas e serviços"
          : progress < 95
            ? "Medindo e adicionando cotas"
            : "Planta pronta para revisão";

  const offset = 1 - progress / 100;
  const servicos = progress > 90;

  return (
    <div className="demo-planta">
      <div className="demo-planta-topo">
        <div>
          <span className="demo-ponto" />
          <span>DEMONSTRAÇÃO · AUTO CAD → PLANTA</span>
        </div>
        <strong>{pct}%</strong>
      </div>

      <div className="demo-planta-corpo">
        <svg
          className="demo-drawing"
          viewBox="0 0 620 430"
          role="img"
          aria-label="Demonstração de uma planta de obra sendo desenhada, com paredes, tomadas e medidas"
        >
          <defs>
            <pattern id="demo-grade" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M24 0H0V24" fill="none" stroke="rgba(142, 199, 218, .12)" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="620" height="430" fill="url(#demo-grade)" />

          <g className="demo-paredes">
            <path
              d="M80 70 H540 V350 H80 Z"
              pathLength={1}
              fill="none"
              stroke="var(--demo-parede)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray="1"
              strokeDashoffset={offset}
            />
            <path
              d="M220 70 V350 M380 70 V350 M80 210 H220 M380 210 H540"
              pathLength={1}
              fill="none"
              stroke="var(--demo-parede)"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeDasharray="1"
              strokeDashoffset={offset}
            />
          </g>

          <g
            className="demo-eletrica"
            opacity={progress > 55 ? 1 : 0}
            style={{ transition: "opacity .45s ease" }}
          >
            <path
              d="M120 120 H500 M120 300 H500"
              fill="none"
              stroke="var(--demo-eletrica)"
              strokeWidth="1.4"
              strokeDasharray="5 7"
              opacity=".8"
            />
            <circle cx="160" cy="120" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="240" cy="120" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="320" cy="120" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="400" cy="120" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="160" cy="300" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="240" cy="300" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="320" cy="300" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="400" cy="300" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="220" cy="210" r="4.5" fill="var(--demo-eletrica)" />
            <circle cx="380" cy="210" r="4.5" fill="var(--demo-eletrica)" />
          </g>

          <g
            className="demo-cotas"
            opacity={progress > 80 ? 1 : 0}
            style={{ transition: "opacity .5s ease" }}
          >
            <path d="M80 390 H540" stroke="var(--demo-cota)" strokeWidth="1.2" />
            <path d="M80 382 V398 M220 382 V398 M380 382 V398 M540 382 V398" stroke="var(--demo-cota)" strokeWidth="1.2" />
            <path d="M60 70 V350" stroke="var(--demo-cota)" strokeWidth="1.2" />
            <path d="M52 70 H68 M52 210 H68 M52 350 H68" stroke="var(--demo-cota)" strokeWidth="1.2" />
            <text x="120" y="414" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">6,0 m</text>
            <text x="260" y="414" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">16,0 m</text>
            <text x="30" y="190" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" transform="rotate(-90 30 190)">12,0 m</text>
          </g>
        </svg>

        <aside className="demo-lista" aria-label="Serviços que o extrator leria da planta">
          <div className="demo-lista-cabeca">
            <span>SAÍDA DO EXTRATOR</span>
            <b>REVISÃO</b>
          </div>
          <ul>
            <li style={{ opacity: progress > 45 ? 1 : 0 }}>
              <span>Paredes</span><strong>{Math.round(progress * 0.42)} m</strong>
            </li>
            <li style={{ opacity: progress > 65 ? 1 : 0 }}>
              <span>Elétrica</span><strong>{Math.round(progress * 0.12)} tomadas</strong>
            </li>
            <li style={{ opacity: progress > 75 ? 1 : 0 }}>
              <span>Piso</span><strong>{Math.round(progress * 0.18)} m²</strong>
            </li>
          </ul>
          <p className="demo-observacao">
            {servicos
              ? "Unidades e quantidades confirmadas pelo engenheiro antes de virar EAP."
              : "O extrator lê apenas o que existe no DXF; o que não está desenhado não vira serviço."}
          </p>
          <div className="demo-rodape">
            <span>DEMONSTRAÇÃO</span>
            <span>NÃO É AUTOCAD</span>
          </div>
        </aside>
      </div>

      <div className="demo-controles">
        <button type="button" onClick={alternar}>
          {running ? <Pause size={15} /> : <Play size={15} />}
          {running ? "Pausar" : "Retomar"}
        </button>
        <button type="button" onClick={desenhar}>
          <RotateCcw size={15} /> Desenhar de novo
        </button>
        <span className="demo-status" role="status">{status}</span>
      </div>
    </div>
  );
}