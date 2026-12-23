import type { Save } from "../save/save.ts";

export interface Change {
  what: string;
  from: string | number | boolean | null;
  to: string | number | boolean | null;
}

/** What an edit did: the values it changed, and the parts of the save it says it touched. The rest must stay as it was. */
export interface EditResult {
  changes: Change[];
  touched: string[];
}

/** An edit that can't be made. The message says why, in words for the person who asked. */
export class Refusal extends Error {}

/** The label comparing saves gives to an actor, and that the labels of its parts begin with. */
export function actorLabel(save: Save, actor: number): string {
  return `${save.nameOf(actor)} (${save.kind(actor)})`;
}
