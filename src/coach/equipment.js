// Equipment lists and increments always use the logged load (both dumbbells together).
export function weightList(values) {
  if (!Array.isArray(values)) return [];
  return [...new Set(values.map(Number).filter(n => Number.isFinite(n) && n > 0)
    .map(n => Math.round(n * 100) / 100).filter(n => n > 0))].sort((a, b) => a - b);
}

export function parseWeights(text) {
  if (!text.trim()) return [];
  const parts = text.trim().split(/[;\s]+/);
  if (parts.some(s => !/^\d+([.,]\d{1,2})?$/.test(s) || !(Number(s.replace(",", ".")) > 0))) return null;
  return weightList(parts.map(s => s.replace(",", ".")));
}

export function adjacentLoad(weight, direction, { availableWeights, increment, minWeight = 0 }) {
  if (availableWeights?.length) {
    return direction > 0 ? availableWeights.find(w => w > weight && w >= minWeight)
      : availableWeights.findLast(w => w < weight && w >= minWeight);
  }
  const next = Math.round((weight + direction * increment) * 100) / 100;
  return next >= minWeight && next !== weight ? next : undefined;
}

export function defaultRange(name = "") {
  if (/махи|через сторон|развед.*(сторон|наклон)|обратн.*развед|отведени.*рук|face ?pull|на носк|lateral raise|reverse fly/i.test(name)) return [12, 20];
  if (/француз|трицеп|бицеп|кроссовер|сгибани.*ног|разгибани.*ног|протяж|тяга.*подбород/i.test(name)) return [10, 15];
  return [8, 12];
}

// Resolve the load on one side without assuming a mass for an unknown bar.
// Work in hundredths of kg first so a half step (e.g. 3.875 kg) stays exact.
export function platesPerSide(total, barWeight, platesOnly = false) {
  if (!Number.isFinite(total) || total < 0 || (!platesOnly && barWeight == null)) return null;
  return (Math.round(total * 100) - (platesOnly ? 0 : Math.round(barWeight * 100))) / 200;
}
