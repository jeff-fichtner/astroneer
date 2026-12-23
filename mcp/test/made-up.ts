import { ByteWriter } from "../src/save/binary.ts";
import { NameTable, writeContent, type ActorRecord, type ObjectRecord } from "../src/save/level.ts";
import { pack } from "../src/save/packed.ts";
import { writeObjectData, type Element, type Property, type RecordReference } from "../src/save/properties.ts";
import { writeContainer, type EntityRecord, type RecordContainer } from "../src/save/records.ts";
import { writeSlots, type Slot } from "../src/save/slots.ts";

/** A small made-up save with the parts the tools read: nothing in it comes from a real one. */

export const ORE = "/Game/Items/Nuggets/Made_Ore.Made_Ore_C";
export const CLAY = "/Game/Items/Nuggets/Made_Clay.Made_Clay_C";
const CANISTER = "/Game/Items/Canisters/ResourceCanister_Reusable.ResourceCanister_Reusable_C";
const STORAGE = "/Game/Components_Medium/Storage_Medium.Storage_Medium_C";
/** Stands for a canister with clay in it. */
const FULL_CANISTER = "full";
export const PIECE = "/Game/Components_Small/Made_Piece.Made_Piece_C";
const TANK = "/Game/Components_Small/Oxygen_Tank_Small.Oxygen_Tank_Small_C";
const TETHER_POST = "/Game/Components_Terrain/TetherPost.TetherPost_C";

const CONTAINERS = ["AstroEntityContainer", "AstroEntitySceneComponentContainer", "ResearchProgressionComponentContainer", "GateObjectComponentContainer"];
const NONE: RecordReference = { index: -1, serial: -1, container: -1 };
const NO_ID = Buffer.alloc(16);
const FULL_ITEM = 138600;

const plain = (type: string) => (name: string, value: Property["value"]): Property => ({ name, type, arrayIndex: 0, value });
export const int = plain("IntProperty");
export const float = plain("FloatProperty");
export const double = plain("DoubleProperty");
export const word = plain("NameProperty");
export const text = plain("StrProperty");
export const bool = (name: string, value: boolean): Property => ({ name, type: "BoolProperty", arrayIndex: 0, flag: value ? 1 : 0, value });
export const object = (name: string, index: number): Property => ({ name, type: "ObjectProperty", arrayIndex: 0, value: index < 0 ? null : { object: index } });
export const asset = (name: string, path: string | null): Property => ({ name, type: "ObjectProperty", arrayIndex: 0, value: path === null ? null : { asset: path, mark: -3 } });
export const choice = (name: string, enumName: string, value: string): Property => ({ name, type: "EnumProperty", arrayIndex: 0, enumName, value: `${enumName}::${value}` });
export const struct = (name: string, kind: string, value: Element): Property => ({ name, type: "StructProperty", arrayIndex: 0, struct: kind, structId: NO_ID, value });
export const assets = (name: string, paths: string[]): Property => ({
  name, type: "ArrayProperty", arrayIndex: 0, itemType: "ObjectProperty", value: { items: paths.map((path) => ({ asset: path, mark: -3 })) },
});
export const structs = (name: string, kind: string, items: Property[][]): Property => ({
  name, type: "ArrayProperty", arrayIndex: 0, itemType: "StructProperty",
  value: { items: items.map((properties) => ({ properties })), itemTag: { name, type: "StructProperty", arrayIndex: 0, struct: kind, structId: NO_ID } },
});

interface Goal {
  kind: string;
  targets?: string[];
  progress: number;
  goal: number;
}

export interface World {
  /** Bytes at hand. */
  bytes: number;
  known: string[];
  unlocked: string[];
  missions: { id: string; goals: Goal[] }[];
  completed: string[];
  /** Whether the player sits in a seat, and whether they are on a tether. */
  seated: boolean;
  tethered: boolean;
  /** Adds a value of a kind no reader knows. */
  unknownValue: boolean;
  /** Adds bytes after an object's properties that no reader knows. */
  unknownData: boolean;
  /** Leaves a reference to a record that isn't there. */
  dangling: boolean;
}

export const usual: World = {
  bytes: 250.5,
  known: ["/Game/Items/ItemTypes/Alpha.Alpha_C", "/Game/Items/ItemTypes/Beta.Beta_C", "/Game/Items/ItemTypes/Gamma.Gamma_C", itemType(STORAGE)],
  unlocked: ["/Game/Items/ItemTypes/Alpha.Alpha_C"],
  missions: [
    { id: "Dig", goals: [{ kind: "ItemPickedUp", progress: 1, goal: 5 }, { kind: "Custom", progress: 0, goal: 1 }] },
    { id: "UnlockMany", goals: [{ kind: "CatalogUnlock", progress: 1, goal: 3 }] },
    { id: "UnlockBeta", goals: [{ kind: "CatalogUnlock", targets: ["/Game/Items/ItemTypes/Beta.Beta_C"], progress: 0, goal: 1 }, { kind: "Custom", progress: 0, goal: 1 }] },
  ],
  completed: ["Land"],
  seated: false,
  tethered: false,
  unknownValue: false,
  unknownData: false,
  dangling: false,
};

/** The item type of a class of thing: the class's own name with IT after it. */
export function itemType(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1, path.indexOf("."));
  return `/Game/Items/ItemTypes/${name}_IT.${name}_IT_C`;
}

class Maker {
  readonly names = new NameTable(["None"]);
  readonly kept: ObjectRecord[] = [];
  readonly named: ObjectRecord[] = [];
  readonly actors: ActorRecord[] = [];
  readonly roots: number[] = [];
  readonly containers = new Map<string, { object: number; made: RecordContainer }>();
  private readonly firstNamed: number;
  private count = 2147480000;

  constructor(firstNamed: number) {
    this.firstNamed = firstNamed;
    for (const kind of CONTAINERS) {
      const made: RecordContainer = { nextSerial: -100, firstFree: -1, places: [], spare: 0, records: [] };
      this.containers.set(kind, { object: this.nameOnly(`/Script/Astro.${kind}`, kind, -1), made });
    }
  }

  object(type: string, name: string, outer: number, properties: Property[], custom: Buffer = Buffer.alloc(0), rest: Buffer = Buffer.alloc(4)): number {
    const data = writeObjectData({ properties, rest }, this.names);
    this.kept.push({ type, name: this.names.number(name), flags: 0x40008, saveFlags: 4, outer, data, custom });
    return this.kept.length - 1;
  }

  nameOnly(type: string, name: string, outer: number): number {
    this.named.push({ type, name: this.names.number(name), flags: 0x40008, saveFlags: 0x10, outer, data: Buffer.alloc(0), custom: Buffer.alloc(0) });
    return this.firstNamed + this.named.length - 1;
  }

  record(kind: string, properties: Property[], owner: RecordReference, entity?: Partial<EntityRecord>): EntityRecord {
    const { object: container, made } = this.containers.get(kind)!;
    const self = { index: made.places.length, serial: made.nextSerial, container };
    made.nextSerial--;
    made.places.push({ marks: made.records.length | (entity === undefined ? 0 : 0x20000000), serial: self.serial });
    const record = { self, properties, owner, ...entity };
    made.records.push(record);
    return record;
  }

  /** An actor with an entity. Its parts are its link, its root and what the caller adds. */
  actor(type: string, position: number[], parts: (actor: number) => void = () => {}, extra: Property[] = [], root = true): number {
    const name = `${type.slice(type.lastIndexOf(".") + 1)}_${this.count--}`;
    const link = this.kept.length + 1;
    const actor = this.object(type, name, -1, [object("EntityLinkComponent", link), ...extra]);
    const scene = this.nameOnly("/Script/Engine.StaticMeshComponent", "Root", actor);
    const entity = this.record("AstroEntityContainer", [bool("bHasBeenInitialized", true), object("ViewActor", actor)], NONE, { components: [], root: { ...NONE }, children: [] });
    const rotation = [0, 0, 0, 1];
    const place = this.record("AstroEntitySceneComponentContainer", [
      struct("WorldTransform", "Transform2", { properties: [
        struct("Rotation", "Quat", { numbers: rotation }),
        struct("TranslationAndScale", "Vector4", { numbers: [...position, 1] }),
      ] }),
      object("ViewActorComponent", scene),
    ], { ...entity.self });
    entity.owner = { ...place.self };
    entity.components = [{ ...place.self }];
    this.object("/Script/Astro.ActorEntityLinkComponent", "EntityLinkComponent", actor, [struct("EntityRef", "AstroDatumRef", { record: { ...entity.self } })]);
    parts(actor);
    this.actors.push({ object: actor, children: [], components: [{ name: this.names.number("Root"), index: scene }], transform: { rotation, position, scale: [1, 1, 1] } });
    if (root) {
      this.roots.push(this.actors.length - 1);
    }
    return actor;
  }

  slots(actor: number, slots: Slot[], attachedTo = -1): number {
    return this.object("/Script/Astro.SlotsComponent", "SlotsComponent", actor, [], writeSlots({ slots, attachedTo }, this.names));
  }

  item(actor: number, path: string, amount: number, contents: string | null = null, discrete = false): void {
    this.object("/Script/Astro.ItemComponent", "Item", actor, [
      bool("Discrete", discrete), float("Capacity", 1), asset("ItemType", path), asset("storedSubItemType", contents), int("Amount", Math.round(amount * FULL_ITEM)),
    ]);
  }
}

function missionProperties(id: string, goals: Goal[]): Property[] {
  return [word("missionId", id), bool("bPendingReward", false), structs("ObjectiveProgressList", "AstroMissionObjective", goals.map((goal) => [
    { name: "Description", type: "TextProperty", arrayIndex: 0, value: { raw: Buffer.from([0, 0, 0, 0, 255, 0, 0, 0, 0]) } },
    assets("TargetType", goal.targets ?? []),
    text("CustomTag", ""),
    float("Goal", goal.goal),
    float("Progress", goal.progress),
    float("LastNotifiedProgressValue", goal.progress),
    choice("Planet", "EPlanetIdentifier", "Terran"),
    choice("ObjectiveType", "EAstroMissionObjectiveType", goal.kind),
  ]))];
}

function make(world: World, firstNamed: number): { file: Buffer; kept: number } {
  const maker = new Maker(firstNamed);
  const held = (object: number) => [{ object, turn: 0, part: 0 }];

  maker.actor("/Game/Planets/T2_Planet_Terran.T2_Planet_Terran_C", [0, 0, 0]);
  maker.actor("/Game/Planets/T2_Planet_Tundra.T2_Planet_Tundra_C", [900000, 0, 0]);

  maker.object("/Script/Astro.AstroMissionsManager", "Missions", -1, [
    structs("CompletedMissions", "AstroMissionProgress", world.completed.map((id) => missionProperties(id, []))),
    structs("ActiveMissions", "AstroMissionProgress", world.missions.map(({ id, goals }) => missionProperties(id, goals))),
  ]);

  const state = maker.actor("/Game/Globals/Made_GameState_Instance.Made_GameState_Instance_C", [0, 0, 0], () => {}, [
    struct("ReplicationData", "GatesGameStateReplicationData", { properties: [bool("bStationActivated", false)] }),
  ]);
  const entity = maker.containers.get("AstroEntityContainer")!.made.records.find((record) => {
    const view = record.properties[1]!.value;
    return view !== null && typeof view === "object" && "object" in view && view.object === state;
  })!;
  const research = (bytes: number, unlocked: string[], owner: RecordReference) => maker.record("ResearchProgressionComponentContainer", [
    double("CurrentPointBalance", bytes),
    assets("UnlockedItemTypes", unlocked),
    assets("KnownItemTypes", world.known),
    struct("TotalResearch", "ResearchTotals", { properties: [double("Points", 1000)] }),
  ], { ...owner });
  research(0, [], NONE);
  research(world.bytes, world.unlocked, entity.self);

  const chamber = (on: boolean, position: number[]) => {
    const actor = maker.actor("/Game/Scenarios/Gates/Chambers/Made_Chamber.Made_Chamber_C", position);
    const records = maker.containers.get("AstroEntityContainer")!.made.records;
    maker.record("GateObjectComponentContainer", [choice("Type", "EGateObjectType", "Chamber"), bool("bIsActivated", on)], { ...records.at(-1)!.self });
    return actor;
  };
  chamber(true, [0, 0, -120000]);
  chamber(false, [0, -120000, 0]);

  // Two unfolded storages with ore and free slots, and a folded one with nothing in it.
  const attached: number[] = [];
  const storage = (x: number, contents: (string | null)[], expanded: boolean) => {
    const items = contents.map((path, at) => path === null ? null : maker.actor(path === FULL_CANISTER ? CANISTER : path, [x + 10 + at * 5, 100, 120000 + (path === ORE ? 3 : 7)], (actor) => {
      if (path === FULL_CANISTER) {
        maker.item(actor, itemType(CANISTER), 0.25, itemType(CLAY));
        attached.push(maker.slots(actor, []));
        return;
      }
      maker.item(actor, itemType(path), path === CANISTER || path === TANK ? 0 : 0.5, null, path === PIECE);
      if (path === PIECE) {
        maker.object("/Script/Astro.ProceduralStateComponent", "ProceduralStateComponent", actor, [
          { name: "ProceduralPlacementSaveID", type: "UInt64Property", arrayIndex: 0, value: 12345n },
        ]);
      }
      attached.push(maker.slots(actor, []));
    }));
    const actor = maker.actor(STORAGE, [x, 100, 120000], (own) => {
      maker.slots(own, items.map((item, at) => ({ name: `ChildSlot${at + 1}`, items: item === null ? [] : held(item) })));
      maker.item(own, itemType(STORAGE), 1, null, true);
    }, [bool("REP_ShouldExpand", expanded)]);
    const part = maker.nameOnly("/Script/Engine.SceneComponent", "Scene", actor);
    for (const slots of attached.splice(0)) {
      maker.kept[slots]!.custom = writeSlots({ slots: [], attachedTo: part }, maker.names);
    }
    return actor;
  };
  storage(1000, [ORE, CLAY, CANISTER, null], true);
  storage(2000, [CLAY, ORE, null, ORE], true);
  storage(4000, [PIECE, TANK, FULL_CANISTER, null], true);
  storage(3000, [null, null, null, null], false);

  maker.actor(TETHER_POST, [0, 120000, 0], (actor) => maker.item(actor, itemType(TETHER_POST), 1, null, true));
  maker.actor(TETHER_POST, [900000, 120000, 0], (actor) => maker.item(actor, itemType(TETHER_POST), 1, null, true));

  const packed = maker.actor(ORE, [40, 0, 120100], (actor) => {
    maker.item(actor, itemType(ORE), 1);
    attached.push(maker.slots(actor, []));
  });
  const backpack = maker.actor("/Game/Character/BackpackRail.BackpackRail_C", [50, 0, 120100], (actor) => {
    maker.slots(actor, [{ name: "Item Slot 1", items: held(packed) }, { name: "Item Slot 2", items: [] }, { name: "Aux Slot Left", items: [] }]);
  }, [], false);
  const slotsPart = maker.nameOnly("/Script/Engine.SceneComponent", "Item Slots", backpack);
  maker.kept[attached.pop()!]!.custom = writeSlots({ slots: [], attachedTo: slotsPart }, maker.names);
  const backpackPlace = maker.actors.length - 1;

  const seat = maker.actor("/Game/Vehicles/Made_Seat.Made_Seat_C", [0, 0, 120000], () => {});
  const cushion = maker.nameOnly("/Script/Engine.SceneComponent", "Cushion", seat);
  const pawn = maker.actor("/Game/Character/DesignAstro.DesignAstro_C", [60, 0, 120100], (actor) => {
    maker.slots(actor, [], world.seated ? cushion : -1);
    maker.object("/Script/Astro.TetherAttachComponent", "TetherAttach", actor, [
      structs("VampireAttachments", "VampireAttachment", world.tethered ? [[bool("hasBeenVisited", false)]] : []),
      structs("ConnectedTetherPosts", "TetherLink", []),
    ]);
  });
  maker.actors.at(-1)!.children.push({ name: maker.names.number("Backpack Slot"), index: backpackPlace });
  maker.actor("/Game/Character/SedimentHose.SedimentHose_C", [55, 0, 120180], () => {}, [
    object("SourceSlot", maker.kept.findIndex((record) => record.outer === backpack && record.type.endsWith("SlotsComponent"))),
  ]);
  const playerState = maker.object("/Script/Astro.AstroPlayerState", "PlayerState", -1, []);
  const leadsToState = Buffer.alloc(8);
  leadsToState.writeInt32LE(playerState, 4);
  const controllerObject = maker.object("/Game/Character/PlayControllerInstance.PlayControllerInstance_C", "PlayControllerInstance_C_2147470000", -1, [object("HomeBody", 0)], Buffer.alloc(0), leadsToState);
  maker.actors.push({ object: controllerObject, children: [], components: [], transform: { rotation: [0, 0, 0, 1], position: [60, 0, 120100], scale: [1, 1, 1] } });
  const controller = maker.actors.length - 1;
  maker.roots.push(controller);
  if (world.unknownData) {
    maker.object("/Script/Astro.MadeUp", "MadeUp", -1, [], Buffer.alloc(0), Buffer.from([0, 0, 0, 0, 9, 0, 0, 0]));
  }
  if (world.dangling) {
    maker.record("GateObjectComponentContainer", [], { index: 900, serial: -900, container: maker.containers.get("AstroEntityContainer")!.object });
  }
  if (world.unknownValue) {
    maker.object("/Script/Astro.MadeUp", "MadeUp", -1, [struct("Odd", "Guid", { raw: Buffer.alloc(16, 7) }), {
      name: "Unread", type: "MysteryProperty", arrayIndex: 0, value: { raw: Buffer.from([1, 2, 3, 4]) },
    }]);
  }

  for (const { object: index, made } of maker.containers.values()) {
    maker.named[index - firstNamed]!.data = writeContainer(made, maker.names);
  }
  const content = writeContent({
    preamble: preamble(), engine: "", version: 0, mapName: "",
    level: { version: 3, names: maker.names, objects: [...maker.kept, ...maker.named], actors: maker.actors, roots: maker.roots, firstImport: maker.kept.length },
    players: [{ controller, pawn, networkId: 7n }],
    remotePlayers: [],
  });
  return { file: pack(content), kept: maker.kept.length };
}

function preamble(): Buffer {
  const writer = new ByteWriter(256);
  writer.put(Buffer.from("GVAS"));
  writer.i32(2);
  writer.i32(522);
  [4, 27, 2].forEach((part) => writer.u16(part));
  writer.u32(0);
  writer.text("made-up");
  writer.i32(3);
  writer.i32(0);
  writer.text("AstroSave");
  writer.text("None");
  writer.i32(0);
  writer.u32(53);
  writer.u8(0);
  writer.text("Made_Up_Map");
  writer.u32(0);
  return writer.done();
}

/** The packed save of a made-up world. Objects with data come first, so it takes one round to learn how many there are. */
export function madeUpSave(change: Partial<World> = {}): Buffer {
  const world = { ...usual, ...change };
  return make(world, make(world, 1000).kept).file;
}
