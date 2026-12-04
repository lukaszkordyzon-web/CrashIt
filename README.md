# CrashIt

Webowy solver do rekonstrukcji wypadków drogowych (100% client-side):
impulsowy model zderzenia Kudlich–Slibar, ruch powypadkowy RK4 z kołem Kamma,
energia zgniotu CRASH3/EES oraz solver odwrotny metodą entropii krzyżowej (CEM)
z oceną niepewności (ważenie istotności). Wizualizacja: React + Three.js (deformacje parametryczne).

## Dwa tryby

**Prosty** (domyślny) — kreator dla każdego, kto chce sprawdzić, jak mógł przebiegać wypadek:

1. **Miejsce** — wyszukiwanie adresu, podkład: mapa OSM, zdjęcie satelitarne, schemat skrzyżowania (offline) lub siatka.
2. **Pojazdy** — baza ~40 popularnych modeli (wymiary, masa, kształt nadwozia) + osoby/bagaż;
   kolor lakieru i opcjonalnie własny model 3D `.glb` (zostaje w przeglądarce, dopasowany do wymiarów, z odkształceniem).
3. **Wraki** — przeciąganie i obracanie realistycznych sylwetek tam, gdzie pojazdy się zatrzymały.
4. **Uszkodzenia** — 12 stref na schemacie auta + głębokość → szacunek EES (CRASH3).
5. **Zderzenie** — kliknięcie miejsca zderzenia (z promieniem niepewności) i strzałki „skąd jechał”.
6. **Warunki** — nawierzchnia (przyczepność z rozrzutem), hamowanie, ślady przed zderzeniem, **krawężniki**
   (rysowane na mapie, 6/12/20 cm; na schemacie skrzyżowania — jednym kliknięciem).
7. **Wynik** — CEM w Web Workerach; raport: prędkości z przedziałem P5–P95, prędkość przed hamowaniem,
   opis przebiegu, Δv, EES, kierunek uderzenia, ocena dopasowania; odtwarzanie na mapie i w 3D.

Sprawa zapisuje się automatycznie w przeglądarce (localStorage) i do pliku JSON.

**Ekspert** — pełny dostęp do scenariusza wygenerowanego z kreatora (lub scenariuszy referencyjnych):
niewiadome i zakresy, σ dowodów, koła, geometria, zbieżność CEM, rozkłady a posteriori, korelacje, bilans energii.

### Fizyka ruchu po zderzeniu

- opony: liniowa sztywność znoszenia + koło Kamma, tryby toczenia / hamowania (ABS) / blokady;
- **dynamiczny transfer obciążeń** kół (wysokość środka masy, opóźnienie zawieszenia τ = 0,1 s) — hamowanie dociąża przód,
  skręt — koła zewnętrzne;
- **krawężniki**: koło wolniej niż prędkość wjazdu (rośnie z wysokością krawężnika względem promienia koła) zatrzymuje się,
  szybsze wjeżdża, tracąc energię; bilans energii pozostaje domknięty;
- zderzenia wtórne pojazdów (impuls Kudlicha–Slibara przy przenikaniu obrysów);
- **uszkodzenia kół z fizyki zgniotu**: głębokość zgniotu każdego auta wynika z jego energii deformacji (odwrotność
  CRASH3); zgniot sięgający opony **wygina koło** (zmiana zbieżności → auto ściąga, opona trze i hamuje), sięgający piasty /
  wciskający koło ~18 cm do środka **blokuje je** — liczone osobno dla każdej próbki solvera.

### Siły i bezpieczeństwo pasażerów

- **impuls zderzenia → przebieg siły w czasie**: kontakt jako sprężyna ściskana o łączny zgniot obu aut
  (t_c = π·C/2u_n, F_max = m_eff·u_n²/C, odbicie e·t_c) — czas trwania, siła szczytowa i średnia, przeciążenie obu aut;
- **przestrzeń pasażerska**: zgniot vs długość strefy kontrolowanego zgniotu (przód, tył, drzwi + słupek B) → intruzja kabiny;
- **obciążenie kierowcy** w miejscu siedzenia: THIV i ASI (jak w EN 1317), z uwzględnieniem obrotu auta;
- **orientacyjne ryzyko poważnych obrażeń (MAIS 3+)** z Δv i kierunku uderzenia (czołowe / boczne od strony kierowcy /
  pasażera / tylne), dla zapiętych pasów.

W 3D nadwozie pracuje na zawieszeniu (nurkowanie przy hamowaniu, przechył w zakręcie, kołysanie po uderzeniu,
uniesienie na krawężniku), koła podążają za nawierzchnią.

## Uruchomienie

```bash
pnpm install
pnpm dev          # aplikacja: http://localhost:5173
pnpm test         # testy jednostkowe i walidacyjne (Vitest)
pnpm e2e          # E2E w Chromium: kreator, przykład (odzyskane prędkości), UI (Web Workery) = wynik Node
pnpm typecheck
pnpm solve side --seed 42   # CEM z wiersza poleceń (side | frontal | rear | plik.json)
```

## Struktura

| Pakiet | Zawartość |
|---|---|
| `packages/physics-core` | czysta fizyka (zero zależności): impuls Kudlich–Slibar, RK4 3-DOF + opony/Kamm, CRASH3/EES, scenariusze referencyjne |
| `packages/cem-solver` | PRNG z seedem, transformacja logit, funkcja kosztu J (χ², Huber, kary), CEM, posterior (IS), CLI |
| `packages/worker` | Web Worker + `WorkerPool` (implementuje `Evaluator`; wynik niezależny od liczby workerów) |
| `packages/vehicle-db` | baza modeli (wymiary, masy), profile nadwozi, sztywności CRASH3 wg klasy, `toVehicleParams` (Iz z korelacji) |
| `apps/web` | tryb prosty (kreator, mapa z podkładem, raport) i ekspercki (edytor, telemetria, wyniki CEM); widok 3D z deformacją |

## Dokumentacja

1. [Architektura](docs/01-architektura.md)
2. [Specyfikacja matematyczna Fazy 1 (MVP)](docs/02-specyfikacja-fazy-1.md)
3. [Plan wdrożenia — 3 etapy](docs/03-plan-wdrozenia.md)
