import { Vector3 } from 'three';

/**
 * Contact points of a car's physical hulls (the CFG `body` meshes) against the map: every hull
 * vertex once, then extra points along every hull edge longer than `spacing`, so a curb edge under
 * a long floor or sill is not missed between the corners.
 *
 * The points are kept as barycentric references into the car's collision triangle list rather
 * than as positions, so the same recipe follows the triangles as panels dent and parts move.
 */
export interface HullRecipe {
  /** Length of the triangle coordinate list the recipe was built for. */
  readonly coordinates: number;
  /** The first `vertexCount` points are hull vertices (enough for convex SAT tests). */
  readonly vertexCount: number;
  /** Per point: the coordinate offset of its triangle. */
  readonly triangle: Int32Array;
  /** Per point: barycentric weights of the triangle's three corners. */
  readonly weights: Float32Array;
}

export const HULL_POINT_SPACING = 0.3;

export function hullRecipe(coordinates: ArrayLike<number>, spacing = HULL_POINT_SPACING): HullRecipe {
  const triangle: number[] = [], weights: number[] = [], seen = new Set<string>();
  const key = (i: number) => `${Math.round(coordinates[i] * 1000)},${Math.round(coordinates[i + 1] * 1000)},${Math.round(coordinates[i + 2] * 1000)}`;
  for (let t = 0; t + 8 < coordinates.length; t += 9) for (let corner = 0; corner < 3; corner++) {
    const id = key(t + corner * 3);
    if (seen.has(id)) continue;
    seen.add(id); triangle.push(t); weights.push(corner === 0 ? 1 : 0, corner === 1 ? 1 : 0, corner === 2 ? 1 : 0);
  }
  const vertexCount = triangle.length, edges = new Set<string>();
  for (let t = 0; t + 8 < coordinates.length; t += 9) for (let corner = 0; corner < 3; corner++) {
    const a = corner * 3, b = (corner + 1) % 3 * 3, ka = key(t + a), kb = key(t + b), id = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (ka === kb || edges.has(id)) continue;
    edges.add(id);
    const n = Math.ceil(Math.hypot(coordinates[t + a] - coordinates[t + b], coordinates[t + a + 1] - coordinates[t + b + 1], coordinates[t + a + 2] - coordinates[t + b + 2]) / spacing);
    // Points along each edge once, between its two vertices.
    for (let i = 1; i < n; i++) {
      const w = [0, 0, 0]; w[a / 3] = 1 - i / n; w[b / 3] = i / n;
      triangle.push(t); weights.push(w[0], w[1], w[2]);
    }
  }
  return { coordinates: coordinates.length, vertexCount, triangle: Int32Array.from(triangle), weights: Float32Array.from(weights) };
}

/** Writes the recipe's points from the current triangles. A point of a triangle collapsed to the
 * origin (a detached part's cleared triangles) is marked inactive. */
export function evaluateHull(recipe: HullRecipe, coordinates: ArrayLike<number>, out: Vector3[], active: Uint8Array): void {
  const count = recipe.triangle.length;
  while (out.length < count) out.push(new Vector3());
  for (let p = 0; p < count; p++) {
    const t = recipe.triangle[p], a = recipe.weights[p * 3], b = recipe.weights[p * 3 + 1], c = recipe.weights[p * 3 + 2];
    let empty = true;
    for (let i = 0; i < 9; i++) if (coordinates[t + i] !== 0) { empty = false; break; }
    active[p] = empty ? 0 : 1;
    out[p].set(
      coordinates[t] * a + coordinates[t + 3] * b + coordinates[t + 6] * c,
      coordinates[t + 1] * a + coordinates[t + 4] * b + coordinates[t + 7] * c,
      coordinates[t + 2] * a + coordinates[t + 5] * b + coordinates[t + 8] * c,
    );
  }
}
