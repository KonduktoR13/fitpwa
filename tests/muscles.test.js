import test from "node:test";
import assert from "node:assert/strict";
import { migrateState, readBackup } from "../src/data.js";
import { exerciseMuscles, muscleKeptTraining, weeklyMuscleSets } from "../src/muscles.js";
import { personalCurve, recommendNextSet } from "../src/coach/engine.js";
import { buildCoachContext } from "../src/coach/context.js";

const NOW = new Date(2026, 11, 24, 18).getTime();
const DAY = 86_400_000;
const strength = (exerciseId, daysAgo, weight = 60, reps = 10, reserve = 2) => ({ type: "strength", exerciseId, weight, reps, reserve, warmup: false, createdAt: NOW - daysAgo * DAY });

test("muscles are recognised from exercise names", () => {
  const expected = {
    "Жим лёжа": "chest", "Тяга горизонтального блока": "back", "Жим гантелей сидя": "frontDelts", "Кроссовер": "chest",
    "Трицепс на блоке": "triceps", "Присед в смитте": "quads", "Румынская тяга": "hamstrings", "Выпады с гантелями": "quads",
    "Тяга вертикального блока": "back", "Пресс": "core", "Тяга гантели в наклоне": "back", "Разведения гантелей в стороны": "sideDelts",
    "Бицепс с гантелями": "biceps", "Face pull": "rearDelts", "Жим ногами": "quads", "Сгибание ног лёжа": "hamstrings",
    "Бицепс бедра": "hamstrings", "Жим узким хватом": "triceps", "Подтягивания узким хватом": "back", "Разведения гантелей лёжа": "chest",
    "Leg press": "quads", "Bench press": "chest", "Lat pulldown": "back", "Подъём на носки": "calves", "Подъём ног в висе": "core"
  };
  for (const [name, main] of Object.entries(expected)) assert.equal(exerciseMuscles({ name }).main, main, name);
  assert.equal(exerciseMuscles({ name: "Моё упражнение" }).main, null);
  assert.equal(exerciseMuscles({ name: "Гребля", category: "cardio" }).main, null);
  assert.deepEqual(exerciseMuscles({ name: "Моё упражнение", muscle: "back" }), { main: "back", assisting: [] });
});

test("weekly sets count helpers as half and skip warm-ups and old sets", () => {
  const exercises = [{ id: "bench", name: "Жим лёжа" }, { id: "x", name: "Моё" }];
  const sets = [strength("bench", 0), strength("bench", 6), strength("bench", 7), { ...strength("bench", 1), warmup: true }, strength("x", 1)];
  const result = weeklyMuscleSets(exercises, sets, NOW);
  assert.deepEqual(result, { muscles: [{ muscle: "chest", sets: 2 }, { muscle: "triceps", sets: 1 }, { muscle: "frontDelts", sets: 1 }], unassigned: 1 });
});

test("a chosen muscle survives a backup and nothing is added otherwise", () => {
  const state = migrateState({ schemaVersion: 9, exercises: [{ id: "a", name: "A", muscle: "back" }, { id: "b", name: "B", muscle: "oops" }], sets: [] });
  const restored = readBackup(JSON.stringify(state)).state;
  assert.equal(restored.exercises[0].muscle, "back");
  assert.equal("muscle" in restored.exercises[1], false);
});

test("a gap in one exercise is not a layoff while its muscle keeps training", () => {
  const exercises = [{ id: "bench", name: "Жим лёжа", equipmentType: "barbell", barWeight: 20 }, { id: "cross", name: "Кроссовер", equipmentType: "cable" }];
  const old = [strength("bench", 120), strength("bench", 120), strength("bench", 116), strength("bench", 116)];
  const active = [...old, ...[24, 17, 10, 3].map((days) => strength("cross", days, 20))];
  assert.equal(muscleKeptTraining(exercises, old, "bench", NOW), false);
  assert.equal(muscleKeptTraining(exercises, active, "bench", NOW), true);
  const away = recommendNextSet(buildCoachContext({ exercises, sets: old }, "bench", NOW));
  const switched = recommendNextSet(buildCoachContext({ exercises, sets: active }, "bench", NOW));
  assert.ok(away.reasonCodes.includes("layoff_return"));
  assert.deepEqual(switched.reasonCodes, ["exercise_break"]);
  assert.ok(switched.weight > away.weight && switched.weight < 60);
});

test("the last usual set goes closer to failure only for muscle ranges", () => {
  const sets = [[60, 11, 2], [60, 10, 2], [60, 9, 2]].map(([weight, reps, rir]) => ({ weight, reps, rir }));
  const history = [9, 6, 3].map((days) => ({ date: NOW - days * DAY, sets }));
  const advise = (count, extra = {}) => recommendNextSet({ historicalSessions: history, currentSets: sets.slice(0, count), increment: 2.5, now: NOW, ...extra });
  assert.equal(advise(1).targetRir, 2);
  const last = advise(2);
  assert.equal(last.targetRir, 1);
  assert.ok(last.reasonCodes.includes("final_set_closer"));
  assert.ok(last.targetReps + last.targetRir <= 12);
  const heavy = [5, 5, 5].map((reps) => ({ weight: 80, reps, rir: 2 }));
  const strengthGoal = recommendNextSet({ historicalSessions: [9, 6, 3].map((days) => ({ date: NOW - days * DAY, sets: heavy })), currentSets: heavy.slice(0, 2), config: { repMin: 4, repMax: 6 }, increment: 2.5, now: NOW });
  assert.equal(strengthGoal.targetRir, 2);
  const returning = recommendNextSet({ historicalSessions: history.map((item) => ({ ...item, date: item.date - 140 * DAY })), currentSets: [{ weight: 47.5, reps: 10, rir: 3 }], increment: 2.5, now: NOW });
  assert.equal(returning.targetRir, 3);
});

test("the personal load curve needs several pairs and moves towards the logged results", () => {
  // Built from a person with a curve of 44 and one repetition lost per set.
  const second = (reps) => ({ weight: 50, rir: 0, reps: 44 * ((60 * (1 + reps / 44)) / 50 - 1) - 1 });
  const sessions = (count) => Array.from({ length: count }, (_, index) => ({ sets: [{ weight: 60, reps: 6 + index % 3, rir: 0 }, second(6 + index % 3)] }));
  assert.equal(personalCurve(sessions(2)), 30);
  const some = personalCurve(sessions(4));
  const many = personalCurve(sessions(20));
  assert.ok(some > 32 && many > some && many <= 44);
});
