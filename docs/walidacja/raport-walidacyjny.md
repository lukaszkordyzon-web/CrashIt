# Raport walidacyjny CrashIt

Wygenerowano skryptem `apps/web/scripts/validate.ts` (2026-12-29).

## Co ten raport sprawdza, a czego nie

- **Weryfikacja fizyki** (rozdz. 1): czy model zgadza się z rozwiązaniami w postaci zamkniętej i zasadami zachowania oraz czy jego parametry dają typowe rzędy wielkości.
- **Eksperymenty bliźniacze** (rozdz. 2): czy metoda odwrotna odnajduje znaną „prawdę” i czy jej przedziały 90 % są uczciwe (zawierają prawdę w ok. 90 % przypadków). Dowody generuje sam model, z dodanym szumem pomiarowym.
- **Porównanie z testami rzeczywistymi** jest na razie wąskie: największy zgniot trwały trzech aut z listy w czołowym teście NHTSA (ściana sztywna, ok. 56 km/h). Do tych samych testów dobrano sztywność przodów, więc zgodność pokazuje, że model je odtwarza, a nie że przewidział je niezależnie.
- **Czego tu nie ma:** porównania ruchu po zderzeniu z testami dwóch aut (RICSAC) ani uderzeń w tył. Eksperyment bliźniaczy nie wykryje błędu modelu fizycznego, który jest wspólny dla generowania i odtwarzania dowodów.

## 1. Weryfikacja fizyki

| wielkość | model | odniesienie | podstawa | wynik |
|---|---|---|---|---|
| Droga hamowania z blokadą kół, 100 km/h, μ = 0,8 | 49.6 m | 49.2 m | wzór v²/(2μg) | ✓ |
| Droga hamowania z ABS, 100 km/h, sucha nawierzchnia (od pełnego opóźnienia) | 44.1 m | 35–42 m | typowy zakres testów prasowych współczesnych samochodów osobowych (bez czasu reakcji); model przy domyślnym μ = 0,8 i μ_szczyt/μ = 1,2 | ⚠ odbiega |
| Skręt na pełnym wychyleniu, Škoda Octavia III (średnica zawracania z katalogu 10,4 m) | koło zewnętrzne R 5.10 m, środek masy R 3.90 m, maks. skręt 37.1° | koło zewnętrzne ≈ 5,1 m (10,4 / 2 − 0,1 m na oponę); skręt kół 30–40° | spójność geometrii Ackermanna z danymi katalogowymi | ✓ |
| Zachowanie pędu w zderzeniu (przykład, model odkształcalny) | 0.00 % różnicy | < 2 % (tarcie opon w ciągu ok. 0,1 s kontaktu) | zasada zachowania pędu | ✓ |
| Bilans energii zderzenia: energia deformacji vs utrata energii kinetycznej | E_def 70.1 kJ, ΔE_k 70.1 kJ | E_def ≤ ΔE_k (resztę pochłania tarcie) | zasada zachowania energii | ✓ |
| Zgniot czołowy przy 56 km/h w sztywną ścianę (1400 kg, szer. 1,6 m, sztywność klasy „mid”) | 40 cm (EES kontrolnie 56 km/h) | 36–45 cm | największy zgniot aut z listy w testach NHTSA (tabela niżej) | ✓ |
| Test NHTSA, ściana sztywna 56,1 km/h: VW Golf VII (hatchback 2015 i kombi 2016) | 41 cm | 36–45 cm | największy zgniot trwały podany w raportach NHTSA NCAP; w modelu zgniot środkowej części przodu | ✓ |
| Test NHTSA, ściana sztywna 56,6 km/h: VW Tiguan II (2018) | 40 cm | 40 cm | największy zgniot trwały podany w raportach NHTSA NCAP; w modelu zgniot środkowej części przodu | ✓ |
| Test NHTSA, ściana sztywna 56,3 km/h: BMW X5 G05 (2019) | 44 cm | 41 cm | największy zgniot trwały podany w raportach NHTSA NCAP; w modelu zgniot środkowej części przodu | ✓ |

Źródła zgniotów w testach NHTSA (wartości z publicznych raportów, odczytane z wyników wyszukiwania — pełnych plików nie dało się pobrać w środowisku, w którym powstał raport):

- VW Golf 3-drzwiowy 2015 (O20155803), 56,1 km/h: 356 mm
- VW Golf SportWagen 2016 (M20165800), 56,05 km/h: 450 mm
- VW Tiguan 2018 (NCAP-TRC-18-003), 56,64 km/h: 395 mm
- BMW X5 2019 (NCAP-TRC-19-003), 56,34 km/h: 410 mm
- baza raportów: NHTSA Vehicle Crash Test Database — <https://nrd-static.nhtsa.dot.gov/reports/vehdb/>

Obciążenie aut w teście (180 kg ponad masę własną) jest przyjęte, nie odczytane z raportów.

Uderzenie w bok barierą NHTSA (ok. 62 km/h) sprawdzono tylko zgrubnie, bo opublikowane zgnioty dotyczą innych aut (Tiguan z 2025 r. 163 mm, Tesla Model 3 176 mm, Mazda 3 198 mm, Hyundai Santa Fe 220 mm, Buick LaCrosse 332 mm). Model daje średnio ok. 23–24 cm, a w najgłębszym miejscu 41–45 cm, czyli w jednym punkcie za dużo. Sztywność tyłu jest orientacyjna i niesprawdzona.

## 2. Eksperymenty bliźniacze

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
2. **Zgniot czołowy** trzech aut różni się od testów NHTSA o najwyżej 3 cm (Golf mieści się w zakresie dwóch testów). Sztywność dobrano jednak do tych samych testów, więc nie jest to niezależne potwierdzenie. Zgniot boku jest w najgłębszym miejscu za duży, a tył niesprawdzony.
3. **Hamowanie z ABS** przy domyślnych parametrach (μ = 0,8, μ_szczyt/μ = 1,2) daje 44 m ze 100 km/h, a testy prasowe zwykle 35–42 m. Ten wiersz liczy model uproszczony, bez sprężyn i obrotów kół. Gdy przyczepność ma znaczenie dla wniosku, należy wpisać μ zmierzone na miejscu.
4. **Metoda odwrotna** (pełny model zawieszenia i kół) odnajduje prędkości ze średnim błędem 1–3 km/h. Największy błąd to 4,4 km/h z kompletem śladów i 7,6 km/h bez nich. Przedziały 90 % zawierały prawdę w 39 z 40 przypadków dla v₁ i v₂. Przy 10 przypadkach na wariant to wskazówka, a nie dowód poziomu ufności.
5. **Stabilność obliczeń jest słabsza niż jakość median.** ESS spada poniżej 50 w 2 z 10 przypadków z kompletem śladów (najniżej 21) i w 4 z 10 bez śladów (najniżej 2, przypadek 8, z największym błędem v₂). W poprzedniej wersji raportu, z uproszczonym modelem, minimum z kompletem śladów wynosiło 129. Przy niskim ESS przedziały są tylko przybliżone.
6. **Przyczepność μ i restytucja e** praktycznie nie są wyznaczane z dowodów: szerokość ich przedziałów odpowiada założeniom.
7. **Ograniczenie zasadnicze.** Dowody generuje ten sam model, który je odtwarza. Zgodność ruchu po zderzeniu z rzeczywistością rozstrzygnie dopiero porównanie z testami dwóch aut (np. RICSAC), które pozostaje otwarte.

## Jak powtórzyć

```bash
bash apps/web/scripts/validate.sh
```
