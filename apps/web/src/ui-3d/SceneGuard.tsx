import { Component, type ReactNode } from 'react';
import { useApp } from '../store';
import { useView3D } from './viewState';

const hasWebGL = () => {
  try {
    const c = document.createElement('canvas');
    const g = c.getContext('webgl2');
    g?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!g;
  } catch {
    return false;
  }
};

/**
 * Keeps a failure of the 3D view inside the 3D view: the rest of the application goes on working. The first failure
 * (often a weak graphics card running out of memory) is answered with the lighter quality, the next one with a message.
 */
export class SceneGuard extends Component<{ children: ReactNode }, { error: string | null; attempt: number }> {
  override state = { error: null as string | null, attempt: 0 };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  private root: HTMLDivElement | null = null;
  private timer = 0;
  override componentDidCatch() {
    this.recover();
  }
  override componentWillUnmount() {
    window.clearTimeout(this.timer);
    this.attach(null);
  }
  private recover() {
    if (this.state.attempt > 0 || !hasWebGL()) return;
    useView3D.setState({ quality: 'eco' });
    this.timer = window.setTimeout(() => this.setState({ error: null, attempt: 1 }), 300);
  }
  private lost = (e: Event) => {
    // three.js also drops the context when the view is closed: then the canvas is already out of the page
    if (!(e.target as HTMLElement).isConnected) return;
    this.setState({ error: 'karta graficzna przerwała pracę (za mało pamięci)' });
    this.recover();
  };
  private attach = (el: HTMLDivElement | null) => {
    this.root?.removeEventListener('webglcontextlost', this.lost, true);
    this.root = el;
    el?.addEventListener('webglcontextlost', this.lost, true);
  };
  override render() {
    const { error, attempt } = this.state;
    if (error === null)
      return (
        <div className="scene-guard" ref={this.attach} key={attempt}>
          {this.props.children}
        </div>
      );
    const gl = hasWebGL();
    return (
      <div className="scene-error" data-testid="scene-error" role="alert">
        <b>Nie udało się pokazać widoku 3D</b>
        <p>
          {gl
            ? 'Mapa, obliczenia i raport działają dalej. Spróbuj ponownie w lżejszej jakości albo w innej przeglądarce.'
            : 'Ta przeglądarka nie udostępnia grafiki 3D (WebGL 2). Włącz akcelerację sprzętową w ustawieniach przeglądarki albo użyj aktualnego Chrome, Edge, Firefoksa lub Safari. Mapa, obliczenia i raport działają dalej.'}
        </p>
        <p className="muted small">Szczegóły: {error}</p>
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              useView3D.setState({ quality: 'eco' });
              this.setState({ error: null, attempt: attempt + 1 });
            }}
          >
            Spróbuj ponownie
          </button>
          <button onClick={() => useApp.getState().setView('2d')}>Wróć do mapy</button>
        </div>
      </div>
    );
  }
}
