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
| Bilans energii zderzenia: energia deformacji vs utrata energii kinetycznej | E_def 72.0 kJ, ΔE_k 72.0 kJ | E_def ≤ ΔE_k (resztę pochłania tarcie) | zasada zachowania energii | ✓ |

### Zgniot w testach zderzeniowych

Ten sam model zderzenia, który liczy wypadki, przeprowadzono przez 159 prób z raportów NHTSA (`testy-nhtsa.json`: masa, wymiary, prędkość i zmierzony zgniot każdego auta). Próby są znormalizowane: ściana sztywna 56 km/h, wózek 1367 kg w bok 62 km/h, słup 254 mm w bok 32 km/h. Próba ze słupem jest taka sama jak w Euro NCAP; Euro NCAP nie publikuje zgniotów w centymetrach, dlatego punktem odniesienia są raporty NHTSA.

Sztywność dobrano na połowie prób; druga połowa tylko sprawdza wynik.

**Próby użyte do doboru**

| próba | miejsce | pomiar, średnio [cm] | rozrzut między autami | model, średnio [cm] | średni błąd dla jednego auta [cm] |
|---|---|---|---|---|---|
| ściana sztywna, 56 km/h (29) | środek | 43,5 | ± 10,5 | 45,1 | 7,5 |
| ściana sztywna, 56 km/h (29) | podłużnice | 41,2 | ± 10,6 | 44,0 | 7,9 |
| ściana sztywna, 56 km/h (29) | narożniki | 30,5 | ± 11,4 | 33,6 | 8,2 |
| wózek w bok, 62 km/h (27) | największy | 21,8 | ± 3,5 | 22,5 | 3,5 |
| wózek w bok, 62 km/h (27) | średni | 18,2 | ± 3,9 | 20,4 | 3,9 |
| słup w bok, 32 km/h (23) | największy | 35,1 | ± 5,8 | 31,1 | 5,9 |
| słup w bok, 32 km/h (23) | szerokość w połowie głębokości | 62,6 | ± 7,9 | 62,0 | 7,2 |

**Próby tylko sprawdzające**

| próba | miejsce | pomiar, średnio [cm] | rozrzut między autami | model, średnio [cm] | średni błąd dla jednego auta [cm] |
|---|---|---|---|---|---|
| ściana sztywna, 56 km/h (28) | środek | 49,1 | ± 9,0 | 45,8 | 7,7 |
| ściana sztywna, 56 km/h (28) | podłużnice | 46,8 | ± 9,1 | 44,8 | 7,1 |
| ściana sztywna, 56 km/h (28) | narożniki | 36,1 | ± 9,5 | 35,5 | 6,9 |
| wózek w bok, 62 km/h (22) | największy | 20,0 | ± 4,5 | 20,9 | 4,7 |
| wózek w bok, 62 km/h (22) | średni | 15,7 | ± 4,2 | 19,4 | 5,2 |
| słup w bok, 32 km/h (30) | największy | 32,7 | ± 5,6 | 29,7 | 5,8 |
| słup w bok, 32 km/h (30) | szerokość w połowie głębokości | 66,5 | ± 20,6 | 63,0 | 13,0 |

**Auta z listy programu, które były w tych próbach** (największy zgniot; ściana: środek przodu)

| auto | ściana: pomiar / model [cm] | wózek w bok | słup w bok |
|---|---|---|---|
| Volkswagen Tiguan | 26 i 38 / 39 | – | 29 / 30 |
| Audi A4 | 43 / 43 | 22 / 26 | 34 / 28 |
| Audi Q5 | 40 i 53 / 45 | 18 / 25 | 37 / 28 |
| Hyundai Tucson | 40 / 40 | 22 / 24 | 34 / 34 |
| BMW X5 | 39 / 39 | 18 / 25 | 34 / 27 |
| Toyota Corolla | 47 / 47 | 18 / 19 | 30 / 29 |

Sztywność tych aut dobrano osobno do ich własnych prób, więc ta tabela pokazuje dopasowanie, a nie niezależny sprawdzian. Dwie próby tego samego auta potrafią się różnić o ponad 10 cm.

Dawna próba Euro NCAP (przesunięta bariera odkształcalna, 64 km/h): auto i bariera razem uginają się w modelu o 113–126 cm; w opublikowanych próbach IIHS z tą samą barierą 125–159 cm (Nolan, 17. konferencja ESV).

Zaokrąglenie przodu w widoku z góry jest takie samo dla wszystkich aut (proporcjonalne do szerokości) i ustalone na podstawie różnicy między zgniotem środka i narożników we wszystkich próbach ze ścianą, także sprawdzających. Zgodność narożników nie jest więc niezależnym sprawdzianem. Przy wyborze ostatecznej sztywności przodu znane były też wyniki całego zbioru. Sztywność tyłu jest orientacyjna i niesprawdzona. Uderzenie przodem w słup lub drzewo nie ma tu własnej próby.

## 2. Eksperymenty bliźniacze

Scenariusz: zderzenie boczne na skrzyżowaniu (jak przykład w programie). Losowane: v₁ 30–80 km/h, v₂ 20–60 km/h, miejsce zderzenia ±0,6 m, korekty kierunków ±3,4°, restytucja 0,05–0,25, tarcie karoserii 0,3–0,7, μ jezdni 0,8 ± 0,06.
Szum pomiarowy: położenia końcowe ±0,25 m i ±3° (1σ), punkty śladów ±0,15 m. Uszkodzenia — jak w programie: klasa „lekko / średnio / mocno / bardzo mocno” najbliższa prawdziwej energii (kwantyzacja).
Warianty dowodów: **pełny** — położenia końcowe, uszkodzenia, ślady hamowania P1 przed zderzeniem i ślad znoszenia P2; **minimalny** — tylko położenia końcowe i uszkodzenia.
Solwer: jak w programie — CEM 400 próbek × do 30 iteracji, potem do 10 rund dopróbkowania a posteriori (cel ESS 400).

### Wariant pełny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 40 (35–44) | 31 | 31 (27–37) | 0.77 / 0.75 | 13 |
| 2 | 52 | 50 (45–54) | 41 | 41 (37–45) | 0.83 / 0.80 | 222 |
| 3 | 47 | 47 (42–51) | 29 | 29 (25–32) | 0.81 / 0.79 | 355 |
| 4 | 39 | 38 (35–42) | 31 | 31 (26–35) | 0.83 / 0.80 | 143 |
| 5 | 51 | 51 (46–55) | 48 | 50 (45–55) | 0.80 / 0.83 | 98 |
| 6 | 48 | 47 (42–51) | 29 | 30 (27–34) | 0.79 / 0.81 | 143 |
| 7 | 74 | 73 (66–78) | 30 | 29 (25–32) | 0.84 / 0.80 | 93 |
| 8 | 69 | 68 (62–73) | 49 | 50 (47–55) | 0.78 / 0.84 | 61 |
| 9 | 65 | 68 (63–73) | 45 | 43 (40–46) | 0.75 / 0.82 | 233 |
| 10 | 52 | 54 (45–61) | 52 | 57 (51–63) | 0.75 / 0.80 | 70 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | 0.3 km/h | 1.3 km/h | 3.0 km/h | 10 / 10 (100 %) | 10.1 km/h |
| v2 | 0.8 km/h | 1.5 km/h | 5.3 km/h | 10 / 10 (100 %) | 8.5 km/h |
| muRoad | 0.009  | 0.037  | 0.072  | 10 / 10 (100 %) | 0.217  |
| e | -0.002  | 0.024  | 0.087  | 10 / 10 (100 %) | 0.153  |

### Wariant minimalny (10 przypadków)

| # | v₁ prawda | v₁ mediana (90 %) | v₂ prawda | v₂ mediana (90 %) | μ prawda / mediana | ESS |
|---|---|---|---|---|---|---|
| 1 | 37 | 38 (31–42) | 31 | 33 (28–36) | 0.77 / 0.76 | 4 |
| 2 | 52 | 50 (45–55) | 41 | 43 (38–50) | 0.83 / 0.80 | 105 |
| 3 | 47 | 45 (38–52) | 29 | 30 (24–34) | 0.81 / 0.79 | 166 |
| 4 | 39 | 36 (32–43) | 31 | 31 (26–35) | 0.83 / 0.80 | 15 |
| 5 | 51 | 47 (44–57) | 48 | 54 (48–58) | 0.80 / 0.83 | 9 |
| 6 | 48 | 45 (40–50) | 29 | 29 (24–35) | 0.79 / 0.79 | 248 |
| 7 | 74 | 69 (64–76) | 30 | 29 (24–33) | 0.84 / 0.77 | 73 |
| 8 | 69 | 67 (61–72) | 49 | 51 (46–60) | 0.78 / 0.81 | 88 |
| 9 | 65 | 70 (67–75) ✗ | 45 | 41 (37–44) ✗ | 0.75 / 0.81 | 32 |
| 10 | 52 | 51 (44–58) | 52 | 54 (49–63) | 0.75 / 0.81 | 85 |

| wielkość | błąd średni (obciążenie) | średni błąd bezwzględny | największy błąd | pokrycie przedziału 90 % | średnia szerokość przedziału |
|---|---|---|---|---|---|
| v1 | -1.2 km/h | 2.5 km/h | 5.4 km/h | 9 / 10 (90 %) | 11.2 km/h |
| v2 | 1.1 km/h | 2.1 km/h | 6.4 km/h | 9 / 10 (90 %) | 10.4 km/h |
| muRoad | 0.003  | 0.034  | 0.071  | 10 / 10 (100 %) | 0.209  |
| e | 0.011  | 0.047  | 0.083  | 9 / 10 (90 %) | 0.190  |

## 3. Wnioski

1. **Fizyka.** Model spełnia zasady zachowania pędu i energii w zderzeniu oraz wzór na drogę hamowania z blokadą (różnica < 1 %). Geometria skrętu jest spójna z danymi katalogowymi.
2. **Zgniot** największy (dla ściany: środek przodu) różni się średnio od prób NHTSA o 1–4 cm. Dla pojedynczego auta błąd wynosi zwykle 4–8 cm. Narożniki przodu po zaokrągleniu obrysu odbiegają średnio o 1–3 cm. Tył jest niesprawdzony.
3. **Hamowanie z ABS** przy domyślnych parametrach (μ = 0,8, μ_szczyt/μ = 1,2) daje 44 m ze 100 km/h, a testy prasowe zwykle 35–42 m. Ten wiersz liczy model uproszczony, bez sprężyn i obrotów kół. Gdy przyczepność ma znaczenie dla wniosku, należy wpisać μ zmierzone na miejscu.
4. **Metoda odwrotna** (pełny model zawieszenia, kół i nowe strefy zgniotu) odnajduje prędkości ze średnim błędem 1,3–2,5 km/h. Największy błąd to 5,3 km/h z kompletem śladów i 6,4 km/h bez nich. Przedziały 90 % zawierały prawdę w 38 z 40 przypadków dla v₁ i v₂; oba pudła dotyczą jednego przypadku bez śladów (nr 9). Przy 10 przypadkach na wariant to wskazówka, a nie dowód poziomu ufności.
5. **Stabilność obliczeń jest słabsza niż jakość median.** ESS spada poniżej 50 w 1 z 10 przypadków z kompletem śladów (13) i w 4 z 10 bez śladów (najniżej 4). Przy niskim ESS przedziały są tylko przybliżone.
6. **Przyczepność μ i restytucja e** praktycznie nie są wyznaczane z dowodów: szerokość ich przedziałów odpowiada założeniom.
7. **Ograniczenie zasadnicze.** Dowody generuje ten sam model, który je odtwarza. Zgodność ruchu po zderzeniu z rzeczywistością rozstrzygnie dopiero porównanie z testami dwóch aut (np. RICSAC), które pozostaje otwarte.

## Jak powtórzyć

```bash
bash apps/web/scripts/validate.sh
```
