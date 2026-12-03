# 02 — Specyfikacja matematyczna Fazy 1 (MVP)

Zakres MVP: dwa pojazdy, płaska jezdnia o jednym $\mu$, jedno zderzenie (impuls chwilowy w znanej konfiguracji POI), ruch powypadkowy do zatrzymania, CEM na 6–12 parametrach. Poza zakresem: zderzenia wtórne, krawężniki, pochylenia, zawieszenie, dynamiczny transfer obciążeń (Faza 2).

Oznaczenia: $i \in \{1,2\}$ — pojazd, $j \in \{1..4\}$ — koło. Konwencje osi — patrz `01-architektura.md §2`.

---

## 1. Faza zderzenia — model impulsowy Kudlich–Slibar (2D)

### 1.1. Dane wejściowe

Dla każdego pojazdu w chwili tuż przed kontaktem:

| Symbol | Znaczenie |
|---|---|
| $m_i,\ I_i$ | masa, moment bezwładności względem osi pionowej przez CoG |
| $\mathbf G_i,\ \psi_i$ | położenie CoG i kąt odchylenia w POI |
| $\mathbf v_i,\ \omega_i$ | prędkość CoG (global) i prędkość kątowa przed zderzeniem |
| $\mathbf P$ | punkt przyłożenia impulsu (wspólny dla obu pojazdów) |
| $\varphi$ | kąt płaszczyzny kontaktu (kierunek stycznej) |
| $e \in [0,1]$ | współczynnik restytucji (typowo 0–0,3) |
| $\mu_c \ge 0$ | współczynnik tarcia karoseria–karoseria (typowo 0,3–0,7) |

Baza kontaktu:
$$
\mathbf t = (\cos\varphi,\ \sin\varphi),\qquad \mathbf n = (\sin\varphi,\ -\cos\varphi)\ \text{lub przeciwnie},
$$
przy czym znak $\mathbf n$ dobieramy tak, by **$\mathbf n$ wskazywał od pojazdu 1 do pojazdu 2** (np. $\operatorname{sgn}(\mathbf n\cdot(\mathbf G_2-\mathbf G_1)) > 0$, lub jawnie z geometrii nakładania obrysów).

Ramiona: $\mathbf r_i = \mathbf P - \mathbf G_i$.

### 1.2. Prędkości w punkcie kontaktu

$$
\mathbf u_i = \mathbf v_i + \omega_i\,\mathbf r_i^{\perp},\qquad
\mathbf u = \mathbf u_1 - \mathbf u_2,\qquad
u_n = \mathbf n\cdot\mathbf u,\quad u_t = \mathbf t\cdot\mathbf u .
$$

Warunek zaistnienia zderzenia: $u_n > 0$ (zbliżanie). W przeciwnym razie `status = NO_CONTACT`.

### 1.3. Prawa impulsu

Niech $\mathbf S$ będzie impulsem działającym **na pojazd 2** (na pojazd 1 działa $-\mathbf S$, III zasada Newtona):

$$
\begin{aligned}
\mathbf v_1' &= \mathbf v_1 - \frac{\mathbf S}{m_1}, & \omega_1' &= \omega_1 - \frac{\mathbf r_1\times\mathbf S}{I_1},\\
\mathbf v_2' &= \mathbf v_2 + \frac{\mathbf S}{m_2}, & \omega_2' &= \omega_2 + \frac{\mathbf r_2\times\mathbf S}{I_2}.
\end{aligned}
$$

Zmiana względnej prędkości w punkcie kontaktu jest liniowa w $\mathbf S$:
$$
\mathbf u' = \mathbf u - \mathbf K\,\mathbf S,\qquad
\boxed{\ \mathbf K = \Big(\frac1{m_1}+\frac1{m_2}\Big)\mathbf 1
+ \frac{\mathbf r_1^{\perp}\mathbf r_1^{\perp\mathsf T}}{I_1}
+ \frac{\mathbf r_2^{\perp}\mathbf r_2^{\perp\mathsf T}}{I_2}\ }
$$
$\mathbf K$ (2×2) jest symetryczna i dodatnio określona — to „odwrotność masy efektywnej” w punkcie $\mathbf P$. W szczególności masa efektywna w kierunku normalnym: $m_{\text{eff},n} = 1/(\mathbf n^{\mathsf T}\mathbf K\mathbf n)$.

### 1.4. Faza kompresji

Koniec kompresji Kudlich–Slibar: **zanika względna prędkość w punkcie $\mathbf P$** (pełne zderzenie, „wspólna prędkość punktu styku”):

$$
\mathbf S_C^{\text{stick}} = \mathbf K^{-1}\mathbf u .
$$

Test tarcia (stożek Coulomba dla impulsu):
$$
|\mathbf t\cdot\mathbf S_C^{\text{stick}}| \le \mu_c\, (\mathbf n\cdot\mathbf S_C^{\text{stick}})
\ \Rightarrow\ \mathbf S_C = \mathbf S_C^{\text{stick}}\quad\text{(zderzenie pełne / sticking)}.
$$

W przeciwnym razie **zderzenie poślizgowe (sliding)** — impuls na krawędzi stożka, a warunkiem końca kompresji jest tylko zanik składowej normalnej:
$$
\mathbf S_C = \lambda\,(\mathbf n + \mu_c\,\sigma\,\mathbf t),\qquad
\sigma = \operatorname{sgn}(u_t),\qquad
\lambda = \frac{u_n}{\mathbf n^{\mathsf T}\mathbf K\,(\mathbf n + \mu_c\sigma\mathbf t)} .
$$
Kierunek: składowa styczna impulsu na pojazd 2 ma znak $u_t$ (pojazd 1 „ciągnie” pojazd 2 w kierunku swojego poślizgu), co wytraca $|u_t|$.

> **Przypadek zdegenerowany (jam):** jeżeli mianownik $\mathbf n^{\mathsf T}\mathbf K(\mathbf n+\mu_c\sigma\mathbf t)\le 0$ (bardzo duży mimośród + duże $\mu_c$), model poślizgowy nie ma fizycznego rozwiązania. Wtedy: przyjmujemy rozwiązanie sticking, `status = JAM` i w CEM nakładamy karę (§3.5).

Uwaga: dla $\mu_c$ większego od ilorazu $\mu_0 = |S_t|/S_n$ rozwiązania sticking wynik nie zależy już od $\mu_c$ — wynikające z tego „płaskie” kierunki w przestrzeni parametrów są naturalne i raportowane w posteriorze.

### 1.5. Faza restytucji i impuls całkowity

Zgodnie z ujęciem Kudlich–Slibar (i implementacjami typu PC-Crash) impuls restytucji jest proporcjonalny do impulsu kompresji:
$$
\boxed{\ \mathbf S = (1+e)\,\mathbf S_C\ }
$$
Wynik: $u_n' = -e\,u_n$ (separacja), w przypadku sticking również $u_t' = -e\,u_t$.

### 1.6. Bilans energii (zamknięta postać — kluczowa dla walidacji)

Zmiana energii kinetycznej układu (translacja + rotacja obu brył):
$$
\Delta T = -\,\mathbf S^{\mathsf T}\mathbf u + \tfrac12\,\mathbf S^{\mathsf T}\mathbf K\mathbf S,
\qquad
\boxed{\ E_{\text{def}} = -\Delta T = \mathbf S^{\mathsf T}\mathbf u - \tfrac12\,\mathbf S^{\mathsf T}\mathbf K\mathbf S\ }
$$
Dla przypadku sticking: $E_{\text{def}} = \tfrac12(1-e^2)\,\mathbf u^{\mathsf T}\mathbf K^{-1}\mathbf u \ge 0$.

$E_{\text{def}}$ obejmuje energię zgniotu **i** energię rozpraszaną tarciem karoseria–karoseria. W MVP całość przypisujemy deformacji (konserwatywnie zawyża EES przy dużym poślizgu stycznym; w Fazie 2 rozdzielenie $E_\text{fric} = \mu_c\int|u_t|\,\mathrm dS_n$).

Implementacja liczy $E_{\text{def}}$ **dwukrotnie**: z formuły zamkniętej i z różnicy $\sum \tfrac12 m v^2 + \tfrac12 I\omega^2$ — rozbieżność $> 10^{-9}$ względnie to błąd (assert w trybie debug).

### 1.7. Wielkości wyjściowe

| Wielkość | Wzór |
|---|---|
| $\Delta\mathbf v_1,\ \Delta\mathbf v_2$ | $-\mathbf S/m_1,\ \ +\mathbf S/m_2$ (zmiana prędkości CoG) |
| $\Delta\omega_i$ | jak w §1.3 |
| PDOF pojazdu $i$ (rad, w body) | $\theta_i = \operatorname{atan2}(F_{y}, F_{x})$ dla $\mathbf F_1 \parallel -\mathbf S$, $\mathbf F_2 \parallel \mathbf S$ wyrażonych w układzie body: $\mathbf F^{b} = \mathbf R(-\psi_i)\mathbf F$. „Godzina”: siła skierowana do tyłu (od przodu) = 12:00 |
| $E_{\text{def}}$ | §1.6 |
| podział energii | szeregowe sprężyny o sztywnościach $k_i$ (z CRASH3 lub katalogu): $E_i = E_{\text{def}}\,\dfrac{1/k_i}{1/k_1 + 1/k_2}$; brak danych → podział wg stosunku z profili zgniotu |
| $\text{EES}_i$ | $\sqrt{2E_i/m_i}$ |
| średnie przeciążenie | $\bar a_i \approx |\Delta \mathbf v_i| / (g\,\Delta t_c)$ — **wymaga założenia** czasu zderzenia $\Delta t_c$ (domyślnie 0,10 s; raportowane jako przedział 0,08–0,15 s) |

### 1.8. Niezmienniki (testy)

1. Pęd: $m_1\mathbf v_1' + m_2\mathbf v_2' = m_1\mathbf v_1 + m_2\mathbf v_2$ (dokładnie, z dokładnością maszynową).
2. Kręt względem dowolnego punktu $\mathbf O$: $\sum_i \big[m_i(\mathbf G_i-\mathbf O)\times\mathbf v_i + I_i\omega_i\big]$ zachowany (oba impulsy przyłożone w tym samym $\mathbf P$).
3. $E_{\text{def}} \ge 0$ dla $e\in[0,1]$, $\mu_c \ge 0$ (poza statusem JAM).
4. $u_n' = -e\,u_n$.

---

## 2. Ruch powypadkowy — model 3 DOF + RK4

### 2.1. Wektor stanu

Na pojazd: $\mathbf s_i = [x,\ y,\ \psi,\ u,\ v,\ r]^{\mathsf T}$ (pozycja/kąt w globalnym, prędkości w body). Układ: $\mathbf s = [\mathbf s_1;\ \mathbf s_2] \in \mathbb R^{12}$ (pojazdy niezależne w MVP — brak zderzeń wtórnych, ale wspólny integrator upraszcza rekorder i detekcję zatrzymania).

Warunek początkowy z §1: $u = \mathbf v'\cdot\mathbf e_x^{b}$, $v = \mathbf v'\cdot\mathbf e_y^{b}$, $r = \omega'$, pozycja = POI.

### 2.2. Równania ruchu (body frame)

$$
\begin{aligned}
\dot x &= u\cos\psi - v\sin\psi, \qquad \dot y = u\sin\psi + v\cos\psi, \qquad \dot\psi = r,\\
\dot u &= \frac{1}{m}\sum_j F^{b}_{x,j} + v\,r,\\
\dot v &= \frac{1}{m}\sum_j F^{b}_{y,j} - u\,r,\\
\dot r &= \frac{1}{I}\sum_j \big(a_j F^{b}_{y,j} - b_j F^{b}_{x,j}\big).
\end{aligned}
$$
(Opór aerodynamiczny pomijalny przy prędkościach powypadkowych; opcjonalnie $-\tfrac12\rho c_x A\,u|u|$.)

### 2.3. Kinematyka koła

Prędkość punktu styku koła $j$ w body i w układzie koła (skręt $\delta_j$):
$$
\mathbf w^{b}_j = \begin{bmatrix} u - r\,b_j \\ v + r\,a_j \end{bmatrix},\qquad
\mathbf w_j = \mathbf R(-\delta_j)\,\mathbf w^{b}_j = [w_{x}, w_{y}]^{\mathsf T}.
$$

Kąt znoszenia (z regularyzacją niskich prędkości):
$$
\alpha_j = \operatorname{atan2}\big(w_y,\ \max(|w_x|, v_\varepsilon)\big),\qquad v_\varepsilon \approx 0{,}5\ \text{m/s}.
$$

Funkcja znaku wygładzona: $\operatorname{sgn}_\varepsilon(z) = z/\sqrt{z^2+\varepsilon^2}$, $\varepsilon \approx 0{,}05$ m/s.

### 2.4. Obciążenia normalne (MVP: statyczne)

Dla osi przedniej/tylnej w odległości $l_f$, $l_r$ od CoG ($L = l_f + l_r$):
$$
N_{\text{front},j} = \frac{m g\, l_r}{2L},\qquad N_{\text{rear},j} = \frac{m g\, l_f}{2L}.
$$
Faza 2: transfer wzdłużny $\pm m\,a_x h/L$ i poprzeczny $\pm m\,a_y h/T$ (pętla algebraiczna rozwiązywana wartością z poprzedniego kroku).

### 2.5. Siły opony i koło tarcia Kamma

Każde koło ma niezależny stan `WheelMode` (parametr scenariusza, może być nieznany i dyskretny — patrz §3.2). Siły w układzie koła:

**ROLLING** (koło toczy się swobodnie):
$$
F_x = -f_r N\,\operatorname{sgn}_\varepsilon(w_x),\qquad F_y^{\text{lin}} = -C_\alpha\,\alpha .
$$

**BRAKED** (hamowanie częściowe, stopień $k_b\in[0,1]$, np. ABS ≈ 0,8–0,95):
$$
F_x = -k_b\,\mu N\,\operatorname{sgn}_\varepsilon(w_x),\qquad F_y^{\text{lin}} = -C_\alpha\,\alpha .
$$

Dla obu powyższych — **ograniczenie kołem Kamma** (priorytet siły wzdłużnej):
$$
F_y = \operatorname{clamp}\!\Big(F_y^{\text{lin}},\ \pm\sqrt{\max(0,\ (\mu N)^2 - F_x^2)}\Big).
$$

**LOCKED** (koło zablokowane — hamowanie bez ABS lub koło zablokowane deformacją):
$$
\mathbf F = -\mu_j N\,\frac{\mathbf w}{\sqrt{|\mathbf w|^2 + \varepsilon^2}},
$$
siła przeciwna do wektora poślizgu, $|\mathbf F| \to \mu N$ (koło Kamma wysycone). Dla koła uszkodzonego/„wbitego” $\mu_j$ może być większe od $\mu$ (żłobienie nawierzchni) — parametr.

Powrót do body: $\mathbf F^{b}_j = \mathbf R(\delta_j)\,\mathbf F_j$.

Uwaga dot. sztywności numerycznej: liniowa opona przy małych prędkościach daje stałą czasową $\tau \sim m\,v_\varepsilon/(C_\alpha)$. Przy $C_\alpha\approx 60$ kN/rad, $m=1500$ kg, $v_\varepsilon=0{,}5$ m/s: $\tau\approx 12$ ms → krok RK4 $\Delta t \le 2$–$5$ ms jest stabilny. Dlatego regularyzacja $v_\varepsilon$ jest elementem modelu, a nie detalem.

### 2.6. Całkowanie RK4

Stały krok (determinizm, łatwa kontrola zbieżności):
$$
\begin{aligned}
\mathbf k_1 &= \mathbf f(t_n,\ \mathbf s_n),\quad
\mathbf k_2 = \mathbf f(t_n+\tfrac h2,\ \mathbf s_n+\tfrac h2\mathbf k_1),\\
\mathbf k_3 &= \mathbf f(t_n+\tfrac h2,\ \mathbf s_n+\tfrac h2\mathbf k_2),\quad
\mathbf k_4 = \mathbf f(t_n+h,\ \mathbf s_n+h\mathbf k_3),\\
\mathbf s_{n+1} &= \mathbf s_n + \tfrac h6(\mathbf k_1 + 2\mathbf k_2 + 2\mathbf k_3 + \mathbf k_4).
\end{aligned}
$$
Domyślnie $h = 2$ ms (tryb CEM: dopuszczalne 5 ms po teście zbieżności dla danego scenariusza). Bufory $\mathbf k_{1..4}$ i stanu pośredniego prealokowane.

### 2.7. Zatrzymanie i warunki końca

Pojazd $i$ zostaje „zamrożony” (stan nie jest już całkowany), gdy przez $n_\text{hold}=10$ kolejnych kroków:
$$
\sqrt{u^2+v^2} < v_\text{stop}\ (0{,}05\ \text{m/s})\quad\wedge\quad |r| < r_\text{stop}\ (0{,}02\ \text{rad/s}).
$$
Przy kołach wyłącznie toczących się pojazd może się nie zatrzymać — opór toczenia $f_r \approx 0{,}015$ i tak go wytraci; twardy limit $t_\text{max}$ (domyślnie 15 s) → `status = NOT_STOPPED` (kara w CEM proporcjonalna do pozostałej energii kinetycznej).

### 2.8. Ruch przedwypadkowy (MVP — analitycznie)

Z prędkości w chwili zderzenia $v_{\text{imp}}$ i udokumentowanego śladu hamowania $s_b$:
$$
v_0 = \sqrt{v_{\text{imp}}^2 + 2\,k_b\,\mu g\, s_b},\qquad
s_{\text{reakcji}} = v_0\, t_r .
$$
Prosta, ale wystarczająca do analizy unikalności (Faza 2: pełne RK4 również przed zderzeniem, wspólny moduł).

### 2.9. Niezmienniki ruchu powypadkowego (testy)

- Energia: $T(t) + W_\text{tarcia}(t) = T(0)$, gdzie $W_\text{tarcia} = \int \sum_j -\mathbf F_j\cdot\mathbf w_j\,\mathrm dt$ (moc tarcia akumulowana w stanie pomocniczym) — błąd względny $<10^{-6}$ przy $h=1$ ms.
- Wszystkie koła LOCKED, ruch czysto translacyjny: droga $s = v^2/(2\mu g)$ (do błędu regularyzacji $\varepsilon$).
- Zbieżność: $\|\mathbf s_\text{rest}(h) - \mathbf s_\text{rest}(h/2)\| / \|\mathbf s_\text{rest}(h/2) - \mathbf s_\text{rest}(h/4)\| \approx 16$ (rząd 4) w zakresie gładkim.

---

## 3. Solver odwrotny — CEM i funkcja kosztu $J(\mathbf x)$

### 3.1. Wektor parametrów (MVP)

| # | Parametr | Typowe granice | Uwagi |
|---|---|---|---|
| 1–2 | $|\mathbf v_1|,\ |\mathbf v_2|$ (prędkość w chwili zderzenia) | 0–45 m/s | główne niewiadome |
| 3–4 | $\beta_1,\ \beta_2$ — kąt wektora prędkości względem osi pojazdu (kąt znoszenia przed zderzeniem) | ±15° | $\mathbf v_i = |\mathbf v_i|\,(\cos(\psi_i+\beta_i), \sin(\psi_i+\beta_i))$ |
| 5 | $s_P$ — położenie punktu $\mathbf P$ wzdłuż strefy kontaktu | $[0,1]$ szer. strefy | z obrazu uszkodzeń |
| 6 | $\varphi$ — kąt płaszczyzny kontaktu | nominal ± 15° | |
| 7 | $e$ | 0–0,4 | |
| 8 | $\mu_c$ | 0,2–0,8 | |
| 9 | $\mu$ jezdni | 0,5–1,0 (sucha) | często z pomiaru → wąski prior |
| 10–12 (opc.) | $\delta\mathbf G,\ \delta\psi$ — korekta POI | ±0,5 m, ±5° | niepewność lokalizacji POI |
| (opc.) | $\omega_1,\ \omega_2$ przed zderzeniem | ±0,5 rad/s | |

Stany kół (`WheelMode`) są **dyskretne** → nie wchodzą do rozkładu Gaussa. MVP: zadawane przez użytkownika; opcjonalnie solver uruchamia osobny CEM dla każdej sensownej kombinacji (zwykle 2–4 hipotezy) i porównuje minimalne $J$ (porównanie hipotez).

### 3.2. Transformacja ograniczeń

CEM działa w przestrzeni nieograniczonej $\mathbf z\in\mathbb R^d$:
$$
x_k = \ell_k + (h_k - \ell_k)\,\frac{1}{1+e^{-z_k}} .
$$
Zalety: brak odrzucania/obcinania próbek (które deformuje rozkład), ciągłość. Rozkłady brzegowe do raportu liczone z próbek w przestrzeni $\mathbf x$ (fizycznej), nie przez linearyzację.

### 3.3. Funkcja kosztu — postać znormalizowana

Każde residuum jest **bezwymiarowe — wyrażone w liczbie odchyleń standardowych niepewności pomiaru**. Dzięki temu nie „ważymy metrów przeciw radianom”, tylko porównujemy jednorodne wielkości: „o ile sigm model mija się z dowodem”. Interpretacja: $J$ = $-2\ln$ wiarygodności przy założeniu gaussowskich błędów pomiaru ($\chi^2$).

$$
\boxed{\ J(\mathbf x) = \sum_{k} w_k\,\rho\!\left(r_k^2(\mathbf x)\right) \;+\; \sum_{p} \left(\frac{x_p - \bar x_p}{\sigma_{p}^{\text{prior}}}\right)^{2} \;+\; \Pi(\mathbf x)\ }
$$

Residua dla pojazdu $i$:

$$
\begin{aligned}
r^2_{\text{pos},i} &= \frac{\|\mathbf G_i^{\text{sim}} - \mathbf G_i^{\text{obs}}\|^2}{\sigma_{\text{pos}}^2}
&&\text{(2 st. swobody; dla elipsy niepewności: } \Delta\mathbf G^{\mathsf T}\boldsymbol\Sigma_\text{pos}^{-1}\Delta\mathbf G\text{)}\\[4pt]
r_{\psi,i} &= \frac{\operatorname{wrap}_{(-\pi,\pi]}\!\big(\psi_i^{\text{sim}} - \psi_i^{\text{obs}}\big)}{\sigma_\psi}
&&\text{gdy znana liczba obrotów (ze śladów): różnica kątów nieowiniętych }\Delta\psi_\text{tot}\\[4pt]
r_{E} &= \frac{E_{\text{def}}^{\text{sim}} - E^{\text{obs}}}{\sigma_E},
\quad E^{\text{obs}} = \sum_i \tfrac12 m_i\,\text{EES}_i^2,
\quad \sigma_E^2 = \sum_i \big(m_i\,\text{EES}_i\,\sigma_{\text{EES},i}\big)^2
&&\text{(propagacja błędu EES → energia)}\\[4pt]
r_{\text{PDOF},i} &= \frac{\operatorname{wrap}(\theta_i^{\text{sim}} - \theta_i^{\text{obs}})}{\sigma_\text{PDOF}}
&&\text{(opcjonalnie, gdy PDOF oceniono z uszkodzeń)}\\[4pt]
r^2_{\text{track}} &= \frac{\nu_\text{track}}{K}\sum_{q=1}^{K}\frac{d\big(\mathbf q_q,\ \Gamma^{\text{sim}}\big)^2}{\sigma_\text{track}^2}
&&\text{(opcjonalnie: ślady opon; }d\text{ = odległość punktu śladu od toru odpowiedniego koła)}
\end{aligned}
$$

**Dlaczego energia jako suma, a nie EES każdego pojazdu osobno:** model impulsowy wyznacza jednoznacznie tylko całkowitą $E_\text{def}$; jej podział zależy od stosunku sztywności, który jest dodatkową niepewnością. Gdy stosunek sztywności jest znany (CRASH3 A/B obu pojazdów), można dodać residua per pojazd.

**Normalizacja śladów:** czynnik $\nu_\text{track}/K$ sprawia, że ślad o $K$ punktach waży jak $\nu_\text{track}$ (domyślnie 2) stopnie swobody — gęsto zdigitalizowany ślad nie zdominuje kosztu.

Wartości domyślne niepewności (edytowalne w UI, z opisem źródła):

| Wielkość | $\sigma$ domyślne | Uzasadnienie |
|---|---|---|
| pozycja spoczynkowa $\sigma_\text{pos}$ | 0,3 m | szkic policyjny / pomiar tachimetrem: 0,1 m |
| kąt spoczynkowy $\sigma_\psi$ | 5° (0,087 rad) | |
| EES $\sigma_\text{EES}$ | $\max(1{,}5\ \text{m/s},\ 0{,}15\cdot\text{EES})$ | rozrzut katalogów EES / CRASH3 |
| PDOF $\sigma_\text{PDOF}$ | 10–15° | ocena z uszkodzeń |
| ślad $\sigma_\text{track}$ | 0,2 m | |

**Wagi $w_k$:** domyślnie 1 (normalizacja statystyczna wystarcza). Użytkownik może obniżyć zaufanie do danego dowodu (np. $w=0{,}25$ ≡ podwojenie $\sigma$) — zamiast „magicznych” wag zalecamy jednak bezpośrednią edycję $\sigma$.

**Funkcja odporna (Huber na kwadratach):**
$$
\rho(s) = \begin{cases} s, & s \le c^2 \\ 2c\sqrt s - c^2, & s > c^2\end{cases},\qquad c = 3 .
$$
Pojedynczy błędny dowód (np. źle zinterpretowana pozycja) nie „ciągnie” całego rozwiązania kwadratowo.

**Kary $\Pi(\mathbf x)$** (gładkie, by zachować uporządkowanie próbek w CEM — nigdy `Infinity`):

| Status | Kara |
|---|---|
| `NO_CONTACT` ($u_n \le 0$) | $J_\text{max} + \kappa\,|u_n|$ |
| `JAM` | $J_\text{pen} \approx 25$ (≈ 5σ) |
| `NOT_STOPPED` | $J_\text{pen} + T_\text{rest}/T_0$ |
| $E_\text{def} < 0$ (błąd numeryczny) | $J_\text{max}$ + log błąd |

**Jakość dopasowania:** raportujemy $J_\text{min}/\nu$, gdzie $\nu$ = liczba residuów − liczba aktywnych parametrów (gdy $\nu > 0$). $J_\text{min}/\nu \gg 1$ → model nie tłumaczy dowodów (zła hipoteza kół, zderzenie wtórne, błędny POI); $\nu \le 0$ → problem niedookreślony — wynik to rozkład, nie punkt (komunikat w UI).

### 3.4. Algorytm CEM

Parametry domyślne: $N = 400$–$1000$ próbek/iterację, elita $N_e = \lceil 0{,}1 N\rceil$, $\alpha = 0{,}7$ (wygładzanie średniej), $\beta = 0{,}5$ (wygładzanie kowariancji), $\le 60$ iteracji.

```
μ₀ = z(prior mean), Σ₀ = diag(z-range/4)²
for k = 0, 1, … :
    Z ← N samples ~ 𝒩(μ_k, Σ_k)            # Cholesky Σ = LLᵀ, z = μ + L·ξ, ξ z PRNG z seedem
    J ← evaluate(x(Z))                       # WorkerPool, batch
    E ← N_e najlepszych (sort po J; remisy rozstrzyga indeks → determinizm)
    w_e ← wagi rangowe  w_e ∝ ln(N_e + ½) − ln(rank)    (normalizowane)
    μ̂ = Σ w_e z_e ;   Σ̂ = Σ w_e (z_e − μ̂)(z_e − μ̂)ᵀ
    μ_{k+1} = α μ̂ + (1−α) μ_k
    Σ_{k+1} = β Σ̂ + (1−β) Σ_k + diag(σ²_floor)      # podłoga wariancji chroni przed przedwczesnym kolapsem
    zachowaj globalne best (elityzm)
    stop gdy: |J̄_elite,k − J̄_elite,k−3| < 1e-3·(1 + J̄)  ∧  max diag(Σ) < tol_z,  lub k = k_max
```

**Wielomodalność** (np. dwie hipotezy kierunku obrotu): $M$ niezależnych restartów z różnymi seedami / szerszym $\Sigma_0$; raportowane są wszystkie skupiska z $J_\text{min}$ w granicy $\Delta J < 6$ (≈ 2σ dla 2 parametrów).

### 3.5. Niepewność wyniku

Kowariancja CEM w końcowej iteracji opisuje rozkład **próbkujący**, nie a posteriori — jest za wąska (kolaps) i nie ma interpretacji probabilistycznej. Dlatego:

1. Archiwizujemy wszystkie próbki z ostatnich $n_\text{arch}$ iteracji (wraz z $J$ i gęstością propozycji $q_k(\mathbf z)$).
2. Przybliżony posterior przez **ważenie istotności**: $\tilde w_s \propto \exp(-J_s/2)\,\big/\,\bar q(\mathbf z_s)$, $\bar q$ — mieszanina rozkładów propozycji z archiwizowanych iteracji (defensive importance sampling), plus Jakobian transformacji logistycznej.
3. Raport: efektywna liczba próbek $\text{ESS} = (\sum\tilde w)^2/\sum\tilde w^2$ (ostrzeżenie, gdy $< 200$ → opcja „dopróbkuj”: dodatkowa runda z poszerzonym $\Sigma$), histogramy brzegowe $v_1, v_2$, przedziały P5–P95, macierz korelacji, wykres rozrzutu $v_1$–$v_2$ z konturem.

Faza 2 (opcjonalnie): krótki MCMC (np. adaptive Metropolis startujący z elity CEM) jako weryfikacja posteriora.

### 3.6. Budżet wydajności (szacunek)

Jeden przebieg: $t_\text{stop}\approx 3$ s, $h = 2$ ms → 1500 kroków × 4 ewaluacje RHS × 2 pojazdy × 4 koła ≈ 48 tys. ewaluacji opony → ~0,2–0,4 ms w V8 (prealokowane bufory, brak alokacji). CEM: 600 próbek × 40 iteracji = 24 tys. symulacji ≈ 5–10 s na rdzeń → **~1–2 s na 7 workerach**. Budżet do zweryfikowania benchmarkiem w Etapie 1.

---

## 4. Energia zgniotu — CRASH3 / EES (wejście do $E^\text{obs}$ i wyjście do 3D)

Profil zgniotu: $N$ (2, 4 lub 6) równo rozłożonych pomiarów $C_1..C_N$ na szerokości strefy $L$, $\Delta = L/(N-1)$. Współczynniki sztywności $A$ [N/m], $B$ [N/m²], $G = A^2/(2B)$.

$$
E_\text{crush} = (1+\tan^2\alpha)\sum_{k=1}^{N-1}\Delta\left[A\,\frac{C_k + C_{k+1}}{2} + \frac{B}{2}\cdot\frac{C_k^2 + C_k C_{k+1} + C_{k+1}^2}{3} + G\right],
$$
gdzie $\alpha$ — kąt między PDOF a normalną do uszkodzonej ściany ($|\alpha|\le 45°$; współczynnik korekcyjny CRASH3). $\text{EES} = \sqrt{2E_\text{crush}/m}$.

Odwrotność dla zgniotu jednorodnego (używana do wizualizacji, gdy solver wyznaczył $E_i$, a pomiaru profilu brak lub skalujemy kształt pomiaru):
$$
\bar C = \frac{\sqrt{2B\,E_i/\big(L(1+\tan^2\alpha)\big)} - A}{B}\qquad(\text{bo } A^2 - 2BG = 0).
$$
Profil do 3D: $C(s) = \bar C\cdot \hat c(s)$, gdzie $\hat c$ — znormalizowany kształt z pomiaru (lub trójkątny/trapezowy szablon wokół $\mathbf P$).
