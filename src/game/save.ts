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
  edit((data.levels[levelId] ??= { stars: 0 }));
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    // Private browsing or full storage. The game still works, but forgets.
  }
}

export const savedStars = (levelId: string): number => read().levels[levelId]?.stars ?? 0;
export const savedDesign = (levelId: string): unknown => read().levels[levelId]?.design;
export const saveDesign = (levelId: string, design: Design): void => change(levelId, (l) => (l.design = design));
export const saveStars = (levelId: string, stars: number): void => change(levelId, (l) => (l.stars = Math.max(l.stars, stars)));
