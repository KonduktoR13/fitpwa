import { DEFAULT_COACH_CONFIG } from "./engine.js";
import { muscleKeptTraining, priorMuscleWork } from "../muscles.js";

const EQUIPMENT_INCREMENTS = Object.freeze({
  barbell: 2.5,
  // Common commercial fixed dumbbells above 10 kg advance by 2 kg per hand.
  dumbbell: 2,
  cable: 5,
  machine: 5,
  smith: 2.5,
  other: 1
});

export function defaultWeightIncrement(equipmentType, dumbbellCount = 2) {
  const base = EQUIPMENT_INCREMENTS[equipmentType] || 1;
  return equipmentType === "dumbbell" ? base * Math.max(1, Math.min(2, Number(dumbbellCount) || 2)) : base;
}

export function coachSupported(exercise) {
  return Boolean(exercise) && exercise.equipmentType !== "cardio" && exercise.category !== "cardio";
}

function localDayKey(timestamp) {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// Weight stacks rarely follow the default step. When the step was never changed
// and the logged loads contradict it, use the spacing of those loads instead.
function inferredIncrement(exercise, sets) {
  const fallback = defaultWeightIncrement(exercise?.equipmentType, exercise?.dumbbellCount);
  const stored = Math.max(0.25, Number(exercise?.weightIncrement) || fallback);
  if (exercise?.fixedIncrement || (stored !== fallback && !exercise?.reviewStep) || !["cable", "machine", "other", "dumbbell"].includes(exercise?.equipmentType)) return stored;
  const loads = [...new Set(sets.filter(set => !set.warmup).map((set) => Math.round(Number(set.weight) * 100)).filter((load) => load > 0))].sort((a, b) => a - b);
  if (loads.length < 3) return stored;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const spacing = loads.slice(1).reduce((step, load) => gcd(step, load - loads[0]), 0) / 100;
  if (exercise.equipmentType === "dumbbell" && (spacing >= stored || !loads.some((w, i) => i && w - loads[i - 1] === Math.round(spacing * 100)))) return stored;
  return spacing >= 0.25 && spacing % stored !== 0 ? spacing : stored;
}

// A goal is only a named repetition range, so nothing extra has to be stored.
export const COACH_GOALS = Object.freeze({
  strength: { repMin: 4, repMax: 6 },
  muscle: { repMin: 8, repMax: 12 },
  accessory: { repMin: 10, repMax: 15 },
  raises: { repMin: 12, repMax: 20 },
  endurance: { repMin: 15, repMax: 20 }
});

export function coachGoal(repMin, repMax) {
  return Object.keys(COACH_GOALS).find((key) => COACH_GOALS[key].repMin === repMin && COACH_GOALS[key].repMax === repMax) || "custom";
}

export function exerciseCoachDefaults(exercise, sets = []) {
  const repMin = Math.max(1, Math.round(Number(exercise?.coachRepMin) || DEFAULT_COACH_CONFIG.repMin));
  return {
    increment: inferredIncrement(exercise, sets),
    repMin,
    repMax: Math.max(repMin, Math.round(Number(exercise?.coachRepMax) || DEFAULT_COACH_CONFIG.repMax)),
    targetRir: DEFAULT_COACH_CONFIG.targetRir
  };
}

export function buildCoachContext(state, exerciseId, now = Date.now(), draftWeight = null) {
  const exercise = state.exercises.find((item) => item.id === exerciseId);
  if (!coachSupported(exercise)) return { supported: false, exercise };
  const today = localDayKey(now);
  const grouped = new Map();
  (state.sets || [])
    .filter((set) => set.exerciseId === exerciseId && Boolean(set.platesOnly) === Boolean(exercise.platesOnly) && set.type !== "cardio" && !set.warmup && Number(set.createdAt) <= now)
    .sort((a, b) => a.createdAt - b.createdAt)
    .forEach((set) => {
      const key = localDayKey(set.createdAt);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push({
        weight: Number(set.weight),
        reps: Number(set.reps),
        rir: Number(set.reserve ?? Math.max(0, 10 - Number(set.effort || 10))),
        createdAt: Number(set.createdAt)
      });
    });
  const currentSets = grouped.get(today) || [];
  const historicalSessions = [...grouped.entries()]
    .filter(([key]) => key !== today)
    .map(([, sets]) => ({ date: sets[0]?.createdAt || 0, sets }));
  const defaults = exerciseCoachDefaults(exercise, [...grouped.values()].flat());
  // If this exercise usually follows presses, the observed performance already
  // includes that workload. Only discount unusually high preceding volume.
  const prior = time => priorMuscleWork(state.exercises, state.sets || [], exerciseId, time);
  const recent = historicalSessions.slice(-3).filter(s => now - s.date <= 42 * 86400000);
  const usual = recent.length >= 2 ? recent.map(s => prior(s.date)).sort((a,b) => a - b)[Math.floor((recent.length - 1) / 2)] : 0;
  const priorWork = Math.max(0, prior(now) - usual);
  return {
    supported: true,
    bodyweight: exercise.equipmentType === "bodyweight",
    exercise,
    historicalSessions,
    priorWork,
    availableWeights: exercise.platesOnly ? undefined : exercise.availableWeights,
    muscleActive: muscleKeptTraining(state.exercises, state.sets || [], exerciseId, now),
    currentSets,
    draftWeight: Number(draftWeight) || null,
    increment: defaults.increment,
    minWeight: ["barbell", "smith"].includes(exercise.equipmentType) ? Number(exercise.barWeight) || 0 : 0,
    config: {
      repMin: defaults.repMin,
      repMax: defaults.repMax,
      targetRir: defaults.targetRir
    },
    now
  };
}
