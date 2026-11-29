import type { DepthPackBundle } from './depthTypes.ts';

/**
 * Deterministic authored-style synthetic depth pack for unit tests, visual
 * regression, and opt-in on-device Tier 2 verification (explicitly flagged
 * with `isTestFixture: true` so it is never confused with a game-specific pack).
 *
 * Layout (row 0 = top of frame, row height-1 = bottom of frame):
 * - Depth (`R` 0=near, 255=far):
 *     - Far horizon/backdrop (`y < 0.25`): 0.88
 *     - Midground stepped ground (`0.25 <= y <= 0.78`): 0.38..0.62 (center subject at 0.45)
 *     - Near left/right foreground pillars (`y > 0.55 && (x < 0.20 || x > 0.80)`): 0.10
 *       (Demonstrates 2D X/Y depth separation rather than a vertical screen-Y ramp.)
 * - Mask (`R`=UI protect, `G`=Sprite protect):
 *     - Bottom dialogue/HUD bar (`y >= 0.84`, `0.04 <= x <= 0.96`): R=255 (100% sharp & unfogged)
 *     - Center player sprite region (`|x-0.5| < 0.07 && |y-0.50| < 0.10`): G=255 (sprite sharp)
 * - Normal (`RGB` tangent-space):
 *     - Subtle 8x8 tile bevel normals around flat `(128, 128, 255)`
 */
export function createSyntheticDepthPack(
  width = 240,
  height = 160,
  id = 'builtin-test-fixture'
): DepthPackBundle {
  const w = Math.max(8, Math.floor(width));
  const h = Math.max(8, Math.floor(height));
  const total = w * h * 4;
  const depth = new Uint8Array(total);
  const mask = new Uint8Array(total);
  const normal = new Uint8Array(total);

  for (let y = 0; y < h; y++) {
    const ny = y / Math.max(h - 1, 1);
    for (let x = 0; x < w; x++) {
      const nx = x / Math.max(w - 1, 1);
      const idx = (y * w + x) * 4;

      // 1. Depth value [0..1]
      let d = 0.5;
      if (ny < 0.25) {
        d = 0.88;
      } else {
        d = 0.62 - ((ny - 0.25) / 0.75) * 0.24;
      }
      // Near foreground framing columns on left & right (proves X-varying depth)
      if (ny > 0.52 && (nx < 0.2 || nx > 0.8)) {
        d = 0.1;
      }
      // Central character focal plane
      if (Math.abs(nx - 0.5) < 0.08 && Math.abs(ny - 0.5) < 0.11) {
        d = 0.45;
      }

      const dByte = Math.max(0, Math.min(255, Math.round(d * 255)));
      depth[idx] = dByte;
      depth[idx + 1] = dByte;
      depth[idx + 2] = dByte;
      depth[idx + 3] = 255;

      // 2. Protection masks (R = UI/text, G = character sprite)
      const isUi = ny >= 0.84 && nx >= 0.04 && nx <= 0.96;
      const isSprite = Math.abs(nx - 0.5) < 0.07 && Math.abs(ny - 0.5) < 0.1;
      mask[idx] = isUi ? 255 : 0;
      mask[idx + 1] = isSprite ? 255 : 0;
      mask[idx + 2] = d < 0.25 ? 255 : d > 0.75 ? 64 : 128;
      mask[idx + 3] = 255;

      // 3. Tile bevel tangent-space normal map
      const tx = x % 8;
      const ty = y % 8;
      let vx = 0;
      let vy = 0;
      if (!isUi) {
        if (tx === 0) vx = -0.35;
        else if (tx === 7) vx = 0.35;
        if (ty === 0) vy = 0.35;
        else if (ty === 7) vy = -0.35;
      }
      const vz = Math.sqrt(Math.max(0.01, 1 - vx * vx - vy * vy));
      normal[idx] = Math.round((vx * 0.5 + 0.5) * 255);
      normal[idx + 1] = Math.round((vy * 0.5 + 0.5) * 255);
      normal[idx + 2] = Math.round((vz * 0.5 + 0.5) * 255);
      normal[idx + 3] = 255;
    }
  }

  return {
    id,
    version: '1.0.0',
    depthMap: { width: w, height: h, data: depth },
    maskMap: { width: w, height: h, data: mask },
    normalMap: { width: w, height: h, data: normal },
    constraints: {
      maxDof: 0.45,
      maxFog: 0.5,
      maxParallax: 0.025,
      maxLight: 0.5,
      blurSprites: false,
    },
    isTestFixture: true,
  };
}

/**
 * OFFLINE AUTHORING TOOL ONLY — NEVER CALL IN REAL-TIME GAMEPLAY LOOP.
 * Generates a rough draft RGBA8 depth buffer from a static screenshot's local
 * contrast & luminance to seed manual profile authoring in external editors.
 */
export function estimateDraftDepthMapOffline(
  rgbaBytes: Uint8Array,
  width: number,
  height: number
): Uint8Array {
  const expected = width * height * 4;
  if (width < 8 || height < 8 || rgbaBytes.byteLength !== expected) {
    throw new Error('estimateDraftDepthMapOffline: invalid source dimensions or byte length');
  }
  const out = new Uint8Array(expected);
  const lumaAt = (x: number, y: number): number => {
    const cx = Math.max(0, Math.min(width - 1, x));
    const cy = Math.max(0, Math.min(height - 1, y));
    const i = (cy * width + cx) * 4;
    return (0.2126 * rgbaBytes[i] + 0.7152 * rgbaBytes[i + 1] + 0.0722 * rgbaBytes[i + 2]) / 255;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = lumaAt(x, y);
      const gx = Math.abs(lumaAt(x + 1, y) - lumaAt(x - 1, y));
      const gy = Math.abs(lumaAt(x, y + 1) - lumaAt(x, y - 1));
      const edge = Math.min(1, (gx + gy) * 1.5);
      // Higher local edge density pulls draft slightly closer; smooth areas sit further
      const draftDepth = Math.max(0, Math.min(1, 0.72 - edge * 0.42 + c * 0.1));
      const b = Math.round(draftDepth * 255);
      const idx = (y * width + x) * 4;
      out[idx] = b;
      out[idx + 1] = b;
      out[idx + 2] = b;
      out[idx + 3] = 255;
    }
  }
  return out;
}
