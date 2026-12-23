import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";

const DURACAO_MS = 11000;

export function DemonstradorPlanta() {
  const [progress, setProgress] = useState(0);
  const [running, setRunning] = useState(true);
  const [epoch, setEpoch] = useState(0);
  const [camadas, setCamadas] = useState({ paredes: true, eletrica: true, cotas: true });
  const progressRef = useRef(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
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
    if (progressRef.current >= 100) desenhar();
    else setRunning(value => !value);
  };

  const alternarCamada = (chave: keyof typeof camadas) => {
    setCamadas(value => ({ ...value, [chave]: !value[chave] }));
  };

  const avancar = (inicio: number, fim: number) =>
    Math.max(0, Math.min(1, (progress - inicio) / (fim - inicio)));
  const dash = (inicio: number, fim: number) => 1 - avancar(inicio, fim);

  const pct = Math.round(progress);
  const comando =
    progress < 8 ? "LINE" : progress < 64 ? "OFFSET" : progress < 80 ? "DIMLINEAR" : "HATCH";
  const servicos = progress > 90;

  const status =
    progress < 8
      ? "Comandando linha"
      : progress < 64
        ? "Desenhando paredes e ambientes"
        : progress < 80
          ? "Adicionando cotas"
          : progress < 95
            ? "Gerando quantitativo"
            : "Pronto para revisão";

  return (
    <div className="demo-planta">
      <div className="demo-cad-topo">
        <div className="demo-cad-marca">
          <span className="demo-cad-logo">⌂</span>
          <span>ARQUIMEDES</span>
          <small>CAD</small>
        </div>
        <div className="demo-cad-abas">
          <span>MODEL</span>
          <span>LAYOUT 1</span>
        </div>
        <span className="demo-cad-estado">MODEL</span>
      </div>

      <div className="demo-cad-linha">
        <div className="demo-cad-visores">
          <div className="demo-layers" aria-label="Camadas do desenho">
            <div className="demo-layers-titulo">CAMADAS</div>
            <button type="button" className={`demo-camada ${camadas.paredes ? "on" : ""}`} onClick={() => alternarCamada("paredes")} aria-pressed={camadas.paredes}>
              <i className="demo-camada-ponto demo-camada-parede" />
              <span>PAREDES</span><b>01</b>
            </button>
            <button type="button" className={`demo-camada ${camadas.eletrica ? "on" : ""}`} onClick={() => alternarCamada("eletrica")} aria-pressed={camadas.eletrica}>
              <i className="demo-camada-ponto demo-camada-eletrica" />
              <span>ELÉTRICA</span><b>02</b>
            </button>
            <button type="button" className={`demo-camada ${camadas.cotas ? "on" : ""}`} onClick={() => alternarCamada("cotas")} aria-pressed={camadas.cotas}>
              <i className="demo-camada-ponto demo-camada-cota" />
              <span>COTAS</span><b>03</b>
            </button>
            <div className="demo-layers-rodape">LOCK / OFF</div>
          </div>

          <div className="demo-viewport">
            <div className="demo-viewport-topo">
              <span>CANVAS</span>
              <span>SNAP ON</span>
              <span>ORTHO ON</span>
            </div>
            <svg
              className="demo-drawing"
              viewBox="0 0 620 430"
              role="img"
              aria-label="Demonstração de uma planta de obra sendo desenhada em CAD, com paredes, tomadas e medidas"
            >
              <defs>
                <pattern id="demo-grade" width="24" height="24" patternUnits="userSpaceOnUse">
                  <path d="M24 0H0V24" fill="none" stroke="rgba(29, 95, 120, .12)" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="620" height="430" fill="url(#demo-grade)" />

              <g className="demo-paredes">
                <path d="M80 350 H540" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(0, 8)} />
                <path d="M540 350 V70" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(8, 16)} />
                <path d="M540 70 H80" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(16, 24)} />
                <path d="M80 70 V350" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(24, 32)} />
                <path d="M220 70 V210" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(32, 40)} />
                <path d="M220 210 H380" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(40, 48)} />
                <path d="M380 210 V350" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(48, 56)} />
              </g>

              <g
                className="demo-eletrica"
                opacity={camadas.eletrica && progress > 64 ? 1 : 0}
                style={{ transition: "opacity .45s ease" }}
              >
                <path d="M120 120 H500 M120 300 H500" fill="none" stroke="var(--demo-eletrica)" strokeWidth="1.4" strokeDasharray="5 7" opacity=".9" />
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
                opacity={camadas.cotas && progress > 80 ? 1 : 0}
                style={{ transition: "opacity .5s ease" }}
              >
                <path d="M80 390 H540" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M80 382 V398 M220 382 V398 M380 382 V398 M540 382 V398" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M60 70 V350" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M52 70 H68 M52 210 H68 M52 350 H68" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <text x="120" y="414" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">6,0 m</text>
                <text x="260" y="414" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace">16,0 m</text>
                <text x="30" y="190" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" transform="rotate(-90 30 190)">12,0 m</text>
                <rect x="430" y="365" width="150" height="44" fill="#fff" stroke="rgba(29, 95, 120, .22)" />
                <text x="440" y="383" fill="#355364" fontSize="8" fontFamily="ui-monospace, monospace">ARQUIMEDES / PLANTA 01</text>
                <text x="440" y="396" fill="#355364" fontSize="8" fontFamily="ui-monospace, monospace">REV 00 · 2026</text>
              </g>
            </svg>

            <div className="demo-comando">
              <span className="demo-prompt">Command:</span>
              <span className="demo-comando-texto">{comando}</span>
              <span className="demo-cursor" aria-hidden="true" />
            </div>
            <div className="demo-statusbar">
              <span>X 120.0</span>
              <span>Y 80.0</span>
              <span>Z 0.0</span>
              <span>POLY</span>
            </div>
          </div>
        </div>

        <div className="demo-extracao">
          <div className="demo-excel-topo">
            <span className="demo-excel-logo">EXCEL</span>
            <span className="demo-excel-arquivo">quantitativo.xlsx</span>
            <span className="demo-excel-abas">
              <i className="on" /> Quantitativo
              <i /> Planilha
            </span>
          </div>
          <div className="demo-excel-fabrica">
            <span>Fórmula</span>
            <code>=SOMA(D2:D4)</code>
            <b>72,5</b>
          </div>
          <div className="demo-excel-tabela">
            <table>
              <thead>
                <tr><th>CAMADA</th><th>SERVIÇO</th><th>UN</th><th>QTD</th><th>OBS</th></tr>
              </thead>
              <tbody>
                <tr style={{ opacity: progress > 70 ? 1 : 0 }}>
                  <td>PAREDES</td><td>Paredes internas</td><td>ML</td><td>42,0</td><td>revisar</td>
                </tr>
                <tr style={{ opacity: progress > 80 ? 1 : 0 }}>
                  <td>ELÉTRICA</td><td>Tomadas</td><td>UN</td><td>12</td><td>revisar</td>
                </tr>
                <tr style={{ opacity: progress > 90 ? 1 : 0 }}>
                  <td>PISO</td><td>Piso acabado</td><td>M²</td><td>18,5</td><td>revisar</td>
                </tr>
                <tr className="demo-total">
                  <td colSpan={3}>TOTAL</td><td>72,5</td><td>—</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div className="demo-excel-rodape">
            <span>PRÉVIA DO EXTRATOR</span>
            <span>UNIDADES A CONFIRMAR</span>
          </div>
        </div>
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