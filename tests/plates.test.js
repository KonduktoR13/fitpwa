import test from "node:test";
import assert from "node:assert/strict";
import { platesPerSide } from "../src/coach/equipment.js";
import { readBackup } from "../src/data.js";
import { assessSet, validE1rmSet } from "../src/insights.js";
import { buildCoachContext } from "../src/coach/context.js";

test("plate totals split exactly, including half of a quarter kilo", () => {
  assert.equal(platesPerSide(7.75, null, true), 3.875);
  assert.equal(platesPerSide(7.75, null), null);
  assert.equal(platesPerSide(17.5, 7.5), 5);
  assert.equal(platesPerSide(12.75, 7.5), 2.625);
  assert.equal(platesPerSide(7.5, 7.5), 0);
});

test("old totals and plate loads remain distinct through backup, coaching and records", () => {
  const now = new Date(2026, 11, 24, 15).getTime();
  const common = { exerciseId: "ez", type: "strength", weight: 10, reps: 10, reserve: 2 };
  const sets = [
    { ...common, id: "old", createdAt: now - 86400000 },
    { ...common, id: "new", weight: 12, platesOnly: true, createdAt: now }
  ];
  const exercises = [{ id: "ez", name: "Французский жим", equipmentType: "barbell", barWeight: null, platesOnly: true }];
  const { state } = readBackup(JSON.stringify({ schemaVersion: 11, sets, exercises }));
  assert.deepEqual(readBackup(JSON.stringify(state)).state, state);
  assert.equal(validE1rmSet(state.sets[1]), false);
  assert.equal(assessSet(state.sets[1], state.sets).kind, "first");
  const ctx = buildCoachContext(state, "ez", now);
  assert.equal(ctx.historicalSessions.length, 0);
  assert.equal(ctx.currentSets.length, 1);
  state.exercises[0].platesOnly = false;
  const total = buildCoachContext(state, "ez", now);
  assert.equal(total.currentSets.length, 0);
  assert.equal(total.historicalSessions.length, 1);
});
