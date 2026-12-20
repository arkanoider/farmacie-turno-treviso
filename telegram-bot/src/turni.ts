// Weekend duty pharmacies: data format, "nearest to a comune", message text.
// Pure functions, no network: see test/bot.test.ts.

import { PROVINCES, type Comune } from "./comuni.ts";

// ---- Data format (docs/data/turni.json, written by the Rust scraper) ----

export interface Farmacia {
  name: string;
  /** Locality without padding and "TV", e.g. "LANZAGO DI SILEA". */
  locality: string;
  address: string;
  phone?: string | null;
  turno_note?: string | null;
  maps_url?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** "TV" or "BL" (missing in files written before Belluno was added). */
  province?: string;
  /** True when lat/lng are those of the comune, not of the pharmacy (Belluno). */
  approx_position?: boolean;
  /** "YYYY-MM-DD" */
  date: string;
}

export interface TurniData {
  generated_at: string;
  saturday: string; // "YYYY-MM-DD"
  sunday: string;
  farmacie: Farmacia[];
}

/** How many pharmacies to show for each comune and day. */
export const NEAREST = 3;
/** Telegram messages are limited to 4096 characters. */
const MAX_MESSAGE_LEN = 3900;

const SOURCES: Record<string, string> = {
  TV: `<a href="https://ordinefarmacistitreviso.it/per-il-cittadino/elenco-farmacie-e-turni">sito dell'Ordine dei Farmacisti di Treviso</a>`,
  BL: `<a href="https://turni.farmaciedelpiave.it/">calendario dei turni di Belluno</a>`,
};

// ---- Dates ----

const WEEKDAYS = ["domenica", "lunedì", "martedì", "mercoledì", "giovedì", "venerdì", "sabato"];
const MONTHS = [
  "gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno",
  "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre",
];

const asDate = (d: string) => new Date(`${d}T12:00:00Z`);

/** Today's date in Italy, "YYYY-MM-DD". */
export function todayInRome(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Rome" }).format(now);
}

export function addDays(date: string, days: number): string {
  const d = asDate(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * The Saturday of the weekend that matters today: today on Saturday,
 * yesterday on Sunday (the weekend is still on), the next one otherwise.
 */
export function currentWeekendSaturday(today: string): string {
  const wd = asDate(today).getUTCDay(); // 0 = Sunday, 6 = Saturday
  if (wd === 6) return today;
  if (wd === 0) return addDays(today, -1);
  return addDays(today, 6 - wd);
}

/** "sabato 19 e domenica 20 dicembre" (or "... 31 dicembre e domenica 1 gennaio"). */
export function weekendLabel(saturday: string, sunday: string): string {
  const s = asDate(saturday);
  const d = asDate(sunday);
  const sat = `${WEEKDAYS[s.getUTCDay()]} ${s.getUTCDate()}`;
  const sun = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return s.getUTCMonth() === d.getUTCMonth()
    ? `${sat} e ${sun}`
    : `${sat} ${MONTHS[s.getUTCMonth()]} e ${sun}`;
}

// ---- Text helpers ----

/** Escape text for Telegram's HTML parse mode. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Lower-case, no accents: for matching names. */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

const SMALL_WORDS = new Set([
  "di", "del", "della", "dei", "degli", "delle", "da", "al", "alla", "sul", "e", "in", "nel", "nella", "nelle", "nei",
]);

/**
 * "VIA POSTUMIA, 25" → "Via Postumia, 25"; "CASTION (BELLUNO)" → "Castion (Belluno)".
 * Text already in mixed case ("Via G. Marconi, 53") is kept as it is.
 */
export function titleCase(s: string): string {
  if (/\p{Ll}/u.test(s)) return s;
  return s
    .toLowerCase()
    .split(/(\s+)/)
    .map((w, i) => {
      if (i > 0 && SMALL_WORDS.has(w)) return w;
      // "CORTINA D'AMPEZZO" → "Cortina d'Ampezzo"
      if (i > 0 && /^d['’]\p{L}/u.test(w)) return w.slice(0, 2) + w.charAt(2).toUpperCase() + w.slice(3);
      // Roman numerals ("LARGO I MAGGIO", "VIA XX SETTEMBRE") stay upper-case.
      if (/^[ivxlc]+$/.test(w) && w.length <= 4 && i > 0) return w.toUpperCase();
      return w.replace(/^(\(?)(\p{L})/u, (_, p, c) => p + c.toUpperCase()).replace(/(['’])(\p{L})/gu, (_, a, c) => a + c.toUpperCase());
    })
    .join("");
}

/**
 * "LA FARMACIA E' DI TURNO DALLE ORE 08.45 PER 24 ORE (giorno e notte)"
 *   → "dalle 8:45 per 24 ore (giorno e notte)"
 * "LA FARMACIA E' DI TURNO DALLE ORE 8.45 FINO ALLE ORE 21.00" → "dalle 8:45 alle 21:00"
 */
export function shortHours(note: string): string {
  return note
    .toLowerCase()
    .replace(/^la farmacia e['’`]? di turno\s*/, "")
    .replace(/fino alle ore/g, "alle")
    .replace(/dalle ore/g, "dalle")
    .replace(/\b0?(\d{1,2})[.:](\d{2})\b/g, "$1:$2")
    .replace(/\s+/g, " ")
    .trim();
}

// ---- Nearest pharmacies ----

/** Distance in km between two points (haversine). */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLng = (lng2 - lng1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

function distanceTo(comune: Comune, f: Farmacia): number {
  if (typeof f.lat === "number" && typeof f.lng === "number") {
    return distanceKm(comune.lat, comune.lng, f.lat, f.lng);
  }
  // No coordinates: only usable if the locality names the comune.
  return normalize(f.locality).includes(normalize(comune.name)) ? 0 : Number.POSITIVE_INFINITY;
}

export interface Nearby {
  farmacia: Farmacia;
  km: number;
  /** Duty hours per day shown: saturday and/or sunday. */
  saturday?: string;
  sunday?: string;
}

/**
 * The NEAREST pharmacies on duty on each day of the weekend, merged:
 * the same pharmacy on both days appears once.
 */
export function nearestForComune(data: TurniData, comune: Comune): Nearby[] {
  const merged = new Map<string, Nearby>();
  for (const [day, key] of [[data.saturday, "saturday"], [data.sunday, "sunday"]] as const) {
    const nearest = data.farmacie
      .filter((f) => f.date === day)
      .map((f) => ({ f, km: distanceTo(comune, f) }))
      .filter((x) => Number.isFinite(x.km))
      .sort((a, b) => a.km - b.km)
      .slice(0, NEAREST);
    for (const { f, km } of nearest) {
      const id = `${f.name}|${f.address}`;
      const entry = merged.get(id) ?? { farmacia: f, km };
      entry[key] = f.turno_note ? shortHours(f.turno_note) : "";
      merged.set(id, entry);
    }
  }
  return [...merged.values()].sort((a, b) => a.km - b.km);
}

function formatKm(km: number, approx: boolean): string {
  // Approximate positions are those of the comune: say so, and round.
  if (approx) return km < 1 ? "nel comune" : `circa ${Math.round(km)} km`;
  if (km < 0.95) return "meno di 1 km";
  return `${km.toFixed(1).replace(".", ",")} km`;
}

function hoursLines(n: Nearby): string[] {
  const sat = n.saturday;
  const sun = n.sunday;
  if (sat !== undefined && sun !== undefined) {
    if (sat === sun) return [`🕒 sab e dom${sat ? `: ${esc(sat)}` : ""}`];
    return [`🕒 sab: ${esc(sat || "orario sul sito")}`, `🕒 dom: ${esc(sun || "orario sul sito")}`];
  }
  if (sat !== undefined) return [`🕒 solo sabato${sat ? `: ${esc(sat)}` : ""}`];
  return [`🕒 solo domenica${sun ? `: ${esc(sun ?? "")}` : ""}`];
}

function comuneSection(data: TurniData, comune: Comune): string {
  const nearby = nearestForComune(data, comune);
  let text = `\n📍 <b>${esc(comune.name)}</b>\n`;
  if (nearby.length === 0) return text + "Nessuna farmacia di turno trovata.\n";
  for (const n of nearby) {
    const f = n.farmacia;
    text += `\n<b>${esc(f.name)}</b> · ${formatKm(n.km, f.approx_position === true)}\n`;
    const where = [f.address, f.locality].filter(Boolean).map(titleCase).join(" – ");
    if (where) text += `${esc(where)}\n`;
    text += hoursLines(n).join("\n") + "\n";
    const contacts: string[] = [];
    if (f.phone) contacts.push(`☎️ ${esc(f.phone)}`);
    if (f.maps_url) contacts.push(`<a href="${esc(f.maps_url)}">🗺 Indicazioni</a>`);
    if (contacts.length) text += contacts.join(" · ") + "\n";
  }
  return text;
}

/**
 * The weekend message for a user's comuni. Returns one or more messages,
 * split between comuni if the text would be too long for Telegram.
 */
export function weekendMessages(data: TurniData, comuni: Comune[]): string[] {
  const header = `💊 <b>Farmacie di turno</b>\n📅 ${weekendLabel(data.saturday, data.sunday)}\n`;
  // Sources of the pharmacies shown (a comune near the border can get both).
  const shown = new Set(comuni.flatMap((c) => nearestForComune(data, c).map((n) => n.farmacia.province ?? "TV")));
  if (shown.size === 0) comuni.forEach((c) => shown.add(c.province));
  const sources = PROVINCES.filter((p) => shown.has(p.code)).map((p) => SOURCES[p.code]);
  const footer =
    `\n<i>Le ${NEAREST} farmacie di turno più vicine a ogni comune, ogni giorno. ` +
    `Verifica gli orari sul ${sources.join(" e sul ")}.</i>\n` +
    `Cambia comuni con /comuni`;

  const messages: string[] = [];
  let current = header;
  for (const comune of comuni) {
    const section = comuneSection(data, comune);
    if (current.length + section.length > MAX_MESSAGE_LEN && current !== header) {
      messages.push(current);
      current = "";
    }
    current += section;
  }
  if (current.length + footer.length > MAX_MESSAGE_LEN) {
    messages.push(current);
    current = "";
  }
  messages.push(current + footer);
  return messages;
}
