import type { PadLayout, PadGroupId } from '../types';

export const EMU_INPUT_MAP: Record<string, number> = {
  actionB: 0, // RetroArch B
  actionY: 1, // RetroArch Y
  select: 2,  // RetroArch Select
  start: 3,   // RetroArch Start
  up: 4,      // RetroArch Up
  down: 5,    // RetroArch Down
  left: 6,    // RetroArch Left
  right: 7,   // RetroArch Right
  actionA: 8, // RetroArch A
  actionX: 9, // RetroArch X
  btnL: 10,   // RetroArch L
  btnR: 11    // RetroArch R
};

export const PAD_KEYS: Record<string, [string, number]> = {
  up: ['ArrowUp / W', 38],
  down: ['ArrowDown / S', 40],
  left: ['ArrowLeft / A', 37],
  right: ['ArrowRight / D', 39],
  actionA: ['X / L', 88],
  actionB: ['Z / K', 90],
  actionX: ['C / I', 67],
  actionY: ['V / J', 86],
  start: ['Enter', 13],
  select: ['Shift / Space', 16],
  btnL: ['Q / U', 81],
  btnR: ['E / O', 69]
};

export interface ControlBinding {
  category: string;
  name: string;
  primaryKey: string;
  altKey: string;
  gamepad: string;
}

export const CONTROL_BINDINGS: ControlBinding[] = [
  { category: 'Movement', name: 'D-Pad Up', primaryKey: 'W', altKey: '↑ Arrow', gamepad: 'D-Pad Up / L-Stick' },
  { category: 'Movement', name: 'D-Pad Down', primaryKey: 'S', altKey: '↓ Arrow', gamepad: 'D-Pad Down / L-Stick' },
  { category: 'Movement', name: 'D-Pad Left', primaryKey: 'A', altKey: '← Arrow', gamepad: 'D-Pad Left / L-Stick' },
  { category: 'Movement', name: 'D-Pad Right', primaryKey: 'D', altKey: '→ Arrow', gamepad: 'D-Pad Right / L-Stick' },
  { category: 'Action', name: 'Button A', primaryKey: 'X', altKey: 'L', gamepad: 'Button A (East)' },
  { category: 'Action', name: 'Button B', primaryKey: 'Z', altKey: 'K', gamepad: 'Button B (South)' },
  { category: 'Action', name: 'Button X', primaryKey: 'C', altKey: 'I', gamepad: 'Button X (North)' },
  { category: 'Action', name: 'Button Y', primaryKey: 'V', altKey: 'J', gamepad: 'Button Y (West)' },
  { category: 'Shoulders', name: 'Shoulder L', primaryKey: 'Q', altKey: 'U', gamepad: 'Left Bumper (LB / L1)' },
  { category: 'Shoulders', name: 'Shoulder R', primaryKey: 'E', altKey: 'O', gamepad: 'Right Bumper (RB / R1)' },
  { category: 'System', name: 'Start', primaryKey: 'Enter', altKey: '—', gamepad: 'Start / Options' },
  { category: 'System', name: 'Select', primaryKey: 'Space', altKey: 'Right Shift', gamepad: 'Select / Share' },
  { category: 'Hotkeys', name: 'In-Game Menu', primaryKey: 'Escape', altKey: '` (Backquote)', gamepad: 'Home / Guide' },
  { category: 'Hotkeys', name: 'Pause / Resume', primaryKey: 'P', altKey: '—', gamepad: '—' },
  { category: 'Hotkeys', name: 'Rewind (Hold)', primaryKey: 'R', altKey: 'Backspace', gamepad: '—' },
  { category: 'Hotkeys', name: 'Fast-Forward', primaryKey: 'F', altKey: '—', gamepad: '—' },
  { category: 'Hotkeys', name: 'Quick Save (Slot 1)', primaryKey: 'Shift + F1', altKey: '—', gamepad: '—' },
  { category: 'Hotkeys', name: 'Quick Load (Slot 1)', primaryKey: 'F3', altKey: '—', gamepad: '—' },
  { category: 'Hotkeys', name: 'Mute Audio', primaryKey: 'M', altKey: '—', gamepad: '—' },
];

export const DEFAULT_PAD_LAYOUT: PadLayout = {
  transport: { x: 0.5, y: 0.11, s: 0.85 },
  dpad: { x: 0.22, y: 0.40, s: 1 },
  actions: { x: 0.78, y: 0.38, s: 1 },
  system: { x: 0.5, y: 0.78, s: 1 },
  screen: { x: 0.5, y: 0.1, s: 1 },
  btnL: { x: 0.15, y: 0.11, s: 1 },
  btnR: { x: 0.85, y: 0.11, s: 1 },
  select: { x: 0.40, y: 0.78, s: 1 },
  start: { x: 0.60, y: 0.78, s: 1 }
};

export const DEFAULT_LANDSCAPE_PAD_LAYOUT: PadLayout = {
  transport: { x: 0.5, y: 0.95, s: 1 },
  dpad: { x: 0.11, y: 0.52, s: 1 },
  actions: { x: 0.89, y: 0.52, s: 1 },
  system: { x: 0.5, y: 0.86, s: 1 },
  screen: { x: 0.5, y: 0.5, s: 1 },
  btnL: { x: 0.05, y: 0.12, s: 1 },
  btnR: { x: 0.95, y: 0.12, s: 1 },
  select: { x: 0.075, y: 0.83, s: 1 },
  start: { x: 0.925, y: 0.83, s: 1 }
};

export const DEFAULT_NDS_PAD_LAYOUT: PadLayout = {
  transport: { x: 0.5, y: 0.12, s: 0.92 },
  dpad: { x: 0.22, y: 0.48, s: 0.94 },
  actions: { x: 0.78, y: 0.48, s: 0.94 },
  system: { x: 0.5, y: 0.84, s: 0.92 },
  screen: { x: 0.5, y: 0.1, s: 1 },
  btnL: { x: 0.14, y: 0.12, s: 0.92 },
  btnR: { x: 0.86, y: 0.12, s: 0.92 },
  select: { x: 0.39, y: 0.84, s: 0.92 },
  start: { x: 0.61, y: 0.84, s: 0.92 }
};

export const DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT: PadLayout = {
  transport: { x: 0.10, y: 0.16, s: 0.80 },
  dpad: { x: 0.10, y: 0.66, s: 0.92 },
  actions: { x: 0.90, y: 0.66, s: 0.92 },
  system: { x: 0.5, y: 0.88, s: 0.9 },
  screen: { x: 0.5, y: 0.5, s: 1 },
  btnL: { x: 0.10, y: 0.40, s: 0.88 },
  btnR: { x: 0.90, y: 0.40, s: 0.88 },
  select: { x: 0.10, y: 0.90, s: 0.85 },
  start: { x: 0.90, y: 0.90, s: 0.85 }
};

export function getMirroredPartner(id: PadGroupId): PadGroupId | undefined {
  if (id === 'btnL') return 'btnR';
  if (id === 'btnR') return 'btnL';
  if (id === 'select') return 'start';
  if (id === 'start') return 'select';
  return undefined;
}

export function mirrorPadPosition(
  id: PadGroupId,
  x: number,
  y: number
): { x: number; y: number; partnerId?: PadGroupId; partnerX?: number; partnerY?: number } {
  const partnerId = getMirroredPartner(id);
  if (!partnerId) {
    return { x, y };
  }
  const clampedY = Math.max(0.04, Math.min(0.96, y));
  const isLeft = id === 'btnL' || id === 'select';
  const clampedX = isLeft
    ? Math.max(0.04, Math.min(0.46, x))
    : Math.max(0.54, Math.min(0.96, x));
  const partnerX = Number((1 - clampedX).toFixed(4));
  return {
    x: clampedX,
    y: clampedY,
    partnerId,
    partnerX,
    partnerY: clampedY,
  };
}

export function getDefaultPadLayout(isLandscape = false, systemKey?: string): PadLayout {
  if (systemKey === 'nds') {
    return isLandscape ? DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT : DEFAULT_NDS_PAD_LAYOUT;
  }
  return isLandscape ? DEFAULT_LANDSCAPE_PAD_LAYOUT : DEFAULT_PAD_LAYOUT;
}

export const PAD_LABELS: Record<keyof PadLayout, string> = {
  screen: 'Game Screen',
  transport: 'Pause / Rewind / Speed',
  dpad: 'D-Pad',
  actions: 'Action Buttons (A / B)',
  system: 'Select / Start',
  btnL: 'L Shoulder',
  btnR: 'R Shoulder',
  select: 'Select Button',
  start: 'Start Button'
};

export type LayoutSlot = 1 | 2 | 3;

function notifyCloudSync(_key: string): void {
  if (typeof window !== 'undefined') {
    import('../cloudSync')
      .then(({ markLocalSaveModified, SETTINGS_SYNC_KEY }) =>
        markLocalSaveModified(SETTINGS_SYNC_KEY)
      )
      .catch(() => {});
  }
}

function getPrefix(systemKey?: string): string {
  return systemKey === 'nds' ? 'retro_nds' : 'retro';
}

export function getLayoutNames(isLandscape = false, systemKey?: string): Record<LayoutSlot, string> {
  try {
    const p = getPrefix(systemKey);
    const key = isLandscape ? `${p}_layout_names_landscape` : `${p}_layout_names_portrait`;
    const saved = JSON.parse(localStorage.getItem(key) || 'null');
    if (saved && typeof saved === 'object') {
      return {
        1: saved[1] || 'Layout 1',
        2: saved[2] || 'Layout 2',
        3: saved[3] || 'Layout 3',
      };
    }
  } catch (e) {}
  return { 1: 'Layout 1', 2: 'Layout 2', 3: 'Layout 3' };
}

export function setLayoutName(isLandscape: boolean, slot: LayoutSlot, name: string, systemKey?: string): void {
  try {
    const names = getLayoutNames(isLandscape, systemKey);
    names[slot] = name.trim() || `Layout ${slot}`;
    const p = getPrefix(systemKey);
    const key = isLandscape ? `${p}_layout_names_landscape` : `${p}_layout_names_portrait`;
    localStorage.setItem(key, JSON.stringify(names));
    notifyCloudSync(key);
  } catch (e) {}
}

export function getActiveSlot(isLandscape = false, systemKey?: string): LayoutSlot {
  try {
    const p = getPrefix(systemKey);
    const key = isLandscape ? `${p}_pad_slot_landscape` : `${p}_pad_slot_portrait`;
    const val = parseInt(localStorage.getItem(key) || '1', 10);
    if (val === 1 || val === 2 || val === 3) return val;
  } catch (e) {}
  return 1;
}

export function setActiveSlot(isLandscape: boolean, slot: LayoutSlot, systemKey?: string): void {
  try {
    const p = getPrefix(systemKey);
    const key = isLandscape ? `${p}_pad_slot_landscape` : `${p}_pad_slot_portrait`;
    localStorage.setItem(key, String(slot));
    notifyCloudSync(key);
  } catch (e) {}
}

export function loadPadLayout(isLandscape = false, slot?: LayoutSlot, systemKey?: string): PadLayout {
  const currentSlot = slot ?? getActiveSlot(isLandscape, systemKey);
  const isNds = systemKey === 'nds';
  const defaultLayout = isNds
    ? (isLandscape ? DEFAULT_NDS_LANDSCAPE_PAD_LAYOUT : DEFAULT_NDS_PAD_LAYOUT)
    : (isLandscape ? DEFAULT_LANDSCAPE_PAD_LAYOUT : DEFAULT_PAD_LAYOUT);

  try {
    const p = getPrefix(systemKey);
    if (isLandscape) {
      const slotKey = `${p}_pad_layout_landscape_${currentSlot}`;
      let saved = JSON.parse(localStorage.getItem(slotKey) || 'null');
      if (!saved && currentSlot === 1) {
        saved = JSON.parse(localStorage.getItem(`${p}_pad_layout_landscape`) || 'null');
      }
      if (isNds && saved && localStorage.getItem('retro_nds_hybrid_layout_migrated_v3') !== '1') {
        localStorage.setItem('retro_nds_hybrid_layout_migrated_v3', '1');
        if (
          (typeof saved.btnR?.y === 'number' && saved.btnR.y < 0.25) ||
          (typeof saved.btnL?.y === 'number' && typeof saved.btnR?.y === 'number' && Math.abs(saved.btnL.y - saved.btnR.y) > 0.02) ||
          (typeof saved.btnL?.x === 'number' && Math.abs(saved.btnL.x - 0.095) < 0.002)
        ) {
          localStorage.removeItem(`${p}_pad_layout_landscape_1`);
          localStorage.removeItem(`${p}_pad_layout_landscape`);
          return defaultLayout;
        }
      }
      if (saved) return { ...defaultLayout, ...saved };
      return defaultLayout;
    } else {
      const slotKey = `${p}_pad_layout_portrait_${currentSlot}`;
      let saved = JSON.parse(localStorage.getItem(slotKey) || 'null');
      if (!saved && currentSlot === 1) {
        saved = JSON.parse(
          localStorage.getItem(`${p}_pad_layout_portrait`) ||
          (!isNds ? localStorage.getItem('retro_pad_layout') : null) ||
          'null'
        );
      }
      if (saved) return { ...defaultLayout, ...saved };
      return defaultLayout;
    }
  } catch (e) {}
  return defaultLayout;
}

export function savePadLayout(isLandscape: boolean, slot: LayoutSlot, layout: PadLayout, systemKey?: string): void {
  try {
    const p = getPrefix(systemKey);
    const slotKey = isLandscape
      ? `${p}_pad_layout_landscape_${slot}`
      : `${p}_pad_layout_portrait_${slot}`;
    localStorage.setItem(slotKey, JSON.stringify(layout));
    notifyCloudSync(slotKey);
    if (slot === 1) {
      if (isLandscape) {
        localStorage.setItem(`${p}_pad_layout_landscape`, JSON.stringify(layout));
      } else {
        localStorage.setItem(`${p}_pad_layout_portrait`, JSON.stringify(layout));
        if (!systemKey || systemKey !== 'nds') {
          localStorage.setItem('retro_pad_layout', JSON.stringify(layout));
        }
      }
    }
  } catch (e) {}
}
