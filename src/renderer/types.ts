import type { Tier2Config, DepthProfileConstraints } from './depthTypes.ts';
import type { Tier3Config, ShadowQuality } from './hd2dTypes.ts';
import { clampTier2Config, DEFAULT_PROFILE_CONSTRAINTS } from './depthTypes.ts';
import { clampTier3Config } from './hd2dTypes.ts';

export type VisualMode = 'original' | 'tier1' | 'tier2' | 'tier3';
export type ScalingMode = 'nearest' | 'sharp-bilinear';
export type Tier1ColorProfile = 'off' | 'vivid' | 'warm' | 'punch';
export type RendererQuality = 'low' | 'medium' | 'high';

export interface Tier1Config {
  mode: VisualMode;
  scalingMode: ScalingMode;
  integerScale: boolean;
  colorProfile: Tier1ColorProfile;
  coreColorCorrection: boolean;
  sharpen: number;
  bloom: number;
  vignette: number;
}

export interface FrameContract {
  core: string;
  nativeWidth: number;
  nativeHeight: number;
  pixelFormat: 'RGBA8';
  alphaMode: 'opaque';
  inputColorSpace: 'srgb';
  outputColorSpace: 'srgb';
  coreColorCorrection: boolean;
}

export interface RendererCapabilities {
  webglVersion: 0 | 1 | 2;
  maxTextureSize: number;
  renderer: string;
  fallbackReason: string | null;
  /** Auto-detected device capability tier used to cap the renderer quality preset. */
  qualityPreset: RendererQuality | null;
}

/**
 * Local-only snapshot of `window.getRendererDiagnostics()` from the emulator iframe
 * (see iframeRendererScript.ts). Used by the in-app readout; never leaves the device.
 */
export interface RendererDiagnosticsSnapshot {
  effectiveMode?: VisualMode | null;
  capabilities?: RendererCapabilities | null;
  config?: Record<string, any> | null;
  tier2FallbackReason?: string | null;
  tier3FallbackReason?: string | null;
  hd2dMode?: string | null;
  hd2dSceneLabel?: string | null;
  sourceSize?: number[] | null;
  fboSize?: number[] | null;
  dofFboSize?: number[] | null;
  sceneFboSize?: number[] | null;
  shadowMapSize?: number;
  paused?: boolean;
  /** App-side composition field: emulator-measured FPS from `window.getMeasuredFps()`. */
  measuredFps?: number | null;
}

export const DEFAULT_TIER1_CONFIG: Tier1Config = {
  mode: 'original',
  scalingMode: 'nearest',
  integerScale: false,
  colorProfile: 'off',
  coreColorCorrection: true,
  sharpen: 0,
  bloom: 0,
  vignette: 0,
};

/** User's preferred renderer quality (persisted). Default High. */
export const DEFAULT_RENDERER_QUALITY: RendererQuality = 'high';

const QUALITY_RANK: Record<RendererQuality, number> = { low: 0, medium: 1, high: 2 };

/**
 * Effective renderer quality = the more restrictive of the user's preference and the
 * auto-detected device capability. Low-end GPUs / WebGL1 cap at Low/Medium regardless of
 * user choice so the app never attempts FBO sizes the GPU can't handle.
 */
export function resolveRendererQuality(
  userQuality: RendererQuality,
  caps: RendererCapabilities | null
): RendererQuality {
  let effective = userQuality;
  if (caps?.qualityPreset) {
    if (QUALITY_RANK[caps.qualityPreset] < QUALITY_RANK[effective]) {
      effective = caps.qualityPreset;
    }
  }
  return effective;
}

/** Full-screen FBO resolution scale applied to blur/bloom/dof targets by quality tier. */
export function qualityFboScale(quality: RendererQuality): number {
  switch (quality) {
    case 'low':
      return 0.25;
    case 'medium':
      return 0.45;
    case 'high':
      return 0.6;
  }
}

/** Shadow-map quality forced by quality tier (Low disables shadows entirely). */
export function qualityShadowQuality(quality: RendererQuality): ShadowQuality {
  switch (quality) {
    case 'low':
      return 'off';
    case 'medium':
      return 'low';
    case 'high':
      return 'medium';
  }
}

/** Particle/dust-mote intensity by quality tier (Low disables particles). */
export function qualityParticles(quality: RendererQuality): number {
  switch (quality) {
    case 'low':
      return 0;
    case 'medium':
      return 0.35;
    case 'high':
      return 0.52;
  }
}

/**
 * Auto-detect device capability tier from WebGL capabilities so low-end GPUs are capped.
 * WebGL1 / low maxTextureSize -> Low/Medium; WebGL2 + large textures -> High.
 */
export function detectRendererQuality(caps: RendererCapabilities): RendererQuality {
  if (caps.webglVersion < 2) return 'low';
  if (caps.maxTextureSize < 4096) return 'medium';
  return 'high';
}

function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n * 1000) / 1000));
}

export function normalizeColorProfile(
  profile: unknown,
  colorCorrection?: unknown
): Tier1ColorProfile {
  if (colorCorrection === false || profile === 'neutral' || profile === 'off' || !profile) {
    return 'off';
  }
  if (profile === 'vivid' || profile === 'warm' || profile === 'punch') {
    return profile;
  }
  return 'off';
}

export function getFrameContract(core: string, coreColorCorrection = true): FrameContract {
  const normalized = String(core || '').toLowerCase();
  const isGba = normalized === 'gba' || normalized === 'mgba';
  return {
    core: isGba ? 'gba' : 'gb',
    nativeWidth: isGba ? 240 : 160,
    nativeHeight: isGba ? 160 : 144,
    pixelFormat: 'RGBA8',
    alphaMode: 'opaque',
    inputColorSpace: 'srgb',
    outputColorSpace: 'srgb',
    coreColorCorrection: isGba ? Boolean(coreColorCorrection) : false,
  };
}

function mergeGameShaders(
  shaders: Record<string, any> | null | undefined,
  gameId?: string | null
): Record<string, any> {
  const base = shaders && typeof shaders === 'object' ? shaders : {};
  const perGameMap =
    base.perGame && typeof base.perGame === 'object' ? base.perGame : null;
  const gameOverride =
    gameId && perGameMap && typeof perGameMap[gameId] === 'object'
      ? perGameMap[gameId]
      : null;
  return gameOverride ? { ...base, ...gameOverride } : base;
}

export function resolveTier1Config(
  shaders: Record<string, any> | null | undefined,
  gameId?: string | null
): Tier1Config {
  const merged = mergeGameShaders(shaders, gameId);

  let mode: VisualMode = DEFAULT_TIER1_CONFIG.mode;
  if (
    merged.visualMode === 'original' ||
    merged.visualMode === 'tier1' ||
    merged.visualMode === 'tier2' ||
    merged.visualMode === 'tier3'
  ) {
    mode = merged.visualMode;
  } else if (merged.hdr3d === true) {
    mode = 'tier1';
  }
  if (shaders?.experimentalGraphics === false) mode = 'original';

  const scalingMode: ScalingMode =
    merged.scalingMode === 'sharp-bilinear' ? 'sharp-bilinear' : 'nearest';

  const integerScale = Boolean(merged.integerScale);
  const coreColorCorrection =
    merged.coreColorCorrection === undefined ? true : Boolean(merged.coreColorCorrection);

  const colorProfile = normalizeColorProfile(merged.colorProfile, merged.colorCorrection);
  const sharpen = clampNum(merged.sharpen, 0, 0.5, 0);
  const bloom = clampNum(merged.bloom, 0, 0.35, 0);
  const vignette = clampNum(merged.vignette, 0, 0.25, 0);

  return {
    mode,
    scalingMode,
    integerScale,
    colorProfile,
    coreColorCorrection,
    sharpen,
    bloom,
    vignette,
  };
}

export function resolveTier2Config(
  shaders: Record<string, any> | null | undefined,
  gameId?: string | null,
  constraints: DepthProfileConstraints = DEFAULT_PROFILE_CONSTRAINTS
): Tier2Config {
  const merged = mergeGameShaders(shaders, gameId);
  return clampTier2Config(merged, constraints);
}

export function resolveTier3Config(
  shaders: Record<string, any> | null | undefined,
  gameId?: string | null
): Tier3Config {
  const merged = mergeGameShaders(shaders, gameId);
  return clampTier3Config(merged);
}

export function colorProfileToIndex(profile: Tier1ColorProfile): number {
  switch (profile) {
    case 'vivid':
      return 1;
    case 'warm':
      return 2;
    case 'punch':
      return 3;
    default:
      return 0;
  }
}
