#!/usr/bin/env node
/**
 * Imports the chat-export training log (1 Sep - 3 Dec 2026) into sessions + set_logs.
 *
 * Design constraints, all learned the hard way:
 *
 * 1. REPORT THE RESOLVED INPUT. A previous importer hardcoded a scratch path and silently
 *    read a stale workbook, importing 14 sets instead of 155 while its verification
 *    passed cleanly against the file it had actually read. This prints the path, size and
 *    mtime it used, and HARD FAILS if another candidate export on disk is newer.
 *
 * 2. NEVER OVERWRITE BETTER DATA. The export's September rows are `partial` — the session
 *    happened but the numbers are unrecoverable. The workbook import already holds real
 *    per-set data for those same dates. A date already present is skipped, never merged.
 *
 * 3. CONFIDENCE DECIDES WHAT THE ROW IS FOR. `logged`/`reported` become training data.
 *    `partial` becomes an attendance record with no sets, so it can count towards
 *    frequency without ever reaching a progression model. `unconfirmed` is excluded
 *    entirely — it is a prescription nobody has confirmed was performed.
 *
 * 4. AN UNKNOWN EXERCISE NAME IS A FAILURE, NOT A SKIP. Silently dropping a row loses
 *    data; silently creating an exercise splits a lift's history in two. Both are worse
 *    than stopping.
 *
 * Usage: node scripts/import-log-export.mjs [--apply]
 *        Without --apply it reports exactly what it would write and exits.
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, statSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

const APPLY = process.argv.includes("--apply");
const USER = "7e450fac-ac37-4b2e-b271-ca3afc6ae63f";

// ---------------------------------------------------------------- env
const env = {};
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const i = line.indexOf("=");
  const t = line.trim();
  if (!t || t.startsWith("#") || i < 0) continue;
  env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}

// ---------------------------------------------------------------- resolve the input
const EXPECTED = "Latest workout log from Sep to Dec/workout_log_sep_dec_2026.csv";
const csvPath = resolve(EXPECTED);
const st = statSync(csvPath);

// Any other copy of this export anywhere under the repo that is NEWER than the one we are
// about to read means the intended source is ambiguous. Ambiguity is a hard failure.
function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git" || e.name === ".next") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/workout_log.*\.csv$/i.test(e.name)) out.push(p);
  }
  return out;
}
const candidates = walk(resolve("."));
const newer = candidates.filter((p) => p !== csvPath && statSync(p).mtimeMs > st.mtimeMs);

console.log("Source");
console.log(`  path   ${csvPath}`);
console.log(`  size   ${st.size} bytes`);
console.log(`  mtime  ${new Date(st.mtimeMs).toISOString()}`);
console.log(`  other candidates on disk: ${candidates.length - 1}`);
if (newer.length) {
  console.error("\nREFUSING TO IMPORT — a newer copy of this export exists:");
  for (const p of newer) console.error(`  ${p}  (${new Date(statSync(p).mtimeMs).toISOString()})`);
  console.error("Resolve which file is intended and re-run.");
  process.exit(1);
}

// ---------------------------------------------------------------- parse
/** Minimal RFC4180 reader: the notes fields contain commas and quotes. */
function parseCsv(text) {
  const rows = [];
  let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const head = rows.shift();
  return rows
    .filter((r) => r.length === head.length && r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

const rows = parseCsv(readFileSync(csvPath, "utf8"));
console.log(`  parsed ${rows.length} data rows\n`);

// ---------------------------------------------------------------- classification
// Dates that are not training sessions. They are real events and the notes carry genuine
// coaching context, but a REST day is not a session and importing it as one would corrupt
// every frequency and adherence number. Deliberately left for an events table.
const NOT_A_SESSION = new Set([
  "2026-09-19", // basketball — sport, not a lift
  "2026-09-24", // the fracture
  "2026-11-17", // PT
  "2026-11-21", // walk-jog, and unconfirmed besides
  "2026-11-23", // planned rest
  "2026-11-24", // illness
  "2026-11-30", // rest, still symptomatic
  "2026-12-01", // PT cancelled, walk instead
]);

// Prescribed, never confirmed as performed. Importing it would invent a session.
const UNCONFIRMED_SESSIONS = new Set(["2026-12-02"]);

// Export name -> the exercise this already is in the database. Variants that are genuinely
// different lifts are NOT collapsed: Rear Delt Fly and Rear Delt Fly (Machine) stay apart
// at 12.5 and 55 lb, and so do the barbell and Hammer incline presses. These four are the
// same lift under a different label — a handle choice or a capitalisation.
const NAME_MAP = {
  "Seated Cable Row": "Cable Row",
  "Seated Cable Row (close V)": "Cable Row",
  "Tricep Pushdown (flat bar)": "Tricep Pushdown (Flat Bar)",
};
// Not lifts. Cardio logged with a weight of 0, which would be a meaningless set row.
const NOT_A_LIFT = new Set(["Jog 1 min / Walk 2 min"]);

const QUALITY = { logged: "complete", reported: "reported", partial: "attendance_only" };

// ---------------------------------------------------------------- read the live database
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const { data: exRows, error: exErr } = await db.from("exercises").select("id, name, unit");
if (exErr) throw new Error(`reading exercises: ${exErr.message}`);
const exByName = new Map(exRows.map((e) => [e.name, e]));

const { data: existing, error: sErr } = await db
  .from("sessions").select("date").eq("user_id", USER);
if (sErr) throw new Error(`reading sessions: ${sErr.message}`);
const haveDates = new Set(existing.map((s) => s.date));
console.log(`Database already holds ${haveDates.size} session dates.\n`);

// ---------------------------------------------------------------- build the work
const byDate = new Map();
for (const r of rows) (byDate.get(r.date) ?? byDate.set(r.date, []).get(r.date)).push(r);

const planned = [];
const skipped = [];
const unmapped = new Set();

for (const [date, rs] of [...byDate.entries()].sort()) {
  const head = rs[0];
  if (haveDates.has(date)) { skipped.push([date, "already in the database — not overwritten"]); continue; }
  if (NOT_A_SESSION.has(date)) { skipped.push([date, `not a training session (${head.session})`]); continue; }
  if (UNCONFIRMED_SESSIONS.has(date)) { skipped.push([date, "prescribed only, never confirmed"]); continue; }

  const quality = QUALITY[head.confidence];
  if (!quality) { skipped.push([date, `unhandled confidence '${head.confidence}'`]); continue; }

  const sets = [];
  if (quality !== "attendance_only") {
    for (const r of rs) {
      if (!r.set_number.trim()) continue;
      if (NOT_A_LIFT.has(r.exercise)) continue;
      // weight_lbs is NOT NULL. A row with no weight carries nothing storable.
      if (!r.weight_lb.trim()) continue;
      const name = NAME_MAP[r.exercise] ?? r.exercise;
      const ex = exByName.get(name);
      if (!ex) { unmapped.add(`${r.exercise}${name !== r.exercise ? ` -> ${name}` : ""}`); continue; }
      sets.push({
        exercise_id: ex.id,
        set_number: Number(r.set_number),
        weight_lbs: Number(r.weight_lb),
        // Null reps are deliberate: progression.ts treats them as not clearing the range,
        // so a set logged without a rep count can never earn a weight increase.
        reps: r.reps.trim() ? Number(r.reps) : null,
        notes: r.exercise_note.trim() || null,
      });
    }
  }

  planned.push({
    date,
    session_name: head.session,
    quality,
    duration: head.duration_min.trim() ? Number(head.duration_min) : null,
    note: head.session_note.trim() || null,
    sets,
  });
}

if (unmapped.size) {
  console.error("REFUSING TO IMPORT — exercise names with no match in the database:");
  for (const n of unmapped) console.error(`  ${n}`);
  console.error("Add them to the exercise library or to NAME_MAP, then re-run.");
  process.exit(1);
}

// ---------------------------------------------------------------- report
console.log("Would import:");
let totalSets = 0;
for (const p of planned) {
  totalSets += p.sets.length;
  const dur = p.duration ? `${p.duration}m` : "  -";
  console.log(`  ${p.date}  ${dur.padStart(4)}  ${p.quality.padEnd(16)}${String(p.sets.length).padStart(3)} sets  ${p.session_name}`);
}
console.log(`\n  ${planned.length} sessions, ${totalSets} sets\n`);
console.log("Skipped:");
for (const [d, why] of skipped) console.log(`  ${d}  ${why}`);

if (!APPLY) {
  console.log("\nDry run. Re-run with --apply to write.");
  process.exit(0);
}

// ---------------------------------------------------------------- write
console.log("\nWriting...");
let wroteSessions = 0, wroteSets = 0;
for (const p of planned) {
  const { data: sess, error } = await db
    .from("sessions")
    .insert({
      user_id: USER,
      date: p.date,
      session_name: p.session_name,
      status: "completed",
      data_quality: p.quality,
      source: "chat_export_2026_12_03",
      reported_duration_min: p.duration,
      notes: p.note,
    })
    .select("id")
    .single();
  if (error) throw new Error(`inserting session ${p.date}: ${error.message}`);
  wroteSessions++;

  if (p.sets.length) {
    const { error: slErr } = await db
      .from("set_logs")
      .insert(p.sets.map((s) => ({ ...s, user_id: USER, session_id: sess.id })));
    if (slErr) throw new Error(`inserting sets for ${p.date}: ${slErr.message}`);
    wroteSets += p.sets.length;
  }
}
console.log(`Wrote ${wroteSessions} sessions and ${wroteSets} sets.`);
