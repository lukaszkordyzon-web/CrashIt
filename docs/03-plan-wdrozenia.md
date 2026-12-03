# 03 — Plan wdrożenia Fazy 1 (3 etapy)

Każdy etap kończy się **mierzalnym kryterium akceptacji** uruchamianym w CI (`pnpm test`, `pnpm bench`). Następny etap startuje dopiero, gdy poprzedni jest zielony.

---

## Etap 1 — Czysty solver 2D + CEM (Node, bez UI)

**Cel:** działający łańcuch `Scenario → impuls KS → RK4 → J(x) → CEM → wynik` uruchamiany z CLI.

Zakres:
1. Monorepo (pnpm, TS strict, Vitest, ESLint z regułami granic pakietów).
2. `physics-core/math`: `vec2`, `mat2` (inwersja 2×2 z kontrolą uwarunkowania), `angle`, `smooth`, `rk4` na buforach.
3. `physics-core/impact`: `contact-frame`, `kudlich-slibar` (sticking/sliding/jam), `impact-result` (Δv, Δω, PDOF, E_def — obie metody liczenia).
4. `physics-core/dynamics`: opona (ROLLING/BRAKED/LOCKED + Kamm), statyczne N_j, RHS 3 DOF, pętla RK4 ze stop-detekcją.
5. `physics-core/crush`: CRASH3 → E, EES, odwrotność C(E).
6. `cem-solver`: PRNG z seedem, transformacja logit, Cholesky, `cost.ts` (residua, Huber, kary), `cem.ts` z interfejsem `Evaluator` (w tym etapie: ewaluator synchroniczny).
7. `node-runner`: `crashit simulate <scenario.json>` i `crashit solve <scenario.json> --seed 42` → JSON z wynikiem.

Testy jednostkowe (wybór):
- `K` symetryczna, dodatnio określona dla losowych geometrii (property-based).
- Zderzenie centralne, współliniowe, $\mu_c=0$: $\Delta v$ zgodne z klasycznym wzorem 1D $\Delta v_1 = \frac{(1+e)\,m_2}{m_1+m_2}(v_1 - v_2)$.
- PDOF: znane przypadki (czołowe = 12:00, uderzenie w lewy bok prostopadle = 9:00).
- CRASH3: profil stały $C$ → wynik analityczny $L(AC + BC^2/2 + G)$; odwrotność $C(E(C)) = C$.

**Kryterium akceptacji Etapu 1:**
- CLI rozwiązuje syntetyczny scenariusz (skrzyżowanie, uderzenie boczne) w < 10 s na jednym rdzeniu (benchmark `vitest bench`, raport czasu pojedynczej symulacji).
- Determinizm: dwa uruchomienia z tym samym seedem → identyczny JSON (porównanie bajtowe).

---

## Etap 2 — Walidacja fizyczna i statystyczna (zaufanie do rdzenia)

**Cel:** udowodnić testami, że rdzeń spełnia prawa zachowania i że solver odwrotny odzyskuje znane parametry. Ten etap jest „dowodem” dla eksperta — jego raport staje się częścią dokumentacji.

### 2a. Niezmienniki zderzenia (fast-check, ≥ 10 000 losowych konfiguracji)
| Test | Tolerancja |
|---|---|
| Zachowanie pędu (2 składowe) | $10^{-12}$ względnie |
| Zachowanie krętu względem losowego punktu $\mathbf O$ | $10^{-12}$ względnie |
| $E_\text{def} \ge 0$ (poza JAM) | — |
| $E_\text{def}$: formuła zamknięta vs różnica energii kinetycznych | $10^{-9}$ względnie |
| $u_n' = -e\,u_n$ | $10^{-12}$ |
| Granice: $e=1,\ \mu_c=0$, centralne → $E_\text{def}=0$; $e=0$ sticking → wspólna prędkość punktu $\mathbf P$ | $10^{-12}$ |
| Symetria: zamiana etykiet pojazdów → ten sam wynik fizyczny | $10^{-12}$ |
| Niezmienniczość względem obrotu/przesunięcia całej sceny | $10^{-10}$ |

### 2b. Ruch powypadkowy
| Test | Kryterium |
|---|---|
| Wszystkie koła LOCKED, start bez obrotu: droga zatrzymania vs $v^2/(2\mu g)$ | błąd < 1 % (wynika z $\varepsilon$) |
| Bilans: $T(t) + W_\text{tarcia}(t) = T(0)$ | $<10^{-6}$ przy $h=1$ ms |
| Rząd zbieżności RK4 (pozycja spoczynkowa, $h, h/2, h/4$) | iloraz błędów 12–20 |
| Wybór $h$ dla CEM: różnica pozycji spoczynkowej $h=5$ ms vs $h=0{,}5$ ms | $< 0{,}05$ m ($\ll\sigma_\text{pos}$) |
| Koła ROLLING, $\mu$ duże: brak „pełzania” po zatrzymaniu | pozycja stała przez 2 s po stop |

### 2c. Solver odwrotny — „twin experiments”
1. Wygeneruj dowody z modelu dla znanych $\mathbf x^\star$ (5 scenariuszy referencyjnych: czołowe przesunięte, boczne T, boczne skośne, tylne, ocierające).
2. Dodaj szum zgodny z $\sigma$ z tabeli §3.3 specyfikacji.
3. Uruchom CEM z szerokim priorem, 20 seedów.

| Kryterium | Próg |
|---|---|
| $\mathbf x^\star$ w przedziale P5–P95 posteriora dla $v_1, v_2$ | ≥ 85 % przypadków (kalibracja przedziałów) |
| Mediana błędu $|v_i^\text{est} - v_i^\star|$ bez szumu | < 0,3 m/s |
| $J_\text{min}/\nu$ dla danych z szumem | 0,5–2 |
| Wynik niezależny od liczby workerów (1 vs 4 vs 8) | identyczny bitowo |

### 2d. Porównanie z literaturą (o ile dostępne dane)
Przypadki testowe z publikacji o modelach impulsowych / testy zderzeniowe z udokumentowanymi prędkościami — jako fixture'y z tolerancją ±10 % na $\Delta v$.

### 2e. Worker
- `worker` + `WorkerPool` testowane w przeglądarce headless (Playwright / Vitest browser mode): ten sam wynik co ewaluator synchroniczny, anulowanie (`AbortSignal`) w < 100 ms.

**Kryterium akceptacji Etapu 2:** wszystkie powyższe testy zielone w CI; wygenerowany raport walidacyjny (`docs/validation-report.md`, generowany skryptem) z tabelami i wykresami zbieżności.

---

## Etap 3 — UI: widok 2D, wizualizacja 3D, deformacje, telemetria

**Cel:** pełny przepływ w przeglądarce — edycja scenariusza → CEM w workerach z postępem → odtwarzanie zwycięskiego scenariusza w 3D z deformacją.

Zakres:
1. **Vite + React + zustand**; edytor scenariusza (pojazdy, POI, pozycje spoczynkowe przeciągane na planie 2D, profile zgniotu, σ dowodów). Zapis/odczyt scenariusza JSON + IndexedDB.
2. **Panel solvera:** start/stop, pasek postępu, wykres $J_\text{elite}$ i $\operatorname{diag}\Sigma$ w funkcji iteracji (na żywo z wiadomości `progress`).
3. **Widok 2D (SVG/Canvas):** obrysy w POI i w spoczynku (obserwowane vs symulowane), tor CoG i kół, wektory $\Delta\mathbf v$ i PDOF, chmura punktów spoczynkowych z próbek posteriora (wizualizacja niepewności).
4. **Widok 3D (R3F):**
   - jezdnia + oznaczenia, model pojazdu (proceduralny „box-car” o wymiarach z danych; opcjonalnie GLTF),
   - odtwarzanie `ReplayTrajectory` (interpolacja liniowa pozycji, slerp/lerp kąta z unwrapem) z osią czasu,
   - **deformacja parametryczna (Vertex Displacement):**
     - pole zgniotu w układzie pojazdu: dla strefy kontaktu ściana o normalnej $\hat{\mathbf n}_f$, współrzędna wzdłuż ściany $s$, profil $C(s)$ (z §4 specyfikacji),
     - dla wierzchołka $\mathbf p$: głębokość od nieuszkodzonej ściany $d = (\mathbf p_f - \mathbf p)\cdot\hat{\mathbf n}_f$; przesunięcie
       $\Delta\mathbf p = -\,\hat{\mathbf d}\;\max\!\big(0,\ C(s) - d\big)\cdot \operatorname{smoothstep}(0,\ D_f,\ C(s) + D_f - d)$, gdzie $\hat{\mathbf d}$ = mieszanka normalnej ściany i kierunku PDOF (`lerp` wg $|\alpha|$), $D_f$ — szerokość strefy przejścia,
     - zanik poprzeczny na krańcach strefy (wzdłuż $s$ i w pionie — strefa zderzaka/progu silniejsza niż dach),
     - lekki deterministyczny szum (hash pozycji) dla „pofałdowania” blachy,
     - realizacja: CPU raz na scenariusz (modyfikacja `BufferGeometry`, przeliczenie normalnych) — w MVP wystarcza; animacja zgniotu w czasie ~0,1 s przez uniform `uCrushProgress` w shaderze (`onBeforeCompile`) — opcjonalnie,
     - wymóg: siatka wystarczająco gęsta w strefach zderzeniowych (proceduralny model z podziałem 32+ segmentów na ścianę).
5. **Telemetria:** bilans energii (energia kinetyczna przed / po / $E_\text{def}$ / praca tarcia do zatrzymania — wykres słupkowy kaskadowy), $\Delta v$, PDOF (tarcza zegarowa), średnie $g$ z przedziałem dla $\Delta t_c$, histogramy $v_1, v_2$ z P5–P95, macierz korelacji parametrów, $J_\text{min}/\nu$ z interpretacją.

**Kryterium akceptacji Etapu 3:**
- Test E2E (Playwright): wczytanie fixture'u → solve → wynik w UI zgodny z wynikiem CLI (te same liczby).
- UI responsywne podczas solve (główny wątek wolny, 60 fps w widoku 3D przy 7 workerach).
- Zgniot w 3D: maksymalna głębokość przesunięcia wierzchołków w strefie = $\max C(s)$ ± 2 cm (test jednostkowy `deformation/displace.ts` na siatce syntetycznej).

---

## Ryzyka i decyzje do potwierdzenia

| # | Temat | Propozycja domyślna |
|---|---|---|
| 1 | Podział $E_\text{def}$ na zgniot i tarcie karoserii | MVP: całość = zgniot; Faza 2: rozdzielenie |
| 2 | Stany kół jako niewiadome | MVP: zadane; porównanie 2–4 hipotez osobnymi przebiegami CEM |
| 3 | Zderzenia wtórne / przeszkody | Faza 2 (detekcja przecięć obrysów OBB w pętli RK4 + drugi impuls KS) |
| 4 | Dynamiczny transfer obciążeń | Faza 2 |
| 5 | Model opony | MVP: liniowy + Kamm; Faza 2: opcjonalnie Pacejka/TMeasy uproszczona |
| 6 | Biblioteka wykresów | uPlot (wydajność) |
| 7 | Źródło parametrów pojazdów (m, $I_z$, A/B) | ręczne + wbudowane wartości typowe dla klas pojazdów; $I_z$ z korelacji regresyjnych z literatury (oznaczone w UI jako szacunek), do zastąpienia danymi pomiarowymi/bazą |
