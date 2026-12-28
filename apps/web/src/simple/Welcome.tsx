import { findModel, toVehicleParams } from '@crashit/vehicle-db';
import { VEH_COLORS } from '../colors';
import { Icon } from '../components/icons';
import { useStill } from '../store';
import { CarTop } from '../ui-2d/CarTop';
import { emptyCase } from './case';
import { demoCase } from './demo';
import { chooseMode } from './mode';

const K = 17;
const sx = (x: number) => 230 + x * K;
const sy = (y: number) => 210 - y * K;

/** Two cars about to meet at a junction, drawn to scale. */
function Picture() {
  const cars = [
    { id: 'skoda-octavia-3', pose: { x: -7.4, y: -1.8, psi: 0 } },
    { id: 'toyota-yaris-4', pose: { x: 1.8, y: -8, psi: Math.PI / 2 } },
  ];
  return (
    <svg className="welcome-pic" viewBox="0 0 460 420" preserveAspectRatio="xMidYMid slice" aria-hidden>
      <rect width="460" height="420" fill="#c5cbb9" />
      <g fill="#3b3e42">
        <rect x={-300} y={sy(3.6)} width="1060" height={7.2 * K} />
        <rect x={sx(-3.6)} y={-300} width={7.2 * K} height="1020" />
      </g>
      <g stroke="#f3f2ee" strokeWidth="3" fill="none">
        <path d={`M0 ${sy(3.6)}H${sx(-3.6)}V0M460 ${sy(3.6)}H${sx(3.6)}V0M0 ${sy(-3.6)}H${sx(-3.6)}V420M460 ${sy(-3.6)}H${sx(3.6)}V420`} />
        <path strokeDasharray="22 18" d={`M0 ${sy(0)}H${sx(-3.6)}M460 ${sy(0)}H${sx(3.6)}M${sx(0)} 0V${sy(3.6)}M${sx(0)} 420V${sy(-3.6)}`} />
      </g>
      <path d={`M${sx(-4.6)} ${sy(-1.8)}H${sx(1.2)}`} stroke={VEH_COLORS[0]} strokeWidth="4" strokeDasharray="10 8" />
      <path d={`M${sx(1.8)} ${sy(-5.8)}V${sy(-2.4)}`} stroke={VEH_COLORS[1]} strokeWidth="4" strokeDasharray="10 8" />
      <circle cx={sx(1.8)} cy={sy(-1.8)} r="9" fill="#ffd54a" stroke="#17181a" strokeWidth="2" />
      {cars.map((c, i) => {
        const m = findModel(c.id);
        return m && <CarTop key={c.id} v={toVehicleParams(m)} pose={c.pose} color={VEH_COLORS[i]} sx={sx} sy={sy} k={K} />;
      })}
    </svg>
  );
}

export function Welcome() {
  const { setWelcome, setCase, setStep, setAutoSolve } = useStill();
  return (
    <div className="modal-bg">
      <div className="modal welcome" data-testid="welcome">
        <Picture />
        <div className="welcome-text">
          <span className="logo">
            Crash<b>It</b>
          </span>
          <h1>Odtwórz przebieg wypadku</h1>
          <p className="lead">Czego chcesz się dowiedzieć?</p>
          {(
            [
              ['solve', 'welcome-new', 'Jak szybko jechały?', 'Wiem, gdzie auta stanęły i co jest wgniecione.'],
              ['free', 'welcome-free', 'Co by się stało, gdyby…?', 'Ustawiam tory i prędkości, a skutek widzę od razu.'],
            ] as const
          ).map(([m, id, title, text]) => (
            <button
              key={m}
              className="choice"
              onClick={() => {
                setCase(emptyCase());
                if (m === 'solve') setStep('place');
                chooseMode(m);
                setWelcome(false);
              }}
              data-testid={id}
            >
              <b>{title}</b>
              <span>{text}</span>
              <Icon name="arrow" size={18} />
            </button>
          ))}
          <button
            className="link"
            onClick={() => {
              chooseMode('solve');
              setCase(demoCase());
              setStep('result');
              setAutoSolve(true);
              setWelcome(false);
            }}
            data-testid="welcome-demo"
          >
            Najpierw pokaż mi gotowy przykład
          </button>
          <p className="muted small">Obliczenia odbywają się w Twojej przeglądarce. Na zewnątrz trafiają tylko zapytania o mapę i dane miejsca.</p>
        </div>
      </div>
    </div>
  );
}
