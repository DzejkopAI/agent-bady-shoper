// ─────────────────────────────────────────────────────────────
//  ZRZUT DANYCH Z bady.pl DO PLIKÓW — dla Galaxy/PIM (Mercury).
//
//  Po co: bady.pl nie ma API, ale ma SITEMAPĘ produktów i deterministyczny DOM.
//  PIM (Python) nie umie i nie musi tego czytać — cała wiedza o stronie i o WAF
//  siedzi tutaj. Ten tryb NIE dotyka Shopera ani Claude'a: scrapuje i zapisuje na
//  dysk, a PIM zaciąga gotowe pliki (`narzedzia/z_bady_pl.py`).
//
//  UWAGA: bady ma WAF wrażliwy na serie zapytań — chodzimy PRZEGLĄDARKĄ, jedna
//  sesja, mała równoległość, odstępy. Nigdy gołym fetch (reguła z backfill.ts).
//
//  SKĄD ADRESY (ważne — sprawdzone sondą 2026-09-10):
//   • `--sitemapa`  https://www.bady.pl/pl/sitemap/product.xml → ~13 900 adresów.
//     To jedyna pełna enumeracja asortymentu. Adresy siedzą pod ścieżkami kategorii
//     (/breloki/…, /produkt/…, /nowosci/…), więc kategorii z adresu NIE zgadujemy.
//   • `--nowosci`   kategoria Nowości (ok. 20 pozycji) — do codziennego dobierania.
//   • `--in plik`   JSONL z gotowymi adresami {"url":"…"} albo (ZAWODNE, patrz niżej)
//     „kod;nazwa" — wtedy adres budujemy ze slugu nazwy.
//  Slug NIE jest pochodną nazwy produktu: „Kawa ziarnista Specialty 300g - Słodka
//  Syrenka" leży pod /nowosci/kawa-ziarnista-specialty-slodka-syrenka.html, a część
//  stron ma jeszcze nieodgadywalny prefiks liczbowy (22836-…). Dlatego domyślną
//  drogą jest sitemapa, a kod produktu bierzemy ZE STRONY („Nr artykułu"), nie z adresu.
//
//  Wynik (--out): dane.jsonl (rekord na produkt), img/<kod>/<nn>.<ext>, raport.csv
//
//    npx tsx src/dump.ts --nowosci  --out C:\APP-JD\cache\JD-PIM\bady_pl
//    npx tsx src/dump.ts --sitemapa --out C:\APP-JD\cache\JD-PIM\bady_pl --sample 50
//    npx tsx src/dump.ts --sitemapa --out C:\APP-JD\cache\JD-PIM\bady_pl --conc 3 --delay 400
//
//  Przebieg jest WZNAWIALNY: adresy domknięte w dane.jsonl są pomijane (błędy sieci
//  ponawiane), więc pełny katalog można robić na raty. `--od-nowa` czyści wynik.
// ─────────────────────────────────────────────────────────────
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { CFG } from "./config.js";
import { getNowosciUrls } from "./scrape.js";

const argStr = (k: string, d = "") => { const i = process.argv.indexOf(k); return i >= 0 ? String(process.argv[i + 1]) : d; };
const argNum = (k: string, d: number) => { const i = process.argv.indexOf(k); return i >= 0 ? Number(process.argv[i + 1]) : d; };
const has = (k: string) => process.argv.includes(k);

const IN = argStr("--in");
const OUT = argStr("--out", "C:/APP-JD/cache/JD-PIM/bady_pl");
const CONC = Math.max(1, argNum("--conc", 3));   // łagodnie — WAF
const DELAY = argNum("--delay", 250);            // ms po każdym produkcie
const SAMPLE = argNum("--sample", 0);            // 0 = wszystko
const NOWOSCI = has("--nowosci");
const SITEMAPA = has("--sitemapa");
const OD_NOWA = has("--od-nowa");
const SITEMAP_URL = "https://www.bady.pl/pl/sitemap/product.xml";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cell = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;

// Slug jak w backfill.ts (ł→l PRZED normalize, bo NFD nie rozkłada ł).
const slug = (s: string) =>
  s.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");

type Wpis = { url: string; kod?: string; nazwa?: string };

type Rekord = {
  kod: string;                          // „Nr artykułu" ze strony = klucz do products.nr_subiekt
  url: string;
  status: string;                       // ok | brak zdjęć | brak kodu | inny artykuł: X | http NNN | err: …
  nazwa?: string;
  ean?: string;
  rozmiar?: string;
  tworzywo?: string;
  opakowanie?: string;
  opis_html?: string;                   // gotowy HTML z bady (<p>…</p>) — wprost do products.opis
  dane_techniczne?: Record<string, string>;
  zdjecia?: { plik: string; src: string }[];
};

// Statusy, po których nie ma sensu wracać na tę stronę przy wznowieniu.
const DOMKNIETY = (s: string) => /^(ok|brak zdjęć|brak kodu|inny artykuł|http 40|http 30)/.test(s);

function czytajWsad(sciezka: string): Wpis[] {
  const out: Wpis[] = [];
  for (const linia of readFileSync(sciezka, "utf8").replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const l = linia.trim();
    if (!l) continue;
    if (l.startsWith("{")) {
      try {
        const o = JSON.parse(l);
        if (o.url) out.push({ url: String(o.url), kod: o.kod ? String(o.kod) : undefined });
        else if (o.kod && o.nazwa) out.push({ url: `https://www.bady.pl/produkt/${slug(String(o.nazwa))}.html`, kod: String(o.kod), nazwa: String(o.nazwa) });
      } catch { /* pomiń wiersz */ }
      continue;
    }
    if (/^https?:\/\//i.test(l)) { out.push({ url: l }); continue; }
    const c = l.split(";");
    if (c.length < 2 || /^kod$/i.test(c[0].trim())) continue;
    const kod = c[0].trim(), nazwa = c.slice(1).join(";").trim();
    out.push({ url: `https://www.bady.pl/produkt/${slug(nazwa)}.html`, kod, nazwa });
  }
  return out;
}

// ── ODCZYT STRONY PRODUKTU ────────────────────────────────────
// Selektory ustalone sondą na żywo (2026-09-10), nie zgadywane:
//   h1.productCardMain__name                     nazwa
//   div.productParam--symbol / --ean / --par1 / --par2   „Etykieta: wartość"
//   div.productDesc__desc                        opis jako gotowy HTML
//   div.systemTable__row--body + td--name/--value  „Dane techniczne" (waga [g], Miasto, Kolor…)
// Wcześniejszy `scrape.ts` czyta te dwa ostatnie bloki regexem po całym <main>
// (ma tam TODO) i zwracał puste opis/dane techniczne — dlatego tu jest własny odczyt.
async function odczytaj(page: Page) {
  return page.evaluate(() => {
    const txt = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
    const poDwukropku = (sel: string) => {
      const t = txt(document.querySelector(sel));
      const i = t.indexOf(":");
      return i >= 0 ? t.slice(i + 1).trim() : t;
    };

    const nazwa = txt(document.querySelector("h1.productCardMain__name")) || txt(document.querySelector("h1"));
    const articleNo = poDwukropku("div.productParam--symbol");
    // EAN na bady bywa ze spacjami („590 17208 2152 2") — zostawiamy same cyfry.
    const ean = poDwukropku("div.productParam--ean").replace(/[^0-9]/g, "");
    const opakowanie = poDwukropku("div.productParam--par1");
    const rozmiarParam = poDwukropku("div.productParam--par2");

    const opisEl = document.querySelector("div.productDesc__desc");
    const opis_html = opisEl ? (opisEl as HTMLElement).innerHTML.replace(/\s+/g, " ").trim() : "";

    const dane: Record<string, string> = {};
    document.querySelectorAll("div.systemTable__row--body").forEach((r) => {
      const k = txt(r.querySelector("div.systemTable__td--name"));
      const v = txt(r.querySelector("div.systemTable__td--value"));
      if (k) dane[k] = v;
    });

    // Zdjęcia: realne src z <img>, zachowując PRAWDZIWE rozszerzenie (bady ma .jpg i .png).
    const base = "https://www.bady.pl/files";
    const raw = Array.from(document.querySelectorAll("img"))
      .map((i) => (i as HTMLImageElement).src.split("?")[0])
      .filter((s) => /\/files\/(foto[sbm]|foto_add[a-z_]*)\//i.test(s));
    const imageUrls: string[] = [];
    let main = raw.find((s) => /\/fotob\/product-\d+\.\w+$/i.test(s));
    if (!main) {
      const alt = raw.find((s) => /\/foto[ms]\/product-\d+\.\w+$/i.test(s));
      if (alt) main = alt.replace(/\/foto[ms]\//i, "/fotob/");
    }
    if (main) imageUrls.push(main);
    const adds = new Set<string>();
    for (const s of raw) {
      const m = s.match(/foto_add-(\d+)\.(\w+)/i);
      if (m) adds.add(`${base}/foto_add_big/foto_add-${m[1]}.${m[2]}`);
    }
    imageUrls.push(...adds);

    // „Rozmiar" jest i w parametrach, i w danych technicznych — parametr ma pełniejszą postać
    // („20 x 21 cm, 300g" vs „20 x 21 cm”), więc jego bierzemy pierwszy.
    return {
      nazwa, articleNo, ean, opakowanie,
      rozmiar: rozmiarParam || dane["Rozmiar"] || "",
      tworzywo: dane["Tworzywo"] || dane["Materiał"] || "",
      opis_html, dane, imageUrls,
    };
  });
}

async function zapiszZdjecia(page: Page, kod: string, urls: string[]) {
  const folder = join(OUT, "img", kod.replace(/[^A-Za-z0-9_.-]/g, "_"));
  mkdirSync(folder, { recursive: true });
  const out: { plik: string; src: string }[] = [];
  let i = 1;
  for (const src of urls) {
    let resp;
    try { resp = await page.request.get(src); } catch { continue; }
    if (!resp.ok()) continue;
    const ext = (src.match(/\.(\w{3,4})$/)?.[1] ?? "jpg").toLowerCase();
    const plik = `${String(i).padStart(2, "0")}.${ext}`;
    writeFileSync(join(folder, plik), Buffer.from(await resp.body()));
    out.push({ plik, src });
    i++;
  }
  return out;
}

async function main() {
  if (!IN && !NOWOSCI && !SITEMAPA) {
    console.error("Podaj --sitemapa (cały asortyment), --nowosci (nowości) albo --in <plik z adresami>.");
    process.exit(2);
  }
  mkdirSync(OUT, { recursive: true });
  const plikDane = join(OUT, "dane.jsonl");
  if (OD_NOWA && existsSync(plikDane)) writeFileSync(plikDane, "");

  // wznawianie po ADRESIE (kod znamy dopiero po wejściu na stronę)
  const domkniete = new Set<string>();
  if (existsSync(plikDane)) {
    for (const l of readFileSync(plikDane, "utf8").split(/\r?\n/)) {
      if (!l.trim()) continue;
      try { const o = JSON.parse(l); if (o.url && DOMKNIETY(String(o.status || ""))) domkniete.add(String(o.url)); } catch { /* ignoruj */ }
    }
  }

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ userAgent: UA, locale: "pl-PL" });
  await ctx.addInitScript("globalThis.__name = globalThis.__name || ((fn) => fn);");
  const pages = await Promise.all(Array.from({ length: CONC }, () => ctx.newPage()));

  let wpisy: Wpis[] = [];
  if (SITEMAPA) {
    const r = await pages[0].request.get(SITEMAP_URL);
    if (!r.ok()) { console.error(`Sitemapa ${SITEMAP_URL} → ${r.status()}`); await browser.close(); process.exit(1); }
    const xml = await r.text();
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
    console.log(`Sitemapa produktów: ${locs.length} adresów`);
    wpisy = locs.map((u) => ({ url: u }));
  } else if (NOWOSCI) {
    const urls = await getNowosciUrls(pages[0], CFG.nowosciUrl);
    console.log(`Nowości na bady.pl: ${urls.length}`);
    wpisy = urls.map((u) => ({ url: u }));
  } else {
    wpisy = czytajWsad(IN);
    console.log(`Wsad: ${wpisy.length} pozycji`);
  }
  if (domkniete.size) {
    const przed = wpisy.length;
    wpisy = wpisy.filter((w) => !domkniete.has(w.url));
    console.log(`Pomijam ${przed - wpisy.length} adresów już domkniętych w dane.jsonl`);
  }
  if (SAMPLE > 0) wpisy = wpisy.slice(0, SAMPLE);
  console.log(`Do zrobienia: ${wpisy.length} (conc=${CONC}, delay=${DELAY}ms)`);
  if (!wpisy.length) { await browser.close(); return; }

  const rekordy: Rekord[] = [];
  let done = 0, ok = 0, zdjRazem = 0, zOpisem = 0;

  const zrob = async (w: Wpis, pg: Page) => {
    const rek: Rekord = { kod: w.kod ?? "", url: w.url, status: "" };
    try {
      let resp = null;
      for (let a = 0; a < 2 && !resp; a++) {
        try { resp = await pg.goto(w.url, { waitUntil: "domcontentloaded", timeout: 30000 }); }
        catch (e) { if (a === 1) throw e; await sleep(1500); }
      }
      const st = resp?.status() ?? 0;
      if (st !== 200) {
        rek.status = `http ${st}`;
      } else {
        const d = await odczytaj(pg);
        if (!d.articleNo) {
          // strona bez „Nr artykułu" (zestaw, strona informacyjna) — nie ma czym trafić w PIM
          rek.status = "brak kodu"; rek.nazwa = d.nazwa;
        } else if (w.kod && d.articleNo !== w.kod) {
          // adres z --in mógł trafić w cudzą stronę (slug ≠ nazwa) — nie zapisujemy danych
          rek.status = `inny artykuł: ${d.articleNo}`;
        } else {
          rek.kod = d.articleNo;
          rek.nazwa = d.nazwa; rek.ean = d.ean; rek.rozmiar = d.rozmiar;
          rek.tworzywo = d.tworzywo; rek.opakowanie = d.opakowanie;
          rek.opis_html = d.opis_html; rek.dane_techniczne = d.dane;
          rek.zdjecia = await zapiszZdjecia(pg, rek.kod, d.imageUrls);
          rek.status = rek.zdjecia.length ? "ok" : "brak zdjęć";
          if (rek.status === "ok") { ok++; zdjRazem += rek.zdjecia.length; }
          if (d.opis_html) zOpisem++;
        }
      }
    } catch (e) {
      rek.status = "err: " + (e as Error).message.slice(0, 60);
    }
    rekordy.push(rek);
    appendFileSync(plikDane, JSON.stringify(rek) + "\n", "utf8");
    if (++done % 25 === 0) console.log(`  …${done}/${wpisy.length}  ok:${ok}  zdjęć:${zdjRazem}  z opisem:${zOpisem}`);
  };

  let i = 0;
  await Promise.all(pages.map(async (pg) => {
    while (i < wpisy.length) { const k = i++; await zrob(wpisy[k], pg); await sleep(DELAY); }
  }));
  await browser.close();

  const naglowek = ["Kod", "NazwaBady", "EAN", "Rozmiar", "Zdjec", "MaOpis", "Status", "URL"];
  writeFileSync(join(OUT, "raport.csv"), "\uFEFF" + naglowek.map(cell).join(",") + "\n" +
    rekordy.map((r) => [r.kod, r.nazwa ?? "", r.ean ?? "", r.rozmiar ?? "", r.zdjecia?.length ?? 0,
      r.opis_html ? "TAK" : "", r.status, r.url].map(cell).join(",")).join("\n"), "utf8");

  const licz: Record<string, number> = {};
  for (const r of rekordy) { const k = r.status.replace(/^(inny artykuł|err|http).*/, "$1…"); licz[k] = (licz[k] ?? 0) + 1; }
  console.log("\n=== RAPORT ===");
  for (const [k, n] of Object.entries(licz).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(18)} ${n}`);
  console.log(`  zdjęć zapisanych: ${zdjRazem}, stron z opisem: ${zOpisem}`);
  console.log(`\nDane:    ${plikDane}`);
  console.log(`Zdjęcia: ${join(OUT, "img")}`);
  console.log(`Raport:  ${join(OUT, "raport.csv")}`);
  console.log(`\nDalej w PIM: python narzedzia/z_bady_pl.py --dane "${OUT}" --raport bady_pl.xlsx`);
}

main().then(() => process.exit(0)).catch((e) => { console.error("BLAD:", (e as Error).message); process.exit(1); });
