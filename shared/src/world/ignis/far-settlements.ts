import { type Point3, LEGACY_SINDR_ORIGIN as ORIGIN } from './coordinates.js';
import { groundHeight } from './ground.js';
import { MARKET_SLICE } from './market-slice.js';
import { ROCK_HOUSE_GROUPS, ROCK_HOUSE_SITES } from './rock-sites.js';
import { SETTLEMENT_PRECINCTS, SETTLEMENTS, type SettlementPrecinct } from './settlements.js';
import { SINDR_ANCHORS } from './sindr.js';

export interface FarBuildingMass {
  x: number;
  y: number;
  z: number;
  yaw: number;
  w: number;
  d: number;
  h: number;
  roof: number;
}

export interface FarSettlement {
  id: string;
  name: string;
  anchor: { x: number; z: number };
  reach: number;
  masses: readonly FarBuildingMass[];
  lights: readonly Point3[];
  smoke: readonly Point3[];
}

function mass(x: number, z: number, yaw: number, w: number, d: number, h: number, roof: number): FarBuildingMass {
  const y = groundHeight(x, z);
  return { x, y, z, yaw, w, d, h, roof };
}

function derivePrecinctSettlement(place: SettlementPrecinct): FarSettlement {
  const masses: FarBuildingMass[] = [];
  const lights: Point3[] = [];
  const smoke: Point3[] = [];

  if (place.id === 'ignis:settlement:cinderpit') {
    const rimSites = ROCK_HOUSE_SITES.filter(s => s.group === 'cinderpit');
    for (const s of rimSites) {
      const gh = groundHeight(s.x, s.z);
      const foundation = Math.max(0, s.sill - gh);
      const h = 5.5 + foundation;
      const roof = (s.d / 2) * Math.tan(0.5);
      masses.push({ x: s.x, y: gh, z: s.z, yaw: s.yaw, w: s.w, d: s.d, h, roof });
      const dx = (s.d / 2 + 0.4) * Math.sin(s.yaw);
      const dz = (s.d / 2 + 0.4) * Math.cos(s.yaw);
      lights.push({ x: s.x + dx, y: s.sill + 1.5, z: s.z + dz });
      lights.push({ x: s.x - dx, y: s.sill + 1.5, z: s.z - dz });
    }
    const hfX = place.x + 24;
    const hfZ = place.z + 68;
    const hfY = groundHeight(hfX, hfZ);
    masses.push({ x: hfX, y: hfY, z: hfZ, yaw: 0, w: 13, d: 13, h: 10, roof: 0 });
    smoke.push({ x: hfX, y: hfY + 11, z: hfZ });
    lights.push({ x: hfX, y: hfY + 3, z: hfZ + 7 });
    lights.push({ x: hfX, y: hfY + 3, z: hfZ - 7 });

    const rrX = place.x;
    const rrZ = place.z - 69;
    const rrY = groundHeight(rrX, rrZ);
    masses.push({ x: rrX, y: rrY, z: rrZ, yaw: 0, w: 14, d: 11, h: 4.5, roof: 2.6 });
    lights.push({ x: rrX, y: rrY + 2, z: rrZ + 6 });
    lights.push({ x: rrX, y: rrY + 2, z: rrZ - 6 });

    if (rimSites.length >= 5) {
      const s1 = rimSites[1]!;
      const s4 = rimSites[4]!;
      smoke.push({ x: s1.x, y: s1.sill + 6.5, z: s1.z });
      smoke.push({ x: s4.x, y: s4.sill + 6.5, z: s4.z });
    }
  } else {
    for (const h of place.houses) {
      const wx = place.x + h.x;
      const wz = place.z + h.z;
      const wy = groundHeight(wx, wz);
      masses.push({ x: wx, y: wy, z: wz, yaw: h.yaw, w: h.w, d: h.d, h: 4.2, roof: 2.2 });
      const fdx = (h.d / 2 + 0.4) * Math.sin(h.yaw);
      const fdz = (h.d / 2 + 0.4) * Math.cos(h.yaw);
      lights.push({ x: wx + fdx, y: wy + 1.8, z: wz + fdz });
      lights.push({ x: wx - fdx, y: wy + 1.8, z: wz - fdz });
    }

    const rrX = place.x;
    const rrZ = place.z - 69;
    const rrY = groundHeight(rrX, rrZ);
    masses.push({ x: rrX, y: rrY, z: rrZ, yaw: 0, w: 14, d: 11, h: 4.5, roof: 2.6 });
    lights.push({ x: rrX, y: rrY + 2, z: rrZ + 6 });
    lights.push({ x: rrX, y: rrY + 2, z: rrZ - 6 });

    if (place.industry === 'fishing') {
      const mX = place.x - 53;
      const mZ = place.z + 57;
      const mY = groundHeight(mX, mZ);
      masses.push({ x: mX, y: mY, z: mZ, yaw: 0, w: 20, d: 14, h: 4.0, roof: 2.5 });
      smoke.push({ x: mX, y: mY + 6.5, z: mZ });
      lights.push({ x: mX, y: mY + 2, z: mZ });

      const shX = place.x + 35;
      const shZ = place.z + 57;
      const shY = groundHeight(shX, shZ);
      masses.push({ x: shX, y: shY, z: shZ, yaw: 0, w: 18, d: 12, h: 3.8, roof: 2.0 });

      const pierX = place.x - 112;
      const pierZ = place.z + 38;
      const pierY = groundHeight(pierX, pierZ);
      masses.push({ x: pierX, y: pierY, z: pierZ, yaw: 0, w: 76, d: 5, h: 1.0, roof: 0 });
      lights.push({ x: pierX - 30, y: pierY + 1.5, z: pierZ });
      smoke.push({ x: place.x - 22, y: place.height + 6, z: place.z - 40 });
    } else if (place.industry === 'fort') {
      const t1X = place.x - 80;
      const t1Z = place.z - 18;
      const t1Y = groundHeight(t1X, t1Z);
      masses.push({ x: t1X, y: t1Y, z: t1Z, yaw: 0, w: 11, d: 11, h: 9.0, roof: 0 });
      lights.push({ x: t1X, y: t1Y + 9.2, z: t1Z });

      const t2X = place.x - 80;
      const t2Z = place.z + 18;
      const t2Y = groundHeight(t2X, t2Z);
      masses.push({ x: t2X, y: t2Y, z: t2Z, yaw: 0, w: 11, d: 11, h: 9.0, roof: 0 });
      lights.push({ x: t2X, y: t2Y + 9.2, z: t2Z });

      const w1X = place.x - 80;
      const w1Z = place.z - 52;
      const w1Y = groundHeight(w1X, w1Z);
      masses.push({ x: w1X, y: w1Y, z: w1Z, yaw: 0, w: 2.5, d: 92, h: 6.0, roof: 0 });

      const w2X = place.x - 80;
      const w2Z = place.z + 52;
      const w2Y = groundHeight(w2X, w2Z);
      masses.push({ x: w2X, y: w2Y, z: w2Z, yaw: 0, w: 2.5, d: 92, h: 6.0, roof: 0 });

      const shX = place.x - 47;
      const shZ = place.z + 58;
      const shY = groundHeight(shX, shZ);
      masses.push({ x: shX, y: shY, z: shZ, yaw: 0, w: 26, d: 16, h: 4.0, roof: 2.2 });
      smoke.push({ x: shX, y: shY + 6.5, z: shZ });
      smoke.push({ x: place.x - 22, y: place.height + 6, z: place.z - 40 });
    } else if (place.industry === 'port') {
      const sh1X = place.x - 33;
      const sh1Z = place.z + 62;
      const sh1Y = groundHeight(sh1X, sh1Z);
      masses.push({ x: sh1X, y: sh1Y, z: sh1Z, yaw: 0, w: 24, d: 18, h: 4.2, roof: 2.4 });
      smoke.push({ x: sh1X, y: sh1Y + 7, z: sh1Z });

      const sh2X = place.x + 29;
      const sh2Z = place.z + 62;
      const sh2Y = groundHeight(sh2X, sh2Z);
      masses.push({ x: sh2X, y: sh2Y, z: sh2Z, yaw: 0, w: 24, d: 18, h: 4.2, roof: 2.4 });

      const qX = place.x + 178;
      const qZ = place.z;
      const qY = groundHeight(qX, qZ);
      masses.push({ x: qX, y: qY, z: qZ, yaw: 0, w: 200, d: 7, h: 3.0, roof: 0 });

      const qhX = place.x + 272;
      const qhZ = place.z;
      const qhY = groundHeight(qhX, qhZ);
      masses.push({ x: qhX, y: qhY, z: qhZ, yaw: 0, w: 12, d: 44, h: 3.0, roof: 0 });
      lights.push({ x: qhX, y: qhY + 4, z: qhZ });

      const m1X = place.x + 276;
      const m1Z = place.z - 12;
      const m1Y = groundHeight(m1X, m1Z);
      masses.push({ x: m1X, y: m1Y, z: m1Z, yaw: 0, w: 1.0, d: 1.0, h: 16.0, roof: 0 });
      lights.push({ x: m1X, y: m1Y + 16.2, z: m1Z });

      const m2X = place.x + 276;
      const m2Z = place.z + 12;
      const m2Y = groundHeight(m2X, m2Z);
      masses.push({ x: m2X, y: m2Y, z: m2Z, yaw: 0, w: 1.0, d: 1.0, h: 16.0, roof: 0 });
      lights.push({ x: m2X, y: m2Y + 16.2, z: m2Z });

      smoke.push({ x: place.x + 22, y: place.height + 6, z: place.z - 21 });
    } else if (place.industry === 'forestry') {
      const shX = place.x - 20;
      const shZ = place.z + 58;
      const shY = groundHeight(shX, shZ);
      masses.push({ x: shX, y: shY, z: shZ, yaw: 0, w: 24, d: 14, h: 4.0, roof: 2.2 });
      smoke.push({ x: shX, y: shY + 6.5, z: shZ });
      smoke.push({ x: place.x + 22, y: place.height + 6, z: place.z - 21 });
    } else if (place.industry === 'farming') {
      const g1X = place.x - 37;
      const g1Z = place.z + 63;
      const g1Y = groundHeight(g1X, g1Z);
      masses.push({ x: g1X, y: g1Y, z: g1Z, yaw: 0, w: 22, d: 16, h: 4.0, roof: 2.2 });
      smoke.push({ x: g1X, y: g1Y + 6.5, z: g1Z });

      const g2X = place.x + 36;
      const g2Z = place.z + 63;
      const g2Y = groundHeight(g2X, g2Z);
      masses.push({ x: g2X, y: g2Y, z: g2Z, yaw: 0, w: 22, d: 16, h: 4.0, roof: 2.2 });
      smoke.push({ x: place.x + 22, y: place.height + 6, z: place.z - 21 });
    } else if (place.industry === 'station') {
      const stX = place.x + 57;
      const stZ = place.z + 40;
      const stY = groundHeight(stX, stZ);
      masses.push({ x: stX, y: stY, z: stZ, yaw: 0, w: 20, d: 16, h: 4.2, roof: 2.2 });
      smoke.push({ x: stX, y: stY + 6.5, z: stZ });

      const tollX = place.x;
      const tollZ = place.z + 87;
      const tollY = groundHeight(tollX, tollZ);
      masses.push({ x: tollX, y: tollY, z: tollZ, yaw: 0, w: 14, d: 3.5, h: 4.2, roof: 0 });
      lights.push({ x: tollX, y: tollY + 3, z: tollZ });
      smoke.push({ x: place.x - 22, y: place.height + 6, z: place.z - 40 });
    }
  }

  return {
    id: place.id,
    name: place.name,
    anchor: { x: place.x, z: place.z },
    reach: place.contentReach,
    masses,
    lights,
    smoke,
  };
}

function deriveHamletSettlement(): FarSettlement {
  const group = ROCK_HOUSE_GROUPS.find(g => g.id === 'mine-hamlet')!;
  const hamletSites = ROCK_HOUSE_SITES.filter(s => s.group === 'mine-hamlet');
  const masses: FarBuildingMass[] = [];
  const lights: Point3[] = [];
  const smoke: Point3[] = [];

  for (const s of hamletSites) {
    const gh = groundHeight(s.x, s.z);
    const foundation = Math.max(0, s.sill - gh);
    const h = 5.5 + foundation;
    const roof = (s.d / 2) * Math.tan(0.5);
    masses.push({ x: s.x, y: gh, z: s.z, yaw: s.yaw, w: s.w, d: s.d, h, roof });
    const dx = (s.d / 2 + 0.4) * Math.sin(s.yaw);
    const dz = (s.d / 2 + 0.4) * Math.cos(s.yaw);
    lights.push({ x: s.x + dx, y: s.sill + 1.5, z: s.z + dz });
    lights.push({ x: s.x - dx, y: s.sill + 1.5, z: s.z - dz });
  }

  if (hamletSites.length >= 6) {
    const s0 = hamletSites[0]!;
    const s5 = hamletSites[5]!;
    smoke.push({ x: s0.x, y: s0.sill + 6.5, z: s0.z });
    smoke.push({ x: s5.x, y: s5.sill + 6.5, z: s5.z });
  }

  return {
    id: 'mine-hamlet',
    name: 'Mine road hamlet',
    anchor: { x: group.x, z: group.z },
    reach: group.reach,
    masses,
    lights,
    smoke,
  };
}

function deriveSindrSettlement(): FarSettlement {
  const sindrPin = SETTLEMENTS.find(s => s.name === 'Sindr')!;
  const masses: FarBuildingMass[] = [];
  const lights: Point3[] = [];
  const smoke: Point3[] = [];

  const anchor = (id: string) => {
    const a = SINDR_ANCHORS.find(k => k.id === id);
    if (!a) throw new Error(`Sindr missing anchor ${id}`);
    return a;
  };

  const toGlobal = (lx: number, lz: number) => ({ x: lx + ORIGIN.x, z: lz + ORIGIN.z });

  // 1. Counting Houses
  for (const id of ['counting_house_w', 'counting_house_e'] as const) {
    const a = anchor(id);
    const g = toGlobal(a.x, a.z);
    const m = mass(g.x, g.z, a.yaw, 9.4, 9.4, 8.4, 2.8);
    masses.push(m);
    lights.push({ x: g.x + Math.sin(a.yaw) * 5.2, y: m.y + 3.2, z: g.z + Math.cos(a.yaw) * 5.2 });
    lights.push({ x: g.x - Math.sin(a.yaw) * 5.2, y: m.y + 3.2, z: g.z - Math.cos(a.yaw) * 5.2 });
    smoke.push({ x: g.x, y: m.y + 11.2, z: g.z });
  }

  // 2. Inn
  const inn = anchor('inn');
  const innG = toGlobal(inn.x, inn.z);
  const innMass = mass(innG.x, innG.z, inn.yaw, 12, 9, 6.5, 2.4);
  masses.push(innMass);
  lights.push({ x: innG.x + Math.sin(inn.yaw) * 5.0, y: innMass.y + 2.5, z: innG.z + Math.cos(inn.yaw) * 5.0 });
  lights.push({ x: innG.x - Math.sin(inn.yaw) * 5.0, y: innMass.y + 2.5, z: innG.z - Math.cos(inn.yaw) * 5.0 });
  smoke.push({ x: innG.x, y: innMass.y + 9.0, z: innG.z });

  // 3. Master's Hall
  const hall = anchor('masters_hall');
  const hallG = toGlobal(hall.x, hall.z);
  const hallMass = mass(hallG.x, hallG.z, hall.yaw, 22, 9, 5.8, 2.7);
  masses.push(hallMass);
  lights.push({ x: hallG.x - 6, y: hallMass.y + 2.5, z: hallG.z + 5.0 });
  lights.push({ x: hallG.x + 6, y: hallMass.y + 2.5, z: hallG.z + 5.0 });
  lights.push({ x: hallG.x, y: hallMass.y + 2.5, z: hallG.z - 5.0 });

  // 4. Brandr's Keep
  const keep = anchor('keep');
  const keepG = toGlobal(keep.x, keep.z);
  const keepMass = mass(keepG.x, keepG.z, keep.yaw, 16, 14, 18.0, 0);
  masses.push(keepMass);
  lights.push({ x: keepG.x, y: keepMass.y + 18.2, z: keepG.z + 7.5 });
  lights.push({ x: keepG.x, y: keepMass.y + 18.2, z: keepG.z - 7.5 });
  smoke.push({ x: keepG.x, y: keepMass.y + 18.5, z: keepG.z });

  // 5. Great Forge
  const forge = anchor('great_forge');
  const forgeG = toGlobal(forge.x, forge.z);
  const forgeMass = mass(forgeG.x, forgeG.z, forge.yaw, 24, 18, 7.0, 3.0);
  masses.push(forgeMass);
  smoke.push({ x: forgeG.x, y: forgeMass.y + 10.0, z: forgeG.z });
  lights.push({ x: forgeG.x, y: forgeMass.y + 2.5, z: forgeG.z + 9.5 });
  lights.push({ x: forgeG.x, y: forgeMass.y + 2.5, z: forgeG.z - 9.5 });

  // 6. Raid Hall
  const raid = anchor('raid_hall');
  const raidG = toGlobal(raid.x, raid.z);
  const raidMass = mass(raidG.x, raidG.z, raid.yaw, 18, 12, 6.0, 2.5);
  masses.push(raidMass);
  lights.push({ x: raidG.x, y: raidMass.y + 2.5, z: raidG.z + 6.5 });
  lights.push({ x: raidG.x, y: raidMass.y + 2.5, z: raidG.z - 6.5 });

  // 7. Market Anvil smoke
  const anvil = anchor('counter_anvil');
  const anvilG = toGlobal(anvil.x, anvil.z);
  smoke.push({ x: anvilG.x, y: groundHeight(anvilG.x, anvilG.z) + 7.5, z: anvilG.z });

  // 8. Lord's Gate Walls
  const w1G = toGlobal(110.5, -99);
  masses.push(mass(w1G.x, w1G.z, 0, 24, 1.2, 3.0, 0));
  const w2G = toGlobal(139.5, -99);
  masses.push(mass(w2G.x, w2G.z, 0, 24, 1.2, 3.0, 0));

  // 9. Noble and Upper Town Houses
  const nobleLocs = [
    { lx: 115.7, lz: -91.9, yaw: Math.PI / 2, w: 10.4, d: 8, h: 5.8, roof: 2.2 },
    { lx: 134.3, lz: -91.9, yaw: -Math.PI / 2, w: 10.4, d: 8, h: 5.8, roof: 2.2 },
    { lx: 104.5, lz: -119, yaw: Math.PI / 2, w: 12, d: 7.5, h: 5.8, roof: 2.2 },
    { lx: 145.5, lz: -119, yaw: -Math.PI / 2, w: 12, d: 7.5, h: 5.8, roof: 2.2 },
    { lx: 115.7, lz: -77, yaw: Math.PI / 2, w: 9.0, d: 7.0, h: 5.5, roof: 2.2 },
    { lx: 134.3, lz: -77, yaw: -Math.PI / 2, w: 9.0, d: 7.0, h: 5.5, roof: 2.2 },
  ];
  for (const nl of nobleLocs) {
    const g = toGlobal(nl.lx, nl.lz);
    const m = mass(g.x, g.z, nl.yaw, nl.w, nl.d, nl.h, nl.roof);
    masses.push(m);
    const dx = (nl.d / 2 + 0.4) * Math.sin(nl.yaw);
    const dz = (nl.d / 2 + 0.4) * Math.cos(nl.yaw);
    lights.push({ x: g.x + dx, y: m.y + 2.0, z: g.z + dz });
    lights.push({ x: g.x - dx, y: m.y + 2.0, z: g.z - dz });
  }

  // 10. Cinder Row Houses
  const rowLocs = [
    { lx: 68, lz: -12, yaw: 0, w: 8.0, d: 7.5 },
    { lx: 68, lz: 12, yaw: Math.PI, w: 8.0, d: 7.5 },
    { lx: 160, lz: -12, yaw: 0, w: 8.5, d: 7.5 },
    { lx: 180, lz: -12, yaw: 0, w: 8.5, d: 7.5 },
    { lx: 200, lz: -12, yaw: 0, w: 8.5, d: 7.5 },
    { lx: 160, lz: 12, yaw: Math.PI, w: 8.5, d: 7.5 },
    { lx: 205, lz: 12, yaw: Math.PI, w: 8.5, d: 7.5 },
  ];
  for (const rl of rowLocs) {
    const g = toGlobal(rl.lx, rl.lz);
    const m = mass(g.x, g.z, rl.yaw, rl.w, rl.d, 5.5, 2.2);
    masses.push(m);
    const dx = (rl.d / 2 + 0.4) * Math.sin(rl.yaw);
    const dz = (rl.d / 2 + 0.4) * Math.cos(rl.yaw);
    lights.push({ x: g.x + dx, y: m.y + 2.0, z: g.z + dz });
    lights.push({ x: g.x - dx, y: m.y + 2.0, z: g.z - dz });
  }

  // 11. Market Slice Shells
  for (const s of MARKET_SLICE.shells) {
    const cx = (s.x0 + s.x1) / 2 + ORIGIN.x;
    const cz = (s.z0 + s.z1) / 2 + ORIGIN.z;
    const cw = s.x1 - s.x0;
    const cd = s.z1 - s.z0;
    const yaw = s.face === 'north' ? Math.PI : 0;
    const m = mass(cx, cz, yaw, cw, cd, 5.5, 2.2);
    masses.push(m);
    const dz = (cd / 2 + 0.4) * (s.face === 'north' ? -1 : 1);
    lights.push({ x: cx, y: m.y + 2.0, z: cz + dz });
  }

  return {
    id: 'ignis:settlement:sindr',
    name: 'Sindr',
    anchor: { x: sindrPin.x, z: sindrPin.z },
    reach: sindrPin.radius,
    masses,
    lights,
    smoke,
  };
}

export const FAR_SETTLEMENTS: readonly FarSettlement[] = [
  deriveSindrSettlement(),
  ...SETTLEMENT_PRECINCTS.map(derivePrecinctSettlement),
  deriveHamletSettlement(),
];

const FAR_MAP = new Map<string, FarSettlement>();
for (const s of FAR_SETTLEMENTS) {
  FAR_MAP.set(s.id, s);
  const shortId = s.id.replace(/^ignis:(settlement|rockhouse):/, '');
  FAR_MAP.set(shortId, s);
}

export function farSettlement(id: string): FarSettlement | undefined {
  if (FAR_MAP.has(id)) return FAR_MAP.get(id);
  const shortId = id.replace(/^ignis:(settlement|rockhouse):/, '');
  return FAR_MAP.get(shortId);
}
