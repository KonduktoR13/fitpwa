// Which muscles an exercise trains, guessed from its name in Russian, English or
// Estonian. The user can override the main muscle in the exercise form.
import { dayKey } from "./insights.js";

export const MUSCLES = Object.freeze(["chest", "back", "shoulders", "frontDelts", "sideDelts", "rearDelts", "biceps", "triceps", "quads", "hamstrings", "glutes", "calves", "core"]);

// First match wins, so specific names stand before general ones.
const RULES = [
  [/сгибани.*ног|бицепс.*бедр|leg curl|hamstring|reie tagak/, "hamstrings"],
  [/разгибани.*ног|leg ext/, "quads"],
  [/икр|голен|на носк|calf|calves|sääre/, "calves"],
  [/жим.*(ног|платформ)|leg press|jalapress/, "quads", ["glutes"]],
  [/сведени.*ног|adductor/, null],
  [/ягодич|разведени.*ног|отведени.*ног|hip thrust|glute|abductor|tuhar/, "glutes", ["hamstrings"]],
  [/румын|м[её]ртв|rdl|romanian|гиперэкст|hyperext|back ext|good ?morning|rumeenia/, "hamstrings", ["glutes", "back"]],
  [/становая|deadlift|jõutõm/, "hamstrings", ["glutes", "back", "quads"]],
  [/присед|выпад|болгар|гакк|squat|lunge|kükk|väljaast/, "quads", ["glutes"]],
  [/пресс|скручив|планк|подъ[её]м.*ног|crunch|plank|sit.?up|leg raise|\babs\b|kõhu/, "core"],
  [/трицеп|французск|жим.*узк|разгибани.*рук|triceps|triitseps|skull|pushdown|close.?grip bench/, "triceps"],
  [/бицеп|сгибани.*рук|молот|biceps|biitseps|curl/, "biceps"],
  [/face ?pull|тяг.*лиц|задн.*дельт|обратн.*развед|развед.*наклон|махи.*наклон|rear delt|reverse fly|ettekallutatult|ristplokil/, "rearDelts", ["back"]],
  [/передн.*дельт|подъ[её]м.*перед|front raise/, "frontDelts"],
  [/шраг|shrug/, "back"],
  [/средн.*дельт|развед.*сторон|протяжк|отведени.*рук.*сторон|махи|подъ[её]м.*сторон|lateral|тяга.*подбород|upright row|külgedele|lõuani|kõrvale/, "sideDelts"],
  [/развед|кроссовер|бабочк|сведени|crossover|\bfly|flye|pec ?dec/, "chest", ["frontDelts"]],
  [/жим.*(сидя|стоя|голов|плеч|арнольд)|армейск|дельт|overhead|shoulder|military|arnold|\bohp\b|õlapress|istudes hantlite surumine/, "frontDelts", ["triceps", "sideDelts"]],
  [/пуловер|пулловер|pullover/, "back"],
  [/подтягив|тяга|pull.?up|chin.?up|pull.?down|\brow|lat pull|tõmme|lõuatõm/, "back", ["biceps"]],
  [/жим|отжим|брусь|bench|chest|push.?up|\bdips?\b|груд|rinnalt|surumine|kätekõver/, "chest", ["triceps", "frontDelts"]]
];

export function exerciseMuscles(exercise) {
  if (!exercise || exercise.category === "cardio" || exercise.equipmentType === "cardio") return { main: null, assisting: [] };
  const name = String(exercise.name || "").toLowerCase();
  const rule = RULES.find(([pattern]) => pattern.test(name));
  const detected = rule?.[1] || null;
  if (MUSCLES.includes(exercise.muscle)) {
    return { main: exercise.muscle, assisting: exercise.muscle === detected ? rule[2] || [] : [] };
  }
  return { main: detected, assisting: detected ? rule[2] || [] : [] };
}

function shiftDays(ts, days) {
  const date = new Date(ts);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - days).getTime();
}

function workSets(sets, from, now) {
  return sets.filter((set) => set.type === "strength" && !set.warmup && set.createdAt >= from && set.createdAt <= now);
}

// Working sets per muscle for the last seven calendar days including today.
// An assisting muscle gets half a set, the count that fitted the evidence best.
export function weeklyMuscleSets(exercises, sets, now = Date.now()) {
  const byId = new Map(exercises.map((exercise) => [exercise.id, exerciseMuscles(exercise)]));
  const totals = new Map();
  let unassigned = 0;
  workSets(sets, shiftDays(now, 6), now).forEach((set) => {
    const muscles = byId.get(set.exerciseId);
    if (!muscles?.main) {
      unassigned += 1;
      return;
    }
    totals.set(muscles.main, (totals.get(muscles.main) || 0) + 1);
    muscles.assisting.forEach((muscle) => totals.set(muscle, (totals.get(muscle) || 0) + 0.5));
  });
  return {
    muscles: [...totals].map(([muscle, count]) => ({ muscle, sets: count })).sort((a, b) => b.sets - a.sets),
    unassigned
  };
}

// True when the main muscle kept working through other exercises, so a long
// gap in this one is a change of exercise and not a layoff.
export function muscleKeptTraining(exercises, sets, exerciseId, now = Date.now()) {
  const main = exerciseMuscles(exercises.find((item) => item.id === exerciseId)).main;
  if (!main) return false;
  const same = new Set(exercises.filter((item) => item.id !== exerciseId && exerciseMuscles(item).main === main).map((item) => item.id));
  const today = dayKey(now);
  const days = new Set(workSets(sets, shiftDays(now, 42), now)
    .filter((set) => same.has(set.exerciseId)).map((set) => dayKey(set.createdAt)));
  days.delete(today);
  return days.size >= 4;
}

// Conservative signal for the first set, with the same half credit as weekly volume.
export function priorMuscleWork(exercises, sets, exerciseId, now) {
  const muscles = new Map(exercises.map(e => [e.id, exerciseMuscles(e)]));
  const main = muscles.get(exerciseId)?.main;
  if (!main) return 0;
  return workSets(sets, now - 3 * 3600000, now).reduce((sum, set) => {
    if (set.exerciseId === exerciseId || dayKey(set.createdAt) !== dayKey(now)) return sum;
    const other = muscles.get(set.exerciseId);
    return sum + (other?.main === main ? 1 : other?.assisting.includes(main) ? 0.5 : 0);
  }, 0);
}
