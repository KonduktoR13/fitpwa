import { catalogItem, normalizeName, updateCatalog } from "./catalog.js";
import "./styles.css";
import "./ui.css";
import { estonianPhrases } from "./i18n.js";
import { platesPerSide, parseWeights, adjacentLoad, defaultRange } from "./coach/equipment.js";
import { progressWindow, recommendNextSet, restAdvice, warmupPlan } from "./coach/engine.js";
import { buildCoachContext, COACH_GOALS, coachGoal, coachSupported, defaultWeightIncrement, exerciseCoachDefaults } from "./coach/context.js";
import { formatCoachRecommendation } from "./coach/messages.js";
import { DATA_VERSION, exerciseDumbbellCount, isRowingExercise, migrateState, readBackup, reserveValue, uid } from "./data.js";
import { assessSession, assessSet, dayKey, daysSince, estimatedE1rm, nextMilestone, recordSetIds, recordTarget, validE1rmSet, weeklyActivity } from "./insights.js";
import { exerciseMuscles, MUSCLES, weeklyMuscleSets } from "./muscles.js";

const STORAGE_KEY = "training-log-pwa-state-v1";
const LANGUAGE_KEY = "training-log-pwa-language";
const RECOVERY_KEY = "training-log-pwa-recovery";
const SESSION_KEY = "training-log-pwa-session";
const SESSION_MAX_AGE_MS = 3 * 60 * 60 * 1000;
const UNDO_DURATION_MS = 7000;
let currentLanguage = localStorage.getItem(LANGUAGE_KEY) === "ru" ? "ru" : "et";

const sortedEstonianPhrases = estonianPhrases.slice().sort(([a], [b]) => b.length - a.length);

const exactEstonian = new Map(estonianPhrases);
const localizedCache = new Map();

// New copy is written in both languages in place; the phrase table above
// remains for the original Russian strings.
function tr(ru, et) {
  return currentLanguage === "et" ? et : ru;
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
}

// Seed exercises have a translation; anything the user typed is shown verbatim.
function displayName(exercise) {
  const name = exercise?.name || "Удалённое упражнение";
  return currentLanguage === "et" ? exactEstonian.get(name) || name : name;
}

function nameHtml(exercise) {
  return `<bdi data-user>${esc(displayName(exercise))}</bdi>`;
}

function localizeText(value) {
  const source = String(value ?? "");
  if (currentLanguage !== "et" || !/[А-яЁё№]/.test(source)) return source;
  if (!localizedCache.has(source)) {
    if (localizedCache.size > 2000) localizedCache.clear();
    localizedCache.set(source, sortedEstonianPhrases.reduce((text, [from, to]) => text.split(from).join(to), source));
  }
  return localizedCache.get(source);
}

function localizeUi(root) {
  if (currentLanguage !== "et") return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node;
  while ((node = walker.nextNode())) {
    // Never touch what the user wrote: names, notes, machine settings.
    if (!node.parentElement?.closest("[data-user], textarea")) node.nodeValue = localizeText(node.nodeValue);
  }
  root.querySelectorAll("[placeholder], [aria-label], [title], [data-detail]").forEach((element) => {
    ["placeholder", "aria-label", "title", "data-detail"].forEach((attribute) => {
      if (element.hasAttribute(attribute)) element.setAttribute(attribute, localizeText(element.getAttribute(attribute)));
    });
  });
}

function applyDocumentLanguage() {
  document.documentElement.lang = currentLanguage;
  document.title = currentLanguage === "et" ? "Treeningpäevik" : "Силовой журнал";
  const description = document.querySelector('meta[name="description"]');
  if (description) description.content = currentLanguage === "et"
    ? "Kohalik jõutreeningute päevik"
    : "Локальный журнал силовых упражнений";
}
const categories = [
  ["push", "Жим"],
  ["pull", "Тяга"],
  ["legs", "Ноги"],
  ["core", "Кор"],
  ["cardio", "Кардио"],
  ["other", "Другое"]
];
const muscleNames = {
  chest: ["Грудь", "Rind"],
  back: ["Спина", "Selg"],
  shoulders: ["Плечи", "Õlad"],
  frontDelts: ["Передняя дельта", "Eesmine deltalihas"],
  sideDelts: ["Средняя дельта", "Keskmine deltalihas"],
  rearDelts: ["Задняя дельта", "Tagumine deltalihas"],
  biceps: ["Бицепс", "Biitseps"],
  triceps: ["Трицепс", "Triitseps"],
  quads: ["Квадрицепс", "Reie esikülg"],
  hamstrings: ["Бицепс бедра", "Reie tagakülg"],
  glutes: ["Ягодицы", "Tuharad"],
  calves: ["Икры", "Sääred"],
  core: ["Кор", "Kere"]
};
const equipment = [
  ["barbell", "Штанга"],
  ["dumbbell", "Гантели"],
  ["machine", "Тренажер"],
  ["cable", "Блок"],
  ["smith", "Смит"],
  ["bodyweight", "Свой вес"],
  ["cardio", "Кардио"],
  ["other", "Другое"]
];
const seedExercises = [
  ["Жим лёжа", "push", "barbell", "🏋️", "bench"],
  ["Тяга горизонтального блока", "pull", "cable", "↔️", "cable-row"],
  ["Жим гантелей сидя", "push", "dumbbell", "💪", "press"],
  ["Кроссовер", "push", "cable", "✳️", "fly"],
  ["Трицепс на блоке", "push", "cable", "⬇️", "triceps"],
  ["Присед в смитте", "legs", "smith", "🦵", "squat"],
  ["Румынская тяга", "legs", "dumbbell", "〽️", "rdl"],
  ["Выпады с гантелями", "legs", "dumbbell", "🚶", "lunge"],
  ["Тяга вертикального блока", "pull", "cable", "⬇️", "pulldown"],
  ["Пресс", "core", "bodyweight", "◼️", "crunch"],
  ["Тяга гантели в наклоне", "pull", "dumbbell", "↙️", "row"],
  ["Бицепс с гантелями", "pull", "dumbbell", "💪", "curl"],
  ["Face pull", "pull", "cable", "🎯", "face-pull"],
  ["Гребля", "cardio", "cardio", "🚣", "rowing"]
];
const artworkByName = new Map(seedExercises.map(([name, , , , artwork]) => [
  normalizeName(name), artwork
]));

// Match existing custom entries without adding duplicates to the default list.
artworkByName.set("жим гантелей лежа 30°", "incline-press");

let deferredInstallPrompt = null;
let storageFailed = false;
let recoveredBadData = false;
let state = updateCatalog(loadState());
let route = { name: "home" };
let draftSet = { weight: "", reps: "8", reserve: "", warmup: false };
let draftCardio = { minutes: "", seconds: "", distanceM: "", setting: "" };
let exerciseFormOpen = false;
let activeSetField = "weight";
let keypadOpen = false;
let formError = "";
let nativeKeyboard = false;
let editingSetId = null;
let editDraft = null;
let homeFilter = "mine";
let keypadFresh = false;
let coachContext = null;
let wakeLock = null;
let editingReturnRoute = null;
let editingExerciseId = null;
let lastTouchedSetId = null;
let waitingServiceWorker = null;
let serviceWorkerRegistration = null;
let historyCursor = new Date();
let activeHistoryDay = dayKey(Date.now());
let expandedHistoryExercises = new Set();
let exerciseSearchQuery = "";
let progressChartTab = "strength";
let toast = null;
let toastTimer = null;
let exerciseMenuOpen = false;
let coachSheetOpen = false;
let coachRecommendation = null;
let historyCalendarOpen = false;
let settingsTechnicalOpen = false;
let progressExplanationOpen = false;
let draftNote = "";
let noteOpen = false;
let undoRecord = null;
let undoTimer = null;
let restTimerEnd = null;
let restTimerTotal = 90;
let restTimerTick = null;
const exerciseDrafts = new Map();
let routeTransition = "";

function loadState() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      return migrateState(parsed, { language: currentLanguage });
    } catch (error) {
      // Keep the unreadable data: Settings offers it as a download.
      console.error(error);
      localStorage.setItem(RECOVERY_KEY, raw);
      localStorage.removeItem(STORAGE_KEY);
      recoveredBadData = true;
    }
  }
  const now = Date.now();
  return migrateState({
    schemaVersion: DATA_VERSION,
    exercises: seedExercises.map(([name, category, equipmentType, icon], index) => ({
      id: uid(),
      name,
      category,
      equipmentType,
      icon,
      image: "",
      createdAt: now + index
    })),
    sets: [],
    dayNotes: {},
    settings: { unit: "кг", language: currentLanguage, favoriteExerciseIds: [], restTimerEnabled: false, restTimerSeconds: 90 }
  }, { language: currentLanguage });
}

function saveState() {
  state.settings.language = currentLanguage;
  try {
    localStorage.setItem(LANGUAGE_KEY, currentLanguage);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    storageFailed = false;
  } catch (error) {
    // The data stays in memory, so the warning can still offer a download.
    console.error(error);
    storageFailed = true;
  }
  return !storageFailed;
}

// Android may close the app between sets. Remember the open exercise, unsaved
// input and the rest timer for a few hours.
function saveSession() {
  rememberCurrentExerciseDraft();
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      savedAt: Date.now(),
      exerciseId: route.name === "exercise" && !editingSetId ? route.id : null,
      drafts: [...exerciseDrafts],
      restTimerEnd,
      restTimerTotal
    }));
  } catch {
    // Losing a draft is acceptable; saveState reports real storage problems.
  }
}

function restoreSession() {
  let session;
  try {
    session = JSON.parse(localStorage.getItem(SESSION_KEY) || "null");
  } catch {
    return;
  }
  if (!session || Date.now() - session.savedAt > SESSION_MAX_AGE_MS || dayKey(session.savedAt) !== dayKey(Date.now())) return;
  (Array.isArray(session.drafts) ? session.drafts : []).forEach(([id, draft]) => {
    if (state.exercises.some((exercise) => exercise.id === id) && draft?.values) exerciseDrafts.set(id, draft);
  });
  if (session.restTimerEnd > Date.now()) runRestTimer(session.restTimerEnd, session.restTimerTotal);
  if (state.exercises.some((exercise) => exercise.id === session.exerciseId)) setRoute({ name: "exercise", id: session.exerciseId });
}

function rememberCurrentExerciseDraft() {
  if (route.name !== "exercise" || editingSetId) return;
  const form = document.querySelector("[data-form='set']");
  if (!form || form.dataset.id !== route.id) return;
  captureForm();
  const cardio = form.dataset.kind === "cardio";
  exerciseDrafts.set(route.id, { kind: form.dataset.kind, values: { ...(cardio ? draftCardio : draftSet) }, note: draftNote });
}

function restoreExerciseDraft(exerciseId) {
  const exercise = state.exercises.find((item) => item.id === exerciseId);
  if (!exercise) return;
  const saved = exerciseDrafts.get(exerciseId);
  if (saved) {
    if (saved.kind === "cardio") draftCardio = { ...saved.values };
    else draftSet = { ...saved.values };
    draftNote = saved.note || "";
  } else if (isCardioExercise(exercise)) {
    draftCardio = { minutes: "", seconds: "", distanceM: "", setting: "" };
    draftNote = "";
  } else {
    draftSet = suggestedDraftSet(exerciseId);
    draftNote = "";
  }
}

function sameRoute(left, right) {
  return left?.name === right?.name && (left?.id || null) === (right?.id || null);
}

function setRoute(next, { historyMode = "push", scrollY = 0 } = {}) {
  const previous = route;
  if (previous.name === "exercise" && !sameRoute(previous, next)) rememberCurrentExerciseDraft();
  if (next.name === "exercise" && !sameRoute(previous, next)) {
    noteOpen = false;
    exerciseMenuOpen = false;
    keypadOpen = false;
    formError = "";
    if (!editingSetId) restoreExerciseDraft(next.id);
  }
  route = next;
  if (next.name !== "exercise") {
    editingSetId = null;
    editDraft = null;
    editingReturnRoute = null;
    keypadOpen = false;
    formError = "";
    exerciseMenuOpen = false;
    coachSheetOpen = false;
    coachRecommendation = null;
  }
  if (historyMode !== "none") {
    window.history.replaceState({ ...(window.history.state || {}), trainingLogRoute: previous, scrollY: window.scrollY }, "");
    const nextState = { trainingLogRoute: next, scrollY: 0 };
    if (historyMode === "replace" || sameRoute(previous, next)) window.history.replaceState(nextState, "");
    else window.history.pushState(nextState, "");
  }
  routeTransition = sameRoute(previous, next) ? "" : historyMode === "none" ? "back" : "forward";
  render();
  updateWakeLock();
  window.requestAnimationFrame(() => window.scrollTo({ top: scrollY, behavior: "instant" }));
}

function label(list, key) {
  return list.find(([value]) => value === key)?.[1] || "Другое";
}

// Exact load as entered: micro plates give quarter kilograms.
function formatLoad(value) {
  return String(Math.round((Number(value) || 0) * 100) / 100).replace(".", ",");
}

function parseLoad(value) {
  const text = String(value ?? "").trim().replace(",", ".");
  return text === "" ? NaN : Number(text);
}

function localDateTime(ts) {
  const d = new Date(ts);
  return `${dayKey(ts)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function formatWeight(value) {
  return String(Math.round(value * 10) / 10).replace(".", ",");
}

function formatDate(ts) {
  return new Intl.DateTimeFormat(currentLanguage === "et" ? "et-EE" : "ru-RU", {
    day: "2-digit",
    month: "2-digit",
    ...(new Date(ts).getFullYear() === new Date().getFullYear() ? {} : { year: "2-digit" })
  }).format(new Date(ts));
}

function monthKey(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

function monthTitle(date) {
  return new Intl.DateTimeFormat(currentLanguage === "et" ? "et-EE" : "ru-RU", { month: "long", year: "numeric" }).format(date);
}

function shiftMonth(date, delta) {
  return new Date(date.getFullYear(), date.getMonth() + delta, 1);
}

function isCardioExercise(exercise) {
  return exercise?.category === "cardio" || exercise?.equipmentType === "cardio";
}

function isCardioSet(set) {
  return set?.type === "cardio" || set?.durationSec != null || set?.distanceM != null || set?.durationMin != null || set?.distanceKm != null;
}

function isEllipticalExercise(exercise) {
  return /эллип|ellipt/i.test(exercise?.name || "");
}

function strengthWeightHint(exercise, weight) {
  if (["barbell", "smith"].includes(exercise?.equipmentType)) {
    const total = Number(String(weight || "").replace(",", "."));
    const side = platesPerSide(total, exercise.barWeight, exercise.platesOnly);
    if (exercise.platesOnly) {
      if (!(total > 0)) return tr("Введите сумму блинов с обеих сторон без грифа.", "Sisesta mõlema poole ketaste summa ilma kangita.");
      const kg = String(side).replace(".", ",");
      return tr(`По ${kg} кг на сторону · без грифа`, `Kummalgi poolel ${kg} kg · ilma kangita`);
    }
    const barWeight = exercise.barWeight;
    if (barWeight == null) return tr("Для расчёта на сторону укажите вес грифа в «Править» или выберите «Только блины».", "Ühe poole arvutamiseks määra kangi mass või vali „Ainult kettad“.");
    if (!Number.isFinite(total) || total <= 0) return `Введите общий вес · гриф ${formatLoad(barWeight)} кг`;
    if (side < 0) return `Общий вес меньше веса грифа ${formatLoad(barWeight)} кг`;
    if (side === 0) return `Пустой гриф: ${formatLoad(barWeight)} кг`;
    return `Блины на сторону: ${String(side).replace(".", ",")} кг · гриф ${formatLoad(barWeight)} кг`;
  }
  if (exercise?.equipmentType !== "dumbbell") return "";
  const step = exerciseCoachDefaults(exercise, setsForExercise(exercise.id)).increment;
  if (exercise.reviewStep && step === 8 && !exercise.availableWeights?.length) return tr("Проверьте шаг пары в «Править». Сохранено 8 кг, по 4 кг на руку.", "Kontrolli paari sammu. Salvestatud on 8 kg ehk 4 kg käe kohta.");
  const count = exerciseDumbbellCount(exercise);
  const total = Number(String(weight || "").replace(",", "."));
  if (exercise.availableWeights?.length) {
    if (count === 1) return tr("Вес одной гантели", "Ühe hantli raskus");
    return total > 0 ? tr(`По ${formatLoad(total / 2)} кг в каждой руке`, `Kummaski käes ${formatLoad(total / 2)} kg`) : tr("Сумма двух гантелей", "Kahe hantli koguraskus");
  }
  if (count === 1) return `Вес одной гантели · шаг ±${formatLoad(step)} кг`;
  if (!Number.isFinite(total) || total <= 0) return `Введите общий вес двух гантелей · шаг пары ±${formatLoad(step)} кг`;
  const each = total / 2;
  return `Пара: ${formatLoad(each)} + ${formatLoad(each)} = ${formatLoad(total)} кг · шаг ±${formatLoad(step)} кг`;
}

function cardioDurationSec(set) {
  if (set?.durationSec != null) return Number(set.durationSec) || 0;
  return (Number(set?.durationMin) || 0) * 60;
}

function cardioDistanceM(set) {
  if (set?.distanceM != null) return Number(set.distanceM) || 0;
  return (Number(set?.distanceKm) || 0) * 1000;
}

function cardioDistanceKm(set) {
  return cardioDistanceM(set) / 1000;
}

function cardioSpeed(set) {
  const durationSec = cardioDurationSec(set);
  const distanceKm = cardioDistanceKm(set);
  return durationSec > 0 ? distanceKm / durationSec * 3600 : 0;
}

function cardioScore(set) {
  const distance = cardioDistanceKm(set);
  const durationSec = cardioDurationSec(set);
  const speed = cardioSpeed(set);
  return distance > 0 ? distance * 100 + speed * 6 : durationSec / 60 * 4;
}

function formatDuration(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return "—";
  const safe = Math.max(0, Math.round(Number(seconds) || 0));
  const minutes = Math.floor(safe / 60);
  const sec = safe % 60;
  return `${minutes}:${String(sec).padStart(2, "0")}`;
}

function formatDistanceMeters(value) {
  const meters = Math.max(0, Math.round(Number(value) || 0));
  return meters >= 1000 && meters % 1000 === 0 ? `${meters / 1000} км` : `${meters} м`;
}

function formatDistanceKm(value) {
  return `${formatWeight(Number(value) || 0)} км`;
}

function rowingSplit500(setOrSession) {
  const durationSec = cardioDurationSec(setOrSession);
  const distanceM = cardioDistanceM(setOrSession);
  return durationSec > 0 && distanceM > 0 ? durationSec * 500 / distanceM : null;
}

function comparableSets(exerciseId) {
  const exercise = state.exercises.find(item => item.id === exerciseId);
  return setsForExercise(exerciseId).filter(set => Boolean(set.platesOnly) === Boolean(exercise?.platesOnly));
}

function setsForExercise(exerciseId) {
  return state.sets
    .filter((set) => set.exerciseId === exerciseId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

function groupSetsByWorkout(sets) {
  const groups = new Map();
  sets.forEach((set) => {
    const key = `${dayKey(set.createdAt)}-${set.exerciseId}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  });
  return [...groups.values()].map((items) => items.sort((a, b) => a.createdAt - b.createdAt));
}

function sessionMetrics(items) {
  if (items.some(isCardioSet)) {
    const cardio = items.filter(isCardioSet);
    const durationSec = cardio.reduce((sum, set) => sum + cardioDurationSec(set), 0);
    const distanceM = cardio.reduce((sum, set) => sum + cardioDistanceM(set), 0);
    const distanceKm = distanceM / 1000;
    const speedKmh = durationSec > 0 ? distanceKm / durationSec * 3600 : 0;
    const pace = distanceKm > 0 ? durationSec / distanceKm : null;
    const score = distanceKm > 0 ? distanceKm * 100 + speedKmh * 6 : durationSec / 60 * 4;
    const pace500Sec = distanceM > 0 ? durationSec / distanceM * 500 : null;
    const projected3000Sec = pace500Sec != null ? pace500Sec * 6 : null;
    const settings = [...new Set(cardio.map((set) => String(set.setting || "").trim()).filter(Boolean))];
    return {
      type: "cardio",
      date: items[0]?.createdAt || Date.now(),
      count: cardio.length,
      workCount: cardio.length,
      warmupCount: 0,
      durationSec,
      durationMin: durationSec / 60,
      distanceM,
      distanceKm,
      speedKmh,
      pace,
      score,
      performanceScore: score,
      pace500Sec,
      projected3000Sec,
      settings,
      tonnage: 0,
      pureE1rm: 0,
      avgReserve: 0,
      fatigue: null,
      top: cardio.reduce((best, set) => (cardioScore(set) > cardioScore(best || set) ? set : best), cardio[0])
    };
  }
  const work = items.filter((set) => !set.warmup);
  const validWork = work.filter(validE1rmSet);
  const excludedE1rm = work.filter((set) => !validE1rmSet(set));
  const top = validWork.length
    ? validWork.reduce((best, set) => (estimatedE1rm(set) > estimatedE1rm(best || set) ? set : best), validWork[0])
    : null;
  const tonnage = work.reduce((sum, set) => sum + set.weight * set.reps, 0);
  const maxWorkingWeight = work.length ? Math.max(...work.map((set) => Number(set.weight) || 0)) : 0;
  const bestSessionE1RM = top ? estimatedE1rm(top) : 0;
  const pureE1rm = bestSessionE1RM;
  const score = bestSessionE1RM;
  const avgReserve = work.reduce((sum, set) => sum + reserveValue(set), 0) / Math.max(1, work.length);
  const hardSets = work.filter((set) => reserveValue(set) <= 3).length;
  const lastValid = validWork.at(-1) || null;
  const strengthRetention = validWork.length >= 2 && bestSessionE1RM > 0
    ? estimatedE1rm(lastValid) / bestSessionE1RM * 100
    : null;
  const fatigue = strengthRetention == null ? null : 100 - strengthRetention;
  const start = items.at(0)?.createdAt || Date.now();
  const end = items.at(-1)?.createdAt || start;
  const minutes = Math.max(1, (end - start) / 60000);
  const density = tonnage / minutes;
  const firstWork = work.at(0) || null;
  const lastWork = work.at(-1) || null;
  return {
    date: start,
    count: items.length,
    workCount: work.length,
    warmupCount: items.length - work.length,
    top,
    tonnage,
    pureE1rm,
    bestSessionE1RM,
    maxReps: work.length ? Math.max(...work.map((set) => set.reps)) : 0,
    maxWorkingWeight,
    hardSets,
    score,
    avgReserve,
    fatigue,
    strengthRetention,
    validWorkCount: validWork.length,
    excludedE1rmCount: excludedE1rm.length,
    workingSets: work,
    warmupSets: items.filter((set) => set.warmup),
    excludedE1rm,
    density,
    firstWork,
    lastWork
  };
}

function progressForExercise(exerciseId) {
  return groupSetsByWorkout(comparableSets(exerciseId))
    .map(sessionMetrics)
    .filter((session) => session.type === "cardio" || session.workCount > 0);
}

function trackedExercises() {
  return state.exercises
    .map((exercise) => ({ exercise, sessions: progressForExercise(exercise.id), sets: setsForExercise(exercise.id) }))
    .filter((item) => item.sets.length > 0)
    .sort((a, b) => (b.sessions.at(-1)?.date || 0) - (a.sessions.at(-1)?.date || 0));
}

function setsByDay() {
  const grouped = new Map();
  state.sets
    .slice()
    .sort((a, b) => a.createdAt - b.createdAt)
    .forEach((set) => {
      const key = dayKey(set.createdAt);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(set);
    });
  return grouped;
}

function daySummary(items) {
  const work = items.filter((set) => !isCardioSet(set) && !set.warmup);
  const cardio = items.filter(isCardioSet);
  const exerciseIds = new Set(items.map((set) => set.exerciseId));
  const tonnage = work.reduce((sum, set) => sum + set.weight * set.reps, 0);
  const distanceM = cardio.reduce((sum, set) => sum + cardioDistanceM(set), 0);
  const durationSec = cardio.reduce((sum, set) => sum + cardioDurationSec(set), 0);
  return {
    exerciseCount: exerciseIds.size,
    setCount: items.length,
    workCount: work.length,
    cardioCount: cardio.length,
    distanceM,
    distanceKm: distanceM / 1000,
    durationSec,
    durationMin: durationSec / 60,
    tonnage
  };
}

function exerciseGroupsForDay(items) {
  const groups = new Map();
  items.forEach((set) => {
    const key = JSON.stringify([set.exerciseId, Boolean(set.platesOnly)]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(set);
  });
  return [...groups.values()].map(sets => ({
    exerciseId: sets[0].exerciseId,
    exercise: state.exercises.find((item) => item.id === sets[0].exerciseId),
    sets: sets.sort((a, b) => a.createdAt - b.createdAt),
    metrics: sessionMetrics(sets)
  }));
}

function previousWorkoutSets(exerciseId, beforeTs = Date.now()) {
  const day = dayKey(beforeTs);
  return groupSetsByWorkout(comparableSets(exerciseId).filter((set) => dayKey(set.createdAt) < day)).at(-1) || [];
}

function strengthSetsOn(exerciseId, day, warmup) {
  return setsForExercise(exerciseId).filter((set) => !isCardioSet(set) && dayKey(set.createdAt) === day && Boolean(set.warmup) === warmup);
}

function todayStrengthSets(exerciseId, warmup = null) {
  return comparableSets(exerciseId)
    .filter((set) => (
      !isCardioSet(set) &&
      dayKey(set.createdAt) === dayKey(Date.now()) &&
      (warmup == null || Boolean(set.warmup) === warmup)
    ))
    .sort((a, b) => a.createdAt - b.createdAt);
}

// Start with a warm-up only if that is what the user did last time, and move on
// to working sets after the same number of warm-ups.
function defaultStrengthType(exerciseId) {
  if (todayStrengthSets(exerciseId, false).length) return false;
  const previous = previousWorkoutSets(exerciseId).filter((set) => !isCardioSet(set));
  if (!previous.length) return !todayStrengthSets(exerciseId, true).length;
  return todayStrengthSets(exerciseId, true).length < previous.filter((set) => set.warmup).length;
}

// After a long break the numbers of the last workout are a poor suggestion, so
// the form starts from the lighter load the coach would advise.
function comebackAdvice(exerciseId) {
  const context = buildCoachContext(state, exerciseId);
  if (!context.supported || context.currentSets.length || !context.historicalSessions.length) return null;
  const advice = recommendNextSet(context);
  return advice.reasonCodes.some(code => ["layoff_return", "exercise_break", "return_limited", "lighter_needed", "check_equipment"].includes(code)) ? advice : null;
}

function suggestedDraftSet(exerciseId, fallback = {}) {
  const warmup = fallback.warmup ?? defaultStrengthType(exerciseId);
  const today = todayStrengthSets(exerciseId, warmup);
  const previousAll = previousWorkoutSets(exerciseId).filter((set) => !isCardioSet(set));
  const previous = previousAll.filter((set) => Boolean(set.warmup) === warmup);
  const latest = today.at(-1);
  // Once today's weight differs from last time, keep following today.
  const changedToday = latest && previous[today.length - 1]?.weight !== latest.weight;
  const target = (changedToday ? latest : previous[today.length]) || latest || previous[0] || previousAll.at(-1) || null;
  const bodyweight = state.exercises.find((item) => item.id === exerciseId)?.equipmentType === "bodyweight";
  const comeback = !warmup && !today.length ? comebackAdvice(exerciseId) : null;
  if (comeback) return { weight: String(comeback.weight ?? ""), reps: String(comeback.targetReps ?? ""), reserve: fallback.reserve ?? "", warmup };
  return {
    weight: target ? String(target.weight) : fallback.weight || (bodyweight ? "0" : ""),
    reps: target ? String(target.reps) : fallback.reps || String(state.exercises.find(item => item.id === exerciseId)?.coachRepMin || 8),
    reserve: fallback.reserve ?? "",
    warmup
  };
}

function iconHtml(exercise) {
  const artwork = catalogItem(exercise.name)?.art || artworkByName.get(normalizeName(exercise.name));
  if (artwork && !exercise.useCustomImage) {
    return `<img class="exercise-art" src="./exercises/${artwork}.webp" alt="" />`;
  }
  if (exercise.image) return `<img src="${esc(exercise.image)}" alt="" />`;
  return `<span>${esc(exercise.icon || "🏋️")}</span>`;
}

function haptic(pattern = 18) {
  if ("vibrate" in navigator) navigator.vibrate(pattern);
}

function notify(text, tone = "") {
  toast = { text, tone };
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast = null;
    document.querySelector(".toast")?.remove();
  }, 2400);
}

function showToast(text) {
  notify(text, "success");
  document.querySelector(".toast")?.remove();
  document.querySelector(".shell")?.insertAdjacentHTML("beforeend", `<div class="toast success" role="status">${localizeText(text)}</div>`);
}

function showUndo(record) {
  toast = null;
  window.clearTimeout(toastTimer);
  undoRecord = record;
  window.clearTimeout(undoTimer);
  undoTimer = window.setTimeout(() => {
    undoRecord = null;
    undoTimer = null;
    document.querySelector(".undo-bar")?.remove();
  }, UNDO_DURATION_MS);
}

function clearUndo() {
  window.clearTimeout(undoTimer);
  undoTimer = null;
  undoRecord = null;
}

function restTimerSecondsLeft() {
  return restTimerEnd ? Math.max(0, Math.ceil((restTimerEnd - Date.now()) / 1000)) : 0;
}

function restTimerProgress() {
  return Math.max(0, Math.min(1, restTimerSecondsLeft() / Math.max(1, restTimerTotal))) * 360;
}

function renderRestTimer() {
  return `<div class="rest-timer"><div class="timer-ring" style="--timer-progress:${restTimerProgress()}deg"><strong class="rest-timer-value">${formatDuration(restTimerSecondsLeft())}</strong></div><span>Отдых</span><button type="button" data-action="extend-timer">+30 ${tr("с", "s")}</button><button type="button" data-action="stop-timer" aria-label="Закрыть таймер">×</button></div>`;
}

function startRestTimer() {
  if (!state.settings.restTimerEnabled) return;
  const seconds = Number(state.settings.restTimerSeconds || 90);
  runRestTimer(Date.now() + seconds * 1000, seconds);
}

function runRestTimer(end, total) {
  window.clearInterval(restTimerTick);
  restTimerEnd = end;
  restTimerTotal = Number(total) || 90;
  restTimerTick = window.setInterval(() => {
    const remaining = restTimerSecondsLeft();
    const output = document.querySelector(".rest-timer-value");
    if (output) output.textContent = formatDuration(remaining);
    document.querySelector(".timer-ring")?.style.setProperty("--timer-progress", `${restTimerProgress()}deg`);
    if (remaining > 0) return;
    window.clearInterval(restTimerTick);
    restTimerTick = null;
    restTimerEnd = null;
    haptic([200, 100, 200]);
    // Only swap the timer for a toast: a full render would drop an open keyboard.
    document.querySelector(".rest-timer")?.remove();
    showToast("Отдых закончен");
  }, 500);
}

function stopRestTimer() {
  window.clearInterval(restTimerTick);
  restTimerTick = null;
  restTimerEnd = null;
  render();
}

function render() {
  const transitionClass = routeTransition ? `route-${routeTransition}` : "";
  routeTransition = "";
  const app = document.querySelector("#app");
  app.innerHTML = `
    <div class="shell ${route.name === "exercise" ? "exercise-shell" : ""}">
      ${route.name === "exercise" || (route.name === "progress" && route.id) ? "" : `<header class="topbar">
        <button class="brand" data-action="home" aria-label="На главную">
          <span class="brand-mark">${currentLanguage === "et" ? "T" : "Ж"}</span>
          <span><strong>Силовой журнал</strong><small>локально на устройстве</small></span>
        </button>
        <button class="install-button" data-action="install" ${deferredInstallPrompt ? "" : "hidden"}>Установить</button>
      </header>`}
      ${storageFailed ? `<section class="storage-alert" role="alert"><span>${tr("Память браузера заполнена, последние записи не сохранены. Скачайте копию прямо сейчас.", "Brauseri mälu on täis ja viimased kirjed pole salvestatud. Laadi kohe varukoopia alla.")}</span><button data-action="export">Скачать JSON</button></section>` : ""}
      <main class="${transitionClass}">${renderRoute()}</main>
      ${editingExerciseId ? renderExerciseEditor() : ""}
      ${coachSheetOpen && coachRecommendation ? renderCoachSheet() : ""}
      ${toast && !undoRecord ? `<div class="toast ${toast.tone || ""}">${toast.text}</div>` : ""}
      ${undoRecord ? `<div class="undo-bar ${undoRecord.tone || ""}" role="status"><span class="undo-message"><i aria-hidden="true">${undoRecord.tone === "record" ? "★" : undoRecord.kind === "insert" ? "↶" : "✓"}</i>${undoRecord.message}</span><button type="button" data-action="undo-last">Отменить</button></div>` : ""}
      ${restTimerEnd ? renderRestTimer() : ""}
      <nav class="bottom-nav nav-${route.name === "exercise" ? "home" : route.name} ${exerciseFormOpen || editingExerciseId ? "context-hidden" : ""} ${route.name === "exercise" && keypadOpen ? "keypad-active" : ""}">
        <button class="${route.name === "home" || route.name === "exercise" ? "active" : ""}" data-action="home">${tr("Зал", "Saal")}</button>
        <button class="${route.name === "progress" ? "active" : ""}" data-action="progress">Прогресс</button>
        <button class="${route.name === "history" ? "active" : ""}" data-action="history">История</button>
        <button class="${route.name === "settings" ? "active" : ""}" data-action="settings">Настр.</button>
      </nav>
    </div>
  `;
  applyDocumentLanguage();
  localizeUi(app);
  fitWeightText();
  document.querySelector(".previous-strip-sets .current")?.scrollIntoView({ block: "nearest", inline: "center" });
}

function renderRoute() {
  if (route.name === "exercise") return renderExercise(route.id);
  if (route.name === "progress") return renderProgress(route.id);
  if (route.name === "history") return renderHistory();
  if (route.name === "settings") return renderSettings();
  return renderHome();
}

function renderHome() {
  return `
    ${renderTodayCard()}
    ${renderBackupNudge()}
    <section class="home-toolbar">
      <input type="search" id="search" placeholder="Найти упражнение" autocomplete="off" value="${esc(exerciseSearchQuery)}" />
      <button data-action="toggle-form" aria-label="Новое упражнение">+</button>
    </section>
    ${exerciseFormOpen ? renderNewExerciseEditor() : ""}
    ${renderHomeExerciseGroups()}
  `;
}

function renderTodayCard() {
  const byDay = setsByDay();
  const today = byDay.get(dayKey(Date.now())) || [];
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, index) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index));
  const weekdays = tr("Пн Вт Ср Чт Пт Сб Вс", "E T K N R L P").split(" ");
  const summary = daySummary(today);
  const recordIds = recordSetIds(state.sets);
  const records = today.filter((set) => recordIds.has(set.id)).length;
  const doneIds = [...new Set(today.map((set) => set.exerciseId))];
  const last = state.sets.reduce((max, set) => Math.max(max, set.createdAt), 0);
  const title = today.length ? tr("Сегодня", "Täna")
    : last ? tr("Что сегодня делаем?", "Mida täna teeme?") : tr("Первая тренировка", "Esimene treening");
  const subtitle = today.length
    ? [tr(`${summary.setCount} подх.`, `${summary.setCount} seeriat`), summary.tonnage ? tr(`${formatWeight(summary.tonnage)} кг`, `${formatWeight(summary.tonnage)} kg`) : "", summary.distanceM ? formatDistanceKm(summary.distanceKm) : "", records ? `<b>★ ${records}</b>` : ""].filter(Boolean).join(" · ")
    : last ? `${tr("Прошлая", "Eelmine")}: ${relativeDay(last)}` : tr("Выберите упражнение ниже и запишите подход", "Vali allpool harjutus ja salvesta seeria");
  return `
    <section class="today-card">
      <div class="today-card-head">
        <div><h1>${title}</h1><p>${subtitle}</p></div>
      </div>
      <div class="week-dots">${week.map((date, index) => {
        const key = dayKey(date.getTime());
        const trained = byDay.has(key);
        return `<span class="${trained ? "trained" : ""} ${key === dayKey(Date.now()) ? "today" : ""}"><small>${weekdays[index]}</small><i>${trained ? "✓" : date.getDate()}</i></span>`;
      }).join("")}</div>
      ${doneIds.length ? `
        <div class="quick-start">
          <div>
            ${doneIds.map((id) => {
              const exercise = state.exercises.find((item) => item.id === id);
              return exercise ? `<button data-open-exercise="${id}"><i aria-hidden="true">✓</i>${nameHtml(exercise)}<small>${today.filter((set) => set.exerciseId === id).length}</small></button>` : "";
            }).join("")}
          </div>
        </div>` : ""}
    </section>
  `;
}

function renderBackupNudge() {
  const lastBackup = Number(state.settings.lastExportAt) || 0;
  const unsaved = state.sets.filter((set) => set.createdAt > lastBackup).length;
  if (unsaved < 20 || daysSince(lastBackup) < 30) return "";
  return `<section class="backup-nudge"><span>${tr("Данные живут только на этом телефоне. Сохраните копию.", "Andmed on ainult selles telefonis. Salvesta varukoopia.")}</span><button data-action="export">${tr("Скачать", "Laadi alla")}</button></section>`;
}

function lastUsedAt(exerciseId) {
  return setsForExercise(exerciseId).at(-1)?.createdAt || 0;
}

function renderHomeExerciseGroups() {
  const query = normalizeName(exerciseSearchQuery);
  const favorites = new Set(state.settings.favoriteExerciseIds || []);
  const ordered = state.exercises
    .map((exercise) => ({ exercise, used: lastUsedAt(exercise.id) }))
    .sort((a, b) => Number(favorites.has(b.exercise.id)) - Number(favorites.has(a.exercise.id)) || b.used - a.used);
  const mine = ordered.filter(({ exercise, used }) => used || favorites.has(exercise.id));
  const present = categories.filter(([key]) => state.exercises.some((exercise) => exercise.category === key));
  const known = homeFilter === "mine" || homeFilter === "all" || present.some(([key]) => key === homeFilter);
  const filter = !known || (homeFilter === "mine" && !mine.length) ? mine.length ? "mine" : "all" : homeFilter;
  const matches = (exercise) => {
    const searchable = `${exercise.name} ${label(equipment, exercise.equipmentType)} ${label(categories, exercise.category)}`;
    const item = catalogItem(exercise.name);
    const aliases = item ? [item.name, ...item.aliases, item.keywords].join(" ") : "";
    return normalizeName(`${searchable} ${localizeText(searchable)} ${aliases}`).includes(query);
  };
  const shown = query ? ordered.filter(({ exercise }) => matches(exercise))
    : filter === "mine" ? mine
      : filter === "all" ? ordered
        : ordered.filter(({ exercise }) => exercise.category === filter);
  const chips = [...(mine.length ? [["mine", tr("Мои", "Minu")]] : []), ...present, ["all", tr("Все", "Kõik")]];
  return `
    <section class="exercise-groups">
      ${query ? "" : `<div class="filter-chips" role="group" aria-label="${tr("Группа упражнений", "Harjutuste rühm")}">${chips.map(([key, title]) => `<button data-action="home-filter" data-filter="${key}" class="${key === filter ? "active" : ""}" aria-pressed="${key === filter}">${title}</button>`).join("")}</div>`}
      <div class="ex-list">${shown.map(({ exercise }) => renderExerciseCard(exercise)).join("")}</div>
      ${shown.length ? "" : `<p class="muted no-results">${tr("Ничего не нашлось. Новое упражнение добавляется кнопкой +.", "Midagi ei leitud. Uue harjutuse saad lisada nupuga +.")}</p>`}
    </section>
  `;
}

function renderExerciseCard(exercise) {
  const sets = setsForExercise(exercise.id);
  const info = sets.length ? headline(exercise) : null;
  const favorite = (state.settings.favoriteExerciseIds || []).includes(exercise.id);
  return `
    <article class="ex-card" data-open-exercise="${exercise.id}" role="button" tabindex="0">
      <div class="exercise-icon">${iconHtml(exercise)}</div>
      <div class="ex-card-main">
        <h3>${nameHtml(exercise)}</h3>
        <p>${sets.length ? relativeDay(sets.at(-1).createdAt) : label(equipment, exercise.equipmentType)}</p>
      </div>
      ${info?.last ? `<div class="ex-card-score"><strong>${info.text}</strong><small class="${info.previousTone}">${info.previousText}</small></div>` : "<span></span>"}
      <button class="favorite-button ${favorite ? "active" : ""}" data-action="toggle-favorite" data-id="${exercise.id}" aria-label="${favorite ? "Убрать из избранного" : "Добавить в избранное"}" aria-pressed="${favorite}">${favorite ? "★" : "☆"}</button>
    </article>
  `;
}

function renderExerciseForm(exercise = null) {
  const coachDefaults = exerciseCoachDefaults(exercise || { equipmentType: "barbell" }, exercise ? setsForExercise(exercise.id) : []);
  const showCoachSettings = !exercise || coachSupported(exercise);
  const dumbbellCount = exerciseDumbbellCount(exercise || { equipmentType: "dumbbell", name: "" });
  const pairedDumbbells = exercise?.equipmentType === "dumbbell" && dumbbellCount === 2;
  return `
    <form class="panel exercise-form" data-form="exercise" ${exercise ? `data-id="${exercise.id}"` : ""}>
      <h2>${exercise ? "Редактировать упражнение" : "Новое упражнение"}</h2>
      <div class="form-grid">
        <label>Название<input name="name" required value="${esc(exercise?.name)}" /></label>
        <label>Иконка<input name="icon" maxlength="4" value="${esc(exercise?.icon || "🏋️")}" /></label>
        <label>Группа<select name="category">${categories.map(([k, v]) => `<option value="${k}" ${exercise?.category === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Оборудование<select name="equipmentType">${equipment.map(([k, v]) => `<option value="${k}" ${exercise?.equipmentType === k ? "selected" : ""}>${v}</option>`).join("")}</select></label>
        <label class="dumbbell-count-field ${exercise?.equipmentType === "dumbbell" ? "" : "is-hidden"}">Гантелей в упражнении<select name="dumbbellCount"><option value="2" ${dumbbellCount === 2 ? "selected" : ""}>Две</option><option value="1" ${dumbbellCount === 1 ? "selected" : ""}>Одна</option></select></label>
        <label class="wide bar-weight-field ${["barbell", "smith"].includes(exercise?.equipmentType) ? "" : "is-hidden"}">${tr("Вес грифа, кг", "Kangi mass, kg")}<input name="barWeight" placeholder="${tr("Неизвестен", "Teadmata")}" type="text" inputmode="decimal" value="${exercise?.barWeight ?? ""}" /><small>${tr("Для EZ-грифа укажите его фактическую массу. Если она неизвестна, оставьте поле пустым и записывайте общий вес.", "EZ-kangi puhul sisesta selle tegelik mass. Kui mass pole teada, jäta väli tühjaks ja märgi koguraskus.")}</small></label>
        ${showCoachSettings ? `<label class="wide">${tr("Основная мышца", "Põhilihas")}<select name="muscle"><option value="">${exercise ? tr(`Авто: ${muscleName(exerciseMuscles({ ...exercise, muscle: "" }).main)}`, `Automaatne: ${muscleName(exerciseMuscles({ ...exercise, muscle: "" }).main)}`) : tr("Авто, по названию", "Automaatne, nime järgi")}</option>${MUSCLES.map((key) => `<option value="${key}" ${exercise?.muscle === key ? "selected" : ""}>${muscleName(key)}</option>`).join("")}</select></label>` : ""}
        ${showCoachSettings ? `
          <fieldset class="wide coach-form-fields">
            <legend>Настройки тренера</legend>
            <label class="wide">${tr("Цель", "Eesmärk")}<select data-coach-goal>${[
              ["strength", tr("Сила · 4–6 повторений", "Jõud · 4–6 kordust")],
              ["muscle", tr("Мышечная масса · 8–12", "Lihasmass · 8–12")],
              ["accessory", tr("Изоляция · 10–15", "Isolatsioon · 10–15")],
              ["raises", tr("Махи и разведения · 12–20", "Tõsted ja lendamised · 12–20")],
              ["endurance", tr("Выносливость · 15–20", "Vastupidavus · 15–20")],
              ["custom", tr("Свой диапазон", "Oma vahemik")]
            ].map(([key, text]) => `<option value="${key}" ${coachGoal(coachDefaults.repMin, coachDefaults.repMax) === key ? "selected" : ""}>${text}</option>`).join("")}</select></label>
            <label><span class="weight-increment-label">${pairedDumbbells ? "Минимальный шаг общего веса, кг" : "Минимальный шаг веса, кг"}</span><input name="weightIncrement" type="number" inputmode="decimal" min="0.25" step="0.25" required value="${coachDefaults.increment}" /></label>
            <label>Нижняя граница повторений<input name="coachRepMin" type="number" inputmode="numeric" min="1" max="99" required value="${coachDefaults.repMin}" /></label>
            <label>Верхняя граница повторений<input name="coachRepMax" type="number" inputmode="numeric" min="1" max="100" required value="${coachDefaults.repMax}" /></label>
            <label class="wide load-list ${["bodyweight", "cardio"].includes(exercise?.equipmentType) ? "is-hidden" : ""}">${tr("Доступные веса, кг", "Saadaolevad raskused, kg")}<input name="availableWeights" value="${(exercise?.availableWeights || []).map(formatLoad).join(" ")}" placeholder="10 12 14 17,5 20" /></label>
            <small class="load-list ${["bodyweight", "cardio"].includes(exercise?.equipmentType) ? "is-hidden" : ""}">${tr("Через пробел. Для пары укажите сумму двух гантелей. Для штанги включите гриф. Пустое поле оставляет обычный шаг.", "Eralda tühikuga. Paaril märgi mõlema hantli summa, kangil koos kangi massiga. Tühi väli kasutab tavalist sammu.")}</small>
            <small class="coach-weight-semantics">${pairedDumbbells ? "Для пары указывается сумма двух одинаковых гантелей; шаг тоже общий для пары." : "Используется только для локальных рекомендаций силовых подходов."}</small>
          </fieldset>
        ` : ""}
        <label class="wide">Своя картинка<span class="file-picker"><span class="file-picker-text">Выбрать файл</span><input type="file" name="image" accept="image/*" data-image-input /></span></label>
      </div>
      <div class="actions">
        <button class="primary" type="submit">${exercise ? "Сохранить" : "Добавить"}</button>
        <button type="button" data-action="close-overlay">Закрыть</button>
      </div>
    </form>
  `;
}

function muscleName(key) {
  return key ? tr(...muscleNames[key]) : tr("не определена", "määramata");
}

function renderNewExerciseEditor() {
  return `<div class="modal-backdrop" data-action="close-overlay"><div class="modal-sheet" role="dialog" aria-modal="true">${renderExerciseForm()}</div></div>`;
}

function renderExerciseEditor() {
  const exercise = state.exercises.find((item) => item.id === editingExerciseId);
  if (!exercise) return "";
  return `
    <div class="modal-backdrop" data-action="close-overlay">
      <div class="modal-sheet" role="dialog" aria-modal="true">
        ${renderExerciseForm(exercise)}
        <button class="danger-zone" data-action="delete-exercise" data-id="${exercise.id}">Удалить упражнение</button>
      </div>
    </div>
  `;
}

function renderExercise(exerciseId) {
  const exercise = state.exercises.find((item) => item.id === exerciseId);
  if (!exercise) return `<section class="panel"><h1>Упражнение не найдено</h1></section>`;
  const editingSet = state.sets.find((set) => set.id === editingSetId && set.exerciseId === exerciseId);
  return `
    <header class="workout-header">
      <button data-action="app-back" class="workout-back" aria-label="Назад">←</button>
      <div><h1>${nameHtml(exercise)}</h1><span>${label(equipment, exercise.equipmentType)}</span></div>
      <button data-action="toggle-exercise-menu" class="workout-menu-button" aria-label="Другие действия" aria-expanded="${exerciseMenuOpen}">•••</button>
    </header>
    ${exerciseMenuOpen ? `
      <div class="exercise-action-menu">
        <button type="button" data-action="progress-exercise" data-id="${exercise.id}">Прогресс</button>
        <button type="button" data-action="edit-exercise" data-id="${exercise.id}">Править</button>
      </div>` : ""}
    ${isCardioExercise(exercise) ? renderCardioEntry(exercise, editingSet) : renderStrengthEntry(exercise, editingSet)}
  `;
}

function renderEditBanner(editingSet, title) {
  if (!editingSet) return "";
  return `<div class="edit-banner"><strong>${title}</strong><div><button type="button" data-action="delete-set" data-id="${editingSet.id}">Удалить</button><button type="button" data-action="cancel-edit">Отмена</button></div></div>`;
}

function renderWhenField(editingSet) {
  if (!editingSet) return "";
  return `<label class="when-field"><span>${tr("Дата и время", "Kuupäev ja kellaaeg")}</span><input type="datetime-local" name="when" required max="${localDateTime(Date.now() + 60_000)}" value="${esc(editDraft.when)}" /></label>`;
}

function renderNoteField(note, placeholder) {
  const open = noteOpen || note;
  return open
    ? `<label class="set-note compact-note"><textarea name="note" rows="2" placeholder="${placeholder}">${esc(note)}</textarea></label>`
    : `<input type="hidden" name="note" value="">`;
}

function renderStrengthEntry(exercise, editingSet) {
  const values = editingSet ? editDraft : { ...draftSet, note: draftNote };
  if (editingSet) exercise = { ...exercise, platesOnly: Boolean(editingSet.platesOnly) };
  const showLoadMode = !editingSet && exercise.barWeight == null && ["barbell", "smith"].includes(exercise.equipmentType);
  const invalid = validateStrengthDraft(values, exercise);
  const weightIncrement = exerciseCoachDefaults(exercise, setsForExercise(exercise.id)).increment;
  const day = editingSet ? dayKey(editingSet.createdAt) : dayKey(Date.now());
  const selectedRir = values.reserve === "" || values.reserve == null ? "" : Number(values.reserve);
  const pairedDumbbells = exercise.equipmentType === "dumbbell" && exerciseDumbbellCount(exercise) === 2;
  const weightLabel = exercise.platesOnly ? tr("Блины всего", "Kettad kokku") : pairedDumbbells ? "Общий вес"
    : exercise.equipmentType === "dumbbell" ? "Вес гантели"
      : exercise.equipmentType === "bodyweight" ? tr("Доп. вес", "Lisaraskus") : "Вес";
  const hint = strengthWeightHint(exercise, values.weight);
  const showRir = !values.warmup || selectedRir !== "";
  const comeback = editingSet || values.warmup ? null : comebackAdvice(exercise.id);
  return `
    <form class="set-entry workout-console ${editingSet ? "editing" : ""}" data-form="set" data-id="${exercise.id}" data-kind="strength" novalidate>
      ${renderEditBanner(editingSet, "Редактирование подхода")}
      ${renderPreviousStrip(exercise.id, values, editingSet)}
      <div class="set-type-switch" role="group" aria-label="Тип подхода">
        <button type="button" data-action="set-type" data-warmup="true" class="${values.warmup ? "active" : ""}" aria-pressed="${Boolean(values.warmup)}">Разминка</button>
        <button type="button" data-action="set-type" data-warmup="false" class="${values.warmup ? "" : "active"}" aria-pressed="${!values.warmup}">Рабочий</button>
        <input type="checkbox" name="warmup" ${values.warmup ? "checked" : ""} hidden />
      </div>
      <div class="input-pair workout-values">
        <label class="number-control"><span>${weightLabel} <small>кг</small></span><div><button type="button" data-step-field="weight" data-delta="-${weightIncrement}" aria-label="${tr("Уменьшить вес", "Vähenda raskust")}">−</button><input inputmode="${nativeKeyboard ? "decimal" : "none"}" name="weight" value="${esc(values.weight)}" placeholder="—" ${nativeKeyboard ? "" : "readonly"} data-set-field="weight" class="${keypadOpen && activeSetField === "weight" ? "active" : ""}" /><button type="button" data-step-field="weight" data-delta="${weightIncrement}" aria-label="${tr("Увеличить вес", "Suurenda raskust")}">+</button></div></label>
        <label class="number-control"><span>Повторы</span><div><button type="button" data-step-field="reps" data-delta="-1" aria-label="${tr("Меньше повторов", "Vähem kordusi")}">−</button><input inputmode="${nativeKeyboard ? "numeric" : "none"}" name="reps" value="${esc(values.reps)}" placeholder="8" ${nativeKeyboard ? "" : "readonly"} data-set-field="reps" class="${keypadOpen && activeSetField === "reps" ? "active" : ""}" /><button type="button" data-step-field="reps" data-delta="1" aria-label="${tr("Больше повторов", "Rohkem kordusi")}">+</button></div></label>
      </div>
      ${showLoadMode ? `<div class="load-mode" role="group" aria-label="${tr("Что входит в вес", "Raskuse arvestus")}">
        <button type="button" data-action="load-mode" data-mode="total" aria-pressed="${!exercise.platesOnly}">${tr("С грифом", "Koos kangiga")}</button>
        <button type="button" data-action="load-mode" data-mode="plates" aria-pressed="${Boolean(exercise.platesOnly)}">${tr("Только блины", "Ainult kettad")}</button>
      </div>` : ""}
      ${hint ? `<small class="strength-weight-hint equipment-hint">${hint}</small>` : ""}
      ${comeback && !comeback.reasonCodes.includes("return_limited") && Number(values.weight) === comeback.weight ? `<small class="strength-weight-hint">${tr(`Перерыв ${comeback.signals.gapDays} дн., поэтому начинаем легче.`, `Paus ${comeback.signals.gapDays} päeva, seega alustame kergemalt.`)}</small>` : ""}
      ${keypadOpen ? renderKeypad() : ""}
      <div class="rir-control ${showRir ? "" : "is-hidden"}">
        <div><strong>RIR</strong><span>повторов в запасе</span></div>
        <input type="hidden" name="reserve" value="${selectedRir}">
        <div class="rir-chips" role="group" aria-label="RIR — повторов в запасе">
          ${[0, 1, 2, 3, 4].map((value) => {
            const active = value === 4 ? selectedRir !== "" && selectedRir >= 4 : selectedRir === value;
            return `<button type="button" data-rir-value="${value}" class="${active ? "active" : ""}" aria-pressed="${active}">${value === 4 ? "4+" : value}</button>`;
          }).join("")}
        </div>
      </div>
      ${renderNoteField(values.note, "Техника, самочувствие, настройка")}
      ${renderWhenField(editingSet)}
      ${formError ? `<p class="form-error">${formError}</p>` : ""}
      <button class="primary save-set" type="submit" ${invalid ? "disabled" : ""}>${saveLabel(values, editingSet, invalid)}</button>
      <div class="workout-tertiary-actions">
        ${values.note ? "<span></span>" : `<button class="note-toggle" type="button" data-action="toggle-note">${noteOpen ? "Скрыть заметку" : "+ Добавить заметку"}</button>`}
        ${!editingSet && coachSupported(exercise) ? `<button class="coach-button compact-coach-button" type="button" data-action="open-coach">${tr("Совет тренера", "Treeneri nõuanne")}</button>` : ""}
      </div>
      ${renderDaySets(exercise.id, day, Boolean(editingSet))}
    </form>
  `;
}

function saveLabel(values, editingSet, invalid) {
  if (editingSet) return "Сохранить изменения";
  if (invalid === "Укажите RIR") return tr("Выберите RIR, чтобы записать", "Salvestamiseks vali RIR");
  return values.warmup ? tr("Записать разминку", "Salvesta soojendus") : "Записать подход";
}

// The whole previous workout at a glance; the current position is highlighted
// and a tap copies the values into the form.
function renderPreviousStrip(exerciseId, values, editingSet) {
  const warmup = Boolean(values.warmup);
  const reference = editingSet ? editingSet.createdAt : Date.now();
  const previous = previousWorkoutSets(exerciseId, reference).filter((set) => !isCardioSet(set) && Boolean(set.warmup) === warmup);
  if (!previous.length || (editingSet && Boolean(editingSet.platesOnly) !== Boolean(previous[0].platesOnly))) return "";
  const index = editingSet
    ? strengthSetsOn(exerciseId, dayKey(reference), warmup).findIndex((set) => set.id === editingSet.id)
    : todayStrengthSets(exerciseId, warmup).length;
  return `
    <section class="previous-strip">
      <div class="previous-strip-head"><strong>${warmup ? tr("Прошлая разминка", "Eelmine soojendus") : tr("Прошлый раз", "Eelmine kord")}</strong><span>${relativeDay(previous[0].createdAt)}</span></div>
      <div class="previous-strip-sets">${previous.map((set, position) => `<button type="button" data-action="apply-set-chip" data-weight="${set.weight}" data-reps="${set.reps}" data-warmup="${warmup}" class="${position === index ? "current" : position < index ? "done" : ""}"><strong>${formatLoad(set.weight)} × ${set.reps}</strong>${warmup ? "" : `<small>RIR ${reserveValue(set)}</small>`}</button>`).join("")}</div>
    </section>
  `;
}

function relativeDay(ts) {
  const days = daysSince(ts);
  const ago = days <= 0 ? tr("сегодня", "täna")
    : days === 1 ? tr("вчера", "eile")
      : days < 14 ? tr(`${days} дн. назад`, `${days} p tagasi`)
        : days < 60 ? tr(`${Math.round(days / 7)} нед. назад`, `${Math.round(days / 7)} näd tagasi`)
          : tr(`${Math.round(days / 30)} мес. назад`, `${Math.round(days / 30)} kuud tagasi`);
  return days <= 1 ? ago : `${formatDate(ts)} · ${ago}`;
}

function assessmentText(result) {
  if (!result) return "";
  const signed = (value) => `${value > 0 ? "+" : "−"}${formatLoad(Math.abs(value))}`;
  if (result.kind === "record") {
    if (result.metric === "weight") return tr(`Рекорд веса: ${signed(result.delta)} кг`, `Raskuse rekord: ${signed(result.delta)} kg`);
    if (result.metric === "reps") return tr(`Рекорд повторов: ${signed(result.delta)}`, `Korduste rekord: ${signed(result.delta)}`);
    return tr(`Рекорд силы: ${formatWeight(result.value)} кг на раз`, `Jõurekord: 1RM ${formatWeight(result.value)} kg`);
  }
  if (result.kind === "first") return tr("Точка отсчёта", "Lähtepunkt");
  if (result.kind === "extra") return tr("Подход сверх прошлого раза", "Lisaseeria võrreldes eelmisega");
  if (result.kind === "equal") return tr("Наравне с прошлым разом", "Sama mis eelmisel korral");
  const better = result.kind === "better";
  if (result.metric === "reps") return tr(`${signed(result.delta)} повт. к прошлому разу`, `${signed(result.delta)} kordust eelmisega võrreldes`);
  if (result.metric === "weight") return tr(`${signed(result.delta)} кг к прошлому разу`, `${signed(result.delta)} kg eelmisega võrreldes`);
  return better ? tr("Легче, чем в прошлый раз", "Kergem kui eelmisel korral") : tr("Тяжелее, чем в прошлый раз", "Raskem kui eelmisel korral");
}

function assessmentBadge(result) {
  if (!result || result.kind === "first") return "";
  const mark = { record: "★", better: "▲", equal: "=", extra: "+", below: "▽" }[result.kind];
  return `<span class="set-badge ${result.kind}" title="${assessmentText(result)}">${mark}</span>`;
}

function verdictText(verdict) {
  if (!verdict) return "";
  return {
    record: verdict.records > 1 ? tr(`${verdict.records} рекорда`, `${verdict.records} rekordit`).replace(/^([5-9]|\d\d+) рекорда/, "$1 рекордов") : tr("Новый рекорд", "Uus rekord"),
    better: tr("Лучше прошлого раза", "Parem kui eelmisel korral"),
    steady: tr("На уровне", "Tase püsib"),
    lighter: tr("Спокойная тренировка", "Rahulik treening"),
    first: tr("Начало положено", "Algus on tehtud"),
    done: tr("Работа сделана", "Töö tehtud")
  }[verdict.kind];
}

function renderVerdict(verdict) {
  return verdict ? `<span class="verdict ${verdict.kind}">${verdict.kind === "record" ? "★ " : ""}${verdictText(verdict)}</span>` : "";
}

function renderDaySets(exerciseId, day, editing) {
  const all = setsForExercise(exerciseId);
  const sets = all.filter((set) => !isCardioSet(set) && dayKey(set.createdAt) === day);
  if (!sets.length) return "";
  const verdict = sets.some(s => Boolean(s.platesOnly) !== Boolean(sets[0].platesOnly)) ? null : assessSession(sets, all);
  const ratio = verdict?.previousVolume ? verdict.volume / verdict.previousVolume : null;
  return `<section class="today-workout-sets">
    <div class="today-workout-head"><strong>${editing && day !== dayKey(Date.now()) ? formatDate(sets[0].createdAt) : "Сегодня"}</strong>${renderVerdict(verdict)}</div>
    ${ratio != null ? `
      <div class="volume-meter ${ratio >= 1 ? "full" : ""}">
        <div><i style="width:${Math.min(100, Math.round(ratio * 100))}%"></i></div>
        <span>${tr(`Объём ${formatLoad(verdict.volume)} из ${formatLoad(verdict.previousVolume)} кг прошлого раза`, `Maht ${formatLoad(verdict.volume)}, eelmisel korral ${formatLoad(verdict.previousVolume)} kg`)}</span>
      </div>` : ""}
    <div>${sets.map((set, index) => renderDaySetRow(set, index, all)).join("")}</div>
  </section>`;
}

function renderDaySetRow(set, index, exerciseSets) {
  return `
    <button type="button" class="workout-set-row ${set.warmup ? "warmup" : ""} ${set.id === lastTouchedSetId ? "just-saved" : ""} ${set.id === editingSetId ? "is-editing" : ""}" data-action="edit-set" data-id="${set.id}" aria-label="${tr("Редактировать подход", "Muuda seeriat")} ${index + 1}">
      <span class="set-index">${index + 1}</span>
      <strong>${formatLoad(set.weight)} × ${set.reps}</strong>
      <span class="set-kind">${set.platesOnly ? tr("блины · ", "kettad · ") : ""}${set.warmup ? tr("разминка", "soojendus") : `RIR ${reserveValue(set)}`}${set.note ? " · ✎" : ""}</span>
      ${assessmentBadge(assessSet(set, exerciseSets)) || `<span></span>`}
      <span class="edit-glyph" aria-hidden="true">›</span>
    </button>
  `;
}

function renderCardioEntry(exercise, editingSet) {
  const values = editingSet ? editDraft : { ...draftCardio, note: draftNote };
  const rowing = isRowingExercise(exercise);
  const elliptical = isEllipticalExercise(exercise);
  const day = dayKey(editingSet ? editingSet.createdAt : Date.now());
  const all = setsForExercise(exercise.id).filter(isCardioSet);
  const sets = all.filter((set) => dayKey(set.createdAt) === day);
  const previous = previousWorkoutSets(exercise.id, editingSet ? editingSet.createdAt : Date.now()).filter(isCardioSet);
  return `
    <form class="set-entry workout-console cardio-console ${editingSet ? "editing" : ""}" data-form="set" data-id="${exercise.id}" data-kind="cardio" novalidate>
      ${renderEditBanner(editingSet, "Редактирование кардио")}
      ${previous.length ? `
        <section class="previous-strip">
          <div class="previous-strip-head"><strong>${tr("Прошлый раз", "Eelmine kord")}</strong><span>${relativeDay(previous[0].createdAt)}</span></div>
          <div class="previous-strip-sets">${previous.map((set) => `<button type="button" data-action="apply-cardio" data-id="${set.id}"><strong>${formatDuration(cardioDurationSec(set))}</strong><small>${cardioDistanceM(set) ? formatDistanceMeters(cardioDistanceM(set)) : ""}</small></button>`).join("")}</div>
        </section>` : ""}
      <div class="quick-row">
        ${rowing ? `<button type="button" data-action="cardio-distance" data-distance="3000">3000 м тест</button><button type="button" data-action="cardio-setting" data-setting="9">Заслонка 9</button>` : ""}
        ${elliptical ? `<button type="button" data-action="cardio-duration" data-minutes="8" data-seconds="0">8 мин разогрев</button>` : ""}
        <button type="button" data-action="cardio-duration" data-minutes="10" data-seconds="0">10 мин</button>
        <button type="button" data-action="cardio-duration" data-minutes="20" data-seconds="0">20 мин</button>
      </div>
      <div class="input-pair cardio-pair">
        <label class="number-control"><span>Минуты</span><input inputmode="numeric" name="minutes" value="${esc(values.minutes)}" placeholder="13" /></label>
        <label class="number-control"><span>Секунды</span><input inputmode="numeric" name="seconds" value="${esc(values.seconds)}" placeholder="30" /></label>
      </div>
      <div class="input-pair cardio-pair">
        <label class="number-control"><span>Дистанция, м${rowing ? "" : ` (${tr("можно пусто", "võib tühjaks jätta")})`}</span><input inputmode="numeric" name="distanceM" value="${esc(values.distanceM)}" placeholder="${rowing ? "3000" : "—"}" /></label>
        <label class="number-control cardio-setting"><span>Настройка тренажёра</span><input inputmode="decimal" name="setting" value="${esc(values.setting)}" placeholder="${tr("например", "näiteks")} 9" /></label>
      </div>
      ${renderNoteField(values.note, "Самочувствие или настройка")}
      ${renderWhenField(editingSet)}
      ${formError ? `<p class="form-error">${formError}</p>` : ""}
      <button class="primary save-set" type="submit">${editingSet ? "Сохранить изменения" : "Записать кардио"}</button>
      ${values.note ? "" : `<div class="workout-tertiary-actions"><button class="note-toggle" type="button" data-action="toggle-note">${noteOpen ? "Скрыть заметку" : "+ Добавить заметку"}</button></div>`}
      ${sets.length ? `
        <section class="today-workout-sets">
          <div class="today-workout-head"><strong>${day === dayKey(Date.now()) ? "Сегодня" : formatDate(sets[0].createdAt)}</strong></div>
          <div>${sets.map((set, index) => `<button type="button" class="workout-set-row ${set.id === lastTouchedSetId ? "just-saved" : ""} ${set.id === editingSetId ? "is-editing" : ""}" data-action="edit-set" data-id="${set.id}"><span class="set-index">${index + 1}</span><strong>${formatDuration(cardioDurationSec(set))}</strong><span class="set-kind">${cardioDetails(set, rowing)}</span><span></span><span class="edit-glyph" aria-hidden="true">›</span></button>`).join("")}</div>
        </section>` : ""}
    </form>
  `;
}

function cardioDetails(set, rowing) {
  const distance = cardioDistanceM(set);
  return [
    distance ? formatDistanceMeters(distance) : "",
    distance ? rowing ? `${formatDuration(rowingSplit500(set))} /500 м` : `${formatWeight(cardioSpeed(set))} км/ч` : "",
    set.setting ? `<bdi data-user>${esc(set.setting)}</bdi>` : ""
  ].filter(Boolean).join(" · ");
}

function cardioFeedback(set) {
  const previous = previousWorkoutSets(set.exerciseId, set.createdAt).filter((item) => isCardioSet(item) && cardioSpeed(item) > 0);
  if (!previous.length || !cardioSpeed(set)) return "";
  const best = Math.max(...previous.map(cardioSpeed));
  const change = Math.round((cardioSpeed(set) / best - 1) * 100);
  if (change > 0) return tr(`быстрее прошлого раза на ${change}%`, `eelmisest ${change}% kiirem`);
  if (cardioDistanceM(set) > Math.max(...previous.map(cardioDistanceM))) return tr("дистанция больше прошлой", "pikem distants kui eelmisel korral");
  return "";
}

function strengthFormValues(form) {
  const reserve = form.elements.reserve?.value ?? "";
  return {
    weight: form.elements.weight?.value || "",
    reps: form.elements.reps?.value || "",
    reserve: reserve === "" ? "" : Number(reserve),
    warmup: Boolean(form.elements.warmup?.checked)
  };
}

// Editing has its own draft, so re-rendering never throws away typed changes.
function captureForm() {
  const form = document.querySelector("[data-form='set']");
  if (!form) return;
  const note = form.elements.note?.value || "";
  const values = form.dataset.kind === "strength" ? strengthFormValues(form) : {
    minutes: form.elements.minutes.value,
    seconds: form.elements.seconds.value,
    distanceM: form.elements.distanceM.value,
    setting: form.elements.setting.value
  };
  if (editingSetId) {
    editDraft = { ...editDraft, ...values, note, when: form.elements.when?.value || editDraft.when };
    return;
  }
  draftNote = note;
  if (form.dataset.kind === "strength") draftSet = values;
  else draftCardio = values;
}

function updateDraft(values) {
  captureForm();
  if (editingSetId) editDraft = { ...editDraft, ...values };
  else if ("minutes" in values || "distanceM" in values || "setting" in values) draftCardio = { ...draftCardio, ...values };
  else draftSet = { ...draftSet, ...values };
  render();
}

function syncReserveUi(root, reserve) {
  const value = reserve === "" || reserve == null ? "" : Number(reserve);
  const form = root.querySelector("[data-form='set'][data-kind='strength']");
  if (!form) return;
  if (form.elements.reserve) form.elements.reserve.value = value;
  form.querySelectorAll("[data-rir-value]").forEach((button) => {
    const active = value !== "" && Number(button.dataset.rirValue) === Math.min(4, Number(value));
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

function finishSetEditing() {
  const returnRoute = editingReturnRoute;
  editingSetId = null;
  editDraft = null;
  formError = "";
  keypadOpen = false;
  editingReturnRoute = null;
  if (returnRoute?.name === "history") {
    activeHistoryDay = returnRoute.activeHistoryDay || activeHistoryDay;
    historyCursor = returnRoute.historyCursor ? new Date(returnRoute.historyCursor) : historyCursor;
    route = { name: "history" };
    window.history.replaceState({ trainingLogRoute: route, scrollY: 0 }, "");
    return;
  }
}

function renderSetRow(set) {
  const exercise = state.exercises.find((item) => item.id === set.exerciseId);
  const cardio = isCardioSet(set);
  const details = cardio
    ? cardioDetails(set, isRowingExercise(exercise))
    : set.warmup ? tr("разминка", "soojendus") : `RIR ${reserveValue(set)}`;
  const time = new Date(set.createdAt).toLocaleTimeString(currentLanguage === "et" ? "et-EE" : "ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `
    <button type="button" class="workout-set-row history-set ${set.warmup ? "warmup" : ""} ${set.id === lastTouchedSetId ? "just-saved" : ""}" data-action="edit-set" data-id="${set.id}">
      <span class="set-index">${time}</span>
      <strong>${cardio ? formatDuration(cardioDurationSec(set)) : `${formatLoad(set.weight)} × ${set.reps}`}</strong>
      <span class="set-kind">${set.platesOnly ? tr("блины · ", "kettad · ") : ""}${details}${set.note ? ` · <bdi data-user>${esc(set.note)}</bdi>` : ""}</span>
      ${cardio ? "<span></span>" : assessmentBadge(assessSet(set, setsForExercise(set.exerciseId))) || "<span></span>"}
      <span class="edit-glyph" aria-hidden="true">›</span>
    </button>
  `;
}

function validateStrengthDraft(values, exercise) {
  const weight = parseLoad(values.weight);
  const reps = Number(values.reps || 0);
  const bodyweight = exercise?.equipmentType === "bodyweight";
  if (!Number.isFinite(weight) || weight < 0 || (weight === 0 && !bodyweight)) return "Вес должен быть больше 0";
  if (!Number.isInteger(reps) || reps <= 0) return "Повторы должны быть больше 0";
  if (values.reserve === "" || values.reserve == null) return values.warmup ? "" : "Укажите RIR";
  const reserve = Number(values.reserve);
  if (!Number.isFinite(reserve) || reserve < 0) return "Запас должен быть 0 или больше";
  return "";
}

function openCoachSheet() {
  if (editingSetId || route.name !== "exercise") return;
  captureForm();
  const context = buildCoachContext(state, route.id, Date.now(), draftSet.warmup ? null : parseLoad(draftSet.weight));
  if (!context.supported) return;
  coachContext = context;
  coachRecommendation = recommendNextSet(context);
  coachSheetOpen = true;
  keypadOpen = false;
  openOverlay();
}

function renderCoachSheet() {
  const exercise = state.exercises.find((item) => item.id === route.id);
  const view = formatCoachRecommendation(coachRecommendation, currentLanguage);
  const recommendation = coachRecommendation;
  const range = recommendation.reps && recommendation.reps.min !== recommendation.reps.max
    ? `${recommendation.reps.min}–${recommendation.reps.max}` : "";
  const rir = typeof recommendation.targetRir === "object" && recommendation.targetRir
    ? `${recommendation.targetRir.min}–${recommendation.targetRir.max}`
    : recommendation.targetRir;
  const canApply = recommendation.weight != null && recommendation.reps != null;
  const last = coachContext.historicalSessions.at(-1);
  const bodyweight = coachContext.bodyweight;
  const setText = (weight, reps) => bodyweight && !weight ? `${reps} ${view.copy.repsOnly}` : `${formatLoad(weight)} × ${reps}`;
  const rest = canApply ? restAdvice(coachContext) : null;
  const recordReps = canApply && ["hold", "increase"].includes(recommendation.action) && !recommendation.reasonCodes.some((code) => ["return_day", "layoff_return", "return_limited", "prior_work", "exercise_break", "equipment_changed", "plateau_recheck"].includes(code))
    ? recordTarget(recommendation.weight, recommendation.targetReps, comparableSets(exercise.id)) : null;
  const started = todayStrengthSets(exercise.id).length > 0;
  const unknownBar = ["barbell", "smith"].includes(exercise.equipmentType) && exercise.barWeight == null;
  const warmups = canApply && !started && !bodyweight && !exercise.platesOnly && (!unknownBar || exercise.availableWeights?.length)
    ? warmupPlan(recommendation.weight, coachContext.increment, ["barbell", "smith"].includes(exercise.equipmentType) ? exercise.barWeight ?? 0 : 0, exercise.availableWeights)
    : [];
  const hint = canApply ? strengthWeightHint(exercise, recommendation.weight) : "";
  return `
    <div class="modal-backdrop coach-backdrop" data-action="close-overlay">
      <section class="modal-sheet coach-sheet" role="dialog" aria-modal="true" aria-labelledby="coach-title">
        <div class="coach-sheet-head">
          <div><span>${view.title}</span><h2 id="coach-title">${view.action}</h2></div>
          <button type="button" data-action="close-overlay" aria-label="${view.copy.close}">×</button>
        </div>
        ${canApply ? `
          <div class="coach-goal">
            <small>${view.copy.goal}</small>
            <strong>${bodyweight && !recommendation.weight ? `${recommendation.targetReps} <i>${view.copy.repsOnly}</i>` : `${bodyweight ? "+" : ""}${formatLoad(recommendation.weight)} <i>кг</i> × ${recommendation.targetReps}`}</strong>
            <span>${range ? `${view.copy.range} ${range} · ` : ""}RIR ${rir}</span>
            ${hint ? `<em>${hint}</em>` : ""}
            ${recordReps ? `<em class="coach-record">★ ${view.copy.record(setText(recommendation.weight, recordReps))}</em>` : ""}
          </div>` : ""}
        ${rest ? `<p class="coach-rest">${view.copy.rest(formatDuration(rest.elapsed), formatDuration(rest.target), rest.personal)}</p>` : ""}
        <p class="coach-explanation">${view.explanation}</p>
        ${last ? `<div class="coach-facts"><span>${view.copy.last} · ${relativeDay(last.date)}</span><p>${last.sets.map((set) => `<b>${setText(set.weight, set.reps)}<small>RIR ${set.rir}</small></b>`).join("")}</p></div>` : ""}
        ${warmups.length ? `<div class="coach-facts"><span>${view.copy.warmup}</span><p>${warmups.map((set) => `<button type="button" data-action="apply-set-chip" data-weight="${set.weight}" data-reps="${set.reps}" data-warmup="true">${formatLoad(set.weight)} × ${set.reps}</button>`).join("")}</p></div>` : ""}
        ${!canApply && recommendation.reasonCodes.includes("enter_starting_weight") ? `<p class="muted">${view.copy.noApply}</p>` : ""}
        ${recommendation.action === "finish" ? `<p class="muted">${view.copy.finishHint}</p>` : ""}
        <div class="coach-actions">
          ${canApply ? `<button class="primary" type="button" data-action="apply-coach">${view.copy.apply}</button>` : `<button type="button" data-action="close-overlay">${view.copy.close}</button>`}
        </div>
        <p class="coach-safety">${view.copy.confidenceLabel}: ${view.confidence.toLowerCase()}, ${view.confidenceHint}. ${view.copy.safety}</p>
      </section>
    </div>
  `;
}

function applyCoachRecommendation() {
  if (coachRecommendation?.weight == null || !coachRecommendation.reps) return;
  // RIR stays empty: it must describe the set that was really done.
  draftSet = {
    weight: String(coachRecommendation.weight),
    reps: String(coachRecommendation.targetReps),
    reserve: "",
    warmup: false
  };
  closeOverlay();
}

// Dialogs own a history entry, so the Android back gesture closes the dialog
// and not the screen underneath it.
function overlayOpen() {
  return Boolean(coachSheetOpen || editingExerciseId || exerciseFormOpen);
}

function clearOverlay() {
  coachSheetOpen = false;
  coachRecommendation = null;
  coachContext = null;
  editingExerciseId = null;
  exerciseFormOpen = false;
}

function openOverlay() {
  exerciseMenuOpen = false;
  window.history.pushState({ trainingLogRoute: route, overlay: true, scrollY: window.scrollY }, "");
  render();
}

function closeOverlay() {
  clearOverlay();
  render();
  if (window.history.state?.overlay) window.history.back();
}

function renderKeypad() {
  const weight = activeSetField === "weight";
  const digit = (key) => `<button type="button" data-key="${key}">${key}</button>`;
  return `
    <div class="keypad" role="group" aria-label="Цифровой ввод">
      ${["1", "2", "3"].map(digit).join("")}<button type="button" data-key="back" class="side" aria-label="${tr("Стереть", "Kustuta")}">⌫</button>
      ${["4", "5", "6"].map(digit).join("")}<button type="button" data-action="toggle-keyboard" class="side ${nativeKeyboard ? "active" : ""}" aria-label="Клавиатура">⌨</button>
      ${["7", "8", "9"].map(digit).join("")}<button type="button" data-action="${weight ? "keypad-next" : "close-keypad"}" class="side go">${weight ? tr("Повт. →", "Kord. →") : tr("Готово", "Valmis")}</button>
      <button type="button" data-key="dot" ${weight ? "" : "disabled"}>,</button>${digit("0")}<button type="button" data-key="clear">C</button>
    </div>
  `;
}

function refreshStrengthValidity(form) {
  const button = form?.querySelector(".save-set");
  if (!button) return;
  const values = strengthFormValues(form);
  const invalid = validateStrengthDraft(values, state.exercises.find((item) => item.id === form.dataset.id));
  button.disabled = Boolean(invalid);
  button.textContent = localizeText(saveLabel(values, editingSetId, invalid));
}

function updateStrengthWeightHint(form) {
  const hint = form?.querySelector(".equipment-hint");
  if (!hint) return;
  const exercise = state.exercises.find((item) => item.id === form.dataset.id);
  const editing = editingSetId && state.sets.find(item => item.id === editingSetId);
  hint.textContent = localizeText(strengthWeightHint(editing ? { ...exercise, platesOnly: Boolean(editing.platesOnly) } : exercise, form.elements.weight?.value));
}

function updateExerciseWeightSemantics(form) {
  if (!form) return;
  const paired = form.elements.equipmentType?.value === "dumbbell" && Number(form.elements.dumbbellCount?.value) === 2;
  const label = form.querySelector(".weight-increment-label");
  const hint = form.querySelector(".coach-weight-semantics");
  if (label) label.textContent = localizeText(paired ? "Минимальный шаг общего веса, кг" : "Минимальный шаг веса, кг");
  if (hint) hint.textContent = localizeText(paired
    ? "Для пары указывается сумма двух одинаковых гантелей; шаг тоже общий для пары."
    : "Используется только для локальных рекомендаций силовых подходов.");
}

function signedMetric(value, suffix = "") {
  if (value == null || !Number.isFinite(Number(value))) return "—";
  if (Math.abs(value) < 0.05) return `0${suffix}`;
  return `${value > 0 ? "+" : "−"}${formatWeight(Math.abs(value))}${suffix}`;
}

function renderStrengthChanges(last, previous, sessions) {
  const et = currentLanguage === "et";
  const weightUnit = et ? " kg" : " кг";
  if (!previous) return `<section class="panel progress-note"><h2>${et ? "Treeningute võrdlus" : "Сравнение тренировок"}</h2><p class="muted">${et ? "Praegu on selle harjutuse kohta üks treening. Võrdlus ilmub pärast järgmist treeningut." : "Пока записана одна тренировка этого упражнения. Сравнение появится после следующей."}</p></section>`;
  const strengthDelta = last.bestSessionE1RM && previous.bestSessionE1RM ? last.bestSessionE1RM - previous.bestSessionE1RM : null;
  const changes = [
    {
      title: et ? "Arvestuslik maksimum" : "Расчётный максимум",
      before: previous.bestSessionE1RM ? `${formatWeight(previous.bestSessionE1RM)}${weightUnit}` : "—",
      after: last.bestSessionE1RM ? `${formatWeight(last.bestSessionE1RM)}${weightUnit}` : "—",
      delta: signedMetric(strengthDelta, weightUnit),
      tone: strengthDelta == null || Math.abs(strengthDelta) < 0.05 ? "" : strengthDelta > 0 ? "good" : "bad"
    },
    {
      title: et ? "Rasked seeriad" : "Тяжёлые подходы",
      before: String(previous.hardSets),
      after: String(last.hardSets),
      delta: signedMetric(last.hardSets - previous.hardSets),
      tone: ""
    },
    {
      title: et ? "Kogumaht" : "Тоннаж",
      before: `${formatWeight(previous.tonnage)}${weightUnit}`,
      after: `${formatWeight(last.tonnage)}${weightUnit}`,
      delta: signedMetric(last.tonnage - previous.tonnage, weightUnit),
      tone: ""
    },
    {
      title: et ? "Keskmine varu" : "Средний запас",
      before: `${formatWeight(previous.avgReserve)} RIR`,
      after: `${formatWeight(last.avgReserve)} RIR`,
      delta: signedMetric(last.avgReserve - previous.avgReserve),
      tone: ""
    }
  ];
  const reserveDelta = last.avgReserve - previous.avgReserve;
  const reserveMeaning = reserveDelta < -0.05
    ? et
      ? `Eelmisel treeningul oli keskmine ${formatWeight(previous.avgReserve)} RIR. Muutus ${signedMetric(reserveDelta)} tähendab, et viimane treening oli veidi suutlikkuse piirile lähemal.`
      : `На предыдущей тренировке среднее значение было ${formatWeight(previous.avgReserve)} RIR. Изменение ${signedMetric(reserveDelta)} означает, что последняя тренировка была немного ближе к отказу.`
    : reserveDelta > 0.05
      ? et
        ? `Eelmisel treeningul oli keskmine ${formatWeight(previous.avgReserve)} RIR. Muutus ${signedMetric(reserveDelta)} tähendab, et viimases treeningus jäi rohkem kordusi varuks.`
        : `На предыдущей тренировке среднее значение было ${formatWeight(previous.avgReserve)} RIR. Изменение ${signedMetric(reserveDelta)} означает, что в последней тренировке оставалось больше повторов в запасе.`
      : et
        ? `Keskmine RIR jäi eelmise treeninguga peaaegu samaks.`
        : `Средний RIR почти не изменился по сравнению с предыдущей тренировкой.`;
  return `
    <section class="panel progress-note structured-note">
      <div class="section-head"><h2>${et ? "Kahe viimase treeningu võrdlus" : "Сравнение двух последних тренировок"}</h2><span>${formatDate(previous.date)} → ${formatDate(last.date)}</span></div>
      <p class="comparison-caption">${et ? "Vasakul on eelmine, paremal viimane treening. Arvesse lähevad ainult tööseeriad." : "Слева предыдущая, справа последняя тренировка. Учитываются только рабочие подходы."}</p>
      <div class="change-grid">
        ${changes.map((item) => `<div class="${item.tone}"><span>${item.title}</span><strong>${item.before} → ${item.after}</strong><small>${et ? "Muutus" : "Изменение"}: ${item.delta}</small></div>`).join("")}
      </div>
      <button class="ghost explanation-toggle" data-action="toggle-progress-explanation">${et ? progressExplanationOpen ? "Peida selgitus" : "Selgita näitajaid" : progressExplanationOpen ? "Скрыть объяснение" : "Объяснить показатели"}</button>
      ${progressExplanationOpen ? `
        <div class="progress-explanation">
          <div class="explanation-block">
            <h3>${et ? `Mida tähendab ${formatWeight(last.avgReserve)} RIR?` : `Что означает ${formatWeight(last.avgReserve)} RIR?`}</h3>
            <p>${et ? `See on viimase treeningu keskmine korduste varu. Pärast iga tööseeriat jäi keskmiselt veel umbes ${Math.floor(last.avgReserve)}–${Math.ceil(last.avgReserve)} võimalikku kordust.` : `Это средний запас повторов в последней тренировке. После каждого рабочего подхода оставалось в среднем ещё примерно ${Math.floor(last.avgReserve)}–${Math.ceil(last.avgReserve)} дополнительных повтора.`}</p>
            <p>${reserveMeaning} ${et ? "Väiksem RIR ei ole iseenesest parem ega halvem — see näitab ainult suuremat pingutust." : "Меньший RIR сам по себе не лучше и не хуже — он означает только более высокое усилие."}</p>
          </div>
          <div class="explanation-block">
            <h3>${et ? "Kuidas teisi näitajaid arvutatakse?" : "Как считаются остальные показатели?"}</h3>
            <p><strong>${et ? "Arvestuslik maksimum (e1RM)" : "Расчётный максимум (e1RM)"}</strong> — ${et ? "ühe korduse maksimumi hinnang treeningu parima tööseeria põhjal. See ei ole tegelikult tõstetud maksimum." : "оценка возможного максимума на одно повторение по лучшему рабочему подходу. Это не реально поднятый максимальный вес."}</p>
            <p><strong>${et ? "Rasked seeriad" : "Тяжёлые подходы"}</strong> — ${et ? "tööseeriad, mille RIR on 0–3." : "рабочие подходы с запасом от 0 до 3 RIR."} <strong>${et ? "Kogumaht" : "Тоннаж"}</strong> — ${et ? "kõigi tööseeriate raskus × kordused; soojendust ei arvestata." : "сумма веса × повторения во всех рабочих подходах; разминка не учитывается."}</p>
          </div>
          ${sessions.length === 2 ? `<p class="comparison-caution">${et ? "Ajaloos on praegu ainult kaks treeningut. See võrdlus näitab nende kahe korra erinevust, mitte veel püsivat arengusuunda." : "В истории пока только две тренировки. Сравнение показывает разницу между этими двумя тренировками, но ещё не устойчивую тенденцию."}</p>` : ""}
        </div>
      ` : ""}
    </section>
  `;
}

function trendChart({ values, labels, details, records = new Set(), type = "line", invert = false, format = formatWeight }) {
  const limit = 24;
  const offset = Math.max(0, values.length - limit);
  const shown = values.slice(offset);
  const W = 360;
  const H = 190;
  const pad = { l: 44, r: 14, t: 18, b: 26 };
  const width = W - pad.l - pad.r;
  const height = H - pad.t - pad.b;
  let max = Math.max(...shown);
  let min = type === "bar" ? 0 : Math.min(...shown);
  if (type !== "bar") {
    const margin = (max - min) * 0.15 || Math.abs(max) * 0.05 || 1;
    max += margin;
    min = Math.max(0, min - margin);
  }
  const range = max - min || 1;
  const slot = width / shown.length;
  const x = (index) => type === "bar" || shown.length === 1 ? pad.l + slot * (index + 0.5) : pad.l + 6 + ((width - 12) * index) / (shown.length - 1);
  const y = (value) => pad.t + (invert ? (value - min) / range : 1 - (value - min) / range) * height;
  const n = (value) => value.toFixed(1);
  const points = shown.map((value, index) => `${n(x(index))},${n(y(value))}`);
  const lastIndex = shown.length - 1;
  const labelStep = Math.max(1, Math.ceil(shown.length / 4));
  const axis = [0, 0.5, 1].map((share) => {
    const value = min + range * share;
    return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${n(y(value))}" y2="${n(y(value))}" /><text x="${pad.l - 7}" y="${n(y(value) + 3.5)}" text-anchor="end">${format(value)}</text>`;
  }).join("");
  const base = pad.t + height;
  return `
    <figure class="trend">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${details.at(-1)}">
        <defs><linearGradient id="trend-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" class="fill-top" /><stop offset="1" class="fill-bottom" /></linearGradient></defs>
        <g class="trend-axis">${axis}</g>
        ${type === "bar"
          ? shown.map((value, index) => `<rect class="trend-bar ${index === lastIndex ? "last" : ""}" x="${n(x(index) - Math.min(18, slot * 0.32))}" y="${n(y(value))}" width="${n(Math.min(36, slot * 0.64))}" height="${n(Math.max(1, base - y(value)))}" rx="4" />`).join("")
          : `<polygon class="trend-area" points="${n(x(0))},${base} ${points.join(" ")} ${n(x(lastIndex))},${base}" /><polyline class="trend-line" points="${points.join(" ")}" />
             ${shown.map((value, index) => records.has(index + offset)
               ? `<text class="trend-star" x="${n(x(index))}" y="${n(y(value) + 5.5)}" text-anchor="middle">★</text>`
               : `<circle class="trend-dot ${index === lastIndex ? "last" : ""}" cx="${n(x(index))}" cy="${n(y(value))}" r="${index === lastIndex ? 5 : 3.5}" />`).join("")}`}
        <g class="trend-labels">${labels.slice(offset).map((text, index) => (index === lastIndex || (index % labelStep === 0 && lastIndex - index >= labelStep * 0.7))
          ? `<text x="${n(x(index))}" y="${H - 7}" text-anchor="${index === lastIndex && shown.length > 1 ? "end" : index === 0 && shown.length > 1 ? "start" : "middle"}">${text}</text>` : "").join("")}</g>
        ${shown.map((_, index) => `<rect class="trend-hit" data-detail="${details[index + offset]}" x="${n(pad.l + slot * index)}" y="0" width="${n(slot)}" height="${H}" />`).join("")}
      </svg>
      <figcaption>${details.at(-1)}</figcaption>
    </figure>
  `;
}

function renderSparkline(values, invert = false) {
  const clean = values.filter((value) => Number.isFinite(value)).slice(-10);
  if (clean.length < 2) return `<svg class="spark" viewBox="0 0 96 34" aria-hidden="true"></svg>`;
  const max = Math.max(...clean);
  const min = Math.min(...clean);
  const point = (value, index) => {
    const share = max === min ? 0.5 : (value - min) / (max - min);
    return [4 + (88 * index) / (clean.length - 1), 5 + (invert ? share : 1 - share) * 24].map((item) => item.toFixed(1));
  };
  const [cx, cy] = point(clean.at(-1), clean.length - 1);
  return `<svg class="spark" viewBox="0 0 96 34" aria-hidden="true"><polyline points="${clean.map((value, index) => point(value, index).join(",")).join(" ")}" /><circle cx="${cx}" cy="${cy}" r="3.4" /></svg>`;
}

// One headline metric per exercise, so every screen judges progress the same way.
function headlineMetric(exercise, sessions) {
  if (isCardioExercise(exercise)) {
    if (sessions.some((session) => session.distanceM > 0)) {
      return isRowingExercise(exercise)
        ? { title: tr("Темп на 500 м", "Tempo 500 m kohta"), invert: true, value: (session) => session.pace500Sec, format: formatDuration, unit: "" }
        : { title: tr("Средняя скорость", "Keskmine kiirus"), value: (session) => session.speedKmh || null, format: formatWeight, unit: tr("км/ч", "km/h") };
    }
    return { title: tr("Время", "Aeg"), value: (session) => session.durationSec, format: formatDuration, unit: "" };
  }
  if (sessions.some((session) => session.bestSessionE1RM > 0)) {
    return { title: tr("Расчётный максимум", "Arvestuslik maksimum"), value: (session) => session.bestSessionE1RM || null, format: formatWeight, unit: tr("кг", "kg"), milestone: true };
  }
  return { title: tr("Лучший подход", "Parim seeria"), value: (session) => session.maxReps || null, format: formatWeight, unit: tr("повт.", "kordust") };
}

function headline(exercise, sessions = progressForExercise(exercise.id)) {
  const metric = headlineMetric(exercise, sessions);
  const points = sessions.map((session) => ({ date: session.date, value: metric.value(session) })).filter((point) => point.value > 0);
  const first = points[0];
  const last = points.at(-1);
  const change = points.length > 1 ? last.value - first.value : null;
  const previousChange = points.length > 1 ? last.value - points.at(-2).value : null;
  const tone = (delta) => delta == null || Math.abs(delta) < 0.05 ? "" : (metric.invert ? delta < 0 : delta > 0) ? "good" : "down";
  const signed = (delta) => `${delta > 0 ? "+" : "−"}${metric.format(Math.abs(delta))}${metric.unit ? ` ${metric.unit}` : ""}`;
  return {
    metric, points, first, last, change, previousChange,
    changeTone: tone(change),
    previousTone: tone(previousChange),
    changeText: change == null ? "" : Math.abs(change) < 0.05 ? tr("без изменений", "muutuseta") : signed(change),
    previousText: previousChange == null ? "" : Math.abs(previousChange) < 0.05 ? "=" : signed(previousChange),
    text: last ? `${metric.format(last.value)}${metric.unit ? ` ${metric.unit}` : ""}` : "—"
  };
}

function renderProgress(selectedId) {
  const tracked = trackedExercises();
  if (!tracked.length) {
    return `
      <section class="pg-empty">
        <div class="pg-empty-mark" aria-hidden="true">★</div>
        <h1>Здесь появится динамика после первых подходов</h1>
        <button class="primary" data-action="home">Записать упражнение</button>
      </section>
    `;
  }
  const selected = tracked.find((item) => item.exercise.id === selectedId);
  if (!selected) return renderProgressOverview(tracked);
  if (route.platesOnly != null && route.platesOnly !== Boolean(selected.exercise.platesOnly)) {
    const sets = selected.sets.filter(set => Boolean(set.platesOnly) === route.platesOnly);
    return renderProgressDetail({ ...selected.exercise, platesOnly: route.platesOnly },
      groupSetsByWorkout(sets).map(sessionMetrics).filter(session => session.workCount > 0));
  }
  return renderProgressDetail(selected.exercise, selected.sessions);
}

// A plain fact about the last seven days; nothing is shown when they are empty.
function renderMuscleWeek() {
  const { muscles, unassigned } = weeklyMuscleSets(state.exercises, state.sets);
  if (!muscles.length && !unassigned) return "";
  const scale = Math.max(10, ...muscles.map((item) => item.sets));
  return `
    <section class="pg-card">
      <div class="pg-card-head"><h2>${tr("Мышцы за 7 дней", "Lihased 7 päevaga")}</h2><span>${tr("подходы", "seeriad")}</span></div>
      <div class="pg-muscles">${muscles.map(({ muscle, sets }) => `<div><span>${muscleName(muscle)}</span><i aria-hidden="true"><b style="width:${Math.round((sets / scale) * 100)}%"></b></i><strong>${formatWeight(sets)}</strong></div>`).join("")}</div>
      <p class="pg-muscle-note">${tr("Помогающей мышце засчитана половина подхода. Для роста ориентир — около 10 в неделю, после перерыва меньше — это нормально.", "Abistavale lihasele läheb arvesse pool seeriat. Kasvuks on orientiir umbes 10 nädalas, pärast pausi on vähem täiesti normaalne.")}${unassigned ? ` ${tr(`Без мышцы: ${unassigned}. Её можно выбрать в настройках упражнения.`, `Lihaseta: ${unassigned}. Selle saad valida harjutuse seadetes.`)}` : ""}</p>
    </section>`;
}

function renderProgressOverview(tracked) {
  const current = weeklyActivity(state.sets);
  const { streak } = current;
  // After a long break show the weeks before it, not an empty chart.
  const paused = !current.weeks.some((week) => week.workouts);
  const weeks = paused ? weeklyActivity(state.sets, Math.max(...state.sets.map((set) => set.createdAt))).weeks : current.weeks;
  const lifted = state.sets.reduce((sum, set) => sum + (isCardioSet(set) || set.warmup ? 0 : set.weight * set.reps), 0);
  const monthAgo = Date.now() - 30 * 86_400_000;
  const recordIds = recordSetIds(state.sets);
  const records = state.sets.filter((set) => recordIds.has(set.id)).sort((a, b) => b.createdAt - a.createdAt);
  const monthDays = new Set(state.sets.filter((set) => set.createdAt >= monthAgo).map((set) => dayKey(set.createdAt))).size;
  const peak = Math.max(3, ...weeks.map((week) => week.workouts));
  const latestRecords = [];
  records.forEach((set) => {
    if (latestRecords.length < 3 && !latestRecords.some((item) => item.exerciseId === set.exerciseId)) latestRecords.push(set);
  });
  return `
    <section class="pg-head"><h1>Прогресс</h1></section>
    <section class="pg-stats">
      ${monthDays
        ? `<div><strong>${monthDays}</strong><span>${tr("тренировок за 30 дней", "treeningut 30 päevaga")}</span></div>`
        : `<div><strong>${setsByDay().size}</strong><span>${tr("тренировок всего", "treeningut kokku")}</span></div>`}
      ${streak > 1 || !lifted
        ? `<div><strong>${streak}</strong><span>${tr("недель подряд", "nädalat järjest")}</span></div>`
        : `<div><strong>${formatWeight(lifted / 1000)}</strong><span>${tr("тонн поднято всего", "tonni kokku tõstetud")}</span></div>`}
      <div class="gold"><strong>${records.length}</strong><span>${tr("рекордов всего", "rekordit kokku")}</span></div>
    </section>
    <section class="pg-card">
      <div class="pg-card-head"><h2>${tr("Регулярность", "Järjepidevus")}</h2><span>${paused ? tr("до перерыва", "enne pausi") : tr("тренировки по неделям", "treeningud nädalate kaupa")}</span></div>
      <div class="pg-weeks">${weeks.map((week, index) => `<div class="${index === weeks.length - 1 ? "now" : ""}" title="${formatDate(week.start)}: ${week.workouts}"><b>${week.workouts || ""}</b><i class="${week.workouts ? "" : "none"}" style="height:${week.workouts ? Math.round((week.workouts / peak) * 100) : 4}%"></i><small>${index === weeks.length - 1 && !paused ? tr("сейчас", "nüüd") : index % 3 === 0 || (paused && index === weeks.length - 1) ? formatDate(week.start) : ""}</small></div>`).join("")}</div>
    </section>
    ${renderMuscleWeek()}
    ${latestRecords.length ? `
      <section class="pg-card pg-records">
        <div class="pg-card-head"><h2>${tr("Последние рекорды", "Viimased rekordid")}</h2></div>
        ${latestRecords.map((set) => {
          const exercise = state.exercises.find((item) => item.id === set.exerciseId);
          return `<button data-action="progress-exercise" data-id="${set.exerciseId}"><i aria-hidden="true">★</i><span><strong>${nameHtml(exercise)}</strong><small>${assessmentText(assessSet(set, setsForExercise(set.exerciseId)))}</small></span><b>${formatLoad(set.weight)} × ${set.reps}<small>${formatDate(set.createdAt)}</small></b></button>`;
        }).join("")}
      </section>` : ""}
    <section class="pg-list">
      <h2>Упражнения</h2>
      ${tracked.map(({ exercise, sessions }) => {
        const info = headline(exercise, sessions);
        return `
          <button class="pg-row" data-action="progress-exercise" data-id="${exercise.id}">
            <span class="pg-row-name"><strong>${nameHtml(exercise)}</strong><small>${tr(`${sessions.length} трен.`, `${sessions.length} treeningut`)} · ${relativeDay(setsForExercise(exercise.id).at(-1).createdAt)}</small></span>
            ${renderSparkline(info.points.map((point) => point.value), info.metric.invert)}
            <span class="pg-row-value"><strong>${info.text}</strong><small class="${info.changeTone}">${info.changeText || tr("старт", "algus")}</small></span>
          </button>
        `;
      }).join("")}
    </section>
  `;
}

function progressTabs(exercise, sessions) {
  const line = (session, text) => `${formatDate(session.date)} · ${text}`;
  const tab = (key, title, pick, format, unit, options = {}) => ({ key, title, pick, format, details: (session) => line(session, `${format(pick(session))}${unit ? ` ${unit}` : ""}`), ...options });
  if (isCardioExercise(exercise)) {
    const rowing = isRowingExercise(exercise);
    const distance = sessions.some((session) => session.distanceM > 0);
    return [
      rowing && distance ? tab("pace", "Темп", (session) => session.pace500Sec, formatDuration, "/500 м", { invert: true, note: tr("Выше на графике — быстрее.", "Kõrgemal graafikul tähendab kiiremat tempot.") }) : null,
      !rowing && distance ? tab("speed", "Скорость", (session) => session.speedKmh || null, formatWeight, "км/ч") : null,
      distance ? tab("distance", "Дистанция", (session) => session.distanceKm || null, formatWeight, "км", { type: "bar" }) : null,
      tab("time", "Время", (session) => session.durationSec, formatDuration, "", { type: "bar" }),
      rowing && distance ? tab("projected", "3000 м", (session) => session.projected3000Sec, formatDuration, "", { invert: true, note: tr("Сколько заняли бы 3000 м в среднем темпе тренировки.", "Kui kaua võtaks 3000 m treeningu keskmise tempoga.") }) : null
    ].filter(Boolean);
  }
  const weighted = sessions.some((session) => session.bestSessionE1RM > 0);
  return [
    weighted ? tab("strength", "Сила", (session) => session.bestSessionE1RM || null, formatWeight, "кг", { note: tr("Оценка максимума на одно повторение по лучшему подходу. ★ — рекорд.", "Ühe korduse maksimumi hinnang parima seeria põhjal. ★ tähistab rekordit.") }) : null,
    weighted || exercise.platesOnly ? tab("weight", "Вес", (session) => session.maxWorkingWeight || null, formatLoad, "кг") : null,
    tab("reps", "Повторы", (session) => session.maxReps || null, formatWeight, tr("повт.", "kordust"), { note: tr("Лучший подход тренировки.", "Treeningu parim seeria.") }),
    weighted ? tab("tonnage", "Тоннаж", (session) => session.tonnage, formatWeight, "кг", { type: "bar", note: tr("Вес × повторения без разминки.", "Raskus × kordused ilma soojenduseta.") }) : null,
    tab("rir", "Запас", (session) => session.avgReserve, formatWeight, "RIR", { note: tr("Ниже — ближе к отказу. Это не хорошо и не плохо.", "Madalam tähendab suutlikkuse piirile lähemal. See pole hea ega halb.") })
  ].filter(Boolean);
}

function renderTrainingTrend(sessions) {
  const trend = progressWindow(sessions);
  const title = tr("За 8 недель", "8 nädala jooksul");
  if (!trend.reason) {
    return `<section class="pg-card"><strong>${title}</strong><p class="pg-note">${tr("Для сравнения нужны хотя бы две сопоставимые тренировки в каждой половине периода.", "Võrdluseks on vaja kummaski neljanädalases osas vähemalt kahte võrreldavat treeningut.")}</p></section>`;
  }
  const label = trend.shared != null
    ? tr(`Повторы в первом подходе · ${formatLoad(trend.shared)} кг`, `Esimese seeria kordused · ${formatLoad(trend.shared)} kg`)
    : tr("Расчётный максимум, кг", "Arvestuslik maksimum, kg");
  const note = trend.reason === "up" ? tr("Результат вырос.", "Tulemus paranes.")
    : trend.reason === "down" ? tr("Результат снизился. Проверьте, как менялись отдых и нагрузка.", "Tulemus langes. Vaata üle puhkus ja koormus.")
      : tr("Результат стабилен. Проверьте шаг веса и запас повторов.", "Tulemus on stabiilne. Kontrolli raskuse sammu ja varu.");
  return `<section class="pg-card"><strong>${title} · ${formatWeight(trend.before)} → ${formatWeight(trend.after)}</strong>
    <p class="pg-note">${label}. ${tr("Медианы двух периодов по 4 недели.", "Kahe neljanädalase perioodi mediaanid.")}</p>
    <p>${note} ${trend.hard ? tr("Как минимум в половине недавних первых подходов оставалось 0–1 повтор.", "Vähemalt pooltes hiljutistes esimestes seeriates jäi varuks 0–1 kordust.") : ""}</p></section>`;
}

function renderProgressDetail(exercise, sessions) {
  const info = headline(exercise, sessions);
  const cardio = isCardioExercise(exercise);
  const last = sessions.at(-1);
  const previous = sessions.at(-2);
  const tabs = progressTabs(exercise, sessions);
  const tab = tabs.find((item) => item.key === progressChartTab) || tabs[0];
  const points = sessions.filter((session) => Number.isFinite(tab.pick(session)) && tab.pick(session) != null);
  const bestValue = info.points.length ? Math[info.metric.invert ? "min" : "max"](...info.points.map((point) => point.value)) : null;
  const milestone = info.metric.milestone ? nextMilestone(bestValue) : null;
  const saved = setsForExercise(exercise.id);
  const all = saved.filter(set => Boolean(set.platesOnly) === Boolean(exercise.platesOnly));
  const otherMode = saved.some(set => !set.warmup && Boolean(set.platesOnly) !== Boolean(exercise.platesOnly));
  const recordIds = recordSetIds(all);
  const recordIndexes = new Set(points.flatMap((session, index) => all.some((set) => recordIds.has(set.id) && dayKey(set.createdAt) === dayKey(session.date)) ? [index] : []));
  const ring = 2 * Math.PI * 42;
  return `
    <header class="workout-header">
      <button data-action="progress" class="workout-back" aria-label="${tr("Все упражнения", "Kõik harjutused")}">←</button>
      <div><h1>${nameHtml(exercise)}</h1><span>${tr(`${sessions.length} трен.`, `${sessions.length} treeningut`)}</span></div>
      <span></span>
    </header>
    ${otherMode ? `<div class="load-mode">
      <button data-action="progress-mode" data-mode="total" aria-pressed="${!exercise.platesOnly}">${tr("С грифом", "Koos kangiga")}</button>
      <button data-action="progress-mode" data-mode="plates" aria-pressed="${Boolean(exercise.platesOnly)}">${tr("Только блины", "Ainult kettad")}</button>
    </div>` : ""}
    ${exercise.platesOnly ? `<p class="pg-note">${tr("Показаны только подходы без веса грифа.", "Ainult seeriad ilma kangi massita.")}</p>` : ""}
    <section class="pg-hero">
      <div>
        <span>${info.metric.title}</span>
        <strong>${info.text}</strong>
        ${info.change != null ? `<p class="${info.changeTone}">${info.changeText} ${tr("с", "alates")} ${formatDate(info.first.date)}</p>` : `<p>${tr("Следующая тренировка покажет разницу", "Järgmine treening näitab muutust")}</p>`}
        ${bestValue != null && Math.abs(bestValue - info.last.value) > 0.05 ? `<small>${tr("Лучшее", "Parim")}: ${info.metric.format(bestValue)} ${info.metric.unit}</small>` : ""}
      </div>
      ${milestone ? `
        <div class="pg-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="42" /><circle class="value" cx="50" cy="50" r="42" stroke-dasharray="${(ring * milestone.progress).toFixed(1)} ${ring.toFixed(1)}" /></svg>
          <p><strong>${milestone.target}</strong><small>${tr("кг цель", "kg siht")}</small></p>
        </div>` : ""}
    </section>
    ${milestone ? `<p class="pg-milestone">${tr(`До отметки ${milestone.target} кг осталось ${formatWeight(milestone.target - bestValue)} кг`, `Tähiseni ${milestone.target} kg on jäänud ${formatWeight(milestone.target - bestValue)} kg`)}</p>` : ""}
    <section class="pg-card">
      <div class="pg-tabs">${tabs.map((item) => `<button class="${item.key === tab.key ? "active" : ""}" data-action="progress-tab" data-tab="${item.key}" aria-pressed="${item.key === tab.key}">${item.title}</button>`).join("")}</div>
      ${points.length > 1 ? trendChart({ values: points.map(tab.pick), labels: points.map((session) => formatDate(session.date)), details: points.map(tab.details), records: tab.key === "strength" ? recordIndexes : new Set(), type: tab.type, invert: tab.invert, format: tab.format }) : `<p class="muted pg-single">${points.length ? `<strong>${tab.details(points[0])}</strong>${tr("График появится после второй тренировки.", "Graafik ilmub pärast teist treeningut.")}` : "Нет данных."}</p>`}
      ${tab.note ? `<p class="pg-note">${tab.note}</p>` : ""}
    </section>
    ${renderPersonalBests(exercise, sessions, all)}
    ${!cardio ? renderTrainingTrend(sessions) : ""}
    ${!cardio && previous && last.bestSessionE1RM ? renderStrengthChanges(last, previous, sessions) : ""}
    <section class="pg-card">
      <div class="pg-card-head"><h2>Последние тренировки</h2></div>
      ${sessions.slice(-8).reverse().map((session) => renderSessionRow(session, exercise, all)).join("")}
    </section>
    <button class="primary pg-start" data-open-exercise="${exercise.id}">${tr("Записать подход", "Lisa seeria")}</button>
  `;
}

function renderPersonalBests(exercise, sessions, sets) {
  const top = (items, pick, lowest = false) => items.reduce((best, item) => {
    const value = pick(item);
    if (value == null || !(value > 0)) return best;
    return !best || (lowest ? value < best.value : value > best.value) ? { item, value } : best;
  }, null);
  const cells = [];
  if (isCardioExercise(exercise)) {
    const rowing = isRowingExercise(exercise);
    const pace = rowing ? top(sessions, (session) => session.pace500Sec, true) : top(sessions, (session) => session.speedKmh);
    const distance = top(sessions, (session) => session.distanceKm);
    const time = top(sessions, (session) => session.durationSec);
    if (pace) cells.push([rowing ? tr("Лучший темп", "Parim tempo") : tr("Лучшая скорость", "Parim kiirus"), rowing ? `${formatDuration(pace.value)} /500 м` : `${formatWeight(pace.value)} км/ч`, pace.item.date]);
    if (distance) cells.push([tr("Самая длинная", "Pikim distants"), formatDistanceKm(distance.value), distance.item.date]);
    if (time) cells.push([tr("Дольше всего", "Pikim aeg"), formatDuration(time.value), time.item.date]);
  } else {
    const work = sets.filter((set) => !isCardioSet(set) && !set.warmup);
    const weight = top(work, (set) => set.weight * 1000 + set.reps);
    const strength = top(work.filter(validE1rmSet), estimatedE1rm);
    const reps = top(work, (set) => set.reps);
    const tonnage = top(sessions, (session) => session.tonnage);
    if (weight && weight.item.weight > 0) cells.push([tr("Самый большой вес", "Suurim raskus"), `${formatLoad(weight.item.weight)} кг × ${weight.item.reps}`, weight.item.createdAt]);
    if (strength) cells.push([tr("Самый сильный подход", "Tugevaim seeria"), `${formatLoad(strength.item.weight)} кг × ${strength.item.reps}`, strength.item.createdAt]);
    if (reps) cells.push([tr("Больше всего повторов", "Kõige rohkem kordusi"), `${reps.value} × ${formatLoad(reps.item.weight)} кг`, reps.item.createdAt]);
    if (tonnage) cells.push([tr("Лучший объём", "Suurim maht"), `${formatWeight(tonnage.value)} кг`, tonnage.item.date]);
  }
  return `
    <section class="pg-bests">
      <h2>${tr("Личные рекорды", "Isiklikud rekordid")}</h2>
      <div>${cells.map(([title, value, date]) => `<div><span>${title}</span><strong>${value}</strong><small>${formatDate(date)}</small></div>`).join("")}</div>
    </section>
  `;
}

function renderSessionRow(session, exercise, all) {
  if (session.type === "cardio") {
    const rowing = isRowingExercise(exercise);
    return `<article class="pg-session"><div><strong>${formatDate(session.date)}</strong></div><p>${formatDuration(session.durationSec)}${session.distanceM ? ` · ${formatDistanceKm(session.distanceKm)} · ${rowing ? `${formatDuration(session.pace500Sec)} /500 м` : `${formatWeight(session.speedKmh)} км/ч`}` : ""}</p></article>`;
  }
  return `
    <article class="pg-session">
      <div><strong>${formatDate(session.date)}</strong>${renderVerdict(assessSession(session.workingSets, all))}</div>
      <p>${session.workingSets.map((set) => `<span class="${assessSet(set, all)?.kind === "record" ? "record" : ""}">${formatLoad(set.weight)} × ${set.reps}</span>`).join("")}</p>
    </article>
  `;
}

function renderHistory() {
  const byDate = setsByDay();
  const recordIds = recordSetIds(state.sets);
  const recentDays = [...byDate.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 10);
  const visibleDays = [...byDate.entries()]
    .filter(([key]) => key.startsWith(monthKey(historyCursor)))
    .sort((a, b) => b[0].localeCompare(a[0]));
  return `
    <section class="progress-top history-top">
      <h1>История</h1>
      <button data-action="toggle-calendar">${historyCalendarOpen ? "Скрыть календарь" : "Открыть календарь"}</button>
    </section>
    ${historyCalendarOpen ? `
      <section class="calendar-shell">
        <div class="month-controls calendar-controls">
          <button data-action="history-month" data-delta="-1">←</button>
          <strong>${monthTitle(historyCursor)}</strong>
          <button data-action="history-month" data-delta="1">→</button>
        </div>
        <div class="panel">${renderCalendar(byDate)}</div>
      </section>
      ${visibleDays.length ? visibleDays.map(([key, items]) => renderHistoryDay(key, items, recordIds)).join("") : `<section class="panel"><p class="muted">В этом месяце тренировок нет.</p></section>`}
    ` : `
      <section class="history-recent-head"><h2>Последние тренировки</h2></section>
      ${recentDays.length ? recentDays.map(([key, items]) => renderHistoryDay(key, items, recordIds)).join("") : `<section class="panel"><p class="muted">История пока пустая.</p></section>`}
    `}
  `;
}

function renderCalendar(byDate) {
  const first = new Date(historyCursor.getFullYear(), historyCursor.getMonth(), 1);
  const last = new Date(historyCursor.getFullYear(), historyCursor.getMonth() + 1, 0);
  const startOffset = (first.getDay() + 6) % 7;
  const cells = [];
  for (let i = 0; i < startOffset; i += 1) cells.push(null);
  for (let day = 1; day <= last.getDate(); day += 1) {
    cells.push(new Date(historyCursor.getFullYear(), historyCursor.getMonth(), day));
  }
  const week = ["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"];
  return `
    <div class="calendar">
      ${week.map((item) => `<span class="weekday">${item}</span>`).join("")}
      ${cells.map((date) => {
        if (!date) return `<span></span>`;
        const key = dayKey(date.getTime());
        const items = byDate.get(key) || [];
        const summary = daySummary(items);
        return `
          <button class="calendar-day ${items.length ? "has-training" : ""} ${activeHistoryDay === key ? "selected" : ""}" data-action="history-day" data-day="${key}">
            <strong>${date.getDate()}</strong>
            ${items.length ? `<small title="${summary.exerciseCount} упр.">${summary.exerciseCount}</small>` : ""}
          </button>
        `;
      }).join("")}
    </div>
  `;
}

function renderHistoryDay(key, items, recordIds) {
  const expanded = activeHistoryDay === key;
  const title = new Intl.DateTimeFormat(currentLanguage === "et" ? "et-EE" : "ru-RU", { day: "numeric", month: "long", weekday: "long" }).format(new Date(items[0].createdAt));
  const summary = daySummary(items);
  const dayRecords = items.filter((set) => recordIds.has(set.id)).length;
  return `
    <section class="panel history-day">
      <button class="day-toggle" data-action="history-day" data-day="${key}">
        <span><strong>${title}</strong><small>${summary.exerciseCount} упр. · ${formatWeight(summary.tonnage)} кг${summary.cardioCount ? ` · ${formatDistanceKm(summary.distanceKm)}` : ""}</small></span>
        <span class="day-side">${dayRecords ? `<b class="verdict record">★ ${dayRecords}</b>` : ""}<i aria-hidden="true" class="${expanded ? "open" : ""}">›</i></span>
      </button>
      ${expanded ? exerciseGroupsForDay(items).map(({ exerciseId, exercise, sets, metrics }) => {
        const exerciseKey = `${key}:${exerciseId}${sets[0].platesOnly ? "-plates" : ""}`;
        const exerciseExpanded = expandedHistoryExercises.has(exerciseKey);
        const cardio = metrics.type === "cardio";
        return `
          <article class="history-exercise">
            <button class="exercise-toggle" data-action="history-exercise" data-key="${exerciseKey}">
              <span>${nameHtml(exercise)}${sets[0].platesOnly ? tr(" · без грифа", " · ilma kangita") : ""}${cardio ? "" : renderVerdict(assessSession(sets, setsForExercise(exerciseId)))}</span>
              <small>${cardio ? `${formatDuration(metrics.durationSec)}${metrics.distanceM ? ` · ${formatDistanceKm(metrics.distanceKm)}` : ""}` : metrics.workingSets.length ? metrics.workingSets.map((set) => `${formatLoad(set.weight)}×${set.reps}`).join("  ") : tr("только разминка", "ainult soojendus")}</small>
            </button>
            ${exerciseExpanded ? `<div class="sets-list">${sets.map(renderSetRow).join("")}</div>` : ""}
          </article>
        `;
      }).join("") : ""}
      ${expanded ? `<label class="day-note">Заметка к дню<textarea rows="2" data-day-note="${key}" placeholder="Как прошла тренировка?">${esc(state.dayNotes[key])}</textarea></label>` : ""}
    </section>
  `;
}

function renderSettings() {
  const days = setsByDay().size;
  const storageKb = Math.round(new Blob([JSON.stringify(state)]).size / 1024);
  return `
    <section class="progress-top settings-top">
      <h1>Настройки</h1>
      <button data-action="check-update">Проверить обновления</button>
    </section>
    <section class="panel preference-list">
      <div class="preference-row"><div><strong>Язык</strong><span>Текущий язык приложения</span></div><button data-action="language">${currentLanguage.toUpperCase()}</button></div>
      <div class="preference-row"><div><strong>Таймер отдыха</strong><span>Запускается после каждого силового подхода</span></div><label class="switch"><input type="checkbox" data-setting="rest-timer" ${state.settings.restTimerEnabled ? "checked" : ""} /><span></span></label></div>
      <div class="preference-row"><div><strong>${tr("Не гасить экран", "Hoia ekraan sees")}</strong><span>${tr("Пока открыто упражнение", "Kui harjutus on avatud")}</span></div><label class="switch"><input type="checkbox" data-setting="keep-awake" ${state.settings.keepAwake === false ? "" : "checked"} /><span></span></label></div>
      ${state.settings.restTimerEnabled ? `<label class="timer-duration">Длительность отдыха<select data-setting="rest-seconds">${[...new Set([60, 90, 120, 150, 180, 240, Number(state.settings.restTimerSeconds)])].sort((a, b) => a - b).map((seconds) => `<option value="${seconds}" ${Number(state.settings.restTimerSeconds) === seconds ? "selected" : ""}>${seconds} сек</option>`).join("")}</select></label>` : ""}
    </section>
    <section class="panel">
      <h2>Резервная копия</h2>
      <p class="muted">Экспорт сохраняет упражнения, подходы, картинки и настройки в один JSON-файл.</p>
      <p class="muted">${tr("Последняя копия", "Viimane varukoopia")}: ${state.settings.lastExportAt ? relativeDay(state.settings.lastExportAt) : tr("ещё не делали", "pole veel tehtud")}</p>
      <div class="actions settings-actions">
        <button class="primary" data-action="export">Скачать JSON</button>
        <label class="file-action">
          <span>Импорт JSON</span>
          <input type="file" accept="application/json,.json" data-action="import-file" />
        </label>
        ${localStorage.getItem(RECOVERY_KEY) ? `<button data-action="export-recovery">${tr("Скачать повреждённые данные", "Laadi alla vigased andmed")}</button>` : ""}
      </div>
    </section>
    <section class="panel technical-section">
      <button class="technical-toggle" data-action="toggle-technical"><span><strong>О приложении</strong><small>Хранилище, PWA и технические данные</small></span><b>${settingsTechnicalOpen ? "−" : "+"}</b></button>
      ${settingsTechnicalOpen ? `
        <section class="insight-grid compact-insights">
          <div class="insight"><span>${tr("Версия приложения", "Rakenduse versioon")}</span><strong>${__APP_VERSION__}</strong><p>GitHub Pages</p></div>
          <div class="insight"><span>Версия данных</span><strong>${state.schemaVersion || DATA_VERSION}</strong><p>Миграции применяются автоматически</p></div>
          <div class="insight"><span>Дней</span><strong>${days}</strong><p>Дни с записанными подходами</p></div>
          <div class="insight"><span>Подходов</span><strong>${state.sets.length}</strong><p>Все записи хранятся локально</p></div>
          <div class="insight"><span>Размер</span><strong>${storageKb} КБ</strong><p>Примерно в памяти браузера</p></div>
        </section>
        <div class="settings-list">
          <div><strong>Установка</strong><span>Кнопка установки появляется, когда браузер разрешает установку.</span></div>
          <div><strong>Обновления</strong><span>${tr("Проверяются при каждом открытии. Устанавливаются только по вашей кнопке.", "Kontrollitakse igal avamisel. Paigaldatakse ainult sinu loal.")}</span></div>
          <div><strong>Оффлайн</strong><span>Последняя загруженная версия открывается без сети, данные остаются на устройстве.</span></div>
        </div>
      ` : ""}
    </section>
  `;
}

// One set of listeners for the whole app: views are re-rendered as HTML, so
// handlers are looked up by data attributes instead of being bound every time.
const actions = {
  home: () => setRoute({ name: "home" }),
  progress: () => setRoute({ name: "progress" }),
  history: () => setRoute({ name: "history" }),
  settings: () => setRoute({ name: "settings" }),
  "app-back": () => window.history.back(),
  "progress-exercise": (button) => setRoute({ name: "progress", id: button.dataset.id }),
  "home-filter": (button) => {
    homeFilter = button.dataset.filter;
    render();
  },
  "toggle-favorite": (button) => {
    const favorites = new Set(state.settings.favoriteExerciseIds || []);
    favorites.has(button.dataset.id) ? favorites.delete(button.dataset.id) : favorites.add(button.dataset.id);
    state.settings.favoriteExerciseIds = [...favorites];
    saveState();
    haptic(8);
    render();
  },
  "toggle-form": () => {
    if (exerciseFormOpen) return closeOverlay();
    exerciseFormOpen = true;
    openOverlay();
  },
  "edit-exercise": (button) => {
    captureForm();
    editingExerciseId = button.dataset.id;
    openOverlay();
  },
  "close-overlay": closeOverlay,
  "delete-exercise": (button) => deleteExercise(button.dataset.id),
  "toggle-exercise-menu": () => {
    captureForm();
    exerciseMenuOpen = !exerciseMenuOpen;
    render();
  },
  "open-coach": openCoachSheet,
  "apply-coach": applyCoachRecommendation,
  "toggle-note": () => {
    captureForm();
    noteOpen = !noteOpen;
    render();
    if (noteOpen) document.querySelector("[name='note']")?.focus();
  },
  "load-mode": button => {
    const exercise = state.exercises.find(item => item.id === route.id);
    const platesOnly = button.dataset.mode === "plates";
    if (!exercise || editingSetId || exercise.barWeight != null || Boolean(exercise.platesOnly) === platesOnly) return;
    captureForm();
    exercise.platesOnly = platesOnly;
    keypadOpen = false;
    saveState();
    render();
  },
  "set-type": (button) => {
    const warmup = button.dataset.warmup === "true";
    captureForm();
    if (editingSetId) editDraft.warmup = warmup;
    else if (Boolean(draftSet.warmup) !== warmup) draftSet = suggestedDraftSet(route.id, { warmup });
    keypadOpen = false;
    render();
  },
  "apply-set-chip": (button) => {
    haptic(10);
    const values = { weight: button.dataset.weight, reps: button.dataset.reps, warmup: button.dataset.warmup === "true" };
    if (overlayOpen()) {
      draftSet = { ...values, reserve: "" };
      closeOverlay();
    } else {
      updateDraft(values);
    }
  },
  "apply-cardio": (button) => {
    const set = state.sets.find((item) => item.id === button.dataset.id);
    if (!set) return;
    haptic(10);
    updateDraft(cardioFormValues(set));
  },
  "cardio-duration": (button) => updateDraft({ minutes: button.dataset.minutes, seconds: button.dataset.seconds }),
  "cardio-distance": (button) => updateDraft({ distanceM: button.dataset.distance }),
  "cardio-setting": (button) => updateDraft({ setting: button.dataset.setting }),
  "keypad-next": () => openKeypad("reps"),
  "close-keypad": () => {
    captureForm();
    keypadOpen = false;
    nativeKeyboard = false;
    render();
  },
  "toggle-keyboard": () => {
    captureForm();
    nativeKeyboard = !nativeKeyboard;
    render();
    document.querySelector(`[data-set-field='${activeSetField}']`)?.focus();
  },
  "edit-set": (button) => startEditSet(button.dataset.id),
  "delete-set": (button) => deleteSet(button.dataset.id),
  "cancel-edit": () => {
    finishSetEditing();
    render();
  },
  "progress-mode": button => {
    route.platesOnly = button.dataset.mode === "plates";
    render();
  },
  "progress-tab": (button) => {
    progressChartTab = button.dataset.tab;
    render();
  },
  "toggle-progress-explanation": () => {
    progressExplanationOpen = !progressExplanationOpen;
    render();
  },
  "history-day": (button) => {
    const key = button.dataset.day;
    activeHistoryDay = activeHistoryDay === key ? null : key;
    const [year, month] = key.split("-").map(Number);
    historyCursor = new Date(year, month - 1, 1);
    render();
  },
  "history-exercise": (button) => {
    const key = button.dataset.key;
    expandedHistoryExercises.has(key) ? expandedHistoryExercises.delete(key) : expandedHistoryExercises.add(key);
    render();
  },
  "history-month": (button) => {
    historyCursor = shiftMonth(historyCursor, Number(button.dataset.delta));
    render();
  },
  "toggle-calendar": () => {
    historyCalendarOpen = !historyCalendarOpen;
    render();
  },
  language: () => {
    currentLanguage = currentLanguage === "et" ? "ru" : "et";
    saveState();
    document.querySelector(".update-prompt")?.remove();
    render();
    if (waitingServiceWorker) showUpdatePrompt(waitingServiceWorker);
  },
  export: exportJson,
  "export-recovery": () => downloadText(localStorage.getItem(RECOVERY_KEY) || "", `training-log-recovery-${dayKey(Date.now())}.json`),
  "check-update": checkForUpdates,
  "toggle-technical": () => {
    settingsTechnicalOpen = !settingsTechnicalOpen;
    render();
  },
  "undo-last": undoLastChange,
  "stop-timer": () => {
    captureForm();
    stopRestTimer();
  },
  "extend-timer": () => {
    restTimerEnd += 30_000;
    restTimerTotal = Math.max(restTimerTotal, restTimerSecondsLeft());
    document.querySelector(".rest-timer-value").textContent = formatDuration(restTimerSecondsLeft());
  },
  install: async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    deferredInstallPrompt = null;
    document.querySelector(".install-button")?.setAttribute("hidden", "");
  }
};

function bindAppEvents(app) {
  app.addEventListener("click", (event) => {
    const { target } = event;
    const control = target.closest("[data-action], [data-open-exercise], [data-step-field], [data-key], [data-rir-value], [data-set-field], .trend-hit");
    if (!control) {
      if (keypadOpen && !target.closest(".keypad, .workout-values")) actions["close-keypad"]();
      return;
    }
    // A backdrop only reacts to taps on itself, not on the dialog inside it.
    if (control.classList.contains("modal-backdrop") && target !== control) return;
    if (control.dataset.openExercise) return setRoute({ name: "exercise", id: control.dataset.openExercise });
    if (control.dataset.stepField) return stepField(control);
    if (control.dataset.key && !control.dataset.action) return handleKeypad(control.dataset.key);
    if (control.dataset.rirValue) return chooseRir(Number(control.dataset.rirValue));
    if (control.dataset.setField) return nativeKeyboard ? undefined : openKeypad(control.dataset.setField);
    if (control.dataset.detail) {
      const figure = control.closest(".trend");
      figure.querySelector("figcaption").textContent = control.dataset.detail;
      figure.querySelectorAll(".trend-hit").forEach((item) => item.classList.toggle("active", item === control));
      return;
    }
    if (control.dataset.action !== "import-file") actions[control.dataset.action]?.(control);
  });
  app.addEventListener("keydown", (event) => {
    if ((event.key === "Enter" || event.key === " ") && event.target.matches("[role='button'][data-open-exercise]")) {
      event.preventDefault();
      event.target.click();
    }
  });
  app.addEventListener("submit", (event) => {
    event.preventDefault();
    if (event.target.dataset.form === "set") saveSet(event.target);
    if (event.target.dataset.form === "exercise") saveExercise(event.target);
  });
  app.addEventListener("input", ({ target }) => {
    const editor = target.closest("[data-form='exercise']");
    if (editor && target.name === "weightIncrement") editor.dataset.manualStep = "1";
    if (editor && ["coachRepMin", "coachRepMax"].includes(target.name)) editor.dataset.manualRange = "1";
    if (editor && !editor.dataset.id && target.name === "name" && !editor.dataset.manualRange) {
      const [min, max] = defaultRange(target.value);
      editor.elements.coachRepMin.value = min;
      editor.elements.coachRepMax.value = max;
      editor.querySelector("[data-coach-goal]").value = coachGoal(min, max);
    }
    if (target.id === "search") {
      exerciseSearchQuery = target.value;
      const groups = app.querySelector(".exercise-groups");
      groups.outerHTML = renderHomeExerciseGroups();
      localizeUi(app.querySelector(".exercise-groups"));
    } else if (target.dataset.dayNote) {
      state.dayNotes[target.dataset.dayNote] = target.value;
      saveState();
    } else if (target.closest("[data-form='set']")) {
      captureForm();
      if (target.dataset.setField) refreshStrengthForm();
    }
  });
  app.addEventListener("change", ({ target }) => {
    const form = target.closest("[data-form='exercise']");
    if (form && (target.name === "equipmentType" || target.name === "dumbbellCount")) updateExerciseForm(form);
    if (form && target.matches("[data-coach-goal]") && COACH_GOALS[target.value]) {
      form.dataset.manualRange = "1";
      form.elements.coachRepMin.value = COACH_GOALS[target.value].repMin;
      form.elements.coachRepMax.value = COACH_GOALS[target.value].repMax;
    }
    if (form && ["coachRepMin", "coachRepMax"].includes(target.name)) {
      form.querySelector("[data-coach-goal]").value = coachGoal(Number(form.elements.coachRepMin.value), Number(form.elements.coachRepMax.value));
    }
    if (target.matches("[data-image-input]")) {
      target.closest(".file-picker").querySelector(".file-picker-text").textContent = target.files?.[0]?.name || localizeText("Выбрать файл");
    }
    if (target.dataset.action === "import-file") importJson(target);
    if (target.dataset.setting === "rest-timer") {
      state.settings.restTimerEnabled = target.checked;
      saveState();
      target.checked ? render() : stopRestTimer();
    }
    if (target.dataset.setting === "rest-seconds") {
      state.settings.restTimerSeconds = Number(target.value);
      saveState();
    }
    if (target.dataset.setting === "keep-awake") {
      state.settings.keepAwake = target.checked;
      saveState();
      updateWakeLock();
    }
  });
}

function updateExerciseForm(form) {
  const type = form.elements.equipmentType.value;
  const count = Number(form.elements.dumbbellCount.value) || 2;
  const usesBar = ["barbell", "smith"].includes(type);
  if (form.elements.weightIncrement) form.elements.weightIncrement.value = String(defaultWeightIncrement(type, count));
  form.querySelector(".dumbbell-count-field").classList.toggle("is-hidden", type !== "dumbbell");
  form.querySelector(".bar-weight-field").classList.toggle("is-hidden", !usesBar);
  if (!usesBar) form.elements.barWeight.value = "";
  form.querySelectorAll(".load-list").forEach(el => el.classList.toggle("is-hidden", ["bodyweight", "cardio"].includes(type)));
  if (form.elements.availableWeights) form.elements.availableWeights.value = "";
  delete form.dataset.manualStep;
  updateExerciseWeightSemantics(form);
}

function strengthForm() {
  return document.querySelector("[data-form='set'][data-kind='strength']");
}

function fitWeightText() {
  const input = strengthForm()?.elements.weight;
  if (!input) return;
  const size = input.clientWidth / (0.72 * Math.max(1, input.value.length));
  input.style.fontSize = size < 31 ? `min(${Math.max(12, size)}px, 7.4vw)` : "";
}

function refreshStrengthForm() {
  fitWeightText();
  const form = strengthForm();
  if (!form) return;
  updateStrengthWeightHint(form);
  refreshStrengthValidity(form);
}

function stepField(button) {
  const form = strengthForm();
  const input = form.elements[button.dataset.stepField];
  const weight = button.dataset.stepField === "weight";
  const exercise = state.exercises.find((item) => item.id === form.dataset.id);
  const minimum = !weight ? 1 : exercise?.equipmentType === "bodyweight" ? 0 : 0.25;
  const current = parseLoad(input.value) || 0;
  const delta = Number(button.dataset.delta);
  const plates = editingSetId ? state.sets.find(s => s.id === editingSetId)?.platesOnly : exercise?.platesOnly;
  const floor = weight && !plates ? Math.max(minimum, exercise?.barWeight || 0) : minimum;
  const next = weight && !plates && exercise?.availableWeights?.length
    ? adjacentLoad(current, Math.sign(delta), { availableWeights: exercise.availableWeights, minWeight: floor }) ?? (current || exercise.availableWeights[0])
    : Math.max(floor, current + delta);
  input.value = String(weight ? Math.round(next * 100) / 100 : Math.round(next));
  haptic(6);
  captureForm();
  refreshStrengthForm();
}

function chooseRir(value) {
  const form = strengthForm();
  form.elements.reserve.value = value;
  captureForm();
  syncReserveUi(document, value);
  refreshStrengthForm();
  haptic(8);
}

function openKeypad(field) {
  captureForm();
  activeSetField = field;
  keypadOpen = true;
  keypadFresh = true;
  render();
  if (nativeKeyboard) document.querySelector(`[data-set-field='${field}']`)?.focus();
}

// The first digit replaces the suggested value, later digits extend it.
function handleKeypad(key) {
  const form = strengthForm();
  if (!form) return;
  const input = form.elements[activeSetField];
  const weight = activeSetField === "weight";
  let value = keypadFresh && key !== "back" ? "" : input.value.replace(",", ".");
  keypadFresh = false;
  if (key === "clear") value = "";
  else if (key === "back") value = value.slice(0, -1);
  else if (key === "dot") value = weight && !value.includes(".") ? `${value || "0"}.` : value;
  else {
    const [whole, fraction] = `${value}${key}`.split(".");
    value = whole.replace(/^0+(?=\d)/, "").slice(0, 3) + (fraction == null ? "" : `.${fraction.slice(0, 2)}`);
  }
  input.value = value;
  haptic(5);
  captureForm();
  refreshStrengthForm();
}

async function saveExercise(form) {
  const data = new FormData(form);
  const name = String(data.get("name")).trim();
  if (!name) return;
  const file = data.get("image");
  let image = "";
  if (file?.size) {
    try {
      image = await shrinkImage(URL.createObjectURL(file));
    } catch {
      alert(tr("Не удалось открыть картинку.", "Pilti ei õnnestunud avada."));
      return;
    }
  }
  const equipmentType = String(data.get("equipmentType") || "other");
  const dumbbellCount = equipmentType === "dumbbell" ? Math.max(1, Math.min(2, Number(data.get("dumbbellCount")) || 2)) : 1;
  const existing = form.dataset.id ? state.exercises.find((exercise) => exercise.id === form.dataset.id) : null;
  const barWeight = ["barbell", "smith"].includes(equipmentType)
    ? (data.get("barWeight") === "" ? null : parseLoad(data.get("barWeight"))) : 0;
  if (barWeight !== null && (!Number.isFinite(barWeight) || barWeight < 0 || Math.abs(barWeight * 100 - Math.round(barWeight * 100)) > 1e-6)) {
    alert(tr("Проверьте массу грифа или оставьте поле пустым.", "Kontrolli kangi massi või jäta väli tühjaks."));
    return;
  }
  const availableWeights = ["bodyweight", "cardio"].includes(equipmentType) ? [] : parseWeights(data.get("availableWeights") || "");
  if (!availableWeights || availableWeights.some(w => w < barWeight)) {
    alert(tr("Укажите положительные веса через пробел. Каждый вес должен включать гриф.", "Sisesta positiivsed raskused tühikutega. Iga raskus peab sisaldama kangi massi."));
    return;
  }
  const repMin = Math.max(1, Math.round(Number(data.get("coachRepMin")) || existing?.coachRepMin || 8));
  const values = {
    name,
    icon: String(data.get("icon")).trim() || "🏋️",
    category: data.get("category"),
    muscle: String(data.get("muscle") || ""),
    equipmentType,
    dumbbellCount,
    barWeight,
    platesOnly: barWeight == null && Boolean(existing?.platesOnly),
    availableWeights,
    reviewStep: Boolean(existing?.reviewStep && !form.dataset.manualStep && !availableWeights.length && equipmentType === "dumbbell" && dumbbellCount === 2),
    fixedIncrement: Boolean(form.dataset.manualStep || (existing?.fixedIncrement && existing.equipmentType === equipmentType)),
    weightIncrement: Math.max(0.25, Number(data.get("weightIncrement")) || existing?.weightIncrement || defaultWeightIncrement(equipmentType, dumbbellCount)),
    coachRepMin: repMin,
    coachRepMax: Math.max(repMin, Math.round(Number(data.get("coachRepMax")) || existing?.coachRepMax || 12))
  };
  haptic(12);
  if (existing) {
    const leavingPlateMode = existing.platesOnly && !values.platesOnly;
    Object.assign(existing, values, image ? { image, useCustomImage: true } : {});
    saveState();
    if (leavingPlateMode) {
      draftSet.weight = "";
      exerciseDrafts.delete(existing.id);
    }
    notify("Упражнение обновлено", "success");
    closeOverlay();
    return;
  }
  const id = uid();
  state.exercises.push({ id, ...values, image, useCustomImage: Boolean(image), createdAt: Date.now() });
  saveState();
  clearOverlay();
  exerciseSearchQuery = "";
  // Someone adding an exercise is about to do it.
  setRoute({ name: "exercise", id }, { historyMode: "replace" });
}

function cardioFormValues(set) {
  const seconds = cardioDurationSec(set);
  return {
    minutes: String(Math.floor(seconds / 60)),
    seconds: String(seconds % 60 || ""),
    distanceM: String(Math.round(cardioDistanceM(set)) || ""),
    setting: String(set.setting || "")
  };
}

function readCardioForm(values, exercise) {
  const minutes = Number(values.minutes || 0);
  const seconds = Number(values.seconds || 0);
  const distanceM = Number(String(values.distanceM || 0).replace(/\s/g, "").replace(",", "."));
  const durationSec = minutes * 60 + seconds;
  if (!Number.isInteger(minutes) || minutes < 0 || !Number.isInteger(seconds) || seconds < 0) return { error: "Время должно быть больше 0" };
  if (seconds > 59) return { error: tr("Секунды — от 0 до 59", "Sekundid peavad olema 0–59") };
  if (durationSec <= 0) return { error: "Время должно быть больше 0" };
  if (!Number.isFinite(distanceM) || distanceM < 0 || (distanceM === 0 && isRowingExercise(exercise))) return { error: "Дистанция должна быть больше 0" };
  return { values: { type: "cardio", durationSec, distanceM: Math.round(distanceM), setting: String(values.setting || "").trim() } };
}

function saveSet(form) {
  captureForm();
  const existing = state.sets.find((set) => set.id === editingSetId);
  const exerciseId = form.dataset.id;
  const exercise = state.exercises.find((item) => item.id === exerciseId);
  const cardio = form.dataset.kind === "cardio";
  const draft = existing ? editDraft : cardio ? draftCardio : draftSet;
  let values;
  let error;
  if (cardio) {
    ({ values, error } = readCardioForm(draft, exercise));
  } else {
    error = validateStrengthDraft(draft, exercise);
    values = {
      type: "strength",
      weight: parseLoad(draft.weight),
      ...((existing || exercise).platesOnly ? { platesOnly: true } : {}),
      reps: Number(draft.reps),
      reserve: draft.reserve === "" || draft.reserve == null ? null : Number(draft.reserve),
      warmup: Boolean(draft.warmup)
    };
  }
  const when = existing ? new Date(draft.when).getTime() : Date.now();
  if (!error && (!Number.isFinite(when) || when > Date.now() + 60_000)) error = tr("Проверьте дату", "Kontrolli kuupäeva");
  if (error) {
    formError = error;
    render();
    return;
  }
  formError = "";
  keypadOpen = false;
  nativeKeyboard = false;
  haptic([12, 30, 12]);

  if (existing) {
    const snapshot = structuredClone(existing);
    // The field has minute precision: keep the exact time unless it was changed.
    const createdAt = localDateTime(existing.createdAt) === draft.when ? existing.createdAt : when;
    Object.assign(existing, values, { note: String(draft.note || "").trim(), createdAt, updatedAt: Date.now() });
    lastTouchedSetId = existing.id;
    finishSetEditing();
    showUndo({ kind: "restore", snapshot, message: cardio ? "Кардио изменено" : "Подход изменён" });
    saveState();
    render();
    return;
  }

  const set = { id: uid(), exerciseId, ...values, note: draftNote.trim(), createdAt: when };
  const undoDraft = { ...draft };
  state.sets.push(set);
  lastTouchedSetId = set.id;
  draftNote = "";
  noteOpen = false;
  let message = cardio ? "Кардио записано" : "Разминка записана";
  let tone = "";
  if (cardio) {
    draftCardio = { minutes: "", seconds: "", distanceM: "", setting: values.setting };
    message = cardioFeedback(set) ? `${localizeText(message)}: ${cardioFeedback(set)}` : message;
  } else {
    draftSet = suggestedDraftSet(exerciseId, { weight: String(values.weight), reps: String(values.reps) });
    const result = assessSet(set, setsForExercise(exerciseId));
    if (result) {
      message = assessmentText(result);
      tone = result.kind === "record" ? "record" : "";
      if (tone) haptic([20, 40, 20, 40, 60]);
    }
    startRestTimer();
  }
  showUndo({ kind: "delete", setId: set.id, draft: undoDraft, message, tone });
  saveState();
  // Ask the browser not to evict the diary once there is something to lose.
  navigator.storage?.persist?.().catch(() => {});
  render();
}

function undoLastChange() {
  if (!undoRecord) return;
  captureForm();
  const record = undoRecord;
  clearUndo();
  if (record.kind === "delete") {
    const removed = state.sets.find((set) => set.id === record.setId);
    state.sets = state.sets.filter((set) => set.id !== record.setId);
    window.clearInterval(restTimerTick);
    restTimerTick = null;
    restTimerEnd = null;
    if (removed && record.draft && route.name === "exercise" && route.id === removed.exerciseId && !editingSetId) {
      if (isCardioSet(removed)) draftCardio = record.draft;
      else draftSet = record.draft;
      draftNote = removed.note || "";
    }
  }
  if (record.kind === "restore") {
    const index = state.sets.findIndex((set) => set.id === record.snapshot.id);
    if (index >= 0) state.sets[index] = record.snapshot;
  }
  if (record.kind === "insert") {
    state.sets.splice(Math.max(0, Math.min(record.index, state.sets.length)), 0, record.snapshot);
  }
  if (record.kind === "state") state = record.state;
  saveState();
  notify("Последнее действие отменено");
  render();
}

function deleteSet(id) {
  const index = state.sets.findIndex((set) => set.id === id);
  if (index < 0) return;
  const [snapshot] = state.sets.splice(index, 1);
  if (editingSetId === id) finishSetEditing();
  showUndo({ kind: "insert", snapshot, index, message: "Запись удалена" });
  saveState();
  haptic(20);
  render();
}

function startEditSet(id) {
  const set = state.sets.find((item) => item.id === id);
  if (!set || !state.exercises.some((exercise) => exercise.id === set.exerciseId)) return;
  if (route.name === "exercise" && !editingSetId) captureForm();
  if (route.name === "history") {
    editingReturnRoute = { name: "history", activeHistoryDay, historyCursor: historyCursor.toISOString() };
  } else if (!editingSetId) {
    editingReturnRoute = null;
  }
  editingSetId = id;
  editDraft = {
    ...(isCardioSet(set) ? cardioFormValues(set) : {
      weight: String(set.weight),
      reps: String(set.reps),
      reserve: set.warmup && set.reserve == null ? "" : reserveValue(set),
      warmup: Boolean(set.warmup)
    }),
    note: set.note || "",
    when: localDateTime(set.createdAt)
  };
  lastTouchedSetId = id;
  keypadOpen = false;
  noteOpen = false;
  formError = "";
  setRoute({ name: "exercise", id: set.exerciseId });
}

function deleteExercise(id) {
  const count = state.sets.filter((set) => set.exerciseId === id).length;
  const question = count
    ? "У упражнения есть история. Удалить упражнение и все его подходы?"
    : tr("Удалить упражнение?", "Kas kustutada harjutus?");
  if (!confirm(localizeText(question))) return;
  const previous = structuredClone(state);
  state.exercises = state.exercises.filter((exercise) => exercise.id !== id);
  state.sets = state.sets.filter((set) => set.exerciseId !== id);
  state.settings.favoriteExerciseIds = state.settings.favoriteExerciseIds.filter((item) => item !== id);
  exerciseDrafts.delete(id);
  saveState();
  showUndo({ kind: "state", state: previous, message: tr("Упражнение удалено", "Harjutus on kustutatud") });
  clearOverlay();
  setRoute({ name: "home" }, { historyMode: "replace" });
}

// Pictures are icons here. Full-size photos used to fill the browser storage.
function shrinkImage(source) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 256 / Math.max(image.naturalWidth, image.naturalHeight, 1));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      if (source.startsWith("blob:")) URL.revokeObjectURL(source);
      resolve(canvas.toDataURL("image/webp", 0.85));
    };
    image.onerror = reject;
    image.src = source;
  });
}

async function shrinkStoredImages(target) {
  let changed = false;
  for (const exercise of target.exercises) {
    if (!exercise.image?.startsWith("data:image/") || exercise.image.length < 60_000) continue;
    try {
      const image = await shrinkImage(exercise.image);
      if (image.length < exercise.image.length) {
        exercise.image = image;
        changed = true;
      }
    } catch {
      // Keep the original picture if the browser cannot decode it.
    }
  }
  return changed;
}

function downloadText(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function exportJson() {
  captureForm();
  state.settings.lastExportAt = Date.now();
  downloadText(JSON.stringify({ ...state, schemaVersion: DATA_VERSION, exportedAt: new Date().toISOString() }, null, 2), `training-log-${dayKey(Date.now())}.json`);
  saveState();
  render();
}

async function importJson(input) {
  const file = input.files?.[0];
  if (!file) return;
  let backup;
  try {
    backup = readBackup(await file.text(), { language: currentLanguage });
  } catch (error) {
    alert(error.message === "newer"
      ? tr("Копия сделана в более новой версии приложения. Сначала обновите приложение.", "Varukoopia on tehtud uuema versiooniga. Uuenda esmalt rakendust.")
      : tr("Это не резервная копия журнала. Текущие данные не изменены.", "See pole treeningpäeviku varukoopia. Praegused andmed jäid muutmata."));
    return;
  } finally {
    input.value = "";
  }
  const { state: imported, skippedSets } = backup;
  const dates = imported.sets.map((set) => set.createdAt).sort((a, b) => a - b);
  const period = dates.length ? `, ${formatDate(dates[0])}–${formatDate(dates.at(-1))}` : "";
  const summary = tr(
    `В копии: упражнений ${imported.exercises.length}, подходов ${imported.sets.length}${period}.`,
    `Varukoopias: harjutusi ${imported.exercises.length}, seeriaid ${imported.sets.length}${period}.`
  ) + (skippedSets ? tr(` Повреждённых записей пропущено: ${skippedSets}.`, ` Vahele jäetud vigaseid kirjeid: ${skippedSets}.`) : "");
  const replacing = state.sets.length ? tr(
    `\n\nСейчас в приложении подходов: ${state.sets.length}. Они будут заменены.`,
    `\n\nRakenduses on praegu seeriaid: ${state.sets.length}. Need asendatakse.`
  ) : "";
  if (!confirm(`${summary}${replacing}\n\n${tr("Загрузить копию?", "Kas laadida varukoopia?")}`)) return;
  await shrinkStoredImages(imported);
  const previous = state;
  state = updateCatalog(imported);
  exerciseDrafts.clear();
  lastTouchedSetId = null;
  if (!saveState()) {
    state = previous;
    saveState();
    alert(tr("Копия не поместилась в память браузера. Текущие данные не изменены.", "Varukoopia ei mahtunud brauseri mällu. Praegused andmed jäid muutmata."));
    return;
  }
  showUndo({ kind: "state", state: previous, message: tr(`Загружено подходов: ${imported.sets.length}`, `Laaditud seeriaid: ${imported.sets.length}`) });
  setRoute({ name: "home" });
}

async function updateWakeLock() {
  const wanted = route.name === "exercise" && state.settings.keepAwake !== false && document.visibilityState === "visible";
  if (!wanted) {
    wakeLock?.release().catch(() => {});
    wakeLock = null;
    return;
  }
  if (!("wakeLock" in navigator) || (wakeLock && !wakeLock.released)) return;
  try {
    const lock = await navigator.wakeLock.request("screen");
    if (route.name === "exercise") wakeLock = lock;
    else lock.release();
  } catch {
    // Battery saver may refuse; the app works without it.
  }
}

async function checkForUpdates() {
  const registration = serviceWorkerRegistration;
  if (!registration) {
    alert(localizeText("Service worker ещё не зарегистрирован."));
    return;
  }
  try {
    await registration.update();
  } catch {
    alert(navigator.onLine
      ? tr("Не удалось проверить обновление. Попробуйте позже, записи на месте.", "Uuendust ei õnnestunud kontrollida. Proovi hiljem, kirjed on alles.")
      : tr("Нет сети. Приложение работает и без неё.", "Võrku pole. Rakendus töötab ka ilma."));
    return;
  }
  // update() resolves while the new version is still downloading.
  const worker = registration.installing || registration.waiting;
  if (worker) await workerInstalled(worker);
  if (registration.waiting) showUpdatePrompt(registration.waiting);
  else showToast(tr("У вас последняя версия", "Sul on uusim versioon"));
}

function workerInstalled(worker) {
  return new Promise((resolve) => {
    if (worker.state !== "installing") return resolve();
    worker.addEventListener("statechange", resolve, { once: true });
  });
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  document.querySelector(".install-button")?.removeAttribute("hidden");
});

window.addEventListener("popstate", (event) => {
  const candidate = event.state?.trainingLogRoute;
  const next = candidate?.name === "exercise" && !state.exercises.some((exercise) => exercise.id === candidate.id)
    ? { name: "home" }
    : candidate?.name ? candidate : { name: "home" };
  const dialogClosed = overlayOpen();
  clearOverlay();
  if (sameRoute(next, route)) {
    if (dialogClosed) render();
    return;
  }
  setRoute(next, { historyMode: "none", scrollY: Number(event.state?.scrollY) || 0 });
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") saveSession();
  else serviceWorkerRegistration?.update().catch(() => {});
  updateWakeLock();
});
window.addEventListener("pagehide", saveSession);

window.history.scrollRestoration = "manual";
window.history.replaceState({ trainingLogRoute: route, scrollY: 0 }, "");
bindAppEvents(document.querySelector("#app"));
render();
restoreSession();
if (recoveredBadData) alert(tr("Сохранённые данные не удалось прочитать. Их копию можно скачать в настройках.", "Salvestatud andmeid ei õnnestunud lugeda. Koopia saab alla laadida seadetest."));
shrinkStoredImages(state).then((changed) => changed && saveState());

if ("serviceWorker" in navigator && import.meta.env.PROD) window.addEventListener("load", registerServiceWorker);

async function registerServiceWorker() {
  // The first visit is claimed by a brand-new worker; that must not reload the page.
  let reloadOnChange = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloadOnChange) {
      saveSession();
      window.location.reload();
    }
    reloadOnChange = true;
  });
  const registration = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
  serviceWorkerRegistration = registration;
  if (registration.waiting) showUpdatePrompt(registration.waiting);
  registration.addEventListener("updatefound", async () => {
    const worker = registration.installing;
    if (!worker || !navigator.serviceWorker.controller) return;
    await workerInstalled(worker);
    if (worker.state === "installed") showUpdatePrompt(worker);
  });
  window.setInterval(() => registration.update().catch(() => {}), 30 * 60_000);
}

function showUpdatePrompt(worker) {
  waitingServiceWorker = worker;
  if (document.querySelector(".update-prompt")) return;
  const prompt = document.createElement("div");
  prompt.className = "update-prompt";
  prompt.innerHTML = `<span>Доступна новая версия</span><button type="button">Обновить</button>`;
  localizeUi(prompt);
  prompt.querySelector("button").addEventListener("click", () => waitingServiceWorker.postMessage({ type: "SKIP_WAITING" }));
  document.body.append(prompt);
}
