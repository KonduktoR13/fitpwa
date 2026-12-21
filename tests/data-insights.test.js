import test from "node:test";
import assert from "node:assert/strict";
import { DATA_VERSION, migrateState, readBackup } from "../src/data.js";
import { assessSession, assessSet, nextMilestone, recordSetIds, weeklyActivity } from "../src/insights.js";
import { recommendNextSet, warmupPlan } from "../src/coach/engine.js";
import { exerciseCoachDefaults } from "../src/coach/context.js";

const at = (day, minute = 0) => new Date(2026, 7, day, 18, minute).getTime();
let id = 0;
const lift = (day, minute, weight, reps, reserve, extra = {}) => ({ id: `s${id += 1}`, type: "strength", exerciseId: "bench", weight, reps, reserve, warmup: false, note: "", createdAt: at(day, minute), ...extra });
const bench = { id: "bench", name: "Жим лёжа", category: "push", equipmentType: "barbell" };
const backup = (values) => JSON.stringify({ schemaVersion: 9, exercises: [bench], sets: [], dayNotes: {}, settings: {}, ...values });

test("current-version backup survives a round trip unchanged", () => {
  const sets = [lift(3, 0, 61.25, 10, 2, { note: "Все хорошо <b>" }), lift(3, 5, 20, 10, 5, { warmup: true })];
  const first = readBackup(backup({ sets, dayNotes: { "2026-08-03": "ok" } })).state;
  assert.equal(first.schemaVersion, DATA_VERSION);
  assert.deepEqual(first.sets, sets);
  assert.deepEqual(readBackup(JSON.stringify(first)).state, first);
});

test("pre-v8 paired dumbbell loads are doubled exactly once", () => {
  const exercises = [{ id: "db", name: "Жим гантелей сидя", category: "push", equipmentType: "dumbbell" }, { id: "one", name: "Тяга гантели в наклоне", category: "pull", equipmentType: "dumbbell" }];
  const sets = [lift(3, 0, 20, 10, 2, { exerciseId: "db" }), lift(3, 1, 20, 10, 2, { exerciseId: "one" })];
  const { state } = readBackup(backup({ schemaVersion: 6, exercises, sets }));
  assert.deepEqual(state.sets.map((set) => set.weight), [40, 20]);
  assert.deepEqual(readBackup(JSON.stringify(state)).state.sets.map((set) => set.weight), [40, 20]);
});

test("foreign, broken and newer files are refused", () => {
  assert.throws(() => readBackup("{"), /format/);
  assert.throws(() => readBackup("{}"), /format/);
  assert.throws(() => readBackup("null"), /format/);
  assert.throws(() => readBackup(backup({ exercises: [] })), /format/);
  assert.throws(() => readBackup(backup({ schemaVersion: DATA_VERSION + 1 })), /newer/);
});

test("damaged records are skipped and counted", () => {
  const { state, skippedSets } = readBackup(backup({ sets: [null, { exerciseId: "bench" }, lift(3, 0, 60, 10, 2)] }));
  assert.equal(state.sets.length, 1);
  assert.equal(skippedSets, 2);
});

test("a warm-up without RIR stays unknown and a deleted rowing exercise stays deleted", () => {
  const { state } = readBackup(backup({ sets: [lift(3, 0, 20, 10, null, { warmup: true })] }));
  assert.equal(state.sets[0].reserve, null);
  assert.equal(state.exercises.length, 1);
  assert.equal(migrateState({ schemaVersion: 1, exercises: [bench], sets: [] }).exercises.length, 2);
});

test("records need an earlier day and ignore warm-ups", () => {
  const sets = [lift(3, 0, 60, 10, 2), lift(3, 5, 60, 11, 1), lift(5, 0, 100, 1, 0, { warmup: true }), lift(5, 1, 60, 12, 1), lift(5, 5, 62.5, 8, 2)];
  assert.equal(assessSet(sets[1], sets).kind, "first");
  assert.equal(assessSet(sets[2], sets), null);
  assert.deepEqual(assessSet(sets[3], sets), { kind: "record", metric: "reps", value: 12, delta: 1 });
  assert.deepEqual(assessSet(sets[4], sets), { kind: "record", metric: "weight", value: 62.5, delta: 2.5 });
  assert.deepEqual([...recordSetIds(sets)], [sets[3].id, sets[4].id]);
});

test("sets are compared with the same position of the previous workout", () => {
  const sets = [lift(1, 0, 60, 12, 1), lift(3, 0, 60, 10, 2), lift(5, 0, 60, 11, 2), lift(5, 5, 60, 10, 2)];
  assert.deepEqual(assessSet(sets[2], sets), { kind: "better", metric: "reps", delta: 1 });
  assert.equal(assessSet(sets[3], sets).kind, "extra");
});

test("session verdict reports records, volume and lighter days", () => {
  const sets = [lift(3, 0, 60, 10, 2), lift(5, 0, 65, 10, 2), lift(7, 0, 50, 10, 2)];
  assert.equal(assessSession([sets[0]], sets).kind, "first");
  const record = assessSession([sets[1]], sets);
  assert.deepEqual([record.kind, record.volume, record.previousVolume], ["record", 650, 600]);
  assert.equal(assessSession([sets[2]], sets).kind, "lighter");
});

test("an unfinished current week does not break the streak", () => {
  const sets = [lift(4, 0, 60, 10, 2), lift(12, 0, 60, 10, 2)];
  assert.equal(weeklyActivity(sets, at(14)).streak, 2);
  assert.equal(weeklyActivity(sets, at(18)).streak, 2);
  assert.equal(weeklyActivity(sets, at(25)).streak, 0);
});

test("milestones move on when reached", () => {
  assert.equal(nextMilestone(86).target, 90);
  assert.equal(nextMilestone(90).target, 100);
  assert.equal(nextMilestone(0), null);
});

test("coach aims for one more repetition and starts lighter after a layoff", () => {
  const now = at(20);
  const session = (days) => [{ date: now - days * 86_400_000, sets: [{ weight: 60, reps: 10, rir: 2 }, { weight: 60, reps: 9, rir: 1 }] }];
  const base = { currentSets: [], increment: 2.5, now, config: { repMin: 8, repMax: 12 } };
  const normal = recommendNextSet({ ...base, historicalSessions: session(5) });
  assert.deepEqual([normal.action, normal.weight, normal.targetReps], ["hold", 60, 11]);
  const layoff = recommendNextSet({ ...base, historicalSessions: session(120) });
  assert.deepEqual([layoff.action, layoff.weight, layoff.targetReps], ["decrease", 52.5, 10]);
});

test("warm-up plan is loadable, rising and below the working weight", () => {
  assert.deepEqual(warmupPlan(60, 2.5, 20), [{ weight: 20, reps: 10 }, { weight: 30, reps: 8 }, { weight: 40, reps: 5 }, { weight: 50, reps: 2 }]);
  assert.deepEqual(warmupPlan(20, 2.5, 20), []);
});

test("weight stack step is learned from logged loads unless it was set by hand", () => {
  const loads = (...weights) => weights.map((weight) => ({ weight }));
  const cable = { equipmentType: "cable", weightIncrement: 5 };
  assert.equal(exerciseCoachDefaults(cable, loads(18, 24, 30, 42, 48)).increment, 6);
  assert.equal(exerciseCoachDefaults(cable, loads(20, 30, 45)).increment, 5);
  assert.equal(exerciseCoachDefaults(cable, loads(18, 24)).increment, 5);
  assert.equal(exerciseCoachDefaults({ ...cable, weightIncrement: 2.5 }, loads(18, 24, 30)).increment, 2.5);
  assert.equal(exerciseCoachDefaults({ equipmentType: "barbell", weightIncrement: 2.5 }, loads(20, 41, 63)).increment, 2.5);
});

test("importing a file counts as having a backup of that date", () => {
  const { state } = readBackup(backup({ exportedAt: "2026-08-03T10:00:00.000Z" }));
  assert.equal(state.settings.lastExportAt, Date.parse("2026-08-03T10:00:00.000Z"));
  assert.equal(state.exportedAt, undefined);
});
