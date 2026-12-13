# CrashIt — audyt modelu pojazdu i kierowcy (dynamika jazdy)

Autor: ekspert dynamiki pojazdów (podwozie, modelowanie opon). Data: 2026-12-13.
Zakres: `packages/physics-core/src` (głównie `dynamics/post-impact.ts`, `dynamics/drive.ts`, `pipeline/freerun.ts`, `model/*`), `packages/vehicle-db/src/params.ts` oraz miejsca w `apps/web/src/simple/*`, które ustawiają parametry jazdy.
Metoda: przegląd kodu i 13 własnych eksperymentów numerycznych (skrypty `e0…e12*.ts` w tym folderze, uruchamiane przez `npx tsx` z katalogu repo). Repozytorium nie było modyfikowane.

Pojazd testowy: **Škoda Octavia III z bazy `vehicle-db`** (`toVehicleParams(findModel('skoda-octavia-3'), 75)`), na drodze suchej μ = 0,8 (wartość „sucha” z `apps/web/src/simple/case.ts:26`), dt = 0,004 s, chyba że napisano inaczej.

---

## 1. Podsumowanie (ogólna ocena wiarygodności)

Model to płaski model dwuśladowy z 3 stopniami swobody (x, y, ψ). Ma quasi-statyczne przenoszenie obciążeń (wzdłużne i poprzeczne) z opóźnieniem zawieszenia τ = 0,1 s. Opona to model liniowy z nasyceniem na okręgu Kamma (ten sam μ dla siły maksymalnej i ślizgowej). Całkowanie: klasyczny RK4 ze stałym krokiem. Model jest zaimplementowany starannie i spójnie. W zakresie liniowym pokrywa się z liniowym modelem jednośladowym co do setnych części (tab. 2.3). Jest zbieżny numerycznie i deterministyczny. Wybieg po zderzeniu przy zablokowanych kołach zgadza się z bilansem energii. Iz, wysokość środka masy i sztywności znoszenia wyprowadzone z katalogu są wiarygodne dla aut osobowych. Czasy odpowiedzi na skok kierownicy (0,17–0,19 s) mieszczą się w typowym zakresie. Samochód FWD na granicy przyczepności podsterowuje („jedzie prosto”).

**Hamowania i manewrów na granicy przyczepności w fazie jazdy z kierowcą (free run) nie można w obecnej postaci uznać za wiarygodne.**
- Hamowanie „ABS” kierowcy (`drive.ts:237-240`) daje pierwszeństwo sile wzdłużnej i rozdziela siły hamowania według **statycznych** nacisków. Przy dynamicznym odciążeniu tylnej osi tylne koła zużywają cały okrąg tarcia i **tracą całą siłę boczną**. Skutek: samochód z „ABS” obraca się już przy hamowaniu na prostej, jeśli prędkość odchylania zostanie zaburzona o 0,02 rad/s (obrót o 236°, tab. 2.5). Obraca się też przy hamowaniu w łuku z a_y = 0,5 μg. Prawdziwy samochód z ABS/EBD w obu przypadkach pozostaje stabilny. To **błąd krytyczny** dla rekonstrukcji (pytania „czy mógł się zatrzymać / ominąć”).
- Opóźnienie hamowania z ABS jest **zaniżone o 30–40%**: z 100 km/h 54–60 m przy typowych dla segmentu C 36–40 m. Jednocześnie hamowanie z blokadą kół jest w modelu **skuteczniejsze** niż z ABS, bo nie ma rozróżnienia μ_max / μ_poślizgu. W free run opcja „hamował z blokadą kół” daje słabsze hamowanie niż ABS i zachowuje sterowność. Po zderzeniu ta sama opcja daje pełne μg.
- Skręt maksymalny / promień zawracania jest zawyżony o ok. 33%: średnica krawężnik–krawężnik w Octavii wynosi 13,8 m wobec 10,4 m w rzeczywistości. Komentarz w kodzie myli średnicę toru środka tylnej osi ze średnicą zawracania.
- Gradient podsterowności ok. 1,2–1,3°/g i prędkość charakterystyczna ok. 120–130 km/h leżą na dolnej granicy (auto „za mało podsterowne”). Wzmocnienie prędkości odchylania przy 100 km/h jest ok. 30% za duże. Maksymalne przyspieszenie poprzeczne na suchej drodze wynosi ok. 0,70–0,77 g, przy realnych 0,85–0,95 g.

**Ocena ogólna:** model po zderzeniu (wybieg, obrót, koła zablokowane lub uszkodzone) jest **wiarygodny dla celów rekonstrukcyjnych** przy właściwie dobranym μ. Model jazdy kierowcy jest wiarygodny w zakresie liniowym (a_y < 0,5 g, bez hamowania). **Nie jest wiarygodny** przy hamowaniu awaryjnym, hamowaniu w łuku i manewrach na małym promieniu (zawracanie, ciasne skręty). Po usunięciu 3–4 pierwszych problemów z listy „Co poprawić najpierw” model byłby akceptowalny jako narzędzie rekonstrukcyjne klasy „PC-Crash light”.

---

## 2. Wyniki testów

### 2.1 Parametry pojazdu wyprowadzone z bazy (e0_params.ts)

| Parametr | Model (Octavia III) | Wartość referencyjna | Ocena |
|---|---|---|---|
| masa (z kierowcą) | 1325 kg | 1300–1400 kg | OK |
| Iz = 0,82·m(L²+W²)/12 (`params.ts:42`) | 2263 kg·m², indeks dynamiczny Iz/(m·lf·lr) = 0,99 | 2300–2600, indeks 0,9–1,1 | OK |
| lf / lr (60% na przód) | 1,074 / 1,612 m | ~60/40 | OK |
| h_SM = 0,37·wysokość (`post-impact.ts:184`) | 0,541 m | 0,52–0,58 m | OK |
| SSF = t/(2h) | 1,45 | 1,35–1,5 | OK |
| rozstaw kół = szerokość − 0,25 (`params.ts:45`) | 1,564 m | 1,52–1,55 m | OK |
| Cα na koło = 55 000 + 15(m−1200) (`params.ts:50`) | 56,9 kN/rad, **identyczne przód i tył** | przód 60–80, tył 55–75 kN/rad | dopuszczalne, ale patrz S5 |
| Cα/Fz | 14,6 (przód) / 21,9 (tył) 1/rad | 12–20 1/rad | OK |
| maks. kąt skrętu kół (`drive.ts:70-72`) | 27,8° (wszystkie auta jednakowo) | 35–40° (koło wewn.), średnio ~37° | **zły** |
| Fiat 500: Iz, h, SSF | 1068 kg·m², 0,551 m, 1,25 | ~1100, ~0,55, ~1,25 | OK |

### 2.2 Stan ustalony — ISO 4138 (stały promień, e1_circle.ts, e1b_limit.ts, e1c_forces.ts)

| Manewr / wielkość | Wynik modelu | Typowo segment C (Octavia) | Ocena |
|---|---|---|---|
| Gradient podsterowności K, R = 40 m (a_y < 4 m/s²) | **1,18°/g** | 1,5–3°/g | za niski (umiark.) |
| Gradient podsterowności K, R = 100 m | **1,34°/g** | 1,5–3°/g | za niski (umiark.) |
| Teoria (Wf/Cαf − Wr/Cαr) | 1,31°/g | — | model zgodny z teorią |
| Prędkość charakterystyczna v_ch = √(L/K) | **121–129 km/h** | 65–100 km/h | za wysoka |
| Kąt znoszenia β przy 50 km/h, R = 40 m | 1,05° | 0,5–1,5° | OK |
| Maks. a_y, R = 40 m, regulator promienia, z przenoszeniem obciążeń | **0,69 g** (6,82 m/s² przy 60 km/h; przy 65 km/h utrata toru) | 0,85–0,95 g (sucho) | za niskie |
| Maks. a_y, R = 100 m, z przenoszeniem | 0,70 g | 0,85–0,95 g | za niskie |
| Maks. a_y, stały skręt 6°, rampa prędkości, FWD / RWD / AWD | 0,770 / 0,774 / 0,777 g | — | ≈ 0,96 μ |
| Maks. a_y, stały skręt 3° (≈ 100 km/h), FWD | 0,713 g | — | ≈ 0,89 μ |
| Maks. a_y bez przenoszenia obciążeń | 0,80 g (= μ) | — | — |
| Zachowanie na granicy, FWD | przód nasyca się pierwszy (siła boczna przodu 6105 N z 6176 N możliwych, tył 3857/4223 N), β < 3° → podsterowność, „pług” | podsterowność | **OK** |
| Zachowanie na granicy, RWD, łuk R = 40 m za szybko (≥ 70 km/h) | obrót (β → 180°) | nadsterowność od napędu | wiarygodne |

Spadek a_y,max z przenoszeniem obciążeń (o 0,03–0,1 g) wynika z równego podziału napędu na koło wewnętrzne. Odciążone koło przednie wewnętrzne (1795 N) zużywa 41% swojego okręgu tarcia na napęd (586 N). Jest to fizycznie uzasadnione (otwarty mechanizm różnicowy). Na granicy brakuje natomiast szczytu charakterystyki opony i zależności μ od nacisku.

### 2.3 Stan nieustalony — ISO 7401 (skok kierownicą, rampa 0,15 s, a_y,ss ≈ 4 m/s², e2_step.ts)

| v [km/h] | Model | δ [°] | wzmocn. r/δ [1/s] | T_r90 [s] | T_peak [s] | przeregulowanie r [%] | T_ay90 [s] |
|---|---|---|---|---|---|---|---|
| 60 | CrashIt | 2,75 | 4,96 | 0,189 | 0,433 | 0,4 | 0,265 |
| 60 | liniowy model jednośladowy | 2,75 | 5,00 | 0,188 | 0,438 | 0,4 | 0,268 |
| 80 | CrashIt | 1,78 | 5,74 | 0,193 | 0,393 | 2,4 | 0,333 |
| 80 | liniowy model jednośladowy | 1,78 | 5,79 | 0,191 | 0,394 | 2,3 | 0,332 |
| 100 | CrashIt | 1,33 | **6,13** | 0,185 | 0,369 | 6,3 | 0,361 |
| 120 | CrashIt | 1,08 | 6,24 | 0,169 | 0,357 | 12,1 | 0,377 |

| Wielkość | Model | Typowo segment C | Ocena |
|---|---|---|---|
| Czas odpowiedzi prędkości odchylania T_r90 | 0,17–0,19 s | 0,15–0,25 s | **OK** |
| Czas odpowiedzi a_y (90%) | 0,27–0,38 s | 0,3–0,5 s | OK (dolna granica: brak długości relaksacji) |
| Przeregulowanie r przy 80/100 km/h | 2,4 / 6,3% | 5–15% | OK |
| Wzmocnienie r/δ (kąt kół) przy 100 km/h | 6,1 1/s | ≈ 4,3–4,8 1/s (K = 2–2,5°/g) | **+30%** (za mało podsterowny) |
| Zgodność z liniowym modelem jednośladowym | różnice < 1% | — | implementacja poprawna |

### 2.4 Hamowanie na prostej z 100 km/h (e3_brake.ts)

| Przypadek | μ | Droga [m] | Opóźnienie śr. [m/s² (g)] | Typowo | Ocena |
|---|---|---|---|---|---|
| Kierowca, ABS brake = 1,0 | 0,8 | 54,5 | 7,07 (0,72) | 36–40 m, 9,6–10,7 m/s² | **za długo o ~40%** |
| Kierowca, ABS brake = 0,85 (**domyślne „ABS” w aplikacji**) | 0,8 | **60,0** | 6,43 (0,66) | 36–40 m | **za długo o ~55%** |
| Kierowca, brake = 0,75 (**„z blokadą kół” w aplikacji**, `freerun.ts:84`) | 0,8 | 64,4 | 5,99 (0,61) | blokada: 45–55 m | za długo i z zachowaną sterownością |
| Po zderzeniu: wszystkie koła zablokowane | 0,8 | 49,2 | 7,85 (0,80) = μg | 45–55 m | OK |
| Po zderzeniu: braked 0,85 (ABS z aplikacji) | 0,8 | 57,8 | 6,67 (0,68) | 36–40 m | za długo |
| Kierowca ABS 1,0 / 0,85 | 0,55 | 75,7 / 83,2 | 5,10 / 4,64 | mokro z ABS ≈ 50–60 m | za długo |
| Kierowca ABS 1,0 | 0,25 | 157,5 | 2,45 | — | OK (= μg) |
| Toczenie bez hamowania (po zderzeniu) | — | 384 m po 30 s, **NOT_STOPPED** | 0,15 | — | fizycznie poprawne, praktycznie kłopotliwe |

Przyczyna strat przy ABS kierowcy: siła zadana `−k·μ·N_stat·1,05` (`drive.ts:239`) dzieli hamowanie według **statycznego** rozkładu nacisków. Przy a_x ≈ −7 m/s² przód dociąża się o ~930 N i nie jest wykorzystany. Tył (2600 → 1670 N) jest obcinany do μN_dyn (`post-impact.ts:284-285`). Suma daje 0,72 g zamiast 0,8 g. Dodatkowo nie ma rozróżnienia μ_max (ABS) / μ_poślizgu (blokada).

### 2.5 Stabilność przy hamowaniu (e12_brake_perturb.ts, e4_brake_turn.ts)

**Hamowanie na prostej z 100 km/h, kierowca trzyma prostą, zaburzenie początkowe r₀:**

| brake | r₀ [rad/s] | Kąt odchylenia przy zatrzymaniu | maks. β | Ocena (rzeczywistość: auto zatrzymuje się prosto) |
|---|---|---|---|---|
| 1,0 | 0,02 | **237,7°** | 180° | **krytyczne** |
| 0,85 (aplikacja „ABS”) | 0,02 | **235,9°** | 180° | **krytyczne** |
| 0,7 | 0,02 | 42,2° | 73,5° | **krytyczne** |
| 0,5 | 0,1 | 0,0° | 0,3° | OK |

**Hamowanie w łuku (start hamowania 40 m po wejściu w łuk):**

| R [m] | v₀ [km/h] | a_y0/(μg) | brake | μ | Wynik | Rzeczywistość (ABS) |
|---|---|---|---|---|---|---|
| 100 | 80 | 0,63 | 1,0 / 0,85 | 0,8 | obrót, β_max 148° / 177°, auto staje bokiem (90°) | stabilnie, lekka podsterowność |
| 100 | 70 | 0,48 | 0,85 | 0,8 | obrót, β_max 177°, odchylenie 127° | stabilnie |
| 60 | 60 | 0,59 | 0,85 | 0,8 | obrót, β_max 158° | stabilnie |
| 100 | 60 | 0,51 | 0,85 | 0,55 | obrót, β_max 151° | stabilnie |
| 100 | 70 | 0,48 | 0,5 | 0,8 | stabilnie, β 1,7° | stabilnie |

`pathDemand` dla przypadku R = 100 m / 70 km/h / hamowanie 0,85μg daje ratio = √(0,85² + 0,48²) = 0,98 < 1, czyli „wykonalne”. Symulacja kończy się obrotem auta. Ocena wykonalności i fizyka są ze sobą sprzeczne.

### 2.6 Zmiana pasa (ISO 3888-1 podobna, 3,5 m na 30 m i powrót na 25 m; kierowca pure pursuit; e5_lane.ts)

| v [km/h] | μ | utracony | maks. odchyłka [m] | maks. a_y [m/s²] | maks. β [°] | pathDemand ratio | Ocena |
|---|---|---|---|---|---|---|---|
| 60 | 0,8 | nie | 0,42 | 3,9 | 0,4 | 0,94 | OK |
| 80 | 0,8 | nie | 0,70 | 5,3 | 0,6 | **1,67** | sprzeczność z pathDemand |
| 100 | 0,8 | nie | 1,51 | 6,7 | 1,7 | **2,61** | kierowca ścina tor o 1,5 m, bez flagi |
| 120 | 0,8 | tak | 3,08 | 7,8 | 3,1 | 3,76 | OK |
| 100 | 0,55 | nie | 2,17 | 5,4 | 2,9 | 3,80 | ponad pół pasa, „nie utracony” |

Szybkość skrętu 0,7 vs 0,3 rad/s nie zmienia wyniku: ograniczenie prędkości kierownicy nie jest tu czynnikiem wiążącym.

### 2.7 Łuk 90°, R = 40 m, za szybko (e6_limit_bend.ts)

| Napęd | v [km/h] | pathDemand ratio | utracony | maks. odchyłka [m] | maks. β [°] | v końcowa [km/h] |
|---|---|---|---|---|---|---|
| FWD | 60 | 1,00 | nie | 1,1 | 0,5 | 60 |
| FWD | 65 | 1,17 | tak | 3,5 | 1,0 | 64 |
| FWD | 90 | 2,24 | tak | 39,1 | 3,1 | **88** (kierowca dalej „trzyma gaz” w poślizgu) |
| RWD | 70 | 1,36 | tak | 9,9 | 180 | 37 |

Granica między wykonalnym a niewykonalnym pokrywa się z pathDemand (ratio ≈ 1). Podsterowność FWD jest wiarygodna. Niewiarygodne jest to, że kierowca nie zdejmuje nogi z gazu i nie hamuje, gdy auto wyjeżdża z łuku.

### 2.8 Promień zawracania (e10_turncircle.ts)

| Pojazd | maxSteer w modelu | Średnica krawężnik–krawężnik (symulacja, pełny skręt, 2 m/s) | Rzeczywista | Rzeczywisty kąt skrętu (średni) | Ocena |
|---|---|---|---|---|---|
| Octavia III | 27,8° (R_tył = 5,10 m) | **13,8 m** | 10,4 m | ≈ 37° (R_tył ≈ 3,6 m) | **+33%** |
| Fiat 500 | 27,8° (R_tył = 4,37 m) | **11,8 m** | 9,3 m | ≈ 35° (R_tył ≈ 3,25 m) | **+27%** |

Komentarz `drive.ts:69` („steering lock for a typical turning circle of ≈ 10.5–11 m”) myli 2·R_tylnej osi (10,2 m) ze średnicą zawracania. Średnicę zawracania mierzy się po zewnętrznym kole przednim (krawężnik–krawężnik) albo po narożniku nadwozia (ściana–ściana).

### 2.9 Wywrócenie po uderzeniu kołami w krawężnik przy poślizgu bocznym (e8_trip.ts)

| Krawężnik [m] | v_boczna [km/h] | Wynik |
|---|---|---|
| 0,06 | 10–50 | auto wjeżdża (climb), bez przechyłu |
| 0,12 i 0,20 | 25 | przechył 27°, wraca na koła |
| 0,12 i 0,20 | 30 | przechył 39°, wraca na koła |
| 0,12 i 0,20 | 40 | 1/4 obrotu, na boku |
| 0,12 i 0,20 | 50 | przechył 111°, na boku |
| analitycznie (sztywne podparcie na krawędzi, zachowanie krętu) | — | CSV ≈ 24,8 km/h |

Próg 30–40 km/h mieści się w rozrzucie danych literaturowych (ok. 20–35 km/h przy SSF ≈ 1,4). Wynik jest jednak **identyczny dla krawężnika 12 i 20 cm**. Ramię momentu jest liczone od podłoża (`cogHeightOf`, `post-impact.ts:568`), a nie od krawędzi krawężnika (h_SM − h_kr). Klasyfikacja „bokiem” to próg binarny (`post-impact.ts:533`).

### 2.10 Wybieg po zderzeniu a bilans energii (e9_runout.ts; v = 15 m/s; v²/2μg = 14,3 m)

| Koła | β₀ / r₀ | Wybieg [m] | Ocena |
|---|---|---|---|
| wszystkie zablokowane | 0 / 0 | 14,3 | dokładnie v²/2μg |
| wszystkie zablokowane | 60° / 3 rad/s | 15,0 | OK (energia obrotu) |
| braked 0,85 | 0 / 0 | 16,9 | OK |
| toczące się | 0 / 0 | 384 m, NOT_STOPPED | fizycznie OK (opór toczenia 0,015) |
| toczące się | 90° / 0 | 14,3 | OK (opony ślizgają się bokiem) |
| przednie lewe zablokowane (uszkodzone), reszta toczy się | 0 / 0 | 36,6, obrót 17° | wiarygodne |
| przednie lewe wygięte (zbieżność 10°, opór 0,4) | 0 / 0 | 79,7, obrót 74° | wiarygodne |

### 2.11 Numeryka (e7_numerics.ts)

| Test | Wynik | Ocena |
|---|---|---|
| Zbieżność w dt (zderzenie boczne T), położenie spoczynkowe przy dt 0,004 względem 0,0005 | 1,7 cm / 1,0 cm, ψ 0,4° | OK |
| To samo przy dt = 0,016 | 15 cm / 10 cm | dopuszczalne |
| Determinizm (dwa przebiegi) | identyczne | OK |
| Bilans energii T₀ − T_end − W, zderzenie czołowe | 0,0 J | OK |
| Bilans energii na pojazd, zderzenie boczne T z kontaktem wtórnym | **±19 267 J** (suma = 0) | drobny błąd księgowania (`post-impact.ts:489-491`) |
| Małe prędkości (Fiat 500, vEps = 0,5): oscylacje v przy dt 0,004 / 0,008 / 0,012 | 0 / 183 / 228 zmian znaku | margines stabilności ×2 |
| vEps = 0,2 przy dt = 0,004 | 293 zmiany znaku (chattering) | sztywność przy małej prędkości |

---

## 3. Słabe strony

### S1. Hamowanie „ABS” kierowcy jest kierunkowo niestabilne — **KRYTYCZNE**
- **Dowód:** `drive.ts:237-240` zadaje każdemu kołu `fx = −k·μ·N_stat·1,05`. W `post-impact.ts:280-285` dla kierowcy `fx = d·sgn` jest obcinane do ±μN_dyn, a siła boczna dostaje tylko resztę okręgu (`post-impact.ts:291-294`). Przy hamowaniu tylna oś odciąża się (kx·a_x ≈ 930 N), więc |fx| = μN_dyn. Reszta = 0, czyli **tył bez siły bocznej**. Testy 2.5: zaburzenie 0,02 rad/s daje obrót o 236°. Hamowanie w łuku przy a_y = 0,48μg daje obrót. Istniejący test `drive.test.ts` „braking” przechodzi tylko dlatego, że ruch jest idealnie symetryczny.
- **Skutek:** każda rekonstrukcja free run z „hamował (ABS)” na łuku lub z korektą toru może pokazać poślizg i obrót, którego w rzeczywistości nie było. Zmienia to pozycję i kąt w chwili zderzenia.
- **Poprawka:**
  - (a) Hamowanie z ABS realizować w `vehicleRhs` jako regulację poślizgu: `fx = −min(|d|, η_ABS·μN_dyn)·sgn` z η_ABS ≈ 0,9–0,95 i zachowaniem siły bocznej co najmniej `√(1−η²)·μN` (≈ 0,3–0,44 μN). Najlepiej przez model łączonego poślizgu (Magic Formula lub model szczotkowy z kombinacją ważoną), w którym ABS trzyma λ ≈ 0,1–0,15, a siła boczna maleje płynnie, a nie do zera.
  - (b) Rozdział hamowania liczyć od **dynamicznych** nacisków (EBD): `fx_j = −k·μ·N_j(a_x)`, z tylną osią ograniczoną do ~0,9μN_j.
  - (c) Opcjonalnie prosty ESC: moment z różnicy sił hamowania lewa/prawa przy |β| > 3–5°.

### S2. Opóźnienie ABS za małe, „blokada” odwrócona i niespójna — **KRYTYCZNE / POWAŻNE**
- **Dowód (tab. 2.4):** domyślne ABS w aplikacji (`apps/web/src/simple/freerun.ts:84`, `brake: 0.85`) daje 6,43 m/s² i 60 m ze 100 km/h. Rzeczywiste auto segmentu C: 9,6–10,7 m/s², 36–40 m; literatura rekonstrukcyjna dla pełnego hamowania z ABS na suchej drodze: 8–10 m/s². Opcja „z blokadą kół” w free run to `brake: 0.75`: 5,99 m/s², koła się toczą i auto skręca. Po zderzeniu „locked” daje pełne μg = 7,85 m/s² (`post-impact.ts:274-277`). Brak μ_max ≠ μ_poślizgu, więc w modelu blokada > ABS. Na asfalcie w rzeczywistości jest odwrotnie.
- **Skutek:** przy pytaniu o drogę zatrzymania drogi wychodzą o 40–55% za długie, co wypacza analizę unikalności wypadku.
- **Poprawka:**
  - Wprowadzić dwa współczynniki tarcia: `μ_slide` (obecne „μ drogi”, wartość z przebiegu śladu hamowania) i `μ_peak = c·μ_slide` z c ≈ 1,15–1,25 (sucho), 1,1–1,2 (mokro), ≈ 1,0 (śnieg, lód, szuter).
  - Krzywa opony z maksimum: np. `μ(s) = μ_peak` do s* i spadek do `μ_slide` przy s = 1, albo Magic Formula z D = μ_peak·Fz i E < 0.
  - ABS: `a ≈ 0,9–0,95·μ_peak·g`. Blokada: `μ_slide·g`, bez sterowności (w free run mapować „blokada” na tryb `MODE_LOCKED`, a nie na `brake: 0.75`).
  - Usunąć współczynnik `0,85` jako „ABS” w `case.ts:305-307` i `freerun.ts:84` albo opisać go jako „hamowanie niepełne”.

### S3. Skręt maksymalny i promień zawracania — **POWAŻNE**
- **Dowód:** `drive.ts:70` `minTurnRadius = max(4.2, 1.9·L)` i `maxSteer = atan(L/R)` dają 27,8° dla każdego auta. Symulowana średnica krawężnik–krawężnik to 13,8 m (Octavia; rzeczywista 10,4 m) i 11,8 m (Fiat 500; rzeczywista 9,3 m) (tab. 2.8). Komentarz w kodzie myli 2·R_tylnej osi ze średnicą zawracania. Brak geometrii Ackermanna: oba koła mają ten sam kąt (`post-impact.ts:421-422`). Przy pełnym skręcie koła się szorują i promień toru środka masy rośnie z kinematycznych 5,35 m do 5,70 m.
- **Skutek:** `pathDemand` / `pathCheck` (`apps/web/src/simple/freerun.ts:114`) oznaczają jako „za ciasne” tory, które auto przejedzie (R_SM 3,9–5,4 m: zawracanie, wjazdy na posesje, parkingi). Kierowca jest wtedy „utracony” (`sat > 0,5 s` przy pełnym skręcie).
- **Poprawka:** dodać do `vehicle-db` średnicę zawracania D_k (dane producenta) i liczyć `R_tył = √((D_k/2)² − L²) − t/2 − b_opony/2`. Bez danych przyjąć D_k ≈ 3,9·L (Octavia 3,87·L, Fiat 500 4,04·L), co daje δ_max ≈ 36–38°. Dodać kąty Ackermanna dla kół wewnętrznego i zewnętrznego: `δ_i,o = atan(L/(R ∓ t/2))`.

### S4. Niespójność `pathDemand` ↔ kierowca ↔ fizyka; kryterium „utracony” — **POWAŻNE**
- **Dowód:**
  - (i) Zmiana pasa 100 km/h: ratio = 2,61 („niewykonalne”), a symulacja przechodzi z odchyłką 1,5 m i bez flagi (tab. 2.6). Kierowca pure pursuit z L_d = 2,5 + 0,35v (12 m przy 100 km/h) mocno ścina tor.
  - (ii) Odwrotnie: hamowanie w łuku z ratio 0,98 kończy się obrotem (2.5).
  - (iii) Narożnik z 3 kliknięć przy 30 km/h: ratio 1,51, kierowca przejeżdża z odchyłką 1 m (e11_sparse.ts).
  - (iv) „Utracony” dopiero przy odchyłce > 2,5 m (`drive.ts:229`): przy μ = 0,55 auto zjechało 2,17 m, czyli ponad pół pasa, bez flagi.
  - (v) `pathDemand` przyjmuje pełne μg, a model osiąga 0,70–0,77 g (tab. 2.2).
  - (vi) Komunikat w UI mówi „opony straciły przyczepność”, ale kryterium nie sprawdza wykorzystania przyczepności.
- **Poprawka:**
  - Liczyć wykonalność na torze, który kierowca faktycznie przejedzie (np. ratio z zarejestrowanego a_y/μg i wykorzystania okręgu tarcia w symulacji). Alternatywnie, dla spójności, wygładzić krzywiznę w `pathCurve` oknem odpowiadającym L_d kierowcy.
  - Kryterium „utracony”: odchyłka > max(1,0 m; 0,5·(szer. pasa − szer. auta)) **lub** wykorzystanie przyczepności przedniej/tylnej osi > 0,98 przez > 0,3 s **lub** |β| > 6–8°.
  - W `pathDemand` uwzględnić osiągalne a_y,max ≈ 0,9μg albo wyznaczyć je z modelu.

### S5. Model opony: liniowy z nasyceniem, bez wrażliwości na nacisk i relaksacji, równe Cα przód/tył — **UMIARKOWANE**
- **Dowód:** `post-impact.ts:288-294`: `fy = −Cα·atan2(wy, max(|wx|, vEps))`, obcięte do okręgu `√(μ²N² − fx²)`. Pierwszeństwo ma fx. Brak maksimum z opadaniem, Cα niezależne od Fz, μ niezależne od Fz, brak długości relaksacji, brak momentu stabilizującego. Cα jest jedno dla całego auta (`vehicle.ts:276`, `params.ts:50`). Skutki: K = 1,18–1,34°/g, v_ch 121–129 km/h, wzmocnienie r/δ +30% przy 100 km/h (tab. 2.2, 2.3). Przenoszenie obciążeń wpływa na prowadzenie tylko przez nasycenie koła wewnętrznego. Podział sztywności przechyłowej przód/tył nie istnieje (`post-impact.ts:227`: podział proporcjonalny do statycznego obciążenia osi).
- **Poprawka (minimalna):**
  - Cα na koło zależne od nacisku, degresywnie: `Cα(Fz) = c₁·Fz·(1 − c₂·Fz/Fz0)` (c₁ ≈ 18–20 1/rad, c₂ ≈ 0,1–0,2) i osobno przód/tył.
  - Efektywne obniżenie Cα przodu o 15–25% (podatność układu kierowniczego, roll steer), dobrane tak, aby K ≈ 2–2,5°/g dla FWD segmentu C.
  - μ zależne od nacisku: `μ = μ₀·(1 − 0,1·(Fz/Fz0 − 1))`, co przy przenoszeniu obciążeń daje realny efekt podziału sztywności przechyłowej; dodać parametr LLTD przód/tył (domyślnie 0,55–0,6 dla FWD).
  - Długość relaksacji σ ≈ 0,4–0,6 m (`dα/dt = (V/σ)(α_kin − α)`); usuwa przy okazji osobliwość przy małych prędkościach (S11).

### S6. Maksymalne a_y za niskie, jedno μ dla wszystkiego — **UMIARKOWANE**
- **Dowód:** tab. 2.2: 0,69–0,77 g przy μ = 0,8 (ok. 0,87–0,96μ). Realny samochód segmentu C na suchym asfalcie osiąga 0,85–0,95 g. μ = 0,8 dla suchej drogi (`case.ts:26`) to typowa wartość z hamowania z blokadą, a nie μ_peak opony w zakręcie.
- **Poprawka:** jak w S2, rozdzielić μ_peak i μ_slide. W zakresie bocznym używać μ_peak (siła boczna przy małym poślizgu). Do wyznaczania osiągalnego a_y w `pathDemand` używać tej samej wartości.

### S7. Model kierowcy — **UMIARKOWANE**
- **Dowód:**
  - Brak czasu reakcji i dynamiki nerwowo-mięśniowej. Jest tylko ograniczenie prędkości skrętu 0,7 rad/s na kołach (`drive.ts:193`), co przy przełożeniu ~15:1 daje ≈ 600°/s na kierownicy, czyli poziom manewru awaryjnego (normalna jazda 50–200°/s). Komentarz w `DrivePlan.steerRate` podaje 0,5 jako „normalne”, czyli ≈ 430°/s.
  - Kierowca nie zwalnia przed łukiem (celowo, ale należy to wyraźnie komunikować).
  - Na granicy przyczepności dalej trzyma gaz: FWD w „pługu” jedzie 88 km/h z 90 km/h (tab. 2.7).
  - Brak kontrowania opartego na β i r: pure pursuit jest czysto geometryczny.
  - L_d = 2,5 + 0,35v daje czas wyprzedzenia ≈ 0,45–0,55 s. To rozsądne, ale powoduje systematyczne ścinanie łuków (0,4–1,5 m).
  - Silnik daje stałe 3 m/s² niezależnie od prędkości (`drive.ts:196`). Brak oporu aerodynamicznego.
- **Poprawka:**
  - Domyślnie 0,25–0,35 rad/s na kołach (normalna jazda), 0,7–1,0 rad/s tylko dla „manewru obronnego”.
  - Dodać opóźnienie τ_d ≈ 0,1–0,2 s i filtr I rzędu na δ.
  - Zdejmować gaz, gdy wykorzystanie przyczepności przodu > 0,95.
  - Opcjonalnie dodać człon Stanleya / sprzężenie od r (r_ref = v·κ) i kontrowanie przy β > 5°.
  - Siła napędowa: `F = min(m·3, P_max/v)`.

### S8. Wywrócenie na krawężniku — **UMIARKOWANE**
- **Dowód:** `post-impact.ts:533`: warunek „bokiem” (`along < 0,6 && dh > 0,08 && |v| > 1,5`) jest binarny. Ramię `rollKick(..., cogHeightOf)` (`post-impact.ts:568`) nie uwzględnia wysokości krawężnika. Wyniki dla 12 i 20 cm są identyczne (tab. 2.9). Próg przewrócenia wynosi 30–40 km/h (analitycznie 24,8 km/h). Rozrzut literaturowy jest duży, więc próg sam w sobie jest dopuszczalny.
- **Poprawka:** ramię `h_SM − h_kr`. Siła uderzenia koła i obręczy w krawężnik powinna zależeć od h_kr/R_koła (np. współczynnik `min(1, h_kr/(0,4R))`). Rozważyć ciągłe przejście między wjazdem a blokadą w funkcji kąta natarcia zamiast progu 0,6.

### S9. Brak stopni swobody: przechył/pochylenie (dynamicznie), obroty kół, podatność układu kierowniczego — **UMIARKOWANE**
- **Dowód:** wektor stanu `[x, y, ψ, u, v, r, W, a_x, a_y]` (`post-impact.ts:11-23`). Przechył istnieje tylko jako stan „trip” po impulsie. Przenoszenie obciążeń jest quasi-statyczne z opóźnieniem τ = 0,1 s, co jest akceptowalne, ale nie daje przeregulowania przechyłu przy zmianie pasa. Brak dynamiki obrotu kół: tryby rolling/braked/locked są dyskretne i nie da się modelować częściowej blokady ani cyklu ABS. Po zderzeniu koła przednie mają stały kąt z konfiguracji. W free run kąt skrętu kierowcy w chwili zderzenia jest tracony: `pipeline/freerun.ts:182-183` → `simulate()` używa `sc.wheels`.
- **Poprawka:** przekazywać kąt skrętu z chwili zderzenia do trybu kół po zderzeniu (z opcjonalnym „puszczeniem kierownicy”: koła przednie samonastawne przez moment stabilizujący). Przekazywać też stan a_x/a_y (obciążenia) zamiast zerować go po zderzeniu. Pozostałe stopnie swobody nie są konieczne dla celów rekonstrukcji.

### S10. Księgowanie energii przy kontaktach wtórnych — **DROBNE**
- **Dowód:** `post-impact.ts:489-491` dzieli dT po połowie, niezależnie od faktycznej zmiany energii każdego pojazdu. W presetach zderzenia bocznego bilans na pojazd ma błąd ±19,3 kJ (suma = 0) (tab. 2.11).
- **Poprawka:** księgować `T_i,before − T_i,after` osobno dla każdego pojazdu.

### S11. Osobliwość przy małej prędkości — **DROBNE**
- **Dowód:** `vEps = 0,5 m/s` (`post-impact.ts:352`) daje tłumienie boczne 4Cα/(m·vEps) ≈ 400 1/s, czyli h·λ ≈ 1,4–2,2 przy dt = 0,004 (granica RK4 ≈ 2,8). Oscylacje „chattering” pojawiają się przy dt ≥ 0,008 albo vEps = 0,2 (tab. 2.11). Przy dt = 0,004 margines wynosi ok. 2×.
- **Poprawka:** długość relaksacji (S5) albo blokada `dt ≤ 0,8·vEps·m/(4Cα)` z ostrzeżeniem, jeśli dt jest konfigurowalne.

### S12. Pozostałe drobne
- Toczące się koła po zderzeniu dają NOT_STOPPED po 15 s (tMax) i ~380 m wybiegu. Fizycznie poprawne, ale UI powinien to sygnalizować. Brak oporu aerodynamicznego (przy 100 km/h ≈ 0,3 m/s²).
- `pathCurve`: krzywizna liczona ze zmiany kierunku w oknie ±1,5 m. Dla „klikanych” narożników daje R ≈ 5,9 m przy 3 punktach (e11_sparse.ts), zależnie od sposobu rysowania.
- Równy podział napędu na koła osi (otwarty mechanizm różnicowy, bez kontroli trakcji): na śniegu pełne przyspieszanie zjada całą siłę boczną przodu. Dopuszczalne, ale warto to opisać.
- Gradienty wizualne w `apps/web/src/playback.ts:251-252` (pochylenie 2,2°/g, przechył 4,5°/g) są realistyczne dla segmentu C. Część kosmetyczna jest OK.

### Mocne strony (zweryfikowane)
- Zakres liniowy jest identyczny z liniowym modelem jednośladowym (różnica < 1%, tab. 2.3). Kinematyka kół, transformacje i bilans momentów są poprawne.
- Znaki przenoszenia obciążeń (kx, ky; `post-impact.ts:226-227`) są poprawne. a_x/a_y z sił opon (wskazanie akcelerometru), a nie z u̇.
- Koła zablokowane i ślizg boczny dają dokładnie μg. Wybieg zgadza się z v²/2μg, a energia obrotu jest poprawnie doliczona.
- RK4 przy dt = 0,004 jest zbieżny (1–2 cm), deterministyczny, z dokładnym bilansem energii sumarycznej.
- Parametry pojazdów z katalogu (Iz, h_SM, SSF, rozstaw, Cα) są wiarygodne.
- FWD na granicy podsterowuje, RWD z napędem nadsterowuje. Kierunek zachowania jest poprawny.

---

## 4. Co poprawić najpierw (top 10)

1. **Hamowanie ABS z zachowaniem siły bocznej (S1)**: w `vehicleRhs` dla trybu kierowcy obciąć |fx| do η·μN_dyn (η ≈ 0,9) i pozostawić siłę boczną, a w `drive.ts:239` rozdzielać hamowanie od nacisków dynamicznych (EBD). Test regresyjny: hamowanie z 100 km/h z r₀ = 0,02 rad/s ⇒ |ψ_końc| < 3°; hamowanie w łuku R = 100 m przy 70 km/h ⇒ brak obrotu.
2. **μ_peak vs μ_slide (S2, S6)**: dwa współczynniki (μ_peak ≈ 1,2·μ_slide na suchej drodze). ABS ≈ 0,9–0,95·μ_peak·g, blokada = μ_slide·g. Docelowo 100 km/h → 36–44 m z ABS na suchej drodze.
3. **„Hamował z blokadą kół” w free run** zmapować na prawdziwą blokadę (`MODE_LOCKED`, brak sterowności), a nie na `brake: 0.75` (`apps/web/src/simple/freerun.ts:84`). Ujednolicić ABS przed i po zderzeniu (dziś 0,85·1,05·μN_stat przed, 0,85·μN_dyn po).
4. **Skręt maksymalny / promień zawracania (S3)**: D_k z katalogu (lub 3,9·L), `R_tył = √((D_k/2)² − L²) − t/2 − 0,1`, δ_max ≈ 36–38°; geometria Ackermanna.
5. **Spójność `pathDemand` z fizyką i kierowcą (S4)**: osiągalne a_y ≈ 0,9μ_peak·g, ocena na torze faktycznie przejechanym, kryterium „utracony” oparte na wykorzystaniu przyczepności i β oraz na progu odchyłki zależnym od szerokości pasa.
6. **Gradient podsterowności (S5)**: Cα zależne od nacisku i osobno przód/tył plus efektywna podatność układu kierowniczego; cel K ≈ 2–2,5°/g, v_ch ≈ 80–95 km/h dla FWD segmentu C. Weryfikacja testem ISO 4138 (e1_circle.ts).
7. **Kierowca (S7)**: domyślny steerRate 0,3 rad/s (normalnie) / 0,8 rad/s (obronnie), opóźnienie reakcji 0,1–0,2 s, zdejmowanie gazu przy nasyceniu przodu, ograniczenie mocy silnika P_max/v.
8. **Przekazanie stanu w chwili zderzenia (S9)**: kąt skrętu i stan przenoszenia obciążeń (a_x, a_y) z free run do `simulatePostImpact`. Opcja „kierownica puszczona”.
9. **Wywrócenie na krawężniku (S8)**: ramię `h_SM − h_kr`, siła uderzenia zależna od h_kr/R, ciągłe przejście między wjazdem a blokadą.
10. **Długość relaksacji opony i księgowanie energii (S5, S10, S11)**: σ ≈ 0,5 m (usuwa sztywność przy małych prędkościach i realistycznie opóźnia a_y), księgowanie energii kontaktów wtórnych osobno na każdy pojazd.

---

## Załącznik: eksperymenty (ten folder)

| Plik | Zawartość |
|---|---|
| `lib.ts` | pomocnicze: pojazd z `vehicle-db`, uruchomienie `simulatePostImpact` z hakiem `control`, regulator prędkości |
| `e0_params.ts` | parametry pochodne (Iz, h, SSF, K teoretyczne, promień zawracania) |
| `e1_circle.ts`, `e1b_limit.ts`, `e1c_forces.ts` | ISO 4138: stały promień 40/100 m, stały skręt z rampą prędkości, siły kół na granicy |
| `e2_step.ts` | ISO 7401: skok kierownicą przy 60–120 km/h vs liniowy model jednośladowy |
| `e3_brake.ts` | hamowanie na prostej (różne tryby, μ 0,8 / 0,55 / 0,25) |
| `e4_brake_turn.ts` | hamowanie w łuku |
| `e5_lane.ts` | zmiana pasa (ISO 3888-1 podobna) z kierowcą pure pursuit |
| `e6_limit_bend.ts` | łuk za szybko, FWD vs RWD |
| `e7_numerics.ts` | zbieżność dt, determinizm, bilans energii, sztywność przy małej prędkości |
| `e8_trip.ts` | wywrócenie na krawężniku |
| `e9_runout.ts` | wybieg po zderzeniu vs energia, koła uszkodzone |
| `e10_turncircle.ts` | średnica zawracania |
| `e11_sparse.ts` | rysowany tor z małą liczbą punktów vs pathDemand vs kierowca |
| `e12_brake_perturb.ts` | stabilność hamowania ABS na prostej z małym zaburzeniem |

Uruchomienie: `cd /home/user/CrashIt && npx tsx <ścieżka>/eX.ts`.
