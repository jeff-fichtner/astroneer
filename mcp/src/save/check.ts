import { objectOf, optionalValue, type RecordReference } from "./properties.ts";
import { holdsEntities } from "./records.ts";
import { playerStateOf, visitReferences } from "./references.ts";
import { recordAt, recordKey, type Save } from "./save.ts";

/** What disagrees with itself in a save. The game's own saves have one or two such places, so what counts is that an edit adds none. */
export function problemsOf(save: Save): string[] {
  const problems: string[] = [];
  const { level } = save;
  const count = level.objects.length;

  const known = new Set<string>();
  save.objects.forEach((record, index) => {
    if (save.isContainer(index)) {
      problems.push(...containerProblems(save, index));
      for (const entry of save.container(index).records) {
        known.add(recordKey(entry.self));
      }
    }
    if (record.outer >= count) {
      problems.push(`${save.kind(index)} is part of something that isn't there`);
    }
  });

  if (level.firstImport > count) {
    problems.push("the objects with data end past the last object");
  }
  visitReferences(save, {
    object: ({ object }, site) => {
      if (object >= count) {
        problems.push(`${site.from < 0 ? "the player" : save.kind(site.from)} refers to an object that isn't there`);
      }
    },
    // The game leaves references to records that are gone in some properties, and tells them apart by their serial. The ones
    // that hold entities together are always good.
    record: (reference, site) => {
      if (site.how !== "property" && !known.has(recordKey(reference))) {
        problems.push(`${save.kind(site.from)} refers to the record ${reference.index}:${reference.serial}, which isn't there`);
      }
    },
    // Every edit carries it over as it is, and those that would move numbers stop at it themselves.
    unread: () => {},
  });
  for (const player of save.content.players) {
    const controller = level.actors[player.controller];
    if (controller === undefined || playerStateOf(save, controller.object) === undefined) {
      problems.push("the player's controller isn't where the save says");
    } else if (save.objects[playerStateOf(save, controller.object)!]?.type.endsWith("PlayerState") !== true) {
      problems.push("the player's controller doesn't lead to the player's state");
    }
    if (!save.actors.has(player.pawn)) {
      problems.push("the player's character isn't an actor");
    }
  }
  problems.push(...actorProblems(save));
  problems.push(...slotProblems(save));
  return problems;
}

function containerProblems(save: Save, index: number): string[] {
  const problems: string[] = [];
  const kind = save.kind(index);
  const container = save.container(index);
  let used = 0;
  container.places.forEach((place, at) => {
    if (place.marks === -1) {
      return;
    }
    used++;
    const record = container.records[recordAt(place.marks)];
    if (record === undefined || record.self.index !== at || record.self.serial !== place.serial || record.self.container !== index) {
      problems.push(`${kind}: place ${at} doesn't lead to its record`);
    }
    if (place.serial <= container.nextSerial) {
      problems.push(`${kind}: the next serial, ${container.nextSerial}, is already used by place ${at}`);
    }
  });
  if (used !== container.records.length) {
    problems.push(`${kind}: ${used} places are used for ${container.records.length} records`);
  }
  const free = new Set<number>();
  for (let at = container.firstFree; at !== -1; at = container.places[at]!.serial) {
    if (container.places[at]?.marks !== -1 || free.has(at)) {
      problems.push(`${kind}: the chain of free places breaks at ${at}`);
      break;
    }
    free.add(at);
  }
  if (free.size + used !== container.places.length) {
    problems.push(`${kind}: ${free.size} free and ${used} used places don't make ${container.places.length}`);
  }
  return problems;
}

function actorProblems(save: Save): string[] {
  const problems: string[] = [];
  const { level } = save;
  const reached = new Map<number, number>();
  const reach = (at: number) => reached.set(at, (reached.get(at) ?? 0) + 1);
  level.roots.forEach(reach);
  const names = new Set<string>();
  level.actors.forEach((actor) => {
    actor.children.forEach((child) => reach(child.index));
    const name = save.nameOf(actor.object);
    if (names.has(name)) {
      problems.push(`two actors are named ${name}`);
    }
    names.add(name);
    for (const component of actor.components) {
      if (save.actorOf(component.index) !== actor.object) {
        problems.push(`${name} lists a component that belongs to another actor`);
      }
    }
    const entity = save.hasProperties(actor.object) ? save.entityOf(actor.object) : undefined;
    if (entity !== undefined && objectOf(optionalValue(save.record(entity).properties, "ViewActor")) !== actor.object) {
      problems.push(`${name} and its entity don't refer to each other`);
    }
  });
  level.actors.forEach((actor, at) => {
    if (reached.get(at) !== 1) {
      problems.push(`${save.nameOf(actor.object)} is listed ${reached.get(at) ?? 0} times among the actors of the level and of others`);
    }
  });
  save.objects.forEach((record, index) => {
    if (!holdsEntities(record.type)) {
      return;
    }
    for (const entity of save.container(index).records) {
      for (const component of entity.components!) {
        const owner: RecordReference = save.record(component).owner;
        if (recordKey(owner) !== recordKey(entity.self)) {
          problems.push(`the entity ${entity.self.index}:${entity.self.serial} lists a component of another`);
        }
      }
    }
  });
  return problems;
}

function slotProblems(save: Save): string[] {
  const problems: string[] = [];
  const holders = new Map<number, number>();
  save.objects.forEach((_, index) => {
    if (!save.hasSlots(index)) {
      return;
    }
    for (const slot of save.slots(index).slots) {
      for (const item of slot.items) {
        if (!save.actors.has(item.object)) {
          problems.push(`the slot ${slot.name} of ${save.nameOf(save.actorOf(index))} holds something that isn't an actor`);
        } else if (holders.has(item.object)) {
          problems.push(`${save.nameOf(item.object)} is in two slots`);
        }
        holders.set(item.object, save.actorOf(index));
      }
    }
  });
  for (const [item, holder] of holders) {
    const slots = save.parts(item).find((part) => save.hasSlots(part));
    const attachedTo = slots === undefined ? -1 : save.slots(slots).attachedTo;
    if (attachedTo >= 0 && save.actorOf(attachedTo) !== holder) {
      problems.push(`${save.nameOf(item)} is in a slot of ${save.nameOf(holder)} but attached to something else`);
    }
  }
  return problems;
}
