import type { Design } from './design';

/** What is kept on this device. Raise the version if the shape ever changes. */
interface Saved {
  version: 1;
  levels: Record<string, { stars: number; design?: Design }>;
}

const KEY = 'traffic-engineer-simulator-2027';

function read(): Saved {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null;
    if (data?.version === 1 && typeof data.levels === 'object' && data.levels) return data;
  } catch {
    // Unreadable or blocked storage: play on without it.
  }
  return { version: 1, levels: {} };
}

function change(levelId: string, edit: (level: { stars: number; design?: Design }) => void): void {
  const data = read();
  if (typeof data.levels[levelId] !== 'object' || !data.levels[levelId]) data.levels[levelId] = { stars: 0 };
  edit(data.levels[levelId]);
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // Private browsing or full storage. The game still works, but forgets.
  }
}

export function savedStars(levelId: string): number {
  const stars = read().levels[levelId]?.stars;
  return stars === 1 || stars === 2 || stars === 3 ? stars : 0;
}
export const savedDesign = (levelId: string): unknown => read().levels[levelId]?.design;
export const saveDesign = (levelId: string, design: Design): void => change(levelId, (l) => (l.design = design));
export const saveStars = (levelId: string, stars: number): void => change(levelId, (l) => (l.stars = Math.max(savedStars(levelId), stars)));
