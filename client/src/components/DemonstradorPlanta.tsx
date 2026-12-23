import { useEffect, useRef, useState } from "react";
import { Pause, Play, RotateCcw } from "lucide-react";

const DURACAO_MS = 19000;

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
    progress < 8 ? "LINE" : progress < 74 ? "OFFSET" : progress < 86 ? "DIMLINEAR" : progress < 96 ? "HATCH" : "PLANTA PRONTA";
  const servicos = progress > 92;

  const status =
    progress < 8
      ? "Comandando linha"
      : progress < 74
        ? "Desenhando paredes e ambientes"
        : progress < 86
          ? "Adicionando portas, janelas e tomadas"
          : progress < 96
            ? "Adicionando cotas e rótulos"
            : progress < 99
              ? "Gerando quantitativo"
              : "Planta baixa pronta";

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
              viewBox="0 0 620 460"
              role="img"
              aria-label="Demonstração de uma planta baixa completa sendo desenhada em CAD, com paredes, divisórias, portas, janelas, tomadas e cotas"
            >
              <defs>
                <pattern id="demo-grade" width="24" height="24" patternUnits="userSpaceOnUse">
                  <path d="M24 0H0V24" fill="none" stroke="rgba(29, 95, 120, .12)" strokeWidth="1" />
                </pattern>
              </defs>
              <rect width="620" height="460" fill="url(#demo-grade)" />

              <g className="demo-paredes">
                <path d="M80 350 H540" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(0, 12)} />
                <path d="M540 350 V70" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(12, 24)} />
                <path d="M540 70 H80" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(24, 36)} />
                <path d="M80 70 V350" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="3" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(36, 48)} />
                <path d="M250 70 V350" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(48, 58)} />
                <path d="M250 210 H540" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(58, 66)} />
                <path d="M380 210 V350" pathLength={1} fill="none" stroke="var(--demo-parede)" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="1" strokeDashoffset={dash(66, 74)} />
              </g>

              <g
                className="demo-aberturas"
                opacity={progress > 74 ? 1 : 0}
                style={{ transition: "opacity .35s ease" }}
              >
                <rect x="140" y="347" width="46" height="6" fill="#fbfcfd" />
                <path d="M140 350 V312" fill="none" stroke="#355364" strokeWidth="1.4" />
                <rect x="77" y="250" width="6" height="46" fill="#fbfcfd" />
                <path d="M80 250 H112" fill="none" stroke="#355364" strokeWidth="1.4" />
                <rect x="400" y="67" width="46" height="6" fill="#fbfcfd" />
                <path d="M400 70 V102" fill="none" stroke="#355364" strokeWidth="1.4" />
                <rect x="247" y="120" width="6" height="46" fill="#fbfcfd" />
                <path d="M250 120 H282" fill="none" stroke="#355364" strokeWidth="1.4" />
                <rect x="300" y="207" width="46" height="6" fill="#fbfcfd" />
                <path d="M300 210 V242" fill="none" stroke="#355364" strokeWidth="1.4" />
                <rect x="377" y="250" width="6" height="46" fill="#fbfcfd" />
                <path d="M380 250 H412" fill="none" stroke="#355364" strokeWidth="1.4" />
                <path d="M120 66 H200 M120 74 H200" fill="none" stroke="#355364" strokeWidth="1.2" />
                <path d="M536 120 V200 M544 120 V200" fill="none" stroke="#355364" strokeWidth="1.2" />
                <path d="M300 346 H420 M300 354 H420" fill="none" stroke="#355364" strokeWidth="1.2" />
                <path d="M76 120 V180 M84 120 V180" fill="none" stroke="#355364" strokeWidth="1.2" />
              </g>

              <g
                className="demo-eletrica"
                opacity={camadas.eletrica && progress > 84 ? 1 : 0}
                style={{ transition: "opacity .45s ease" }}
              >
                <path d="M120 120 H500 M120 300 H500" fill="none" stroke="var(--demo-eletrica)" strokeWidth="1.4" strokeDasharray="5 7" opacity=".9" />
                <circle cx="160" cy="120" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="240" cy="120" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="320" cy="120" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="400" cy="120" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="480" cy="120" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="160" cy="300" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="240" cy="300" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="320" cy="300" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="400" cy="300" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="480" cy="300" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="220" cy="210" r="4.5" fill="var(--demo-eletrica)" />
                <circle cx="380" cy="210" r="4.5" fill="var(--demo-eletrica)" />
              </g>

              <g
                className="demo-cotas"
                opacity={camadas.cotas && progress > 92 ? 1 : 0}
                style={{ transition: "opacity .5s ease" }}
              >
                <path d="M80 420 H540" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M80 412 V428 M540 412 V428" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M55 70 V350" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M47 70 H63 M47 350 H63" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M250 378 H420" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M250 370 V386 M420 370 V386" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M232 70 V210" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <path d="M224 70 H240 M224 210 H240" stroke="var(--demo-cota)" strokeWidth="1.2" />
                <text x="310" y="444" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle">46,0 m</text>
                <text x="32" y="190" fill="var(--demo-texto)" fontSize="11" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" transform="rotate(-90 32 190)">28,0 m</text>
                <text x="335" y="394" fill="var(--demo-texto)" fontSize="10" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle">17,0 m</text>
                <text x="212" y="140" fill="var(--demo-texto)" fontSize="10" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" transform="rotate(-90 212 140)">12,0 m</text>
                <rect x="430" y="365" width="150" height="44" fill="#fff" stroke="rgba(29, 95, 120, .22)" />
                <text x="440" y="383" fill="#355364" fontSize="8" fontFamily="ui-monospace, monospace">ARQUIMEDES / PLANTA BAIXA 01</text>
                <text x="440" y="396" fill="#355364" fontSize="8" fontFamily="ui-monospace, monospace">1 PAVIMENTO · REV 00 · 2026</text>
              </g>

              <g className="demo-rotulos" opacity={progress > 90 ? 1 : 0} style={{ transition: "opacity .5s ease" }}>
                <text x="165" y="150" fill="#355364" fontSize="13" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" letterSpacing="1.2">SALA</text>
                <text x="165" y="270" fill="#355364" fontSize="13" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" letterSpacing="1.2">QUARENTO</text>
                <text x="395" y="145" fill="#355364" fontSize="13" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" letterSpacing="1.2">COZINHA</text>
                <text x="450" y="280" fill="#355364" fontSize="12" fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace" textAnchor="middle" letterSpacing="1">BANHEIRO</text>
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