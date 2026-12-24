import test from "node:test";
import assert from "node:assert/strict";
import { migrateState, readBackup, DATA_VERSION } from "../src/data.js";
import { updateCatalog } from "../src/catalog.js";
import { buildCoachContext, exerciseCoachDefaults } from "../src/coach/context.js";
import { recommendNextSet, progressWindow, warmupPlan } from "../src/coach/engine.js";
import { parseWeights } from "../src/coach/equipment.js";
import { formatCoachRecommendation } from "../src/coach/messages.js";

const now = new Date(2026, 11, 24, 16).getTime();
const day = 86400000;
const set = (weight, reps, rir = 2) => ({ weight, reps, rir });
const session = (days, ...sets) => ({ date: now - days * day, sets });
const repeat = (...sets) => [20, 15, 10, 5].map(days => session(days, ...sets));
const coach = (historicalSessions, options = {}) => recommendNextSet({ now, historicalSessions, increment: 2.5, ...options });

test("plateau recovery checks all sets, not just the successful first one", () => {
  const flat = repeat(set(60, 10), set(60, 9));
  for (const failed of [[set(57.5, 5, 0), set(57.5, 4, 0)], [set(57.5, 12), set(57.5, 6, 0)]]) {
    const advice = coach([...flat, session(2, ...failed)]);
    assert.ok(advice.weight > 0 && advice.weight <= 57.5);
    assert.ok(advice.reasonCodes.includes("plateau_recheck"));
  }
  assert.equal(coach([...flat, session(2, set(57.5, 12), set(57.5, 10))]).weight, 60);
});

test("coarse stacks avoid a 50% deload, and a hard minimum leads to a stop", () => {
  const flat = repeat(set(10, 10));
  assert.equal(coach(flat, { increment: 5 }).weight, 10);
  assert.equal(coach(flat, { availableWeights: [5, 10, 15], currentSets: [set(10, 5, 0)] }).weight, 10);
  assert.equal(coach(flat, { availableWeights: [5, 10, 15], currentSets: [set(10, 2, 0)] }).action, "finish");
});

test("large dumbbell jumps allow more than 17 reps, then a smaller step or explicit limit", () => {
  const strong = repeat(set(12, 17, 4));
  assert.equal(coach(strong, { increment: 4 }).targetReps, 18);
  assert.equal(coach(strong, { availableWeights: [10, 12, 14, 17.5] }).weight, 14);
  assert.ok(coach(repeat(set(12, 24)), { availableWeights: [12] }).reasonCodes.includes("equipment_limit"));
});

test("only listed weights are used for work, warmups and the return after a break", () => {
  const availableWeights = parseWeights("20 7,5 12.5 10 12,5 17,5");
  assert.deepEqual(availableWeights, [7.5, 10, 12.5, 17.5, 20]);
  assert.equal(parseWeights("10 15 wrong"), null);
  const old = repeat(set(20, 12));
  for (const days of [3, 43, 95, 190]) {
    const advice = coach([session(days, set(20, 10))], { availableWeights });
    assert.ok(availableWeights.includes(advice.weight));
  }
  for (const s of warmupPlan(20, 2.5, 7.5, availableWeights)) assert.ok(availableWeights.includes(s.weight));
  const options = { availableWeights: [10, 12.5, 15] };
  assert.equal(coach(old, options).weight, null);
  assert.equal(coach(old, { ...options, draftWeight: 12.5 }).weight, 12.5);
  assert.equal(coach([], { ...options, draftWeight: 11 }).weight, null);
});

test("French press uses unknown bar by default, explicit masses and custom goals survive export", () => {
  const exercise = { id: "ez", name: "Французский жим лёжа", equipmentType: "barbell" };
  const migrated = migrateState({ schemaVersion: 9, exercises: [{ ...exercise, barWeight: 20 }] });
  assert.equal(migrated.exercises[0].barWeight, null);
  assert.equal(buildCoachContext(migrated, "ez").minWeight, 0);
  assert.equal(buildCoachContext(migrated, "ez").config.repMin, 10);
  for (const barWeight of [null, 7.5, 10, 20]) {
    const item = { ...exercise, barWeight, coachRepMin: 6, coachRepMax: 9, availableWeights: [20, 22.5], fixedIncrement: true };
    const source = migrateState({ schemaVersion: DATA_VERSION, exercises: [item] });
    const copy = readBackup(JSON.stringify(source)).state;
    assert.deepEqual(copy, source);
    assert.equal(copy.exercises[0].barWeight, barWeight);
    assert.equal(copy.exercises[0].coachRepMax, 9);
  }
  const fresh = updateCatalog(migrateState({ schemaVersion: DATA_VERSION }));
  assert.equal(fresh.exercises.find(e => e.name === exercise.name).barWeight, null);
  assert.equal(fresh.exercises.find(e => e.name.includes("через стороны")).coachRepMax, 20);
});

test("pre-v8 paired defaults are not doubled twice, manual steps are respected", () => {
  const item = { equipmentType: "dumbbell", name: "Махи гантелями" };
  const old = migrateState({ schemaVersion: 6, exercises: [item, { ...item, weightIncrement: 1 }] });
  assert.deepEqual(old.exercises.map(e => e.weightIncrement), [4, 2]);
  const loads = [10, 12, 14].map(weight => ({ weight }));
  assert.equal(exerciseCoachDefaults(old.exercises[0], loads).increment, 2);
  assert.equal(exerciseCoachDefaults({ ...old.exercises[0], fixedIncrement: true }, loads).increment, 4);
  assert.equal(migrateState({ schemaVersion: 9, exercises: [{ ...item, weightIncrement: 8 }] }).exercises[0].reviewStep, true);
});

test("unusual prior pressing moderates triceps targets, a familiar order still permits growth", () => {
  const exercises = [{ id: "b", name: "Жим лёжа" }, { id: "t", name: "Трицепс на блоке" }];
  const work = (exerciseId, days, minutes = 0) => ({ exerciseId, type: "strength", weight: 50, reps: 12, reserve: 3, createdAt: now - days * day - minutes * 60000 });
  const presses = days => [5, 7, 9, 11].map(m => work("b", days, m));
  const sets = [work("t", 10), work("t", 5), ...presses(0), { ...work("b", 0), warmup: true }, work("b", 0, -5)];
  const context = () => buildCoachContext({ exercises, sets }, "t", now);
  assert.equal(context().priorWork, 2);
  assert.equal(recommendNextSet(context()).action, "hold");
  sets.push(...presses(5), ...presses(10));
  assert.equal(context().priorWork, 0);
  assert.equal(recommendNextSet(context()).action, "increase");
});

test("front-delt work does not erase a break for rear delts", () => {
  const exercises = [{ id: "a", name: "Жим гантелей сидя" }, { id: "b", name: "Face pull" }];
  const sets = [3, 7, 12, 17, 120].map(days => ({ type: "strength", exerciseId: days === 120 ? "b" : "a", weight: 30, reps: 12, reserve: 2, createdAt: now - days * day }));
  const c = buildCoachContext({ exercises, sets }, "b", now);
  assert.equal(c.muscleActive, false);
  assert.ok(recommendNextSet(c).reasonCodes.includes("layoff_return"));
});

test("eight-week trend requires two comparable training days in each window", () => {
  const samples = [49, 35, 18, 3].map((days, i) => ({ date: now - days * day, firstWork: { weight: 10, reps: 16 + i, reserve: 1 } }));
  assert.equal(progressWindow(samples.slice(1), now).reason, undefined);
  assert.deepEqual(progressWindow(samples, now), { before: 16.5, after: 18.5, shared: 10, reason: "up", hard: true });
});

test("additional reasons are readable in both languages", () => {
  for (const code of ["equipment_limit", "plateau_recheck", "return_limited", "lighter_needed", "check_equipment", "equipment_changed", "no_reserve", "prior_work"]) {
    for (const language of ["ru", "et"]) {
      const view = formatCoachRecommendation({ reasonCodes: [code], confidence: { level: "low" } }, language);
      assert.ok(view.explanation && !/undefined|NaN|null/.test(view.explanation), code);
    }
  }
});
