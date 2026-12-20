// Screens of the bot (text + buttons). Pure functions, no network.
//
// Buttons carry everything needed in their callback_data (max 64 bytes).
// A "place" in the lists is "" (choice of province), "<P>" (initials of
// province P, "TV" or "BL") or "<P>:<A>" (comuni of P starting with A):
//   "l" / "l:<place>"    → show that place (and the comuni chosen so far)
//   "t:<id>:<place>"     → add/remove comune <id>, then show the place again
//                          (empty place: after a text search, show the summary)
//   "done"               → confirmation
//   "now"                → send this weekend's pharmacies now
// Buttons sent before the province of Belluno was added have a bare letter
// as place ("l:S", "t:26081:S"): it means that letter in Treviso.

import { COMUNI, COMUNI_BY_ID, PROVINCES, type Comune, type Province } from "./comuni.ts";
import { esc, normalize } from "./turni.ts";

export interface Button {
  text: string;
  callback_data: string;
}

export interface Screen {
  text: string; // Telegram HTML
  keyboard: Button[][];
}

const button = (text: string, callback_data: string): Button => ({ text, callback_data });

/** Split a list of buttons into rows of `n`. */
function rows(buttons: Button[], n: number): Button[][] {
  const out: Button[][] = [];
  for (let i = 0; i < buttons.length; i += n) out.push(buttons.slice(i, i + n));
  return out;
}

const initial = (c: Comune) => normalize(c.name)[0].toUpperCase();

/** Chosen comuni, in alphabetical order, skipping unknown ids. */
export function chosenComuni(ids: string[]): Comune[] {
  return ids
    .map((id) => COMUNI_BY_ID.get(id))
    .filter((c): c is Comune => c !== undefined)
    .sort((a, b) => a.name.localeCompare(b.name, "it"));
}

function chosenLine(ids: string[]): string {
  const chosen = chosenComuni(ids);
  return chosen.length === 0
    ? "Non hai ancora scelto nessun comune."
    : `I tuoi comuni: <b>${chosen.map((c) => esc(c.name)).join(", ")}</b>`;
}

export const WELCOME =
  "💊 <b>Farmacie di turno – Province di Treviso e Belluno</b>\n\n" +
  "Scegli uno o più comuni: ogni <b>sabato mattina</b> ti mando le farmacie di turno " +
  "del weekend più vicine.\n\n" +
  "Comandi:\n" +
  "/comuni – scegli o cambia i comuni\n" +
  "/turni – farmacie di turno di questo weekend\n" +
  "/stop – non ricevere più messaggi";

const provinceName = (p: Province) => PROVINCES.find((x) => x.code === p)!.name;
const isProvince = (p: string): p is Province => PROVINCES.some((x) => x.code === p);

/** First screen of /comuni: pick a province (or type a name). */
export function provincesScreen(ids: string[]): Screen {
  return {
    text:
      `${chosenLine(ids)}\n\n` +
      "Scegli la provincia, oppure <b>scrivi il nome</b> del comune (anche solo una parte).",
    keyboard: [
      ...PROVINCES.map((p) => [button(`Provincia di ${p.name}`, `l:${p.code}`)]),
      [button("✅ Fatto", "done")],
    ],
  };
}

export function lettersScreen(province: Province, ids: string[]): Screen {
  const letters = [...new Set(COMUNI.filter((c) => c.province === province).map(initial))].sort();
  return {
    text:
      `${chosenLine(ids)}\n\n` +
      `Provincia di <b>${provinceName(province)}</b>: tocca l'iniziale del comune, ` +
      "oppure <b>scrivi il nome</b> (anche solo una parte).",
    keyboard: [
      ...rows(letters.map((l) => button(l, `l:${province}:${l}`)), 6),
      [button("« Province", "l"), button("✅ Fatto", "done")],
    ],
  };
}

function toggleButtons(comuni: Comune[], ids: string[], place: string, withProvince = false): Button[] {
  return comuni.map((c) =>
    button(
      `${ids.includes(c.id) ? "✅ " : ""}${c.name}${withProvince ? ` (${c.province})` : ""}`,
      `t:${c.id}:${place}`,
    ),
  );
}

export function letterScreen(province: Province, letter: string, ids: string[]): Screen {
  const comuni = COMUNI.filter((c) => c.province === province && initial(c) === letter);
  return {
    text: `${chosenLine(ids)}\n\nComuni con la <b>${esc(letter)}</b>: tocca per aggiungere o togliere.`,
    keyboard: [
      ...rows(toggleButtons(comuni, ids, `${province}:${letter}`), 2),
      [button("« Iniziali", `l:${province}`), button("✅ Fatto", "done")],
    ],
  };
}

/** The screen for a place of the lists (see the top of this file). */
export function placeScreen(place: string, ids: string[]): Screen {
  const [a = "", b = ""] = place.split(":");
  if (isProvince(a)) return b ? letterScreen(a, b, ids) : lettersScreen(a, ids);
  if (/^[A-Z]$/.test(a)) return letterScreen("TV", a, ids); // old buttons
  return provincesScreen(ids);
}

/** Comuni whose name contains the text the user typed. */
export function searchComuni(query: string): Comune[] {
  const q = normalize(query);
  if (q.length < 2) return [];
  return COMUNI.filter((c) => normalize(c.name).includes(q)).slice(0, 20);
}

export function searchScreen(query: string, ids: string[]): Screen {
  const found = searchComuni(query);
  if (found.length === 0) {
    return {
      text: `Nessun comune delle province di Treviso e Belluno contiene “${esc(query.trim())}”.`,
      keyboard: [[button("Scegli dall'elenco", "l")]],
    };
  }
  return {
    text: `${chosenLine(ids)}\n\nTocca per aggiungere o togliere:`,
    keyboard: [
      ...rows(toggleButtons(found, ids, "", true), 2),
      [button("« Province", "l"), button("✅ Fatto", "done")],
    ],
  };
}

export function doneScreen(ids: string[]): Screen {
  if (chosenComuni(ids).length === 0) {
    return {
      text: "Non hai scelto nessun comune, quindi non ti manderò messaggi.",
      keyboard: [[button("Scegli i comuni", "l")]],
    };
  }
  return {
    text: `${chosenLine(ids)}\n\n👍 Ogni <b>sabato mattina</b> riceverai le farmacie di turno del weekend.`,
    keyboard: [[button("💊 Turni di questo weekend", "now")], [button("Cambia comuni", "l")]],
  };
}

/** Add `id` if missing, remove it if present. */
export function toggle(ids: string[], id: string): string[] {
  if (!COMUNI_BY_ID.has(id)) return ids;
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}
