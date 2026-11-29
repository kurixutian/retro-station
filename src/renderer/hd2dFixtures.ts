import type { Hd2dScenePackBundle } from './hd2dTypes.ts';
import { HD2D_MESH_FLOATS_PER_VERTEX } from './hd2dTypes.ts';

/**
 * Builds the 64x64 pixel-art material atlas (RGBA8, sampled with gl.NEAREST):
 * Quadrant (0,0)-(31,31): Moss-trimmed courtyard flagstones
 * Quadrant (32,0)-(63,31): Carved sandstone sanctuary masonry
 * Quadrant (0,32)-(31,63): Dark cedar timber beams & planks
 * Quadrant (32,32)-(47,63): Shimmering courtyard water tiles
 * Quadrant (48,32)-(63,63): Emissive warm amber lantern / window glass
 */
function buildCourtyardMaterialAtlas(): { width: number; height: number; data: Uint8Array } {
  const w = 64;
  const h = 64;
  const data = new Uint8Array(w * h * 4);

  const setPx = (x: number, y: number, r: number, g: number, b: number) => {
    const idx = (y * w + x) * 4;
    data[idx] = r;
    data[idx + 1] = g;
    data[idx + 2] = b;
    data[idx + 3] = 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const hash = ((x * 37 + y * 91) ^ (x * 13)) & 15;
      if (y < 32 && x < 32) {
        // Courtyard stone tiles + moss mortar
        const mortar = x % 8 === 0 || y % 8 === 0;
        const moss = mortar && ((x + y) % 3 === 0);
        if (moss) {
          setPx(x, y, 64 + hash, 108 + hash, 68 + (hash >> 1));
        } else if (mortar) {
          setPx(x, y, 76, 82, 86);
        } else {
          const v = 128 + (hash - 7) * 2;
          setPx(x, y, v, v + 3, v + 6);
        }
      } else if (y < 32 && x >= 32) {
        // Carved sandstone masonry
        const row = Math.floor(y / 8);
        const mortY = y % 8 === 0;
        const mortX = (x + (row % 2) * 8) % 16 === 0;
        if (mortY || mortX) {
          setPx(x, y, 102, 92, 78);
        } else {
          const v = 176 + (hash - 7) * 2;
          setPx(x, y, v, v - 12, v - 28);
        }
      } else if (y >= 32 && x < 32) {
        // Cedar timber planks
        const seam = x % 8 === 0;
        const grain = ((y + x * 3) % 7 === 0) ? -10 : 0;
        if (seam) {
          setPx(x, y, 58, 38, 24);
        } else {
          setPx(x, y, 108 + grain + (hash >> 1), 72 + grain, 44 + (grain >> 1));
        }
      } else if (y >= 32 && x < 48) {
        // Courtyard water basin
        const ripple = (x + y) % 9 === 0 || (x - y + 64) % 11 === 0;
        if (ripple) {
          setPx(x, y, 130, 206, 232);
        } else {
          setPx(x, y, 52 + (hash >> 1), 132 + hash, 174 + hash);
        }
      } else {
        // Warm glowing amber lantern / sanctuary window
        const frame = x === 48 || x === 63 || y === 32 || y === 63;
        if (frame) {
          setPx(x, y, 54, 42, 34);
        } else {
          setPx(x, y, 255, 214 - (hash >> 1), 124);
        }
      }
    }
  }

  return { width: w, height: h, data };
}

/**
 * Builds a 64x32 pixel-art sprite atlas with crisp alpha cutouts (alpha=0 or 255):
 * - [0..15, 0..31] & [16..31, 0..31]: 2-frame animated traveler sprite (16x32 each)
 * - [32..47, 0..31]: Courtyard pine/cypress tree sprite (16x32)
 * - [48..63, 0..31]: Sanctuary scholar NPC sprite (16x32)
 */
function buildCourtyardSpriteAtlas(): { width: number; height: number; data: Uint8Array } {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4); // Initialized to transparent [0,0,0,0]

  const put = (x: number, y: number, r: number, g: number, b: number) => {
    if (x < 0 || x >= w || y < 0 || y >= h) return;
    const i = (y * w + x) * 4;
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
    data[i + 3] = 255;
  };

  const drawCharacter = (ox: number, bobY: number, cloakR: number, cloakG: number, cloakB: number) => {
    // Boots (bottom y = 0..3 in texture space -> bottom of upright quad)
    for (let y = 0; y < 4; y++) {
      for (let x = 5; x <= 7; x++) put(ox + x, y, 54, 38, 28);
      for (let x = 9; x <= 11; x++) put(ox + x, y, 54, 38, 28);
    }
    // Tunic & Cloak (y = 4..15)
    for (let y = 4; y <= 15; y++) {
      const half = y < 10 ? 5 : 4;
      for (let x = 8 - half; x <= 8 + half; x++) {
        const edge = x === 8 - half || x === 8 + half || y === 4;
        if (edge) put(ox + x, y + bobY, 28, 32, 42);
        else put(ox + x, y + bobY, cloakR, cloakG, cloakB);
      }
    }
    // Scarf
    for (let x = 5; x <= 11; x++) put(ox + x, 15 + bobY, 232, 188, 72);
    // Head & Hair (y = 16..24)
    for (let y = 16; y <= 23; y++) {
      for (let x = 5; x <= 11; x++) {
        const outline = x === 5 || x === 11 || y === 23;
        if (outline) put(ox + x, y + bobY, 34, 28, 26);
        else if (y >= 20) put(ox + x, y + bobY, 92, 64, 48);
        else put(ox + x, y + bobY, 244, 206, 174);
      }
    }
    // Crisp pixel eyes
    put(ox + 6, 18 + bobY, 24, 28, 36);
    put(ox + 10, 18 + bobY, 24, 28, 36);
  };

  // Frame 0 & Frame 1 traveler (emerald cloak)
  drawCharacter(0, 0, 46, 148, 106);
  drawCharacter(16, 1, 46, 148, 106);

  // Courtyard Cypress Tree at ox = 32
  for (let y = 0; y < 7; y++) {
    for (let x = 6; x <= 9; x++) {
      put(32 + x, y, x === 6 || x === 9 ? 52 : 96, 58, 36);
    }
  }
  for (let y = 6; y < 30; y++) {
    const t = (y - 6) / 24;
    const rad = Math.max(1, Math.round((1 - t * 0.78) * 6.5));
    for (let x = 8 - rad; x <= 8 + rad; x++) {
      const border = x === 8 - rad || x === 8 + rad || y === 29;
      const hi = x < 8 && y % 3 !== 0;
      if (border) put(32 + x, y, 26, 56, 38);
      else if (hi) put(32 + x, y, 78, 154, 88);
      else put(32 + x, y, 48, 112, 64);
    }
  }

  // Sanctuary Scholar NPC at ox = 48 (crimson/royal robe)
  drawCharacter(48, 0, 168, 66, 78);

  return { width: w, height: h, data };
}

interface MeshBuilder {
  verts: number[];
  indices: number[];
}

function pushQuad(
  mb: MeshBuilder,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  n: [number, number, number],
  uvRect: [number, number, number, number],
  color: [number, number, number] = [1, 1, 1],
  surfaceFlag = 0
) {
  const base = mb.verts.length / HD2D_MESH_FLOATS_PER_VERTEX;
  const [u0, v0, u1, v1] = uvRect;
  const pts: Array<[[number, number, number], [number, number]]> = [
    [p0, [u0, v0]],
    [p1, [u1, v0]],
    [p2, [u0, v1]],
    [p3, [u1, v1]],
  ];
  for (const [p, uv] of pts) {
    mb.verts.push(
      p[0], p[1], p[2],
      n[0], n[1], n[2],
      uv[0], uv[1],
      color[0], color[1], color[2],
      surfaceFlag
    );
  }
  mb.indices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);
}

function pushBox(
  mb: MeshBuilder,
  cx: number,
  yMin: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  uvRect: [number, number, number, number],
  color: [number, number, number] = [1, 1, 1],
  surfaceFlag = 0
) {
  const x0 = cx - sx * 0.5;
  const x1 = cx + sx * 0.5;
  const y0 = yMin;
  const y1 = yMin + sy;
  const z0 = cz - sz * 0.5;
  const z1 = cz + sz * 0.5;

  // Front (+Z)
  pushQuad(mb, [x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, 1], uvRect, color, surfaceFlag);
  // Back (-Z)
  pushQuad(mb, [x1, y0, z0], [x0, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, -1], uvRect, color, surfaceFlag);
  // Top (+Y)
  pushQuad(mb, [x0, y1, z1], [x1, y1, z1], [x0, y1, z0], [x1, y1, z0], [0, 1, 0], uvRect, color, surfaceFlag);
  // Left (-X)
  pushQuad(mb, [x0, y0, z0], [x0, y0, z1], [x0, y1, z0], [x0, y1, z1], [-1, 0, 0], uvRect, color, surfaceFlag);
  // Right (+X)
  pushQuad(mb, [x1, y0, z1], [x1, y0, z0], [x1, y1, z1], [x1, y1, z0], [1, 0, 0], uvRect, color, surfaceFlag);
}

/**
 * Builds the Phase 5 Vertical-Slice HD-2D Scene Pack ("verdant-courtyard-slice").
 * Contains real 3D sanctuary courtyard geometry, shadow-casting colonnade pillars & beams,
 * water basins, lantern point lights, animated 2D pixel-art sprite billboards, and an
 * upright gameplay stage plane for the live emulator frame.
 */
export function createVerdantCourtyardScenePack(
  id = 'verdant-courtyard-slice',
  stageAspect = 1.5
): Hd2dScenePackBundle {
  const mb: MeshBuilder = { verts: [], indices: [] };

  // Atlas UV sub-rectangles (inset by half-texel to avoid atlas bleed)
  const uvFloor: [number, number, number, number] = [0.008, 0.008, 0.492, 0.492];
  const uvStone: [number, number, number, number] = [0.508, 0.008, 0.992, 0.492];
  const uvWood: [number, number, number, number] = [0.008, 0.508, 0.492, 0.992];
  const uvWater: [number, number, number, number] = [0.508, 0.508, 0.742, 0.992];
  const uvGlow: [number, number, number, number] = [0.758, 0.508, 0.992, 0.992];

  // 1. Courtyard tiled floor (tiled 4x4 grid so UVs stay crisp pixel-art)
  const tileSpan = 3.0;
  for (let gz = -2; gz < 2; gz++) {
    for (let gx = -2; gx < 2; gx++) {
      const x0 = gx * tileSpan;
      const x1 = (gx + 1) * tileSpan;
      const z0 = gz * tileSpan;
      const z1 = (gz + 1) * tileSpan;
      const outer = gx === -2 || gx === 1 || gz === -2 || gz === 1;
      const tint: [number, number, number] = outer ? [0.82, 0.92, 0.80] : [1.0, 1.0, 1.0];
      pushQuad(mb, [x0, 0, z1], [x1, 0, z1], [x0, 0, z0], [x1, 0, z0], [0, 1, 0], uvFloor, tint, 0);
    }
  }

  // 2. Raised Sanctuary Back Terrace, Steps & Glowing Windows
  pushBox(mb, 0, 0, -3.1, 8.8, 0.42, 2.2, uvStone, [0.96, 0.95, 0.92]);
  pushBox(mb, 0, 0, -1.75, 3.6, 0.21, 0.55, uvStone, [1.0, 0.98, 0.95]);
  pushBox(mb, 0, 0.42, -3.75, 8.4, 2.65, 0.75, uvStone, [0.94, 0.92, 0.88]);
  // Timber cornice beam along back sanctuary wall
  pushBox(mb, 0, 3.07, -3.65, 8.8, 0.26, 0.95, uvWood);
  // Warm sanctuary stained-glass alcoves
  pushBox(mb, -2.55, 1.35, -3.36, 0.85, 1.15, 0.08, uvGlow, [1, 1, 1], 1.0);
  pushBox(mb, 2.55, 1.35, -3.36, 0.85, 1.15, 0.08, uvGlow, [1, 1, 1], 1.0);

  // 3. Carved Plinth & Timber Frame backing the live gameplay stage
  const clampedAspect = Math.max(1.05, Math.min(1.8, stageAspect));
  const stageH = 2.68;
  const stageW = Number((stageH * clampedAspect).toFixed(3));
  pushBox(mb, 0, 0, -0.35, stageW + 0.5, 0.28, 0.65, uvStone);
  pushBox(mb, 0, 0.28 + stageH, -0.35, stageW + 0.56, 0.2, 0.44, uvWood);

  // 4. Shadow-Casting Colonnade Pillars (2 midground + 2 foreground for real Z-buffer occlusion!)
  const pillarCoords: Array<[number, number, number]> = [
    [-3.05, -1.55, 2.85],
    [3.05, -1.55, 2.85],
    [-3.55, 1.85, 2.75],
    [3.55, 1.85, 2.75],
  ];
  for (const [px, pz, ph] of pillarCoords) {
    pushBox(mb, px, 0, pz, 0.62, 0.28, 0.62, uvStone, [0.92, 0.9, 0.88]);
    pushBox(mb, px, 0.28, pz, 0.44, ph, 0.44, uvStone, [1.0, 0.98, 0.94]);
    pushBox(mb, px, 0.28 + ph, pz, 0.64, 0.22, 0.64, uvWood);
  }
  // Overhead side pergola beams casting crisp diagonal slatted shadows onto the floor
  pushBox(mb, -3.3, 3.05, 0.15, 0.34, 0.22, 4.1, uvWood);
  pushBox(mb, 3.3, 3.05, 0.15, 0.34, 0.22, 4.1, uvWood);

  // 5. Shimmering Courtyard Water Basins (surfaceFlag = 0.5 triggers shader water ripple + specular)
  for (const wx of [-3.15, 3.15]) {
    pushBox(mb, wx, 0, 0.2, 1.15, 0.16, 1.85, uvStone, [0.9, 0.92, 0.94]);
    pushQuad(
      mb,
      [wx - 0.46, 0.17, 1.0],
      [wx + 0.46, 0.17, 1.0],
      [wx - 0.46, 0.17, -0.6],
      [wx + 0.46, 0.17, -0.6],
      [0, 1, 0],
      uvWater,
      [1, 1, 1],
      0.5
    );
  }

  // 6. Courtyard Stone Lanterns (emissive warm core + point light anchors)
  for (const lx of [-2.45, 2.45]) {
    pushBox(mb, lx, 0, 1.35, 0.36, 0.62, 0.36, uvStone);
    pushBox(mb, lx, 0.62, 1.35, 0.28, 0.32, 0.28, uvGlow, [1, 1, 1], 1.0);
    pushBox(mb, lx, 0.94, 1.35, 0.46, 0.14, 0.46, uvWood);
  }

  const materialAtlas = buildCourtyardMaterialAtlas();
  const spriteAtlas = buildCourtyardSpriteAtlas();

  return {
    id,
    version: '1.0.0',
    sceneId: 'verdant-courtyard-01',
    sceneLabel: 'Verdant Courtyard (Vertical Slice)',
    isVerticalSlice: true,
    camera: {
      fovDeg: 38,
      position: [0, 3.35, 6.65],
      target: [0, 1.48, -0.35],
      near: 0.35,
      far: 32.0,
      maxSway: [0.72, 0.28],
    },
    lighting: {
      ambientColor: [0.76, 0.84, 0.98],
      ambientIntensity: 0.44,
      sunDirection: [-0.52, 0.74, 0.42],
      sunColor: [1.0, 0.94, 0.82],
      sunIntensity: 0.95,
      castShadows: true,
      shadowOrthoHalfExtent: 6.2,
      pointLights: [
        {
          position: [-2.45, 0.95, 1.35],
          color: [1.0, 0.72, 0.34],
          intensity: 1.05,
          radius: 4.2,
        },
        {
          position: [2.45, 0.95, 1.35],
          color: [1.0, 0.72, 0.34],
          intensity: 1.05,
          radius: 4.2,
        },
      ],
    },
    mesh: {
      vertices: new Float32Array(mb.verts),
      indices: new Uint16Array(mb.indices),
      castShadow: true,
    },
    materialAtlas,
    spriteAtlas,
    sprites: [
      {
        id: 'live-emulator-stage',
        role: 'emulator-stage',
        anchor: [0, 0.28, -0.32],
        size: [stageW, stageH],
        uvRect: [0, 0, 1, 1],
        frameCount: 1,
        fps: 0,
        castShadow: true,
        cameraFacing: false,
      },
      {
        id: 'courtyard-traveler',
        role: 'world-sprite',
        anchor: [-1.85, 0.0, 1.72],
        size: [0.68, 1.32],
        uvRect: [0.0, 0.0, 0.25, 1.0],
        frameCount: 2,
        fps: 2.5,
        castShadow: true,
        cameraFacing: true,
      },
      {
        id: 'sanctuary-scholar',
        role: 'world-sprite',
        anchor: [1.85, 0.0, 1.72],
        size: [0.68, 1.32],
        uvRect: [0.75, 0.0, 0.25, 1.0],
        frameCount: 1,
        fps: 0,
        castShadow: true,
        cameraFacing: true,
      },
      {
        id: 'cypress-left',
        role: 'world-sprite',
        anchor: [-4.15, 0.0, -0.65],
        size: [1.1, 2.25],
        uvRect: [0.5, 0.0, 0.25, 1.0],
        frameCount: 1,
        fps: 0,
        castShadow: true,
        cameraFacing: true,
      },
      {
        id: 'cypress-right',
        role: 'world-sprite',
        anchor: [4.15, 0.0, -0.65],
        size: [1.1, 2.25],
        uvRect: [0.5, 0.0, 0.25, 1.0],
        frameCount: 1,
        fps: 0,
        castShadow: true,
        cameraFacing: true,
      },
    ],
  };
}
