# Odpowiedź na audyt — co zmieniono

Dotyczy raportów [rzeczoznawcy](raport-rzeczoznawca.md) i [eksperta od dynamiki jazdy](raport-dynamika.md). Statusy: **zrobione**, **częściowo** (zakres podany), **otwarte**.

## Rzeczoznawca — „Co poprawić najpierw”

| # | Rekomendacja | Status | Co zrobiono |
|---|---|---|---|
| 1 | Walidacja na danych rzeczywistych i raport walidacyjny | **częściowo** | [Raport walidacyjny](../walidacja/raport-walidacyjny.md): weryfikacja fizyki (wzory zamknięte, zasady zachowania, rzędy wielkości) i seria 20 eksperymentów bliźniaczych z szumem pomiarowym: średni błąd prędkości 2–3 km/h, pokrycie przedziałów 90 % 9–10 na 10. **Brak porównania z rzeczywistymi testami (RICSAC, testy inscenizowane, PC-Crash)** — dane nie były dostępne; to nadal najważniejsze otwarte zadanie. |
| 2 | Ślady opon i rysy jako residua; koniec śladu hamowania wiąże POI | **zrobione** | Ślady narysowane na planie trafiają do funkcji kosztu: po zderzeniu tory kół z symulacji (z fazą kontaktu) muszą przebiegać wzdłuż śladu, a rysy wzdłuż obrysu nadwozia. Koniec śladu hamowania leży pod przednim kołem w chwili zderzenia. Raport pokazuje odchyłkę każdego śladu. |
| 3 | Stan kół po zderzeniu jako niewiadoma, analiza wariantów i wrażliwości | **częściowo** | „Koła po zderzeniu: nie wiadomo” (domyślnie) czyni hamowanie po zderzeniu niewiadomą solwera (k_b ∈ [0; 0,93]), więc przedział prędkości obejmuje tę niepewność, a raport podaje jej oszacowanie. Restytucja do 0,5 z rozkładem a priori. **Otwarte:** tabela wariantów (ponowne rozwiązanie przy innych założeniach) i analiza wrażliwości. |
| 4 | Analiza czasowo-przestrzenna i możliwości uniknięcia | **zrobione** | Panel w wyniku i rozdział w raporcie do akt: czas reakcji, narastanie opóźnienia, droga zatrzymania, chwila rozpoznania zagrożenia (ze śladów lub podana), unikalność przestrzenna i czasowa przy prędkości dozwolonej, największa prędkość pozwalająca się zatrzymać, wykres droga–czas. |
| 5 | Profil zgniotu C1..C6 i PDOF jako dowody, sztywności ze źródłem | **zrobione** | „Pomiary z oględzin”: L, C1–C6, przesunięcie, PDOF (godzina), sztywność A/B ze źródłem. EES z profilu (CRASH3), porównanie profilu zmierzonego z symulowanym punkt po punkcie w funkcji kosztu i w raporcie. Wartości orientacyjne opisane jako takie. |
| 6 | Rzetelna komunikacja niepewności (ESS, ν, jedna konwencja) | **zrobione** (ostrzeżenia zamiast blokady) | „Dobre dopasowanie” tylko przy ν > 2; ostrzeżenia przy ν ≤ 2 i ESS < 200; wszędzie mediana i przedział 90 % (prędkości, Δv, prędkość przed hamowaniem); opowieść zaznacza, gdy pokazana symulacja jest najlepszym dopasowaniem, a nie medianą. Wynik nie jest blokowany — ostrzeżenie jest wyraźne i trafia do raportu do akt. |
| 7 | Raport PDF do akt | **zrobione** | „📄 Raport do akt”: dane wejściowe ze źródłami, założenia, model i metoda, ustawienia solwera, niewiadome z rozkładami a priori, wyniki z przedziałami, zgodność z dowodami, analiza czasowo-przestrzenna, szkic w skali 1:N z podziałką i północą, ograniczenia. Druk A4 / zapis PDF z przeglądarki. |
| 8 | Pełna odtwarzalność | **zrobione** | W raporcie: wersja programu, rewizja źródeł i data kompilacji, ziarno i ustawienia solwera, odcisk SHA-256 danych wejściowych; dane sprawy do pobrania jako JSON. |
| 9 | Model impulsowy jako podstawa, poprawny opis metody | **częściowo** | Opis metody w wyniku i raporcie odpowiada faktycznie użytemu modelowi. Domyślnym pozostaje model odkształcalny, bo tylko on daje profil zgniotu do porównania z pomiarem C1–C6 i uszkodzenia kół; model impulsowy jest dostępny w trybie eksperckim. Decyzja do ponownej oceny po walidacji na danych rzeczywistych. |
| 10 | Teren i dane wejściowe | **częściowo** | Pochylenie drogi (płaszczyzna dla całego miejsca) w dynamice, w drodze hamowania i w analizie czasowo-przestrzennej; zmierzone μ z niepewnością; dokładność położeń (zmierzone / z planu / szacunkowe) jako σ dopasowania; wpis położeń we współrzędnych prostokątnych od punktu odniesienia. **Otwarte:** przechyłka lokalna, strefy o różnym μ. |

Błędy z sekcji H: edycja A/B przy modelu odkształcalnym (naprawiony), „Dobre dopasowanie” przy ν ≤ 0 (naprawiony), opis modelu (naprawiony), mieszanie mediany z najlepszym dopasowaniem (naprawiony), ABS ze śladem blokady (ostrzeżenie; k_b = 0,93·μ_peak/μ dla ABS, 1 dla blokady, z czasem narastania 0,2 s), brak zatrzymania P2 bez blokady (koła po zderzeniu jako niewiadoma). Sekcja bezpieczeństwa (MAIS) oznaczona jako orientacyjna i poza zakresem rekonstrukcji.

## Dynamika jazdy — „Co poprawić najpierw”

| # | Rekomendacja | Status | Co zrobiono |
|---|---|---|---|
| 1 | ABS z zachowaniem siły bocznej, EBD | **zrobione** | Hamowanie kierowcy do 0,93 przyczepności każdego koła przy jego obciążeniu dynamicznym, z resztą koła tarcia dla siły bocznej. Testy: 100 km/h z zakłóceniem — |ψ| < 3°; hamowanie w łuku R 100 m przy 70 km/h — bez obrotu. |
| 2 | μ_peak i μ_slide | **zrobione** | Dwa współczynniki (sucha 1,2, mokra 1,15, śnieg/żwir 1,05, lód 1); przyczepność spada od szczytowej do poślizgowej za kątem szczytowym. ABS ≈ 0,93·μ_peak·g, blokada μ_slide·g. |
| 3 | Prawdziwa blokada w jeździe swobodnej, spójny ABS przed i po zderzeniu | **zrobione** | „Z blokadą kół” = koła zablokowane (bez sterowności); stan hamulców i skrętu przekazywany do symulacji po zderzeniu. |
| 4 | Skręt maksymalny i promień zawracania | **zrobione** | Średnica zawracania z katalogu (lub 3,9·L), geometria Ackermanna, δ_max ≈ 37° dla Octavii. |
| 5 | Spójność `pathDemand` z fizyką i kierowcą | **zrobione** | Osiągalne a_y z μ_peak (wspólna funkcja dla oceny toru, solwera i kierowcy); kryterium „utracony” z przyczyną (zjechał z toru, poślizg, skręt na ograniczniku). |
| 6 | Gradient podsterowności | **zrobione** | Cα osobno przód/tył, zależne od nacisku; K ≈ 2,6°/g (test 1,5–3,2°/g). |
| 7 | Kierowca | **zrobione** | Opóźnienie 0,15 s, szybkość skrętu 0,4 rad/s, człon Stanleya, zdejmowanie gazu przy β > 4°, ograniczenie mocy. |
| 8 | Przekazanie stanu w chwili zderzenia | **częściowo** | Kąt skrętu i stan hamowania przekazywane; stan przenoszenia obciążeń startuje od zera. |
| 9 | Wywrócenie na krawężniku | **zrobione** | Ramię h_SM − ½·min(h_kr; 0,3), częściowe zahaczenie niskiego krawężnika. |
| 10 | Długość relaksacji opony, księgowanie energii | **częściowo** | Energia kontaktów wtórnych księgowana osobno na każdy pojazd. **Otwarte:** długość relaksacji opony. |
