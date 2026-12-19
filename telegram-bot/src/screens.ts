// Screens of the bot (text + buttons). Pure functions, no network.
//
// Buttons carry everything needed in their callback_data (max 64 bytes):
//   "l"            → list of initials (and the comuni chosen so far)
//   "l:<A>"        → comuni starting with that letter
//   "t:<id>:<A>"   → add/remove comune <id>, then show letter <A> again
//                    (empty letter: after a text search, show the summary)
//   "done"         → confirmation
//   "now"          → send this weekend's pharmacies now

import { COMUNI, COMUNI_BY_ID, type Comune } from "./comuni.ts";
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
  "💊 <b>Farmacie di turno – Provincia di Treviso</b>\n\n" +
  "Scegli uno o più comuni: ogni <b>sabato mattina</b> ti mando le farmacie di turno " +
  "del weekend più vicine.\n\n" +
  "Comandi:\n" +
  "/comuni – scegli o cambia i comuni\n" +
  "/turni – farmacie di turno di questo weekend\n" +
  "/stop – non ricevere più messaggi";

export function lettersScreen(ids: string[]): Screen {
  const letters = [...new Set(COMUNI.map(initial))].sort();
  return {
    text:
      `${chosenLine(ids)}\n\n` +
      "Tocca l'iniziale del comune, oppure <b>scrivi il nome</b> (anche solo una parte).",
    keyboard: [
      ...rows(letters.map((l) => button(l, `l:${l}`)), 6),
      [button("✅ Fatto", "done")],
    ],
  };
}

function toggleButtons(comuni: Comune[], ids: string[], letter: string): Button[] {
  return comuni.map((c) =>
    button(`${ids.includes(c.id) ? "✅ " : ""}${c.name}`, `t:${c.id}:${letter}`),
  );
}

export function letterScreen(letter: string, ids: string[]): Screen {
  const comuni = COMUNI.filter((c) => initial(c) === letter);
  return {
    text: `${chosenLine(ids)}\n\nComuni con la <b>${esc(letter)}</b>: tocca per aggiungere o togliere.`,
    keyboard: [
      ...rows(toggleButtons(comuni, ids, letter), 2),
      [button("« Iniziali", "l"), button("✅ Fatto", "done")],
    ],
  };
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
      text: `Nessun comune della provincia di Treviso contiene “${esc(query.trim())}”.`,
      keyboard: [[button("Scegli per iniziale", "l")]],
    };
  }
  return {
    text: `${chosenLine(ids)}\n\nTocca per aggiungere o togliere:`,
    keyboard: [
      ...rows(toggleButtons(found, ids, ""), 2),
      [button("« Iniziali", "l"), button("✅ Fatto", "done")],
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
