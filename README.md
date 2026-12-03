# CrashIt

Webowy solver do rekonstrukcji wypadków drogowych (100% client-side):
impulsowy model zderzenia Kudlich–Slibar, ruch powypadkowy RK4 z kołem Kamma,
energia zgniotu CRASH3/EES oraz solver odwrotny metodą entropii krzyżowej (CEM)
z oceną niepewności (ważenie istotności). Wizualizacja: React + Three.js (deformacje parametryczne).

## Uruchomienie

```bash
pnpm install
pnpm dev          # aplikacja: http://localhost:5173
pnpm test         # testy jednostkowe i walidacyjne (Vitest)
pnpm e2e          # test end-to-end w Chromium: UI (Web Workery) = wynik Node
pnpm typecheck
pnpm solve side --seed 42   # CEM z wiersza poleceń (side | frontal | rear | plik.json)
```

## Struktura

| Pakiet | Zawartość |
|---|---|
| `packages/physics-core` | czysta fizyka (zero zależności): impuls Kudlich–Slibar, RK4 3-DOF + opony/Kamm, CRASH3/EES, scenariusze referencyjne |
| `packages/cem-solver` | PRNG z seedem, transformacja logit, funkcja kosztu J (χ², Huber, kary), CEM, posterior (IS), CLI |
| `packages/worker` | Web Worker + `WorkerPool` (implementuje `Evaluator`; wynik niezależny od liczby workerów) |
| `apps/web` | UI: edytor scenariusza, plan 2D, widok 3D z deformacją (vertex displacement), telemetria, wyniki CEM |

## Dokumentacja

1. [Architektura](docs/01-architektura.md)
2. [Specyfikacja matematyczna Fazy 1 (MVP)](docs/02-specyfikacja-fazy-1.md)
3. [Plan wdrożenia — 3 etapy](docs/03-plan-wdrozenia.md)
