import { migrateState } from "./data.js";

export const additions = [
  {
    name: "Подъёмы гантелей через стороны", category: "pull", equipmentType: "dumbbell", art: "lateral",
    aliases: ["Разведения гантелей в стороны", "Махи гантелями в стороны", "Махи гантелями", "Подъём гантелей через стороны", "Подъёмы гантелей в стороны"],
    keywords: "средняя дельта центральная дельта плечи средний пучок махи в стороны"
  },
  {
    name: "Тяга штанги к подбородку", category: "pull", equipmentType: "barbell", art: "upright-row",
    aliases: ["Протяжка", "Протяжка штанги", "Протяжка со штангой"],
    keywords: "средняя дельта центральная дельта плечи"
  },
  {
    name: "Французский жим лёжа", category: "push", equipmentType: "barbell", art: "french-press",
    aliases: ["Французский жим", "Французский жим лёжа со штангой"],
    keywords: "трицепс EZ-гриф"
  },
  {
    name: "Обратные разведения в кроссовере", category: "pull", equipmentType: "cable", art: "reverse-cable",
    aliases: ["Обратные разведения на блоках", "Разведения на заднюю дельту в кроссовере"],
    keywords: "задняя дельта задние дельты плечи"
  },
  {
    name: "Разведения гантелей в наклоне", category: "pull", equipmentType: "dumbbell", art: "reverse-dumbbell",
    aliases: ["Махи гантелями в наклоне", "Разведение гантелей в наклоне"],
    keywords: "задняя дельта задние дельты плечи"
  },
  {
    name: "Отведение руки в сторону на нижнем блоке", category: "pull", equipmentType: "cable", art: "cable-lateral",
    aliases: ["Махи на нижнем блоке", "Отведение руки в сторону в кроссовере"],
    keywords: "средняя дельта центральная дельта плечи"
  },
  {
    name: "Сгибание ног сидя", category: "legs", equipmentType: "machine", art: "leg-curl",
    aliases: ["Сгибание ног сидя в тренажёре"],
    keywords: "бицепс бедра задняя поверхность бедра"
  },
  {
    name: "Разгибание ног сидя", category: "legs", equipmentType: "machine", art: "leg-extension",
    aliases: ["Разгибание ног в тренажёре", "Разгибание ног"],
    keywords: "квадрицепс передняя поверхность бедра"
  },
  {
    name: "Подъёмы на носки стоя с гантелями", category: "legs", equipmentType: "dumbbell", art: "calf-raise",
    aliases: ["Подъём на носки с гантелями", "Подъём на носки стоя с гантелями"],
    keywords: "икры икроножные голень"
  }
];

export function normalizeName(name) {
  return String(name).trim().toLowerCase().replaceAll("ё", "е").replace(/\s+/g, " ").replace(" °", "°");
}

const byName = new Map(additions.flatMap(item =>
  [item.name, ...item.aliases].map(name => [normalizeName(name), item])
));

export function catalogItem(name) {
  return byName.get(normalizeName(name));
}

// Apply once to both fresh and existing journals. Respect later deletions.
export function updateCatalog(state) {
  if (state.catalogVersion >= 1) return state;
  const present = new Set();
  for (const exercise of state.exercises) {
    const item = catalogItem(exercise.name);
    if (!item) continue;
    present.add(item);
    if (exercise.name === "Разведения гантелей в стороны") exercise.name = item.name;
  }
  const missing = additions.filter(item => !present.has(item));
  const { exercises } = migrateState({ schemaVersion: state.schemaVersion, exercises: missing });
  state.exercises.push(...exercises);
  state.catalogVersion = 1;
  return state;
}
