import { assetOf, itemsOf, property, structOf, type Property } from "../save/properties.ts";
import { shortName, type Save } from "../save/save.ts";
import { actorLabel, type Change, type EditResult } from "./change.ts";
import { Refusal } from "../refusal.ts";

const MANAGER = "/Script/Astro.AstroMissionsManager";

export interface Objective {
  number: number;
  kind: string;
  targets: string[];
  tag: string;
  planet: string;
  progress: number;
  goal: number;
}

export interface Missions {
  active: { mission: string; objectives: Objective[] }[];
  completed: { mission: string; rewardWaiting: boolean }[];
}

function text(properties: Property[], name: string): string {
  const { value } = property(properties, name);
  if (typeof value !== "string") {
    throw new Error(`${name} is not a name`);
  }
  return value;
}

function number(properties: Property[], name: string): number {
  const { value } = property(properties, name);
  if (typeof value !== "number") {
    throw new Error(`${name} is not a number`);
  }
  return value;
}

/** The last word of a value such as "EPlanetIdentifier::Terran". */
function word(value: string): string {
  return value.slice(value.lastIndexOf(":") + 1);
}

function listed(save: Save, list: "ActiveMissions" | "CompletedMissions"): Property[][] {
  return itemsOf(property(save.properties(save.only(MANAGER)), list).value).map(structOf);
}

function objectivesOf(mission: Property[]): Property[][] {
  return itemsOf(property(mission, "ObjectiveProgressList").value).map(structOf);
}

function targetsOf(objective: Property[]): string[] {
  return itemsOf(property(objective, "TargetType").value).map(assetOf).filter((path) => path !== null);
}

export function readMissions(save: Save): Missions {
  return {
    active: listed(save, "ActiveMissions").map((mission) => ({
      mission: text(mission, "missionId"),
      objectives: objectivesOf(mission).map((objective, at) => ({
        number: at + 1,
        kind: word(text(objective, "ObjectiveType")),
        targets: targetsOf(objective).map(shortName),
        tag: text(objective, "CustomTag"),
        planet: word(text(objective, "Planet")),
        progress: number(objective, "Progress"),
        goal: number(objective, "Goal"),
      })),
    })),
    completed: listed(save, "CompletedMissions").map((mission) => ({
      mission: text(mission, "missionId"),
      rewardWaiting: property(mission, "bPendingReward").value === true,
    })),
  };
}

/**
 * Sets how far an objective is. Finishing a mission is left to the game: it then gives the reward, the follow-up missions
 * and the achievement, which a save holds only as their results. No save has an active mission with every objective met.
 */
function setObjective(mission: Property[], objective: Property[], at: number, progress: number): Change[] {
  const held = property(objective, "Progress");
  const from = number(objective, "Progress");
  if (from === progress) {
    return [];
  }
  held.value = progress;
  if (objectivesOf(mission).every((one) => number(one, "Progress") >= number(one, "Goal"))) {
    throw new Refusal(`this would finish the mission ${text(mission, "missionId")}, which only the game can do: it gives the reward and starts the missions after it. Leave one objective short and finish it in the game`);
  }
  const notified = property(objective, "LastNotifiedProgressValue");
  if (number(objective, "LastNotifiedProgressValue") > progress) {
    notified.value = progress;
  }
  return [{ what: `mission ${text(mission, "missionId")}, objective ${at + 1} of ${objectivesOf(mission).length}`, from, to: progress }];
}

export function setProgress(save: Save, mission: string, objective: number, progress: number): EditResult {
  const found = listed(save, "ActiveMissions").find((candidate) => text(candidate, "missionId") === mission);
  if (found === undefined) {
    const done = listed(save, "CompletedMissions").some((candidate) => text(candidate, "missionId") === mission);
    throw new Refusal(done ? `the mission ${mission} is already completed` : `the mission ${mission} is not active in this save`);
  }
  const chosen = objectivesOf(found)[objective - 1];
  if (chosen === undefined) {
    throw new Refusal(`the mission ${mission} has ${objectivesOf(found).length} objectives, so there is no number ${objective}`);
  }
  const goal = number(chosen, "Goal");
  if (!Number.isInteger(progress) || progress < 0 || progress > goal) {
    throw new Refusal(`progress is a whole number from 0 to the goal, ${goal}`);
  }
  if (word(text(chosen, "ObjectiveType")) === "CatalogUnlock") {
    throw new Refusal(`objective ${objective} of ${mission} follows from what is unlocked; change that instead`);
  }
  const changes = setObjective(found, chosen, objective - 1, progress);
  return { changes, touched: changes.length === 0 ? [] : [actorLabel(save, save.only(MANAGER))] };
}

/** Brings the objectives about unlocking in step: one that names items is about those, one that names none counts them all. */
export function matchUnlockMissions(save: Save, item: string, unlocked: Set<string>): EditResult {
  const changes: Change[] = [];
  for (const mission of listed(save, "ActiveMissions")) {
    objectivesOf(mission).forEach((objective, at) => {
      if (word(text(objective, "ObjectiveType")) !== "CatalogUnlock") {
        return;
      }
      const targets = targetsOf(objective);
      if (targets.length === 0 || targets.includes(item)) {
        const count = targets.length === 0 ? unlocked.size : targets.filter((target) => unlocked.has(target)).length;
        changes.push(...setObjective(mission, objective, at, Math.min(count, number(objective, "Goal"))));
      }
    });
  }
  return { changes, touched: changes.length === 0 ? [] : [actorLabel(save, save.only(MANAGER))] };
}
