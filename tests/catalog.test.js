import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { migrateState, readBackup, DATA_VERSION } from "../src/data.js";
import { updateCatalog, catalogItem, additions } from "../src/catalog.js";
import { exerciseMuscles } from "../src/muscles.js";

test("catalog keeps the original lateral raise and its history", () => {
  const state = migrateState({
    schemaVersion: 9,
    exercises: [{ id: "original", name: "Разведения гантелей в стороны", equipmentType: "dumbbell" }],
    sets: [{ id: "set", exerciseId: "original", weight: 14, reps: 12 }],
    settings: { favoriteExerciseIds: ["original"] }
  });
  const result = updateCatalog(state);
  assert.equal(result.exercises.length, additions.length);
  assert.equal(result.exercises[0].name, "Подъёмы гантелей через стороны");
  assert.equal(result.exercises[0].id, result.sets[0].exerciseId);
  assert.equal(result.sets[0].weight, 14);
  assert.deepEqual(result.settings.favoriteExerciseIds, ["original"]);
  assert.deepEqual(updateCatalog(readBackup(JSON.stringify(result)).state), result);
});

test("catalog entries have artwork and muscle rules, deletions persist", () => {
  const state = updateCatalog(migrateState({ schemaVersion: DATA_VERSION }));
  for (const exercise of state.exercises) {
    const { art } = catalogItem(exercise.name);
    assert.ok(existsSync(new URL(`../public/exercises/${art}.webp`, import.meta.url)));
    assert.equal(exerciseMuscles(exercise).main, ({ "leg-curl": "hamstrings", "leg-extension": "quads", "calf-raise": "calves", "french-press": "triceps", "reverse-cable": "rearDelts", "reverse-dumbbell": "rearDelts" })[art] || "sideDelts");
  }
  state.exercises = [];
  assert.deepEqual(updateCatalog(migrateState(state)).exercises, []);
});
