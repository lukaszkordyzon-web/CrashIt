# CrashIt — ocena przydatności do opinii sądowej z zakresu rekonstrukcji wypadków drogowych

Audyt z perspektywy biegłego sądowego (rekonstrukcja wypadków), stan repozytorium: commit `8a69cde`, data 2026-12-13.
Audyt był wyłącznie do odczytu. Pliki repozytorium nie były zmieniane. Wszystkie skrypty, zrzuty ekranu i wyniki pomocnicze leżą w
`/tmp/claude-0/-home-user-CrashIt/3f9fc159-3394-5374-baa7-032ce1339b67/scratchpad/expert-recon/`.

Sposób badania: przeczytałem kod (physics-core, cem-solver, vehicle-db, apps/web/simple, docs) i przeszedłem kreator na przykładzie demonstracyjnym
(Playwright, zrzuty `s-*.png`). Uruchomiłem tryb jazdy swobodnej i tryb ekspercki, a także własne obliczenia wrażliwości i warianty solwera w Node
(`sens.ts`, `variants.ts`, `stiff.ts`). Przykład demonstracyjny to „twin experiment”: ślady wygenerował ten sam model przy prawdzie
v1 = 52 km/h, v2 = 31 km/h (`apps/web/src/simple/demo.ts:6`).

---

## Podsumowanie

CrashIt ma solidny rdzeń. Impulsowy model Kudlicha–Slibara jest poprawnie zaimplementowany i przetestowany pod kątem zasad zachowania pędu,
krętu i energii. Jest też ciekawy, czasowy model zderzenia odkształcalnych obrysów, model ruchu powypadkowego RK4 z ogumieniem, krawężnikami,
przeszkodami i dachowaniem oraz probabilistyczny solwer odwrotny (CEM + ważenie istotnościowe), który podaje przedziały zamiast jednej liczby.
W obecnej postaci program **nie nadaje się jednak do podpisania opinii sądowej**. Wynik można traktować najwyżej jako pomocniczą,
orientacyjną symulację, którą biegły musi zweryfikować w uznanym narzędziu (PC-Crash, V-SIM) i obliczeniami ręcznymi.

Główne powody:
1. Brak jakiejkolwiek walidacji względem rzeczywistych testów zderzeniowych (RICSAC, testy inscenizowane) albo względem PC-Crash.
2. Raportowane przedziały prędkości pomijają niepewność założeń modelowych. W samym przykładzie demonstracyjnym zmiana nieweryfikowalnego
   założenia o hamowaniu P2 po zderzeniu przesuwa wynik v2 z ok. 33 do ok. 52 km/h. Oba warianty „dobrze pasują” do śladów.
3. Zadanie odwrotne jest niedookreślone: 10 niewiadomych na 7 residuów. Mimo to UI pokazuje „Dobre dopasowanie”.
4. Nie ma analizy czasowo-przestrzennej ani analizy możliwości uniknięcia wypadku. W polskiej opinii to zwykle część rozstrzygająca.
5. Kreator nie zbiera danych pomiarowych, na których pracuje biegły: profilu zgniotu C1..C6, śladów powypadkowych jako dowodów, pochylenia
   jezdni, zmierzonego μ, EDR. Raport nie jest dokumentem nadającym się na załącznik: nie ma eksportu PDF, wykazu danych wejściowych,
   wersji oprogramowania ani szkicu w skali.

---

## Mocne strony

1. **Poprawna implementacja modelu impulsowego.** `packages/physics-core/src/impact/kudlich-slibar.ts:84-207`: macierz K, faza kompresji
   sticking/sliding ze stożkiem tarcia μc, restytucja S = (1+e)·Sc, energia deformacji w postaci zamkniętej sprawdzana różnicą energii
   kinetycznych. Testy (`packages/physics-core/test/impact.test.ts`) obejmują zachowanie pędu i krętu, niezmienniczość względem obrotu
   i przesunięcia sceny, symetrię zamiany etykiet, przypadek 1-D, u_n' = −e·u_n i PDOF. To dobra praktyka i dobry punkt wyjścia do
   „dowodu” poprawności rdzenia.
2. **Model ruchu powypadkowego** (`dynamics/post-impact.ts`) jest bogatszy niż w wielu prostych narzędziach. Obejmuje 4 koła z koło
   Kamma, transfer obciążeń z opóźnieniem zawieszenia, tryby kół (toczy się / hamowane / zablokowane) ustawiane per koło (w trybie
   eksperckim), krawężniki (wjazd lub blokada), słupy, drzewa, bariery, rowy, dachowanie i wtórne kontakty pojazdów kolejnymi impulsami.
   Test „droga zatrzymania = v²/(2μg)” i bilans energii T + W = T0 są w `test/post-impact.test.ts`.
3. **Probabilistyczne podejście do zadania odwrotnego.** Koszt jest wyrażony w jednostkach σ (χ²) z funkcją Hubera
   (`packages/cem-solver/src/cost.ts:12-20, 50-58`), są priory dla μ i korekt kierunku, a posterior wychodzi z ważenia istotnościowego
   (`posterior.ts`, `importance.ts`). Pokazywane są kwantyle P5/P50/P95, histogramy i macierz korelacji (tryb ekspercki). Koncepcyjnie
   to krok dalej niż „ręczne dopasowanie” w PC-Crash. Ślady stoją w roli dowodów z jawną niepewnością.
4. **Determinizm.** Seed solwera jest jawny, wynik nie zależy od podziału na workery (`test/cem.test.ts:38`), a twin experiment
   na pełnej fizyce jest w teście (`test/cem.test.ts:142`).
5. **Czytelna wizualizacja**: plan 2D ze skalą liniową, chmura niepewności położeń końcowych, odtwarzanie ruchu, 3D, przebieg siły
   i przyspieszeń w czasie zderzenia (zrzut `s-result.png`). Dla sądu, jako ilustracja, to wartościowe.
6. **Bilans energii w trybie eksperckim** (deformacja + praca tarcia P1/P2 = T0, kontrola |E_def − ΔT| = 0): w tym przykładzie
   T0 = 191,1 kJ, E_def = 75,0 kJ. To element, którego biegły szuka.
7. **Jazda swobodna** (`pipeline/freerun.ts`, `dynamics/drive.ts`): symulacja „do przodu” po narysowanym torze, z kontrolą fizycznej
   wykonalności toru (promień skrętu, przyczepność). Może stać się bazą pod analizę czasowo-przestrzenną.
8. **Jawne ostrzeżenia w trybie eksperckim**: ESS posteriora, „ν ≤ 0: problem niedookreślony”, limit iteracji
   (`apps/web/src/solver/SolverPanel.tsx:74-92`). Szkoda, że nie przechodzą do trybu prostego (patrz niżej).
9. Dobra specyfikacja w `docs/02-specyfikacja-fazy-1.md`: σ z uzasadnieniem, residua śladów opon, profil C1..C6. Kłopot w tym,
   że część z niej nie została zaimplementowana (patrz niżej).

---

## Słabe strony i braki

Skala: **krytyczne** (wyklucza użycie w opinii), **poważne** (wymaga obejścia lub ręcznej weryfikacji), **umiarkowane**, **drobne**.

### A. Metodyka i fizyka

**A1. Wynik zależy od nieweryfikowanego założenia o stanie kół po zderzeniu, a przedział niepewności tego nie obejmuje — KRYTYCZNE**
- Dowód (kod): `apps/web/src/simple/case.ts:304-312`. `wheelsFor()` przenosi deklarację „czy kierowca hamował” (przed zderzeniem)
  na wszystkie 4 koła na cały ruch powypadkowy. W trybie prostym nie da się tego zmienić, a stan kół nie jest niewiadomą solwera
  (`case.ts:357-373`).
- Dowód (obliczenia, `variants.ts`, CEM 300×25, seed 1). Wszystkie warianty kończą się J < 1, czyli wszystkie dostają etykietę
  „dobre dopasowanie”:

  | wariant założeń | v1 najlepsze (P5–P95) | v2 najlepsze (P5–P95) |
  |---|---|---|
  | jak w kreatorze (P1 ABS, P2 toczy się) | 50,8 (45–62) km/h | 33,7 (26–37) km/h |
  | P2 hamuje (ABS) po zderzeniu | 50,2 (44–55) | **52,0 (47–54)** |
  | P1 po zderzeniu nie hamuje | 44,6 (39–56) | 39,2 (35–44) |
  | model impulsowy zamiast odkształcalnego | 49,4 (41–62) | 37,9 (33–41) |

  Prawda wynosi 52 / 31 km/h. Przedziały wariantów **wzajemnie się wykluczają**, a każdy z osobna wygląda na pewny.
- Dodatkowo (`sens.ts`): po wyłączeniu modelu uszkodzeń kół P2 (koła toczące się, bez hamowania) **wcale się nie zatrzymuje**
  (NOT_STOPPED, 107 m). O tym, że P2 kończy ruch po 14 m, decyduje więc wyłącznie heurystyka „zgniot sięgnął koła → koło zablokowane”
  (`damage/wheels.ts`). Biegły nie ma jak tego zweryfikować ani skalibrować.
- Rekomendacja:
  - (a) Stan kół po zderzeniu (hamowanie i jego stopień, blokada uszkodzonego koła, opór koła uszkodzonego) powinien być jawną
    niewiadomą lub wariantem. Dla każdego koła należy dodać wybór „nieznane” z przedziałem k_b ∈ [0; 1].
  - (b) Trzeba wprowadzić **analizę wariantową** (patrz C2) z obowiązkowym porównaniem wariantów w raporcie.
  - (c) Wynik heurystyki blokady kół należy pokazać jako założenie, z możliwością nadpisania na podstawie oględzin (np. „koło LP
    zablokowane, zawieszenie wyrwane — potwierdzone na oględzinach”).

**A2. Zadanie niedookreślone, a UI melduje „Dobre dopasowanie” — KRYTYCZNE**
- Dowód: tryb ekspercki pokazuje „J_min / ν — (ν = −3 ≤ 0: problem niedookreślony, wynik to rozkład)” (zrzut `s-expert.png`). Jest
  10 niewiadomych na 7 residuów (2 × [x, y, ψ] + 1 energia). Tymczasem `Report.tsx:21-28` liczy J/nResiduals i przy J = 0,1 wyświetla
  zielone „Dobre dopasowanie — symulacja zgadza się ze śladami”. Przy ν ≤ 0 niemal każde założenie da się dopasować (por. A1).
- Rekomendacja: przy ν ≤ 2 tryb prosty powinien pokazywać ostrzeżenie „dane niewystarczające — wynik zależy od założeń”, a nie ocenę
  jakości. Ślady opon i rysy trzeba dołożyć jako residua (A3), PDOF z uszkodzeń jako residuum (A6), a położenia końcowe przyjmować
  jako 2 punkty na pojazd (np. osie lub narożniki), a nie tylko środek masy.

**A3. Ślady powypadkowe (znoszenie, rysy, żłobienia) są tylko rysunkiem i nie są dowodem w dopasowaniu — KRYTYCZNE**
- Dowód: `case.ts:87-99` (typ `SkidMark` z `when: 'after'`, `kind: 'yaw' | 'scrape'`). W `cost.ts` nie ma żadnego członu śladów.
  Jedyne użycie śladów to długość śladu „przed” (`case.ts:224-228`) w kontroli wykonalności toru i w przeliczeniu „przed hamowaniem”.
  Specyfikacja przewiduje residuum śladu z σ_track = 0,2 m (`docs/02-specyfikacja-fazy-1.md:296-306`), ale nie zostało ono
  zaimplementowane. Koniec śladów hamowania (miejsce zderzenia!) również nie wiąże położenia POI.
- Dlaczego to ważne: w praktyce (PC-Crash, metoda Burga i Mosera) rekonstrukcję broni się przede wszystkim zgodnością **torów kół
  z śladami** oraz położeń końcowych. Same położenia końcowe to za mało (A1, A2).
- Rekomendacja: dodać residuum odległości tor koła ↔ ślad (z normalizacją DOF jak w specyfikacji), dla śladów przed i po zderzeniu,
  oraz residuum „koniec śladu hamowania ≈ położenie koła w chwili zderzenia”. Ślad żłobienia albo rysę trzeba móc przypisać
  do punktu nadwozia lub felgi.

**A4. Uszkodzenia wprowadzane jako 4 klasy „ciężkości”, bez pomiaru C1..C6 — KRYTYCZNE**
- Dowód: `case.ts:41-47`: głębokość zgniotu na sztywno 8 / 22 / 40 / 65 cm, jednorodna na strefie z dokładnością do 1/3 ściany
  (`damageSpec`, `case.ts:272-288`). EES liczone jest z profilu `[d, d]` (`case.ts:296`), z σ = max(2 m/s; 30 %) (`case.ts:398`).
  Specyfikacja przewiduje profil C1..C6 (`docs/02:367`), ale nie ma go w UI.
- Dowód (aplikacja): w przykładzie użytkownik zaznaczył dla P2 „poważne (~40 cm)”, a model odkształcalny raportuje „drzwi przednie
  62 cm, odkształcenie kabiny 42 cm, zgniot/strefa 308 %”. Dla P1 zaznaczono „średnie ~22 cm na całej szerokości”, a model daje 43 cm
  na prawym narożniku i dodatkowo 42 cm na prawym boku. **Nie ma żadnej kontroli zgodności** wyliczonego profilu zgniotu z
  zaznaczonym (tylko energia). Zrzut `s-damage.png`, tekst raportu w `demo-state.json`.
- Rekomendacja: wprowadzić pomiar profilu (2/4/6 punktów, szerokość L, przesunięcie środka strefy względem osi, wysokość pomiaru),
  zdjęcia z siatką i opcjonalnie model 3D. Profil z modelu odkształcalnego powinien być porównywany z pomiarem jako residuum, z wykresem
  „zmierzony vs symulowany”. Klasy ciężkości należy zostawić tylko jako tryb szacunkowy, z wyraźnym oznaczeniem w raporcie.

**A5. Współczynniki sztywności CRASH3 bez źródła, uśrednione po klasie, a w trybie eksperckim ich edycja jest ignorowana — POWAŻNE (z błędem)**
- Dowód: `packages/vehicle-db/src/params.ts:5-11`. Tabela „Indicative CRASH3 stiffness” ma 5 klas (small/mid/large/suv/van), bez
  przywołania źródła (NHTSA, Siddall–Day, Prasad), bez rozrzutu i bez zależności od rocznika i wyniku testu.
- **Błąd**: `toVehicleParams` ustawia `stiffness` per ściana (`params.ts:54`), a model odkształcalny (domyślny, `case.ts:402`)
  bierze `faceStiffness()`, który preferuje `v.stiffness` przed `crushA/B` (`physics-core/src/structure/body.ts:59-62`).
  Pola „CRASH3 A” i „CRASH3 B” w trybie eksperckim (`apps/web/src/editor/VehiclesEditor.tsx:18-19`) **nie mają więc żadnego wpływu**
  na wynik. Sprawdzone w `stiff.ts`: podwojenie A i B pojazdu P2 daje identyczny wynik (E = 27,9 / 39,3 kJ). Biegły zmieniający
  sztywność dostaje wynik niezmieniony, bez żadnego komunikatu.
- Rekomendacja: naprawić propagację (edycja A/B ma nadpisywać `stiffness` dla ściany uderzonej albo trzeba pokazać edytor per ściana).
  Dodać bazę sztywności ze źródłem (NHTSA NCAP / testy boczne FMVSS 214), traktować A i B jako niepewne parametry (prior) i podawać
  źródło w raporcie.

**A6. PDOF z uszkodzeń nie jest dowodem w trybie prostym — POWAŻNE**
- Dowód: `case.ts:399` `pdof: [null, null]`. Kierunek siły uderzenia (ocena z deformacji i przemieszczeń elementów) to jedno
  z podstawowych ustaleń biegłego. Tutaj jest wyłącznie wynikiem modelu („godz. 1 / godz. 10”).
- Rekomendacja: dodać w kroku „Uszkodzenia” wybór PDOF (zegar lub kąt) z σ 10–15°, zgodnie ze specyfikacją (`docs/02:303`).

**A7. Rozbieżność modelu impulsowego i odkształcalnego jest duża i nieujawniana — POWAŻNE**
- Dowód (`sens.ts`): przy tych samych parametrach (prawda dema) model odkształcalny daje P1 w (5,48; 0,06; 167°), a impulsowy
  w (3,56; −0,58; 90°), czyli **77° różnicy kąta i 2 m położenia**. Solwer na modelu impulsowym daje v2 = 37,9 zamiast 33,7 km/h.
  Model odkształcalny (`impact/deformable.ts`) jest autorski i niewalidowany: lokalne współczynniki „podłużnice, silnik, koła,
  słupki” z `structure/body.ts` to założenia geometryczne. Jednocześnie **disclaimer w raporcie mówi o modelu impulsowym**
  Kudlicha–Slibara (`Report.tsx:203`), choć domyślnie używany jest model odkształcalny (`case.ts:402`). To błąd w opisie metody,
  który w sądzie zostanie wychwycony.
- Rekomendacja: w opinii stosować uznany model impulsowy (z parametrami e, μc, punkt i płaszczyzna styku) jako podstawowy.
  Model odkształcalny traktować jako wariant, dopóki nie zostanie zwalidowany. Raport musi wskazywać faktycznie użyty model,
  z wersją i parametrami (dt itd.).

**A8. Restytucja ograniczona do e ≤ 0,3 — UMIARKOWANE**
- Dowód: `case.ts:365`. Przy uderzeniach z małą prędkością (najechanie na tył < 15 km/h) e sięga 0,3–0,5 i więcej. `stiff.ts`:
  Δv uderzonego przy 15 km/h zmienia się 8,3 → 11,3 km/h dla e 0,1 → 0,5. Dla spraw „whiplash” to zasadnicza różnica.
- Rekomendacja: zakres e zależny od prędkości zbliżania (np. krzywe restytucji z literatury) albo co najmniej szerszy, edytowalny prior.

**A9. Brak pochylenia podłużnego i poprzecznego jezdni oraz stref o różnym μ — POWAŻNE**
- Dowód: w `dynamics/post-impact.ts` siły to opony, nawierzchnia ciała, krawężniki i przeszkody. Nie ma składowej grawitacji wzdłuż
  spadku ani stref tarcia (pobocze gruntowe, trawa, piasek, mokra plama). μ jest jedno dla całej sceny (`opts.mu`), wyjątkiem jest
  „soil” w rowach.
- Rekomendacja: model terenu (spadek i przechyłka jako płaszczyzny lub siatka) oraz poligony z μ (z możliwością wpisania pomiaru).

**A10. Tarcie nawierzchni tylko z klasy „sucha/mokra/…” — POWAŻNE**
- Dowód: `case.ts:25-32`. Nie da się wpisać zmierzonego opóźnienia (opóźnieniomierz, XL-Meter, próba hamowania) ani μ dla opon
  zimowych / letnich, ani temperatury. Wartości 0,8 ± 0,07 dla suchej to przybliżenie z dolnej części typowego zakresu (0,7–1,0).
- Rekomendacja: pole „zmierzone μ / opóźnienie, metoda, σ”. Prior μ powinien być wąski, jeśli pomiar jest, a szeroki, jeśli go nie ma.

**A11. Prędkość „przed hamowaniem” obliczana uproszczonym wzorem, bez narastania opóźnienia i z niespójnym k_b — POWAŻNE**
- Dowód: `packages/physics-core/src/pre-impact.ts:2-4`: v0 = √(v² + 2·k_b·μg·s). Brakuje członu narastania opóźnienia
  (a·t_n/2) stosowanego w polskiej praktyce. Dla ABS użyto k_b = 0,85 (`Report.tsx:39`), mimo że przykład ma narysowane ślady
  „blokady kół”. Kreator przyjmuje sprzeczność „ABS + ślady blokowania” bez ostrzeżenia (`s-traces.png`). Wartość jest wyliczona
  z najlepszego dopasowania, a nie z rozkładu (brak przedziału).
- Rekomendacja: wzór z t_n (czas narastania, typowo 0,1–0,3 s) i jawnie przyjętym opóźnieniem. Spójność ABS/ślady (ślady ABS są
  słabe i przerywane) powinna być sprawdzana. Podawać przedział wynikający z posteriora i z niepewności μ.

**A12. Moment bezwładności, położenie środka masy i wymiary z korelacji, baza 42 modeli — UMIARKOWANE**
- Dowód: `vehicle-db/src/params.ts`: Iz ≈ 0,82·m·(L²+W²)/12, rozstaw kół = szerokość − 0,25 m, rozkład nacisków według napędu.
  `models.ts` zawiera 42 pozycje osobowe i dostawcze (do 3,5 t). Nie ma pola na masę z dowodu rejestracyjnego / świadectwa homologacji,
  rzeczywiste naciski osi ani VIN. W trybie prostym można zmienić tylko „osoby i bagaż”. Pojęcie „masa własna bez kierowcy” jest
  niejednoznaczne (masa w stanie gotowym do jazdy wg UE zawiera 75 kg kierowcy).
- Rekomendacja: edycja masy, rozstawu osi i kół w trybie prostym, źródło danych przy każdej wartości, import z bazy (np. danych
  homologacyjnych), Iz z uznanej korelacji (np. Garrott, MacInnis) z podaniem jej nazwy.

### B. Niepewność i wrażliwość

**B1. Posterior oparty na ~13 efektywnych próbkach, a tryb prosty tego nie ujawnia — KRYTYCZNE**
- Dowód: w aplikacji (przykład demonstracyjny): „ESS posteriora 13 / 6000 ⚠ mało efektywnych próbek”, „limit iteracji · 30 iter.
  · 16000 symulacji · 44,7 s” (tryb ekspercki, `s-expert.png`). W trybie prostym te same kwantyle są podane jako „prawdopodobnie
  42–62 km/h” bez żadnego ostrzeżenia (`Report.tsx:53-56`, `s-result.png`). Przy ESS ≈ 13 kwantyle P5/P95 są statystycznie bez
  wartości. Ten sam problem przy różnych seedach w Node: ESS 24–371 w zależności od wariantu.
- Rekomendacja: twardy próg (np. ESS ≥ 200), poniżej którego tryb prosty nie pokazuje przedziału albo automatycznie dolicza próbki
  (`postEssTarget` jest, ale `postRounds = 10` nie wystarcza). W raporcie podawać ESS, liczbę symulacji i powtarzalność względem seeda.

**B2. Brak analizy wrażliwości i analizy wariantowej — POWAŻNE**
- Dowód: nie ma funkcji „wariant”, „porównaj”, „tornado” ani „wpływ parametru”. Ręcznie wykonana analiza (`sens.ts`, prawda dema)
  pokazuje, które założenia dominują. Przesunięcie położenia końcowego P2:
  - P2 hamuje po zderzeniu: 7 m;
  - wyłączony model uszkodzeń kół: P2 nie zatrzymuje się;
  - e = 0 → 0,3: 2,4 m;
  - μc 0,2 → 0,8: 3 m;
  - μ 0,7 → 0,9: 2,6 m;
  - v1 ± 5 km/h: ±1,5 m;
  - masa P1 + 200 kg: 0,8 m.

  Założenia, których biegły nie zna, ważą więc więcej niż sama prędkość.
- Rekomendacja: moduł wariantów (kopie sprawy z innymi założeniami, rozwiązywane i zestawiane w jednej tabeli), wykres wrażliwości
  (lokalne pochodne lub wariancja Sobola z próbek posteriora), automatyczny wariant „najmniej i najbardziej korzystny dla uczestnika”.
  Tego oczekuje sąd.

**B3. Niespójne liczby w raporcie (mediana kontra najlepsze dopasowanie) — UMIARKOWANE**
- Dowód: na karcie P1 jest „54 km/h” (P50, `Report.tsx:50`), a w opisie przebiegu „z prędkością ok. 52 km/h” (najlepsze dopasowanie,
  `Report.tsx:78`). Analogicznie P2: 30 kontra 33 km/h. „Przed hamowaniem ok. 64 km/h” jest liczone z najlepszego dopasowania. Tabela
  Δv, EES i PDOF to pojedyncza symulacja bez przedziałów, choć posterior ma pochodne Δv (`posterior.ts`, `derived`). Zrzut `s-result.png`.
- Rekomendacja: jedna konwencja (np. wartość najbardziej prawdopodobna + przedział 90 %) dla wszystkich wielkości, z jawnym podpisem.

**B4. Stałe σ niezależne od jakości dokumentacji — UMIARKOWANE**
- Dowód: `case.ts:397`: σ_pos = 0,4 m i σ_ψ = 6° na sztywno, a kreator mówi „Dokładność rzędu pół metra w zupełności wystarczy”
  (`Wizard.tsx`, krok Wraki). Położenie wraku ustawia się wyłącznie przeciąganiem sylwetki. Nie można wpisać współrzędnych
  z protokołu oględzin (odległości od punktu odniesienia, PO).
- Rekomendacja: wpisywanie położeń przez pomiar (PO + dwie odległości dla dwóch punktów pojazdu, np. osi kół), σ zależne od źródła
  (tachimetr 0,05 m, szkic policyjny 0,3–0,5 m, tylko zdjęcia 1 m).

### C. Analiza czasowo-przestrzenna i możliwość uniknięcia wypadku

**C1. Brak analizy czasowo-przestrzennej — KRYTYCZNE (dla polskiej opinii)**
- Dowód: grep „reakcj|unikn|czas reakcji” w `apps/` i `packages/` nie daje żadnej implementacji. Specyfikacja zapowiada
  `braking.ts` z czasem reakcji (`docs/01-architektura.md:63`, `docs/02:231`), ale plik nie istnieje (`physics-core/src/dynamics`
  zawiera tylko `contact.ts`, `drive.ts`, `post-impact.ts`). Nie ma też: momentu powstania stanu zagrożenia, czasu reakcji (0,8–1,2 s,
  z rozróżnieniem prostej i złożonej), drogi zatrzymania, odległości od miejsca zderzenia w chwili dostrzeżenia, prędkości
  dopuszczalnej i bezpiecznej, wariantu „gdyby jechał z prędkością dozwoloną”, diagramu czas–droga, widoczności nocą (zasięg świateł
  mijania) i analizy z perspektywy uczestnika.
- Jazda swobodna (`pipeline/freerun.ts`) startuje oba pojazdy jednocześnie z początków narysowanych torów. Synchronizacja czasowa
  zależy więc od tego, jak długie tory się narysuje. Nie ma parametru opóźnienia startu ani „punktu dostrzeżenia”. W teście
  (`s-freerun2.png`) pojazdy „minęły się o 2,0 m”: wynik zależny od rysunku.
- Pola „oświetlenie”, „mgła/widoczność” nie wpływają na żadne obliczenie (`case.ts:116-139`, użyte tylko w opisie i 3D).
- Rekomendacja: osobny moduł „Analiza czasowo-przestrzenna”. Ma liczyć wstecz od chwili zderzenia przebieg prędkości i położeń
  obu pojazdów (z posteriora), wyznaczać położenia w chwili t = −(t_r + t_n), przeprowadzić porównanie z prędkością dopuszczalną,
  a także zbudować diagram droga–czas i tabelę „możliwość uniknięcia: tak/nie przy założeniach X” wraz z przedziałami.

### D. Kreator: jakie dane są zbierane

**D1. Braki w zbieranych dowodach — POWAŻNE.** Kreator nie ma pól na:
- profil zgniotu C1..C6 (A4) i PDOF (A6);
- pochylenie i przechyłkę (A9), zmierzone μ (A10);
- pole odłamków (rozrzut szkła i elementów, które zwykle wskazują miejsce zderzenia), plamy płynów, miejsce zatrzymania odłamków;
- dane EDR/ACM (prędkość przed zderzeniem, Δv z modułu poduszek, pedał hamulca), tachograf (pojazdy ciężarowe), wideo
  (monitoring/rejestrator), telematykę;
- sygnalizację świetlną (fazy, cykl), znaki, ograniczenie prędkości, pierwszeństwo, pasy ruchu, światła pojazdów;
- zeznania świadków jako alternatywne hipotezy (warianty);
- stan techniczny: ogumienie (bieżnik, ciśnienie), hamulce, oświetlenie, ładunek i jego rozmieszczenie, pasażerowie
  z rozmieszczeniem (tu jest tylko masa zbiorcza);
- metadane sprawy: sygnatura, zleceniodawca, data i godzina zdarzenia, biegły, źródła materiału dowodowego.

**D2. Brak powiązania danych z ich źródłem — POWAŻNE.** Żadne pole nie ma atrybutu „źródło” (protokół oględzin k. xx akt, szkic,
zdjęcie nr, pomiar własny). W opinii każda przyjęta wartość musi wskazywać źródło.

**D3. Niespójności niewykrywane — UMIARKOWANE.** Przykłady: ABS a ślady blokowania (A11), zgniot z modelu a deklarowany (A4).
Kreator nie ostrzega też, gdy narysowane ślady hamowania kończą się w innym miejscu niż wskazane miejsce zderzenia
(w przykładzie ok. 2–2,5 m przed POI po korekcie solwera).

**D4. Drobne usterki UI — DROBNE.** W kroku „Tor” żaden z przycisków pewności miejsca zderzenia (±1 / ±3 / ±6 m) nie jest zaznaczony,
choć promień w przykładzie wynosi 2 m (`s-impact.png`). Liczby mają kropkę dziesiętną zamiast przecinka („5.4 m”, „0.80”).
Formy gramatyczne są niepoprawne („Škoda Octavia III jechał”).

### E. Raport jako załącznik do opinii

**E1. Brak eksportu dokumentu (PDF/DOCX/druk) i szkicu w skali — KRYTYCZNE**
- Dowód: jedyny eksport to JSON sprawy (`apps/web/src/App.tsx:22-37`). Nie ma `window.print`, PDF ani SVG planu. Plan ma podziałkę
  liniową (`map/MapPlan.tsx:504, 844`), ale nie da się go wydrukować w określonej skali (1:200, 1:250) z legendą, PO, siatką,
  oznaczeniami śladów i położeń.
- Rekomendacja: generator raportu PDF z sekcjami: dane wejściowe ze źródłami, przyjęte założenia, model i jego wersja, parametry
  numeryczne, wyniki z przedziałami, warianty, wykresy (prędkość–czas, droga–czas, bilans energii), szkic w skali, ilustracje
  sekwencji (klatki co 0,1–0,2 s).

**E2. Odtwarzalność i wersjonowanie — POWAŻNE**
- Dowód: zapis `{kind, version: 1, case, values}` (`App.tsx:37`). Nie zawiera wersji aplikacji ani commitu, seeda, liczby próbek,
  wyniku posteriora, modelu zderzenia ani dt. Ponowne wczytanie za rok, na innej wersji kodu, da inny wynik bez śladu przyczyny.
- Rekomendacja: zapis pełnego zestawu wejść i ustawień solwera, wersji i commitu, sumy kontrolnej danych pojazdów oraz wyników.
  Raport powinien mieć identyfikator i hash.

**E3. Treści wykraczające poza kompetencje biegłego od rekonstrukcji — POWAŻNE**
- Dowód: `components/Safety.tsx:206-280`, sekcja „Siły i bezpieczeństwo pasażerów”: „Ryzyko poważnych obrażeń kierowcy (MAIS 3+)
  ok. 39 %”, „uderzenie drzwi w kierowcę 50 km/h po 18 ms”, THIV i ASI według EN 1317 (norma dla barier drogowych, nie dla zderzeń
  pojazd–pojazd), jednowymiarowy model kierowcy. W opinii z zakresu rekonstrukcji takie liczby to materiał do natychmiastowego
  podważenia (kompetencje medyczne i biomechaniczne). Przy obecnym, niewalidowanym modelu odkształcalnym są to liczby bez podstaw.
- Rekomendacja: wyłączyć tę sekcję z raportu „do opinii” albo oznaczyć ją jako „ilustracja, poza zakresem opinii”, z adnotacją
  o braku walidacji.

**E4. Disclaimer niezgodny z użytą metodą — UMIARKOWANE.** Patrz A7 (`Report.tsx:203`).

### F. Walidacja

**F1. Brak walidacji względem rzeczywistych zderzeń i PC-Crash — KRYTYCZNE**
- Dowód: grep „RICSAC | PC-Crash | crash test | NHTSA” znajduje jedynie wzmiankę w specyfikacji. Plan `docs/03-plan-wdrozenia.md:69-75`
  przewiduje „2d. Porównanie z literaturą” i `docs/validation-report.md`. Pliku nie ma (`docs/` zawiera 3 pliki).
- Istniejące testy to:
  - niezmienniki matematyczne (bardzo dobre);
  - zgodność modelu odkształcalnego z impulsowym w przypadku centralnym;
  - twin experiments, w których ślady generuje **ten sam** model. Dowodzą tylko, że solwer odwraca własny model, a nie że model
    opisuje rzeczywistość. Demo w aplikacji to także twin.
- Kalibracja przedziałów (`test/cem.test.ts:102`) jest sprawdzana na funkcji kwadratowej, a nie na fizyce z błędem modelu.
- Rekomendacja (minimum, aby bronić narzędzia w sądzie):
  - (1) RICSAC 1–12 (zderzenia 90° i skośne z pomiarem prędkości i położeń);
  - (2) testy inscenizowane (np. DEKRA, AZT, CRASH-Tests EVU, badania IES Kraków), co najmniej 20 przypadków różnych konfiguracji;
  - (3) porównanie z PC-Crash na tych samych danych wejściowych (impuls + ruch powypadkowy);
  - (4) raport z rozkładem błędu v i Δv oraz z pokryciem przedziałów (czy prawda mieści się w P5–P95 w ≥ 85 % przypadków);
  - (5) walidację modelu odkształcalnego względem profili zgniotu z testów NCAP.

### G. Zakres typowych sytuacji

| Sytuacja | Stan | Uwagi |
|---|---|---|
| Dwa samochody osobowe, uderzenie boczne / czołowe / skośne | **obsługiwane** | podstawowy przypadek |
| Najechanie na tył przy małej prędkości | częściowo | ograniczenie e ≤ 0,3 (A8); brak modelu biomechanicznego, który zresztą nie powinien być w opinii |
| Pieszy, rowerzysta | **brak** | `Scenario.vehicles` to krotka 2 pojazdów (`model/scenario.ts:113`). Nie ma modelu rzutu pieszego (Searle, Kühnel, wieloczłonowy) ani analizy widoczności. A to najczęstsze sprawy karne. |
| Motocykl | **brak** | w bazie są tylko osobowe i dostawcze (`vehicle-db/src/models.ts`, 42 modele) |
| Ciężarowy, autobus, zestaw z naczepą / przyczepą | **brak** | brak przegubów i osi wielokrotnych, „van” do 3,5 t |
| Więcej niż 2 pojazdy (karambol, wtórne zderzenie z trzecim) | **brak** | krotka 2 pojazdów |
| Pojedynczy pojazd w słup / drzewo jako zdarzenie pierwotne | **brak w rekonstrukcji** | przeszkody tylko w ruchu powypadkowym lub w jeździe swobodnej; `missingFor` wymaga 2 pojazdów |
| Dachowanie | częściowo | jest model, a dowód to tylko pozycja (koła/bok/dach) i miejsce początku; brak walidacji |
| Zderzenie na spadku / przechyłce | **brak** | A9 |
| Mokra, oblodzona nawierzchnia | uproszczone | tylko klasa μ, jedna dla całej sceny |
| ABS a blokada | uproszczone | ABS = stałe k_b = 0,85·μN, bez dynamiki narastania. Blokada uszkodzonego koła to heurystyka. |
| ESP / ingerencja systemów | **brak** | — |
| Kierowca skręcający / poślizg przed zderzeniem | częściowo | β, ω przed zderzeniem są w modelu, ale nie jako niewiadome w trybie prostym. Kontrola wykonalności toru jest. |
| Krawężniki, bariery, rowy | obsługiwane | interesujący element, niewalidowany |

### H. Zaobserwowane błędy i wyniki niewiarygodne (podsumowanie)

1. Edycja CRASH3 A/B w trybie eksperckim nie działa przy modelu odkształcalnym (A5). **Błąd.**
2. „Dobre dopasowanie” przy ν ≤ 0 i ESS = 13 (A2, B1).
3. Disclaimer „model impulsowy” przy modelu odkształcalnym (A7).
4. Mediana i najlepsze dopasowanie mieszane w jednym raporcie (B3).
5. ABS z jednoczesnym śladem blokady bez ostrzeżenia, v0 liczone z k_b = 0,85 (A11).
6. Zgniot z modelu (62 cm drzwi, „308 % strefy”) niezgodny z deklarowanym „~40 cm” bez sygnalizacji (A4).
7. P2 bez heurystyki blokady kół nie zatrzymuje się w ogóle: wynik położenia końcowego stoi na jednej heurystyce (A1).
8. Wyniki obliczeń (mediana) zgadzają się z prawdą twin experimentu (52/31 km/h → 54/30 km/h), co potwierdza poprawność działania
   solwera **w obrębie własnego modelu**. Zmiana wyłącznie założeń daje jednak inny, równie „dobry” wynik (A1).

---

## Co poprawić najpierw (top 10)

1. **Walidacja na danych rzeczywistych** (RICSAC + testy inscenizowane + porównanie z PC-Crash) i opublikowany raport walidacyjny
   z błędami i pokryciem przedziałów (F1). Bez tego żadna opinia oparta na programie nie obroni się w sądzie.
2. **Ślady opon i rysy jako residua w koszcie** (przed i po zderzeniu, koniec śladu hamowania jako wiązanie POI). Położenia końcowe
   przez 2 punkty na pojazd (A3, A2).
3. **Stan kół po zderzeniu i inne założenia jako niewiadome lub warianty**, z modułem analizy wariantowej i wrażliwości
   oraz tabelą porównawczą wariantów w raporcie (A1, B2).
4. **Moduł analizy czasowo-przestrzennej i możliwości uniknięcia** (czas reakcji, narastanie opóźnienia, droga zatrzymania,
   prędkość dopuszczalna, diagram droga–czas, warunki widoczności) (C1, A11).
5. **Pomiar profilu zgniotu C1..C6 i PDOF** jako dowody, z porównaniem profilu zmierzonego i symulowanego, plus sztywności ze źródłem
   i niepewnością. Naprawić błąd ignorowania edycji A/B (A4, A5, A6).
6. **Rzetelna komunikacja niepewności w trybie prostym**: blokada wyniku przy ESS < 200 lub ν ≤ 2, jedna konwencja liczb
   (wartość + przedział 90 %), przedziały także dla Δv, EES i v0 (B1, B3, A2).
7. **Raport PDF do akt**: dane wejściowe ze źródłami, założenia, model i wersja, ustawienia solwera, wyniki z przedziałami, warianty,
   szkic w skali, sekwencja klatek. Sekcja „obrażenia/MAIS” usunięta lub oznaczona jako poza zakresem (E1, E3, D2).
8. **Pełna odtwarzalność**: zapis wersji aplikacji, seeda, ustawień, modelu zderzenia i wyników. Identyfikator i hash raportu (E2).
9. **Model jako podstawa opinii**: domyślnie impulsowy (uznany), odkształcalny jako wariant do czasu walidacji. Poprawny opis metody
   w raporcie (A7, E4).
10. **Teren i dane wejściowe**: pochylenie i przechyłka, strefy μ, zmierzone μ i opóźnienie, wpis położeń z pomiaru od PO,
    edytowalne σ, pole odłamków, EDR. W dalszej kolejności piesi, motocykle, pojazdy ciężkie, więcej niż 2 uczestników (A9, A10, B4,
    D1, G).

---

### Załączniki (scratchpad)
- Zrzuty: `s-place.png`, `s-roads.png`, `s-conditions.png`, `s-vehicles.png`, `s-impact.png`, `s-wrecks.png`, `s-traces.png`,
  `s-damage.png`, `s-result.png`, `s-result-scroll.png`, `s-expert.png`, `s-freerun2.png`
- Stan aplikacji po rozwiązaniu dema: `demo-state.json`
- Skrypty: `run1.cjs`, `run2.cjs`, `run3.cjs` (Playwright), `sens.ts` (wrażliwość), `variants.ts` (CEM dla wariantów założeń),
  `stiff.ts` (błąd sztywności, restytucja przy najechaniu na tył)
