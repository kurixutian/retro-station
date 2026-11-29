import { resolveTier1Config } from '../renderer/types.ts';

export type ColorProfile = 'vivid' | 'warm' | 'punch' | 'off';

export interface ColorProfileOption {
  id: ColorProfile;
  name: string;
  badge: string;
  desc: string;
  filter: string;
}

export const COLOR_PROFILES: ColorProfileOption[] = [
  {
    id: 'off',
    name: 'Neutral / Accurate',
    badge: 'Default',
    desc: 'Accurate core RGB output with zero artificial saturation or tone mapping',
    filter: 'none',
  },
  {
    id: 'vivid',
    name: 'RetroArch Vivid',
    badge: 'Vivid',
    desc: 'Balanced +16% saturation & +8% linear contrast without clipping highlights',
    filter: 'contrast(1.08) saturate(1.16)',
  },
  {
    id: 'warm',
    name: 'Warm Handheld LCD',
    badge: 'Warm',
    desc: 'Soft warm white-balance with gentle handheld contrast',
    filter: 'contrast(1.06) saturate(1.10) sepia(0.04)',
  },
  {
    id: 'punch',
    name: 'OLED High Punch',
    badge: 'Punchy',
    desc: 'Deep contrast (+14%) and vibrant colors (+24%) in linear space',
    filter: 'contrast(1.14) saturate(1.24)',
  },
];

/**
 * Host DOM CSS filter contract:
 * - Original mode ('original'): MUST be 'none' (unenhanced raw emulator output).
 * - WebGL Enhanced modes ('tier1'/'tier2'/'tier3'): MUST be 'none' because WebGL
 *   applies color grading once in linear space; applying CSS filter would double-grade.
 * - Only returns a CSS filter if an explicit non-WebGL fallback flag is set.
 */
export function getComputedGameFilter(
  shaders: Record<string, any>,
  gameId?: string | null
): string {
  const cfg = resolveTier1Config(shaders, gameId);
  if (
    !shaders?._webglFallback ||
    (cfg.mode !== 'tier1' && cfg.mode !== 'tier2' && cfg.mode !== 'tier3') ||
    cfg.colorProfile === 'off'
  ) {
    return 'none';
  }
  const found = COLOR_PROFILES.find((p) => p.id === cfg.colorProfile);
  return found ? found.filter : 'none';
}
