export interface RgbaAssetBuffer {
  width: number;
  height: number;
  data: Uint8Array | number[];
}

export interface DepthProfileConstraints {
  maxDof?: number;
  maxFog?: number;
  maxParallax?: number;
  maxLight?: number;
  blurSprites?: boolean;
}

export interface DepthPackBundle {
  id: string;
  version: string;
  depthMap: RgbaAssetBuffer;
  maskMap?: RgbaAssetBuffer | null;
  normalMap?: RgbaAssetBuffer | null;
  constraints?: DepthProfileConstraints;
  isTestFixture?: boolean;
}

export interface ValidatedDepthPack {
  id: string;
  version: string;
  width: number;
  height: number;
  depthBytes: Uint8Array;
  maskWidth: number;
  maskHeight: number;
  maskBytes: Uint8Array | null;
  normalWidth: number;
  normalHeight: number;
  normalBytes: Uint8Array | null;
  constraints: Required<DepthProfileConstraints>;
  isTestFixture: boolean;
}

export interface DepthValidationResult {
  ok: boolean;
  error: string | null;
  normalized: ValidatedDepthPack | null;
}

export interface Tier2Config {
  debugDepth: boolean;
  dofStrength: number;
  focusDistance: number;
  focusRange: number;
  fogStrength: number;
  fogColor: [number, number, number];
  parallaxStrength: number;
  lightStrength: number;
  useTestFixture: boolean;
}

export const MIN_DEPTH_ASSET_DIM = 8;
export const HARD_MAX_DEPTH_ASSET_DIM = 2048;

export const DEFAULT_PROFILE_CONSTRAINTS: Required<DepthProfileConstraints> = {
  maxDof: 0.45,
  maxFog: 0.5,
  maxParallax: 0.03,
  maxLight: 0.5,
  blurSprites: false,
};

export const DEFAULT_TIER2_CONFIG: Tier2Config = {
  debugDepth: false,
  dofStrength: 0,
  focusDistance: 0.45,
  focusRange: 0.22,
  fogStrength: 0,
  fogColor: [0.76, 0.84, 0.96],
  parallaxStrength: 0,
  lightStrength: 0,
  useTestFixture: false,
};

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 1000) / 1000));
}

function toExactUint8Array(raw: unknown): Uint8Array | null {
  if (raw instanceof Uint8Array) return raw;
  if (ArrayBuffer.isView(raw)) {
    return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  }
  if (Array.isArray(raw)) {
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) {
      const v = Number(raw[i]);
      if (!Number.isFinite(v)) return null;
      out[i] = Math.max(0, Math.min(255, v | 0));
    }
    return out;
  }
  return null;
}

interface RgbaCheckResult {
  ok: boolean;
  width: number;
  height: number;
  bytes: Uint8Array | null;
  error: string | null;
}

function validateRgbaAsset(
  asset: unknown,
  label: string,
  maxDim: number
): RgbaCheckResult {
  if (!asset || typeof asset !== 'object') {
    return { ok: false, width: 0, height: 0, bytes: null, error: `${label}: missing asset object` };
  }
  const a = asset as Record<string, unknown>;
  const w = Number(a.width);
  const h = Number(a.height);
  const cap = Math.min(HARD_MAX_DEPTH_ASSET_DIM, Math.max(MIN_DEPTH_ASSET_DIM, maxDim || HARD_MAX_DEPTH_ASSET_DIM));
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < MIN_DEPTH_ASSET_DIM || h < MIN_DEPTH_ASSET_DIM) {
    return { ok: false, width: 0, height: 0, bytes: null, error: `${label}: invalid dimensions (${String(a.width)}x${String(a.height)})` };
  }
  if (w > cap || h > cap) {
    return { ok: false, width: 0, height: 0, bytes: null, error: `${label}: dimensions (${w}x${h}) exceed max (${cap})` };
  }
  const bytes = toExactUint8Array(a.data);
  if (!bytes) {
    return { ok: false, width: 0, height: 0, bytes: null, error: `${label}: invalid or missing byte buffer` };
  }
  const expected = w * h * 4;
  if (bytes.byteLength !== expected) {
    return {
      ok: false,
      width: 0,
      height: 0,
      bytes: null,
      error: `${label}: byte length mismatch (expected ${expected}, got ${bytes.byteLength})`,
    };
  }
  return { ok: true, width: w, height: h, bytes, error: null };
}

export function normalizeProfileConstraints(
  raw?: DepthProfileConstraints | null
): Required<DepthProfileConstraints> {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PROFILE_CONSTRAINTS };
  }
  return {
    maxDof: clampFinite(raw.maxDof, 0, 0.5, DEFAULT_PROFILE_CONSTRAINTS.maxDof),
    maxFog: clampFinite(raw.maxFog, 0, 0.6, DEFAULT_PROFILE_CONSTRAINTS.maxFog),
    maxParallax: clampFinite(raw.maxParallax, 0, 0.04, DEFAULT_PROFILE_CONSTRAINTS.maxParallax),
    maxLight: clampFinite(raw.maxLight, 0, 0.6, DEFAULT_PROFILE_CONSTRAINTS.maxLight),
    blurSprites: Boolean(raw.blurSprites),
  };
}

export function validateDepthPack(
  pack: unknown,
  maxTextureSize = HARD_MAX_DEPTH_ASSET_DIM
): DepthValidationResult {
  if (!pack || typeof pack !== 'object') {
    return { ok: false, error: 'depthPack: missing bundle', normalized: null };
  }
  const p = pack as Record<string, unknown>;
  const id = typeof p.id === 'string' ? p.id.trim() : '';
  if (!id) {
    return { ok: false, error: 'depthPack: missing non-empty id', normalized: null };
  }
  const version = typeof p.version === 'string' && p.version.trim() ? p.version.trim() : '1.0.0';

  const depthRes = validateRgbaAsset(p.depthMap, 'depthMap', maxTextureSize);
  if (!depthRes.ok || !depthRes.bytes) {
    return { ok: false, error: depthRes.error, normalized: null };
  }
  const baseRatio = depthRes.width / depthRes.height;

  let maskBytes: Uint8Array | null = null;
  let maskWidth = 0;
  let maskHeight = 0;
  if (p.maskMap != null) {
    const maskRes = validateRgbaAsset(p.maskMap, 'maskMap', maxTextureSize);
    if (!maskRes.ok || !maskRes.bytes) {
      return { ok: false, error: maskRes.error, normalized: null };
    }
    if (Math.abs(maskRes.width / maskRes.height - baseRatio) > 0.05) {
      return { ok: false, error: 'maskMap: aspect ratio mismatch against depthMap', normalized: null };
    }
    maskBytes = maskRes.bytes;
    maskWidth = maskRes.width;
    maskHeight = maskRes.height;
  }

  let normalBytes: Uint8Array | null = null;
  let normalWidth = 0;
  let normalHeight = 0;
  if (p.normalMap != null) {
    const normRes = validateRgbaAsset(p.normalMap, 'normalMap', maxTextureSize);
    if (!normRes.ok || !normRes.bytes) {
      return { ok: false, error: normRes.error, normalized: null };
    }
    if (Math.abs(normRes.width / normRes.height - baseRatio) > 0.05) {
      return { ok: false, error: 'normalMap: aspect ratio mismatch against depthMap', normalized: null };
    }
    normalBytes = normRes.bytes;
    normalWidth = normRes.width;
    normalHeight = normRes.height;
  }

  const constraints = normalizeProfileConstraints(
    (p.constraints as DepthProfileConstraints | undefined) || null
  );

  return {
    ok: true,
    error: null,
    normalized: {
      id,
      version,
      width: depthRes.width,
      height: depthRes.height,
      depthBytes: depthRes.bytes,
      maskWidth,
      maskHeight,
      maskBytes,
      normalWidth,
      normalHeight,
      normalBytes,
      constraints,
      isTestFixture: Boolean(p.isTestFixture),
    },
  };
}

export function clampTier2Config(
  raw: Record<string, any> | null | undefined,
  constraints: DepthProfileConstraints = DEFAULT_PROFILE_CONSTRAINTS
): Tier2Config {
  const c = normalizeProfileConstraints(constraints);
  const src = raw && typeof raw === 'object' ? raw : {};
  let fogColor: [number, number, number] = [...DEFAULT_TIER2_CONFIG.fogColor];
  if (Array.isArray(src.fogColor) && src.fogColor.length === 3) {
    fogColor = [
      clampFinite(src.fogColor[0], 0, 1, 0.76),
      clampFinite(src.fogColor[1], 0, 1, 0.84),
      clampFinite(src.fogColor[2], 0, 1, 0.96),
    ];
  }
  return {
    debugDepth: Boolean(src.debugDepth),
    dofStrength: clampFinite(src.dofStrength, 0, c.maxDof, 0),
    focusDistance: clampFinite(src.focusDistance, 0, 1, DEFAULT_TIER2_CONFIG.focusDistance),
    focusRange: clampFinite(src.focusRange, 0.05, 0.6, DEFAULT_TIER2_CONFIG.focusRange),
    fogStrength: clampFinite(src.fogStrength, 0, c.maxFog, 0),
    fogColor,
    parallaxStrength: clampFinite(src.parallaxStrength, 0, c.maxParallax, 0),
    lightStrength: clampFinite(src.lightStrength, 0, c.maxLight, 0),
    useTestFixture: Boolean(src.useTestFixture),
  };
}
