import { DEATH_CONFIG, DROPS_CONFIG } from './constants.js';
import type { Colour, LootContents, LootPile, LootSource } from './types.js';

export const COLOURS: readonly Colour[] = ['IGNIS', 'AQUES', 'TERRA', 'AURA'] as const;

export function createEmptyShards(): Record<Colour, number> {
  return {
    IGNIS: 0,
    AQUES: 0,
    TERRA: 0,
    AURA: 0,
  };
}

export function normalizeColour(nationOrColour: string): Colour {
  const upper = nationOrColour.trim().toUpperCase();
  if (upper === 'IGNIS' || upper === 'SINDR') return 'IGNIS';
  if (upper === 'AQUES') return 'AQUES';
  if (upper === 'TERRA') return 'TERRA';
  if (upper === 'AURA') return 'AURA';
  return 'IGNIS';
}

export interface CarriedLootInput {
  chroma?: number | undefined;
  shards?: Record<Colour, number> | Partial<Record<Colour, number>> | number | undefined;
  materials?: Record<string, number> | number | undefined;
  /** Whole items the foe carried, by satchel id (armour). */
  gear?: Record<string, number> | undefined;
}

/**
 * Villains drop all the CHROMA they carried plus whatever items/shards they held.
 */
export function villainDrop(
  carried?: CarriedLootInput,
  rng: () => number = Math.random,
): LootContents {
  const chroma = Math.max(0, carried?.chroma ?? 0);
  const shards = createEmptyShards();

  if (typeof carried?.shards === 'number') {
    const total = Math.max(0, carried.shards);
    for (let i = 0; i < total; i++) {
      const colIdx = Math.floor(rng() * COLOURS.length);
      const chosen = COLOURS[colIdx] ?? 'IGNIS';
      shards[chosen] = (shards[chosen] ?? 0) + 1;
    }
  } else if (carried?.shards && typeof carried.shards === 'object') {
    for (const col of COLOURS) {
      shards[col] = Math.max(0, carried.shards[col] ?? 0);
    }
  }

  let materials: Record<string, number> = {};
  if (typeof carried?.materials === 'number') {
    materials = { material: Math.max(0, carried.materials) };
  } else if (carried?.materials && typeof carried.materials === 'object') {
    materials = { ...carried.materials };
  }

  const gear: Record<string, number> = {};
  for (const [itemId, count] of Object.entries(carried?.gear ?? {})) {
    if (count > 0) gear[itemId] = count;
  }

  return {
    chroma,
    shards,
    materials,
    gear,
  };
}

/**
 * Monsters drop shards: 40% chance of 1 shard of the nation's colour in a nation zone,
 * or 30% chance of 1 shard of a random colour in Chromara.
 */
export function monsterDrop(
  nation: string,
  zoneKind: string,
  rng: () => number = Math.random,
): LootContents {
  const shards = createEmptyShards();
  const isChromara = zoneKind.toLowerCase() === 'chromara' || nation.toLowerCase() === 'chromara';

  if (isChromara) {
    const roll = rng();
    if (roll < DROPS_CONFIG.monsterChromaraDropChance) {
      const colourIdx = Math.floor(rng() * COLOURS.length);
      const chosen = COLOURS[colourIdx] ?? 'IGNIS';
      shards[chosen] = 1;
    }
  } else {
    const roll = rng();
    if (roll < DROPS_CONFIG.monsterNationDropChance) {
      const nationColour = normalizeColour(nation);
      shards[nationColour] = 1;
    }
  }

  return {
    chroma: 0,
    shards,
    materials: {},
  };
}

/**
 * Dying drops every carried shard and all carried coin, nothing else: materials, food and gear stay with
 * the player, and coin in the bank is never carried.
 */
export function deathDrop(carried: CarriedLootInput): LootContents {
  const shards = createEmptyShards();
  if (typeof carried.shards === 'number') {
    shards.IGNIS = Math.max(0, Math.floor(carried.shards));
  } else if (carried.shards && typeof carried.shards === 'object') {
    for (const col of COLOURS) shards[col] = Math.max(0, Math.floor(carried.shards[col] ?? 0));
  }
  return { chroma: Math.max(0, Math.floor(carried.chroma ?? 0)), shards, materials: {} };
}

/** Beasts end a player by nobody's hand; every other body (robber, villain, deserter) is an outlaw. */
export const BEAST_KINDS: readonly string[] = ['hound', 'bull'];
export const isOutlawKind = (kind: string): boolean => !BEAST_KINDS.includes(kind);
/** The key an outlaw in a game played offline holds a player's drop under: that player's own fight, that enemy. */
export const localOutlawKey = (accountId: string, enemyId: string): string => `local/${accountId}/${enemyId}`;

/** Who ended a player: another player, an in-game outlaw (robber or villain), or nobody (a fall, lava, a beast). */
export type Killer = { kind: 'player'; accountId: string } | { kind: 'outlaw'; id: string } | { kind: 'none' };

/**
 * Where a death's drop goes, by who caused it. A player killer holds it alone for a while; an outlaw carries
 * it until he is killed or his hold runs out; with no killer it waits where the player fell, for them alone.
 */
export function deathClaim(killer: Killer, fallenId: string): { ownerId: string; ownerSeconds: number; expireMinutes: number } {
  if (killer.kind === 'player') {
    return { ownerId: killer.accountId, ownerSeconds: DEATH_CONFIG.killerMinutes * 60, expireMinutes: DEATH_CONFIG.killerMinutes + DROPS_CONFIG.expireMinutes };
  }
  if (killer.kind === 'outlaw') {
    return { ownerId: outlawHolder(killer.id), ownerSeconds: DEATH_CONFIG.outlawHoldMinutes * 60, expireMinutes: DEATH_CONFIG.outlawHoldMinutes };
  }
  return { ownerId: fallenId, ownerSeconds: DEATH_CONFIG.ownerlessMinutes * 60, expireMinutes: DEATH_CONFIG.ownerlessMinutes };
}

/** The owner id an outlaw holds a pile under; nobody can claim it while he lives. */
export const outlawHolder = (enemyId: string): string => `outlaw:${enemyId}`;
export const isOutlawHolder = (ownerId: string | null): boolean => ownerId?.startsWith('outlaw:') ?? false;
/**
 * The enemy holding a pile, from its holder id. Both forms end in the enemy's own id: outlaw:<zone>/<id> in a
 * room, outlaw:local/<account>/<id> in a fight the browser runs.
 */
export const outlawEnemyId = (ownerId: string | null): string | null =>
  ownerId && isOutlawHolder(ownerId) ? ownerId.slice(ownerId.lastIndexOf('/') + 1) || null : null;
/** A pile an outlaw holds is in his hands, not on the ground: nobody sees it or can pick it up until he falls. */
export const onGround = (pile: { ownerId: string | null }): boolean => !isOutlawHolder(pile.ownerId);

/**
 * Calculates both dropped loot and retained loot upon player death.
 */
export function calculateDeathDropResolution(carried: CarriedLootInput): {
  dropped: LootContents;
  retained: {
    chroma: number;
    shards: Record<Colour, number>;
    materials: Record<string, number>;
  };
} {
  const dropped = deathDrop(carried);
  const retainedShards = createEmptyShards();

  if (typeof carried.shards === 'number') {
    retainedShards.IGNIS = Math.max(0, carried.shards - dropped.shards.IGNIS);
  } else if (carried.shards && typeof carried.shards === 'object') {
    for (const col of COLOURS) {
      const initial = Math.max(0, carried.shards[col] ?? 0);
      retainedShards[col] = initial - dropped.shards[col];
    }
  }

  return {
    dropped,
    retained: {
      chroma: Math.max(0, (carried.chroma ?? 0) - dropped.chroma),
      shards: retainedShards,
      materials: typeof carried.materials === 'object' && carried.materials ? { ...carried.materials } : {},
    },
  };
}

/**
 * Creates a LootPile instance with calculated ownership and expiry windows.
 */
export function createLootPile(params: {
  id?: string | undefined;
  x: number;
  z: number;
  zone: string;
  contents: LootContents;
  source: LootSource;
  nation?: Colour | string | null | undefined;
  droppedAt: number;
  ownerId?: string | null | undefined;
  ownerSeconds?: number | undefined;
  expireMinutes?: number | undefined;
}): LootPile {
  const ownerSeconds = params.ownerSeconds ?? DROPS_CONFIG.ownerSeconds;
  const expireMinutes = params.expireMinutes ?? DROPS_CONFIG.expireMinutes;
  const ownerId = params.ownerId ?? null;
  const ownerUntil = ownerId !== null ? params.droppedAt + ownerSeconds * 1000 : params.droppedAt;
  const expiresAt = params.droppedAt + expireMinutes * 60 * 1000;

  return {
    id: params.id ?? `pile_${Math.random().toString(36).slice(2, 10)}`,
    x: params.x,
    z: params.z,
    zone: params.zone,
    contents: params.contents,
    droppedAt: params.droppedAt,
    ownerId,
    ownerUntil,
    expiresAt,
    source: params.source,
    nation: params.nation ?? null,
    claimed: false,
    expired: false,
  };
}

/**
 * Evaluates whether an account can claim a loot pile at the given position and time.
 * True only within claimRadius of the pile, respecting ownership lock, and before expiry.
 */
export function canClaim(
  pile: LootPile,
  accountId: string,
  x: number,
  z: number,
  now: number,
  claimRadius = DROPS_CONFIG.claimRadius,
): boolean {
  if (pile.claimed) {
    return false;
  }
  if (pile.expired || now >= pile.expiresAt) {
    return false;
  }
  if (pile.ownerId !== null && now < pile.ownerUntil && accountId !== pile.ownerId) {
    return false;
  }
  const dist = Math.hypot(x - pile.x, z - pile.z);
  if (dist > claimRadius) {
    return false;
  }
  return true;
}
