/** How drivers speed up, slow down and keep their distance. */
export const ACCELERATION = 2;
export const COMFORTABLE_BRAKING = 2.5;
export const HARDEST_BRAKING = 8;
export const STANDING_GAP = 2;
/** Seconds of space drivers like to keep to the car ahead. */
export const HEADWAY = 1.2;
/** Gentle braking, used when a close car ahead is already pulling away. */
const EASE_OFF = -1;

/**
 * Acceleration when following the car ahead, or on an open road if there is
 * none. This is the Intelligent Driver Model, a standard traffic formula.
 */
export function follow(v: number, limit: number, gap = Infinity, leaderSpeed = 0): number {
  const ratio = v / limit;
  const open = 1 - ratio * ratio * ratio * ratio;
  if (gap === Infinity) return ACCELERATION * Math.max(-1.5, open);
  const closing = (v * (v - leaderSpeed)) / (2 * Math.sqrt(ACCELERATION * COMFORTABLE_BRAKING));
  const wanted = STANDING_GAP + Math.max(0, v * HEADWAY + closing);
  const crowding = wanted / Math.max(gap, 0.1);
  const acceleration = ACCELERATION * (open - crowding * crowding);
  const pullingAway = leaderSpeed > v && gap > STANDING_GAP / 2;
  return pullingAway ? Math.max(EASE_OFF, acceleration) : acceleration;
}

/** The fastest speed from which a car can still slow to `target` within `gap`. */
export const approachSpeed = (gap: number, target = 0): number =>
  Math.sqrt(target * target + 2 * COMFORTABLE_BRAKING * Math.max(0, gap));

/** Seconds to cover `gap`, speeding up from `v` to at most `limit`. */
export function timeToCover(gap: number, v: number, limit: number): number {
  if (gap <= 0) return 0;
  const top = Math.max(v, limit);
  const rampTime = (top - v) / ACCELERATION;
  const ramp = ((v + top) / 2) * rampTime;
  if (ramp < gap) return rampTime + (gap - ramp) / top;
  return (Math.sqrt(v * v + 2 * ACCELERATION * gap) - v) / ACCELERATION;
}
