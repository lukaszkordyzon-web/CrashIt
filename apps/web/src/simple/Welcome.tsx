import { useApp } from '../store';
import { emptyCase } from './case';
import { demoCase } from './demo';

export function Welcome() {
  const { setWelcome, setCase, setStep, setAutoSolve } = useApp();
  return (
    <div className="modal-bg">
      <div className="modal welcome" data-testid="welcome">
        <h1>
          Crash<b>It</b>
        </h1>
        <p className="lead">Sprawdź, jak mógł przebiegać wypadek drogowy.</p>
        <ol className="how">
          <li>
            <b>Ustaw wraki</b> na mapie tam, gdzie się zatrzymały.
          </li>
          <li>
            <b>Zaznacz uszkodzenia</b> i miejsce zderzenia.
          </li>
          <li>
            <b>Wskaż, skąd jechały</b> pojazdy — prędkości i przebieg obliczy fizyka.
          </li>
        </ol>
        <div className="row center">
          <button
            className="primary big-btn"
            onClick={() => {
              setCase(demoCase());
              setStep('result');
              setAutoSolve(true);
              setWelcome(false);
            }}
            data-testid="welcome-demo"
          >
            ★ Zobacz przykład
          </button>
          <button
            className="big-btn"
            onClick={() => {
              setCase(emptyCase());
              setStep('place');
              setWelcome(false);
            }}
            data-testid="welcome-new"
          >
            Zacznij nową sprawę
          </button>
        </div>
        <p className="muted small">Wszystkie obliczenia odbywają się w Twojej przeglądarce — dane nie są nigdzie wysyłane (poza pobieraniem podkładu mapy).</p>
      </div>
    </div>
  );
}
