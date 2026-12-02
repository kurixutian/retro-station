import { Theme } from '../types';

export type AccentColorId = 'emerald' | 'magenta' | 'cyan' | 'amber' | 'violet';

export interface AccentColorOption {
  id: AccentColorId;
  name: string;
  dark: { hex: string; hover: string; fg: string };
  light: { hex: string; hover: string; fg: string };
}

export const ACCENT_COLORS: AccentColorOption[] = [
  {
    id: 'emerald',
    name: 'Emerald',
    dark: { hex: '#10b981', hover: '#059669', fg: '#09090b' },
    light: { hex: '#047857', hover: '#065f46', fg: '#ffffff' },
  },
  {
    id: 'magenta',
    name: 'Magenta',
    dark: { hex: '#ec4899', hover: '#db2777', fg: '#ffffff' },
    light: { hex: '#be185d', hover: '#9d174d', fg: '#ffffff' },
  },
  {
    id: 'cyan',
    name: 'Cyan',
    dark: { hex: '#06b6d4', hover: '#0891b2', fg: '#09090b' },
    light: { hex: '#0e7490', hover: '#155e75', fg: '#ffffff' },
  },
  {
    id: 'amber',
    name: 'Amber',
    dark: { hex: '#f59e0b', hover: '#d97706', fg: '#09090b' },
    light: { hex: '#b45309', hover: '#92400e', fg: '#ffffff' },
  },
  {
    id: 'violet',
    name: 'Violet',
    dark: { hex: '#8b5cf6', hover: '#7c3aed', fg: '#ffffff' },
    light: { hex: '#6d28d9', hover: '#5b21b6', fg: '#ffffff' },
  },
];

export function normalizeThemeId(id: string | null | undefined): 'midnight' | 'trooper' {
  return id === 'trooper' ? 'trooper' : 'midnight';
}

export function normalizeAccentId(id: string | null | undefined): AccentColorId {
  return ACCENT_COLORS.some((c) => c.id === id) ? (id as AccentColorId) : 'emerald';
}

export const THEMES: Record<string, Theme> = {
  midnight: {
    id: 'midnight',
    name: 'Dark Mode',
    desc: 'Deep obsidian shell with crisp high-contrast surfaces',
    isLight: false,
    appBg: 'bg-[#0a0a0c] text-[#f4f4f6]',
    shellBg: 'bg-[#131316] border-[#222227]',
    deckBg: 'bg-[#0e0e11] border-[#222227]',
    bezelBg: 'bg-black border-[#222227]',
    cardBg: 'bg-[#131316] border-[#222227] hover:border-[#34343d] text-[#f4f4f6]',
    accentText: 'accent-text',
    accentBg: 'accent-bg',
    accentBorder: 'accent-border',
    accentSoft: 'accent-soft',
    focusRing: 'focus-visible:outline-none',
    dpadBg: 'bg-[#18181c] active:bg-[#27272f] text-[#f4f4f6] border-[#0a0a0c]',
    btnA: 'bg-[#8d1d5c] active:bg-[#a82a72] text-white border-[#5e123d]',
    btnB: 'bg-[#8d1d5c] active:bg-[#a82a72] text-white border-[#5e123d]',
    btnXY: 'bg-[#222227] active:bg-[#34343d] text-[#f4f4f6] border-[#18181c]',
    hex: '#10b981',
  },
  trooper: {
    id: 'trooper',
    name: 'Light Mode',
    desc: 'Warm pebble light shell with crisp matte controls',
    isLight: true,
    appBg: 'bg-[#eae6dd] text-[#121214]',
    shellBg: 'bg-[#dedad0] border-[#cfcac0]',
    deckBg: 'bg-[#e5e1d7] border-[#cfcac0]',
    bezelBg: 'bg-[#706e78] border-[#a8a49c]',
    cardBg: 'bg-[#f3efe8] border-[#d2cdc3] hover:border-[#b8b2a6] text-[#121214]',
    accentText: 'accent-text',
    accentBg: 'accent-bg',
    accentBorder: 'accent-border',
    accentSoft: 'accent-soft',
    focusRing: 'focus-visible:outline-none',
    dpadBg: 'bg-[#2d2d30] active:bg-[#404045] text-white border-black',
    btnA: 'bg-[#8d1d5c] active:bg-[#a82a72] text-white border-[#5e123d]',
    btnB: 'bg-[#8d1d5c] active:bg-[#a82a72] text-white border-[#5e123d]',
    btnXY: 'bg-[#48484f] active:bg-[#60606a] text-white border-[#2d2d30]',
    hex: '#047857',
  },
};
