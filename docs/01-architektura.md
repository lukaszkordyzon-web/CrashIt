# 01 — Architektura systemu CrashIt

## 1. Zasady nadrzędne

| Zasada | Konsekwencja techniczna |
|---|---|
| **Fizyka ≠ grafika** | `physics-core` nie zna DOM, Three.js, Reacta ani Workerów. Czyste funkcje + typowane tablice. |
| **Determinizm** | Brak `Math.random()` w rdzeniu, stały krok całkowania, stała kolejność sumowania. Ten sam wejściowy JSON → bitowo ten sam wynik (w obrębie jednego silnika JS). |
| **SI wewnątrz, jednostki „ludzkie” tylko na brzegu** | Rdzeń: m, kg, s, rad, J. Konwersje km/h, °, „godzina PDOF” wyłącznie w UI / warstwie I/O. |
| **Hot path bez alokacji** | Symulacja w pętli CEM operuje na prealokowanych `Float64Array` (layout SoA), zero obiektów tworzonych na krok. |
| **Jednokierunkowe zależności** | `physics-core ← cem-solver ← worker ← apps/web`. Egzekwowane przez TS project references + reguła ESLint `import/no-restricted-paths`. |
| **Trajektoria tylko dla zwycięzcy** | W trybie CEM `recordTrajectory = false` (liczymy tylko stan końcowy + skalary). Pełna trajektoria (50–100 Hz) tylko dla wybranego scenariusza do odtwarzania 3D. |

## 2. Układy współrzędnych i konwencje

- **Globalny:** prawoskrętny, płaski, $x$ — wschód, $y$ — północ, $\psi$ — kąt odchylenia (yaw) mierzony **przeciwnie do ruchu wskazówek zegara** od osi $x$.
- **Pojazdu (body):** początek w środku masy (CoG), $x_b$ — do przodu, $y_b$ — w lewo. Prędkości w body: $u$ (wzdłużna), $v$ (poprzeczna), $r=\dot\psi$.
- **Koło $j$:** położenie $(a_j, b_j)$ w układzie body, kąt skrętu $\delta_j$.
- **Iloczyn wektorowy 2D:** $\mathbf a \times \mathbf b = a_x b_y - a_y b_x$ (skalar). Obrót o 90°: $\mathbf a^{\perp} = (-a_y,\ a_x)$, stąd $\omega \times \mathbf r = \omega\,\mathbf r^{\perp}$ oraz $\mathbf r \times \mathbf S = \mathbf r^{\perp}\!\cdot \mathbf S$.
- **PDOF:** w rdzeniu jako kąt w radianach w układzie body pojazdu (0 = siła działająca od przodu ku tyłowi, czyli „12:00”); konwersja na „godzinę zegarową” tylko w UI.

## 3. Struktura repozytorium (monorepo, pnpm workspaces)

```
crashit/
├── package.json                  # pnpm workspaces, skrypty root (test, bench, build)
├── pnpm-workspace.yaml
├── tsconfig.base.json            # strict, noUncheckedIndexedAccess, exactOptionalPropertyTypes
├── vitest.workspace.ts
├── docs/
│   ├── 01-architektura.md
│   ├── 02-specyfikacja-fazy-1.md
│   └── 03-plan-wdrozenia.md
│
├── packages/
│   ├── physics-core/             # ZERO zależności runtime. Czysty TS. Node + Worker + przeglądarka.
│   │   ├── src/
│   │   │   ├── math/
│   │   │   │   ├── vec2.ts           # operacje in-place na Float64Array (add, cross, perp, rotate)
│   │   │   │   ├── mat2.ts           # 2×2: inv, solve, quadratic form
│   │   │   │   ├── angle.ts          # wrapToPi, unwrap, deg/rad, clock <-> rad
│   │   │   │   ├── smooth.ts         # sgnEps, tanh-regularyzacje, smoothstep
│   │   │   │   └── rk4.ts            # generyczny krok RK4 na buforach (bez alokacji)
│   │   │   ├── model/
│   │   │   │   ├── vehicle.ts        # VehicleParams (m, Iz, a, b, track, wheelbase, geometria obrysu)
│   │   │   │   ├── wheel.ts          # WheelConfig, WheelMode = ROLLING | BRAKED | LOCKED
│   │   │   │   ├── state.ts          # layout wektora stanu (stałe indeksy), pack/unpack
│   │   │   │   └── scenario.ts       # Scenario (wejście) + walidacja schematu
│   │   │   ├── impact/
│   │   │   │   ├── contact-frame.ts  # punkt P, wektory n, t, ramiona r1, r2
│   │   │   │   ├── kudlich-slibar.ts # rozwiązanie impulsu S (sticking / sliding)
│   │   │   │   ├── impact-result.ts  # Δv, PDOF, E_def, zmiana ω, diagnostyka
│   │   │   │   └── invariants.ts     # pęd, kręt, energia — funkcje kontrolne (testy + runtime assert)
│   │   │   ├── crush/
│   │   │   │   ├── crash3.ts         # E(C1..CN, A, B, L, α), odwrotność C(E)
│   │   │   │   └── ees.ts            # EES <-> E, rozdział energii wg sztywności
│   │   │   ├── dynamics/
│   │   │   │   ├── tire.ts           # siły opony: liniowa + koło Kamma + regularyzacja v→0
│   │   │   │   ├── normal-loads.ts   # statyczny rozkład N_j (Faza 1), transfer obciążeń (Faza 2)
│   │   │   │   ├── vehicle-rhs.ts    # f(t, s) dla jednego pojazdu (3 DOF)
│   │   │   │   └── post-impact.ts    # pętla RK4, detekcja zatrzymania, opcjonalny rekorder
│   │   │   ├── pre-impact/
│   │   │   │   └── braking.ts        # analityczne v0 z v_impact, droga hamowania, czas reakcji
│   │   │   ├── pipeline/
│   │   │   │   ├── simulate.ts       # Scenario + ParamVector -> SimOutcome (stan końcowy + skalary)
│   │   │   │   └── recorder.ts       # trajektoria do wizualizacji (tylko tryb "replay")
│   │   │   └── index.ts              # publiczne API (tylko to importuje reszta świata)
│   │   └── test/
│   │       ├── unit/                 # testy funkcji
│   │       ├── invariants/           # bilans pędu, krętu, energii (property-based, fast-check)
│   │       ├── convergence/          # rząd zbieżności RK4, limity analityczne
│   │       └── fixtures/             # scenariusze JSON + wartości referencyjne
│   │
│   ├── cem-solver/                # Zależy tylko od physics-core.
│   │   ├── src/
│   │   │   ├── rng.ts                # xoshiro128** / PCG32 z seedem + Box–Muller (deterministyczny)
│   │   │   ├── parameter-space.ts    # definicja wymiarów, granice, transformacja logit (z <-> x)
│   │   │   ├── gaussian.ts           # Cholesky, próbkowanie N(μ, Σ), regularyzacja Σ
│   │   │   ├── cost.ts               # J(x): residua znormalizowane, Huber, kary
│   │   │   ├── cem.ts                # pętla CEM (agnostyczna względem sposobu ewaluacji: Evaluator)
│   │   │   ├── posterior.ts          # wagi ważności, histogramy, kwantyle, kowariancja w jedn. fiz.
│   │   │   └── index.ts
│   │   └── test/                     # "twin experiments": odzysk znanych parametrów
│   │
│   ├── worker/                    # Jedyny pakiet znający Web Worker API.
│   │   └── src/
│   │       ├── protocol.ts           # typy wiadomości (init, evalBatch, result, progress, cancel)
│   │       ├── eval.worker.ts        # trzyma Scenario, ewaluuje batch próbek -> Float64Array kosztów
│   │       ├── pool.ts               # WorkerPool (hardwareConcurrency-1), podział batcha, transfer buforów
│   │       └── solver-client.ts      # Evaluator dla cem-solver oparty o pool; Promise/AbortSignal API
│   │
│   └── node-runner/               # CLI (Node) — uruchamianie scenariuszy i CEM bez przeglądarki
│       └── src/cli.ts                # Etap 1: `crashit solve fixtures/case-01.json --seed 42`
│
└── apps/
    └── web/                       # Vite + React + TS
        └── src/
            ├── app/                  # App.tsx, routing, store (zustand), persistence (IndexedDB)
            ├── features/
            │   ├── scenario-editor/  # parametry pojazdów, punkty spoczynku, ślady, profile zgniotu
            │   ├── solver-panel/     # konfiguracja CEM, start/stop, postęp, zbieżność
            │   └── telemetry/        # bilans energii, Δv, PDOF, g, histogramy, korelacje
            ├── ui-2d/                # widok z góry (SVG/Canvas2D): pozycje, ślady, wektory Δv/PDOF
            ├── ui-3d/
            │   ├── scene/            # R3F Canvas, jezdnia, kamera, oświetlenie
            │   ├── vehicles/         # VehicleMesh, ładowanie GLTF / proceduralny box-car
            │   ├── deformation/      # crush-field.ts (pole zgniotu), displace.ts (CPU), shader chunk (GPU)
            │   └── playback/         # oś czasu, interpolacja trajektorii, animacja zgniotu
            └── shared/               # formatowanie jednostek, kolory, komponenty wykresów
```

### Reguły zależności

```
physics-core  ──►  cem-solver  ──►  worker  ──►  apps/web
      ▲                                              │
      └──────────── (tylko typy wyników / DTO) ──────┘
```

- `apps/web/ui-3d` importuje z `physics-core` **wyłącznie typy** (`import type`) i DTO wyniku (`ReplayTrajectory`, `ImpactResult`, `CrushProfile`). Nie wywołuje fizyki.
- `cem-solver` nie wie, czy ewaluacja odbywa się w Workerze, w Node, czy synchronicznie — dostaje interfejs `Evaluator { evaluate(samples: Float64Array, n: number): Promise<Float64Array> }`.

## 4. Przepływ danych

```
Scenario (JSON) ─┐
                 ▼
          [Main thread]  CEM coordinator (cem-solver) — tani: losowanie, sort, aktualizacja μ, Σ
                 │  batch próbek (Float64Array N×d, transfer)
                 ▼
          [WorkerPool]   k × eval.worker  →  physics-core.simulate()  →  J(x)
                 │  koszty (Float64Array N) + opcjonalnie skalary (E_def, Δv) dla posteriora
                 ▼
          CEM: elita → μ, Σ → … → zbieżność
                 │
                 ▼
          best x*  ──►  simulate(x*, recordTrajectory=true)  ──►  ReplayTrajectory + ImpactResult
                                                                         │
                                       ┌─────────────────────────────────┼───────────────────┐
                                       ▼                                 ▼                   ▼
                                 ui-2d (plan)                  ui-3d (ruch + zgniot)   telemetry (wykresy)
```

**Dlaczego koordynator CEM w głównym wątku, a nie w osobnym workerze:** koszt koordynatora jest pomijalny (O(N log N + N d²)), a brak zagnieżdżonych workerów upraszcza kompatybilność. Ponieważ losowanie odbywa się tylko w koordynatorze z jednym seedem, **wynik nie zależy od liczby workerów** — to istotne dla powtarzalności ekspertyzy.

## 5. Kontrakty danych (szkic)

```ts
// physics-core/model/scenario.ts
interface Scenario {
  vehicles: [VehicleSpec, VehicleSpec];
  impact: {
    poi: [VehiclePose, VehiclePose];        // pozycje CoG i ψ w chwili zderzenia (z dokumentacji)
    contactPoint: Vec2;                       // nominalny punkt P (global)
    contactPlaneAngle: number;                // nominalny kąt stycznej t [rad]
  };
  postImpact: { wheelModes: [WheelMode[], WheelMode[]]; muRoad: number; dt: number; tMax: number };
  evidence: Evidence;                         // pozycje końcowe, ψ końcowe, EES / profile zgniotu, ślady
  parameters: ParamSpec[];                    // które wielkości są nieznane + granice + priory
}

interface SimOutcome {                        // wynik pojedynczego przebiegu (hot path)
  status: SimStatus;                          // OK | NO_CONTACT | JAM | NOT_STOPPED | ...
  rest: Float64Array;                         // [x1,y1,ψ1,x2,y2,ψ2]
  impact: { S: Vec2; dv1: Vec2; dv2: Vec2; dOmega: [number, number]; eDef: number; pdof: [number, number] };
  tStop: number;
}
```

## 6. Narzędzia

- **Testy:** Vitest (jednostkowe, walidacyjne), `fast-check` (property-based dla niezmienników), `vitest bench` (wydajność).
- **Jakość:** ESLint + boundaries, `tsc --noEmit` w CI, Prettier.
- **UI:** React 18/19, `@react-three/fiber`, `@react-three/drei`, `zustand`, lekka biblioteka wykresów (uPlot — szybka przy tysiącach próbek; ewentualnie visx dla histogramów).
