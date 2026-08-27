// ─────────────────────────────────────────────────────────────
//  Raport do Pulpitu agentów (JD-21) — POST /api/przebieg po każdym
//  uruchomieniu (blok finally w index.ts). Wzorzec z notify.ts:
//  NIGDY nie podnosi wyjątku — awaria raportowania nie może zepsuć
//  zakończonego runu agenta. Puste CFG.pulpit.url/token = po prostu
//  nic nie wysyła (nieskonfigurowane, nie błąd).
// ─────────────────────────────────────────────────────────────
import { CFG } from "./config.js";

export type WpisPulpitu = {
  tytul: string;
  opis?: string;
  link?: string;
  obraz?: string | null;
};

export async function raportujDoPulpitu(opts: {
  start: Date;
  status: "ok" | "blad";
  podsumowanie: string;
  liczby?: Record<string, number>;
  wpisy?: WpisPulpitu[];
}): Promise<{ ok: boolean; info: string }> {
  const { url, token } = CFG.pulpit;
  if (!url || !token) return { ok: false, info: "pulpit: nieskonfigurowany (PULPIT_URL/PULPIT_TOKEN)" };
  try {
    const koniec = new Date();
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Token": token },
      body: JSON.stringify({
        agent: "nowosci",
        start: opts.start.toISOString(),
        koniec: koniec.toISOString(),
        status: opts.status,
        kod: opts.status === "ok" ? 0 : 1,
        podsumowanie: opts.podsumowanie,
        liczby: opts.liczby ?? null,
        wpisy: opts.wpisy ?? null,
        link: null,
      }),
    });
    if (!res.ok) return { ok: false, info: `pulpit: HTTP ${res.status}` };
    return { ok: true, info: "pulpit: wysłano" };
  } catch (e) {
    return { ok: false, info: `pulpit błąd: ${(e as Error).message}` };
  }
}
