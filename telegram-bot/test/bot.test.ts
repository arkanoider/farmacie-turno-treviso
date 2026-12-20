import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { COMUNI, COMUNI_BY_ID } from "../src/comuni.ts";
import {
  type TurniData,
  addDays,
  currentWeekendSaturday,
  distanceKm,
  nearestForComune,
  shortHours,
  titleCase,
  todayInRome,
  weekendLabel,
  weekendMessages,
} from "../src/turni.ts";
import {
  doneScreen,
  letterScreen,
  lettersScreen,
  placeScreen,
  provincesScreen,
  searchComuni,
  searchScreen,
  toggle,
} from "../src/screens.ts";

// Real data: weekend of 12-13 December 2026, from the RSS feed.
const data: TurniData = JSON.parse(
  readFileSync(new URL("./turni-2026-12-12.json", import.meta.url), "utf8"),
);
const comune = (name: string) => COMUNI.find((c) => c.name === name)!;
const labels = (rows: { text: string }[][]) => rows.map((r) => r.map((b) => b.text));

test("comuni list", () => {
  assert.equal(COMUNI.length, 94 + 61);
  assert.equal(COMUNI.filter((c) => c.province === "TV").length, 94);
  assert.equal(COMUNI.filter((c) => c.province === "BL").length, 61);
  assert.equal(new Set(COMUNI.map((c) => c.id)).size, COMUNI.length);
  assert.equal(new Set(COMUNI.map((c) => c.name)).size, COMUNI.length);
  assert.ok(COMUNI_BY_ID.get("26086")?.name === "Treviso");
  assert.ok(COMUNI_BY_ID.get("25006")?.name === "Belluno");
  assert.ok(comune("Pieve del Grappa"));
  assert.ok(comune("Borgo Valbelluna"));
  assert.ok(comune("Arsiè") && comune("Cortina d'Ampezzo"));
  assert.ok(!COMUNI.some((c) => ["Crespano del Grappa", "Mel", "Lentiai", "Trichiana"].includes(c.name)));
  for (const c of COMUNI.filter((c) => c.province === "TV")) {
    assert.ok(c.lat > 45.4 && c.lat < 46.1 && c.lng > 11.7 && c.lng < 12.8, c.name);
  }
  for (const c of COMUNI.filter((c) => c.province === "BL")) {
    assert.ok(c.lat > 45.8 && c.lat < 46.7 && c.lng > 11.6 && c.lng < 12.8, c.name);
  }
});

test("dates", () => {
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  assert.equal(currentWeekendSaturday("2026-12-19"), "2026-12-19"); // Saturday
  assert.equal(currentWeekendSaturday("2026-12-20"), "2026-12-19"); // Sunday
  assert.equal(currentWeekendSaturday("2026-12-21"), "2026-12-26"); // Monday
  assert.equal(currentWeekendSaturday("2026-12-25"), "2026-12-26"); // Friday
  assert.equal(todayInRome(new Date("2026-12-18T23:30:00Z")), "2026-12-19");
  assert.equal(weekendLabel("2026-12-19", "2026-12-20"), "sabato 19 e domenica 20 dicembre");
  assert.equal(weekendLabel("2027-01-30", "2027-01-31"), "sabato 30 e domenica 31 gennaio");
  assert.equal(weekendLabel("2026-10-31", "2026-11-01"), "sabato 31 ottobre e domenica 1 novembre");
});

test("text helpers", () => {
  assert.equal(shortHours("LA FARMACIA E' DI TURNO DALLE ORE 08.45 PER 24 ORE (giorno e notte)"),
    "dalle 8:45 per 24 ore (giorno e notte)");
  assert.equal(shortHours("LA FARMACIA E' DI TURNO DALLE ORE 8.45 FINO ALLE ORE 21.00"), "dalle 8:45 alle 21:00");
  assert.equal(titleCase("VIA POSTUMIA, 25"), "Via Postumia, 25");
  assert.equal(titleCase("LANZAGO DI SILEA"), "Lanzago di Silea");
  assert.equal(titleCase("LARGO I MAGGIO, 3/3"), "Largo I Maggio, 3/3");
  assert.equal(titleCase("VIA DELL'ARTIGIANATO"), "Via Dell'Artigianato");
  assert.equal(titleCase("CASTION (BELLUNO)"), "Castion (Belluno)");
  assert.equal(titleCase("CORTINA D'AMPEZZO"), "Cortina d'Ampezzo");
  assert.equal(titleCase("Via D.A. Fabris, 1"), "Via D.A. Fabris, 1"); // already mixed case
  // Treviso → Conegliano is about 25 km.
  const tv = comune("Treviso"), co = comune("Conegliano");
  const km = distanceKm(tv.lat, tv.lng, co.lat, co.lng);
  assert.ok(km > 23 && km < 27, String(km));
});

test("nearest pharmacies: same pharmacy on both days is merged", () => {
  const near = nearestForComune(data, comune("Silea"));
  // 3 nearest per day; the first two are on duty both days, then one only
  // on Sunday and one only on Saturday (Treviso city rotates).
  assert.deepEqual(
    near.map((n) => [n.farmacia.name, n.saturday !== undefined, n.sunday !== undefined]),
    [
      ["FARMACIA DEL SILE SNC", true, true],
      ["LAFARMACIA.ALL'OSPEDALE TREVISO", true, true],
      ["ALLA TESTA D'ORO DR.SSA ZAMBELLI MICHELA", false, true],
      ["COMUNALE N. 4 EDEN STIORE", true, false],
    ],
  );
  assert.ok(near[0].km < 2);
  assert.equal(near[0].saturday, "dalle 8:45 per 24 ore (giorno e notte)");
  assert.equal(near[0].sunday, near[0].saturday);
  for (let i = 1; i < near.length; i++) assert.ok(near[i].km >= near[i - 1].km);
});

test("nearest pharmacies: a comune with none on duty still gets the closest", () => {
  // No pharmacy in Asolo that weekend: the closest are around Castelfranco/Borso.
  const near = nearestForComune(data, comune("Asolo"));
  assert.equal(near.length, 3);
  assert.ok(near.every((n) => n.km < 20));
});

test("weekend message", () => {
  const [text, ...rest] = weekendMessages(data, [comune("Silea"), comune("Oderzo")]);
  assert.equal(rest.length, 0);
  assert.match(text, /Farmacie di turno/);
  assert.match(text, /sabato 12 e domenica 13 dicembre/);
  assert.match(text, /📍 <b>Silea<\/b>/);
  assert.match(text, /📍 <b>Oderzo<\/b>/);
  assert.match(text, /<b>FARMACIA DEL SILE SNC<\/b> · (meno di 1 km|\d+,\d km)/);
  assert.match(text, /Via Postumia, 25 – Lanzago di Silea/);
  assert.match(text, /🕒 sab e dom: dalle 8:45 per 24 ore/);
  assert.match(text, /☎️ 0422\/361232/);
  assert.match(text, /🕒 solo domenica: /);
  assert.match(text, /🕒 solo sabato: /);
  assert.match(text, /<a href="https:\/\/www\.google\.com\/maps\/dir\/\?api=1&amp;destination=/);
  assert.ok(text.length < 4096);
});

test("weekend message: many comuni are split into several messages", () => {
  const msgs = weekendMessages(data, COMUNI.slice(0, 30));
  assert.ok(msgs.length > 1);
  for (const m of msgs) assert.ok(m.length <= 4096, String(m.length));
  assert.match(msgs[0], /^💊/);
  assert.match(msgs[msgs.length - 1], /\/comuni$/);
});

test("different hours on the two days", () => {
  const d: TurniData = structuredClone(data);
  const sun = d.farmacie.find((f) => f.date === d.sunday && f.name === "FARMACIA DEL SILE SNC")!;
  sun.turno_note = "LA FARMACIA E' DI TURNO DALLE ORE 8.45 FINO ALLE ORE 12.30";
  const [text] = weekendMessages(d, [comune("Silea")]);
  assert.match(text, /🕒 sab: dalle 8:45 per 24 ore \(giorno e notte\)\n🕒 dom: dalle 8:45 alle 12:30/);
});

test("screens: provinces, letters, toggle, search", () => {
  let ids: string[] = [];
  const provinces = provincesScreen(ids);
  assert.match(provinces.text, /Non hai ancora scelto/);
  assert.deepEqual(
    provinces.keyboard.flat().map((b) => b.callback_data),
    ["l:TV", "l:BL", "done"],
  );

  const letters = lettersScreen("TV", ids);
  assert.ok(labels(letters.keyboard).flat().includes("T"));
  assert.ok(letters.keyboard.flat().some((b) => b.callback_data === "l:TV:T"));
  assert.deepEqual(letters.keyboard.at(-1)!.map((b) => b.callback_data), ["l", "done"]);

  const t = letterScreen("TV", "T", ids);
  const treviso = t.keyboard.flat().find((b) => b.text === "Treviso")!;
  assert.equal(treviso.callback_data, "t:26086:TV:T");
  assert.ok(!t.keyboard.flat().some((b) => b.text === "Taibon Agordino")); // Belluno
  const f = letterScreen("BL", "F", ids);
  assert.ok(f.keyboard.flat().some((b) => b.text === "Feltre" && b.callback_data === "t:25021:BL:F"));

  ids = toggle(ids, "26086");
  ids = toggle(ids, "26081"); // Silea
  ids = toggle(ids, "25021"); // Feltre
  assert.deepEqual(ids, ["26086", "26081", "25021"]);
  assert.ok(letterScreen("TV", "T", ids).keyboard.flat().some((b) => b.text === "✅ Treviso"));
  assert.match(provincesScreen(ids).text, /I tuoi comuni: <b>Feltre, Silea, Treviso<\/b>/);
  assert.deepEqual(toggle(ids, "26086"), ["26081", "25021"]);
  assert.deepEqual(toggle(ids, "99999"), ids); // unknown id ignored

  // Places from callback data, including buttons sent before Belluno was added.
  assert.equal(placeScreen("", ids).text, provincesScreen(ids).text);
  assert.equal(placeScreen("BL", ids).text, lettersScreen("BL", ids).text);
  assert.deepEqual(placeScreen("BL:F", ids).keyboard, letterScreen("BL", "F", ids).keyboard);
  assert.deepEqual(placeScreen("S", ids).keyboard, letterScreen("TV", "S", ids).keyboard);

  // Search covers both provinces, ignores case and accents; callback data stays short.
  assert.deepEqual(searchComuni("codogne").map((c) => c.name), ["Codognè"]);
  assert.deepEqual(searchComuni("arsie").map((c) => c.name), ["Arsiè"]);
  assert.equal(searchComuni("piave").length, 8); // 7 in Treviso + Alano di Piave
  assert.deepEqual(searchComuni("x"), []);
  assert.match(searchScreen("zzz", ids).text, /Nessun comune delle province di Treviso e Belluno/);
  assert.ok(searchScreen("feltre", ids).keyboard.flat().some((b) => b.text === "✅ Feltre (BL)"));
  for (const b of searchScreen("san", ids).keyboard.flat()) {
    assert.ok(new TextEncoder().encode(b.callback_data).length <= 64);
  }
  assert.match(doneScreen(ids).text, /sabato mattina/);
  assert.match(doneScreen([]).text, /non ti manderò/);
});

test("every letter screen fits Telegram limits", () => {
  for (const province of ["TV", "BL"] as const) {
    for (const row of lettersScreen(province, []).keyboard.slice(0, -1)) {
      for (const b of row) {
        const s = placeScreen(b.callback_data.slice(2), []);
        assert.ok(s.keyboard.flat().length <= 100);
        for (const x of s.keyboard.flat()) assert.ok(new TextEncoder().encode(x.callback_data).length <= 64);
      }
    }
  }
});

test("Belluno: approximate positions, weekly duty, own source", () => {
  // Shape written by the Rust scraper for turni.farmaciedelpiave.it.
  const bl = (name: string, address: string, locality: string, place: string) => {
    const c = comune(place);
    return [data.saturday, data.sunday].map((date) => ({
      name, address, locality, date, province: "BL", approx_position: true,
      lat: c.lat, lng: c.lng, phone: null,
      turno_note: "turno settimanale, da venerdì alle 19:00",
      maps_url: "https://www.google.com/maps/dir/?api=1&destination=x",
    }));
  };
  const d: TurniData = structuredClone(data);
  d.farmacie.push(
    ...bl("RICCI", "Via Trevigiana, 4", "FELTRE", "Feltre"),
    ...bl("ALLE VETTE", "Via Monte Solferino, 4", "VILLABRUNA (FELTRE)", "Feltre"),
    ...bl("LIOTTA", "Via Vittorio Veneto, 36", "PEDAVENA", "Pedavena"),
    ...bl("INTERNAZIONALE", "Corso Italia, 151", "CORTINA D'AMPEZZO", "Cortina d'Ampezzo"),
  );
  const [text] = weekendMessages(d, [comune("Feltre")]);
  assert.match(text, /<b>RICCI<\/b> · nel comune\nVia Trevigiana, 4 – Feltre\n/);
  assert.match(text, /Via Monte Solferino, 4 – Villabruna \(Feltre\)/);
  assert.match(text, /<b>LIOTTA<\/b> · circa \d+ km/);
  assert.match(text, /🕒 sab e dom: turno settimanale, da venerdì alle 19:00\n/);
  assert.doesNotMatch(text, /INTERNAZIONALE/); // Cortina is far away
  assert.doesNotMatch(text, /☎️/); // no phone on that site
  assert.match(text, /calendario dei turni di Belluno/);
  assert.doesNotMatch(text, /Ordine dei Farmacisti di Treviso/);

  assert.equal(titleCase("SAN GREGORIO NELLE ALPI"), "San Gregorio nelle Alpi");

  // Both provinces chosen: both sources.
  const [both] = weekendMessages(d, [comune("Feltre"), comune("Silea")]);
  assert.match(both, /Ordine dei Farmacisti di Treviso<\/a> e sul <a [^>]+>calendario dei turni di Belluno/);

  // Sources follow the pharmacies shown, not the province of the comune.
  const [quero] = weekendMessages(d, [comune("Quero Vas")]);
  assert.match(quero, /RICCI/);
  assert.match(quero, /calendario dei turni di Belluno/);
  assert.doesNotMatch(quero, /Ordine dei Farmacisti di Treviso/);
  const [silea] = weekendMessages(d, [comune("Silea")]);
  assert.match(silea, /Ordine dei Farmacisti di Treviso/);
  assert.doesNotMatch(silea, /calendario dei turni di Belluno/);
});
