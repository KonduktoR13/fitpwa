import { defaultWeightIncrement } from "./coach/context.js";
import { MUSCLES } from "./muscles.js";
import { defaultRange, weightList } from "./coach/equipment.js";

export const DATA_VERSION = 11;

export function uid() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function isRowingExercise(exercise) {
  return /греб|гребл|row/i.test(exercise?.name || "");
}

export function defaultDumbbellCount(name = "") {
  return /тяга гантели|one[- ]arm|single[- ]arm/i.test(name) ? 1 : 2;
}

export function exerciseDumbbellCount(exercise) {
  if (exercise?.equipmentType !== "dumbbell") return 1;
  return Math.max(1, Math.min(2, Math.round(Number(exercise.dumbbellCount) || defaultDumbbellCount(exercise.name))));
}

export function reserveValue(set) {
  if (set.reserve != null) return set.reserve;
  if (set.effort == null) return 0;
  return Math.max(0, Math.min(10, 10 - set.effort));
}

export function migrateState(input, { language = "ru" } = {}) {
  const previousDataVersion = Number(input.schemaVersion) || 1;
  const migrated = {
    schemaVersion: DATA_VERSION,
    exercises: [],
    sets: [],
    dayNotes: {},
    settings: { unit: "кг", autoUpdateCheck: true, language, favoriteExerciseIds: [], restTimerEnabled: false, restTimerSeconds: 90 },
    ...input
  };
  migrated.schemaVersion = DATA_VERSION;
  migrated.settings = { unit: "кг", autoUpdateCheck: true, language, favoriteExerciseIds: [], restTimerEnabled: false, restTimerSeconds: 90, ...(input.settings || {}) };
  migrated.settings.favoriteExerciseIds = Array.isArray(migrated.settings.favoriteExerciseIds) ? migrated.settings.favoriteExerciseIds : [];
  migrated.settings.restTimerSeconds = Math.max(15, Math.min(600, Number(migrated.settings.restTimerSeconds) || 90));
  migrated.dayNotes = input.dayNotes && typeof input.dayNotes === "object" ? input.dayNotes : {};
  const trained = new Set((input.sets || []).filter(s => s && !s.warmup).map(s => s.exerciseId));
  migrated.exercises = (input.exercises || []).filter((exercise) => exercise && typeof exercise === "object").map((exercise) => {
    const name = exercise.name === "Гребля 3000 м" ? "Гребля" : exercise.name || "Упражнение";
    const equipmentType = exercise.equipmentType || "other";
    const dumbbellCount = equipmentType === "dumbbell"
      ? Math.max(1, Math.min(2, Math.round(Number(exercise.dumbbellCount) || defaultDumbbellCount(name))))
      : 1;
    let weightIncrement = Math.max(0.25, Number(exercise.weightIncrement) || defaultWeightIncrement(equipmentType, dumbbellCount));
    // Before v8 dumbbell entries represented one hand. Paired exercises now use
    // total external load, so both the historical load and its step scale by two.
    if (previousDataVersion < 8 && Number(exercise.weightIncrement) > 0 && equipmentType === "dumbbell" && dumbbellCount === 2) {
      weightIncrement *= 2;
    }
    // v8–9 could double an already paired default to 8. When the journal
    // has no evidence either way, preserve the saved step and flag it for review.
    const reviewStep = (exercise.reviewStep || (previousDataVersion >= 8 && previousDataVersion < 10)) &&
      equipmentType === "dumbbell" && dumbbellCount === 2 && weightIncrement === 8;
    const french = /француз|skull crusher|french press/i.test(name);
    const oldDefault = previousDataVersion < 10 && !trained.has(exercise.id) &&
      exercise.coachRepMin === 8 && exercise.coachRepMax === 12;
    const [low, high] = defaultRange(name);
    const repMin = oldDefault ? low : Math.max(1, Math.round(Number(exercise.coachRepMin) || low));
    const repMax = oldDefault ? high : Math.max(repMin, Math.round(Number(exercise.coachRepMax) || high));
    const bar = exercise.barWeight;
    const unknownBar = bar === null || bar === "" || (french && (bar == null || (previousDataVersion < 10 && Number(bar) === 20)));
    const loads = weightList(exercise.availableWeights);
    return {
      id: exercise.id || uid(),
      name,
      category: exercise.category || "other",
      equipmentType,
      dumbbellCount,
      barWeight: ["barbell", "smith"].includes(equipmentType)
        ? unknownBar ? null : Number.isFinite(Number(bar)) ? Math.max(0, Number(bar)) : 20
        : 0,
      icon: exercise.icon || "🏋️",
      image: exercise.image || "",
      ...(exercise.image && exercise.useCustomImage === true ? { useCustomImage: true } : {}),
      weightIncrement,
      ...(reviewStep ? { reviewStep: true } : {}),
      ...(unknownBar && ["barbell", "smith"].includes(equipmentType) && exercise.platesOnly === true ? { platesOnly: true } : {}),
      ...(loads.length ? { availableWeights: loads } : {}),
      ...(exercise.fixedIncrement === true ? { fixedIncrement: true } : {}),
      coachRepMin: repMin,
      coachRepMax: repMax,
      // Only present when chosen by hand; otherwise the name decides.
      ...(MUSCLES.includes(exercise.muscle) ? { muscle: exercise.muscle } : {}),
      createdAt: exercise.createdAt || Date.now()
    };
  });
  // Only very old data predates rowing. Later data without it means the user deleted it.
  if (previousDataVersion < 6 && !migrated.exercises.some((exercise) => isRowingExercise(exercise))) {
    migrated.exercises.push({
      id: uid(),
      name: "Гребля",
      category: "cardio",
      equipmentType: "cardio",
      dumbbellCount: 1,
      barWeight: 0,
      icon: "🚣",
      image: "",
      weightIncrement: defaultWeightIncrement("cardio"),
      coachRepMin: 8,
      coachRepMax: 12,
      createdAt: Date.now()
    });
  }
  migrated.sets = (input.sets || [])
    .filter((set) => {
      if (!set || typeof set !== "object") return false;
      const cardio = set.type === "cardio" || set.durationSec != null || set.distanceM != null || set.durationMin != null || set.distanceKm != null;
      const strength = Number.isFinite(Number(set.weight)) && Number.isFinite(Number(set.reps));
      return set.exerciseId && (cardio || strength);
    })
    .map((set) => {
      if (set.type === "cardio" || set.durationSec != null || set.distanceM != null || set.durationMin != null || set.distanceKm != null) {
        const durationSec = set.durationSec != null
          ? Number(set.durationSec)
          : (Number(set.durationMin) || 0) * 60;
        const distanceM = set.distanceM != null
          ? Number(set.distanceM)
          : (Number(set.distanceKm) || 0) * 1000;
        const next = {
          id: set.id || uid(),
          type: "cardio",
          exerciseId: set.exerciseId,
          durationSec: Math.max(0, Math.round(Number.isFinite(durationSec) ? durationSec : 0)),
          distanceM: Math.max(0, Math.round(Number.isFinite(distanceM) ? distanceM : 0)),
          setting: set.setting != null ? String(set.setting) : "",
          note: set.note != null ? String(set.note) : "",
          createdAt: set.createdAt || Date.now()
        };
        if (set.updatedAt) next.updatedAt = set.updatedAt;
        return next;
      }
      const reserve = set.reserve != null ? Number(set.reserve) : reserveValue(set);
      const exercise = migrated.exercises.find((item) => item.id === set.exerciseId);
      const legacyPairMultiplier = previousDataVersion < 8 && exercise?.equipmentType === "dumbbell" && exerciseDumbbellCount(exercise) === 2 ? 2 : 1;
      const next = {
        id: set.id || uid(),
        type: "strength",
        exerciseId: set.exerciseId,
        weight: Number(set.weight) * legacyPairMultiplier,
        ...(set.platesOnly === true ? { platesOnly: true } : {}),
        reps: Number(set.reps),
        // A warm-up may be saved without RIR; keep it unknown instead of "0, to failure".
        reserve: set.warmup && set.reserve == null && set.effort == null
          ? null
          : Math.max(0, Math.min(10, Number.isFinite(reserve) ? reserve : 0)),
        warmup: Boolean(set.warmup),
        note: set.note != null ? String(set.note) : "",
        createdAt: set.createdAt || Date.now()
      };
      if (set.updatedAt) next.updatedAt = set.updatedAt;
      return next;
    });
  return migrated;
}

// Reads a backup made by any released version. Throws an Error whose message is
// "format" (not our file) or "newer" (made by a later data version).
export function readBackup(text, options) {
  let input;
  try {
    input = JSON.parse(text);
  } catch {
    throw new Error("format");
  }
  if (!input || typeof input !== "object" || !Array.isArray(input.exercises) || !Array.isArray(input.sets)) throw new Error("format");
  if (Number(input.schemaVersion) > DATA_VERSION) throw new Error("newer");
  const migrated = migrateState(input, options);
  // The file being read is itself a backup made at that moment.
  const exportedAt = Date.parse(input.exportedAt);
  if (exportedAt) migrated.settings.lastExportAt = Math.max(exportedAt, Number(migrated.settings.lastExportAt) || 0);
  delete migrated.exportedAt;
  if (!migrated.exercises.length) throw new Error("format");
  return { state: migrated, skippedSets: input.sets.length - migrated.sets.length };
}
