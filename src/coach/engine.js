import { adjacentLoad, weightList } from "./equipment.js";

export const COACH_ACTIONS = Object.freeze({
  HOLD: "hold",
  INCREASE: "increase",
  DECREASE: "decrease",
  BACK_OFF: "back_off",
  FINISH: "finish",
  INSUFFICIENT: "insufficient_data"
});

export const DEFAULT_COACH_CONFIG = Object.freeze({
  repMin: 8,
  repMax: 12,
  targetRir: 2,
  historyLimit: 5,
  longGapDays: 21,
  layoffDays: 42,
  returnSets: 2,
  returnRir: 3,
  finalSetRir: 1,
  plateauSessions: 4,
  defaultSetLoss: 1,
  maxDrop: 0.15,
  coarseStep: 0.08,
  severeRetention: 0.8
});

const DAY_MS = 86_400_000;
// Body mass is not recorded. A nominal value only scales how much an added
// plate matters; it is never shown and never treated as the user's weight.
const NOMINAL_BODY_LOAD = 70;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

function median(values) {
  const sorted = values.filter(Number.isFinite).slice().sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function validSet(set, base = 0) {
  return Number(set?.weight) + base > 0 && Number(set?.reps) > 0 && Number.isFinite(Number(set?.rir));
}

// Comparison of whole sets: RIR is subjective, so it gets half the influence.
export function coachPerformance(set, base = 0) {
  if (!validSet(set, base)) return null;
  return (Number(set.weight) + base) * (1 + (Number(set.reps) + 0.5 * clamp(Number(set.rir), 0, 4)) / 30);
}

// Repetitions possible to failure. Reports above 4 RIR are too unreliable to use in full.
function capacity(set) {
  return Number(set.reps) + clamp(Number(set.rir), 0, 4);
}

// The same strength expressed as repetitions to failure at another load.
// A curve of 30 is the Epley relation.
function capacityAt(reps, load, otherLoad, curve = 30) {
  return curve * ((load * (1 + reps / curve)) / otherLoad - 1);
}

// How many repetitions a change of load really costs this person in this
// exercise. Neighbouring sets of one workout at different loads are fitted, and
// the pull towards 30 keeps a few noisy pairs from moving the result far.
export function personalCurve(sessions, currentSets = [], loss = DEFAULT_COACH_CONFIG.defaultSetLoss) {
  let pairs = 0;
  let weight = 0;
  let sum = 0;
  const usable = (set) => Number(set.rir) <= 4 && capacity(set) <= 20;
  [...sessions.map((session) => session.sets), currentSets].forEach((sets) => sets.slice(1).forEach((set, index) => {
    const previous = sets[index];
    const ratio = Number(previous.weight) / Number(set.weight);
    const rest = (Number(set.createdAt) - Number(previous.createdAt)) / 1000;
    if (ratio === 1 || Math.abs(ratio - 1) > 0.3 || !usable(set) || !usable(previous) || (rest > 0 && rest < 60)) return;
    pairs += 1;
    weight += (ratio - 1) ** 2;
    sum += (ratio - 1) * (capacity(set) + loss - capacity(previous) * ratio);
  }));
  if (pairs < 3) return 30;
  return clamp((30 * 0.12 + sum) / (0.12 + weight), 20, 50);
}

function primaryWeight(sets) {
  const counts = new Map();
  sets.forEach((set) => counts.set(Number(set.weight), (counts.get(Number(set.weight)) || 0) + 1));
  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || right[0] - left[0])[0]?.[0] ?? null;
}

function summarizeSession(session, config, base) {
  const sets = (session.sets || session).filter((set) => validSet(set, base));
  const primary = primaryWeight(sets);
  const primarySets = sets.filter((set) => Number(set.weight) === primary);
  const opener = primarySets[0];
  const typicalReps = median(primarySets.map((set) => Number(set.reps)));
  const typicalRir = median(primarySets.map((set) => Number(set.rir)));
  return {
    date: Number(session.date || sets[0]?.createdAt || 0),
    sets,
    primaryWeight: primary,
    opener,
    // The first set shows strength; later sets mostly show fatigue, so they
    // only have to stay inside the range.
    supportsIncrease: Boolean(opener) && Number(opener.reps) >= config.repMax - 1 &&
      capacity(opener) >= config.repMax + config.targetRir && typicalReps >= config.repMin,
    tooHeavy: Boolean(opener) && typicalReps < config.repMin && typicalRir <= 1
  };
}

// Repetitions usually lost from one set to the next at the same weight.
function setLoss(sessions, currentSets, config) {
  const losses = [];
  [...sessions.map((session) => session.sets), currentSets].forEach((sets) => sets.slice(1).forEach((set, index) => {
    const previous = sets[index];
    const rest = (Number(set.createdAt) - Number(previous.createdAt)) / 1000;
    // Seconds between records mean they were typed in later or barely rested.
    if (Number(set.weight) !== Number(previous.weight) || (rest > 0 && rest < 60)) return;
    losses.push(capacity(previous) - capacity(set));
  }));
  if (losses.length < 4) return config.defaultSetLoss;
  return clamp(losses.reduce((sum, value) => sum + value, 0) / losses.length, 0.5, 2.5);
}

function historicalConsistency(sessions) {
  const recent = sessions.slice(-3).map((session) => session.primaryWeight);
  if (recent.length < 2) return false;
  return Math.max(...recent) / Math.max(Math.min(...recent), 1) <= 1.1;
}

function confidenceFor(sessions, currentSets, now, flags = {}) {
  let score = 0.2 + Math.min(4, sessions.length) * 0.12 + Math.min(3, currentSets.length) * 0.08;
  if (historicalConsistency(sessions)) score += 0.08;
  if (flags.conflicting) score -= 0.12;
  if (flags.outlierRir) score -= 0.1;
  const lastDate = sessions.at(-1)?.date;
  const gapDays = lastDate ? (now - lastDate) / DAY_MS : 0;
  if (gapDays > DEFAULT_COACH_CONFIG.layoffDays) score -= 0.3;
  else if (gapDays > DEFAULT_COACH_CONFIG.longGapDays) score -= 0.1;
  score = clamp(score, 0.15, 0.92);
  return {
    score: round2(score),
    level: score < 0.45 ? "low" : score < 0.72 ? "medium" : "high"
  };
}

function result(action, confidence, values = {}) {
  return {
    status: action === COACH_ACTIONS.INSUFFICIENT ? "insufficient" : "recommendation",
    action,
    weight: values.weight == null ? null : round2(values.weight),
    reps: values.reps ?? null,
    // One concrete number to aim for inside the range.
    targetReps: values.reps ? clamp(values.targetReps ?? values.reps.max, values.reps.min, values.reps.max) : null,
    targetRir: values.targetRir ?? null,
    confidence,
    reasonCodes: values.reasonCodes || [],
    signals: values.signals || {}
  };
}

function around(target, low, high) {
  return { min: Math.min(target, Math.max(low, target - 1)), max: Math.max(target, Math.min(high, target + 1)) };
}

// Share of the previous load after a break. Engineering steps, see the decision doc.
function layoffShare(days) {
  return days > 182 ? 0.7 : days > 84 ? 0.8 : 0.9;
}

// Finds a load whose expected repetitions, with the wanted reserve, fit the
// range. Falls back to fewer repetitions when the equipment has no such load.
function fitLoad({ reps, weight, loss, rir, strict, model }) {
  const { base, config, minWeight } = model;
  const expected = (candidate) => Math.round(capacityAt(reps, weight + base, candidate + base, model.curve) - loss - rir);
  const here = expected(weight);
  if (here >= config.repMin) return { weight, reps: here, rir };
  if (!strict && rir > 1 && here === config.repMin - 1) return { weight, reps: config.repMin, rir: rir - 1 };
  const lower = adjacentLoad(weight, -1, model);
  const coarse = lower == null || (weight - lower) / (weight + base) > config.coarseStep;
  if (!(coarse && here >= config.repMin - 3)) {
    const floor = Math.max(minWeight, (weight + base) * (1 - config.maxDrop) - base);
    let best = null;
    for (let candidate = lower; candidate >= floor - 1e-9; candidate = adjacentLoad(candidate, -1, model)) {
      best = { weight: candidate, reps: Math.max(1, expected(candidate)), rir };
      if (best.reps >= config.repMin) break;
    }
    if (best) return best;
  }
  return { weight, reps: Math.max(1, here), rir, fewerReps: true };
}

function isPlateau(sessions, config) {
  const recent = sessions.slice(-config.plateauSessions);
  if (recent.length < config.plateauSessions || recent.some((session) => session.primaryWeight !== recent[0].primaryWeight)) return false;
  const best = (items) => Math.max(...items.map((session) => capacity(session.opener)));
  return best(recent.slice(2)) <= best(recent.slice(0, 2));
}

function startingRecommendation({ all, sessions, before, draftWeight, model, confidence, now, conflicting, muscleActive }) {
  const { base, increment, config, repCeiling, minWeight } = model;
  const range = { min: config.repMin, max: config.repMax };
  if (!all.length) {
    const weight = base ? Math.max(0, Number(draftWeight) || 0) : Number(draftWeight);
    if (!(weight + base > 0)) {
      return result(COACH_ACTIONS.INSUFFICIENT, confidence, { reasonCodes: ["no_history", "enter_starting_weight"] });
    }
    return result(COACH_ACTIONS.HOLD, confidence, {
      weight,
      reps: range,
      targetReps: config.repMin,
      targetRir: config.targetRir,
      reasonCodes: base ? ["no_history", "bodyweight_start"] : ["no_history", "use_user_starting_weight"]
    });
  }

  const latest = all.at(-1);
  const anchor = latest.primaryWeight;
  const opener = latest.opener;
  const openerCapacity = capacity(opener);
  const gapDays = latest.date > 0 ? (now - latest.date) / DAY_MS : 0;
  const signals = { lastWeight: anchor, lastReps: Number(opener.reps), lastRir: Number(opener.rir), gapDays: Math.floor(gapDays) };

  const next = adjacentLoad(anchor, 1, model);
  const cautious = model.priorWork >= 2;
  if (gapDays > config.layoffDays) {
    // Other exercises kept the muscle trained: only this movement is unfamiliar.
    const share = muscleActive ? 0.9 : layoffShare(gapDays);
    const rir = muscleActive ? config.targetRir : config.returnRir;
    const steps = Math.max(1, Math.ceil(((anchor + base) * (1 - share)) / increment - 1e-9));
    const desired = (anchor + base) * share - base;
    const weight = model.availableWeights.length
      ? model.availableWeights.findLast(w => w <= desired + 1e-9) ?? model.availableWeights[0]
      : Math.max(minWeight, round2(anchor - Math.min(steps, Math.floor((anchor - minWeight) / increment + 1e-9)) * increment));
    const limited = weight > desired + 1e-9;
    if (limited && !base && capacityAt(openerCapacity, (anchor + base) * share, weight, model.curve) < rir + 0.5) {
      return result(COACH_ACTIONS.INSUFFICIENT, confidence, { reasonCodes: ["lighter_needed"], signals });
    }
    const middle = Math.round((config.repMin + config.repMax) / 2);
    const expected = Math.round(capacityAt(openerCapacity, (anchor + base) * share, weight + base, model.curve) - rir);
    const target = clamp(expected, 1, middle);
    return result(weight < anchor ? COACH_ACTIONS.DECREASE : COACH_ACTIONS.HOLD, confidence, {
      weight,
      reps: around(target, 1, config.repMax),
      targetReps: target,
      targetRir: { min: rir, max: rir + 1 },
      reasonCodes: [limited ? "return_limited" : muscleActive ? "exercise_break" : "layoff_return", ...(!muscleActive ? ["layoff_volume"] : [])],
      signals
    });
  }

  const longGap = gapDays > config.longGapDays;
  const targetAt = (weight) => Math.round(capacityAt(openerCapacity, anchor + base, weight + base, model.curve) - config.targetRir);

  // Check the whole session, including failed back-off sets, before a rebound.
  const recovered = Number(opener.reps) >= config.repMin && Number(opener.rir) >= config.targetRir &&
    latest.sets.every(set => set.rir >= 1 && set.reps >= config.repMin - 1);
  const plateauSession = sessions.at(-2);
  if (!longGap && plateauSession && anchor < plateauSession.primaryWeight && isPlateau(sessions.slice(0, -1), config)) {
    const old = plateauSession.primaryWeight;
    if (!cautious && recovered && next <= old && targetAt(next) >= config.repMin) {
      const target = clamp(targetAt(next), 1, config.repMax);
      return result(COACH_ACTIONS.INCREASE, confidence, {
        weight: next, reps: around(target, config.repMin, config.repMax), targetReps: target,
        targetRir: config.targetRir, reasonCodes: ["plateau_return"], signals
      });
    }
    const fit = fitLoad({ reps: openerCapacity, weight: anchor, loss: 0, rir: config.targetRir, strict: true, model });
    const target = Math.min(fit.reps, config.repMax);
    return result(fit.weight < anchor ? COACH_ACTIONS.DECREASE : COACH_ACTIONS.HOLD, confidence, {
      weight: fit.weight, reps: around(target, 1, config.repMax), targetReps: target,
      targetRir: config.targetRir, reasonCodes: ["plateau_recheck"], signals
    });
  }

  // Rebuild one available step at a time, only after a successful return.
  if (before && anchor < before.primaryWeight && !longGap && recovered && !cautious &&
      next <= before.primaryWeight && targetAt(next) >= Math.max(1, config.repMin - 1)) {
    const target = clamp(targetAt(next), 1, config.repMax);
    return result(COACH_ACTIONS.INCREASE, confidence, {
      weight: next, reps: around(target, 1, config.repMax), targetReps: target,
      targetRir: config.targetRir, reasonCodes: ["rebuild_after_layoff"],
      signals: { ...signals, previousPeak: before.primaryWeight }
    });
  }

  const rebuilding = before && anchor < before.primaryWeight;
  const recentSameWeight = sessions.slice(-3).filter((session) => session.primaryWeight === anchor);
  const supporting = recentSameWeight.filter((session) => session.supportsIncrease).length;
  const newlyAdopted = sessions.length >= 2 && anchor > sessions.at(-2).primaryWeight && recentSameWeight.length === 1;

  if (sessions.slice(-3).filter((session) => session.tooHeavy).length >= 2) {
    const fit = fitLoad({ reps: openerCapacity, weight: anchor, loss: 0, rir: config.targetRir, strict: true, model });
    return result(fit.weight < anchor ? COACH_ACTIONS.DECREASE : COACH_ACTIONS.HOLD, confidence, {
      weight: fit.weight,
      reps: around(Math.min(fit.reps, config.repMax), 1, config.repMax),
      targetReps: Math.min(fit.reps, config.repMax),
      targetRir: config.targetRir,
      reasonCodes: ["repeated_too_heavy"],
      signals
    });
  }

  let bigStep = false;
  if ((!rebuilding || recovered) && !cautious && latest.supportsIncrease && supporting >= 2 && confidence.level !== "low" && !longGap && !newlyAdopted && !conflicting) {
    const target = next == null ? -Infinity : targetAt(next);
    if (target >= Math.max(1, config.repMin - 1)) {
      const reps = clamp(target, config.repMin, config.repMax);
      return result(COACH_ACTIONS.INCREASE, confidence, {
        weight: next,
        reps: around(reps, config.repMin, config.repMax),
        targetReps: reps,
        targetRir: target < config.repMin ? { min: 1, max: 2 } : config.targetRir,
        reasonCodes: ["rolling_progress_confirmed"],
        signals
      });
    }
    bigStep = true;
  }

  if (!cautious && !longGap && !bigStep && isPlateau(sessions, config)) {
    const weight = adjacentLoad(anchor, -1, model);
    if (weight != null && (weight + base) >= (anchor + base) * 0.88 && targetAt(weight) > config.repMin) {
      const target = Math.min(config.repMax, targetAt(weight));
      return result(COACH_ACTIONS.DECREASE, confidence, {
        weight, reps: around(target, config.repMin, config.repMax), targetReps: target,
        targetRir: config.targetRir, reasonCodes: ["plateau_variation"],
        signals: { ...signals, plateauSessions: config.plateauSessions }
      });
    }
  }

  // Double progression: beat the first set at this weight by one repetition,
  // unless it was already close to failure.
  const ceiling = bigStep ? Math.max(repCeiling, Math.min(30, config.repMax * 2)) : repCeiling;
  const atLimit = bigStep && opener.reps >= ceiling;
  const allowExtra = !longGap && !cautious && !atLimit;
  const goal = clamp(
    Number(opener.rir) >= config.targetRir ? Number(opener.reps) + (allowExtra ? 1 : 0) : openerCapacity - 1,
    1,
    ceiling
  );
  return result(COACH_ACTIONS.HOLD, confidence, {
    weight: anchor,
    reps: { min: Math.min(goal, config.repMin), max: Math.max(goal, config.repMax) },
    targetReps: goal,
    targetRir: openerCapacity - goal >= config.targetRir ? config.targetRir : { min: 1, max: 2 },
    reasonCodes: [
      atLimit ? "equipment_limit" : bigStep ? "big_step_add_reps" : newlyAdopted ? "consolidate_new_weight" : longGap ? "long_gap_hold" : all.length === 1 ? "limited_history_hold" : "history_hold"
    ],
    signals
  });
}

function calculate(input) {
  const config = { ...DEFAULT_COACH_CONFIG, ...(input.config || {}) };
  config.repMin = Math.max(1, Math.round(Number(config.repMin) || DEFAULT_COACH_CONFIG.repMin));
  config.repMax = Math.max(config.repMin, Math.round(Number(config.repMax) || DEFAULT_COACH_CONFIG.repMax));
  const increment = Math.max(0.25, Number(input.increment) || 1);
  const base = input.bodyweight ? NOMINAL_BODY_LOAD : 0;
  // Without external load, repetitions are the only thing that can grow.
  const availableWeights = base ? [] : weightList(input.availableWeights).filter(w => w >= (input.minWeight || 0));
  const model = {
    availableWeights,
    priorWork: input.priorWork || 0,
    base,
    increment,
    config,
    repCeiling: base ? 50 : config.repMax,
    // Nothing lighter than the empty bar can be loaded.
    minWeight: base ? 0 : availableWeights[0] ?? Math.max(0.01, Number(input.minWeight) || 0)
  };
  const now = Number(input.now) || Date.now();
  const all = (input.historicalSessions || [])
    .map((session) => summarizeSession(session, config, base))
    .filter((session) => session.sets.length);
  // Results from before a long break say what to return to, not what is normal now.
  let start = 0;
  all.forEach((session, index) => {
    if (index && all[index - 1].date > 0 && session.date - all[index - 1].date > config.layoffDays * DAY_MS) start = index;
  });
  const before = start ? all[start - 1] : null;
  const sessions = all.slice(start).slice(-config.historyLimit);
  const recent = all.slice(-config.historyLimit);
  const currentSets = (input.currentSets || []).filter((set) => validSet(set, base));
  const loss = setLoss(recent, currentSets, config);
  // The curve belongs to the exercise, so workouts before a break count too.
  // Added load on top of an unknown body mass is too vague to learn from.
  model.curve = base ? 30 : personalCurve(all, currentSets, loss);
  const conflicting = sessions.slice(-3).some((session) => session.supportsIncrease) && sessions.slice(-3).some((session) => session.tooHeavy);
  const outlierRir = currentSets.some((set) => Number(set.rir) >= 6 && Number(set.reps) < config.repMax - 1);
  const confidence = confidenceFor(recent, currentSets, now, { conflicting, outlierRir });

  const reference = Number(currentSets.at(-1)?.weight ?? all.at(-1)?.primaryWeight ?? input.draftWeight);
  const unavailable = weight => weight < model.minWeight || (input.availableWeights?.length && !availableWeights.includes(weight));
  if (!base && reference > 0 && unavailable(reference)) {
    if (!currentSets.length && input.draftWeight > 0 && !unavailable(input.draftWeight)) {
      return result(COACH_ACTIONS.HOLD, confidence, {
        weight: input.draftWeight, reps: { min: config.repMin, max: config.repMax },
        targetReps: config.repMin, targetRir: config.returnRir, reasonCodes: ["equipment_changed"]
      });
    }
    return result(COACH_ACTIONS.INSUFFICIENT, confidence, { reasonCodes: ["check_equipment"] });
  }

  if (!currentSets.length) {
    return startingRecommendation({ all, sessions, before, draftWeight: input.draftWeight, model, confidence, now, conflicting, muscleActive: Boolean(input.muscleActive) });
  }

  const performance = (set) => coachPerformance(set, base);
  const latest = currentSets.at(-1);
  const previous = currentSets.at(-2);
  const latestWeight = Number(latest.weight);
  const latestRir = Number(latest.rir);
  const latestCapacity = capacity(latest);
  const actualRetention = performance(latest) / Math.max(...currentSets.map(performance));
  const sameWeightRetention = performance(latest) /
    Math.max(...currentSets.filter((set) => Number(set.weight) === latestWeight).map(performance));
  const typicalSetCount = median(recent.map((session) => session.sets.length));
  const atTypicalVolume = typicalSetCount != null && currentSets.length >= typicalSetCount;
  const lastDate = all.at(-1)?.date;
  const returning = !input.muscleActive && lastDate > 0 && now - lastDate > config.layoffDays * DAY_MS;
  const usual = sessions.length >= 2 && !returning
    ? median(sessions.slice(-3).map((session) => performance(session.sets[0]))) : null;
  const versusUsual = usual ? performance(currentSets[0]) / usual : null;
  const restBefore = previous ? (Number(latest.createdAt) - Number(previous.createdAt)) / 1000 : null;

  const signals = {
    lastWeight: latestWeight,
    lastReps: Number(latest.reps),
    lastRir: latestRir,
    capacity: latestCapacity,
    setLoss: Math.round(loss * 10) / 10,
    actualRetention: Math.round(actualRetention * 1000) / 1000,
    versusUsual: versusUsual == null ? null : Math.round(versusUsual * 1000) / 1000,
    typicalSetCount,
    setsDone: currentSets.length
  };

  const consecutiveZero = currentSets.length >= 2 && currentSets.slice(-2).every((set) => Number(set.rir) === 0);
  const severeDrop = currentSets.length >= 2 && actualRetention <= config.severeRetention && latestRir <= 1;
  const fatigueAtTypicalVolume = currentSets.length >= 2 && atTypicalVolume && latestRir <= 1 && (
    actualRetention < 0.93 || (Number(latest.reps) <= config.repMin && sameWeightRetention < 0.95)
  );
  const returnDone = returning && currentSets.length >= config.returnSets;
  const farAboveUsual = currentSets.length >= Math.max(6, (typicalSetCount || 0) + 2);
  if (consecutiveZero || severeDrop || returnDone || fatigueAtTypicalVolume || farAboveUsual) {
    return result(COACH_ACTIONS.FINISH, confidence, {
      reasonCodes: [consecutiveZero ? "repeated_zero_rir"
        : severeDrop ? "severe_performance_drop"
          : returnDone ? "return_volume_done"
            : fatigueAtTypicalVolume ? "fatigue_at_typical_volume" : "volume_above_usual"],
      signals
    });
  }

  const alreadyIncreasedToday = currentSets.some((set) => Number(set.weight) > Number(currentSets[0].weight));
  const clearlyEasy = Number(latest.reps) >= config.repMax - 1 && latestRir >= 4;
  const highRepOnly = Number(latest.reps) + latestRir > config.repMax + 4 && sessions.length < 3;
  const heavier = adjacentLoad(latestWeight, 1, model);
  if (heavier != null && model.priorWork < 2 && !base && !returning && (!lastDate || now - lastDate <= config.longGapDays * DAY_MS) && currentSets.length <= 2 && !alreadyIncreasedToday && clearlyEasy && !highRepOnly && confidence.level !== "low" && !outlierRir) {
    const target = Math.round(capacityAt(latestCapacity, latestWeight, heavier, model.curve) - loss - config.targetRir);
    if (target >= config.repMin) {
      const reps = Math.min(target, config.repMax);
      return result(COACH_ACTIONS.INCREASE, confidence, {
        weight: heavier,
        reps: around(reps, config.repMin, config.repMax),
        targetReps: reps,
        targetRir: config.targetRir,
        reasonCodes: ["clearly_easy_today", "same_day_adjustment"],
        signals
      });
    }
  }

  const belowUsual = currentSets.length === 1 && versusUsual != null && versusUsual < 0.93;
  const aboveUsual = currentSets.length === 1 && versusUsual != null && versusUsual > 1.05;
  // Growth improves closer to failure while strength does not, so only the last
  // usual set of a hypertrophy or endurance range goes one repetition further.
  const finalSet = model.priorWork < 2 && sessions.length >= 2 && !returning && !belowUsual && config.repMax > 6 && config.targetRir > config.finalSetRir &&
    currentSets.length >= 1 && currentSets.length + 1 === Math.round(typicalSetCount) && latestRir >= 1 &&
    now - lastDate <= config.longGapDays * DAY_MS;
  const rir = returning ? config.returnRir : finalSet ? config.finalSetRir : config.targetRir;
  const fit = fitLoad({
    reps: latestCapacity,
    weight: latestWeight,
    loss,
    rir,
    strict: latestRir === 0 || belowUsual || returning,
    model
  });
  if (fit.weight === latestWeight && latestCapacity - loss < fit.rir + 0.5) {
    return result(COACH_ACTIONS.FINISH, confidence, { reasonCodes: ["no_reserve"], signals });
  }
  const target = Math.min(fit.reps, model.repCeiling);
  const lighter = fit.weight < latestWeight;
  const action = !lighter ? COACH_ACTIONS.HOLD : currentSets.length === 1 ? COACH_ACTIONS.DECREASE : COACH_ACTIONS.BACK_OFF;
  const reasonCodes = [];
  if (returning) reasonCodes.push("return_day");
  else if (belowUsual) reasonCodes.push("below_usual_today");
  else if (aboveUsual) reasonCodes.push("above_usual_today");
  else if (lighter && currentSets.length === 1) reasonCodes.push("early_set_too_heavy");
  else if (latestRir === 0) reasonCodes.push("zero_rir");
  else if (previous && Number(previous.weight) === latestWeight) {
    const change = latestCapacity - capacity(previous);
    reasonCodes.push(change > 0 ? "set_improved" : change === 0 ? "set_equal" : "normal_set_fatigue");
  }
  if (restBefore >= 10 && restBefore < 60 && latestCapacity < capacity(previous)) reasonCodes.push("short_rest");
  reasonCodes.push(lighter ? "lighter_math" : fit.fewerReps ? "fewer_reps_math" : "next_set_math");
  if (finalSet && fit.rir === config.finalSetRir && !lighter) reasonCodes.push("final_set_closer");
  if (atTypicalVolume && sessions.length >= 2) reasonCodes.push("usual_volume_done");
  return result(action, confidence, {
    weight: fit.weight,
    reps: around(target, fit.fewerReps ? 1 : config.repMin, model.repCeiling),
    targetReps: target,
    targetRir: fit.rir,
    reasonCodes,
    signals
  });
}

export function recommendNextSet(input) {
  const advice = calculate(input);
  if (input.priorWork >= 2 && advice.weight != null) {
    advice.reasonCodes.unshift("prior_work");
    if (input.historicalSessions?.length && !input.currentSets?.length && advice.action === COACH_ACTIONS.HOLD &&
        !advice.reasonCodes.some(code => ["return_limited", "exercise_break", "layoff_return", "equipment_changed"].includes(code))) {
      const target = Math.max(1, advice.targetReps - 1);
      advice.targetReps = target;
      advice.reps = around(target, 1, target);
      advice.targetRir = 2;
      advice.reasonCodes = advice.reasonCodes.filter(code => !["history_hold", "limited_history_hold"].includes(code));
    }
  }
  return advice;
}

// Rest since the last set against the usual rest in this exercise.
export function restAdvice({ historicalSessions = [], currentSets = [], config = {}, now }) {
  const last = currentSets.at(-1);
  if (!last?.createdAt) return null;
  const elapsed = Math.round((now - last.createdAt) / 1000);
  const gaps = [...historicalSessions.slice(-5).map((session) => session.sets), currentSets]
    .flatMap((sets) => sets.slice(1).map((set, index) => (set.createdAt - sets[index].createdAt) / 1000))
    .filter((seconds) => seconds >= 45 && seconds <= 600);
  const minimum = config.repMax <= 6 ? 180 : config.repMax <= 12 ? 90 : 60;
  const personal = gaps.length >= 3;
  const target = Math.max(minimum, personal ? Math.round(median(gaps) / 15) * 15 : 0);
  if (elapsed < 0 || elapsed >= target) return null;
  return { elapsed, target, remaining: target - elapsed, personal };
}

// A short ramp to the working weight, limited to loads the equipment allows.
export function warmupPlan(workWeight, increment, barWeight = 0, availableWeights = []) {
  if (!(workWeight > 0) || !(increment > 0)) return [];
  const steps = [];
  const add = (weight, reps) => {
    const rounded = Math.round(weight * 100) / 100;
    if (rounded > 0 && rounded >= barWeight && rounded < workWeight * 0.92 && rounded > (steps.at(-1)?.weight || 0)) steps.push({ weight: rounded, reps });
  };
  if (barWeight > 0 && (!availableWeights.length || availableWeights.includes(barWeight))) add(barWeight, 10);
  [[0.5, 8], [0.7, 5], [0.85, 2]].forEach(([share, reps]) => {
    if (availableWeights.length) {
      const load = availableWeights.findLast(w => w <= workWeight * share && w >= barWeight);
      if (load) add(load, reps);
    } else add(barWeight + Math.floor((workWeight * share - barWeight) / increment + 1e-9) * increment, reps);
  });
  return steps;
}

// Compare like with like. Prefer actual repetitions at a shared working weight
// when high-rep work has no reliable estimated maximum.
export function progressWindow(sessions, now = Date.now()) {
  const block = 28 * DAY_MS;
  const recent = sessions.filter(s => s.date <= now && s.date > now - 2 * block && s.firstWork);
  const split = rows => [rows.filter(s => s.date <= now - block), rows.filter(s => s.date > now - block)];
  const weights = [...new Set(recent.map(s => s.firstWork.weight))].reverse();
  const shared = weights.find(w => split(recent.filter(s => s.firstWork.weight === w)).every(group => group.length >= 2));
  const rows = shared != null ? recent.filter(s => s.firstWork.weight === shared) : recent.filter(s => s.bestSessionE1RM > 0);
  const groups = split(rows);
  if (groups.some(group => group.length < 2)) return {};
  const [before, after] = groups.map(group => median(group.map(s => shared != null ? s.firstWork.reps : s.bestSessionE1RM)));
  const change = (after - before) / before;
  const reason = change > 0.02 ? "up" : change < -0.02 ? "down" : "steady";
  const hard = groups[1].filter(s => s.firstWork.reserve <= 1).length >= groups[1].length / 2;
  return { before, after, shared, reason, hard };
}
