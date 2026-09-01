// ─────────────────────────────────────────────────────────────
//  ORKIESTRATOR — spina wszystko w pętlę.
//  Ręce: bady.pl = przeglądarka (publiczne, headless), Shoper = REST API.
//  Mózg (brain.*) = Claude. Przepływ deterministyczny.
// ─────────────────────────────────────────────────────────────
import { chromium } from "playwright";
import { CFG, productCode } from "./config.js";
import { getNowosciUrls, scrapeProduct, downloadImages } from "./scrape.js";
import { writeListing, writeImageTexts, mapCategory } from "./brain.js";
import { testConnection, productExists, createProduct, addImages } from "./shoper.js";
import { sendMail } from "./notify.js";
import { raportujDoPulpitu } from "./pulpit.js";

async function main() {
  const startCzas = new Date();
  // Wyniesione przed try (nie tylko added/addedItems) — blok finally (raport
  // do pulpitu) musi je widzieć niezależnie od tego, gdzie/czy try wyjątkuje.
  let added = 0;
  let nowosciCount = 0;
  let bledyPominiete = 0;
  let liczNiekompletne = 0;
  let liczWykluczone = 0;
  let liczWSklepie = 0;
  let liczBrakZdjec = 0;
  let liczLimit = 0;
  let statusPulpitu: "ok" | "blad" = "ok";
  const addedItems: { code: string; name: string; id: string; category: string; obraz: string | null }[] = [];
  // Dlaczego 17 z 20 nie trafilo do sklepu - widzialne dotad tylko w logu
  // (konsola/mail), nie na pulpicie. Wlasciciel pytal wprost "czy to na
  // pewno tylko personalizowane" - ta lista + liczby per powod odpowiadaja
  // na to bez zagladania w log serwera.
  const pominieteItems: { nazwa: string; powod: string; url: string }[] = [];

  // Shoper — sprawdź API zanim ruszymy scraping (szybki fail przy złym tokenie).
  if (!CFG.apiBaseUrl || (!CFG.apiToken && !(CFG.apiLogin && CFG.apiPassword))) {
    console.error("✗ Brak konfiguracji Shoper API — uzupełnij w .env: SHOPER_API_BASE_URL i SHOPER_API_TOKEN.");
    process.exit(1);
  }
  console.log("Shoper API:", await testConnection());

  // bady.pl to publiczny sklep — zwykła przeglądarka headless, bez profilu/2FA/CDP.
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newContext().then((c) => c.newPage());
  // Shim tsx/esbuild: nazwane funkcje w page.evaluate są owijane w __name.
  await page.addInitScript("globalThis.__name = globalThis.__name || ((fn) => fn);");

  try {
    const urls = await getNowosciUrls(page, CFG.nowosciUrl);
    nowosciCount = urls.length;
    console.log(`Nowości na bady.pl: ${urls.length}`);

    for (const [i, url] of urls.entries()) {
      // MAX_PRODUCTS to celowy limit na przebieg (throttle nowych,
      // NIEAKTYWNYCH produktow do recznej weryfikacji) - ale pozostale
      // URL-e w ogole nie byly sprawdzane (nie wiadomo, czy to duplikaty
      // czy realne nowosci), wiec licz je i zglos na pulpit osobno, zamiast
      // po cichu je gubic (wlasciciel pytal wprost "co z pozostalymi?").
      if (added >= CFG.maxProducts) {
        const pozostale = urls.slice(i);
        liczLimit = pozostale.length;
        console.log(`↷ limit MAX_PRODUCTS (${CFG.maxProducts}) osiągnięty — ${pozostale.length} pozostałych nowości nie sprawdzonych w tym przebiegu`);
        for (const pozostalyUrl of pozostale) {
          pominieteItems.push({ nazwa: pozostalyUrl, powod: `limit MAX_PRODUCTS (${CFG.maxProducts}) — nie sprawdzone w tym przebiegu`, url: pozostalyUrl });
        }
        break;
      }

      // Izolacja per produkt — błąd jednego nie ubija całego nocnego runu.
      try {
        // 1) SCRAPE bady.pl (przeglądarka)
        const product = await scrapeProduct(page, url);
        if (!product.name || !product.articleNo) {
          liczNiekompletne++;
          pominieteItems.push({ nazwa: url, powod: "dane niekompletne (scrape)", url });
          continue;
        }

        // 1b) WYKLUCZENIA — np. „personalizowany" (półprodukt do znakowania).
        const lname = product.name.toLowerCase();
        const hit = CFG.excludeNameContains.find((x) => lname.includes(x));
        if (hit) {
          console.log(`↷ pomijam (wykluczone „${hit}"): ${product.name}`);
          liczWykluczone++;
          pominieteItems.push({ nazwa: product.name, powod: `wykluczone („${hit}")`, url });
          continue;
        }

        // 2) DEDUP (reguła 2) — po kodzie `BD <nr>` (padding), przez API (dokładnie).
        const code = productCode(product.articleNo);
        if (await productExists(code)) {
          console.log(`↷ pomijam (jest w sklepie): ${code} — ${product.name}`);
          liczWSklepie++;
          pominieteItems.push({ nazwa: `${code} — ${product.name}`, powod: "już w sklepie", url });
          continue;
        }

        // 3) ZDJĘCIA — pobierz wszystkie (reguła 5)
        const images = await downloadImages(page, product);
        if (images.length === 0) {
          console.log(`↷ pomijam (brak zdjęć): ${product.name}`);
          liczBrakZdjec++;
          pominieteItems.push({ nazwa: product.name, powod: "brak zdjęć na bady.pl", url });
          continue;
        }

        // 4) MÓZG (Claude): opis, opisy zdjęć, kategoria
        const copy = await writeListing(product);
        const imageCopies = await writeImageTexts(product, images);
        const category = await mapCategory(product);

        // 5) UTWÓRZ w Shoperze jako NIEAKTYWNY (reguły 3,4,7,8,9) — API
        const id = await createProduct(product, copy, category);
        console.log(`✓ utworzono ID ${id}: ${product.name}  [${category}]`);
        const wpisAdded: (typeof addedItems)[number] = { code, name: product.name, id, category, obraz: null };
        addedItems.push(wpisAdded);

        // 6) ZDJĘCIA + OPISY (SEO=name, dostępność=description) — API
        try {
          const { ok: n, mainImageUrl } = await addImages(id, images, imageCopies);
          wpisAdded.obraz = mainImageUrl;
          console.log(`  ✓ ${n} zdjęć z opisami dodane`);
        } catch (e) {
          console.warn(`  ! zdjęcia pominięte (${(e as Error).message}) — produkt i tak utworzony`);
        }

        added++;
      } catch (e) {
        bledyPominiete++;
        const komunikat = (e as Error).message.split("\n")[0];
        console.error(`✗ pominięto produkt (${url}): ${komunikat}`);
        pominieteItems.push({ nazwa: url, powod: `błąd: ${komunikat}`, url });
        continue;
      }
    }

    console.log(`\nGotowe. Dodano ${added} produktów (nieaktywnych, do weryfikacji).`);

    // Powiadomienie e-mail — tylko gdy COŚ dodano (na życzenie: „mail jak coś doda").
    if (addedItems.length) {
      const linia = (p: (typeof addedItems)[number]) =>
        `• ${p.code} — ${p.name} [${p.category}] (ID ${p.id})`;
      const lista = addedItems.map(linia).join("\n");
      const url = (p: (typeof addedItems)[number]) =>
        `${CFG.apiBaseUrl}/admin/products/edit/id/${p.id}`;
      const html =
        `<p>Dodano <b>${addedItems.length}</b> produktów (nieaktywne, do weryfikacji):</p><ul>` +
        addedItems.map((p) => `<li><a href="${url(p)}">${p.code} — ${p.name}</a> [${p.category}] (ID ${p.id})</li>`).join("") +
        `</ul><p style="color:#888">Agent BADY→Shoper</p>`;
      const res = await sendMail(
        `Agent BADY→Shoper: dodano ${addedItems.length} nowości`,
        `Dodano ${addedItems.length} produktów (nieaktywne, do weryfikacji):\n\n${lista}`,
        html
      );
      console.log(res.ok ? `✉ ${res.info}` : `! ${res.info}`);
    }
  } catch (e) {
    statusPulpitu = "blad";
    throw e; // zachowuje dotychczasowe zachowanie: main().catch() + exit(1)
  } finally {
    await browser.close();

    const razemPominiete = liczNiekompletne + liczWykluczone + liczWSklepie + liczBrakZdjec + liczLimit + bledyPominiete;
    const podsumowanie =
      statusPulpitu === "ok"
        ? `Dodano ${added} z ${nowosciCount} nowości${razemPominiete ? ` (pominięto ${razemPominiete})` : ""}`
        : `Przerwane błędem po dodaniu ${added} produktów`;

    // Dodane NAJPIERW (najważniejsze, trafiają tez do podgladu na 3 na
    // kaflu), pominiete PO nich - widoczne przez "Zobacz wszystkie". Limit
    // 25 lacznie, zeby nie wyslac nieograniczonego payloadu przy duzej
    // liczbie nowosci na bady.pl.
    const wpisyDodane = addedItems.map((p) => ({
      tytul: `${p.code} — ${p.name}`,
      opis: `✅ Dodano · ${p.category}`,
      link: `${CFG.apiBaseUrl}/admin/products/edit/id/${p.id}`,
      obraz: p.obraz,
    }));
    const wpisyPominiete = pominieteItems.map((p) => ({
      tytul: p.nazwa,
      opis: `⏭ Pominięto — ${p.powod}`,
      link: p.url,
    }));
    // Gdy nic nie dodano, "pominiete" to niemal zawsze te same pozycje co
    // wczoraj i przedwczoraj (juz w sklepie / wykluczone - stan trwaly, nie
    // zmieni sie sam bez zmiany na bady.pl) - powtarzanie tej samej listy
    // 15-20 produktow co noc nie daje nic nowego do przeczytania. Pokazuj
    // liste TYLKO gdy cos sie realnie zmienilo (dodano >=1) - w przeciwnym
    // razie pusto, samo podsumowanie "Dodano 0 z X" wystarcza (feedback:
    // "wyczyscic liste i dac pusta, czekac az na bady.pl cos sie pojawi").
    const wpisy = added > 0 ? [...wpisyDodane, ...wpisyPominiete].slice(0, 25) : [];

    const resPulpit = await raportujDoPulpitu({
      start: startCzas,
      status: statusPulpitu,
      podsumowanie,
      liczby: {
        nowosci_znalezione: nowosciCount,
        dodanych: added,
        pominiete_razem: razemPominiete,
        pominiete_wykluczone: liczWykluczone,
        pominiete_w_sklepie: liczWSklepie,
        pominiete_brak_zdjec: liczBrakZdjec,
        pominiete_niekompletne: liczNiekompletne,
        pominiete_limit: liczLimit,
        bledy_pominiete: bledyPominiete,
      },
      wpisy: wpisy.length ? wpisy : undefined,
    });
    console.log(resPulpit.ok ? `✓ ${resPulpit.info}` : `! ${resPulpit.info}`);
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error("Błąd agenta:", e);
    process.exit(1);
  });
