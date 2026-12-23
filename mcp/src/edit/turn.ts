import type { Transform } from "../save/level.ts";

/** Places in the world and in one another. Turns are quaternions, x y z w, as the save keeps them. */

function times(a: number[], b: number[]): number[] {
  const [ax, ay, az, aw] = a as [number, number, number, number];
  const [bx, by, bz, bw] = b as [number, number, number, number];
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}

function undo(turn: number[]): number[] {
  return [-turn[0]!, -turn[1]!, -turn[2]!, turn[3]!];
}

export function turned(turn: number[], point: number[]): number[] {
  return times(times(turn, [...point, 0]), undo(turn)).slice(0, 3);
}

export function distance(a: number[], b: number[]): number {
  return Math.hypot(...a.map((value, axis) => value - b[axis]!));
}

/** Whether two turns are the same, to well under a degree. A turn and its negative are one turn. */
export function isSameTurn(a: number[], b: number[]): boolean {
  return Math.abs(a.reduce((sum, value, axis) => sum + value * b[axis]!, 0)) > 0.99999;
}

export function size(point: number[]): number {
  return Math.hypot(...point);
}

export interface Placement {
  rotation: number[];
  position: number[];
}

/** Where the inner one is, seen from the outer one. */
export function within(outer: Placement, inner: Placement): Placement {
  const back = undo(outer.rotation);
  return {
    rotation: times(back, inner.rotation),
    position: turned(back, inner.position.map((value, axis) => value - outer.position[axis]!)),
  };
}

/** Where something is in the world when it is placed that way within the outer one. */
export function placedIn(outer: Placement, inner: Placement, scale: number[]): Transform {
  return {
    rotation: times(outer.rotation, inner.rotation),
    position: turned(outer.rotation, inner.position).map((value, axis) => value + outer.position[axis]!),
    scale: [...scale],
  };
}

/** The shortest turn that brings one direction onto another. */
export function turnBetween(from: number[], to: number[]): number[] {
  const [ax, ay, az] = from.map((value) => value / size(from)) as [number, number, number];
  const [bx, by, bz] = to.map((value) => value / size(to)) as [number, number, number];
  const turn = [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx, 1 + ax * bx + ay * by + az * bz];
  const length = Math.hypot(...turn);
  if (length < 1e-6) {
    throw new Error("the two directions are opposite, so there is no one shortest turn between them");
  }
  return turn.map((value) => value / length);
}

export function turnedFurther(turn: number[], further: number[]): number[] {
  return times(further, turn);
}
