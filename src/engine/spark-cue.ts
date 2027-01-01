import { Vector3 } from 'three';

/** A metal contact that throws sparks: where, the surface normal (pointing away from the
 * surface the car touches), the contact point's velocity along that surface, and how hard. */
export interface SparkCue { point: Vector3; normal: Vector3; slide: Vector3; closing: number; strength: number }

/** Per physics frame, only the strongest few contacts are kept. */
export const MAX_SPARK_CUES = 6;
/** Closing speed (m/s) a hit needs before it sparks. */
export const SPARK_HIT_SPEED = 3;
/** Sliding speed (m/s) a scrape needs before it sparks. */
export const SPARK_SCRAPE_SPEED = 4;

export function sparkCue(point: Vector3, normal: Vector3, pointVelocity: Vector3, closing: number): SparkCue | undefined {
  // Called for every contact point of every tick: decide before allocating anything.
  const along = pointVelocity.dot(normal);
  const sx = pointVelocity.x - normal.x * along, sy = pointVelocity.y - normal.y * along, sz = pointVelocity.z - normal.z * along;
  const strength = Math.max(0, closing - SPARK_HIT_SPEED) * 1.5 + Math.max(0, Math.hypot(sx, sy, sz) - SPARK_SCRAPE_SPEED);
  // NaN fails this test too.
  if (!(strength > 0 && strength < Infinity) || !Number.isFinite(point.x + point.y + point.z)) return;
  return { point: point.clone(), normal: normal.clone(), slide: new Vector3(sx, sy, sz), closing, strength };
}
