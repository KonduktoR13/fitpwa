import test from "node:test";
import assert from "node:assert/strict";
import { formatCoachRecommendation } from "../src/coach/messages.js";
import { COACH_ACTIONS, recommendNextSet, restAdvice } from "../src/coach/engine.js";
import { buildCoachContext, coachSupported, defaultWeightIncrement, exerciseCoachDefaults } from "../src/coach/context.js";

const NOW = Date.UTC(2026, 7, 11, 12);
const DAY = 86_400_000;

function set(weight, reps, rir, createdAt = NOW) {
  return { weight, reps, rir, createdAt };
}

function session(daysAgo, sets) {
  return { date: NOW - daysAgo * DAY, sets };
}

function recommend(overrides = {}) {
  return recommendNextSet({
    historicalSessions: [],
    currentSets: [],
    increment: 2.5,
    config: { repMin: 8, repMax: 12, targetRir: 2 },
    now: NOW,
    ...overrides
  });
}

test("exercise without history does not invent a starting weight", () => {
  const result = recommend();
  assert.equal(result.action, COACH_ACTIONS.INSUFFICIENT);
  assert.equal(result.weight, null);
  assert.equal(result.confidence.level, "low");
});

test("one previous session is repeated conservatively", () => {
  const result = recommend({ historicalSessions: [session(7, [set(50, 10, 2), set(50, 9, 2)])] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.equal(result.weight, 50);
  assert.equal(result.confidence.level, "low");
});

test("little history does not trigger progression", () => {
  const result = recommend({ historicalSessions: [
    session(14, [set(50, 12, 2), set(50, 12, 2)]),
    session(7, [set(50, 9, 1), set(50, 8, 1)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
});

test("stable work in target zone keeps weight", () => {
  const result = recommend({ historicalSessions: [
    session(21, [set(50, 10, 2), set(50, 9, 2)]),
    session(14, [set(50, 10, 2), set(50, 10, 1)]),
    session(7, [set(50, 11, 2), set(50, 10, 2)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.equal(result.weight, 50);
});

test("sustained top-of-range performance increases next-session starting weight once", () => {
  const result = recommend({ historicalSessions: [
    session(21, [set(50, 11, 2), set(50, 11, 2)]),
    session(14, [set(50, 12, 2), set(50, 12, 1)]),
    session(7, [set(50, 12, 3), set(50, 12, 2)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 52.5);
});

test("clearly easy early set can produce a bounded same-day increase", () => {
  const history = [28, 21, 14, 7].map((days) => session(days, [set(50, 10, 2), set(50, 9, 2)]));
  const result = recommend({ historicalSessions: history, currentSets: [set(50, 11, 5)] });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 52.5);
  assert.ok(result.reasonCodes.includes("same_day_adjustment"));
});

test("too-heavy first set drops to a load that fits the range", () => {
  const result = recommend({
    historicalSessions: [session(7, [set(50, 10, 2), set(50, 9, 2)])],
    currentSets: [set(55, 6, 0)]
  });
  assert.equal(result.action, COACH_ACTIONS.DECREASE);
  assert.equal(result.weight, 47.5);
  assert.ok(result.targetReps >= 8);
});

test("early zero RIR never increases load", () => {
  const result = recommend({
    historicalSessions: [session(7, [set(50, 10, 2), set(50, 9, 2)])],
    currentSets: [set(50, 8, 0)]
  });
  assert.notEqual(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.targetRir, 2);
});

test("normal set-to-set decline holds weight", () => {
  const history = [21, 14, 7].map((days) => session(days, [set(50, 11, 2), set(50, 10, 2), set(50, 9, 1)]));
  const result = recommend({ historicalSessions: history, currentSets: [set(50, 11, 2), set(50, 10, 2)] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.equal(result.weight, 50);
});

test("excessive drop with minimal reserve ends the exercise", () => {
  const result = recommend({ currentSets: [set(50, 12, 2), set(50, 2, 1)] });
  assert.equal(result.action, COACH_ACTIONS.FINISH);
});

test("unusually bad day reduces the early load", () => {
  const history = [21, 14, 7].map((days) => session(days, [set(60, 10, 2), set(60, 9, 2)]));
  const result = recommend({ historicalSessions: history, currentSets: [set(60, 7, 1)] });
  assert.equal(result.action, COACH_ACTIONS.DECREASE);
  assert.equal(result.weight, 55);
});

test("unusually good day changes only the next set today", () => {
  const history = [21, 14, 7].map((days) => session(days, [set(50, 10, 2), set(50, 9, 2)]));
  const sameDay = recommend({ historicalSessions: history, currentSets: [set(50, 12, 4)] });
  const nextSession = recommend({ historicalSessions: history });
  assert.equal(sameDay.action, COACH_ACTIONS.INCREASE);
  assert.equal(nextSession.action, COACH_ACTIONS.HOLD);
});

test("single anomalously good historical session cannot progress starting weight", () => {
  const result = recommend({ historicalSessions: [
    session(21, [set(50, 9, 2), set(50, 9, 1)]),
    session(14, [set(50, 9, 2), set(50, 8, 2)]),
    session(7, [set(50, 12, 4), set(50, 12, 3)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
});

test("a newly adopted higher weight is consolidated", () => {
  const result = recommend({ historicalSessions: [
    session(14, [set(50, 12, 2), set(50, 12, 2)]),
    session(7, [set(52.5, 10, 2), set(52.5, 9, 1)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.equal(result.weight, 52.5);
  assert.ok(result.reasonCodes.includes("consolidate_new_weight"));
});

test("successful consolidation can progress on a later session", () => {
  const result = recommend({ historicalSessions: [
    session(21, [set(50, 12, 2), set(50, 12, 2)]),
    session(14, [set(52.5, 12, 2), set(52.5, 12, 2)]),
    session(7, [set(52.5, 12, 2), set(52.5, 12, 1)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 55);
});

test("zero RIR after productive work recommends a back-off", () => {
  const result = recommend({ currentSets: [set(50, 11, 2), set(50, 10, 0)] });
  assert.equal(result.action, COACH_ACTIONS.BACK_OFF);
  assert.equal(result.weight, 47.5);
  assert.equal(result.targetRir, 2);
  assert.ok(result.targetReps < 10);
});

test("two consecutive zero-RIR sets recommend finish", () => {
  const result = recommend({ currentSets: [set(50, 10, 2), set(50, 9, 0), set(47.5, 9, 0)] });
  assert.equal(result.action, COACH_ACTIONS.FINISH);
  assert.equal(result.weight, null);
});

test("typical set count contributes to finish only with low RIR and a same-load drop", () => {
  const history = [21, 14, 7].map((days) => session(days, [set(50, 11, 2), set(50, 10, 2), set(50, 9, 1), set(50, 9, 1)]));
  const freshAtTypicalCount = recommend({ historicalSessions: history, currentSets: [set(50, 10, 2), set(50, 10, 2), set(50, 10, 2), set(50, 10, 2)] });
  const fatiguedAtTypicalCount = recommend({ historicalSessions: history, currentSets: [set(50, 11, 2), set(50, 10, 2), set(50, 9, 1), set(50, 8, 1)] });
  assert.equal(freshAtTypicalCount.action, COACH_ACTIONS.HOLD);
  assert.equal(fatiguedAtTypicalCount.action, COACH_ACTIONS.FINISH);
});

test("subjectively strange RIR does not authorize an increase", () => {
  const history = [28, 21, 14, 7].map((days) => session(days, [set(50, 10, 2), set(50, 9, 2)]));
  const result = recommend({ historicalSessions: history, currentSets: [set(50, 9, 8)] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
});

test("all load changes use the configured equipment increment", () => {
  const history = [21, 14, 7].map((days) => session(days, [set(42, 12, 2), set(42, 12, 2)]));
  const result = recommend({ historicalSessions: history, increment: 5 });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 47);
});

test("a user-entered weight is retained when history is absent", () => {
  const result = recommend({ draftWeight: 35 });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.equal(result.weight, 35);
  assert.equal(result.confidence.level, "low");
});

test("conflicting sessions resolve conservatively", () => {
  const result = recommend({ historicalSessions: [
    session(21, [set(50, 12, 3), set(50, 12, 2)]),
    session(14, [set(50, 6, 0), set(50, 7, 1)]),
    session(7, [set(50, 12, 3), set(50, 12, 2)])
  ] });
  assert.equal(result.action, COACH_ACTIONS.HOLD);
  assert.notEqual(result.confidence.level, "high");
});

test("history cannot inflate an equipment default increment", () => {
  assert.equal(defaultWeightIncrement("barbell"), 2.5);
  assert.equal(defaultWeightIncrement("smith"), 2.5);
  assert.equal(defaultWeightIncrement("dumbbell", 2), 4);
  assert.equal(defaultWeightIncrement("dumbbell", 1), 2);
  const defaults = exerciseCoachDefaults({ equipmentType: "barbell" });
  assert.equal(defaults.increment, 2.5);
});

test("paired dumbbell coach uses total load and the pair increment", () => {
  const result = recommend({
    increment: defaultWeightIncrement("dumbbell", 2),
    historicalSessions: [
      session(21, [set(44, 12, 2), set(44, 12, 2)]),
      session(14, [set(44, 12, 2), set(44, 12, 2)]),
      session(7, [set(44, 12, 2), set(44, 12, 2)])
    ]
  });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 48);
});

test("cardio is unsupported, bodyweight is supported", () => {
  assert.equal(coachSupported({ equipmentType: "cardio", category: "cardio" }), false);
  assert.equal(coachSupported({ equipmentType: "bodyweight", category: "core" }), true);
  assert.equal(coachSupported({ equipmentType: "barbell", category: "push" }), true);
});

test("context excludes warm-ups, future sets and other exercises", () => {
  const exercise = { id: "bench", category: "push", equipmentType: "barbell", weightIncrement: 2.5, coachRepMin: 8, coachRepMax: 12 };
  const state = {
    exercises: [exercise],
    sets: [
      { type: "strength", exerciseId: "bench", weight: 20, reps: 10, reserve: 8, warmup: true, createdAt: NOW - DAY },
      { type: "strength", exerciseId: "bench", weight: 50, reps: 10, reserve: 2, warmup: false, createdAt: NOW - DAY },
      { type: "strength", exerciseId: "bench", weight: 60, reps: 10, reserve: 2, warmup: false, createdAt: NOW + DAY },
      { type: "strength", exerciseId: "other", weight: 80, reps: 10, reserve: 2, warmup: false, createdAt: NOW - DAY }
    ]
  };
  const context = buildCoachContext(state, "bench", NOW);
  assert.equal(context.historicalSessions.length, 1);
  assert.equal(context.historicalSessions[0].sets.length, 1);
  assert.equal(context.historicalSessions[0].sets[0].weight, 50);
});

const repeat = (daysList, sets) => daysList.map((days) => session(days, sets));

test("targets never ask for more than the last set showed", () => {
  for (let reps = 5; reps <= 14; reps += 1) for (let rir = 0; rir <= 4; rir += 1) {
    const result = recommend({ currentSets: [set(60, 11, 2), set(60, reps, rir)] });
    if (result.weight !== 60) continue;
    assert.ok(result.targetReps + result.targetRir <= reps + rir, `${reps}@${rir}`);
  }
});

test("ordinary fatigue in later sets does not block progression", () => {
  const result = recommend({ historicalSessions: repeat([10, 6, 3], [set(60, 12, 2), set(60, 11, 1), set(60, 10, 1)]) });
  assert.equal(result.action, COACH_ACTIONS.INCREASE);
  assert.equal(result.weight, 62.5);
});

test("plateau suggests one lighter session and then the old weight", () => {
  const flat = [set(60, 9, 2), set(60, 9, 1), set(60, 8, 1)];
  const history = repeat([20, 16, 12, 8], flat);
  const lighter = recommend({ historicalSessions: history });
  assert.ok(lighter.reasonCodes.includes("plateau_variation"));
  assert.ok(lighter.weight < 60);
  const back = recommend({ historicalSessions: [...history, session(4, [set(lighter.weight, 12, 2)])] });
  assert.ok(back.reasonCodes.includes("plateau_return"));
  assert.equal(back.weight, 60);
});

test("long layoff: lighter start, two sets, then a fast climb to the old weight", () => {
  const history = repeat([145, 141, 137], [set(60, 10, 3), set(60, 10, 2)]);
  const first = recommend({ historicalSessions: history });
  assert.equal(first.weight, 47.5);
  assert.deepEqual(first.targetRir, { min: 3, max: 4 });
  const second = recommend({ historicalSessions: history, currentSets: [set(47.5, 12, 4)] });
  assert.equal(second.action, COACH_ACTIONS.HOLD);
  assert.equal(recommend({ historicalSessions: history, currentSets: [set(47.5, 10, 4), set(47.5, 10, 3)] }).action, COACH_ACTIONS.FINISH);

  const sessions = [...history];
  let weight = 47.5;
  let count = 0;
  while (weight < 60 && count < 10) {
    sessions.push({ date: NOW + count * 3 * DAY, sets: [set(weight, 10, 3), set(weight, 10, 2)] });
    count += 1;
    const next = recommend({ historicalSessions: sessions, now: NOW + count * 3 * DAY });
    assert.ok(next.weight > weight && next.weight <= 60);
    weight = next.weight;
  }
  assert.equal(weight, 60);
  assert.ok(count >= 3 && count <= 6, `${count} sessions`);
});

test("a hard session after a layoff does not add weight", () => {
  const history = [session(140, [set(60, 10, 2)]), session(3, [set(47.5, 8, 0), set(47.5, 7, 0)])];
  assert.notEqual(recommend({ historicalSessions: history }).action, COACH_ACTIONS.INCREASE);
});

test("the advice never goes below the empty bar", () => {
  const result = recommend({ minWeight: 20, historicalSessions: [session(200, [set(22.5, 10, 2)])] });
  assert.ok(result.reasonCodes.includes("lighter_needed"));
  assert.equal(result.weight, null);
  const feasible = recommend({ minWeight: 20, historicalSessions: [session(200, [set(22.5, 15, 3)])] });
  assert.equal(feasible.weight, 20);
});

test("a coarse weight stack keeps the load and trims repetitions", () => {
  const result = recommend({ increment: 6, currentSets: [set(42, 10, 1), set(42, 10, 0)] });
  assert.equal(result.weight, 42);
  assert.ok(result.targetReps <= 8);
});

test("bodyweight work progresses by repetitions and never goes below zero", () => {
  const start = recommend({ bodyweight: true });
  assert.deepEqual([start.action, start.weight], [COACH_ACTIONS.HOLD, 0]);
  const next = recommend({ bodyweight: true, historicalSessions: [session(4, [set(0, 9, 2), set(0, 8, 2)])] });
  assert.deepEqual([next.weight, next.targetReps], [0, 10]);
  const tired = recommend({ bodyweight: true, currentSets: [set(0, 8, 2), set(0, 6, 0)] });
  assert.equal(tired.weight, 0);
  assert.ok(tired.targetReps < 6);
});

test("rest advice uses personal rest and ignores sets logged afterwards", () => {
  const sets = [0, 180, 360, 540].map((seconds) => set(50, 10, 2, NOW - DAY + seconds * 1000));
  const input = { historicalSessions: [{ date: NOW - DAY, sets }], config: { repMax: 12 }, now: NOW };
  const advice = restAdvice({ ...input, currentSets: [set(50, 10, 2, NOW - 50_000)] });
  assert.deepEqual([advice.elapsed, advice.target, advice.personal], [50, 180, true]);
  assert.equal(restAdvice({ ...input, currentSets: [set(50, 10, 2, NOW - 200_000)] }), null);
});

test("every reason has text in both languages without broken values", () => {
  const sets = [set(60, 12, 4), set(60, 10, 2), set(60, 8, 0), set(60, 6, 1)];
  const histories = [[], repeat([140], sets), repeat([30], sets), repeat([8, 4], [sets[0]]), repeat([16, 12, 8, 4], [sets[1]]),
    [session(140, [sets[1]]), session(3, [set(47.5, 10, 3)])]];
  for (const historicalSessions of histories) for (let count = 0; count <= 8; count += 1) for (const bodyweight of [false, true]) {
    const result = recommend({ historicalSessions, bodyweight, currentSets: Array.from({ length: count }, (_, index) => sets[index % 4]) });
    for (const language of ["ru", "et"]) {
      const { explanation } = formatCoachRecommendation(result, language);
      assert.ok(explanation && !/undefined|NaN|null/.test(explanation), explanation);
    }
    if (result.reps) assert.ok(result.weight >= 0 && result.targetReps >= 1);
  }
});
