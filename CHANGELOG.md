# Changelog — Agent BADY → Shoper

Źródło prawdy = to repo (`DzejkopAI/agent-bady-shoper`). Strona w Notion jest lustrem.
Format wpisu: `## <wersja> — <RRRR-MM-DD>`. Konwencja: patch per ukończony krok.

## 1.3.1 — 2026-12-28

- **Nowy model Claude: `claude-sonnet-5-6` zamiast wycofanego `claude-sonnet-4-5`.** Anthropic wyłączył stary
  30.11.2026 (HTTP 404). Agent jeszcze się na tym nie wywrócił, bo w grudniu nie trafił na żaden nowy produkt;
  przy pierwszym opis by się nie wygenerował i produkt zostałby pominięty. Wyszło przy tej samej awarii w Galaxy
  (JD-PIM 5.122.4). Zmiana w `config.ts`, `.env` i `.env.example`.
- **`brain.ts → structured()`: schemat przez `output_config.format`** zamiast wymuszonego narzędzia, bo nowe modele
  odrzucają `tool_choice` z nazwą (HTTP 400). SDK zostaje 0.65: nie zna pola w typach, ale wysyła je bez zmian.
- **Odpowiedź ucięta, odrzucona albo pusta = błąd produktu** (pominięty, wraca następnej nocy), nie puste pola
  w sklepie. Niezgodność ze schematem ponawiana raz. Limity: 1500 → 2000/4000 plus 8000 na myślenie modelu.
- Sprawdzone na żywo bez zapisu do sklepu (BD 2245, 4 zdjęcia): opis, opisy zdjęć 4/4, kategoria, wybór zdjęć;
  ścieżki błędów na podstawionych odpowiedziach. Pełny nocny przebieg z dodaniem produktu dopiero przy nowości.

## 1.3.0 — 2026-09-10

- **Nowy tryb `src/dump.ts` — zrzut danych z bady.pl na dysk, dla Galaxy/PIM.**
  Agent przestaje być tylko drogą bady.pl → Shoper: to samo źródło zasila teraz
  Bazę Produktów Mercurego (`npm run dump`). Tryb nie dotyka ani Shopera, ani
  Claude'a — scrapuje i zapisuje `dane.jsonl` + `img/<kod>/<nn>.<ext>` + `raport.csv`,
  a PIM zaciąga gotowe pliki (`narzedzia/z_bady_pl.py` w JD-PIM). Powód: Wapro nie ma
  opisów ani zdjęć, a dotąd PIM dociągał je ze sklepu pamiatkizpolski.pl, czyli z cudzego
  kanału (sklep należy do planety Jupiter, BADY do Mercurego).
- **Odkryta pełna enumeracja asortymentu: `https://www.bady.pl/pl/sitemap/product.xml`
  (~13 900 adresów).** Wcześniej agent znał tylko kategorię Nowości. Tryby: `--sitemapa`
  (całość), `--nowosci` (bieżące nowości), `--in` (gotowe adresy z pliku).
- **Ustalone, że adresu produktu NIE da się policzyć z nazwy.** „Kawa ziarnista Specialty
  300g - Słodka Syrenka" leży pod `/nowosci/kawa-ziarnista-specialty-slodka-syrenka.html`
  (bez „300g"), a część stron ma jeszcze nieodgadywalny prefiks liczbowy (`22836-`).
  Dlatego kod produktu bierzemy ZE STRONY („Nr artykułu"), a nie z adresu, i dlatego
  discovery idzie sitemapą. `backfill.ts` buduje adres ze slugu nazwy — to działa tylko
  częściowo i stąd brały się tam statusy `no-match`/`http 404`.
- **Dokładne selektory zamiast skanowania `<main>` regexem.** Sonda na żywo dała:
  `h1.productCardMain__name`, `div.productParam--symbol|--ean|--par1|--par2`
  („Etykieta: wartość"), opis jako gotowy HTML w `div.productDesc__desc`, a „Dane
  techniczne" jako wiersze `div.systemTable__row--body` (`td--name` / `td--value`) —
  m.in. `waga [g]`, `Miasto`, `Kolor`, `Tworzywo`, `Mocowanie`. Odczyt siedzi w `dump.ts`;
  **`scrape.ts` (ścieżka produkcyjna nowości) ZOSTAJE bez zmian** i nadal ma tam TODO —
  jego regex zwraca puste `descriptionRaw` i `techSpecs`, co agentowi nie przeszkadza
  (opis pisze Claude ze zdjęć), ale warto to kiedyś podmienić na te selektory.
- Przebieg jest wznawialny (adresy domknięte w `dane.jsonl` są pomijane, błędy sieci
  ponawiane), więc pełny katalog robi się na raty. Reżim WAF jak w `backfill.ts`:
  przeglądarka, jedna sesja, `--conc 3`, `--delay 250`, nigdy goły fetch.

## 1.2.5 — 2026-08-29
- **Pusta lista `wpisy`, gdy nic nie dodano.** Feedback właściciela:
  bady.pl pokazuje ten sam top-N "nowości" dopóki tam faktycznie coś się
  nie zmieni — jeśli nic nie dodano, pominięte to niemal zawsze te same
  15-20 pozycji co poprzedniej nocy (już w sklepie/wykluczone — stan
  trwały, nie zmieni się sam). Powtarzanie tej listy co noc nie dawało nic
  nowego do przeczytania. `wpisy` wysyłane są teraz TYLKO gdy
  `dodanych >= 1` — w przeciwnym razie pusto, samo `podsumowanie`
  ("Dodano 0 z X") + liczniki w `liczby` wystarczą. Właściciel: "wyczyścić
  listę i dać pustą, czekać aż na bady.pl coś się pojawi".

## 1.2.4 — 2026-08-29
- **Nowe pole `pominiete_razem` w raporcie do pulpitu.** Pulpit (1.12.1)
  chowa teraz rozbicie `pominiete_*`/`bledy_pominiete` z głównego rzędu
  chipów (zajmowały za dużo miejsca) i pokazuje w zamian jedną sumę —
  ten sam licznik co już był w `podsumowanie` ("pominięto N"), teraz też
  jako osobne pole w `liczby`.

## 1.2.3 — 2026-08-28
- **Naprawiony realny błąd: limit `MAX_PRODUCTS` gubił resztę nowości bez
  śladu.** Gdy `added >= MAX_PRODUCTS`, pętla robiła `break` — pozostałe
  URL-e NIE były w ogóle sprawdzane (nie wiadomo nawet, czy to duplikaty),
  a żaden licznik `pominiete_*` tego nie łapał. Efekt: „Dodano 10 z 20" na
  pulpicie, ale `bledy_pominiete/pominiete_w_sklepie/pominiete_wykluczone/...`
  sumowały się do 0 — pozostałe 10 znikały bez wyjaśnienia (właściciel
  pytał wprost „co z tymi pozostałymi 10?"). Teraz zliczane jako
  `pominiete_limit` i dopisywane do `wpisy` z powodem
  `limit MAX_PRODUCTS (N) — nie sprawdzone w tym przebiegu`.
- **Ustalone (nie kod tego repo): zdjęcia świeżo dodanych produktów bywają
  placeholderem Shopera przez kilka godzin.** URL z `unic_name` jest
  poprawny od razu, ale `productGfx_<unic>_*.jpg` (każdy rozmiar) serwuje
  generyczną ikonę torby, dopóki Shoper nie przetworzy obrazu w tle —
  potwierdzone porównaniem partii z 27.08 (poprawne po ~13h) i 28.08
  (wciąż placeholder po kilku h). Samo się naprawia w ciągu dnia, nic do
  zrobienia po naszej stronie.

## 1.2.2 — 2026-08-27
- **Pominięte nowości widoczne na pulpicie, nie tylko w logu.** Do tej pory
  „Dodano 3 z 20" nie mówiło NIC o pozostałych 17 — właściciel pytał wprost,
  czy to na pewno tylko wykluczenia („personalizowany"). Teraz `liczby`
  rozbite na `pominiete_wykluczone` / `pominiete_w_sklepie` /
  `pominiete_brak_zdjec` / `pominiete_niekompletne` / `bledy_pominiete` (widać
  proporcje bez klikania), a `wpisy` niosą PEŁNĄ listę — dodane produkty
  najpierw (✅), pominięte po nich (⏭ z konkretnym powodem + link do źródła
  na bady.pl) — dostępne przez „Zobacz wszystkie" na kaflu. Limit 25 wpisów
  łącznie (dodane + pominięte), żeby payload nie rósł bez ograniczenia przy
  większej liczbie nowości.

## 1.2.1 — 2026-08-27
- **Miniatura produktu w `wpisy` raportu do pulpitu.** `wpisy` (od 1.2.0)
  wysyłały tylko tytuł/kategorię/link — bez `obraz` kafel pokazywał szary
  placeholder zamiast zdjęcia. `shoper.ts → addImages()` zwraca teraz też
  publiczny URL głównego zdjęcia: POST `/product-images` daje samo `gfx_id`
  (jak `createProduct` zwraca samo id), więc dociągamy `GET
  /product-images/{gfx_id}` po `unic_name` i budujemy adres wg wzorca już
  używanego w `backfill-apply.ts`/`enrich-seo.ts`
  (`.../environment/cache/images/productGfx_<unic_name>_500_500.jpg`).
  Błąd przy pobieraniu URL-a jest kosmetyczny — łapany osobno, nie blokuje
  reszty dodawania produktu (wraca `mainImageUrl: null`, kafel pokazuje
  placeholder jak dotychczas).
- ⚠ Nieprzetestowane na żywym Shoperze (wymagałoby utworzenia prawdziwego
  produktu) — pierwsza realna weryfikacja dopiero przy nocnym uruchomieniu.

## 1.2.0 — 2026-08-26
- **Raport do Pulpitu agentów (JD-21).** Nowy `src/pulpit.ts` — po każdym
  runie, w bloku `finally` (obok dotychczasowego maila), `POST /api/przebieg`
  (agent `nowosci`) z liczbą znalezionych/dodanych/pominiętych nowości oraz
  `wpisy`: do 5 dodanych dziś produktów (nazwa, kategoria, link do edycji w
  panelu) — pulpit pokazuje je jako mini-karty, nie tylko suchy licznik.
  Kanał dodatkowy, `PULPIT_URL`/`PULPIT_TOKEN` w `.env`, puste = wyłączone.
  `added`/`addedItems` wyniesione przed `try` w `index.ts`, żeby `finally`
  widział je niezależnie od tego, czy run przeszedł czy wyjątkował.

## 1.1.0 — 2026-08-19
- **Backfill zdjęć (jednorazowe uzupełnienie istniejących produktów).** Dla produktów już w sklepie (kody `BD`), które na bady mają WIĘCEJ zdjęć niż u nas, dociągamy brakujące ujęcia z opisami:
  - `src/backfill.ts` — dry-run/raport zakresu (sklep vs bady, po WSZYSTKICH produktach BD). Do bady **tylko Playwright, łagodnie** (WAF banuje IP przy serii gołych `fetch`/dużej równoległości).
  - `src/backfill-apply.ts` — wizja `pickImagesToAdd` decyduje per zdjęcie (pomija duplikaty i **warianty tła/koloru/rozdzielczości**; dopuszcza **ładne rewersy** typu mapa/grafika; odrzuca brzydki techniczny tył: magnes, zapięcie przypinki, spód). Upload `POST /product-images` z Opisem SEO+dostępności, `main=0`, `order` po istniejących.
  - **Safeguard na serie:** strony‑serie bady grupują RODZEŃSTWO (inne wzory/kolory/produkty) w jednej galerii → pomijamy produkt gdy bady ma ≥8 zdjęć, twardy limit 4 dodane/produkt. Deterministyczny bezpiecznik (add→skip) na sformułowania odrzucenia; UWAGA: w JS `\b` nie działa z „ł/ó", w regexach podłańcuchy.
- **`src/enrich-seo.ts`** — uzupełnia Opis (SEO)=name + Opis (dostępność)=description na zdjęciach mających zamiast opisu nazwę pliku/hash/pusto (wizja Claude, `PUT /product-images/{gfx_id}`; nie nadpisuje realnych opisów). Tryby `--codes`, `--from-dodane`, **`--all-bd`** (wszystkie produkty BD), **`--non-bd`**, **`--all`** (cały katalog); pula workerów (`--conc`). Wykrywa wyczerpanie kredytów Anthropic (HTTP 400 „credit balance too low"), pisze to wprost i **przerywa run** — wznowienie tym samym poleceniem jest idempotentne (pomija już opisane).
- **Scope tokenu — sprostowanie:** `DELETE /product-images/{gfx_id}` **działa** (200), `PUT` też — można sprzątać/aktualizować zdjęcia przez API (tylko `DELETE /products` nadal 403).
- `brain.ts`: reguły wizji doprecyzowane (warianty tła OUT, ładne rewersy IN). `scrape.ts`: `foto_add` łapie wszystkie warianty dodatkowych zdjęć (poprawka trafia też do ścieżki nocnej — nowe produkty biorą komplet ujęć).
- **Przebieg jednorazowy (wykonany 2026-08-19/20):** backfill brakujących zdjęć dla produktów BD (po wizji; rodzeństwo serii posprzątane przez API — 55 zdjęć) + **enrich Opis SEO/dostępności na WSZYSTKICH zdjęciach w sklepie** (3713 produktów = 2436 BD + 1268 nie‑BD; ~9 tys. zdjęć opisanych). Operacja jednorazowa — NIE część nocnego runu.

## 1.0.2 — 2026-08-18
- **Fix: zdjęcia `.png` (nie tylko `.jpg`)** — `scrape.ts` budował adres dużego zdjęcia na sztywno z `.jpg`, a bady miewa `.png` → pobranie 404 → produkt pomijany jako „brak zdjęć" (i nic nie trafiało do sklepu, bez błędu w Schedulerze). Teraz bierzemy realne `src` z zachowaniem rozszerzenia (preferuj `fotob`, fallback z `fotom/fotos`; dodatkowe z `foto_add`).
- **Fix: media_type obrazu do Claude** — `brain.ts` wysyłał wizję zawsze jako `image/jpeg`; PNG powodował 400 z Anthropic. Wykrywamy typ z bajtów (magic bytes: png/jpeg/gif/webp).
- Potwierdzone na żywo: dodane 5 nowości (m.in. „Magnes Warszawa z zawieszką", poliresynowe) + mail powiadomienia.

## 1.0.1 — 2026-08-06
- **EAN scrapowany i czyszczony** — bady podaje EAN ze spacjami („590 17208 2152 2"); `scrape.ts` czyści do samych cyfr (`5901720821522`), dzięki czemu `POST /products` ustawia `ean` poprawnie. (Produkty z ery browsera nie miały EAN — panel.ts go nie wpisywał.)
- **Opisy z większym polotem** — prompt `writeListing` w `brain.ts` podkręcony: dowcip, gra słów, hook w pierwszym zdaniu, żartobliwe punkty — przy zachowaniu struktury `<p>`+`<ul>` i SEO (bez emoji/wykrzykników na siłę).

## 1.0.0 — 2026-08-06
- **Rdzeń gotowy.** Agent w pełni działa produkcyjnie: scrape bady.pl (headless) → wykluczenia →
  dedup (API, dokładny) → Claude (opis + opisy zdjęć + kategoria) → `POST /products` (nieaktywny) →
  `POST /product-images` (base64 + opisy SEO/dostępność) → **e-mail „co dodałem"**. Nocne zadanie
  `BadyAgent-Nightly` (Task Scheduler, 03:00). Zero 2FA/CDP/SPA/selektorów.
- **Powiadomienia e-mail (SMTP)** — nowy `src/notify.ts` (nodemailer, STARTTLS+login, wzorzec z JD-PIM;
  nigdy nie wywala runu). `index.ts` wysyła podsumowanie (tekst + HTML z linkami do edycji) **tylko gdy
  coś dodano**. `npm run test-mail` do testu. Konfiguracja w `.env`: `MAIL_ENABLED`, `SMTP_*`, `MAIL_TO`
  (poświadczenia współdzielone z PIM — konto stany-wapro@bady.pl). Potwierdzone: mail dochodzi.
- `.env.example` uzupełniony o wszystkie realne zmienne (Shoper API, wykluczenia, SMTP); sekcja LEGACY oddzielona.

## 0.3.1 — 2026-08-06
- **Kategorie dopasowane do REALNYCH nazw sklepu** (z `GET /categories`, 52 kat.) — `CATEGORY_MAP` (wartości = dokładne nazwy: Magnesy, Szkło/Ceramika, Kule Śniegowe, Statuetki, Dzwonki, Długopisy, Smycze, Pluszaki, Ręczniki, Łyżeczki pamiątkowe, Naparstki, Zapalniczki, Flagi, Aniołki, Naklejki, Monety, Zegary, Pocztówki, Naszywki, Koszulki, Torby, Breloki, Przypinki) i `SHOP_CATEGORIES` (tylko istniejące, jednoznaczne kategorie główne). „Kubki"/„Papiernicze" usunięte (nie istnieją). Zweryfikowane: wszystkie 24 nazwy mapują się na id (zero fallbacku).
- **Wykluczenie „personalizowany"** — produkty bady z tą frazą w nazwie NIE trafiają do sklepu (półprodukt do znakowania, nie towar gotowy). Konfigurowalne: `EXCLUDE_NAME_CONTAINS` (lista po przecinku, domyślnie `personalizowan`). Egzekwowane w `index.ts` zaraz po scrape.

## 0.3.0 — 2026-08-06
- **PIVOT: „ręce" po stronie sklepu przez Shoper REST API** zamiast klikania panelu. Determinizm, koniec z SPA/2FA/CDP/selektorami. `scrape.ts` i `brain.ts` bez zmian; `panel.ts`/`browser.ts` zostają jako legacy/referencja.
- Nowy `src/shoper.ts`: auth Bearer (token z `.env`, fallback login+hasło → `/webapi/rest/auth`), retry/backoff (429/5xx/sieć), `testConnection`, `productExists`, `resolveCategoryId`, `createProduct`, `addImages`, `deleteProduct`.
- **Dedup dokładny:** `GET /products?filters={"stock.code":"<kod>"}` — trafia w jeden produkt o dokładnym kodzie (zero over-matchu wariantów) i od razu daje `product_id`.
- **Tworzenie NIEAKTYWNE:** `POST /products` z `translations.pl_PL.active=0` (aktywność produktu jest w translacji; `stock.active` bazowego nie da się wyłączyć — komunikat API). Producent stały `producer_id=1`.
- **Zdjęcia + opisy:** `POST /product-images` z `content`=base64 (z `downloadImages`), `translations.pl_PL.name`=Opis (SEO)/alt, `description`=Opis (dostępność).
- **Kategorie:** mapa nazwa→id z `GET /categories` (cache). Gdy mapowanie nie trafi (np. „Kubki" nie istnieje w sklepie) → **fallback „Pozostałe"** (API wymaga `category_id`) + ostrzeżenie; produkt i tak nieaktywny.
- `index.ts` przełączony na API; przeglądarka (headless, bez profilu/2FA) już tylko do scrapingu publicznego bady.pl. **Nocne zadanie nie wymaga okna CDP.**
- Konfiguracja w `.env`: `SHOPER_API_BASE_URL`, `SHOPER_API_TOKEN` (+ `SHOPER_API_CLIENT_ID`, `SHOPER_FALLBACK_CATEGORY`, `SHOPER_PRODUCER_ID`). Token = ten sam co PIM (scope: read+create+update; **brak delete**).
- Uwaga: kategoria „Kubki" nie istnieje w sklepie — do poprawienia mapowanie w `config.ts` albo utworzyć kategorię.

## 0.2.1 — 2026-08-06
- **Kod produktu: dopełnianie bazy numeru zerami do 4 cyfr** — sklep zapisuje 3-cyfrowe numery bady z zerem z przodu (bady `122-03` → `BD 0122-03`). Nowy `productCode()` w `config.ts` używany w dedupie i przy wpisie `#code` — naprawia fałszywe „nowe" i duplikaty wariantów (kieliszki).
- **Izolacja błędów per produkt** — cała obróbka jednego produktu w `try/catch`; wyjątek (np. combo kategorii „Kubki") loguje się i przechodzi do następnego, zamiast ubijać cały nocny run.
- `WINDOWS-VPS-SETUP.md` zaktualizowany o model **CDP** (`npm run browser`, sesja interaktywna, zależność nocnego zadania od otwartego okna).
- Znane/do zrobienia: combo kategorii „Kubki" (nie klika opcji); **docelowo migracja „rąk" na Shoper REST API** (klikanie panelu jest łamliwe) — `brain.ts`/`scrape.ts` bez zmian.

## 0.2.0 — 2026-08-06
- **Pełny przebieg E2E działa** — produkt dodawany jako nieaktywny **wraz z opisami zdjęć** (SEO + dostępność). Potwierdzone na żywym panelu (m.in. ID 5382, 5383).
- **Sesja / logowanie (2FA):** `storageState`/cookies NIE działają (sesja Shopera to cookie sesyjne, którego Playwright nie utrwala między procesami, + 2FA). Rozwiązanie: **trwałe okno przeglądarki po CDP**.
  - `npm run browser` (`src/browser.ts`) — startuje JEDNO okno z trwałym profilem `.auth-profile` i portem debug (9222); logujesz się raz (z 2FA) i zostawiasz otwarte.
  - `src/index.ts` podłącza się przez `chromium.connectOverCDP` i NIE zamyka okna → sesja żyje, brak powtórnego 2FA.
- **Deduplikacja (reguła 2)** przepisana na pewny **in-page `fetch`** do `POST /stock/table?_search=<kod>` (liczba wierszy `checkbox_stock_` > 0 ⇒ istnieje). Wcześniejsze podejścia przez DOM/`getByText` dawały fałszywe pozytywy (SPA echo frazy) i były wyścigowe. `#filter_search` szuka po nazwie/ID/kodzie.
- **Combosy Producent/Kategoria** (`a-dropdown a-select`): wrappery mają NIESPÓJNE id (Kategoria `#category`, Producent `#producer-container`) — celujemy w `.a-dropdown` zawierający `input#<id>`; wzorzec: toggler → „Szukaj" → opcja o dokładnym tekscie.
- **Opisy zdjęć w galerii** (`fillGalleryDescriptions`): edycja produktu ma lewe menu (`li.sidemenu__link`) z sekcjami `tab-page` ukrytymi `display:none` — trzeba kliknąć zakładkę „Galeria". Komórki to Shoper `td.inline-edit[data-label="Opis (SEO)"|"Opis (dostępność)"]` (klik → textarea → commit przez blur). Deep-link do `/products/edit/id/<ID>` ODBIJA na listę → wchodzimy przez filtr listy + klik linku (router SPA).
- **Odczyt ID nowego produktu**: z listy po filtrze kodu bierzemy **max ID** (świeżo dodany), bo filtr over-matchuje warianty, a wiersz nie pokazuje kodu.
- **Fix tsx/esbuild `__name`**: `page.addInitScript` wstrzykuje `globalThis.__name` (nazwane funkcje w `page.evaluate` były owijane w nieistniejący `__name`).
- Skrypty: dodane `npm run browser`; `.gitignore` chroni `.auth-profile/` i `auth.json`.

## 0.1.1 — 2026-08-05
- **Prawdziwe selektory panelu Shopera** (odczytane na żywo) zamiast zgadywanych:
  - logowanie: `input[name=login]`, `input[name=password]`, `button[type=submit]` (form → `/admin/auth/login`);
  - pola formularza po stabilnych `id`: `#name`, `#code`, `#producer`, `#active` (checkbox), `#weight`, `#price`, `#category`, `#in_stock`;
  - opisy przez **API TinyMCE** (`tinymce.get('tinymce-content'|'tinymce-short-content').setContent(html); .save()`) — koniec z klikaniem „wyłącz edytor";
  - upload: `input[type=file]` (setInputFiles, także dla wielu zdjęć); zapis: przyciski po tekście „Zapisz i wróć do listy" / „Zapisz".
- Krok opisów zdjęć w galerii (Opis SEO + Opis dostępność) przeniesiony na **best-effort** (try/catch) — ewentualny problem nie przerywa dodania produktu.
- Gotowe do VPS (Windows Server): `run.bat`, instrukcja `WINDOWS-VPS-SETUP.md`, harmonogram przez Task Scheduler.
- Przeniesienie pracy na **VPS + Claude Code**.
- **Do potwierdzenia na żywo:** rozwijane **Producent** i **Kategoria** (wyszukiwarka), oraz selektory inline w galerii.

## 0.1.0 — 2026-08-04
- Szkielet agenta: **TypeScript + Playwright** (ręce) + **Claude API** (mózg). Orkiestrator w `src/index.ts`.
- Reguły zaszyte w `src/config.ts`: tylko kategoria Nowości; deduplikacja; kod `BD <nr artykułu>`; producent „Pamiątki z Polski"; wszystkie zdjęcia; opis marketingowy `<p>`+`<ul>` pod SEO/humor; produkt nieaktywny; cena = placeholder (uzupełniana ręcznie).
- Mózg (`src/brain.ts`): opis sprzedażowy, opisy zdjęć (wizja), mapowanie kategorii.
- PoC „klikany" (Claude in Chrome) przeszedł 2× end-to-end (produkty ID 5380, 5381 w panelu).
