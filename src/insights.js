// Pure functions that turn saved sets into feedback: records, comparisons with
// the previous workout and weekly consistency. No DOM, no storage.
import { reserveValue } from "./data.js";

const DAY_MS = 86_400_000;
const EPSILON = 0.05;

export function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function estimatedE1rm(set) {
  return set.weight * (1 + (set.reps + reserveValue(set)) / 30);
}

export function validE1rmSet(set) {
  return (
    set?.type === "strength" &&
    !set.warmup && !set.platesOnly &&
    Number(set.weight) > 0 &&
    Number(set.reps) > 0 &&
    reserveValue(set) >= 0 &&
    set.reps + reserveValue(set) <= 15
  );
}

function workSets(sets) {
  return sets
    .filter((set) => set.type === "strength" && !set.warmup)
    .sort((a, b) => a.createdAt - b.createdAt);
}

// A record needs an earlier day to beat. RIR is subjective, so an estimated
// maximum only counts as a record when the set was reasonably close to failure.
export function assessSet(set, exerciseSets) {
  if (!set || set.type !== "strength" || set.warmup) return null;
  const day = dayKey(set.createdAt);
  const work = workSets(exerciseSets).filter((item) => Boolean(item.platesOnly) === Boolean(set.platesOnly) && item.id !== set.id && item.createdAt <= set.createdAt);
  const earlier = work.filter((item) => dayKey(item.createdAt) !== day);
  if (!earlier.length) return { kind: "first" };

  const maxWeight = Math.max(...work.map((item) => item.weight));
  if (set.weight > maxWeight) return { kind: "record", metric: "weight", value: set.weight, delta: set.weight - maxWeight };

  const sameOrHeavier = work.filter((item) => item.weight >= set.weight).map((item) => item.reps);
  const usedBefore = earlier.some((item) => item.weight === set.weight);
  if (usedBefore && set.reps > Math.max(...sameOrHeavier)) {
    return { kind: "record", metric: "reps", value: set.reps, delta: set.reps - Math.max(...sameOrHeavier) };
  }

  if (validE1rmSet(set) && reserveValue(set) <= 3) {
    const best = Math.max(0, ...work.filter(validE1rmSet).map(estimatedE1rm));
    const value = estimatedE1rm(set);
    if (best > 0 && value > best + EPSILON) return { kind: "record", metric: "e1rm", value, delta: value - best };
  }

  const previousDay = dayKey(earlier.at(-1).createdAt);
  const index = work.filter((item) => dayKey(item.createdAt) === day).length;
  const target = earlier.filter((item) => dayKey(item.createdAt) === previousDay)[index];
  if (!target) return { kind: "extra" };
  if (target.weight === set.weight) {
    const reps = set.reps - target.reps;
    const rir = reserveValue(set) - reserveValue(target);
    if (reps !== 0) return { kind: reps > 0 ? "better" : "below", metric: "reps", delta: reps };
    if (rir !== 0) return { kind: rir > 0 ? "better" : "below", metric: "rir", delta: rir };
    return { kind: "equal" };
  }
  const delta = set.weight - target.weight;
  if (set.platesOnly) return { kind: delta > 0 ? "better" : "below", metric: "weight", delta };
  const change = estimatedE1rm(set) - estimatedE1rm(target);
  return { kind: change > EPSILON ? "better" : change < -EPSILON ? "below" : "equal", metric: "weight", delta };
}

// The fewest repetitions that make the next set a weight or repetition record,
// if that is at most one above the advised number.
export function recordTarget(weight, reps, exerciseSets, now = Date.now()) {
  for (const candidate of [reps, reps + 1]) {
    const result = assessSet({ id: "", type: "strength", weight, platesOnly: exerciseSets[0]?.platesOnly, reps: candidate, reserve: 10, createdAt: now }, exerciseSets);
    if (result?.kind === "record") return candidate;
  }
  return null;
}

export function recordSetIds(sets) {
  const byExercise = new Map();
  sets.forEach((set) => {
    if (!byExercise.has(set.exerciseId)) byExercise.set(set.exerciseId, []);
    byExercise.get(set.exerciseId).push(set);
  });
  const ids = new Set();
  byExercise.forEach((items) => items.forEach((set) => {
    if (assessSet(set, items)?.kind === "record") ids.add(set.id);
  }));
  return ids;
}

// Verdict for one exercise on one day compared with its previous workout.
export function assessSession(daySets, exerciseSets) {
  const work = workSets(daySets);
  if (!work.length) return null;
  const day = dayKey(work[0].createdAt);
  const earlier = workSets(exerciseSets).filter((set) => Boolean(set.platesOnly) === Boolean(work[0].platesOnly) && dayKey(set.createdAt) < day);
  const records = work.filter((set) => assessSet(set, exerciseSets)?.kind === "record").length;
  if (!earlier.length) return { kind: "first", records: 0, setCount: work.length, previousCount: 0 };
  const previousDay = dayKey(earlier.at(-1).createdAt);
  const previous = earlier.filter((set) => dayKey(set.createdAt) === previousDay);
  const volume = (items) => items.reduce((sum, set) => sum + set.weight * set.reps, 0);
  const best = (items) => Math.max(0, ...items.filter(validE1rmSet).map(estimatedE1rm));
  const strength = best(work) && best(previous) ? best(work) / best(previous) - 1 : null;
  const kind = records ? "record"
    : strength == null ? "done"
      : strength > 0.01 ? "better"
        : strength < -0.04 ? "lighter" : "steady";
  return {
    kind,
    records,
    strength,
    setCount: work.length,
    previousCount: previous.length,
    volume: volume(work),
    previousVolume: volume(previous)
  };
}

function weekStart(ts) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

export function weeklyActivity(sets, now = Date.now(), count = 12) {
  const byWeek = new Map();
  sets.forEach((set) => {
    const key = dayKey(weekStart(set.createdAt));
    if (!byWeek.has(key)) byWeek.set(key, { days: new Set(), tonnage: 0 });
    const week = byWeek.get(key);
    week.days.add(dayKey(set.createdAt));
    if (set.type === "strength" && !set.warmup) week.tonnage += set.weight * set.reps;
  });
  const current = weekStart(now);
  const at = (offset) => new Date(current.getFullYear(), current.getMonth(), current.getDate() - offset * 7);
  const weeks = Array.from({ length: count }, (_, index) => {
    const start = at(count - 1 - index);
    const week = byWeek.get(dayKey(start));
    return { start: start.getTime(), workouts: week?.days.size || 0, tonnage: week?.tonnage || 0 };
  });
  // The running week does not break the streak until it is over.
  let streak = 0;
  for (let offset = byWeek.has(dayKey(current)) ? 0 : 1; byWeek.has(dayKey(at(offset))); offset += 1) streak += 1;
  return { weeks, streak };
}

export function nextMilestone(value) {
  if (!(value > 0)) return null;
  const step = value < 50 ? 5 : 10;
  const from = Math.floor(value / step + 1e-9) * step;
  return { from, target: from + step, progress: (value - from) / step };
}

export function daysSince(ts, now = Date.now()) {
  const start = (value) => { const d = new Date(value); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  return Math.round((start(now) - start(ts)) / DAY_MS);
}
