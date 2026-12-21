import { DEFAULT_COACH_CONFIG } from "./engine.js";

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
  return Boolean(exercise) && !["cardio", "bodyweight"].includes(exercise.equipmentType) && exercise.category !== "cardio";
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
  if (stored !== fallback || !["cable", "machine", "other"].includes(exercise?.equipmentType)) return stored;
  const loads = [...new Set(sets.map((set) => Math.round(Number(set.weight) * 100)).filter((load) => load > 0))].sort((a, b) => a - b);
  if (loads.length < 3) return stored;
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const spacing = loads.slice(1).reduce((step, load) => gcd(step, load - loads[0]), 0) / 100;
  return spacing >= 1 && spacing % stored !== 0 ? spacing : stored;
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
    .filter((set) => set.exerciseId === exerciseId && set.type !== "cardio" && !set.warmup && Number(set.createdAt) <= now)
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
  const defaults = exerciseCoachDefaults(exercise, (state.sets || []).filter((set) => set.exerciseId === exerciseId));
  return {
    supported: true,
    exercise,
    historicalSessions,
    currentSets,
    draftWeight: Number(draftWeight) || null,
    increment: defaults.increment,
    config: {
      repMin: defaults.repMin,
      repMax: defaults.repMax,
      targetRir: defaults.targetRir
    },
    now
  };
}
