# Raport walidacyjny CrashIt

Wygenerowano skryptem `apps/web/scripts/validate.ts` (2026-12-30).

## Co ten raport sprawdza, a czego nie

- **Weryfikacja fizyki** (rozdz. 1): czy model zgadza się z rozwiązaniami w postaci zamkniętej i zasadami zachowania oraz czy jego parametry dają typowe rzędy wielkości.
- **Eksperymenty bliźniacze** (rozdz. 2): czy metoda odwrotna odnajduje znaną „prawdę” i czy jej przedziały 90 % są uczciwe (zawierają prawdę w ok. 90 % przypadków). Dowody generuje sam model, z dodanym szumem pomiarowym.
- **Porównanie z testami zderzeniowymi** (rozdz. 1): zgniot w ok. 160 próbach NHTSA (ściana, wózek w bok, słup w bok), z podziałem na próby użyte do doboru sztywności i próby tylko sprawdzające.
- **Czego tu nie ma:** porównania ruchu po zderzeniu z testami dwóch aut (RICSAC) ani uderzeń w tył. Eksperyment bliźniaczy nie wykryje błędu modelu fizycznego, który jest wspólny dla generowania i odtwarzania dowodów.

## 1. Weryfikacja fizyki

| wielkość | model | odniesienie | podstawa | wynik |
|---|---|---|---|---|
| Droga hamowania z blokadą kół, 100 km/h, μ = 0,8 | 49.6 m | 49.2 m | wzór v²/(2μg) | ✓ |
| Droga hamowania z ABS, 100 km/h, sucha nawierzchnia (od pełnego opóźnienia) | 44.1 m | 35–42 m | typowy zakres testów prasowych współczesnych samochodów osobowych (bez czasu reakcji); model przy domyślnym μ = 0,8 i μ_szczyt/μ = 1,2 | ⚠ odbiega |
| Skręt na pełnym wychyleniu, Škoda Octavia III (średnica zawracania z katalogu 10,4 m) | koło zewnętrzne R 5.10 m, środek masy R 3.90 m, maks. skręt 37.1° | koło zewnętrzne ≈ 5,1 m (10,4 / 2 − 0,1 m na oponę); skręt kół 30–40° | spójność geometrii Ackermanna z danymi katalogowymi | ✓ |
| Zachowanie pędu w zderzeniu (przykład, model odkształcalny) | 0.00 % różnicy | < 2 % (tarcie opon w ciągu ok. 0,1 s kontaktu) | zasada zachowania pędu | ✓ |
| Bilans energii zderzenia: energia deformacji vs utrata energii kinetycznej | E_def 72.4 kJ, ΔE_k 72.4 kJ | E_def ≤ ΔE_k (resztę pochłania tarcie) | zasada zachowania energii | ✓ |

### Zgniot w testach zderzeniowych

Ten sam model zderzenia, który liczy wypadki, przeprowadzono przez 159 prób z raportów NHTSA (`testy-nhtsa.json`: masa, wymiary, prędkość i zmierzony zgniot każdego auta). Próby są znormalizowane: ściana sztywna 56 km/h, wózek 1367 kg w bok 62 km/h, słup 254 mm w bok 32 km/h. Próba ze słupem jest taka sama jak w Euro NCAP; Euro NCAP nie publikuje zgniotów w centymetrach, dlatego punktem odniesienia są raporty NHTSA.

Sztywność dobrano na połowie prób; druga połowa tylko sprawdza wynik.

**Próby użyte do doboru**

| próba | miejsce | pomiar, średnio [cm] | rozrzut między autami | model, średnio [cm] | średni błąd dla jednego auta [cm] |
|---|---|---|---|---|---|
| ściana sztywna, 56 km/h (29) | środek | 43,5 | ± 10,5 | 44,8 | 7,2 |
| ściana sztywna, 56 km/h (29) | podłużnice | 41,2 | ± 10,6 | 44,8 | 7,9 |
| ściana sztywna, 56 km/h (29) | narożniki | 30,5 | ± 11,4 | 41,4 | 13,2 |
| wózek w bok, 62 km/h (27) | największy | 21,8 | ± 3,5 | 22,1 | 3,6 |
| wózek w bok, 62 km/h (27) | średni | 18,2 | ± 3,9 | 20,1 | 3,9 |
| słup w bok, 32 km/h (23) | największy | 35,1 | ± 5,8 | 30,6 | 6,6 |
| słup w bok, 32 km/h (23) | szerokość w połowie głębokości | 62,6 | ± 7,9 | 66,8 | 7,5 |

**Próby tylko sprawdzające**

| próba | miejsce | pomiar, średnio [cm] | rozrzut między autami | model, średnio [cm] | średni błąd dla jednego auta [cm] |
|---|---|---|---|---|---|
| ściana sztywna, 56 km/h (28) | środek | 49,1 | ± 9,0 | 45,4 | 7,9 |
| ściana sztywna, 56 km/h (28) | podłużnice | 46,8 | ± 9,1 | 45,4 | 7,3 |
| ściana sztywna, 56 km/h (28) | narożniki | 36,1 | ± 9,5 | 42,7 | 10,0 |
| wózek w bok, 62 km/h (22) | największy | 20,0 | ± 4,5 | 20,8 | 4,4 |
| wózek w bok, 62 km/h (22) | średni | 15,7 | ± 4,2 | 19,3 | 5,2 |
| słup w bok, 32 km/h (30) | największy | 32,7 | ± 5,6 | 30,1 | 5,4 |
| słup w bok, 32 km/h (30) | szerokość w połowie głębokości | 66,5 | ± 20,6 | 62,5 | 12,0 |

**Auta z listy programu, które były w tych próbach** (największy zgniot; ściana: środek przodu)

| auto | ściana: pomiar / model [cm] | wózek w bok | słup w bok |
|---|---|---|---|
| Volkswagen Tiguan | 26 i 38 / 38 | – | 29 / 29 |
| Audi A4 | 43 / 43 | 22 / 28 | 34 / 25 |
| Audi Q5 | 40 i 53 / 46 | 18 / 26 | 37 / 29 |
| Hyundai Tucson | 40 / 41 | 22 / 25 | 34 / 29 |
| BMW X5 | 39 / 39 | 18 / 21 | 34 / 28 |
| Toyota Corolla | 47 / 46 | 18 / 19 | 30 / 28 |

Sztywność tych aut dobrano osobno do ich własnych prób, więc ta tabela pokazuje dopasowanie, a nie niezależny sprawdzian. Dwie próby tego samego auta potrafią się różnić o ponad 10 cm.

Dawna próba Euro NCAP (przesunięta bariera odkształcalna, 64 km/h): auto i bariera razem uginają się w modelu o 115–128 cm; w opublikowanych próbach IIHS z tą samą barierą 125–159 cm (Nolan, 17. konferencja ESV).

Narożniki przodu gniotą się w modelu za głęboko: prawdziwe auto ma przód zaokrąglony, a pomiar odnosi się do kształtu sprzed próby. Sztywność tyłu jest orientacyjna i niesprawdzona. Uderzenie przodem w słup lub drzewo nie ma tu własnej próby.

## 2. Eksperymenty bliźniacze

> Policzone 2026-12-29, przed dobraniem sztywności do prób z rozdz. 1. Nie powtórzono ich dla nowych stref zgniotu.

Scenariusz: zderzenie boczne na skrzyżowaniu (jak przykład w programie). Losowane: v₁ 30–80 km/h, v₂ 20–60 km/h, miejsce zderzenia ±0,6 m, korekty kierunków ±3,4°, restytucja 0,05–0,25, tarcie karoserii 0,3–0,7, μ jezdni 0,8 ± 0,06.
Szum pomiarowy: położenia końcowe ±0,25 m i ±3° (1σ), punkty śladów ±0,15 m. Uszkodzenia — jak w programie: klasa „lekko / średnio / mocno / bardzo mocno” najbliższa prawdziwej energii (kwantyzacja).
Warianty dowodów: **pełny** — położenia końcowe, uszkodzenia, ślady hamowania P1 przed zderzeniem i ślad znoszenia P2; **minimalny** — tylko położenia końcowe i uszkodzenia.
Solwer: jak w programie — CEM 400 próbek × do 30 iteracji, potem do 10 rund dopróbkowania a posteriori (cel ESS 400).

### Wariant pełny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 41 (36–46) | 31 | 34 (30–38) | 0.77 / 0.79 | 257 |
| 2 | 52 | 48 (44–52) | 41 | 41 (37–45) | 0.83 / 0.79 | 61 |
| 3 | 47 | 47 (42–52) | 29 | 28 (24–32) | 0.81 / 0.81 | 424 |
| 4 | 39 | 39 (33–42) | 31 | 31 (27–38) | 0.83 / 0.81 | 21 |
| 5 | 51 | 50 (45–54) | 48 | 49 (44–53) | 0.80 / 0.79 | 146 |
| 6 | 48 | 46 (41–51) | 29 | 30 (26–34) | 0.79 / 0.82 | 346 |
| 7 | 74 | 74 (63–82) | 30 | 29 (25–33) | 0.84 / 0.81 | 49 |
| 8 | 69 | 69 (61–77) | 49 | 49 (44–53) | 0.78 / 0.80 | 93 |
| 9 | 65 | 67 (60–73) | 45 | 46 (41–51) | 0.75 / 0.78 | 266 |
| 10 | 52 | 56 (50–62) | 52 | 54 (49–60) | 0.75 / 0.79 | 201 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | 0.6 km/h | 1.9 km/h | 4.4 km/h | 10 / 10 (100 %) | 11.4 km/h |
| v2 | 0.6 km/h | 1.0 km/h | 3.2 km/h | 10 / 10 (100 %) | 9.0 km/h |
| muRoad | 0.005  | 0.025  | 0.040  | 10 / 10 (100 %) | 0.205  |
| e | 0.010  | 0.030  | 0.056  | 10 / 10 (100 %) | 0.184  |

### Wariant minimalny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 35 (30–44) | 31 | 32 (28–35) | 0.77 / 0.79 | 23 |
| 2 | 52 | 47 (41–51) ✗ | 41 | 43 (39–48) | 0.83 / 0.78 | 90 |
| 3 | 47 | 45 (38–50) | 29 | 29 (24–35) | 0.81 / 0.81 | 125 |
| 4 | 39 | 35 (29–44) | 31 | 31 (24–40) | 0.83 / 0.81 | 25 |
| 5 | 51 | 52 (44–57) | 48 | 47 (41–55) | 0.80 / 0.77 | 12 |
| 6 | 48 | 44 (37–51) | 29 | 31 (26–35) | 0.79 / 0.82 | 197 |
| 7 | 74 | 75 (66–83) | 30 | 29 (25–33) | 0.84 / 0.79 | 116 |
| 8 | 69 | 74 (63–74) | 49 | 57 (48–57) | 0.78 / 0.78 | 2 |
| 9 | 65 | 67 (61–73) | 45 | 47 (43–52) | 0.75 / 0.79 | 196 |
| 10 | 52 | 57 (50–64) | 52 | 52 (46–56) | 0.75 / 0.80 | 72 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | 0.0 km/h | 3.1 km/h | 5.4 km/h | 9 / 10 (90 %) | 13.0 km/h |
| v2 | 1.2 km/h | 1.7 km/h | 7.6 km/h | 10 / 10 (100 %) | 10.1 km/h |
| muRoad | -0.000  | 0.029  | 0.054  | 10 / 10 (100 %) | 0.202  |
| e | 0.032  | 0.044  | 0.152  | 9 / 10 (90 %) | 0.184  |

## 3. Wnioski

1. **Fizyka.** Model spełnia zasady zachowania pędu i energii w zderzeniu oraz wzór na drogę hamowania z blokadą (różnica < 1 %). Geometria skrętu jest spójna z danymi katalogowymi.
2. **Zgniot** odpowiada próbom NHTSA średnio z dokładnością do kilku centymetrów także na próbach, których nie użyto do doboru. Dla pojedynczego auta błąd wynosi zwykle 4–8 cm, a w narożnikach przodu 10 cm i więcej. Tył jest niesprawdzony.
3. **Hamowanie z ABS** przy domyślnych parametrach (μ = 0,8, μ_szczyt/μ = 1,2) daje 44 m ze 100 km/h, a testy prasowe zwykle 35–42 m. Ten wiersz liczy model uproszczony, bez sprężyn i obrotów kół. Gdy przyczepność ma znaczenie dla wniosku, należy wpisać μ zmierzone na miejscu.
4. **Metoda odwrotna** (pełny model zawieszenia i kół) odnajduje prędkości ze średnim błędem 1–3 km/h. Największy błąd to 4,4 km/h z kompletem śladów i 7,6 km/h bez nich. Przedziały 90 % zawierały prawdę w 39 z 40 przypadków dla v₁ i v₂. Przy 10 przypadkach na wariant to wskazówka, a nie dowód poziomu ufności.
5. **Stabilność obliczeń jest słabsza niż jakość median.** ESS spada poniżej 50 w 2 z 10 przypadków z kompletem śladów (najniżej 21) i w 4 z 10 bez śladów (najniżej 2, przypadek 8, z największym błędem v₂). W poprzedniej wersji raportu, z uproszczonym modelem, minimum z kompletem śladów wynosiło 129. Przy niskim ESS przedziały są tylko przybliżone.
6. **Przyczepność μ i restytucja e** praktycznie nie są wyznaczane z dowodów: szerokość ich przedziałów odpowiada założeniom.
7. **Ograniczenie zasadnicze.** Dowody generuje ten sam model, który je odtwarza. Zgodność ruchu po zderzeniu z rzeczywistością rozstrzygnie dopiero porównanie z testami dwóch aut (np. RICSAC), które pozostaje otwarte.

## Jak powtórzyć

```bash
bash apps/web/scripts/validate.sh
```
