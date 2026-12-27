import type { RgbaAssetBuffer } from './depthTypes.ts';
import { HARD_MAX_DEPTH_ASSET_DIM, MIN_DEPTH_ASSET_DIM } from './depthTypes.ts';

export const MAX_HD2D_VERTICES = 32768;
export const MAX_HD2D_TRIANGLES = 16384;
export const MAX_HD2D_SPRITES = 128;
export const MAX_HD2D_POINT_LIGHTS = 4;

/**
 * Phase 5 Task 1: Proof-of-concept renderer architecture evaluation & decision record.
 */
export const HD2D_RENDERER_DECISION = {
  selected: 'custom-webgl2' as const,
  evaluatedOptions: ['threejs-webgl2', 'custom-webgl2'] as const,
  bundleOverheadApproxKb: {
    'threejs-webgl2': 620,
    'custom-webgl2': 14,
  },
  rationale: [
    'vite-plugin-singlefile inline bundle stays compact without ~620 KB Three.js runtime overhead in <iframe srcDoc>.',
    'Direct gl.NEAREST pixel-art atlas control and single linear/sRGB pass contract with zero engine tone-mapping overrides.',
    'Shares existing WebGL2 context, live emulator frame texture, and deterministic GPU FBO/VBO disposal.',
  ],
};

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type PixelArtMaterialFilter = 'nearest' | 'sharp-bilinear';

export interface Tier3Config {
  /** Optional external/demo scene-pack override (false by default; Tier 3 runs full-screen Octopath Diorama) */
  useHd2dSliceFixture: boolean;
  /** 3D ground/world tilt angle in degrees (0..18, default 12) */
  dioramaTilt: number;
  /** Shallow miniature tilt-shift DoF blur strength at far/near edges (0..1, default 0.52) */
  dioramaDof: number;
  /** Warm golden-hour directional sunlight + deep cool shadow contrast (0..1.2, default 0.62) */
  sunWarmth: number;
  /** Luminous HD-2D bright-pass bloom strength (0..0.6, default 0.18) */
  octopathBloom: number;
  /** Subtle drifting 3D golden light motes / forest spores (0..1, default 0.48) */
  particles: number;
  /** Cinematic diorama lens corner vignette (0..0.65, default 0.34) */
  dioramaVignette: number;
  shadowQuality: ShadowQuality;
  ambientIntensity: number;
  sunIntensity: number;
  pointLightIntensity: number;
  hd2dFogStrength: number;
  fogColor: [number, number, number];
  cameraSway: number;
  pixelArtFilter: PixelArtMaterialFilter;
  /** Subtle environmental light/shadow modulation on external stage packs (0..0.45) */
  stageLightInfluence: number;
}

export const DEFAULT_TIER3_CONFIG: Tier3Config = {
  useHd2dSliceFixture: false,
  dioramaTilt: 12,
  dioramaDof: 0.52,
  sunWarmth: 0.62,
  octopathBloom: 0.18,
  particles: 0.48,
  dioramaVignette: 0.34,
  shadowQuality: 'medium',
  ambientIntensity: 0.44,
  sunIntensity: 0.95,
  pointLightIntensity: 0.85,
  hd2dFogStrength: 0.2,
  fogColor: [0.74, 0.83, 0.95],
  cameraSway: 0.45,
  pixelArtFilter: 'nearest',
  stageLightInfluence: 0.16,
};

export interface Hd2dCameraSpec {
  fovDeg: number;
  position: [number, number, number];
  target: [number, number, number];
  near: number;
  far: number;
  /** Max camera sway offset [x, y] in world units so movement never clips scene walls */
  maxSway?: [number, number];
}

export interface Hd2dPointLight {
  position: [number, number, number];
  color: [number, number, number];
  intensity: number;
  radius: number;
}

export interface Hd2dLightingSpec {
  ambientColor: [number, number, number];
  ambientIntensity: number;
  sunDirection: [number, number, number];
  sunColor: [number, number, number];
  sunIntensity: number;
  castShadows: boolean;
  shadowOrthoHalfExtent?: number;
  pointLights?: Hd2dPointLight[];
}

/**
 * Interleaved static 3D mesh data:
 * stride = 12 floats per vertex:
 *   [x, y, z,  nx, ny, nz,  u, v,  r, g, b,  surfaceFlag]
 * where `surfaceFlag`: 0 = standard matte/stone/wood, 0.5 = water shimmer, 1.0 = emissive lantern/window.
 */
export const HD2D_MESH_FLOATS_PER_VERTEX = 12;

export interface Hd2dMeshData {
  vertices: Float32Array | number[];
  indices: Uint16Array | number[];
  castShadow?: boolean;
}

export type Hd2dBillboardRole = 'emulator-stage' | 'world-sprite';

export interface Hd2dSpriteInstance {
  id: string;
  role: Hd2dBillboardRole;
  /** Bottom-center 3D world anchor [x, y, z] */
  anchor: [number, number, number];
  /** World width & height [w, h] */
  size: [number, number];
  /** Normalized UV rect [u0, v0, uWidth, vHeight] in spriteAtlas (ignored for emulator-stage) */
  uvRect?: [number, number, number, number];
  frameCount?: number;
  fps?: number;
  castShadow?: boolean;
  /** True = cylindrical camera-facing billboard around world Y; false = fixed Z-facing plane */
  cameraFacing?: boolean;
}

export interface Hd2dScenePackBundle {
  id: string;
  version: string;
  sceneId: string;
  sceneLabel: string;
  /** Explicit flag preventing UI from claiming full-game 3D coverage on a vertical slice */
  isVerticalSlice: boolean;
  camera: Hd2dCameraSpec;
  lighting: Hd2dLightingSpec;
  mesh: Hd2dMeshData;
  materialAtlas: RgbaAssetBuffer;
  spriteAtlas?: RgbaAssetBuffer | null;
  sprites: Hd2dSpriteInstance[];
}

export interface NormalizedHd2dScenePack {
  id: string;
  version: string;
  sceneId: string;
  sceneLabel: string;
  isVerticalSlice: boolean;
  camera: Required<Hd2dCameraSpec>;
  lighting: Required<Hd2dLightingSpec>;
  vertices: Float32Array;
  indices: Uint16Array;
  vertexCount: number;
  triangleCount: number;
  castShadow: boolean;
  atlasWidth: number;
  atlasHeight: number;
  atlasData: Uint8Array;
  spriteAtlasWidth: number;
  spriteAtlasHeight: number;
  spriteAtlasData: Uint8Array | null;
  sprites: Required<Hd2dSpriteInstance>[];
}

export interface Hd2dPackValidationResult {
  ok: boolean;
  normalized: NormalizedHd2dScenePack | null;
  error: string | null;
}

function clamp(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 10000) / 10000));
}

export function shadowQualityToResolution(quality: ShadowQuality): number {
  switch (quality) {
    case 'low':
      return 512;
    case 'medium':
      return 1024;
    case 'high':
      return 2048;
    case 'off':
    default:
      return 0;
  }
}

export function shadowQualityToIndex(quality: ShadowQuality): number {
  switch (quality) {
    case 'low':
      return 1;
    case 'medium':
      return 2;
    case 'high':
      return 3;
    case 'off':
    default:
      return 0;
  }
}

export function clampTier3Config(raw: Record<string, any> | null | undefined): Tier3Config {
  const src = raw && typeof raw === 'object' ? raw : {};
  const qRaw = src.shadowQuality;
  const shadowQuality: ShadowQuality =
    qRaw === 'off' || qRaw === 'low' || qRaw === 'medium' || qRaw === 'high'
      ? qRaw
      : DEFAULT_TIER3_CONFIG.shadowQuality;

  const filterRaw = src.pixelArtFilter;
  const pixelArtFilter: PixelArtMaterialFilter =
    filterRaw === 'sharp-bilinear' ? 'sharp-bilinear' : 'nearest';

  let fogColor = DEFAULT_TIER3_CONFIG.fogColor;
  if (Array.isArray(src.fogColor) && src.fogColor.length === 3) {
    fogColor = [
      clamp(src.fogColor[0], 0, 1, DEFAULT_TIER3_CONFIG.fogColor[0]),
      clamp(src.fogColor[1], 0, 1, DEFAULT_TIER3_CONFIG.fogColor[1]),
      clamp(src.fogColor[2], 0, 1, DEFAULT_TIER3_CONFIG.fogColor[2]),
    ];
  }

  return {
    useHd2dSliceFixture: Boolean(src.useHd2dSliceFixture),
    dioramaTilt: clamp(src.dioramaTilt, 0, 18, DEFAULT_TIER3_CONFIG.dioramaTilt),
    dioramaDof: clamp(src.dioramaDof, 0, 1.0, DEFAULT_TIER3_CONFIG.dioramaDof),
    sunWarmth: clamp(src.sunWarmth, 0, 1.2, DEFAULT_TIER3_CONFIG.sunWarmth),
    octopathBloom: clamp(src.octopathBloom, 0, 0.6, DEFAULT_TIER3_CONFIG.octopathBloom),
    particles: clamp(src.particles, 0, 1.0, DEFAULT_TIER3_CONFIG.particles),
    dioramaVignette: clamp(src.dioramaVignette, 0, 0.65, DEFAULT_TIER3_CONFIG.dioramaVignette),
    shadowQuality,
    ambientIntensity: clamp(src.ambientIntensity, 0.1, 1.0, DEFAULT_TIER3_CONFIG.ambientIntensity),
    sunIntensity: clamp(src.sunIntensity, 0, 1.6, DEFAULT_TIER3_CONFIG.sunIntensity),
    pointLightIntensity: clamp(
      src.pointLightIntensity,
      0,
      1.5,
      DEFAULT_TIER3_CONFIG.pointLightIntensity
    ),
    hd2dFogStrength: clamp(src.hd2dFogStrength, 0, 0.6, DEFAULT_TIER3_CONFIG.hd2dFogStrength),
    fogColor,
    cameraSway: clamp(src.cameraSway, 0, 1.0, DEFAULT_TIER3_CONFIG.cameraSway),
    pixelArtFilter,
    stageLightInfluence: clamp(
      src.stageLightInfluence,
      0,
      0.45,
      DEFAULT_TIER3_CONFIG.stageLightInfluence
    ),
  };
}

function toBytes(data: unknown): Uint8Array | null {
  if (data instanceof Uint8Array) return data;
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    const out = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) {
      const v = Number(data[i]);
      if (!Number.isFinite(v)) return null;
      out[i] = Math.max(0, Math.min(255, Math.floor(v)));
    }
    return out;
  }
  return null;
}

function validateRgba(
  asset: unknown,
  label: string,
  maxDim: number
): { ok: boolean; w: number; h: number; bytes: Uint8Array | null; error: string | null } {
  if (!asset || typeof asset !== 'object') {
    return { ok: false, w: 0, h: 0, bytes: null, error: `${label}: missing asset` };
  }
  const a = asset as Record<string, unknown>;
  const w = Number(a.width);
  const h = Number(a.height);
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(h) ||
    w < MIN_DEPTH_ASSET_DIM ||
    h < MIN_DEPTH_ASSET_DIM ||
    w > maxDim ||
    h > maxDim
  ) {
    return {
      ok: false,
      w: 0,
      h: 0,
      bytes: null,
      error: `${label}: invalid dimensions (${String(a.width)}x${String(a.height)}, allowed ${MIN_DEPTH_ASSET_DIM}..${maxDim})`,
    };
  }
  const bytes = toBytes(a.data);
  if (!bytes || bytes.byteLength !== w * h * 4) {
    return {
      ok: false,
      w: 0,
      h: 0,
      bytes: null,
      error: `${label}: RGBA8 byteLength mismatch (expected ${w * h * 4})`,
    };
  }
  return { ok: true, w, h, bytes, error: null };
}

function isVec3Finite(v: unknown): v is [number, number, number] {
  return (
    Array.isArray(v) &&
    v.length === 3 &&
    typeof v[0] === 'number' &&
    typeof v[1] === 'number' &&
    typeof v[2] === 'number' &&
    Number.isFinite(v[0]) &&
    Number.isFinite(v[1]) &&
    Number.isFinite(v[2])
  );
}

export function validateHd2dScenePack(
  bundle: unknown,
  maxTextureSize = HARD_MAX_DEPTH_ASSET_DIM
): Hd2dPackValidationResult {
  if (!bundle || typeof bundle !== 'object') {
    return { ok: false, normalized: null, error: 'HD-2D scene pack must be an object.' };
  }
  const raw = bundle as Record<string, any>;
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) {
    return { ok: false, normalized: null, error: 'HD-2D scene pack requires non-empty "id".' };
  }
  const version = typeof raw.version === 'string' && raw.version.trim() ? raw.version.trim() : '1.0.0';
  const sceneId = typeof raw.sceneId === 'string' && raw.sceneId.trim() ? raw.sceneId.trim() : 'default-scene';
  const sceneLabel =
    typeof raw.sceneLabel === 'string' && raw.sceneLabel.trim()
      ? raw.sceneLabel.trim()
      : `${id} (Scene Slice)`;

  // Validate camera
  if (!raw.camera || typeof raw.camera !== 'object') {
    return { ok: false, normalized: null, error: 'HD-2D scene pack missing "camera" specification.' };
  }
  const cam = raw.camera;
  if (!isVec3Finite(cam.position) || !isVec3Finite(cam.target)) {
    return { ok: false, normalized: null, error: 'Camera position and target must be finite [x,y,z] vectors.' };
  }
  const dx = cam.position[0] - cam.target[0];
  const dy = cam.position[1] - cam.target[1];
  const dz = cam.position[2] - cam.target[2];
  if (Math.hypot(dx, dy, dz) < 0.05) {
    return { ok: false, normalized: null, error: 'Camera position and target cannot be identical.' };
  }
  const fovDeg = clamp(cam.fovDeg, 15, 85, 38);
  const near = clamp(cam.near, 0.05, 10, 0.3);
  const far = clamp(cam.far, near + 1, 200, 40);
  if (near >= far) {
    return { ok: false, normalized: null, error: 'Camera near plane must be strictly less than far plane.' };
  }
  const maxSway: [number, number] =
    Array.isArray(cam.maxSway) && cam.maxSway.length === 2
      ? [clamp(cam.maxSway[0], 0, 2.5, 0.65), clamp(cam.maxSway[1], 0, 1.5, 0.3)]
      : [0.65, 0.3];

  // Validate lighting
  if (!raw.lighting || typeof raw.lighting !== 'object') {
    return { ok: false, normalized: null, error: 'HD-2D scene pack missing "lighting" specification.' };
  }
  const lt = raw.lighting;
  if (!isVec3Finite(lt.sunDirection)) {
    return { ok: false, normalized: null, error: 'Lighting sunDirection must be a finite [x,y,z] vector.' };
  }
  const sunLen = Math.hypot(lt.sunDirection[0], lt.sunDirection[1], lt.sunDirection[2]);
  if (sunLen < 1e-4) {
    return { ok: false, normalized: null, error: 'Lighting sunDirection cannot be zero length.' };
  }
  const pointLights: Hd2dPointLight[] = [];
  if (Array.isArray(lt.pointLights)) {
    for (const pl of lt.pointLights.slice(0, MAX_HD2D_POINT_LIGHTS)) {
      if (pl && typeof pl === 'object' && isVec3Finite(pl.position) && isVec3Finite(pl.color)) {
        pointLights.push({
          position: [pl.position[0], pl.position[1], pl.position[2]],
          color: [
            clamp(pl.color[0], 0, 2, 1),
            clamp(pl.color[1], 0, 2, 0.7),
            clamp(pl.color[2], 0, 2, 0.35),
          ],
          intensity: clamp(pl.intensity, 0, 4, 1.0),
          radius: clamp(pl.radius, 0.5, 30, 5.0),
        });
      }
    }
  }

  // Validate 3D mesh geometry
  if (!raw.mesh || typeof raw.mesh !== 'object') {
    return { ok: false, normalized: null, error: 'HD-2D scene pack missing "mesh" geometry.' };
  }
  const rawVerts = raw.mesh.vertices;
  const rawIdx = raw.mesh.indices;
  let vertices: Float32Array;
  if (rawVerts instanceof Float32Array) {
    vertices = rawVerts;
  } else if (Array.isArray(rawVerts)) {
    vertices = new Float32Array(rawVerts.length);
    for (let i = 0; i < rawVerts.length; i++) {
      const v = Number(rawVerts[i]);
      if (!Number.isFinite(v)) {
        return { ok: false, normalized: null, error: `Mesh vertex component at ${i} is non-finite.` };
      }
      vertices[i] = v;
    }
  } else {
    return { ok: false, normalized: null, error: 'Mesh vertices must be Float32Array or number[].' };
  }

  for (let i = 0; i < vertices.length; i++) {
    if (!Number.isFinite(vertices[i])) {
      return { ok: false, normalized: null, error: `Mesh vertex component at ${i} is NaN/Infinity.` };
    }
  }

  if (
    vertices.length < 3 * HD2D_MESH_FLOATS_PER_VERTEX ||
    vertices.length % HD2D_MESH_FLOATS_PER_VERTEX !== 0
  ) {
    return {
      ok: false,
      normalized: null,
      error: `Mesh vertices length (${vertices.length}) must be a positive multiple of ${HD2D_MESH_FLOATS_PER_VERTEX}.`,
    };
  }
  const vertexCount = vertices.length / HD2D_MESH_FLOATS_PER_VERTEX;
  if (vertexCount > MAX_HD2D_VERTICES) {
    return {
      ok: false,
      normalized: null,
      error: `Mesh vertexCount (${vertexCount}) exceeds max (${MAX_HD2D_VERTICES}).`,
    };
  }

  let indices: Uint16Array;
  if (rawIdx instanceof Uint16Array) {
    indices = rawIdx;
  } else if (Array.isArray(rawIdx)) {
    indices = new Uint16Array(rawIdx.length);
    for (let i = 0; i < rawIdx.length; i++) {
      const idx = Number(rawIdx[i]);
      if (!Number.isInteger(idx) || idx < 0 || idx >= vertexCount) {
        return {
          ok: false,
          normalized: null,
          error: `Mesh triangle index at ${i} (${String(rawIdx[i])}) out of vertex range 0..${vertexCount - 1}.`,
        };
      }
      indices[i] = idx;
    }
  } else {
    return { ok: false, normalized: null, error: 'Mesh indices must be Uint16Array or number[].' };
  }

  if (indices.length < 3 || indices.length % 3 !== 0) {
    return {
      ok: false,
      normalized: null,
      error: `Mesh indices length (${indices.length}) must be a positive multiple of 3.`,
    };
  }
  const triangleCount = indices.length / 3;
  if (triangleCount > MAX_HD2D_TRIANGLES) {
    return {
      ok: false,
      normalized: null,
      error: `Mesh triangleCount (${triangleCount}) exceeds max (${MAX_HD2D_TRIANGLES}).`,
    };
  }
  for (let i = 0; i < indices.length; i++) {
    if (indices[i] >= vertexCount) {
      return {
        ok: false,
        normalized: null,
        error: `Mesh triangle index at ${i} (${indices[i]}) exceeds vertexCount (${vertexCount}).`,
      };
    }
  }

  // Validate material & optional sprite atlases
  const capDim = Math.min(HARD_MAX_DEPTH_ASSET_DIM, Math.max(MIN_DEPTH_ASSET_DIM, maxTextureSize));
  const matCheck = validateRgba(raw.materialAtlas, 'materialAtlas', capDim);
  if (!matCheck.ok || !matCheck.bytes) {
    return { ok: false, normalized: null, error: matCheck.error };
  }

  let spriteAtlasW = 0;
  let spriteAtlasH = 0;
  let spriteAtlasBytes: Uint8Array | null = null;
  if (raw.spriteAtlas !== undefined && raw.spriteAtlas !== null) {
    const spCheck = validateRgba(raw.spriteAtlas, 'spriteAtlas', capDim);
    if (!spCheck.ok || !spCheck.bytes) {
      return { ok: false, normalized: null, error: spCheck.error };
    }
    spriteAtlasW = spCheck.w;
    spriteAtlasH = spCheck.h;
    spriteAtlasBytes = spCheck.bytes;
  }

  if (!Array.isArray(raw.sprites) || raw.sprites.length === 0) {
    return {
      ok: false,
      normalized: null,
      error: 'HD-2D scene pack must define at least one sprite or emulator-stage plane.',
    };
  }
  if (raw.sprites.length > MAX_HD2D_SPRITES) {
    return {
      ok: false,
      normalized: null,
      error: `HD-2D scene pack sprite count (${raw.sprites.length}) exceeds max (${MAX_HD2D_SPRITES}).`,
    };
  }

  const sprites: Required<Hd2dSpriteInstance>[] = [];
  for (let i = 0; i < raw.sprites.length; i++) {
    const s = raw.sprites[i];
    if (!s || typeof s !== 'object') {
      return { ok: false, normalized: null, error: `Invalid sprite entry at index ${i}.` };
    }
    const role: Hd2dBillboardRole =
      s.role === 'emulator-stage' ? 'emulator-stage' : 'world-sprite';
    if (role === 'world-sprite' && !spriteAtlasBytes) {
      return {
        ok: false,
        normalized: null,
        error: `Sprite "${String(s.id || i)}" uses role "world-sprite" but spriteAtlas is missing.`,
      };
    }
    if (!isVec3Finite(s.anchor)) {
      return { ok: false, normalized: null, error: `Sprite "${String(s.id || i)}" has invalid anchor.` };
    }
    if (
      !Array.isArray(s.size) ||
      s.size.length !== 2 ||
      !Number.isFinite(s.size[0]) ||
      !Number.isFinite(s.size[1]) ||
      s.size[0] <= 0 ||
      s.size[1] <= 0
    ) {
      return { ok: false, normalized: null, error: `Sprite "${String(s.id || i)}" has invalid size.` };
    }
    const uvRect: [number, number, number, number] =
      Array.isArray(s.uvRect) && s.uvRect.length === 4
        ? [
            clamp(s.uvRect[0], 0, 1, 0),
            clamp(s.uvRect[1], 0, 1, 0),
            clamp(s.uvRect[2], 0.001, 1, 1),
            clamp(s.uvRect[3], 0.001, 1, 1),
          ]
        : [0, 0, 1, 1];
    const frameCount = Math.max(1, Math.min(32, Math.floor(Number(s.frameCount) || 1)));
    if (
      role === 'world-sprite' &&
      (uvRect[0] + frameCount * uvRect[2] > 1.001 || uvRect[1] + uvRect[3] > 1.001)
    ) {
      return {
        ok: false,
        normalized: null,
        error: `Sprite "${String(s.id || i)}" uvRect/frameCount exceeds spriteAtlas bounds [0,1].`,
      };
    }
    sprites.push({
      id: typeof s.id === 'string' && s.id.trim() ? s.id.trim() : `sprite-${i}`,
      role,
      anchor: [s.anchor[0], s.anchor[1], s.anchor[2]],
      size: [s.size[0], s.size[1]],
      uvRect,
      frameCount,
      fps: clamp(s.fps, 0, 30, 4),
      castShadow: s.castShadow !== false,
      cameraFacing: s.cameraFacing !== false,
    });
  }

  return {
    ok: true,
    error: null,
    normalized: {
      id,
      version,
      sceneId,
      sceneLabel,
      isVerticalSlice: raw.isVerticalSlice !== false,
      camera: {
        fovDeg,
        position: [cam.position[0], cam.position[1], cam.position[2]],
        target: [cam.target[0], cam.target[1], cam.target[2]],
        near,
        far,
        maxSway,
      },
      lighting: {
        ambientColor: isVec3Finite(lt.ambientColor)
          ? [
              clamp(lt.ambientColor[0], 0, 2, 0.78),
              clamp(lt.ambientColor[1], 0, 2, 0.85),
              clamp(lt.ambientColor[2], 0, 2, 1.0),
            ]
          : [0.78, 0.85, 1.0],
        ambientIntensity: clamp(lt.ambientIntensity, 0, 1.5, 0.44),
        sunDirection: [
          lt.sunDirection[0] / sunLen,
          lt.sunDirection[1] / sunLen,
          lt.sunDirection[2] / sunLen,
        ],
        sunColor: isVec3Finite(lt.sunColor)
          ? [
              clamp(lt.sunColor[0], 0, 2, 1.0),
              clamp(lt.sunColor[1], 0, 2, 0.94),
              clamp(lt.sunColor[2], 0, 2, 0.82),
            ]
          : [1.0, 0.94, 0.82],
        sunIntensity: clamp(lt.sunIntensity, 0, 2.0, 0.95),
        castShadows: lt.castShadows !== false,
        shadowOrthoHalfExtent: clamp(lt.shadowOrthoHalfExtent, 2, 30, 6.2),
        pointLights,
      },
      vertices,
      indices,
      vertexCount,
      triangleCount,
      castShadow: raw.mesh.castShadow !== false,
      atlasWidth: matCheck.w,
      atlasHeight: matCheck.h,
      atlasData: matCheck.bytes,
      spriteAtlasWidth: spriteAtlasW,
      spriteAtlasHeight: spriteAtlasH,
      spriteAtlasData: spriteAtlasBytes,
      sprites,
    },
  };
}

// ============================================================================
// DETERMINISTIC 3D CAMERA & UPRIGHT BILLBOARD MATH HELPERS
// ============================================================================

export function applyCameraSway(
  cam: Required<Hd2dCameraSpec>,
  inputX: number,
  inputY: number,
  swayScale = 1.0
): [number, number, number] {
  const nx = Math.max(-1, Math.min(1, Number.isFinite(inputX) ? inputX : 0));
  const ny = Math.max(-1, Math.min(1, Number.isFinite(inputY) ? inputY : 0));
  const s = Math.max(0, Math.min(1, Number.isFinite(swayScale) ? swayScale : 0));
  const ox = nx * cam.maxSway[0] * s;
  const oy = ny * cam.maxSway[1] * s;
  return [
    cam.position[0] + ox,
    Math.max(0.35, cam.position[1] + oy),
    cam.position[2],
  ];
}

export function computeCameraRightAxis(
  eye: [number, number, number],
  target: [number, number, number]
): [number, number, number] {
  let fx = target[0] - eye[0];
  let fy = target[1] - eye[1];
  let fz = target[2] - eye[2];
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;
  // cross(forward, worldUp=[0,1,0]) = [ -fz, 0, fx ]
  let rx = -fz;
  let ry = 0;
  let rz = fx;
  const rLen = Math.hypot(rx, ry, rz);
  if (rLen < 1e-5) return [1, 0, 0];
  return [rx / rLen, 0, rz / rLen];
}

/**
 * Computes the 4 world-space corners (BL, BR, TL, TR) of an upright cylindrical
 * camera-facing 2D sprite billboard or fixed plane, proving vertical Y alignment.
 */
export function computeBillboardCorners(
  anchor: [number, number, number],
  size: [number, number],
  rightAxis: [number, number, number],
  cameraFacing = true
): Array<[number, number, number]> {
  const rx = cameraFacing ? rightAxis[0] : 1;
  const rz = cameraFacing ? rightAxis[2] : 0;
  const hw = size[0] * 0.5;
  const h = size[1];
  return [
    [anchor[0] - rx * hw, anchor[1], anchor[2] - rz * hw], // BL
    [anchor[0] + rx * hw, anchor[1], anchor[2] + rz * hw], // BR
    [anchor[0] - rx * hw, anchor[1] + h, anchor[2] - rz * hw], // TL
    [anchor[0] + rx * hw, anchor[1] + h, anchor[2] + rz * hw], // TR
  ];
}

export function buildLookAtMatrix(
  eye: [number, number, number],
  target: [number, number, number],
  up: [number, number, number] = [0, 1, 0]
): Float32Array {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  const zLen = Math.hypot(zx, zy, zz) || 1;
  zx /= zLen;
  zy /= zLen;
  zz /= zLen;

  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  let xLen = Math.hypot(xx, xy, xz);
  if (xLen < 1e-5) {
    xx = 1;
    xy = 0;
    xz = 0;
    xLen = 1;
  }
  xx /= xLen;
  xy /= xLen;
  xz /= xLen;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  const out = new Float32Array(16);
  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
  out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
  out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
  out[15] = 1;
  return out;
}

export function buildPerspectiveMatrix(
  fovDeg: number,
  aspect: number,
  near: number,
  far: number
): Float32Array {
  const f = 1.0 / Math.tan((fovDeg * Math.PI) / 360.0);
  const nf = 1.0 / (near - far);
  const safeAspect = aspect > 0.05 ? aspect : 1.0;
  const out = new Float32Array(16);
  out[0] = f / safeAspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

export function buildOrthoMatrix(
  left: number,
  right: number,
  bottom: number,
  top: number,
  near: number,
  far: number
): Float32Array {
  const lr = 1 / (left - right);
  const bt = 1 / (bottom - top);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = -2 * lr;
  out[5] = -2 * bt;
  out[10] = 2 * nf;
  out[12] = (left + right) * lr;
  out[13] = (top + bottom) * bt;
  out[14] = (far + near) * nf;
  out[15] = 1;
  return out;
}

export function multiplyMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}
