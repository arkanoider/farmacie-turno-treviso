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
import { doneScreen, letterScreen, lettersScreen, searchComuni, searchScreen, toggle } from "../src/screens.ts";

// Real data: weekend of 12-13 December 2026, from the RSS feed.
const data: TurniData = JSON.parse(
  readFileSync(new URL("./turni-2026-12-12.json", import.meta.url), "utf8"),
);
const comune = (name: string) => COMUNI.find((c) => c.name === name)!;
const labels = (rows: { text: string }[][]) => rows.map((r) => r.map((b) => b.text));

test("comuni list", () => {
  assert.equal(COMUNI.length, 94);
  assert.equal(new Set(COMUNI.map((c) => c.id)).size, 94);
  assert.ok(COMUNI_BY_ID.get("26086")?.name === "Treviso");
  assert.ok(comune("Pieve del Grappa"));
  assert.ok(!COMUNI.some((c) => c.name === "Crespano del Grappa"));
  for (const c of COMUNI) {
    assert.ok(c.lat > 45.4 && c.lat < 46.1 && c.lng > 11.7 && c.lng < 12.8, c.name);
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

test("screens: letters, toggle, search", () => {
  let ids: string[] = [];
  const letters = lettersScreen(ids);
  assert.match(letters.text, /Non hai ancora scelto/);
  assert.ok(labels(letters.keyboard).flat().includes("T"));
  assert.equal(letters.keyboard.at(-1)![0].callback_data, "done");

  const t = letterScreen("T", ids);
  const treviso = t.keyboard.flat().find((b) => b.text === "Treviso")!;
  assert.equal(treviso.callback_data, "t:26086:T");

  ids = toggle(ids, "26086");
  ids = toggle(ids, "26081"); // Silea
  assert.deepEqual(ids, ["26086", "26081"]);
  assert.ok(letterScreen("T", ids).keyboard.flat().some((b) => b.text === "✅ Treviso"));
  assert.match(lettersScreen(ids).text, /I tuoi comuni: <b>Silea, Treviso<\/b>/);
  assert.deepEqual(toggle(ids, "26086"), ["26081"]);
  assert.deepEqual(toggle(ids, "99999"), ids); // unknown id ignored

  // Search ignores case and accents; callback data stays short.
  assert.deepEqual(searchComuni("codogne").map((c) => c.name), ["Codognè"]);
  assert.equal(searchComuni("piave").length, 7);
  assert.deepEqual(searchComuni("x"), []);
  assert.match(searchScreen("zzz", ids).text, /Nessun comune/);
  for (const b of searchScreen("san", ids).keyboard.flat()) {
    assert.ok(new TextEncoder().encode(b.callback_data).length <= 64);
  }
  assert.match(doneScreen(ids).text, /sabato mattina/);
  assert.match(doneScreen([]).text, /non ti manderò/);
});

test("every letter screen fits Telegram limits", () => {
  for (const row of lettersScreen([]).keyboard.slice(0, -1)) {
    for (const b of row) {
      const s = letterScreen(b.callback_data.slice(2), []);
      assert.ok(s.keyboard.flat().length <= 100);
    }
  }
});
