# CrashIt

Webowy solver do rekonstrukcji wypadków drogowych (100% client-side):
impulsowy model zderzenia Kudlich–Slibar, ruch powypadkowy RK4 z kołem Kamma,
energia zgniotu CRASH3/EES oraz solver odwrotny metodą entropii krzyżowej (CEM)
z oceną niepewności (ważenie istotności). Wizualizacja: React + Three.js (deformacje parametryczne).

## Dwa tryby

**Prosty** (domyślny) — kreator dla każdego, kto chce sprawdzić, jak mógł przebiegać wypadek:

1. **Miejsce** — wyszukiwanie adresu i „Wczytaj widoczny obszar” (dokładnie to, co widać na mapie, od 150 do 1200 m; „Wyczyść wszystko” zaczyna opis od nowa): ortofotomapa i wysokości terenu (GUGiK, geoportal.gov.pl) oraz drogi, budynki, drzewa i latarnie (© współtwórcy OpenStreetMap, ODbL). Zdjęcie jest wtedy nawierzchnią w 3D, a spadek z modelu terenu i pobliskie drzewa można przyjąć do obliczeń. Teren poza miejscem zdarzenia, budynki i niedodane drzewa są tylko obrazem. Wymaga połączenia z serwerami map, więc nie działa w wersji na claude.ai. Narzędzie „Ze zdjęcia” obrysowuje jezdnię na ortofotomapie po jednym kliknięciu w asfalt (kolor asfaltu i przekroje co metr, bez uczenia maszynowego) i dopasowuje do zdjęcia drogi z OpenStreetMap; to propozycja do sprawdzenia, wysokości krawężnika zdjęcie nie pokazuje. Drogi, krawężniki i obiekty rysuje się też ręcznie narzędziami pod mapą; pogoda i nawierzchnia są w zwijanej sekcji.
2. **Auta** — po jednym: model z bazy ~40 popularnych aut, wgniecione strefy na schemacie i stopień uszkodzeń (szacunek EES, CRASH3). W zwijanych sekcjach: obciążenie, pomiary z oględzin, kolor, własny model 3D `.glb`.
3. **Zderzenie** — na mapie: miejsce zderzenia, skąd jechały i gdzie stanęły pojazdy; narzędziami pod mapą tor jazdy, ślady kół i początek dachowania. W panelu: hamowanie, koła po zderzeniu, uderzone obiekty oraz „Co ma obliczyć program?”: dla prędkości, kierunków, miejsca zderzenia, przyczepności i szczegółów kontaktu wybiera się „Szukaj” albo „Znam” (prędkości także „W zakresie”). Raport ostrzega, gdy podana wartość nie pasuje do śladów.
4. **Wynik** — CEM w Web Workerach; prędkości z przedziałem P5–P95 na wierzchu, reszta raportu w zakładkach (przebieg, czas i droga, siły i osoby); odtwarzanie na mapie i w 3D, raport do akt.

Każdą zmianę można cofnąć (Ctrl+Z) i ponowić (Ctrl+Shift+Z). Podkład mapy, nakładki i szkic na białym tle są pod przyciskiem warstw,
a zapis, wczytanie, przykład i tryb ekspercki w menu „⋯”.

Sprawa zapisuje się automatycznie w przeglądarce (localStorage) i do pliku JSON.

**Ekspert** — pełny dostęp do scenariusza wygenerowanego z kreatora (lub scenariuszy referencyjnych):
niewiadome i zakresy, σ dowodów, koła, geometria, zbieżność CEM, rozkłady a posteriori, korelacje, bilans energii.

### Model szczegółowy zderzenia (konstrukcje odkształcalne)

Domyślny w trybie prostym; w trybie eksperta do wyboru (Geometria → Model zderzenia). Zamiast chwilowej wymiany pędu
dwóch brył sztywnych zderzenie jest liczone **w czasie** (krok 0,4 ms) od pierwszego styku obrysów do rozdzielenia:

- **obrys każdego auta = ok. 100 elementów zgniotu** (co ~12 cm, zaokrąglone narożniki) z własnym prawem siła–zgniot
  f(c) = A + B·c (CRASH3 danej ściany, osobno przód / tył / bok z bazy pojazdów), skalowanym tym, co jest za poszyciem:
  podłużnice (×1,9), belka zderzaka, błotniki i narożniki (miękkie), słupki A/B/C, drzwi, nadkola;
- **progi sztywności w głąb**: blok silnika (od ~½ zwisu przedniego), koło i zawieszenie (gdy zgniot dojdzie do opony),
  ściana grodziowa / poprzeczki podłogi i foteli (koniec strefy kontrolowanego zgniotu) — współczynniki znormalizowane
  tak, by równomierny zgniot całej ściany dawał energię CRASH3;
  powyżej granicy nośności (ok. 1 MN na cały przód) struktura zapada się, zamiast dalej sztywnieć;
- **sztywność** (`vehicle-db/params.ts`): przody i boki dobrane do 159 prób z raportów NHTSA (ściana 56 km/h, wózek w bok 62 km/h,
  słup w bok 32 km/h, jak w Euro NCAP; `docs/walidacja/testy-nhtsa.json`), tyły orientacyjne; wirtualne stanowiska (także ODB i MPDB
  Euro NCAP) w `structure/rigs.ts`, porównanie: `npx tsx apps/web/scripts/crashtests.ts`;
- **słupy, drzewa i bariery** (`dynamics/object-crush.ts`) wgniatają auto tym samym prawem siła–zgniot; ustępuje słabszy: obiekt
  (latarnia się łamie, bariera stalowa ugina) albo auto;
- **wysokość** (`structure/heights.ts`): gdy podłużnice i zderzaki się mijają (SUV–osobówka, nurkowanie przy hamowaniu), niższe auto
  jest miększe i gniecie się wyżej; belka zderzaka przenosi część siły na drugą podłużnicę;
- **kolejne uderzenia**: każdy następny styk aut liczony tym samym modelem, od nadwozi już zgniecionych (`SimOutcome.stages`);
- **kolejność uszkodzeń** (`structure/members.ts`): belka → crash box → podłużnica (składa się, potem pęka) → silnik → przegroda;
- **dachowanie**: przekrój nadwozia (opony, wypukłe boki, dach) toczy się po ziemi krawędź po krawędzi; opony trzymają mocniej niż
  blacha, a na poboczu krawędzie wrzynają się w ziemię, więc auto na boku spada na koła albo toczy się dalej, zamiast długo sunąć;
  każde uderzenie wgniata krawędź dachu i słupki (`roofHits`, `roofCrush`). Kształt przekroju i tarcia to typowe wartości;
- **kontakt**: każdy element jednego auta, który wszedł w obrys drugiego, tworzy kolumnę zgniotu wzdłuż normalnej ściany,
  przez którą wszedł; jej długość dzielą dwie konstrukcje połączone szeregowo (równe siły) — o tym, które auto zgniecie się
  bardziej, decyduje lokalna sztywność (np. przód w drzwi, podłużnica w słupek B);
- **histereza plastyczna**: odciążenie liniowe oddaje e² pochłoniętej pracy (restytucja), reszta to trwały zgniot;
  tarcie karoserii μc; siły równe i przeciwne w punkcie styku frontów zgniotu → zachowany pęd i kręt (sprawdzane w testach);
- **wynik**: Δv, Δω, PDOF i energia jak w modelu impulsowym (zderzenie centralne daje ten sam wynik ±2%) oraz przebieg siły
  i przeciążeń w czasie, trwały i dynamiczny zgniot każdego elementu, energia pochłonięta przez każde auto,
  uszkodzenia kół z rzeczywistego zgniotu przy kole; w odtworzeniu auta wchodzą w siebie i zgniatają się w trakcie kontaktu;
- koszt: ~5 ms na zderzenie (całość symulacji ok. 2× dłużej niż model impulsowy).

- **obraz zgniecenia** (`ui-3d/sheet.ts`): panele zaginają się i pękają na szwach, ale nie rozciągają się (granica wydłużenia
  blachy), części twarde (silnik, lampy, lusterka, fotele) przesuwają się jako bryły; stykające się elementy
  odpychają się zamiast przenikać (`ui-3d/contact.ts`: fotele, silnik ze skrzynią, blachy leżące blisko siebie); zawieszenie wisi między kołem
  a nadwoziem i nie przechodzi przez koło ani wgniecioną blachę, blacha układa się wokół koła (`ui-3d/linkage.ts`); pod poszyciem jest typowa konstrukcja
  auta (`ui-3d/carStructure.ts`: klatka, podłużnice, pas przedni, silnik, chłodnica, zawieszenie, wydech), widoczna przez
  rozdarcia i w widoku „Konstrukcja”; od spodu widać podwozie (`ui-3d/underbody.ts`): tłoczoną podłogę z tunelem i wnęką koła
  zapasowego, wydech od turbosprężarki do końcówki, osłony termiczne, zbiornik, przewody, osłonę silnika. To ilustracja: obliczenia korzystają tylko z modelu opisanego wyżej.
- **naprężenia w nadwoziu** (`physics-core/src/structure/frame.ts`, `ui-3d/carFrame.ts`, `stress.ts`): siły ze zderzenia
  obciążają szkielet z ok. 265 węzłów połączonych belkami (podłużnice, progi, słupki, dach, poprzeczki) o typowych
  przekrojach i gatunkach stali, liniowo-sprężyście w kolejnych chwilach kontaktu. Widok „Konstrukcja” barwi elementy
  naprężeniem względem granicy plastyczności, panel „Naprężenia” pokazuje listę i wykres. To ocena dla auta tej wielkości,
  nie dane modelu, i nie wpływa na wynik zderzenia. Iskry są ilustracją.
- **odpadające części** (`loose.ts`, `ui-3d/flight.ts`): tablice, zderzaki, reflektory, lusterka, maska, klapa, drzwi, tłumik, rura wydechowa i koła
  odrywają się, gdy nacisk drugiego auta albo szarpnięcie przekroczy typową wytrzymałość mocowania; lecą jako bryły sztywne
  (obrót od wyrzutu, opór powietrza, tarcie i odbicia krawędzi), koziołkują i zostają na jezdni, nie zmieniając ruchu aut. Przy słabszym uderzeniu tłumik zrywa się tylko z wieszaków i trze o jezdnię. Ślady (`marks.ts`) zostawia tylko koło, które dotyka ziemi i się ślizga; auto na boku lub dachu
  rysuje ziemię nadwoziem i leży na tym, co z niego zostało (`ui-3d/rest.ts`).
- **opony i felgi** (`damage/wheels.ts`, `ui-3d/hurtWheel.ts`): opona traci powietrze, gdy sięgnie do niej zgniot, gdy koło uderzy
  bokiem o krawężnik albo najedzie na niego zbyt szybko (ok. 40 km/h przy 15 cm); felga dostaje wgniecenie w miejscu uderzenia.
  Koło bez powietrza toczy się ciężej i słabiej trzyma. Progi to typowe wartości, nie dane modelu.
- **świat** (`ui-3d/world.ts`, `Weathering.tsx`, `ContactShade.tsx`): wiatr, cienie chmur i powietrze są wbudowane w shadery three.js
  i działają na wszystkich materiałach bez dodatkowych przebiegów; nawierzchnie i zdjęcie lotnicze mają ziarno w prawdziwej skali.
  Gdy karta graficzna nie nadąża, obraz traci rozdzielczość, a nie płynność.

### Jazda swobodna

Bez solwera i bez miejsca zderzenia: każde auto jedzie po narysowanym torze z ustawioną prędkością, a kontakt wynika
z ruchu. Tory poprawia się na mapie (przeciągnięcie punktu, plus na linii dodaje punkt, kliknięcie punktu pozwala go usunąć).

**Jedno auto**: „Usuń auto” na karcie zostawia na scenie tylko drugie (np. z pieszym albo drzewem); „Dodaj drugie auto” przywraca parę.

**Piesi** (`apps/web/src/pedestrian.ts`): dorosły (1,75 m, 75 kg) albo dziecko (1,2 m, 23 kg) idzie narysowaną drogą albo stoi.
Od chwili potrącenia ciało jest bezwładne (ragdoll): 19 punktów o masach segmentów wg de Levy, stawy z zakresami ruchu,
kontakt z rzeczywistą bryłą auta, jezdnią i obiektami przy drodze. Długość odrzutu przy 30–60 km/h mieści się w rozrzucie
zależności Happera i in. (SAE 2000-01-0846: v = 12,7·√d − 2,6 ± 9 km/h); powyżej ok. 80 km/h przy niskim aucie wychodzi za krótka.
Chód ma fazy jak u ludzi: pięta, płaska stopa, odbicie z palców; miednica i barki obracają się przeciwnie, kolano zgina się do
ok. 60° (w biegu ok. 100°), stopa na ziemi się nie ślizga, ruszanie i zatrzymanie trwa krok lub dwa. Styk z autem liczy się dla
nadwozia tak, jak akurat stoi na resortach (nurkowanie przy hamowaniu), a leżącego przód auta spycha, zamiast po nim przejechać.
Energia uderzeń zostawia w aucie wgniecenia (maska, zderzak, błotnik, dach) i pajęczynę na przedniej szybie; sztywności blach
pod głową, tułowiem i nogą to przyjęte oszacowania, nie dane z badań.
Postacie powstały z danych MakeHuman (CC0) skryptem `apps/web/scripts/bake-people.py`.
Uproszczenia: pieszy nie zwalnia auta, koła nie najeżdżają na leżącego, nie ma napięcia mięśni,
nie ocenia się obrażeń. Solwer („Jak szybko jechały?”) pieszych nie uwzględnia.

### Fizyka ruchu po zderzeniu

- opony: liniowa sztywność znoszenia + koło Kamma, tryby toczenia / hamowania (ABS) / blokady;
- **zawieszenie i koła** (`dynamics/chassis.ts`, `sim.full`): sprężyny, amortyzatory i stabilizatory, własny nacisk i prędkość obrotowa każdego
  koła, ABS, kontrola trakcji i ESP; używane w swobodnej jeździe i przez solwer (bez tego solwer mylił się o kilka km/h);
- **kierowca po zderzeniu** (`afterImpactDriver`): nie reaguje / hamuje / próbuje opanować auto, po 0,8 s szoku;
- **dynamiczny transfer obciążeń** kół w modelu uproszczonym (wysokość środka masy, opóźnienie zawieszenia τ = 0,1 s) — hamowanie dociąża przód,
  skręt — koła zewnętrzne;
- **krawężniki**: koło wolniej niż prędkość wjazdu (rośnie z wysokością krawężnika względem promienia koła) zatrzymuje się,
  szybsze wjeżdża, tracąc energię; bilans energii pozostaje domknięty;
- zderzenia wtórne pojazdów (impuls Kudlicha–Slibara przy przenikaniu obrysów);
- **uszkodzenia kół z fizyki zgniotu**: głębokość zgniotu każdego auta wynika z jego energii deformacji (odwrotność
  CRASH3); zgniot sięgający opony **wygina koło** (zmiana zbieżności → auto ściąga, opona trze i hamuje), sięgający piasty /
  wciskający koło ~18 cm do środka **blokuje je** — liczone osobno dla każdej próbki solvera.

### Siły i bezpieczeństwo pasażerów

- **przebieg siły w czasie**: z modelu szczegółowego wprost; w modelu impulsowym szacowany — kontakt jako sprężyna
  ściskana o łączny zgniot obu aut (t_c = π·C/2u_n, F_max = m_eff·u_n²/C, odbicie e·t_c) — czas trwania, siła szczytowa
  i średnia, przeciążenie obu aut;
- **co się zgniotło**: lista elementów konstrukcji (podłużnica, belka zderzaka, słupek B, drzwi…) z głębokością zgniotu;
- **przestrzeń pasażerska**: zgniot vs długość strefy kontrolowanego zgniotu (przód, tył, drzwi + słupek B) → intruzja kabiny;
- **obciążenie kierowcy** w miejscu siedzenia: THIV i ASI (jak w EN 1317), z uwzględnieniem obrotu auta;
- **kierowca w pasach z poduszką** (model 1-D: luz po napinaczu, pas z ogranicznikiem 4,5 kN, poduszka z odpowietrzeniem):
  przyspieszenie klatki piersiowej (3 ms), przemieszczenie tułowia, dobicie poduszki do kierownicy; w uderzeniu bocznym —
  z jaką prędkością i kiedy wgniatane drzwi uderzają w bark;
- **orientacyjne ryzyko poważnych obrażeń (MAIS 3+)** z Δv i kierunku uderzenia (czołowe / boczne od strony kierowcy /
  pasażera / tylne), dla zapiętych pasów.

W 3D nadwozie pracuje na zawieszeniu (nurkowanie przy hamowaniu, przechył w zakręcie, kołysanie po uderzeniu,
uniesienie na krawężniku), koła podążają za nawierzchnią.

Nadwozia w 3D są generowane z wymiarów pojazdu i typu nadwozia. Golf VII/VIII, Octavia III/IV, Yaris IV, Tucson IV, Passat B8, Audi A4 B9, A6 C8, Q3, Q5, BMW X3 G01 i X5 G05 mają własny opis stylistyki (`ui-3d/carLook.ts`: lampy, światła dzienne, grill, linia okien, przetłoczenia) — to przybliżenie bez znaków firmowych, bez wpływu na obliczenia; pozostałe modele mają wygląd ogólny dla typu: szyby, wnętrze,
lampy, felgi, szczeliny drzwi. Zgniot z obliczeń wgniata blachę, tłucze szyby i lampy; pofałdowanie blachy, pęknięcia
szyby i rozrzut odłamków są ilustracją, nie wynikiem obliczeń ani dowodem. Dojazd do zderzenia
(tor, hamowanie, przechyły) też jest ilustracją: do wyniku liczy się dopiero chwila kontaktu. Kamera: swobodna, z góry, za pojazdem i z miejsca kierowcy
(orientacyjna). Przełącznik „Jakość” odciąża słabsze karty graficzne; na telefonach domyślnie działa tryb szybki.
Postacie pieszych: dane [MakeHuman](http://www.makehumancommunity.org) (CC0; Data Collection AB, Joel Palmius, Jonas Hauquier), z paczki `ara3d-data`.
Panoramy nieba: [Poly Haven](https://polyhaven.com) (CC0), z paczki `@pmndrs/assets`.

## Uruchomienie

```bash
pnpm install
pnpm dev          # aplikacja: http://localhost:5173
pnpm test         # testy jednostkowe i walidacyjne (Vitest)
pnpm e2e          # E2E w Chromium: kreator, przykład (odzyskane prędkości), UI (Web Workery) = wynik Node; jedna część: pnpm e2e case|example|place
pnpm typecheck
pnpm solve side --seed 42   # CEM z wiersza poleceń (side | frontal | rear | plik.json)
```

## Wdrożenie na Streamlit

Folder `streamlit/` to gotowa aplikacja Streamlit: `streamlit_app.py` osadza całe CrashIt jako jeden plik
`crashit.html` (JS, CSS i Web Worker solvera wbudowane). Obliczenia nadal działają w przeglądarce użytkownika,
serwer niczego nie liczy, a na Streamlit Cloud nie jest potrzebny Node.

Streamlit Community Cloud (share.streamlit.io) → **Create app** → repozytorium i gałąź, **Main file path**:
`streamlit/streamlit_app.py` → Deploy (zależności z `streamlit/requirements.txt`).

Lokalnie:

```bash
pip install -r streamlit/requirements.txt
streamlit run streamlit/streamlit_app.py
```

Po zmianach w aplikacji odśwież plik: `pnpm build:single` (zapisuje `streamlit/crashit.html`) i zatwierdź go w repozytorium.

## Struktura

| Pakiet | Zawartość |
|---|---|
| `packages/physics-core` | czysta fizyka (zero zależności): impuls Kudlich–Slibar, model szczegółowy (konstrukcje odkształcalne, `structure/`, `impact/deformable.ts`), RK4 3-DOF + opony/Kamm, CRASH3/EES, bezpieczeństwo pasażerów, scenariusze referencyjne |
| `packages/cem-solver` | PRNG z seedem, transformacja logit, funkcja kosztu J (χ², Huber, kary), CEM, posterior (IS), CLI |
| `packages/worker` | Web Worker + `WorkerPool` (implementuje `Evaluator`; wynik niezależny od liczby workerów) |
| `packages/vehicle-db` | baza modeli (wymiary, masy), profile nadwozi, sztywności CRASH3 wg klasy, `toVehicleParams` (Iz z korelacji) |
| `apps/web` | tryb prosty (kreator, mapa z podkładem, raport) i ekspercki (edytor, telemetria, wyniki CEM); widok 3D z deformacją |

## Dokumentacja

1. [Architektura](docs/01-architektura.md)
2. [Specyfikacja matematyczna Fazy 1 (MVP)](docs/02-specyfikacja-fazy-1.md)
3. [Plan wdrożenia — 3 etapy](docs/03-plan-wdrozenia.md)
