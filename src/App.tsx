import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import pkg from '../package.json';

import { Game, SaveSlot } from './types';
import { CORE_MAP, isNdsCore } from './constants/cores';
import {
  isNativeNdsSupported,
  sendNativeNdsButton,
  setNativeNdsFastForward,
  setNativeNdsMuted,
  stopNativeNds,
  getNativeNdsSram,
  getNativeNdsState,
  loadNativeNdsState,
  encodeBytesToBase64,
} from './services/emulator/nativeNds';
import {
  isValidMelonDsState,
  sendWasmMelonNdsButton,
  setWasmMelonNdsFastForward,
  setWasmMelonNdsMuted,
  stopWasmMelonNds,
  getWasmMelonNdsSram,
  getWasmMelonNdsState,
  loadWasmMelonNdsState,
  getWasmMelonNdsFps,
  captureWasmMelonNdsScreenshot,
} from './services/emulator/wasmMelonNds';
import { isDsv, dsvToRawSrm } from './services/emulator/ndsSaveFormat';
import { THEMES, ACCENT_COLORS, normalizeThemeId, normalizeAccentId } from './constants/themes';
import type { AccentColorId } from './constants/themes';
import {
  EMU_INPUT_MAP,
  PAD_KEYS,
} from './constants/controls';
import { usePadLayoutState } from './hooks/usePadLayoutState';
import { idbGetEntriesByPrefix, idbPut, idbGet, idbDelete, idbDeleteGameData } from './services/storage/idb';
import { soundFX } from './services/audio/synth';
import { haptics } from './services/haptics';
import { createEmptySlotsForGame, downloadBinaryFile } from './services/storage/saveSlots';
import { normalizeBinaryData } from './services/storage/binary';
import {
  markLocalSaveModified,
  onDataUpdated,
  subscribeSyncStatus,
  mergeAndDeduplicateGames,
  CloudSyncStatus,
  getSyncCode,
  syncNow,
  recordDeletedGame,
  unrecordDeletedGame,
  recordDeletedItem,
  getDeletedGameIds,
  setGameplayActive,
  SETTINGS_SYNC_KEY,
  fetchRomFromCloud,
  getCachedUserProfile,
  hasValidToken,
} from './cloudSync';
import { onBackupApplied } from './services/backup';

import { LibraryView } from './components/library/LibraryView';
import { InGameView } from './components/emulator/InGameView';
import { SettingsModal } from './components/modals/SettingsModal';
import { SaveSlotsModal } from './components/modals/SaveSlotsModal';
import { CloudSyncModal } from './components/modals/CloudSyncModal';
import { ControlsModal } from './components/modals/ControlsModal';
import { MissingRomModal } from './components/modals/MissingRomModal';
import { PatchManagerModal } from './components/modals/PatchManagerModal';
import { CartridgeInstallOverlay } from './components/common/CartridgeInstallOverlay';
import { identifyRomBytesAsync } from './services/romIdentity';
import type { RendererDiagnosticsSnapshot } from './renderer/types';
import {
  derivedRomKey,
  backupGameSavesBeforeEnhancement,
  commitDerivedRomAtomically,
  rollbackToPreviousDerivedRom,
} from './services/romEnhancement';
import { autoFetchAndCacheBoxart } from './services/boxartResolver';
import { isZipFile, isZipBuffer, extractRomsFromZip, isRarFile, isRarBuffer, extractRomsFromRar } from './services/romArchive';
import { useGamepadInput } from './hooks/useGamepadInput';

const APP_VERSION = pkg.version;
const RELEASES_API_URL = 'https://api.github.com/repos/kurixutian/retro-station/releases/latest';
const TAGS_API_URL = 'https://api.github.com/repos/kurixutian/retro-station/tags?per_page=10';
const UPDATE_CHECK_COOLDOWN_MS = 60 * 60 * 1000;
const INITIAL_GAMES: Game[] = [];

function isNewerSemver(remoteTag: string, currentVersion: string): boolean {
  const parse = (v: string) =>
    v.replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const r = parse(remoteTag);
  const c = parse(currentVersion);
  for (let i = 0; i < Math.max(r.length, c.length); i++) {
    const rv = r[i] || 0;
    const cv = c[i] || 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function sanitizeGameList(rawList: any[]): Game[] {
  if (!Array.isArray(rawList)) return [];
  const deletedSet = new Set(getDeletedGameIds());
  const filtered = rawList.filter((g) => g && g.id && !deletedSet.has(g.id));
  const deduped = mergeAndDeduplicateGames(filtered, [], false);
  return deduped.map((g) => ({
    ...g,
    subtitle: (g.subtitle || g.system || '').replace(/\s*•\s*Auto-Detected Core/i, '')
  }));
}

interface SlotUpdateRecord {
  gId: string;
  slotN: number;
  key: string;
  val: any;
}

function applySlotUpdates(
  prev: Record<string, SaveSlot[]>,
  updates: SlotUpdateRecord[]
): Record<string, SaveSlot[]> {
  const next = { ...prev };
  let knownGames: any[] = [];
  try {
    knownGames = JSON.parse(localStorage.getItem('retro_games') || '[]') || [];
  } catch (e) {}

  for (const { gId, slotN, key, val } of updates) {
    const targetIds = new Set<string>([gId]);
    // Also map to any local game that matches by aliasIds, crc32, fileName, or title
    if (Array.isArray(knownGames)) {
      for (const g of knownGames) {
        if (!g?.id) continue;
        if (Array.isArray(g.aliasIds) && g.aliasIds.includes(gId)) {
          targetIds.add(String(g.id));
          continue;
        }
        if (
          val &&
          ((val.crc32 && g.crc32 && String(val.crc32).toLowerCase() === String(g.crc32).toLowerCase()) ||
            (val.fileName && g.fileName && String(val.fileName).toLowerCase() === String(g.fileName).toLowerCase()) ||
            (val.gameTitle && g.title && String(val.gameTitle).toLowerCase() === String(g.title).toLowerCase()))
        ) {
          targetIds.add(String(g.id));
        }
      }
    }

    for (const targetId of Array.from(targetIds)) {
      const list = next[targetId] || createEmptySlotsForGame(targetId);
      const updatedSlot: SaveSlot = val
        ? {
            slot: slotN,
            empty: false,
            label: val.label || `Slot #${slotN}`,
            timestamp: val.timestamp || '',
            score: 0,
            frame: 0,
            screenshot: val.screenshot || null,
            stateData: {
              version: 'EJS_STATE',
              gameId: targetId,
              timestamp: val.timestamp,
              lazyIdbKey: key,
            },
          }
        : {
            slot: slotN,
            empty: true,
            label: 'Empty Slot',
            timestamp: null,
            score: 0,
            frame: 0,
            screenshot: null,
            stateData: null,
          };
      const exists = list.some((s) => s.slot === slotN);
      next[targetId] = exists
        ? list.map((s) => (s.slot === slotN ? updatedSlot : s))
        : [...list, updatedSlot].sort((a, b) => a.slot - b.slot);
    }
  }
  return next;
}

function parseStateSlotKey(key: string): { gId: string; slotN: number } | null {
  const parts = key.split(':');
  const slotN = parseInt(parts[parts.length - 1], 10);
  if (!Number.isFinite(slotN) || slotN <= 0) return null;
  const maybeEngine = parts.length >= 4 ? parts[parts.length - 2] : '';
  const isUnifiedMelon = maybeEngine === 'melonds';
  const isLegacyEngine = maybeEngine === 'native-melondsds' || maybeEngine === 'wasm-desmume2015';
  if (isLegacyEngine) {
    if (!isNativeNdsSupported() || maybeEngine !== 'native-melondsds') return null;
  }
  const gId = isUnifiedMelon || isLegacyEngine
    ? parts.slice(1, parts.length - 2).join(':')
    : parts.slice(1, parts.length - 1).join(':');
  if (!gId) return null;
  return { gId, slotN };
}

async function readSavedSlotsFromIdb(): Promise<SlotUpdateRecord[]> {
  const entries = await idbGetEntriesByPrefix('state:');
  const pendingSlots: SlotUpdateRecord[] = [];
  for (const [key, val] of entries) {
    const parsed = parseStateSlotKey(key);
    if (val && parsed) {
      pendingSlots.push({ gId: parsed.gId, slotN: parsed.slotN, key, val });
    }
  }
  return pendingSlots;
}

function getStateSlotKey(gameId: string, core: string | undefined, slotNumber: number): string {
  if (isNdsCore(core)) {
    return `state:${gameId}:melonds:${slotNumber}`;
  }
  return `state:${gameId}:${slotNumber}`;
}

const STUB_GAME: Game = {
  id: 'none',
  title: '',
  fileName: '',
  core: 'gambatte',
  system: '',
  shortSystem: '',
  engineType: 'pokegold',
  real: false
};

export default function App() {
  // Navigation View: 'home' (Netflix Library) | 'ingame' (Vertical Handheld)
  const [currentView, setCurrentView] = useState<'home' | 'ingame'>('home');
  const [patchManagerOpen, setPatchManagerOpen] = useState(false);
  const [patchTargetGameId, setPatchTargetGameId] = useState<string | null>(null);

  // Games Library & Filter State
  const [games, setGames] = useState<Game[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('retro_games') || 'null');
      if (Array.isArray(saved)) {
        return sanitizeGameList(saved);
      }
    } catch (e) {}
    return INITIAL_GAMES;
  });

  const [activeGame, setActiveGame] = useState<Game>(STUB_GAME);
  const [isMuted, setIsMuted] = useState(false);
  const emuFrameRef = useRef<HTMLIFrameElement | null>(null);
  const pendingStateRef = useRef<any>(null);
  const pendingSrmRef = useRef<any>(null);
  const pendingRtcRef = useRef<any>(null);
  const hasUserInteractedRef = useRef(false);
  const [romUrl, setRomUrl] = useState<string | null>(null);
  const [initialNativeSramBase64, setInitialNativeSramBase64] = useState<string | undefined>(undefined);
  const [initialNativeState, setInitialNativeState] = useState<Uint8Array | undefined>(undefined);
  const [initialWasmNdsSram, setInitialWasmNdsSram] = useState<Uint8Array | undefined>(undefined);
  const prevRomUrlRef = useRef<string | null>(null);
  useEffect(() => {
    if (prevRomUrlRef.current && prevRomUrlRef.current !== romUrl) {
      URL.revokeObjectURL(prevRomUrlRef.current);
    }
    prevRomUrlRef.current = romUrl;
    return () => {
      if (prevRomUrlRef.current) {
        URL.revokeObjectURL(prevRomUrlRef.current);
      }
    };
  }, [romUrl]);
  const [searchQuery, setSearchQuery] = useState('');
  const [systemFilter, setSystemFilter] = useState('ALL');
  const [showSearch, setShowSearch] = useState(false);

  // Per-Game Isolated Save State Slots Dictionary: { [gameId]: [Slot1, Slot2, Slot3, Slot4] }
  const [savesByGameId, setSavesByGameId] = useState<Record<string, SaveSlot[]>>(() => {
    const initialMap: Record<string, SaveSlot[]> = {};
    let gList: Game[] = [];
    try { gList = JSON.parse(localStorage.getItem('retro_games') || '[]') || []; } catch (e) {}
    gList.forEach((g) => {
      initialMap[g.id] = createEmptySlotsForGame(g.id);
    });
    return initialMap;
  });

  const [slotNamesByGameId, setSlotNamesByGameId] = useState<Record<string, Record<number, string>>>(() => {
    try {
      return JSON.parse(localStorage.getItem('retro_slot_names') || '{}') || {};
    } catch (e) {
      return {};
    }
  });

  const renameGameSlot = useCallback((gameId: string, slotNum: number, name: string) => {
    setSlotNamesByGameId((prev) => {
      const forGame = { ...(prev[gameId] || {}) };
      if (name) forGame[slotNum] = name;
      else delete forGame[slotNum];
      const next = { ...prev, [gameId]: forGame };
      try {
        localStorage.setItem('retro_slot_names', JSON.stringify(next));
      } catch (e) {}
      return next;
    });
  }, []);

  // Custom cartridge artwork override → idb `cover:` key (already wired into the
  // cloud-sync + backup item pipeline) + immediate state for live render.
  const setGameCustomCover = useCallback((gameId: string, dataUrl: string | null) => {
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, customCover: dataUrl || undefined } : g))
    );
    setDetailGame((d) => (d?.id === gameId ? { ...d, customCover: dataUrl || undefined } : d));
    setActiveGame((a) => (a.id === gameId ? { ...a, customCover: dataUrl || undefined } : a));
    if (dataUrl) {
      idbPut(`cover:${gameId}`, dataUrl)
        .then(() => markLocalSaveModified(`cover:${gameId}`))
        .catch(() => {});
    } else {
      recordDeletedItem(`cover:${gameId}`);
      idbDelete(`cover:${gameId}`)
        .then(() => markLocalSaveModified(`cover:${gameId}`))
        .catch(() => {});
    }
  }, []);

  // Boot hydration: pull synced covers for games without a runtime customCover.
  const hydratedCoverIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const pending = games.filter((g) => !g.customCover && !hydratedCoverIdsRef.current.has(g.id));
      if (pending.length === 0) return;
      pending.forEach((g) => hydratedCoverIdsRef.current.add(g.id));
      const found: Record<string, string> = {};
      await Promise.all(
        pending.map(async (g) => {
          try {
            const val = await idbGet(`cover:${g.id}`);
            if (
              typeof val === 'string' &&
              (val.startsWith('data:image') || val.startsWith('https://') || val.startsWith('http://'))
            ) {
              found[g.id] = val;
            }
          } catch (e) {}
        })
      );
      if (cancelled || Object.keys(found).length === 0) return;
      setGames((prev) =>
        prev.map((g) => (found[g.id] && !g.customCover ? { ...g, customCover: found[g.id] } : g))
      );
    })();
    return () => { cancelled = true; };
  }, [games]);

  // Modals & Drawers
  const [detailGame, setDetailGame] = useState<Game | null>(null);
  const [globalSettingsOpen, setGlobalSettingsOpen] = useState(false);
  const [controlsModalOpen, setControlsModalOpen] = useState(false);
  const [inGameMenuOpen, setInGameMenuOpen] = useState(false);
  const [inGameSaveModalMode, setInGameSaveModalMode] = useState<'save' | 'load' | null>(null);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<CloudSyncStatus>('unlinked');
  const [missingRomData, setMissingRomData] = useState<{ game: Game; optionalStateData?: any } | null>(null);
  const [cartridgeLoading, setCartridgeLoading] = useState<{ title?: string; mode: 'install' | 'insert' } | null>(null);
  const missingRomDataRef = useRef(missingRomData);
  useEffect(() => {
    missingRomDataRef.current = missingRomData;
  }, [missingRomData]);

  const launchGameRef = useRef<((game: Game, optionalStateData?: any, opts?: { ignoreAutosave?: boolean }) => void) | null>(null);
  const launchSeqRef = useRef(0);

  useEffect(() => {
    const unsub = subscribeSyncStatus((st) => setCloudStatus(st));
    return () => unsub();
  }, []);

  // Auto-sync on startup if a Sync Code is linked
  useEffect(() => {
    const code = getSyncCode();
    if (code && typeof navigator !== 'undefined' && navigator.onLine) {
      syncNow().catch((err) => console.warn('[CloudSync] Startup sync warning:', err));
    }
  }, []);

  // Restore library from IndexedDB if localStorage was empty
  useEffect(() => {
    let hasSavedGames = false;
    try {
      const raw = localStorage.getItem('retro_games');
      const parsed = raw ? JSON.parse(raw) : null;
      hasSavedGames = Array.isArray(parsed) && parsed.some((g: any) => g && g.real && g.id !== 'pokemon_gold');
    } catch (e) {}

    if (!hasSavedGames) {
      idbGet('library_games').then((saved) => {
        if (Array.isArray(saved) && saved.length > 0) {
          setGames((prev) => sanitizeGameList([...prev, ...saved]));
        }
      }).catch(() => {});
    }
  }, []);

  useEffect(() => {
    const refreshGameList = async () => {
      try {
        const applyGameList = (list: any[]) => {
          if (!Array.isArray(list)) return;
          const sanitized = sanitizeGameList(list);
          setGames(sanitized);
          setSavesByGameId((prev) => {
            const next = { ...prev };
            sanitized.forEach((g) => {
              if (!next[g.id]) next[g.id] = createEmptySlotsForGame(g.id);
            });
            return next;
          });
          // Re-bind any save states in IndexedDB (including alias IDs) to the updated game list
          readSavedSlotsFromIdb()
            .then((pendingSlots) => {
              if (pendingSlots.length > 0) {
                setSavesByGameId((prev) => applySlotUpdates(prev, pendingSlots));
              }
            })
            .catch(() => {});
        };

        const [saved, idbList] = await Promise.all([
          Promise.resolve().then(() => {
            try {
              return JSON.parse(localStorage.getItem('retro_games') || 'null');
            } catch {
              return null;
            }
          }),
          idbGet('library_games').catch(() => null),
        ]);

        const combined = [
          ...(Array.isArray(saved) ? saved : []),
          ...(Array.isArray(idbList) ? idbList : []),
        ];
        if (combined.length > 0) {
          applyGameList(combined);
        }
      } catch (e) {}
    };

    const handleUpdatedKeys = (keys: string[]) => {
      if (
        keys.includes('retro_games') ||
        keys.includes('library_games') ||
        keys.includes('retro_deleted_games') ||
        keys.includes('deleted_games')
      ) {
        refreshGameList();
      }
      // Live settings application when preferences arrive from Drive
      if (keys.includes(SETTINGS_SYNC_KEY)) {
        try {
          const t = localStorage.getItem('retro_theme');
          if (t) setThemeId(normalizeThemeId(t));
          const a = localStorage.getItem('retro_accent');
          if (a) setAccentId(normalizeAccentId(a));
        } catch (e) {}
        setShaders((prev: Record<string, any>) => {
          try {
            const saved = localStorage.getItem('retro_shaders');
            if (!saved) return prev;
            const incoming = { ...prev, ...JSON.parse(saved) };
            return JSON.stringify(incoming) === JSON.stringify(prev) ? prev : incoming;
          } catch (err) {
            return prev;
          }
        });
      }
      const coverKeys = keys.filter((k) => k.startsWith('cover:'));
      if (coverKeys.length > 0) {
        (async () => {
          const found: Record<string, string> = {};
          for (const key of coverKeys) {
            const gId = key.slice('cover:'.length);
            const val = await idbGet(key).catch(() => null);
            if (
              gId &&
              typeof val === 'string' &&
              (val.startsWith('data:image') || val.startsWith('https://') || val.startsWith('http://'))
            ) {
              found[gId] = val;
            }
          }
          if (Object.keys(found).length > 0) {
            setGames((prev) =>
              prev.map((g) => (found[g.id] ? { ...g, customCover: found[g.id] } : g))
            );
            setDetailGame((d) => (d && found[d.id] ? { ...d, customCover: found[d.id] } : d));
          }
        })();
      }
      const stateKeys = keys.filter((k) => k.startsWith('state:'));
      if (stateKeys.length > 0) {
        (async () => {
          const updates: Array<{ gId: string; slotN: number; key: string; val: any }> = [];
          for (const key of stateKeys) {
            const parsed = parseStateSlotKey(key);
            if (!parsed) continue;
            const val = await idbGet(key).catch(() => null);
            updates.push({ gId: parsed.gId, slotN: parsed.slotN, key, val });
          }
          if (updates.length > 0) {
            setSavesByGameId((prev) => applySlotUpdates(prev, updates));
          }
        })();
      }

      // If a ROM was pulled while the user had MissingRomModal open, launch automatically!
      const romKeys = keys.filter((k) => k.startsWith('rom:'));
      if (romKeys.length > 0 && missingRomDataRef.current) {
        const curMissing = missingRomDataRef.current;
        if (romKeys.includes(`rom:${curMissing.game.id}`)) {
          setMissingRomData(null);
          showToast(`ROM downloaded from Cloud Vault! Launching ${curMissing.game.title}...`);
          launchGameRef.current?.(curMissing.game, curMissing.optionalStateData);
        }
      }
    };

    const unsubSync = onDataUpdated(handleUpdatedKeys);
    const unsubBackup = onBackupApplied(handleUpdatedKeys);

    return () => {
      unsubSync();
      unsubBackup();
    };
  }, []);

  // Theme & Combinable Shader Pipeline State (Auto-saved to localStorage)
  const [themeId, setThemeId] = useState<'midnight' | 'trooper'>(() => {
    try {
      return normalizeThemeId(localStorage.getItem('retro_theme'));
    } catch (e) {
      return 'midnight';
    }
  });

  const [accentId, setAccentId] = useState<AccentColorId>(() => {
    try {
      return normalizeAccentId(localStorage.getItem('retro_accent'));
    } catch (e) {
      return 'emerald';
    }
  });

  const [shaders, setShaders] = useState<Record<string, any>>(() => {
    const defaultShaders: Record<string, any> = {
      scanlines: true,
      rgbBloom: true,
      bezelVignette: true,
      crtCurve: true,
      gbGrid: false,
      amoled: false,
      experimentalGraphics: true,
      edgeToEdge: false,
      hdr3d: false,
      visualMode: 'original',
      scalingMode: 'nearest',
      integerScale: false,
      coreColorCorrection: true,
      sharpen: 0,
      bloom: 0,
      vignette: 0,
      colorCorrection: false,
      colorProfile: 'off',
      rendererQuality: 'high',
    };
    try {
      const saved = localStorage.getItem('retro_shaders');
      return saved ? { ...defaultShaders, ...JSON.parse(saved) } : defaultShaders;
    } catch (e) {
      return defaultShaders;
    }
  });

  const [hapticsEnabled, setHapticsEnabled] = useState(() => haptics.isEnabled());
  const [profileRev, setProfileRev] = useState(0);
  const settingsSyncTimerRef = useRef<any>(null);
  const scheduleSettingsSync = useCallback(() => {
    if (settingsSyncTimerRef.current) clearTimeout(settingsSyncTimerRef.current);
    settingsSyncTimerRef.current = setTimeout(() => {
      markLocalSaveModified(SETTINGS_SYNC_KEY).catch(() => {});
    }, 600);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('retro_theme', themeId); } catch (e) {}
  }, [themeId]);

  useEffect(() => {
    try { localStorage.setItem('retro_shaders', JSON.stringify(shaders)); } catch (e) {}
  }, [shaders]);

  // Restore saved slots from IndexedDB on startup
  useEffect(() => {
    readSavedSlotsFromIdb()
      .then((pendingSlots) => {
        if (pendingSlots.length > 0) {
          setSavesByGameId((prev) => applySlotUpdates(prev, pendingSlots));
        }
      })
      .catch(() => {});
  }, []);

  // In-Game Emulation Runtime State
  const [isPaused, setIsPaused] = useState(false);

  const [isRewinding, setIsRewinding] = useState(false);
  // 0 = off; 2 / 4 / 8 / 16 = fast-forward multiplier
  const [ffSpeed, setFfSpeed] = useState<number>(0);
  const isNdsActive = isNdsCore(activeGame?.core);
  const isNativeNdsActive = isNdsActive && isNativeNdsSupported();
  const isWasmMelonNdsActive = isNdsActive && !isNativeNdsSupported();
  const currentSystemKey = isNdsActive ? 'nds' : 'default';

  useEffect(() => {
    const active = currentView === 'ingame' && !isPaused;
    (window as any).__retroGameplayActive = currentView === 'ingame';
    setGameplayActive(active);
    return () => {
      if (currentView !== 'ingame') {
        (window as any).__retroGameplayActive = false;
        setGameplayActive(false);
      }
    };
  }, [currentView, isPaused]);

  const {
    hidePad,
    setHidePad,
    slotPortrait,
    switchSlotPortrait,
    slotLandscape,
    switchSlotLandscape,
    padLayoutPortrait,
    setPadLayoutPortrait,
    padLayoutLandscape,
    setPadLayoutLandscape,
    customizing,
    setCustomizing,
    selectedPad,
    setSelectedPad,
  } = usePadLayoutState(currentSystemKey);
  const deckRef = useRef<HTMLDivElement | null>(null);

  const [recentGameIds, setRecentGameIds] = useState<string[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('retro_recent_games') || '[]');
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });

  const recordRecentGame = useCallback((gameId: string) => {
    setRecentGameIds((prev) => {
      const next = [gameId, ...prev.filter((id) => id !== gameId)].slice(0, 10);
      try {
        localStorage.setItem('retro_recent_games', JSON.stringify(next));
      } catch (e) {}
      return next;
    });
  }, []);

  const isFirstMountRef = useRef(true);

  useEffect(() => {
    // Durable backup to IndexedDB so libraries exceeding localStorage 5MB quota never get lost
    const userImportedOnly = games.filter((g) => g.real && g.id !== 'pokemon_gold');
    if (!isFirstMountRef.current || userImportedOnly.length > 0) {
      idbPut('library_games', userImportedOnly).catch(() => {});
    }

    try {
      const gamesForStorage = games.map((g) =>
        g.customCover && g.customCover.startsWith('data:')
          ? { ...g, customCover: undefined }
          : g
      );
      localStorage.setItem('retro_games', JSON.stringify(gamesForStorage));
      if (isFirstMountRef.current) {
        isFirstMountRef.current = false;
        return;
      }
      if (games.length > 0) {
        markLocalSaveModified('library_games');
        markLocalSaveModified('retro_games');
      }
    } catch (e) {
      console.warn('[Storage] localStorage quota reached; library preserved in IndexedDB');
    }
  }, [games]);

  const getEmu = () => {
    try { return (emuFrameRef.current?.contentWindow as any)?.EJS_emulator || null; } catch (e) { return null; }
  };

  const sendKey = useCallback((name: string, down: boolean) => {
    if (down) {
      hasUserInteractedRef.current = true;
    }
    if (isNativeNdsActive) {
      sendNativeNdsButton(name, down).catch(() => {});
      return;
    }
    if (isWasmMelonNdsActive) {
      sendWasmMelonNdsButton(name, down);
      return;
    }
    const win = emuFrameRef.current?.contentWindow as any;
    if (!win) return;

    const idx = EMU_INPUT_MAP[name];
    try {
      if (idx !== undefined && typeof win.setButtonBit === 'function') {
        win.setButtonBit(idx, down);
        return;
      }
      if (typeof win.simulateButton === 'function') {
        win.simulateButton(name, down);
        return;
      }
      if (idx !== undefined) {
        const emu = win.EJS_emulator;
        if (emu?.gameManager && typeof emu.gameManager.simulateInput === 'function') {
          emu.gameManager.simulateInput(0, idx, down ? 1 : 0);
          return;
        }
      }
    } catch (e) {
      console.error(e);
    }

    const k = PAD_KEYS[name];
    if (k) {
      try {
        const target = win.document.getElementById('game') || win.document.querySelector('canvas') || win;
        const ev = new win.KeyboardEvent(down ? 'keydown' : 'keyup', {
          key: k[0],
          code: k[0],
          bubbles: true,
          cancelable: true
        });
        Object.defineProperty(ev, 'keyCode', { get: () => k[1] });
        Object.defineProperty(ev, 'which', { get: () => k[1] });
        target.dispatchEvent(ev);
      } catch (e) {}
    }
  }, [isNativeNdsActive, isWasmMelonNdsActive]);

  const setButtonDown = useCallback((name: string) => {
    keysRef.current[name] = true;
    sendKey(name, true);
    if (['up', 'down', 'left', 'right'].includes(name)) {
      haptics.dpad();
    } else {
      haptics.tap();
    }
  }, [sendKey]);

  const setButtonUp = useCallback((name: string) => {
    keysRef.current[name] = false;
    sendKey(name, false);
  }, [sendKey]);

  const releaseAllKeys = useCallback(() => {
    for (const key of Object.keys(keysRef.current)) {
      if (keysRef.current[key]) {
        keysRef.current[key] = false;
        sendKey(key, false);
      }
    }
    setIsRewinding(false);
  }, [sendKey]);

  const ffSpeedRef = useRef(ffSpeed);
  ffSpeedRef.current = ffSpeed;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  useEffect(() => {
    let pendingStateTimer: ReturnType<typeof setTimeout> | null = null;
    const onMsg = (e: MessageEvent) => {
      if (e.source !== emuFrameRef.current?.contentWindow) return;
      if (e.data?.type === 'ejs-user-input') {
        hasUserInteractedRef.current = true;
        return;
      }
      if (e.data?.type === 'ejs-srm-update') {
        if (hasUserInteractedRef.current && activeGame?.id && e.data?.save) {
          let srmArr = normalizeBinaryData(e.data.save);
          if (srmArr) {
            if (isNdsCore(activeGame.core)) {
              try {
                srmArr = dsvToRawSrm(srmArr);
              } catch (err) {
                console.warn('[App] Skipping corrupt/unrecognized NDS save update:', err);
                return;
              }
            }
            idbPut(`srm:${activeGame.id}`, srmArr).catch(() => {});
            markLocalSaveModified(`srm:${activeGame.id}`).catch(() => {});
          }
        }
        return;
      }
      if (e.data?.type !== 'ejs-ready') return;
      const win = emuFrameRef.current?.contentWindow as any;
      const curMuted = isMutedRef.current;
      const curFfSpeed = ffSpeedRef.current;
      try { win?.setAudioMuted?.(curMuted); } catch (err) {}
      try { win?.setFastForward?.(curFfSpeed > 1, curFfSpeed > 1 ? curFfSpeed : 1); } catch (err) {}

      if (pendingStateRef.current) {
        const st = pendingStateRef.current;
        pendingStateRef.current = null;
        pendingSrmRef.current = null;
        pendingRtcRef.current = null;
        const stateToLoad = normalizeBinaryData(st);
        if (stateToLoad) {
          if (pendingStateTimer) clearTimeout(pendingStateTimer);
          pendingStateTimer = setTimeout(() => {
            pendingStateTimer = null;
            try {
              const w = emuFrameRef.current?.contentWindow as any;
              if (w?.loadStateData) {
                w.loadStateData(stateToLoad);
              } else if (w?.EJS_emulator?.gameManager?.loadState) {
                w.EJS_emulator.gameManager.loadState(stateToLoad);
              }
            } catch (err) {
              console.error('Failed to load pending state:', err);
            }
          }, 300);
        }
      } else if (pendingSrmRef.current || pendingRtcRef.current) {
        const srm = normalizeBinaryData(pendingSrmRef.current);
        const rtc = normalizeBinaryData(pendingRtcRef.current);
        pendingSrmRef.current = null;
        pendingRtcRef.current = null;
        try {
          win?.loadSrmData?.(srm, rtc);
        } catch (err) {
          console.error('Failed to load pending SRM/RTC:', err);
        }
      }
    };
    window.addEventListener('message', onMsg);
    return () => {
      window.removeEventListener('message', onMsg);
      if (pendingStateTimer) clearTimeout(pendingStateTimer);
    };
  }, [activeGame?.core, activeGame?.id]);

  const [fps, setFps] = useState(60);
  const [rendererDiags, setRendererDiags] = useState<RendererDiagnosticsSnapshot | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [toastActionUrl, setToastActionUrl] = useState<string | null>(null);
  const [availableUpdate, setAvailableUpdate] = useState<{ tag: string; url: string } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);

  const keysRef = useRef<Record<string, boolean>>({
    up: false,
    down: false,
    left: false,
    right: false,
    actionA: false,
    actionB: false,
    actionX: false,
    actionY: false,
    start: false,
    select: false,
  });

  const romInputRef = useRef<HTMLInputElement | null>(null);

  // Hold watchdog: some browser/emulator paths silently drop a latched button
  // mid-hold (tap works, hold dies). Re-assert every held key while playing;
  // simulateInput with the same value is idempotent, so this can't mispress.
  useEffect(() => {
    if (currentView !== 'ingame') return;
    const id = setInterval(() => {
      const win = emuFrameRef.current?.contentWindow as any;
      if (!win) return;
      for (const [name, held] of Object.entries(keysRef.current)) {
        if (held) sendKey(name, true);
      }
    }, 250);
    return () => clearInterval(id);
  }, [currentView, sendKey]);

  const baseTheme = THEMES[normalizeThemeId(themeId)] || THEMES.midnight;
  const isLightTheme = !!baseTheme.isLight;
  const accentDef = ACCENT_COLORS.find((c) => c.id === accentId) || ACCENT_COLORS[0];
  const activeAccent = isLightTheme ? accentDef.light : accentDef.dark;
  const theme = useMemo(
    () => ({ ...baseTheme, hex: activeAccent.hex }),
    [baseTheme, activeAccent.hex]
  );

  useEffect(() => {
    const root = document.documentElement;
    const isLight = !!theme.isLight;
    root.dataset.theme = theme.id;
    root.dataset.accent = accentDef.id;
    if (isLight) {
      root.classList.remove('dark');
      root.classList.add('light');
      root.style.colorScheme = 'light';
    } else {
      root.classList.remove('light');
      root.classList.add('dark');
      root.style.colorScheme = 'dark';
    }

    // Keep CSS accent tokens synced with the active theme mode + accent swatch
    root.style.setProperty('--accent', activeAccent.hex);
    root.style.setProperty('--accent-hover', activeAccent.hover);
    root.style.setProperty('--accent-fg', activeAccent.fg);
    root.style.setProperty('--accent-soft-bg', `color-mix(in srgb, ${activeAccent.hex} 14%, transparent)`);
    root.style.setProperty('--accent-soft-text', activeAccent.hex);
    root.style.setProperty('--accent-soft-border', `color-mix(in srgb, ${activeAccent.hex} 40%, transparent)`);
    root.style.setProperty('--accent-focus', `color-mix(in srgb, ${activeAccent.hex} 85%, transparent)`);
    root.style.setProperty('--accent-selection', `color-mix(in srgb, ${activeAccent.hex} 32%, transparent)`);

    const themeColor = isLight ? '#eae6dd' : (shaders.amoled ? '#000000' : '#0a0a0c');
    document.body.style.backgroundColor = themeColor;

    const metaThemeColor = document.querySelector('meta[name="theme-color"]');
    if (metaThemeColor) {
      metaThemeColor.setAttribute('content', themeColor);
    }
  }, [theme.id, theme.isLight, accentDef.id, activeAccent.hex, activeAccent.hover, activeAccent.fg, shaders.amoled]);

  const showToast = useCallback((msg: string, actionUrl: string | null = null) => {
    setToastActionUrl(actionUrl);
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = setTimeout(() => {
      setToastMessage(null);
      setToastActionUrl(null);
    }, toastActionUrl ? 6000 : 2600);
    return () => clearTimeout(t);
  }, [toastMessage, toastActionUrl]);

  const checkForUpdates = useCallback(
    async (manual = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (manual) showToast('Offline — unable to check for updates');
        return;
      }
      if (!manual) {
        try {
          const last = Number(localStorage.getItem('retro_update_checked_at') || '0');
          if (Date.now() - last < UPDATE_CHECK_COOLDOWN_MS) return;
          localStorage.setItem('retro_update_checked_at', String(Date.now()));
        } catch {}
      } else {
        setCheckingUpdate(true);
      }

      try {
        let bestTag: string | null = null;
        let bestUrl = 'https://github.com/kurixutian/retro-station/releases/latest';

        const relRes = await fetch(RELEASES_API_URL, {
          headers: { Accept: 'application/vnd.github+json' },
          cache: 'no-store',
        });
        if (relRes.ok) {
          const relData = await relRes.json();
          if (relData?.tag_name && isNewerSemver(String(relData.tag_name), APP_VERSION)) {
            bestTag = String(relData.tag_name);
            if (typeof relData.html_url === 'string') bestUrl = relData.html_url;
          }
        }

        if (!bestTag) {
          const tagsRes = await fetch(TAGS_API_URL, {
            headers: { Accept: 'application/vnd.github+json' },
            cache: 'no-store',
          });
          if (tagsRes.ok) {
            const tagsData = await tagsRes.json();
            if (Array.isArray(tagsData)) {
              for (const t of tagsData) {
                const name = String(t?.name || '');
                if (isNewerSemver(name, bestTag || APP_VERSION)) {
                  bestTag = name;
                  bestUrl = `https://github.com/kurixutian/retro-station/releases/tag/${encodeURIComponent(name)}`;
                }
              }
            }
          } else if (!relRes.ok && manual) {
            showToast('Unable to check for updates right now');
            return;
          }
        }

        if (bestTag) {
          setAvailableUpdate({ tag: bestTag, url: bestUrl });
          showToast(`Update ${bestTag} available — tap to view`, bestUrl);
        } else {
          setAvailableUpdate(null);
          if (manual) {
            showToast(`You're on the latest version (v${APP_VERSION})`);
          }
        }
      } catch {
        if (manual) showToast('Unable to check for updates right now');
      } finally {
        if (manual) setCheckingUpdate(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    checkForUpdates(false);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        checkForUpdates(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [checkForUpdates]);

  const applyTheme = (id: string) => {
    const normalized = normalizeThemeId(id);
    setThemeId(normalized);
    try { localStorage.setItem('retro_theme', normalized); } catch (e) {}
    markLocalSaveModified(SETTINGS_SYNC_KEY).catch(() => {});
    showToast(`Theme Applied: ${THEMES[normalized]?.name || normalized}`);
  };

  const applyAccent = (id: AccentColorId) => {
    const normalized = normalizeAccentId(id);
    setAccentId(normalized);
    try { localStorage.setItem('retro_accent', normalized); } catch (e) {}
    markLocalSaveModified(SETTINGS_SYNC_KEY).catch(() => {});
    const label = ACCENT_COLORS.find((c) => c.id === normalized)?.name || normalized;
    showToast(`Accent Color: ${label}`);
  };

  const toggleShader = (key: string) => {
    setShaders((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      try { localStorage.setItem('retro_shaders', JSON.stringify(next)); } catch (e) {}
      if (key === 'amoled') {
        showToast(next.amoled ? 'AMOLED Battery Saver Activated (Pure Black)' : 'AMOLED Mode Disabled');
      } else if (key === 'edgeToEdge') {
        showToast(next.edgeToEdge ? 'Edge-to-Edge Bezel-less Screen: Enabled' : 'Edge-to-Edge Screen: Disabled (Standard Bezel)');
      } else if (key === 'colorCorrection') {
        showToast(next.colorCorrection ? 'RetroArch Colors: Vivid Saturation & Contrast' : 'RetroArch Colors: Disabled (Raw RGB)');
      } else if (key === 'hdr3d') {
        next.visualMode = next.hdr3d ? 'tier1' : 'original';
        showToast(next.hdr3d ? 'Visual Mode: Pixel Enhanced (Tier 1)' : 'Visual Mode: Original (Raw Core)');
      }
      return next;
    });
    scheduleSettingsSync();
  };

  const updateShaderPatch = useCallback(
    (patch: Record<string, any>, toastMsg?: string, targetGameId?: string | null) => {
      setShaders((prev) => {
        let next: Record<string, any>;
        if (targetGameId) {
          const perGame = { ...(prev.perGame || {}) };
          if (patch._clearGameOverride) {
            delete perGame[targetGameId];
          } else {
            perGame[targetGameId] = { ...(perGame[targetGameId] || {}), ...patch };
          }
          next = { ...prev, perGame };
        } else {
          next = { ...prev, ...patch };
        }
        try { localStorage.setItem('retro_shaders', JSON.stringify(next)); } catch (e) {}
        return next;
      });
      if (toastMsg) showToast(toastMsg);
      scheduleSettingsSync();
    },
    [showToast, scheduleSettingsSync]
  );

  const setColorProfile = (profile: string) => {
    setShaders((prev) => {
      const next = { ...prev, colorProfile: profile, colorCorrection: profile !== 'off' };
      try { localStorage.setItem('retro_shaders', JSON.stringify(next)); } catch (e) {}
      showToast(`Color Profile: ${profile.toUpperCase()}`);
      return next;
    });
    scheduleSettingsSync();
  };

  const toggleAudio = () => {
    const next = !isMuted;
    setIsMuted(next);
    soundFX.muted = next;
    try {
      if (isNativeNdsActive) {
        setNativeNdsMuted(next).catch(() => {});
        showToast(next ? 'Game Audio Muted' : 'Game Audio On');
        return;
      }
      if (isWasmMelonNdsActive) {
        setWasmMelonNdsMuted(next);
        showToast(next ? 'Game Audio Muted' : 'Game Audio On');
        return;
      }
      const win = emuFrameRef.current?.contentWindow as any;
      win?.setAudioMuted?.(next);
      const emu = getEmu();
      if (emu) {
        if (typeof emu.setVolume === 'function') emu.setVolume(next ? 0 : 1);
        if (emu.gameManager && typeof emu.gameManager.setVolume === 'function') emu.gameManager.setVolume(next ? 0 : 1);
      }
    } catch (e) {}
    showToast(next ? 'Game Audio Muted' : 'Game Audio On');
  };

  const handleRomSelectedForMissingGame = async (file: File, fromCloud?: boolean) => {
    if (!missingRomData) return;
    const { game, optionalStateData } = missingRomData;
    try {
      if (fromCloud) {
        setMissingRomData(null);
        showToast(`Downloaded ROM for ${game.title}! Launching...`);
        launchGame(game, optionalStateData);
        return;
      }

      let romFile = file;
      let isZip = isZipFile(file);
      let isRar = isRarFile(file);
      if (!isZip && !isRar) {
        const header = new Uint8Array(await file.slice(0, 7).arrayBuffer());
        if (isZipBuffer(header)) isZip = true;
        else if (isRarBuffer(header)) isRar = true;
      }

      if (isZip) {
        setCartridgeLoading({ title: game.title, mode: 'install' });
        const extracted = await extractRomsFromZip(file);
        if (!extracted.length) {
          showToast('No supported ROM found in zip file');
          return;
        }
        const match =
          extracted.find((r) => r.name.toLowerCase() === game.fileName?.toLowerCase()) ||
          extracted.find((r) => r.name.toLowerCase().includes(game.title.toLowerCase())) ||
          extracted[0];
        romFile = match;
      } else if (isRar) {
        setCartridgeLoading({ title: game.title, mode: 'install' });
        const extracted = await extractRomsFromRar(file);
        if (!extracted.length) {
          showToast('No supported ROM found in RAR archive');
          return;
        }
        const match =
          extracted.find((r) => r.name.toLowerCase() === game.fileName?.toLowerCase()) ||
          extracted.find((r) => r.name.toLowerCase().includes(game.title.toLowerCase())) ||
          extracted[0];
        romFile = match;
      }

      await idbPut(game.id, romFile);
      // Make the restored ROM available in the cloud vault (if ROM sync is on)
      markLocalSaveModified(`rom:${game.id}`).catch(() => {});
      setMissingRomData(null);
      showToast(`Linked ROM for ${game.title}! Launching...`);
      launchGame(game, optionalStateData);
    } catch (e) {
      showToast('Could not store ROM file on this device');
    } finally {
      setCartridgeLoading(null);
    }
  };

  const deleteRom = useCallback(async (gameId: string) => {
    // 1. Record tombstone so this game never resurrects across devices
    recordDeletedGame(gameId);

    // 2. Clean up all IndexedDB keys for this game
    await idbDeleteGameData(gameId);

    // 3. Update state (persistence useEffect syncs localStorage and IDB)
    setGames((prev) => prev.filter((g) => g.id !== gameId));

    setSavesByGameId((prev) => {
      const next = { ...prev };
      delete next[gameId];
      return next;
    });

    setDetailGame((d) => (d?.id === gameId ? null : d));
    setActiveGame((a) => {
      if (a?.id === gameId) {
        setCurrentView('home');
        return STUB_GAME;
      }
      return a;
    });

    // 4. Mark modified to trigger instant sync
    markLocalSaveModified('retro_games');
    markLocalSaveModified('library_games');
    markLocalSaveModified('retro_deleted_games');

    showToast('ROM deleted from library');
  }, [showToast]);

  const renameGame = useCallback((gameId: string, newTitle: string) => {
    const trimmed = newTitle.trim();
    if (!trimmed) return;
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, customTitle: trimmed } : g))
    );
    setDetailGame((d) => (d?.id === gameId ? { ...d, customTitle: trimmed } : d));
    setActiveGame((a) => (a.id === gameId ? { ...a, customTitle: trimmed } : a));
    markLocalSaveModified('retro_games');
    markLocalSaveModified('library_games');
    showToast('Game renamed');
  }, [showToast]);

  const importRomFiles = async (files: File[], isPatched = false) => {
    if (!files.length) return;

    const cartridgeTones = [
      'bg-[#18181c]',
      'bg-[#1c1a18]',
      'bg-[#161a1a]',
      'bg-[#1f1b20]'
    ];

    const coreToEngine: Record<string, string> = {
      gambatte: 'pokegold',
      fceumm: 'cyberrun',
      snes9x: 'starblade',
      genesis_plus_gx: 'starblade',
      mgba: 'neondrift',
    };

    const newGamesToAdd: { game: Game; file: File; detected: any }[] = [];

    for (let index = 0; index < files.length; index++) {
      const file = files[index];
      const parts = file.name.split('.');
      const ext = parts.length > 1 ? parts.pop()!.toLowerCase() : 'gbc';
      const detected = CORE_MAP[ext] || {
        core: 'gambatte',
        system: `Custom ROM (${ext.toUpperCase()})`,
        shortSystem: ext.toUpperCase().slice(0, 4),
        badgeColor: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
      };

      const fullBytes = new Uint8Array(await file.arrayBuffer());
      const romIdentity = await identifyRomBytesAsync(fullBytes, detected.shortSystem);
      const crcHex = romIdentity.crc32;
      const engineType = coreToEngine[detected.core] || 'pokegold';
      const coverGradient = cartridgeTones[(games.length + index) % cartridgeTones.length];
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ');

      const existingGame = games.find(
        (g: any) =>
          (g.crc32 && String(g.crc32).toLowerCase() === String(crcHex).toLowerCase()) ||
          (!g.crc32 && g.fileName && g.fileName.toLowerCase() === file.name.toLowerCase())
      );

      const deterministicId =
        existingGame?.id ||
        (crcHex && crcHex !== '0x00000000' ? `rom_${String(crcHex).toLowerCase()}` : `rom_${Date.now()}_${index}`);

      const newGame: Game = {
        id: deterministicId,
        title: cleanTitle,
        fileName: file.name,
        core: detected.core,
        system: detected.system,
        shortSystem: detected.shortSystem,
        engineType,
        coverGradient: existingGame?.coverGradient || coverGradient,
        customCover: existingGame?.customCover,
        customTitle: existingGame?.customTitle,
        real: true,
        fileSize: file.size,
        crc32: crcHex,
        sha256: romIdentity.sha256,
        gameCode: romIdentity.gameCode || undefined,
        makerCode: romIdentity.makerCode || undefined,
        revisionLabel: romIdentity.revisionLabel || undefined,
        hasRtc: romIdentity.hasRtc,
        isPatched: isPatched || existingGame?.isPatched || false,
        launchMode: existingGame?.launchMode || 'original',
        enhancedFileName: existingGame?.enhancedFileName,
        enhancedCrc32: existingGame?.enhancedCrc32,
        enhancedSha256: existingGame?.enhancedSha256,
        hasEnhancedCopy: existingGame?.hasEnhancedCopy,
        hasPreviousEnhancedCopy: existingGame?.hasPreviousEnhancedCopy,
      };

      unrecordDeletedGame(newGame.id);

      try {
        await idbPut(newGame.id, file);
        // Queue the ROM binary itself for the cloud vault (if ROM sync is on)
        markLocalSaveModified(`rom:${newGame.id}`).catch(() => {});
      } catch (err) {
        showToast('Could not store ROM for offline use');
      }

      newGamesToAdd.push({ game: newGame, file, detected });
    }

    if (!newGamesToAdd.length) return;

    markLocalSaveModified('library_games');
    markLocalSaveModified('retro_games');

    const addedIds = new Set(newGamesToAdd.map((n) => n.game.id));

    setGames((prev) => {
      const remaining = prev.filter((g) => !addedIds.has(g.id));
      return [...newGamesToAdd.map((n) => n.game), ...remaining];
    });

    setSavesByGameId((prev) => {
      const next = { ...prev };
      for (const item of newGamesToAdd) {
        if (!next[item.game.id]) {
          next[item.game.id] = createEmptySlotsForGame(item.game.id);
        }
      }
      return next;
    });

    const firstItem = newGamesToAdd[0];
    setDetailGame(firstItem.game);
    soundFX.save();

    // Pre-fetch Libretro box art in the background on import
    for (const item of newGamesToAdd) {
      autoFetchAndCacheBoxart(item.game).catch(() => {});
    }

    if (newGamesToAdd.length === 1) {
      showToast(`Auto-Detected ${firstItem.detected.shortSystem} ROM (${firstItem.detected.core}): ${firstItem.game.title}`);
    } else {
      showToast(`Imported ${newGamesToAdd.length} ROMs into library`);
    }
  };

  const updateExistingGameRom = useCallback(async (gameId: string, file: File) => {
    const targetGame = games.find((g) => g.id === gameId);
    if (!targetGame) throw new Error('Game not found.');

    const fullBytes = new Uint8Array(await file.arrayBuffer());
    const derivedId = await identifyRomBytesAsync(fullBytes, targetGame.shortSystem);
    const crcHex = derivedId.crc32;
    const idbStore = { get: idbGet, put: idbPut, del: idbDelete };

    await backupGameSavesBeforeEnhancement(idbStore, gameId);
    const commitRes = await commitDerivedRomAtomically(idbStore, gameId, file, derivedId.sha256);
    if (!commitRes.ok) {
      throw new Error(commitRes.error || 'Failed to commit derived ROM.');
    }

    setGames((prev) =>
      prev.map((g) =>
        g.id === gameId
          ? {
              ...g,
              isPatched: true,
              launchMode: 'enhanced' as const,
              enhancedFileName: file.name,
              enhancedCrc32: crcHex,
              enhancedSha256: derivedId.sha256,
              hasEnhancedCopy: true,
              hasPreviousEnhancedCopy: commitRes.hadPrevious,
            }
          : g
      )
    );

    markLocalSaveModified('library_games');
    markLocalSaveModified('retro_games');
    soundFX.save();
    showToast('Derived Enhanced ROM installed (Original ROM & saves backed up)');
  }, [games, showToast]);

  const setGameLaunchMode = useCallback(async (gameId: string, mode: 'original' | 'enhanced') => {
    setGames((prev) =>
      prev.map((g) => (g.id === gameId ? { ...g, launchMode: mode } : g))
    );
    markLocalSaveModified('library_games');
    markLocalSaveModified('retro_games');
    showToast(`Launch Mode: ${mode === 'enhanced' ? 'Enhanced (Derived Copy)' : 'Original ROM'}`);
  }, [showToast]);

  const rollbackGameEnhancedRom = useCallback(async (gameId: string) => {
    const idbStore = { get: idbGet, put: idbPut, del: idbDelete };
    const ok = await rollbackToPreviousDerivedRom(idbStore, gameId);
    if (!ok) {
      showToast('No previous enhanced build available');
      return;
    }
    setGames((prev) =>
      prev.map((g) =>
        g.id === gameId
          ? {
              ...g,
              enhancedFileName: undefined,
              enhancedCrc32: undefined,
              enhancedSha256: undefined,
              hasPreviousEnhancedCopy: false,
            }
          : g
      )
    );
    showToast('Rolled back to previous derived ROM build');
  }, [showToast]);

  const handleRomUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(e.target.files || []);
    if (!selectedFiles.length) return;
    e.target.value = '';

    const romsToImport: File[] = [];

    try {
      for (const file of selectedFiles) {
        let isZip = isZipFile(file);
        let isRar = isRarFile(file);
        if (!isZip && !isRar) {
          const header = new Uint8Array(await file.slice(0, 7).arrayBuffer());
          if (isZipBuffer(header)) isZip = true;
          else if (isRarBuffer(header)) isRar = true;
        }

        if (isZip) {
          setCartridgeLoading({ title: file.name, mode: 'install' });
          try {
            const extracted = await extractRomsFromZip(file);
            if (extracted.length === 0) {
              showToast(`No supported ROM found in ${file.name}`);
            } else {
              romsToImport.push(...extracted);
            }
          } catch (err) {
            showToast(`Failed to unzip ${file.name}: invalid or corrupt archive`);
          }
        } else if (isRar) {
          setCartridgeLoading({ title: file.name, mode: 'install' });
          try {
            const extracted = await extractRomsFromRar(file);
            if (extracted.length === 0) {
              showToast(`No supported ROM found in ${file.name}`);
            } else {
              romsToImport.push(...extracted);
            }
          } catch (err) {
            showToast(`Failed to extract ${file.name}: invalid or unsupported RAR archive`);
          }
        } else {
          romsToImport.push(file);
        }
      }

      if (romsToImport.length > 0) {
        setCartridgeLoading({
          title: romsToImport.length === 1 ? romsToImport[0].name : `${romsToImport.length} cartridges`,
          mode: 'install',
        });
        await importRomFiles(romsToImport);
      }
    } finally {
      setCartridgeLoading(null);
    }
  };

  const launchGame = useCallback((game: Game, optionalStateData: any = null, opts?: { ignoreAutosave?: boolean }) => {
    recordRecentGame(game.id);
    if (game.real) {
      const seq = ++launchSeqRef.current;
      const hasSlotTarget = Boolean(optionalStateData?.emuState || optionalStateData?.lazyIdbKey);
      const skipAutosave = hasSlotTarget || Boolean(opts?.ignoreAutosave);
      const launchKey =
        game.launchMode === 'enhanced' && game.hasEnhancedCopy
          ? derivedRomKey(game.id)
          : game.id;
      Promise.all([
        idbGet(launchKey).catch(() => null),
        launchKey !== game.id ? idbGet(game.id).catch(() => null) : Promise.resolve(null),
        idbGet(`srm:${game.id}`).catch(() => null),
        idbGet(`rtc:${game.id}`).catch(() => null),
        skipAutosave ? Promise.resolve(null) : idbGet(`autosave:${game.id}`).catch(() => null),
        !optionalStateData?.emuState && optionalStateData?.lazyIdbKey
          ? idbGet(optionalStateData.lazyIdbKey).catch(() => null)
          : Promise.resolve(null)
      ]).then(async ([primaryBlob, originalBlob, srm, rtc, autoSt, lazySlotRec]) => {
        if (seq !== launchSeqRef.current) return;
        let blob = primaryBlob || originalBlob;
        if (!blob) {
          // If Google Drive is linked, attempt seamless on-demand download from Cloud Vault
          const user = getCachedUserProfile();
          if (user && hasValidToken()) {
            setCartridgeLoading({ title: game.title, mode: 'insert' });
            try {
              const res = await fetchRomFromCloud(game.id, game.fileName, false);
              if (res.file) {
                blob = res.file;
              } else if (res.error) {
                showToast(res.error);
              }
            } catch (err) {
              console.warn('[App] Automatic cloud ROM fetch error:', err);
            } finally {
              if (seq === launchSeqRef.current) {
                setCartridgeLoading(null);
              }
            }
          }
        }
        if (seq !== launchSeqRef.current) return;

        if (!blob) {
          // ROM binary not on this device yet! Prompt user to select file
          setMissingRomData({ game, optionalStateData });
          return;
        }

        // Hydrate SHA-256 / gameCode on older library ROMs imported before Phase 3
        let resolvedGame = game;
        if (!game.sha256 && originalBlob) {
          try {
            const origBytes = new Uint8Array(
              typeof originalBlob.arrayBuffer === 'function'
                ? await originalBlob.arrayBuffer()
                : originalBlob
            );
            if (seq !== launchSeqRef.current) return;
            const idInfo = await identifyRomBytesAsync(origBytes, game.shortSystem);
            if (seq !== launchSeqRef.current) return;
            resolvedGame = {
              ...game,
              sha256: idInfo.sha256,
              gameCode: idInfo.gameCode || game.gameCode,
              makerCode: idInfo.makerCode || game.makerCode,
              revisionLabel: idInfo.revisionLabel || game.revisionLabel,
              hasRtc: idInfo.hasRtc,
            };
            setGames((prev) => prev.map((g) => (g.id === game.id ? resolvedGame : g)));
          } catch {}
        }
        if (seq !== launchSeqRef.current) return;

        setActiveGame(resolvedGame);
        if (hasSlotTarget) {
          showToast(`Loaded State (${optionalStateData?.timestamp || 'Saved'}) • ${game.title}`);
        } else {
          showToast(`Launching ${game.title} [${game.core}]`);
        }

        const resolvedSlotState = normalizeBinaryData(
          optionalStateData?.emuState ||
          lazySlotRec?.emuState ||
          lazySlotRec?.emuStateBase64 ||
          lazySlotRec?.stateData?.emuState
        );

        setRomUrl(URL.createObjectURL(blob));
        hasUserInteractedRef.current = false;
        const normAuto = autoSt ? normalizeBinaryData(autoSt) : null;
        const nextPendingState = resolvedSlotState || normAuto;
        pendingStateRef.current = nextPendingState;
        const validMelonState =
          isNdsCore(resolvedGame.core) && nextPendingState && isValidMelonDsState(nextPendingState)
            ? nextPendingState
            : undefined;
        setInitialNativeState(validMelonState);
        let normSrm = srm ? normalizeBinaryData(srm) : null;
        if (normSrm && isNdsCore(resolvedGame.core) && isDsv(normSrm)) {
          try {
            normSrm = dsvToRawSrm(normSrm);
          } catch (err) {
            console.warn('[App] Ignoring corrupt .dsv save on launch:', err);
            showToast('Could not read existing NDS save (.dsv) — starting without battery save');
            normSrm = null;
          }
        }
        pendingSrmRef.current = normSrm;
        setInitialNativeSramBase64(
          isNdsCore(resolvedGame.core) && isNativeNdsSupported() && normSrm && normSrm.length > 0
            ? encodeBytesToBase64(normSrm)
            : undefined
        );
        setInitialWasmNdsSram(
          isNdsCore(resolvedGame.core) && !isNativeNdsSupported() && normSrm && normSrm.length > 0
            ? normSrm
            : undefined
        );
        pendingRtcRef.current = rtc ? normalizeBinaryData(rtc) : null;

        setIsPaused(false);
        setIsRewinding(false);
        setFfSpeed(0);
        setDetailGame(null);
        setInGameMenuOpen(false);
        setInGameSaveModalMode(null);
        setCurrentView('ingame');
        soundFX.save();
      });
      return;
    }

    showToast('Select a ROM file to launch');
  }, [recordRecentGame, showToast]);

  useEffect(() => {
    launchGameRef.current = launchGame;
  }, [launchGame]);

  const saveStateToGameSlot = useCallback(async (game: Game, slotNumber: number) => {
    if (game.real) {
      const useNativeNds = isNdsCore(game.core) && isNativeNdsSupported();
      const useWasmMelon = isNdsCore(game.core) && !isNativeNdsSupported();
      const win = emuFrameRef.current?.contentWindow as any;
      const emu = getEmu();
      let rawState: any = null;
      try {
        rawState = useNativeNds
          ? await getNativeNdsState()
          : useWasmMelon
          ? getWasmMelonNdsState()
          : (win?.getStateData?.() || emu?.gameManager?.getState());
      } catch (e) {}
      const emuState = normalizeBinaryData(rawState);
      if (!emuState || emuState.length === 0) { showToast('Emulator not ready yet'); return; }

      let shot: string | null = null;
      try {
        if (useWasmMelon) {
          shot = captureWasmMelonNdsScreenshot();
        } else if (typeof win?.captureGameScreenshot === 'function') {
          shot = await win.captureGameScreenshot();
        }
      } catch (e) {}

      if (!shot) {
        try {
          const doc = emuFrameRef.current?.contentDocument;
          const canvases = Array.from(doc?.querySelectorAll('canvas') || []) as HTMLCanvasElement[];
          let best: HTMLCanvasElement | null = null;
          let maxArea = 0;
          for (const c of canvases) {
            const area = (c.width || 0) * (c.height || 0);
            if (area > maxArea && c.style.display !== 'none') {
              maxArea = area;
              best = c;
            }
          }
          if (best && best.width > 0 && best.height > 0) {
            const maxW = 320;
            let w = best.width;
            let h = best.height;
            if (w > maxW) {
              const s = maxW / w;
              w = Math.round(w * s);
              h = Math.round(h * s);
            }
            const thumb = document.createElement('canvas');
            thumb.width = w;
            thumb.height = h;
            const ctx = thumb.getContext('2d');
            if (ctx) {
              ctx.imageSmoothingEnabled = true;
              ctx.drawImage(best, 0, 0, w, h);
              shot = thumb.toDataURL('image/jpeg', 0.85);
            } else {
              shot = best.toDataURL('image/jpeg', 0.85);
            }
          }
        } catch (e) {}
      }

      if (!shot) {
        shot = game.customCover || game.cover || null;
      }

      const timeStr0 = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const slotIdbKey = getStateSlotKey(game.id, game.core, slotNumber);
      try {
        await idbPut(slotIdbKey, {
          slot: slotNumber,
          gameId: game.id,
          gameTitle: game.title,
          fileName: game.fileName,
          crc32: game.crc32,
          label: `Saved ${timeStr0}`,
          timestamp: timeStr0,
          screenshot: shot,
          emuState
        });
        markLocalSaveModified(slotIdbKey).catch(() => {});
      } catch (err) {
        console.error(err);
        showToast('Failed to save state — storage may be full');
        return;
      }

      setSavesByGameId((prev) => {
        const existing = prev[game.id] || createEmptySlotsForGame(game.id);
        const updatedSlot: SaveSlot = {
          slot: slotNumber,
          empty: false,
          label: `Saved ${timeStr0}`,
          timestamp: timeStr0,
          score: 0,
          frame: 0,
          screenshot: shot,
          // Store lightweight IDB pointer instead of retaining 25MB Uint8Array in React heap
          stateData: { version: 'EJS_STATE', gameId: game.id, timestamp: timeStr0, lazyIdbKey: slotIdbKey }
        };
        const exists = existing.some((sl) => sl.slot === slotNumber);
        return {
          ...prev,
          [game.id]: exists
            ? existing.map((sl) => (sl.slot === slotNumber ? updatedSlot : sl))
            : [...existing, updatedSlot].sort((a, b) => a.slot - b.slot)
        };
      });
      soundFX.save();
      showToast(`Saved ${game.title} → Slot #${slotNumber}`);
      return;
    }
  }, [showToast]);

  const loadStateFromGameSlot = useCallback(async (game: Game, slotNumber: number) => {
    const gameSlots = savesByGameId[game.id] || [];
    const targetSlot = gameSlots.find((s) => s.slot === slotNumber);
    if (!targetSlot || targetSlot.empty || !targetSlot.stateData) {
      showToast(`Slot #${slotNumber} is empty!`);
      return;
    }

    if (currentView !== 'ingame' || activeGame.id !== game.id) {
      launchGame(game, targetSlot.stateData);
      return;
    }
    if (game.real) {
      try {
        let raw = targetSlot.stateData.emuState;
        if (!raw && targetSlot.stateData.lazyIdbKey) {
          const rec = await idbGet(targetSlot.stateData.lazyIdbKey).catch(() => null);
          raw = rec?.emuState || rec?.emuStateBase64 || rec?.stateData?.emuState;
        }
        const stateToLoad = normalizeBinaryData(raw);
        if (stateToLoad) {
          if (isNdsCore(game.core)) {
            if (!isValidMelonDsState(stateToLoad)) {
              showToast('Incompatible or corrupt NDS save state');
              return;
            }
            const loaded = isNativeNdsSupported()
              ? await loadNativeNdsState(stateToLoad)
              : loadWasmMelonNdsState(stateToLoad);
            if (!loaded) {
              showToast('Failed to load NDS save state');
              return;
            }
          } else {
            const win = emuFrameRef.current?.contentWindow as any;
            if (win?.loadStateData) {
              win.loadStateData(stateToLoad);
            } else {
              getEmu()?.gameManager.loadState(stateToLoad);
            }
          }
        }
      } catch (e) {
        console.error(e);
      }
      setIsPaused(false);
      setInGameSaveModalMode(null);
      setInGameMenuOpen(false);
      soundFX.coin();
      showToast(`Loaded ${game.title} • Slot #${slotNumber}`);
      return;
    }
  }, [activeGame.id, currentView, launchGame, savesByGameId, showToast]);

  const deleteGameSlot = useCallback((gameId: string, slotNumber: number) => {
    setSavesByGameId((prev) => {
      const existing = prev[gameId] || [];
      return {
        ...prev,
        [gameId]: existing.map((s) =>
          s.slot === slotNumber
            ? { slot: slotNumber, empty: true, label: 'Empty Slot', timestamp: null, score: 0, frame: 0, screenshot: null, stateData: null }
            : s
        )
      };
    });
    const targetGame = games.find((g) => g.id === gameId);
    const slotIdbKey = getStateSlotKey(gameId, targetGame?.core, slotNumber);
    recordDeletedItem(slotIdbKey);
    idbDelete(slotIdbKey)
      .then(() => markLocalSaveModified(slotIdbKey))
      .catch(console.error);
    showToast(`Cleared Slot #${slotNumber}`);
  }, [games, showToast]);

  const flushLiveProgress = useCallback(async (includeFullState = true) => {
    if (currentView !== 'ingame' || !activeGame?.id || !activeGame?.real) return;
    if (!hasUserInteractedRef.current) return;
    const areBytesEqual = (a: Uint8Array | null, b: Uint8Array | null) => {
      if (!a || !b || a.length !== b.length) return false;
      const len = a.length;
      let i = 0;
      if ((a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0 && len >= 4) {
        const len32 = len >>> 2;
        const a32 = new Uint32Array(a.buffer, a.byteOffset, len32);
        const b32 = new Uint32Array(b.buffer, b.byteOffset, len32);
        for (let j = 0; j < len32; j++) {
          if (a32[j] !== b32[j]) return false;
        }
        i = len32 << 2;
      }
      for (; i < len; i++) {
        if (a[i] !== b[i]) return false;
      }
      return true;
    };
    const isNonEmptySrm = (buf: Uint8Array) => {
      for (let i = 0; i < buf.length; i += 4) {
        if (buf[i] !== 0 && buf[i] !== 255) return true;
      }
      return false;
    };

    if (isNativeNdsActive || isWasmMelonNdsActive) {
      try {
        const srm = isNativeNdsActive ? await getNativeNdsSram() : getWasmMelonNdsSram();
        if (srm && srm.length > 0 && isNonEmptySrm(srm)) {
          const prevSrm = normalizeBinaryData(await idbGet(`srm:${activeGame.id}`).catch(() => null));
          if (!areBytesEqual(srm, prevSrm)) {
            await idbPut(`srm:${activeGame.id}`, srm).catch(() => {});
            markLocalSaveModified(`srm:${activeGame.id}`);
          }
        }
      } catch (e) {}
      return;
    }

    const win = emuFrameRef.current?.contentWindow as any;
    if (!win) return;
    try {
      let srm = normalizeBinaryData(win.getSrmData?.(false));
      if (srm && srm.length > 0 && isNonEmptySrm(srm)) {
        if (isNdsCore(activeGame.core)) {
          try {
            srm = dsvToRawSrm(srm);
          } catch (err) {
            console.warn('[App] Skipping corrupt/unrecognized NDS save flush:', err);
            srm = null;
          }
        }
        if (srm && srm.length > 0) {
          const prevSrm = normalizeBinaryData(await idbGet(`srm:${activeGame.id}`).catch(() => null));
          if (!areBytesEqual(srm, prevSrm)) {
            await idbPut(`srm:${activeGame.id}`, srm).catch(() => {});
            markLocalSaveModified(`srm:${activeGame.id}`);
          }
        }
      }
      const rtc = normalizeBinaryData(win.getRtcData?.());
      if (rtc && rtc.length > 0) {
        const prevRtc = normalizeBinaryData(await idbGet(`rtc:${activeGame.id}`).catch(() => null));
        if (!areBytesEqual(rtc, prevRtc)) {
          await idbPut(`rtc:${activeGame.id}`, rtc).catch(() => {});
          markLocalSaveModified(`rtc:${activeGame.id}`);
        }
      }
      if (includeFullState) {
        const stArr = normalizeBinaryData(win.getStateData?.());
        if (stArr && stArr.length > 0) {
          const prevAuto = normalizeBinaryData(await idbGet(`autosave:${activeGame.id}`).catch(() => null));
          if (!areBytesEqual(stArr, prevAuto)) {
            await idbPut(`autosave:${activeGame.id}`, stArr).catch(() => {});
            markLocalSaveModified(`autosave:${activeGame.id}`);
          }
        }
      }
    } catch (e) {}
  }, [activeGame?.core, activeGame?.id, activeGame?.real, activeGame?.shortSystem, currentView, isNativeNdsActive, isWasmMelonNdsActive]);

  const handleReturnHome = useCallback(async () => {
    launchSeqRef.current++;
    releaseAllKeys();
    setInGameMenuOpen(false);

    // 1. Flush current game's SRAM/RTC and autosave while iframe is still mounted
    try {
      await flushLiveProgress(!isNdsActive);
    } catch (e) {
      console.warn('[App] flushLiveProgress on return home warning:', e);
    }
    if (isNdsActive && activeGame?.id) {
      idbDelete(`autosave:${activeGame.id}`).catch(() => {});
    }

    // 2. Teardown active emulator instance so no loops or audio linger
    try {
      if (isNativeNdsActive) {
        stopNativeNds().catch(() => {});
      } else if (isWasmMelonNdsActive) {
        stopWasmMelonNds();
      }
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.destroyEmulator === 'function') {
        win.destroyEmulator();
      } else if (win?.EJS_emulator?.gameManager?.toggleMainLoop) {
        win.EJS_emulator.gameManager.toggleMainLoop(0);
      }
      if (typeof win?.setAudioMuted === 'function') win.setAudioMuted(true);
      if (emuFrameRef.current) emuFrameRef.current.src = 'about:blank';
    } catch (e) {}
    setRomUrl(null);
    setInitialNativeState(undefined);
    setInitialWasmNdsSram(undefined);
    setInitialNativeSramBase64(undefined);
    pendingStateRef.current = null;
    pendingSrmRef.current = null;
    pendingRtcRef.current = null;

    // 3. Switch back to library view
    setCurrentView('home');

    // 4. Mark gameplay inactive so cloud sync isn't deferred
    (window as any).__retroGameplayActive = false;
    setGameplayActive(false);

    // 5. Auto-sync saves to cloud vault if a sync code is linked and online
    const code = getSyncCode();
    if (code && typeof navigator !== 'undefined' && navigator.onLine) {
      syncNow().catch((err) => {
        console.warn('[CloudSync] Auto-sync on return to library warning:', err);
      });
    }
  }, [activeGame?.id, flushLiveProgress, isNativeNdsActive, isNdsActive, isWasmMelonNdsActive, releaseAllKeys]);

  useEffect(() => {
    if (currentView !== 'ingame' || !activeGame?.id || !activeGame?.real) return;
    const timer = setInterval(() => {
      flushLiveProgress(!isNdsActive);
    }, 15000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLiveProgress(!isNdsActive);
      }
    };
    const onHide = () => {
      flushLiveProgress(!isNdsActive);
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('beforeunload', onHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('beforeunload', onHide);
    };
  }, [activeGame?.core, activeGame?.id, activeGame?.real, activeGame?.shortSystem, currentView, flushLiveProgress, isNdsActive]);

  const exportBatterySave = useCallback(async (game: Game, ext = 'sav') => {
    if (!game) return;
    const win = emuFrameRef.current?.contentWindow as any;
    let srmBytes: any = null;
    if (isNativeNdsActive && currentView === 'ingame' && activeGame?.id === game.id) {
      try {
        srmBytes = await getNativeNdsSram();
        if (srmBytes && srmBytes.length > 0) {
          await idbPut(`srm:${game.id}`, srmBytes).catch(() => {});
        }
      } catch (e) {}
    } else if (isWasmMelonNdsActive && currentView === 'ingame' && activeGame?.id === game.id) {
      try {
        srmBytes = getWasmMelonNdsSram();
        if (srmBytes && srmBytes.length > 0) {
          await idbPut(`srm:${game.id}`, srmBytes).catch(() => {});
        }
      } catch (e) {}
    } else if (currentView === 'ingame' && activeGame?.id === game.id && win?.getSrmData) {
      try {
        srmBytes = win.getSrmData();
        if (srmBytes && srmBytes.length > 0) {
          await idbPut(`srm:${game.id}`, srmBytes).catch(() => {});
        }
      } catch (e) {}
    }
    if (!srmBytes || srmBytes.length === 0) {
      try {
        srmBytes = await idbGet(`srm:${game.id}`);
      } catch (e) {}
    }
    let normalized = normalizeBinaryData(srmBytes);
    if (normalized && isNdsCore(game.core) && isDsv(normalized)) {
      try {
        normalized = dsvToRawSrm(normalized);
      } catch {}
    }
    if (!normalized || normalized.length === 0) {
      showToast('No in-game battery save found yet — save inside the game first');
      return;
    }
    const baseName = (game.fileName || game.title || 'game').replace(/\.[^/.]+$/, '');
    const outName = `${baseName}.${ext}`;
    downloadBinaryFile(normalized, outName);
    soundFX.save();

    // RTC sidecar: GB/GBC (gambatte) cartridges clock keeps real time between
    // sessions; flash it next to the .sav so real-cart restores keep the clock.
    const rtcEnabled = game.core === 'gambatte' || ['GB', 'GBC'].includes(game.shortSystem || '');
    if (rtcEnabled) {
      try {
        let rtcBytes: any = null;
        if (currentView === 'ingame' && activeGame?.id === game.id && win?.getRtcData) {
          rtcBytes = win.getRtcData();
        }
        if (!rtcBytes || rtcBytes.length === 0) {
          rtcBytes = await idbGet(`rtc:${game.id}`);
        }
        const rtcNormalized = normalizeBinaryData(rtcBytes);
        if (rtcNormalized && rtcNormalized.length > 0) {
          downloadBinaryFile(rtcNormalized, `${baseName}.rtc`);
        }
      } catch (e) {}
    }

    showToast(`Exported ${outName}${rtcEnabled ? ' (+ .rtc clock)' : ''} (${(normalized.length / 1024).toFixed(1)} KB)`);
  }, [activeGame?.id, currentView, isNativeNdsActive, isWasmMelonNdsActive, showToast]);

  const anyModalOpen = Boolean(
    globalSettingsOpen ||
      controlsModalOpen ||
      cloudModalOpen ||
      inGameSaveModalMode ||
      patchManagerOpen ||
      missingRomData
  );

  // Release held buttons whenever a modal or the in-game menu opens
  useEffect(() => {
    if (anyModalOpen || inGameMenuOpen) {
      releaseAllKeys();
    }
  }, [anyModalOpen, inGameMenuOpen, releaseAllKeys]);

  // Android hardware back button handling
  const backButtonHandlerRef = useRef<() => void>(() => {});
  backButtonHandlerRef.current = () => {
    if (missingRomData) {
      setMissingRomData(null);
      return;
    }
    if (patchManagerOpen) {
      setPatchManagerOpen(false);
      setPatchTargetGameId(null);
      return;
    }
    if (controlsModalOpen) {
      setControlsModalOpen(false);
      return;
    }
    if (cloudModalOpen) {
      setCloudModalOpen(false);
      return;
    }
    if (globalSettingsOpen) {
      setGlobalSettingsOpen(false);
      return;
    }
    if (inGameSaveModalMode) {
      setInGameSaveModalMode(null);
      return;
    }
    if (detailGame) {
      setDetailGame(null);
      return;
    }
    if (currentView === 'ingame') {
      if (customizing) {
        setCustomizing(false);
      } else {
        setInGameMenuOpen((o) => !o);
      }
      return;
    }
    CapApp.minimizeApp().catch(() => {});
  };

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const listenerPromise = CapApp.addListener('backButton', () => {
      backButtonHandlerRef.current();
    });
    return () => {
      listenerPromise.then((h) => h.remove()).catch(() => {});
    };
  }, []);

  // Keyboard controls with zero collision & hotkeys
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (currentView !== 'ingame') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (anyModalOpen) return;

      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;

      // D-Pad / Movement
      if (e.code === 'ArrowUp' || e.code === 'KeyW') setButtonDown('up');
      if (e.code === 'ArrowDown' || e.code === 'KeyS') setButtonDown('down');
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') setButtonDown('left');
      if (e.code === 'ArrowRight' || e.code === 'KeyD') setButtonDown('right');

      // Action Buttons (Decoupled from WASD: X/L for A, Z/K for B, C/I for X, V/J for Y)
      if (e.code === 'KeyX' || e.code === 'KeyL') setButtonDown('actionA');
      if (e.code === 'KeyZ' || e.code === 'KeyK') setButtonDown('actionB');
      if (e.code === 'KeyC' || e.code === 'KeyI') setButtonDown('actionX');
      if (e.code === 'KeyV' || e.code === 'KeyJ') setButtonDown('actionY');

      // Shoulder Buttons
      if (e.code === 'KeyQ' || e.code === 'KeyU') setButtonDown('btnL');
      if (e.code === 'KeyE' || e.code === 'KeyO') setButtonDown('btnR');

      // System Controls
      if (e.code === 'Enter') setButtonDown('start');
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space') setButtonDown('select');

      // In-Game Hotkeys
      if (e.code === 'Escape' || e.code === 'Backquote') {
        e.preventDefault();
        setInGameMenuOpen((o) => !o);
      }
      if (e.code === 'KeyP') setIsPaused((p) => !p);
      if (e.code === 'KeyR' || e.code === 'Backspace') setIsRewinding(true);
      if (e.code === 'KeyF') {
        setFfSpeed((s) => {
          if (s <= 1) return 2;
          if (s === 2) return 4;
          if (s === 4) return 8;
          if (s === 8) return 16;
          return 0;
        });
      }
      if (e.code === 'KeyM') toggleAudio();
      if (e.code === 'F1') {
        e.preventDefault();
        if (e.shiftKey) {
          if (activeGame) saveStateToGameSlot(activeGame, 1);
        } else {
          showToast('Press Shift + F1 to Quick Save (Slot 1)');
        }
      }
      if (e.code === 'F3') {
        e.preventDefault();
        if (activeGame) loadStateFromGameSlot(activeGame, 1);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'ArrowUp' || e.code === 'KeyW') setButtonUp('up');
      if (e.code === 'ArrowDown' || e.code === 'KeyS') setButtonUp('down');
      if (e.code === 'ArrowLeft' || e.code === 'KeyA') setButtonUp('left');
      if (e.code === 'ArrowRight' || e.code === 'KeyD') setButtonUp('right');
      if (e.code === 'KeyX' || e.code === 'KeyL') setButtonUp('actionA');
      if (e.code === 'KeyZ' || e.code === 'KeyK') setButtonUp('actionB');
      if (e.code === 'KeyC' || e.code === 'KeyI') setButtonUp('actionX');
      if (e.code === 'KeyV' || e.code === 'KeyJ') setButtonUp('actionY');
      if (e.code === 'KeyQ' || e.code === 'KeyU') setButtonUp('btnL');
      if (e.code === 'KeyE' || e.code === 'KeyO') setButtonUp('btnR');
      if (e.code === 'Enter') setButtonUp('start');
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'Space') setButtonUp('select');
      if (e.code === 'KeyR' || e.code === 'Backspace') setIsRewinding(false);
    };

    const onBlur = () => {
      releaseAllKeys();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [currentView, anyModalOpen, setButtonDown, setButtonUp, releaseAllKeys, activeGame, toggleAudio, saveStateToGameSlot, loadStateFromGameSlot, showToast]);

  const handleToggleInGameMenu = useCallback(() => {
    setInGameMenuOpen((o) => !o);
  }, []);

  // Gamepad API integration hook (isolated 60fps RAF polling)
  useGamepadInput({
    isActive: currentView === 'ingame',
    onButtonDown: setButtonDown,
    onButtonUp: setButtonUp,
    onToggleMenu: handleToggleInGameMenu,
    onShowToast: showToast,
  });

  // Real WASM Core FPS Readback — strictly gated to when the In-Game Menu is open & running
  useEffect(() => {
    if (currentView !== 'ingame' || !activeGame.real || !inGameMenuOpen || isPaused) return;
    const syncMeasuredFps = () => {
      try {
        if (isWasmMelonNdsActive) {
          const measured = getWasmMelonNdsFps();
          setFps((prev) => (prev === measured ? prev : measured));
          return;
        }
        const win = emuFrameRef.current?.contentWindow as any;
        const measured = typeof win?.getMeasuredFps === 'function' ? win.getMeasuredFps() : 60;
        const clamped = Number.isFinite(measured) && measured > 0 ? Math.round(measured) : 60;
        setFps((prev) => (prev === clamped ? prev : clamped));
      } catch {
        setFps((prev) => (prev === 60 ? prev : 60));
      }
    };
    syncMeasuredFps();
    const timer = setInterval(syncMeasuredFps, 500);
    return () => clearInterval(timer);
  }, [activeGame.real, currentView, inGameMenuOpen, isPaused, isWasmMelonNdsActive]);

  // Renderer diagnostics readback — strictly gated to when the Settings modal is open
  // during gameplay (1 Hz; no readPixels; never leaves the device).
  useEffect(() => {
    if (!globalSettingsOpen || currentView !== 'ingame' || !activeGame.real || isNdsActive) {
      setRendererDiags((prev) => (prev === null ? prev : null));
      return;
    }
    const readDiags = () => {
      try {
        const win = emuFrameRef.current?.contentWindow as any;
        const diag =
          typeof win?.getRendererDiagnostics === 'function' ? win.getRendererDiagnostics() : null;
        if (!diag) {
          setRendererDiags((prev) => (prev === null ? prev : null));
          return;
        }
        const measuredFps =
          typeof win?.getMeasuredFps === 'function' ? win.getMeasuredFps() : null;
        setRendererDiags({ ...diag, measuredFps });
      } catch {
        setRendererDiags((prev) => (prev === null ? prev : null));
      }
    };
    readDiags();
    const timer = setInterval(readDiags, 1000);
    return () => clearInterval(timer);
  }, [globalSettingsOpen, currentView, activeGame.real, isNdsActive, emuFrameRef]);

  useEffect(() => {
    if (currentView !== 'ingame') return;
    try {
      if (isNativeNdsActive) {
        setNativeNdsFastForward(ffSpeed > 1, ffSpeed > 1 ? ffSpeed : 1).catch(() => {});
        return;
      }
      if (isWasmMelonNdsActive) {
        setWasmMelonNdsFastForward(ffSpeed > 1, ffSpeed > 1 ? ffSpeed : 1);
        return;
      }
      const win = emuFrameRef.current?.contentWindow as any;
      win?.setFastForward?.(ffSpeed > 1, ffSpeed);
      Object.entries(keysRef.current).forEach(([k, down]) => {
        if (down) win?.simulateButton?.(k, true);
      });
    } catch (e) {}
  }, [currentView, ffSpeed, isNativeNdsActive, isWasmMelonNdsActive]);

  useEffect(() => {
    if (currentView !== 'ingame' || !activeGame.real) return;
    try {
      // NDS pause/resume is owned by InGameView once the emulator instance is ready
      if (isNativeNdsActive || isWasmMelonNdsActive) return;
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.setPaused === 'function') {
        win.setPaused(isPaused);
      } else {
        const emu = getEmu();
        if (emu) {
          if (isPaused) {
            if (typeof emu.pause === 'function') emu.pause();
            else if (emu.gameManager?.toggleMainLoop) emu.gameManager.toggleMainLoop(0);
          } else {
            if (typeof emu.play === 'function') emu.play();
            else if (emu.gameManager?.toggleMainLoop) emu.gameManager.toggleMainLoop(1);
          }
        }
      }
    } catch (e) {}
  }, [currentView, activeGame.real, isPaused, isNativeNdsActive, isWasmMelonNdsActive]);

  useEffect(() => {
    if (currentView !== 'ingame' || !activeGame.real) return;
    try {
      if (isNativeNdsActive) {
        setNativeNdsMuted(isMuted).catch(() => {});
        return;
      }
      if (isWasmMelonNdsActive) {
        setWasmMelonNdsMuted(isMuted);
        return;
      }
      const win = emuFrameRef.current?.contentWindow as any;
      win?.setAudioMuted?.(isMuted);
    } catch (e) {}
  }, [currentView, activeGame.real, isMuted, isNativeNdsActive, isWasmMelonNdsActive]);

  useEffect(() => {
    if (!activeGame.real) return;
    try {
      if (isNativeNdsActive || isWasmMelonNdsActive) return;
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.setRewind === 'function') {
        win.setRewind(isRewinding);
      } else {
        const emu = getEmu();
        if (emu?.gameManager) {
          const gm = emu.gameManager;
          const val = isRewinding ? 1 : 0;
          if (typeof gm.simulateInput === 'function') {
            gm.simulateInput(0, 28, val);
          }
          if (gm.functions && typeof gm.functions.toggleRewind === 'function') {
            gm.functions.toggleRewind(val);
          }
        }
      }
      try {
        win?.postMessage({ type: 'ejs-set-rewind', active: isRewinding }, '*');
      } catch (e) {}
    } catch (e) {}
  }, [activeGame.real, isRewinding]);

  const activePadPointersRef = useRef<Record<string, number | null>>({});
  const activePadTouchesRef = useRef<Record<string, number | null>>({});
  const padRefCallbacksRef = useRef<Record<string, (el: HTMLElement | null) => void>>({});
  const padElMapRef = useRef<Record<string, HTMLElement | null>>({});
  const padCleanupMapRef = useRef<Record<string, (() => void) | null>>({});
  const setButtonDownRef = useRef(setButtonDown);
  const setButtonUpRef = useRef(setButtonUp);
  setButtonDownRef.current = setButtonDown;
  setButtonUpRef.current = setButtonUp;

  const getPadButtonRef = useCallback((keyName: string) => {
    if (!padRefCallbacksRef.current[keyName]) {
      padRefCallbacksRef.current[keyName] = (el: HTMLElement | null) => {
        const prevEl = padElMapRef.current[keyName];
        if (prevEl === el) return;

        if (padCleanupMapRef.current[keyName]) {
          padCleanupMapRef.current[keyName]!();
          padCleanupMapRef.current[keyName] = null;
        }

        padElMapRef.current[keyName] = el;
        if (!el) return;

        const onTouchStart = (e: TouchEvent) => {
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
          const t = e.changedTouches[0];
          if (t) activePadTouchesRef.current[keyName] = t.identifier;
          el.dataset.pressed = 'true';
          setButtonDownRef.current(keyName);
        };

        const onTouchEnd = (e: TouchEvent) => {
          const activeId = activePadTouchesRef.current[keyName];
          if (activeId == null) return;
          let matched = false;
          for (let i = 0; i < e.changedTouches.length; i++) {
            if (e.changedTouches[i].identifier === activeId) {
              matched = true;
              break;
            }
          }
          if (!matched) return;
          if (e.cancelable) e.preventDefault();
          e.stopPropagation();
          activePadTouchesRef.current[keyName] = null;
          el.dataset.pressed = 'false';
          setButtonUpRef.current(keyName);
        };

        el.addEventListener('touchstart', onTouchStart, { passive: false });
        el.addEventListener('touchend', onTouchEnd, { passive: false });
        el.addEventListener('touchcancel', onTouchEnd, { passive: false });

        padCleanupMapRef.current[keyName] = () => {
          el.removeEventListener('touchstart', onTouchStart);
          el.removeEventListener('touchend', onTouchEnd);
          el.removeEventListener('touchcancel', onTouchEnd);
          const hadTouch = activePadTouchesRef.current[keyName] != null;
          const hadPointer = activePadPointersRef.current[keyName] != null;
          if (hadTouch) activePadTouchesRef.current[keyName] = null;
          if (hadPointer) activePadPointersRef.current[keyName] = null;
          if (hadTouch || hadPointer) {
            el.dataset.pressed = 'false';
            setButtonUpRef.current(keyName);
          }
        };
      };
    }
    return padRefCallbacksRef.current[keyName];
  }, []);

  const bindPadButton = useCallback((keyName: string) => {
    const handleDown = (e: React.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      activePadPointersRef.current[keyName] = e.pointerId;
      const el = e.currentTarget as HTMLElement | null;
      if (el) {
        el.dataset.pressed = 'true';
        try { el.setPointerCapture?.(e.pointerId); } catch {}
      }
      setButtonDown(keyName);
    };

    const handleUp = (e: React.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const activeId = activePadPointersRef.current[keyName];
      if (activeId != null && e.pointerId !== activeId) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation();
      activePadPointersRef.current[keyName] = null;
      const el = e.currentTarget as HTMLElement | null;
      if (el) {
        el.dataset.pressed = 'false';
        try {
          if (el.hasPointerCapture?.(e.pointerId)) {
            el.releasePointerCapture(e.pointerId);
          }
        } catch {}
      }
      setButtonUp(keyName);
    };

    const handleLeave = (e: React.PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const activeId = activePadPointersRef.current[keyName];
      if (activeId == null || e.pointerId !== activeId) return;
      const el = e.currentTarget as HTMLElement | null;
      try {
        if (el?.hasPointerCapture?.(e.pointerId)) return;
      } catch {}
      activePadPointersRef.current[keyName] = null;
      if (el) el.dataset.pressed = 'false';
      setButtonUp(keyName);
    };

    return {
      ref: getPadButtonRef(keyName),
      onPointerDown: handleDown,
      onPointerUp: handleUp,
      onPointerCancel: handleUp,
      onPointerLeave: handleLeave,
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    };
  }, [getPadButtonRef, setButtonDown, setButtonUp]);

  return (
    <div className={`min-h-[100vh] min-h-[100lvh] w-full ${isNativeNdsActive ? 'bg-transparent text-zinc-100' : shaders.amoled ? 'bg-black text-zinc-100' : theme.appBg} font-sans select-none overflow-x-hidden`}>
      {/* Hidden File Input for ROMs */}
      <input
        ref={romInputRef}
        type="file"
        accept="*/*"
        onChange={handleRomUpload}
        className="hidden"
        multiple
      />

      {/* Floating Toast Notification */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          onClick={() => {
            if (!toastActionUrl) return;
            window.open(toastActionUrl, '_blank', 'noopener');
            setToastMessage(null);
            setToastActionUrl(null);
          }}
          className={`fixed bottom-6 left-1/2 -translate-x-1/2 z-[100] flex items-center gap-2.5 px-4 py-2 rounded-xl border text-xs font-semibold shadow-md hardware-panel ${
            toastActionUrl ? 'cursor-pointer' : ''
          } ${
            theme.isLight
              ? 'bg-[#f3efe8] border-[#d2cdc3] text-[#121214]'
              : 'bg-[#131316] border-[#222227] text-[#f4f4f6]'
          }`}
        >
          <span
            className="w-2 h-2 rounded-full hardware-led shrink-0"
            style={{ backgroundColor: theme.hex, color: theme.hex }}
          />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* VIEW 1: HOME LIBRARY */}
      {currentView === 'home' && (
        <LibraryView
          games={games}
          theme={theme}
          showSearch={showSearch}
          setShowSearch={setShowSearch}
          searchQuery={searchQuery}
          setSearchQuery={setSearchQuery}
          systemFilter={systemFilter}
          setSystemFilter={setSystemFilter}
          onSelectGame={(g) => setDetailGame(g)}
          onLaunchGame={(g) => launchGame(g)}
          onOpenSettings={() => setGlobalSettingsOpen(true)}
          onTriggerAddRom={() => romInputRef.current?.click()}
          onOpenPatcher={() => {
            setPatchTargetGameId(null);
            setPatchManagerOpen(true);
          }}
          onOpenCloudSync={() => setCloudModalOpen(true)}
          cloudStatus={cloudStatus}
          recentGameIds={recentGameIds}
          onOpenControls={() => setControlsModalOpen(true)}
          onToggleLightDark={() => {
            const nextTheme = theme.isLight ? 'midnight' : 'trooper';
            applyTheme(nextTheme);
          }}
        />
      )}

      {/* VIEW 2: IN-GAME HANDHELD EMULATOR */}
      {currentView === 'ingame' && (
        <InGameView
          activeGame={activeGame}
          theme={theme}
          shaders={shaders}
          romUrl={romUrl}
          initialNativeSramBase64={initialNativeSramBase64}
          initialNativeState={initialNativeState}
          initialWasmNdsSram={initialWasmNdsSram}
          isPaused={isPaused}
          setIsPaused={setIsPaused}
          isRewinding={isRewinding}
          setIsRewinding={setIsRewinding}
          isFastForward={ffSpeed > 1}
          ffSpeed={ffSpeed}
          setFfSpeed={setFfSpeed}
          isMuted={isMuted}
          toggleAudio={toggleAudio}
          inGameMenuOpen={inGameMenuOpen}
          setInGameMenuOpen={setInGameMenuOpen}
          flushLiveProgress={flushLiveProgress}
          setCurrentView={(v) => setCurrentView(v as any)}
          onReturnHome={handleReturnHome}
          onMarkUserInteracted={() => { hasUserInteractedRef.current = true; }}
          onReboot={() => { if (activeGame) launchGame(activeGame, null, { ignoreAutosave: true }); }}
          setInGameSaveModalMode={setInGameSaveModalMode}
          setGlobalSettingsOpen={setGlobalSettingsOpen}
          exportBatterySave={exportBatterySave}
          showToast={showToast}
          emuFrameRef={emuFrameRef}
          deckRef={deckRef}
          slotPortrait={slotPortrait}
          setSlotPortrait={switchSlotPortrait}
          slotLandscape={slotLandscape}
          setSlotLandscape={switchSlotLandscape}
          padLayoutPortrait={padLayoutPortrait}
          setPadLayoutPortrait={setPadLayoutPortrait}
          padLayoutLandscape={padLayoutLandscape}
          setPadLayoutLandscape={setPadLayoutLandscape}
          customizing={customizing}
          setCustomizing={setCustomizing}
          selectedPad={selectedPad}
          setSelectedPad={setSelectedPad}
          hidePad={hidePad}
          setHidePad={setHidePad}
          bindPadButton={bindPadButton}
          setButtonDown={setButtonDown}
          setButtonUp={setButtonUp}
          fps={fps}
          launchGame={launchGame}
          systemKey={currentSystemKey}
          onOpenControls={() => setControlsModalOpen(true)}
          toggleShader={toggleShader}
          updateShaderPatch={updateShaderPatch}
          profileRev={profileRev}
          savesByGameId={savesByGameId}
        />
      )}

      {/* MODAL 1: SAVE SLOTS & CARTRIDGE MANAGER */}
      <SaveSlotsModal
        isOpen={Boolean(detailGame || (currentView === 'ingame' && inGameSaveModalMode))}
        initialMode={currentView === 'ingame' ? inGameSaveModalMode : null}
        slotNames={slotNamesByGameId[(detailGame || activeGame)?.id || ''] || {}}
        onRenameSlot={(slotNum, name) => {
          const g = detailGame || activeGame;
          if (g) renameGameSlot(g.id, slotNum, name);
        }}
        onRenameGame={renameGame}
        onChangeArtwork={setGameCustomCover}
        onOpenPatcher={(g) => {
          setDetailGame(null);
          setPatchTargetGameId(g.id);
          setPatchManagerOpen(true);
        }}
        onClose={() => {
          setDetailGame(null);
          setInGameSaveModalMode(null);
        }}
        targetGame={detailGame || activeGame}
        currentView={currentView}
        theme={theme}
        savesByGameId={savesByGameId}
        launchGame={launchGame}
        deleteRom={deleteRom}
        loadStateFromGameSlot={loadStateFromGameSlot}
        saveStateToGameSlot={saveStateToGameSlot}
        deleteGameSlot={deleteGameSlot}
        onSetLaunchMode={setGameLaunchMode}
        onRollbackEnhanced={rollbackGameEnhancedRom}
        onProfilesUpdated={() => setProfileRev((r) => r + 1)}
        showToast={showToast}
      />

      {/* MODAL 2: APPEARANCE & SHADERS SETTINGS */}
      <SettingsModal
        isOpen={globalSettingsOpen}
        onClose={() => setGlobalSettingsOpen(false)}
        theme={theme}
        themeId={themeId}
        applyTheme={applyTheme}
        accentId={accentId}
        applyAccent={applyAccent}
        isInGame={currentView === 'ingame'}
        shaders={shaders}
        toggleShader={toggleShader}
        updateShaderPatch={updateShaderPatch}
        activeGame={currentView === 'ingame' ? activeGame : null}
        profileRev={profileRev}
        setColorProfile={setColorProfile}
        hapticsEnabled={hapticsEnabled}
        setHapticsEnabled={setHapticsEnabled}
        onOpenCloudSync={() => setCloudModalOpen(true)}
        onOpenControls={() => setControlsModalOpen(true)}
        rendererDiagnostics={rendererDiags}
        appVersion={APP_VERSION}
        availableUpdate={availableUpdate}
        checkingUpdate={checkingUpdate}
        onCheckForUpdates={() => checkForUpdates(true)}
      />

      {/* MODAL 3: CLOUD SAVE VAULT (SYNC CODE) */}
      <CloudSyncModal
        isOpen={cloudModalOpen}
        onClose={() => setCloudModalOpen(false)}
        theme={theme}
        showToast={showToast}
      />

      {/* MODAL 4: CONTROLLER & KEYBOARD MAPPING GUIDE */}
      <ControlsModal
        isOpen={controlsModalOpen}
        onClose={() => setControlsModalOpen(false)}
        theme={theme}
      />

      {/* MODAL 5: BUILT-IN BPS ROM PATCHER */}
      <PatchManagerModal
        isOpen={patchManagerOpen}
        onClose={() => {
          setPatchManagerOpen(false);
          setPatchTargetGameId(null);
        }}
        games={games}
        initialGameId={patchTargetGameId}
        theme={theme}
        onImportPatchedRom={async (patchedFile) => {
          await importRomFiles([patchedFile], true);
        }}
        onUpdateExistingGameRom={updateExistingGameRom}
        showToast={showToast}
      />

      {/* MODAL 5: LOCATE MISSING ROM FOR SYNCED GAME */}
      <MissingRomModal
        isOpen={Boolean(missingRomData)}
        onClose={() => setMissingRomData(null)}
        game={missingRomData?.game || null}
        theme={theme}
        onRomSelected={handleRomSelectedForMissingGame}
        showToast={showToast}
      />

      {cartridgeLoading && (
        <CartridgeInstallOverlay
          title={cartridgeLoading.title}
          mode={cartridgeLoading.mode}
        />
      )}
    </div>
  );
}
