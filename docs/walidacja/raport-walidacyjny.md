# Raport walidacyjny CrashIt

Wygenerowano skryptem `apps/web/scripts/validate.ts` (2026-12-13).

## Co ten raport sprawdza, a czego nie

- **Weryfikacja fizyki** (rozdz. 1): czy model zgadza się z rozwiązaniami w postaci zamkniętej i zasadami zachowania oraz czy jego parametry dają typowe rzędy wielkości.
- **Eksperymenty bliźniacze** (rozdz. 2): czy metoda odwrotna odnajduje znaną „prawdę” i czy jej przedziały 90 % są uczciwe (zawierają prawdę w ok. 90 % przypadków). Dowody generuje sam model, z dodanym szumem pomiarowym.
- **Czego tu nie ma:** porównania z rzeczywistymi testami zderzeniowymi (np. RICSAC, bazy testów NHTSA). Te dane nie są dołączone do repozytorium i nie były dostępne podczas przygotowania raportu. Eksperyment bliźniaczy nie wykryje błędu modelu fizycznego, który jest wspólny dla generowania i odtwarzania dowodów — to wymaga walidacji na danych rzeczywistych i jest otwartym zadaniem.

## 1. Weryfikacja fizyki

| wielkość | model | odniesienie | podstawa | wynik |
|---|---|---|---|---|
| Droga hamowania z blokadą kół, 100 km/h, μ = 0,8 | 49.6 m | 49.2 m | wzór v²/(2μg) | ✓ |
| Droga hamowania z ABS, 100 km/h, sucha nawierzchnia (od pełnego opóźnienia) | 44.1 m | 35–42 m | typowy zakres testów prasowych współczesnych samochodów osobowych (bez czasu reakcji); model przy domyślnym μ = 0,8 i μ_szczyt/μ = 1,2 | ⚠ odbiega |
| Skręt na pełnym wychyleniu, Škoda Octavia III (średnica zawracania z katalogu 10,4 m) | koło zewnętrzne R 5.10 m, środek masy R 3.90 m, maks. skręt 37.1° | koło zewnętrzne ≈ 5,1 m (10,4 / 2 − 0,1 m na oponę); skręt kół 30–40° | spójność geometrii Ackermanna z danymi katalogowymi | ✓ |
| Zachowanie pędu w zderzeniu (przykład, model odkształcalny) | 0.00 % różnicy | < 2 % (tarcie opon w ciągu ok. 0,1 s kontaktu) | zasada zachowania pędu | ✓ |
| Bilans energii zderzenia: energia deformacji vs utrata energii kinetycznej | E_def 67.1 kJ, ΔE_k 67.1 kJ | E_def ≤ ΔE_k (resztę pochłania tarcie) | zasada zachowania energii | ✓ |
| Zgniot czołowy przy 56 km/h w sztywną ścianę (1400 kg, szer. 1,6 m, sztywność klasy „mid”) | 60 cm (EES kontrolnie 56 km/h) | ok. 45–70 cm | rząd wielkości trwałego zgniotu współczesnych aut w teście czołowym pełnej szerokości | ✓ |

## 2. Eksperymenty bliźniacze

Scenariusz: zderzenie boczne na skrzyżowaniu (jak przykład w programie). Losowane: v₁ 30–80 km/h, v₂ 20–60 km/h, miejsce zderzenia ±0,6 m, korekty kierunków ±3,4°, restytucja 0,05–0,25, tarcie karoserii 0,3–0,7, μ jezdni 0,8 ± 0,06.
Szum pomiarowy: położenia końcowe ±0,25 m i ±3° (1σ), punkty śladów ±0,15 m. Uszkodzenia — jak w programie: klasa „lekko / średnio / mocno / bardzo mocno” najbliższa prawdziwej energii (kwantyzacja).
Warianty dowodów: **pełny** — położenia końcowe, uszkodzenia, ślady hamowania P1 przed zderzeniem i ślad znoszenia P2; **minimalny** — tylko położenia końcowe i uszkodzenia.
Solwer: jak w programie — CEM 400 próbek × do 30 iteracji, potem do 10 rund dopróbkowania a posteriori (cel ESS 400).

### Wariant pełny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 42 (38–46) ✗ | 31 | 29 (25–33) | 0.77 / 0.78 | 486 |
| 2 | 52 | 47 (41–55) | 41 | 42 (37–45) | 0.83 / 0.79 | 230 |
| 3 | 47 | 47 (42–54) | 29 | 28 (23–32) | 0.81 / 0.80 | 343 |
| 4 | 39 | 42 (38–46) | 31 | 29 (25–33) | 0.83 / 0.79 | 432 |
| 5 | 51 | 50 (44–57) | 48 | 50 (45–53) | 0.80 / 0.81 | 247 |
| 6 | 48 | 46 (41–54) | 29 | 31 (26–35) | 0.79 / 0.81 | 129 |
| 7 | 74 | 78 (70–84) | 30 | 28 (26–32) | 0.84 / 0.83 | 188 |
| 8 | 69 | 72 (62–81) | 49 | 48 (42–53) | 0.78 / 0.79 | 161 |
| 9 | 65 | 63 (55–73) | 45 | 50 (44–54) | 0.75 / 0.81 | 161 |
| 10 | 52 | 53 (47–60) | 52 | 53 (50–56) | 0.75 / 0.80 | 158 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | 0.8 km/h | 2.6 km/h | 4.9 km/h | 9 / 10 (90 %) | 13.5 km/h |
| v2 | 0.2 km/h | 1.8 km/h | 4.6 km/h | 10 / 10 (100 %) | 8.3 km/h |
| muRoad | 0.006  | 0.027  | 0.066  | 10 / 10 (100 %) | 0.213  |
| e | -0.000  | 0.028  | 0.062  | 10 / 10 (100 %) | 0.181  |

### Wariant minimalny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 42 (38–47) ✗ | 31 | 28 (24–32) | 0.77 / 0.79 | 63 |
| 2 | 52 | 49 (43–58) | 41 | 41 (37–46) | 0.83 / 0.80 | 96 |
| 3 | 47 | 49 (41–56) | 29 | 27 (22–31) | 0.81 / 0.81 | 190 |
| 4 | 39 | 44 (39–48) | 31 | 25 (23–31) | 0.83 / 0.78 | 8 |
| 5 | 51 | 51 (42–60) | 48 | 48 (40–52) | 0.80 / 0.80 | 30 |
| 6 | 48 | 47 (40–55) | 29 | 31 (25–36) | 0.79 / 0.81 | 169 |
| 7 | 74 | 69 (61–76) | 30 | 31 (27–39) | 0.84 / 0.79 | 24 |
| 8 | 69 | 67 (58–78) | 49 | 51 (45–58) | 0.78 / 0.81 | 150 |
| 9 | 65 | 61 (54–67) | 45 | 49 (45–54) ✗ | 0.75 / 0.79 | 34 |
| 10 | 52 | 53 (47–58) | 52 | 52 (48–54) | 0.75 / 0.78 | 21 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | 0.2 km/h | 2.6 km/h | 5.6 km/h | 9 / 10 (90 %) | 14.0 km/h |
| v2 | -0.2 km/h | 2.2 km/h | 5.9 km/h | 9 / 10 (90 %) | 9.6 km/h |
| muRoad | 0.001  | 0.027  | 0.053  | 10 / 10 (100 %) | 0.209  |
| e | 0.004  | 0.039  | 0.082  | 10 / 10 (100 %) | 0.207  |

## 3. Wnioski

1. **Fizyka.** Model spełnia zasady zachowania pędu i energii w zderzeniu oraz wzór na drogę hamowania z blokadą (różnica < 1 %). Geometria skrętu jest spójna z danymi katalogowymi, a tabela sztywności CRASH3 daje typowy rząd zgniotu w teście czołowym.
2. **Hamowanie z ABS** przy domyślnych parametrach suchej nawierzchni (μ = 0,8, μ_szczyt/μ = 1,2) daje 44 m ze 100 km/h. Testy prasowe współczesnych aut zwykle dają 35–42 m. Domyślne μ jest więc zachowawcze dla dobrych opon i dobrej nawierzchni. Gdy przyczepność ma znaczenie dla wniosku, należy wpisać μ zmierzone na miejscu.
3. **Metoda odwrotna** odnajduje prędkości bez widocznego obciążenia: średni błąd mediany wynosi 2–3 km/h, a największy 5–6 km/h. Pokrycie przedziałów 90 % wyniosło 9–10 na 10, co zgadza się z deklarowanym poziomem. Przy 10 przypadkach na wariant to jednak tylko wskazówka: pokrycie 9/10 jest zgodne z każdym poziomem od ok. 60 do 99 %. Do mocniejszego wniosku potrzeba serii co najmniej kilkudziesięciu przypadków i innych konfiguracji zderzeń.
4. **Ślady zwężają wynik i stabilizują obliczenia.** W wariancie pełnym ESS wynosi co najmniej 129 (przypadek 6), a w pozostałych przypadkach przekracza 150. W wariancie minimalnym spada w połowie przypadków poniżej 50, a w jednym do 8. Program ostrzega wtedy, że przedziały są przybliżone. Przedział v₂ jest w wariancie pełnym o ok. 15 % węższy.
5. **Przyczepność μ i restytucja e** praktycznie nie są wyznaczane z dowodów. Szerokość ich przedziałów odpowiada rozkładowi a priori, więc wynik dla nich odtwarza założenie, a nie pomiar. Dlatego warto mierzyć μ na miejscu.
6. **Ograniczenie zasadnicze.** Dowody są tu generowane tym samym modelem, który je odtwarza. Eksperyment bliźniaczy sprawdza solwer i uczciwość przedziałów, ale nie to, czy model fizyczny odpowiada rzeczywistym zderzeniom. Rozstrzyga to dopiero walidacja na testach rzeczywistych (RICSAC, testy inscenizowane, porównanie z programami uznanymi w praktyce biegłych), która pozostaje otwarta.

## Jak powtórzyć

```bash
bash apps/web/scripts/validate.sh
```
