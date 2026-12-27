import React from 'react';
import {
  Home,
  Settings,
  Save,
  FolderOpen,
  Sliders,
  Download,
  Volume2,
  VolumeX,
  Play,
  Pause,
  Rewind,
  FastForward,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  X,
  Maximize,
  Minimize,
  RefreshCw,
  Gamepad2,
  Eye,
  EyeOff,
  GripHorizontal,
  GripVertical,
  Layers,
  Pencil,
  Check,
  Tv,
  Move,
  Sparkles,
  ArrowLeftRight,
} from 'lucide-react';
import { Game, Theme, PadLayout, PadGroupId, SaveSlot } from '../../types';
import { coreRatio, getGameDisplayTitle, EJS_CORES, isNdsCore } from '../../constants/cores';
import {
  getDefaultPadLayout,
  mirrorPadPosition,
  getMirroredPartner,
  PAD_LABELS,
  LayoutSlot,
  getLayoutNames,
  setLayoutName,
} from '../../constants/controls';
import { getComputedGameFilter } from '../../constants/shaders';
import type { DepthPackBundle } from '../../renderer/depthTypes';
import type { Hd2dScenePackBundle } from '../../renderer/hd2dTypes';
import {
  getFrameContract,
  resolveTier1Config,
  resolveTier2Config,
  resolveTier3Config,
  DEFAULT_RENDERER_QUALITY,
} from '../../renderer/types';
import type { RendererQuality } from '../../renderer/types';
import { createSyntheticDepthPack } from '../../renderer/depthFixtures';
import { resolveRuntimeEnhancementForRom } from '../../services/profileManager';
import { buildPlayerHtml } from '../../services/emulator/playerBridge';
import {
  isNativeNdsSupported,
  ensureNativeNdsRomCached,
  startNativeNds,
  stopNativeNds,
  setNativeNdsViewport,
  setNativeNdsScreenLayout,
  sendNativeNdsTouch,
  pauseNativeNds,
  resumeNativeNds,
  loadNativeNdsState,
} from '../../services/emulator/nativeNds';
import {
  startWasmMelonNds,
  stopWasmMelonNds,
  pauseWasmMelonNds,
  resumeWasmMelonNds,
  setWasmMelonNdsLayout,
  setWasmMelonNdsMuted,
  sendWasmMelonNdsTouch,
  sendWasmMelonNdsBottomTouch,
} from '../../services/emulator/wasmMelonNds';
import { haptics } from '../../services/haptics';
import { PadGroup, SnapGuide } from '../controls/PadGroup';
import { DpadControl } from '../controls/DpadControl';
import { CartridgeInstallOverlay } from '../common/CartridgeInstallOverlay';

interface InGameViewProps {
  activeGame: Game;
  theme: Theme;
  shaders: Record<string, any>;
  romUrl: string | null;
  initialNativeSramBase64?: string;
  initialNativeState?: Uint8Array;
  initialWasmNdsSram?: Uint8Array;
  isPaused: boolean;
  setIsPaused: React.Dispatch<React.SetStateAction<boolean>>;
  isRewinding: boolean;
  setIsRewinding: (r: boolean) => void;
  /** 0 = off; 2 / 4 / 8 / 16 = fast-forward multiplier */
  isFastForward: boolean;
  ffSpeed: number;
  setFfSpeed: React.Dispatch<React.SetStateAction<number>>;
  isMuted: boolean;
  toggleAudio: () => void;
  inGameMenuOpen: boolean;
  setInGameMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
  flushLiveProgress: () => void;
  setCurrentView: (v: string) => void;
  onReturnHome?: () => void;
  onMarkUserInteracted?: () => void;
  onReboot?: () => void;
  setInGameSaveModalMode: (mode: 'save' | 'load' | null) => void;
  setGlobalSettingsOpen: (o: boolean) => void;
  exportBatterySave: (game: any, format: 'sav' | 'srm') => void;
  showToast: (msg: string) => void;
  emuFrameRef: React.RefObject<HTMLIFrameElement>;
  deckRef: React.RefObject<HTMLDivElement>;
  slotPortrait: LayoutSlot;
  setSlotPortrait: (slot: LayoutSlot) => void;
  slotLandscape: LayoutSlot;
  setSlotLandscape: (slot: LayoutSlot) => void;
  padLayoutPortrait: PadLayout;
  setPadLayoutPortrait: React.Dispatch<React.SetStateAction<PadLayout>>;
  padLayoutLandscape: PadLayout;
  setPadLayoutLandscape: React.Dispatch<React.SetStateAction<PadLayout>>;
  customizing: boolean;
  setCustomizing: (c: boolean) => void;
  selectedPad: PadGroupId;
  setSelectedPad: (id: PadGroupId) => void;
  hidePad: boolean;
  setHidePad: (h: boolean) => void;
  bindPadButton: (name: string) => Record<string, any>;
  setButtonDown?: (name: string) => void;
  setButtonUp?: (name: string) => void;
  fps?: number;
  launchGame?: (game: Game) => void;
  systemKey?: string;
  onOpenControls?: () => void;
  toggleShader?: (key: string) => void;
  updateShaderPatch?: (patch: Record<string, any>, toastMsg?: string, targetGameId?: string | null) => void;
  profileRev?: number;
  savesByGameId?: Record<string, SaveSlot[]>;
}

export const InGameView: React.FC<InGameViewProps> = ({
  activeGame,
  theme,
  shaders,
  romUrl,
  initialNativeSramBase64,
  initialNativeState,
  initialWasmNdsSram,
  isPaused,
  setIsPaused,
  isRewinding,
  setIsRewinding,
  isFastForward,
  ffSpeed,
  setFfSpeed,
  isMuted,
  toggleAudio,
  inGameMenuOpen,
  setInGameMenuOpen,
  flushLiveProgress,
  setCurrentView,
  onReturnHome,
  onMarkUserInteracted,
  onReboot,
  setInGameSaveModalMode,
  setGlobalSettingsOpen,
  exportBatterySave,
  showToast,
  emuFrameRef,
  deckRef,
  slotPortrait,
  setSlotPortrait,
  slotLandscape,
  setSlotLandscape,
  padLayoutPortrait,
  setPadLayoutPortrait,
  padLayoutLandscape,
  setPadLayoutLandscape,
  customizing,
  setCustomizing,
  selectedPad,
  setSelectedPad,
  hidePad,
  setHidePad,
  bindPadButton,
  setButtonDown,
  setButtonUp,
  fps,
  launchGame,
  systemKey,
  onOpenControls,
  toggleShader,
  updateShaderPatch,
  profileRev = 0,
  savesByGameId,
}) => {
  const landscapeDeckRef = React.useRef<HTMLDivElement | null>(null);

  const padSnapshotRef = React.useRef<{ portrait: PadLayout; landscape: PadLayout } | null>(null);
  const prevCustomizingRef = React.useRef(false);

  React.useEffect(() => {
    if (customizing && !prevCustomizingRef.current) {
      padSnapshotRef.current = {
        portrait: JSON.parse(JSON.stringify(padLayoutPortrait)),
        landscape: JSON.parse(JSON.stringify(padLayoutLandscape)),
      };
    }
    prevCustomizingRef.current = customizing;
  }, [customizing, padLayoutPortrait, padLayoutLandscape]);
  const [isPoweringOff, setIsPoweringOff] = React.useState(false);
  const [isPoweringOn, setIsPoweringOn] = React.useState(true);
  const [emuReady, setEmuReady] = React.useState(false);
  const isNds = isNdsCore(activeGame.core) || activeGame.shortSystem === 'NDS';
  const useNativeNds = isNds && isNativeNdsSupported();
  const useWasmMelonNds = isNds && !useNativeNds;
  const nativeViewportRef = React.useRef<HTMLDivElement | null>(null);
  const wasmCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [nativeReady, setNativeReady] = React.useState(false);
  const [wasmReady, setWasmReady] = React.useState(false);
  const ndsTouchActiveRef = React.useRef<number | null>(null);
  const isMutedRef = React.useRef(isMuted);
  isMutedRef.current = isMuted;

  React.useEffect(() => {
    if (!useNativeNds) return;
    document.documentElement.classList.add('native-nds-active');
    document.body.classList.add('native-nds-active');
    return () => {
      document.documentElement.classList.remove('native-nds-active');
      document.body.classList.remove('native-nds-active');
    };
  }, [useNativeNds]);

  const getNdsViewportRect = React.useCallback(() => {
    const el = nativeViewportRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
    return {
      x: Math.round(r.left * dpr),
      y: Math.round(r.top * dpr),
      width: Math.round(r.width * dpr),
      height: Math.round(r.height * dpr),
    };
  }, []);

  React.useEffect(() => {
    if (!useNativeNds || !activeGame.real || !romUrl) {
      setNativeReady(false);
      return;
    }
    let cancelled = false;
    setNativeReady(false);
    (async () => {
      try {
        const cacheKey = activeGame.launchMode === 'enhanced'
          ? (activeGame.enhancedSha256 || activeGame.sha256 || activeGame.crc32)
          : (activeGame.sha256 || activeGame.crc32);
        const romPath = await ensureNativeNdsRomCached(activeGame.id, romUrl, cacheKey);
        if (cancelled) return;
        const rect = getNdsViewportRect() || { x: 0, y: 0, width: 256, height: 384 };
        await startNativeNds({
          gameId: activeGame.id,
          romPath,
          sramBase64: initialNativeSramBase64,
          muted: isMutedRef.current,
          screenLayout: isLandscapeRef.current
            ? (ndsLandscapeSwappedRef.current ? 'hybrid-bottom' : 'hybrid-top')
            : 'top-bottom',
          ...rect,
        });
        if (cancelled) {
          stopNativeNds().catch(() => {});
          return;
        }
        if (initialNativeState && initialNativeState.length > 0) {
          await loadNativeNdsState(initialNativeState).catch(() => false);
        }
        if (cancelled) {
          stopNativeNds().catch(() => {});
          return;
        }
        setNativeReady(true);
        setEmuReady(true);
        const syncedRect = getNdsViewportRect();
        if (syncedRect) {
          setNativeNdsViewport(syncedRect).catch(() => {});
        }
      } catch (err) {
        if (!cancelled) {
          console.error('Native NDS start failed', err);
          showToast('Failed to start native NDS core');
        }
      }
    })();
    return () => {
      cancelled = true;
      setNativeReady(false);
      stopNativeNds().catch(() => {});
    };
  }, [useNativeNds, activeGame.id, activeGame.real, romUrl, initialNativeSramBase64, initialNativeState, getNdsViewportRect, showToast]);

  React.useEffect(() => {
    if (!useWasmMelonNds || !activeGame.real || !romUrl || !wasmCanvasRef.current) {
      setWasmReady(false);
      return;
    }
    let cancelled = false;
    setWasmReady(false);
    (async () => {
      try {
        const res = await fetch(romUrl);
        const romBytes = new Uint8Array(await res.arrayBuffer());
        if (cancelled || !wasmCanvasRef.current) return;
        await startWasmMelonNds({
          canvas: wasmCanvasRef.current,
          romBytes,
          romName: `${activeGame.title || activeGame.id}.nds`,
          initialSram: initialWasmNdsSram,
          initialState: initialNativeState,
          muted: isMutedRef.current,
          layout: isLandscapeRef.current
            ? (ndsLandscapeSwappedRef.current ? 'hybrid-swapped' : 'hybrid')
            : 'portrait',
        });
        if (cancelled) {
          stopWasmMelonNds();
          return;
        }
        setWasmMelonNdsMuted(isMutedRef.current);
        setWasmReady(true);
        setEmuReady(true);
      } catch (err) {
        if (!cancelled) {
          console.error('WASM melonDS start failed', err);
          showToast('Failed to start NDS emulator');
        }
      }
    })();
    return () => {
      cancelled = true;
      setWasmReady(false);
      stopWasmMelonNds();
    };
  }, [useWasmMelonNds, activeGame.id, activeGame.real, activeGame.title, romUrl, initialWasmNdsSram, initialNativeState, showToast]);

  React.useEffect(() => {
    if (useNativeNds && nativeReady) {
      (isPaused ? pauseNativeNds() : resumeNativeNds()).catch(() => {});
    } else if (useWasmMelonNds && wasmReady) {
      if (isPaused) pauseWasmMelonNds();
      else resumeWasmMelonNds();
    }
  }, [useNativeNds, nativeReady, useWasmMelonNds, wasmReady, isPaused]);
  const [quickMenuOpen, setQuickMenuOpen] = React.useState(false);
  const [menuPosPortrait, setMenuPosPortrait] = React.useState<{ x: number; y: number }>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('retro_menu_btn_pos_portrait') || 'null');
      if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') return saved;
    } catch {}
    if (typeof window !== 'undefined') {
      return { x: 12, y: Math.max(12, window.innerHeight - 48) };
    }
    return { x: 12, y: 560 };
  });
  const [menuXLandscape, setMenuXLandscape] = React.useState<number>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('retro_menu_btn_pos_landscape') || 'null');
      if (typeof saved === 'number') return saved;
      if (saved && typeof saved.x === 'number') return saved.x;
    } catch {}
    if (typeof window !== 'undefined') {
      return Math.max(120, Math.round(window.innerWidth * 0.24));
    }
    return 180;
  });
  const menuDragRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    lastX: number;
    lastY: number;
    moved: boolean;
  } | null>(null);

  React.useEffect(() => {
    setEmuReady(false);
  }, [romUrl, activeGame.id]);

  React.useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== emuFrameRef.current?.contentWindow) return;
      if (e.data?.type === 'ejs-ready') {
        setEmuReady(true);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [emuFrameRef]);

  const tier1Config = React.useMemo(
    () => resolveTier1Config(shaders, activeGame?.id),
    [shaders, activeGame?.id]
  );
  const tier2Config = React.useMemo(
    () => resolveTier2Config(shaders, activeGame?.id),
    [shaders, activeGame?.id]
  );
  const tier3Config = React.useMemo(
    () => resolveTier3Config(shaders, activeGame?.id),
    [shaders, activeGame?.id]
  );
  const latestTier1Ref = React.useRef(tier1Config);
  latestTier1Ref.current = tier1Config;
  const latestTier2Ref = React.useRef(tier2Config);
  latestTier2Ref.current = tier2Config;
  const latestTier3Ref = React.useRef(tier3Config);
  latestTier3Ref.current = tier3Config;

  // Renderer quality preset (global, device-level). Ref-based so changing it mid-game
  // flows through setRendererConfig instead of reloading the EmulatorJS iframe.
  const resolveQualityPref = React.useCallback(
    () =>
      shaders.rendererQuality === 'low' ||
      shaders.rendererQuality === 'medium' ||
      shaders.rendererQuality === 'high'
        ? (shaders.rendererQuality as RendererQuality)
        : DEFAULT_RENDERER_QUALITY,
    [shaders.rendererQuality]
  );
  const latestRendererQualityRef = React.useRef<RendererQuality>(resolveQualityPref());
  latestRendererQualityRef.current = resolveQualityPref();

  const frameContract = React.useMemo(
    () => getFrameContract(EJS_CORES[activeGame.core] || 'gb', tier1Config.coreColorCorrection),
    [activeGame.core, tier1Config.coreColorCorrection]
  );

  const [installedDepthPack, setInstalledDepthPack] = React.useState<DepthPackBundle | null>(null);
  const [installedHd2dPack, setInstalledHd2dPack] = React.useState<Hd2dScenePackBundle | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    if (!activeGame?.real) {
      setInstalledDepthPack(null);
      setInstalledHd2dPack(null);
      return;
    }
    resolveRuntimeEnhancementForRom({
      platform: activeGame.shortSystem?.toLowerCase(),
      sha256: activeGame.sha256,
      gameCode: activeGame.gameCode,
    })
      .then((res) => {
        if (!cancelled) {
          setInstalledDepthPack(res.depthPack);
          setInstalledHd2dPack(res.hd2dPack || null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInstalledDepthPack(null);
          setInstalledHd2dPack(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeGame?.id, activeGame?.real, activeGame?.sha256, activeGame?.gameCode, activeGame?.shortSystem, profileRev]);

  const activeDepthPack = React.useMemo(() => {
    if (installedDepthPack) return installedDepthPack;
    if (!tier2Config.useTestFixture) return null;
    return createSyntheticDepthPack(
      frameContract.nativeWidth,
      frameContract.nativeHeight,
      'builtin-test-fixture'
    );
  }, [installedDepthPack, tier2Config.useTestFixture, frameContract.nativeWidth, frameContract.nativeHeight]);

  const activeHd2dPack = React.useMemo(() => {
    return installedHd2dPack || null;
  }, [installedHd2dPack]);

  const hasPerGameOverride = Boolean(
    activeGame?.id && shaders?.perGame && typeof shaders.perGame[activeGame.id] === 'object'
  );

  const lastEnhancedModeRef = React.useRef<'tier1' | 'tier2' | 'tier3'>('tier3');
  if (
    tier1Config.mode === 'tier1' ||
    tier1Config.mode === 'tier2' ||
    tier1Config.mode === 'tier3'
  ) {
    lastEnhancedModeRef.current = tier1Config.mode;
  }

  const toggleVisualModeAb = React.useCallback(() => {
    const preferredEnhanced =
      lastEnhancedModeRef.current === 'tier2' && !activeDepthPack
        ? 'tier3'
        : lastEnhancedModeRef.current;
    const nextMode = tier1Config.mode === 'original' ? preferredEnhanced : 'original';
    const label =
      nextMode === 'tier3'
        ? activeHd2dPack
          ? `Visual Mode: HD-2D Pack (${activeHd2dPack.sceneLabel})`
          : 'Visual Mode: HD-2D Octopath Diorama'
        : nextMode === 'tier2'
          ? `Visual Mode: Depth-Aware 2.5D${activeDepthPack?.isTestFixture ? ' (Test Fixture)' : ''}`
          : nextMode === 'tier1'
            ? 'Visual Mode: Pixel Enhanced (Tier 1)'
            : 'Visual Mode: Original (Raw Core)';
    if (updateShaderPatch) {
      updateShaderPatch(
        { visualMode: nextMode, hdr3d: nextMode !== 'original', useHd2dSliceFixture: false },
        label,
        hasPerGameOverride ? activeGame.id : null
      );
    } else if (toggleShader) {
      toggleShader('hdr3d');
    }
  }, [
    tier1Config.mode,
    activeHd2dPack,
    activeDepthPack,
    updateShaderPatch,
    toggleShader,
    hasPerGameOverride,
    activeGame?.id,
  ]);

  React.useEffect(() => {
    if (!activeGame.real || !romUrl) return;
    try {
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.setDepthPack === 'function') {
        win.setDepthPack(activeDepthPack);
      } else {
        win?.postMessage?.({ type: 'ejs-set-depth-pack', pack: activeDepthPack }, '*');
      }
    } catch {}
  }, [activeGame.real, romUrl, emuReady, activeDepthPack, emuFrameRef]);

  React.useEffect(() => {
    if (!activeGame.real || !romUrl) return;
    try {
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.setHd2dPack === 'function') {
        win.setHd2dPack(activeHd2dPack);
      } else {
        win?.postMessage?.({ type: 'ejs-set-hd2d-pack', pack: activeHd2dPack }, '*');
      }
    } catch {}
  }, [activeGame.real, romUrl, emuReady, activeHd2dPack, emuFrameRef]);

  React.useEffect(() => {
    if (!activeGame.real || !romUrl) return;
    try {
      const win = emuFrameRef.current?.contentWindow as any;
      const combined = {
        ...tier1Config,
        ...tier2Config,
        ...tier3Config,
        tier2FogColor: tier2Config.fogColor,
        tier3FogColor: tier3Config.fogColor,
        rendererQuality: latestRendererQualityRef.current,
      };
      const active = tier1Config.mode !== 'original';
      if (typeof win?.setRendererConfig === 'function') {
        win.setRendererConfig(combined);
      } else {
        win?.postMessage?.({ type: 'ejs-set-renderer-config', config: combined }, '*');
        if (typeof win?.setHdr3dShader === 'function') {
          win.setHdr3dShader(active);
        } else {
          win?.postMessage?.({ type: 'ejs-set-hdr3d', active }, '*');
        }
      }
    } catch {}
  }, [activeGame.real, romUrl, emuReady, tier1Config, tier2Config, tier3Config, shaders.hdr3d, shaders.rendererQuality, emuFrameRef]);

  const dpadHeldRef = React.useRef({ left: false, right: false, up: false, down: false });
  const pushParallaxFromDpad = React.useCallback(() => {
    const allowTier2 =
      tier1Config.mode === 'tier2' && Boolean(activeDepthPack) && tier2Config.parallaxStrength > 0;
    const allowTier3 = tier1Config.mode === 'tier3' && tier3Config.cameraSway > 0;
    if (!allowTier2 && !allowTier3) return;
    const h = dpadHeldRef.current;
    const nx = (h.right ? 1 : 0) - (h.left ? 1 : 0);
    const ny = (h.up ? 1 : 0) - (h.down ? 1 : 0);
    try {
      const win = emuFrameRef.current?.contentWindow as any;
      if (typeof win?.setParallaxInput === 'function') {
        win.setParallaxInput(nx, ny);
      } else {
        win?.postMessage?.({ type: 'ejs-set-parallax', x: nx, y: ny }, '*');
      }
    } catch {}
  }, [
    tier1Config.mode,
    activeDepthPack,
    tier2Config.parallaxStrength,
    tier3Config.cameraSway,
    emuFrameRef,
  ]);

  const handleDpadDown = React.useCallback(
    (dir: string) => {
      if (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down') {
        dpadHeldRef.current[dir] = true;
        pushParallaxFromDpad();
      }
      setButtonDown?.(dir);
    },
    [setButtonDown, pushParallaxFromDpad]
  );

  const handleDpadUp = React.useCallback(
    (dir: string) => {
      if (dir === 'left' || dir === 'right' || dir === 'up' || dir === 'down') {
        dpadHeldRef.current[dir] = false;
        pushParallaxFromDpad();
      }
      setButtonUp?.(dir);
    },
    [setButtonUp, pushParallaxFromDpad]
  );
  const [showCartridgeTools, setShowCartridgeTools] = React.useState(false);
  const [saveFormat, setSaveFormat] = React.useState<'sav' | 'srm'>('sav');
  const [showPadHint, setShowPadHint] = React.useState(() => {
    try {
      return localStorage.getItem('retro_pad_hint_seen') !== '1';
    } catch {
      return false;
    }
  });

  const dismissPadHint = React.useCallback(() => {
    setShowPadHint(false);
    try {
      localStorage.setItem('retro_pad_hint_seen', '1');
    } catch {}
  }, []);

  React.useEffect(() => {
    setIsPoweringOn(true);
    const timer = setTimeout(() => {
      setIsPoweringOn(false);
    }, 320);
    return () => clearTimeout(timer);
  }, [activeGame?.id]);

  const exitingRef = React.useRef(false);
  const exitTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        window.clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, []);

  const triggerExitWithCeremony = React.useCallback(() => {
    if (exitingRef.current) return;
    exitingRef.current = true;
    setInGameMenuOpen(false);
    setIsPoweringOff(true);
    showToast('Progress auto-saved • Safe to resume anytime');
    exitTimerRef.current = window.setTimeout(() => {
      exitTimerRef.current = null;
      if (onReturnHome) {
        onReturnHome();
      } else {
        flushLiveProgress();
        setCurrentView('home');
      }
    }, 260);
  }, [onReturnHome, flushLiveProgress, setCurrentView, setInGameMenuOpen, showToast]);

  const latestSaveSlot = React.useMemo(() => {
    const slots = (savesByGameId && activeGame?.id ? savesByGameId[activeGame.id] : []) || [];
    return slots.find((s) => !s.empty && s.timestamp) || slots.find((s) => !s.empty) || null;
  }, [savesByGameId, activeGame?.id]);

  // ── Fullscreen / Landscape mode ──────────────────────────────────────────
  const [isFullscreen, setIsFullscreen] = React.useState(false);
  const [isLandscape, setIsLandscape] = React.useState(
    () => typeof window !== 'undefined' && (window.innerWidth > window.innerHeight || window.matchMedia('(orientation: landscape)').matches)
  );
  const isLandscapeRef = React.useRef(isLandscape);
  isLandscapeRef.current = isLandscape;
  const isNdsHybridLandscape = isNds && isLandscape;
  const [ndsLandscapeSwapped, setNdsLandscapeSwapped] = React.useState(false);
  const ndsLandscapeSwappedRef = React.useRef(ndsLandscapeSwapped);
  ndsLandscapeSwappedRef.current = ndsLandscapeSwapped;
  const isNdsHybridSwapped = isNdsHybridLandscape && ndsLandscapeSwapped;

  const releaseActiveNdsTouch = React.useCallback(() => {
    if (ndsTouchActiveRef.current === null) return;
    ndsTouchActiveRef.current = null;
    if (useNativeNds) {
      sendNativeNdsTouch(-1, -1, false).catch(() => {});
    } else if (useWasmMelonNds) {
      sendWasmMelonNdsBottomTouch(0, 0, false);
    }
  }, [useNativeNds, useWasmMelonNds]);

  React.useEffect(() => {
    if (!isLandscape) {
      releaseActiveNdsTouch();
    }
  }, [isLandscape, releaseActiveNdsTouch]);

  React.useEffect(() => {
    if (!useNativeNds || !nativeReady) return;
    setNativeNdsScreenLayout(
      isLandscape ? (ndsLandscapeSwapped ? 'hybrid-bottom' : 'hybrid-top') : 'top-bottom'
    ).catch(() => {});
    const raf = requestAnimationFrame(() => {
      const rect = getNdsViewportRect();
      if (rect) setNativeNdsViewport(rect).catch(() => {});
    });
    const timer = window.setTimeout(() => {
      const rect = getNdsViewportRect();
      if (rect) setNativeNdsViewport(rect).catch(() => {});
    }, 80);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [useNativeNds, nativeReady, isLandscape, ndsLandscapeSwapped, getNdsViewportRect]);

  React.useEffect(() => {
    if (!useWasmMelonNds || !wasmReady) return;
    setWasmMelonNdsLayout(
      isLandscape ? (ndsLandscapeSwapped ? 'hybrid-swapped' : 'hybrid') : 'portrait'
    );
  }, [useWasmMelonNds, wasmReady, isLandscape, ndsLandscapeSwapped]);

  React.useEffect(() => {
    const mq = window.matchMedia('(orientation: landscape)');
    const updateOrientation = () => {
      const isLand = (mq && mq.matches) || (window.innerWidth > window.innerHeight);
      setIsLandscape(isLand);
    };
    updateOrientation();
    mq.addEventListener('change', updateOrientation);
    window.addEventListener('resize', updateOrientation);
    window.addEventListener('orientationchange', updateOrientation);
    return () => {
      mq.removeEventListener('change', updateOrientation);
      window.removeEventListener('resize', updateOrientation);
      window.removeEventListener('orientationchange', updateOrientation);
    };
  }, []);

  // ── Orientation-specific Pad Layout & Controls ────────────────────────────
  const activeSlot = isLandscape ? slotLandscape : slotPortrait;
  const setActiveSlotHandler = isLandscape ? setSlotLandscape : setSlotPortrait;
  const padLayout = isLandscape ? padLayoutLandscape : padLayoutPortrait;
  const setPadLayout = isLandscape ? setPadLayoutLandscape : setPadLayoutPortrait;

  // ── Auto-fit: shrink pads proportionally on small decks so they never clip ─
  const [deckBox, setDeckBox] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = (isLandscape ? landscapeDeckRef : deckRef).current;
    if (!el) { setDeckBox({ w: 0, h: 0 }); return; }
    const update = () => setDeckBox({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLandscape, hidePad, customizing, showCartridgeTools]);

  // ── Pad Opacity / Transparency ───────────────────────────────────────────
  const [padOpacity, setPadOpacityState] = React.useState<number>(() => {
    try {
      const v = parseFloat(localStorage.getItem('retro_pad_opacity') || '1');
      return isNaN(v) ? 1 : v;
    } catch {
      return 1;
    }
  });
  const setPadOpacity = React.useCallback((v: number) => {
    setPadOpacityState(v);
    try {
      localStorage.setItem('retro_pad_opacity', String(v));
    } catch {}
  }, []);

  const padFitScale = React.useMemo(() => {
    if (!deckBox.w || !deckBox.h) return 1;
    if (isLandscape) {
      return Math.max(0.75, Math.min(1.08, Math.min(deckBox.w / 760, deckBox.h / 360)));
    }
    return Math.max(0.78, Math.min(1.12, Math.min(deckBox.w / 375, deckBox.h / 310)));
  }, [deckBox, isLandscape]);

  const scaledPadLayout = React.useMemo(() => {
    const merged = { ...getDefaultPadLayout(isLandscape, systemKey), ...padLayout };
    if (padFitScale >= 0.999) return merged;
    const out = { ...merged } as PadLayout;
    (Object.keys(out) as PadGroupId[]).forEach((k) => {
      const g = out[k];
      if (g && k !== 'screen') {
        out[k] = { ...g, s: (g.s || 1) * padFitScale };
      }
    });
    return out;
  }, [padLayout, padFitScale, isLandscape, systemKey]);

  const movePad = React.useCallback(
    (id: PadGroupId, x: number, y: number) => {
      const mirrored = mirrorPadPosition(id, x, y);
      setPadLayout((l) => {
        const defaults = getDefaultPadLayout(isLandscape, systemKey);
        const curr = l[id] || defaults[id] || { x: 0.5, y: 0.5, s: 1 };
        const next: PadLayout = { ...l, [id]: { ...curr, x: mirrored.x, y: mirrored.y } };
        if (mirrored.partnerId && mirrored.partnerX !== undefined && mirrored.partnerY !== undefined) {
          const partnerCurr = l[mirrored.partnerId] || defaults[mirrored.partnerId] || { x: 0.5, y: 0.5, s: 1 };
          next[mirrored.partnerId] = { ...partnerCurr, x: mirrored.partnerX, y: mirrored.partnerY };
        }
        return next;
      });
    },
    [setPadLayout, isLandscape, systemKey]
  );

  const scalePad = React.useCallback(
    (id: PadGroupId, s: number) => {
      const pairedId = getMirroredPartner(id);
      setPadLayout((l) => {
        const defaults = getDefaultPadLayout(isLandscape, systemKey);
        const curr = l[id] || defaults[id] || { x: 0.5, y: 0.5, s: 1 };
        const next: PadLayout = { ...l, [id]: { ...curr, s } };
        if (pairedId) {
          const pairedCurr = l[pairedId] || defaults[pairedId] || { x: 0.5, y: 0.5, s: 1 };
          next[pairedId] = { ...pairedCurr, s };
        }
        return next;
      });
    },
    [setPadLayout, isLandscape, systemKey]
  );

  const safeBindPadButton = React.useCallback(
    (name: string) => {
      if (customizing) {
        return {
          onPointerDown: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onPointerUp: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onPointerCancel: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onTouchStart: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onTouchEnd: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onTouchCancel: (e: React.SyntheticEvent) => {
            e.preventDefault();
            e.stopPropagation();
          },
          onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
        };
      }
      return bindPadButton(name);
    },
    [customizing, bindPadButton]
  );

  React.useEffect(() => {
    const onFsChange = () => {
      const isFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      setIsFullscreen(isFs);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    document.addEventListener('webkitfullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      document.removeEventListener('webkitfullscreenchange', onFsChange);
    };
  }, []);

  React.useEffect(() => {
    const frame = emuFrameRef.current;
    return () => {
      try {
        const win = frame?.contentWindow as any;
        if (win) {
          if (typeof win.destroyEmulator === 'function') {
            win.destroyEmulator();
          } else if (win.EJS_emulator?.gameManager?.toggleMainLoop) {
            win.EJS_emulator.gameManager.toggleMainLoop(0);
          }
          if (typeof win.setAudioMuted === 'function') win.setAudioMuted(true);
        }
        if (frame) {
          frame.src = 'about:blank';
        }
      } catch (e) {}
    };
  }, [romUrl, emuFrameRef]);

  const toggleFullscreen = React.useCallback(async () => {
    const androidOrient = (window as any).AndroidOrientation;
    const doc = document as any;
    const el = document.documentElement as any;
    const fsEl = doc.fullscreenElement || doc.webkitFullscreenElement || doc.mozFullScreenElement || doc.msFullscreenElement;
    const entering = androidOrient?.setOrientation ? !isLandscape && !fsEl : !fsEl;

    if (entering) {
      if (androidOrient?.setOrientation) {
        androidOrient.setOrientation('landscape');
      }
      const reqFs = el.requestFullscreen || el.webkitRequestFullscreen || el.mozRequestFullScreen || el.msRequestFullscreen;
      if (reqFs) {
        try {
          await reqFs.call(el);
          setIsFullscreen(true);
          try {
            await (screen.orientation as any)?.lock?.('landscape');
          } catch {}
        } catch {
          if (!androidOrient?.setOrientation) {
            showToast?.('Fullscreen is blocked by this browser');
          }
        }
      } else if (!androidOrient?.setOrientation) {
        showToast?.('Fullscreen is not supported in this browser');
      }
    } else {
      if (androidOrient?.setOrientation) {
        androidOrient.setOrientation('portrait');
      }
      const exitFs = doc.exitFullscreen || doc.webkitExitFullscreen || doc.mozCancelFullScreen || doc.msExitFullscreen;
      if (fsEl && exitFs) {
        try {
          await exitFs.call(doc);
        } catch {}
      }
      setIsFullscreen(false);
      try {
        (screen.orientation as any)?.unlock?.();
      } catch {}
    }
  }, [isLandscape, showToast]);

  React.useEffect(() => {
    return () => {
      (window as any).AndroidOrientation?.setOrientation?.('portrait');
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, []);

  // ── Draggable customizer state ───────────────────────────────────────────
  const [customizerPos, setCustomizerPos] = React.useState<{ x: number; y: number } | null>(null);
  const customizerRef = React.useRef<HTMLDivElement | null>(null);
  const isDraggingCustomizer = React.useRef(false);
  const dragStartOffset = React.useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const handleCustomizerDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const el = customizerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    dragStartOffset.current = {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
    isDraggingCustomizer.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (err) {}
    setCustomizerPos({ x: rect.left, y: rect.top });
  };

  const handleCustomizerDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCustomizer.current) return;
    const el = customizerRef.current;
    const width = el ? el.offsetWidth : 320;
    const height = el ? el.offsetHeight : 120;
    const newX = Math.max(8, Math.min(window.innerWidth - width - 8, e.clientX - dragStartOffset.current.x));
    const newY = Math.max(8, Math.min(window.innerHeight - height - 8, e.clientY - dragStartOffset.current.y));
    setCustomizerPos({ x: newX, y: newY });
  };

  const handleCustomizerDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isDraggingCustomizer.current) {
      isDraggingCustomizer.current = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch (err) {}
    }
  };

  // ── Canva-style Snap Guides & Screen Dragging ─────────────────────────────
  const [activeSnapGuide, setActiveSnapGuide] = React.useState<SnapGuide | null>(null);
  const screenDraggingRef = React.useRef(false);
  const screenStartClientYRef = React.useRef(0);
  const screenInitialYRef = React.useRef(0.5);
  const screenSnappedRef = React.useRef(false);

  // ── Layout names and inline renaming ──────────────────────────────────────
  const [layoutNames, setLayoutNames] = React.useState<Record<LayoutSlot, string>>(() => getLayoutNames(isLandscape, systemKey));
  const [editingLayoutName, setEditingLayoutName] = React.useState(false);
  const [nameInput, setNameInput] = React.useState('');

  React.useEffect(() => {
    setLayoutNames(getLayoutNames(isLandscape, systemKey));
  }, [isLandscape, systemKey]);

  React.useEffect(() => {
    const handleLayoutUpdate = () => {
      setLayoutNames(getLayoutNames(isLandscape, systemKey));
    };
    window.addEventListener('retro_layout_updated', handleLayoutUpdate);
    return () => window.removeEventListener('retro_layout_updated', handleLayoutUpdate);
  }, [isLandscape, systemKey]);

  const renderActions = () =>
    isNds ? (
      <div
        className={`relative select-none touch-none flex items-center justify-center p-1.5 ${
          isNds ? 'nds-abxy-well' : ''
        }`}
        style={{ contain: 'layout style', transform: 'translateZ(0)' }}
      >
        <div className="grid grid-cols-3 grid-rows-3 gap-0.5 w-[132px] h-[132px] items-center justify-items-center touch-none select-none">
          <div />
          <button
            type="button"
            tabIndex={0}
            {...safeBindPadButton('actionX')}
            className="relative w-11 h-11 rounded-full font-black text-xs flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1"
            aria-label="Button X"
          >
            <span className={`text-[11px] font-black ${theme.accentText} dark:text-zinc-200 pointer-events-none`}>X</span>
          </button>
          <div />

          <button
            type="button"
            tabIndex={0}
            {...safeBindPadButton('actionY')}
            className="relative w-11 h-11 rounded-full font-black text-xs flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1"
            aria-label="Button Y"
          >
            <span className={`text-[11px] font-black ${theme.accentText} dark:text-zinc-200 pointer-events-none`}>Y</span>
          </button>
          <div />
          <button
            type="button"
            tabIndex={0}
            {...safeBindPadButton('actionA')}
            className="relative w-11 h-11 rounded-full font-black text-xs flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1"
            aria-label="Button A"
          >
            <span className={`text-[11px] font-black ${theme.accentText} dark:text-zinc-200 pointer-events-none`}>A</span>
          </button>

          <div />
          <button
            type="button"
            tabIndex={0}
            {...safeBindPadButton('actionB')}
            className="relative w-11 h-11 rounded-full font-black text-xs flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1"
            aria-label="Button B"
          >
            <span className={`text-[11px] font-black ${theme.accentText} dark:text-zinc-200 pointer-events-none`}>B</span>
          </button>
          <div />
        </div>
      </div>
    ) : (
      <div
        className="relative select-none touch-none flex items-center justify-center p-2"
        style={{ contain: 'layout style', transform: 'translateZ(0)' }}
      >
        {/* Molded Recessed Shell Socket Bed with -25deg Rotation */}
        <div
          className="rounded-[40px] gb-socket-bed flex items-center gap-4 px-3.5 py-2.5 -rotate-[25deg] touch-none select-none"
        >
          {/* Button B (Left in rotated frame -> lower-left physically) */}
          <div className="flex flex-col items-center touch-none select-none">
            <button
              type="button"
              tabIndex={0}
              {...safeBindPadButton('actionB')}
              className="relative rounded-full font-black text-base flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1.5"
              style={{ width: '3.4rem', height: '3.4rem' }}
              aria-label="Button B"
            />
            <span className={`mt-1.5 text-[12px] font-black italic tracking-widest ${theme.accentText} dark:text-zinc-400 select-none pointer-events-none`}>
              B
            </span>
          </div>

          {/* Button A (Right in rotated frame -> upper-right physically) */}
          <div className="flex flex-col items-center touch-none select-none">
            <button
              type="button"
              tabIndex={0}
              {...safeBindPadButton('actionA')}
              className="relative rounded-full font-black text-base flex items-center justify-center touch-none select-none gb-action-dome before:content-[''] before:absolute before:-inset-1.5"
              style={{ width: '3.4rem', height: '3.4rem' }}
              aria-label="Button A"
            />
            <span className={`mt-1.5 text-[12px] font-black italic tracking-widest ${theme.accentText} dark:text-zinc-400 select-none pointer-events-none`}>
              A
            </span>
          </div>
        </div>
      </div>
    );

  const renderBtnL = () => (
    <div
      onClick={() => {
        if (customizing) setSelectedPad('btnL');
      }}
      className={`rounded-xl transition ${
        hasHardwareSkin ? 'nds-shoulder-well' : ''
      } ${
        customizing && selectedPad === 'btnL'
          ? 'border-2 accent-ring cursor-pointer'
          : customizing
          ? 'border-2 border-white/30 cursor-pointer'
          : ''
      }`}
    >
      <button
        type="button"
        tabIndex={0}
        {...safeBindPadButton('btnL')}
        className={`${isLandscape ? 'w-20 h-10' : 'w-16 h-8'} rounded-xl font-mono font-black text-xs shadow-md flex items-center justify-center tactile-btn touch-none select-none accent-active ${
          hasHardwareSkin
            ? 'nds-shoulder-cap text-zinc-200'
            : shaders.amoled
            ? 'bg-zinc-950 text-zinc-200 border border-white/10'
            : 'bg-zinc-900/90 text-zinc-100 border border-white/15 shadow-inner'
        }`}
        aria-label="L Shoulder"
      >
        L
      </button>
    </div>
  );

  const renderBtnR = () => (
    <div
      onClick={() => {
        if (customizing) setSelectedPad('btnR');
      }}
      className={`rounded-xl transition ${
        hasHardwareSkin ? 'nds-shoulder-well' : ''
      } ${
        customizing && selectedPad === 'btnR'
          ? 'border-2 accent-ring cursor-pointer'
          : customizing
          ? 'border-2 border-white/30 cursor-pointer'
          : ''
      }`}
    >
      <button
        type="button"
        tabIndex={0}
        {...safeBindPadButton('btnR')}
        className={`${isLandscape ? 'w-20 h-10' : 'w-16 h-8'} rounded-xl font-mono font-black text-xs shadow-md flex items-center justify-center tactile-btn touch-none select-none accent-active ${
          hasHardwareSkin
            ? 'nds-shoulder-cap text-zinc-200'
            : shaders.amoled
            ? 'bg-zinc-950 text-zinc-200 border border-white/10'
            : 'bg-zinc-900/90 text-zinc-100 border border-white/15 shadow-inner'
        }`}
        aria-label="R Shoulder"
      >
        R
      </button>
    </div>
  );

  const renderSelect = () => (
    <div
      onClick={() => {
        if (customizing) setSelectedPad('select');
      }}
      className={`p-1 rounded-xl transition ${
        customizing && selectedPad === 'select'
          ? 'border-2 border-emerald-400 ring-2 ring-emerald-400/50 cursor-pointer'
          : customizing
          ? 'border-2 border-white/30 cursor-pointer'
          : ''
      }`}
    >
      <button
        type="button"
        tabIndex={0}
        {...safeBindPadButton('select')}
        className="min-w-[60px] flex flex-col items-center gap-1.5 group touch-none select-none"
        aria-label="Select button"
      >
        <div
          className="rounded-full gb-rubber-pill -rotate-[25deg]"
          style={{ width: '3.2rem', height: '0.95rem' }}
        />
        <span className={`text-[10px] font-black italic tracking-widest ${theme.accentText} dark:text-zinc-400 uppercase select-none`}>
          SELECT
        </span>
      </button>
    </div>
  );

  const renderStart = () => (
    <div
      onClick={() => {
        if (customizing) setSelectedPad('start');
      }}
      className={`p-1 rounded-xl transition ${
        customizing && selectedPad === 'start'
          ? 'border-2 border-emerald-400 ring-2 ring-emerald-400/50 cursor-pointer'
          : customizing
          ? 'border-2 border-white/30 cursor-pointer'
          : ''
      }`}
    >
      <button
        type="button"
        tabIndex={0}
        {...safeBindPadButton('start')}
        className="min-w-[60px] flex flex-col items-center gap-1.5 group touch-none select-none"
        aria-label="Start button"
      >
        <div
          className="rounded-full gb-rubber-pill -rotate-[25deg]"
          style={{ width: '3.2rem', height: '0.95rem' }}
        />
        <span className={`text-[10px] font-black italic tracking-widest ${theme.accentText} dark:text-zinc-400 uppercase select-none`}>
          START
        </span>
      </button>
    </div>
  );

  const renderTransport = (compact = false) => (
    <div
      className={`flex items-center justify-center ${
        compact
          ? isNdsHybridLandscape
            ? 'gap-1.5'
            : isNds
            ? 'gap-[56px]'
            : 'gap-[72px]'
          : isNds
            ? 'gap-2 w-[156px] grid grid-cols-2'
            : 'gap-1 w-[186px] grid grid-cols-3'
      } select-none touch-none`}
    >
      {/* Pause Toggle */}
      <button
        type="button"
        aria-label={isPaused ? 'Resume game' : 'Pause game'}
        onClick={() => {
          if (customizing) {
            setSelectedPad('transport');
            return;
          }
          haptics.toggle();
          setIsPaused((p) => !p);
        }}
        className={`relative flex items-center justify-center gap-1 ${
          compact
            ? isNdsHybridLandscape
              ? 'h-[28px] min-w-[44px] px-2 rounded-md before:content-[\'\'] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-1'
              : 'h-[28px] min-w-[92px] px-3.5 rounded-md before:content-[\'\'] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-2'
            : 'py-1 px-1.5 min-h-[30px] rounded-lg text-[9px] font-bold'
        } border transition-transform duration-75 active:scale-95 touch-none select-none tactile-btn ${
          isPaused
            ? 'bg-amber-500 text-zinc-950 border-amber-300 shadow-lg'
            : hasHardwareSkin
              ? 'nds-transport-btn text-zinc-200'
              : shaders.amoled
                ? 'bg-black text-zinc-200 border-zinc-800 hover:bg-zinc-900'
                : 'bg-zinc-950/80 text-zinc-200 border-white/10 hover:bg-zinc-900'
        }`}
        title={isPaused ? 'Resume' : 'Pause'}
      >
        {isPaused ? <Play className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} fill-current`} /> : <Pause className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />}
        {!compact && <span>{isPaused ? 'Resume' : 'Pause'}</span>}
      </button>

      {/* Hold Rewind (hidden on NDS) */}
      {!isNds && (
        <button
          type="button"
          aria-label="Hold to Rewind"
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              setIsRewinding(true);
            }
          }}
          onKeyUp={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              setIsRewinding(false);
            }
          }}
          onPointerDown={(e) => {
            e.preventDefault();
            if (customizing) {
              setSelectedPad('transport');
              return;
            }
            try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch (err) {}
            haptics.toggle();
            setIsRewinding(true);
          }}
          onPointerUp={(e) => {
            try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch (err) {}
            if (!customizing) setIsRewinding(false);
          }}
          onPointerCancel={(e) => {
            try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch (err) {}
            if (!customizing) setIsRewinding(false);
          }}
          onPointerLeave={(e) => {
            try { (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId); } catch (err) {}
            if (!customizing) setIsRewinding(false);
          }}
          onTouchEnd={() => {
            if (!customizing) setIsRewinding(false);
          }}
          onTouchCancel={() => {
            if (!customizing) setIsRewinding(false);
          }}
          onContextMenu={(e) => e.preventDefault()}
          className={`relative flex items-center justify-center gap-1 ${
            compact ? 'h-[28px] min-w-[92px] px-3.5 rounded-md before:content-[\'\'] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-2' : 'py-1 px-1.5 min-h-[30px] rounded-lg text-[9px] font-bold'
          } border transition-transform duration-75 active:scale-95 touch-none select-none tactile-btn ${
            isRewinding
              ? 'bg-amber-400 text-zinc-950 border-amber-200 shadow-lg'
              : hasHardwareSkin
                ? 'nds-transport-btn text-zinc-200'
                : shaders.amoled
                  ? 'bg-black text-zinc-200 border-zinc-800 hover:bg-zinc-900'
                  : 'bg-zinc-950/80 text-zinc-200 border-white/10 hover:bg-zinc-900'
          }`}
          title="Hold to Rewind"
        >
          <Rewind className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
          {!compact && <span>Rewind</span>}
        </button>
      )}

      {/* Fast-Forward Speed Picker: 1x | 2x | 4x | 8x | 16x (cycles on tap) */}
      <button
        type="button"
        aria-label={isFastForward ? `Fast Forward ${ffSpeed}x` : 'Fast Forward 1x'}
        onClick={() => {
          if (customizing) {
            setSelectedPad('transport');
            return;
          }
          haptics.toggle();
          setFfSpeed((s) => {
            if (s <= 1) return 2;
            if (s === 2) return 4;
            if (s === 4) return 8;
            if (s === 8) return 16;
            return 0;
          });
        }}
        className={`relative flex items-center justify-center gap-1 ${
          compact
            ? isNdsHybridLandscape
              ? 'h-[28px] min-w-[48px] px-2 rounded-md before:content-[\'\'] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-1'
              : 'h-[28px] min-w-[92px] px-3.5 rounded-md before:content-[\'\'] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-2'
            : 'py-1 px-1.5 min-h-[30px] rounded-lg text-[9px] font-bold'
        } border transition-transform duration-75 active:scale-95 touch-none select-none tactile-btn ${
          isFastForward
            ? 'bg-sky-400 text-zinc-950 border-sky-200 shadow-lg'
            : hasHardwareSkin
              ? 'nds-transport-btn text-zinc-200'
              : shaders.amoled
                ? 'bg-black text-zinc-200 border-zinc-800 hover:bg-zinc-900'
                : 'bg-zinc-950/80 text-zinc-200 border-white/10 hover:bg-zinc-900'
        }`}
        title={isFastForward ? `Fast Forward (${ffSpeed}x)` : 'Fast Forward'}
      >
        <FastForward className={compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} />
        <span className={compact ? 'text-[11px] font-mono font-black' : ''}>{isFastForward ? `${ffSpeed}x` : '1x'}</span>
      </button>

      {/* NDS Landscape Hybrid: Swap Top / Bottom Screens */}
      {compact && isNdsHybridLandscape && (
        <button
          type="button"
          aria-label="Swap DS screens"
          aria-pressed={ndsLandscapeSwapped}
          onClick={() => {
            if (customizing) {
              setSelectedPad('transport');
              return;
            }
            haptics.toggle();
            releaseActiveNdsTouch();
            setNdsLandscapeSwapped((s) => !s);
          }}
          className={`relative flex items-center justify-center h-[28px] min-w-[36px] px-2 rounded-md before:content-[''] before:absolute before:-top-4 before:-bottom-4 before:-inset-x-1 border transition-transform duration-75 active:scale-95 touch-none select-none tactile-btn ${
            ndsLandscapeSwapped
              ? 'accent-solid shadow-lg'
              : hasHardwareSkin
                ? 'nds-transport-btn text-zinc-200'
                : shaders.amoled
                  ? 'bg-black text-zinc-200 border-zinc-800 hover:bg-zinc-900'
                  : 'bg-zinc-950/80 text-zinc-200 border-white/10 hover:bg-zinc-900'
          }`}
          title={ndsLandscapeSwapped ? 'Restore DS screens' : 'Swap DS screens'}
        >
          <ArrowLeftRight className="w-3 h-3" />
        </button>
      )}
    </div>
  );

  const playerSrcDoc = React.useMemo(() => {
    if (useNativeNds || useWasmMelonNds || !activeGame.real || !romUrl) return '';
    return buildPlayerHtml(EJS_CORES[activeGame.core] || 'gb', romUrl, activeGame.title, {
      tier1: latestTier1Ref.current,
      tier2: latestTier2Ref.current,
      tier3: latestTier3Ref.current,
      gameId: activeGame.id,
      rendererQuality: latestRendererQualityRef.current,
    });
  }, [useNativeNds, useWasmMelonNds, activeGame.core, activeGame.id, activeGame.real, activeGame.title, romUrl]);

  const isGba = activeGame.core === 'mgba' || activeGame.shortSystem === 'GBA';
  const isGbc = activeGame.shortSystem === 'GBC';
  const isGb = activeGame.shortSystem === 'GB' || (activeGame.core === 'gambatte' && !isGbc);
  const isSnes = activeGame.core === 'snes9x' || activeGame.shortSystem === 'SNES' || activeGame.shortSystem === 'SFC';
  const skinKey = isNds ? 'nds' : isGba ? 'gba' : isGbc ? 'gbc' : isGb ? 'gb' : isSnes ? 'snes' : undefined;
  const hasHardwareSkin = Boolean(skinKey);
  const screenRatio = coreRatio(activeGame.core, isLandscape);

  const handleNdsPointer = React.useCallback(
    (e: React.PointerEvent<HTMLElement>, phase: 'down' | 'move' | 'up') => {
      if (customizing) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (phase === 'up') {
        if (ndsTouchActiveRef.current !== e.pointerId) return;
        ndsTouchActiveRef.current = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
        if (rect.width <= 0 || rect.height <= 0) {
          if (useNativeNds) sendNativeNdsTouch(-1, -1, false).catch(() => {});
          else if (useWasmMelonNds) sendWasmMelonNdsTouch(0, 0, false);
          return;
        }
      } else {
        if (rect.width <= 0 || rect.height <= 0) return;
        if (phase === 'down') {
          if (ndsTouchActiveRef.current !== null && ndsTouchActiveRef.current !== e.pointerId) return;
          ndsTouchActiveRef.current = e.pointerId;
          onMarkUserInteracted?.();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
        } else if (ndsTouchActiveRef.current !== e.pointerId) {
          return;
        }
      }
      const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const pressed = phase !== 'up';
      if (useNativeNds) {
        sendNativeNdsTouch(normX, normY, pressed).catch(() => {});
      } else if (useWasmMelonNds) {
        sendWasmMelonNdsTouch(normX, normY, pressed);
      }
    },
    [customizing, useNativeNds, useWasmMelonNds, onMarkUserInteracted]
  );

  const handleNdsHybridBottomPointer = React.useCallback(
    (e: React.PointerEvent<HTMLElement>, phase: 'down' | 'move' | 'up') => {
      if (customizing) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (phase === 'up') {
        if (ndsTouchActiveRef.current !== e.pointerId) return;
        ndsTouchActiveRef.current = null;
        try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
        if (rect.width <= 0 || rect.height <= 0) {
          if (useNativeNds) sendNativeNdsTouch(-1, -1, false).catch(() => {});
          else if (useWasmMelonNds) sendWasmMelonNdsBottomTouch(0, 0, false);
          return;
        }
      } else {
        if (rect.width <= 0 || rect.height <= 0) return;
        if (phase === 'down') {
          if (ndsTouchActiveRef.current !== null && ndsTouchActiveRef.current !== e.pointerId) return;
          ndsTouchActiveRef.current = e.pointerId;
          onMarkUserInteracted?.();
          try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
        } else if (ndsTouchActiveRef.current !== e.pointerId) {
          return;
        }
      }
      const u = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const v = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
      const pressed = phase !== 'up';
      if (useNativeNds) {
        sendNativeNdsTouch(u, 0.5 + v * 0.5, pressed).catch(() => {});
      } else if (useWasmMelonNds) {
        sendWasmMelonNdsBottomTouch(u, v, pressed);
      }
    },
    [customizing, useNativeNds, useWasmMelonNds, onMarkUserInteracted]
  );

  const renderGameScreen = () => {
    const gameFilter = getComputedGameFilter(shaders, activeGame?.id);

    return (
      <>
        {useNativeNds ? (
          <>
            <div
              ref={nativeViewportRef}
              className={`w-full h-full bg-transparent touch-none select-none ${
                isNdsHybridLandscape ? 'pointer-events-none' : ''
              }`}
              onPointerDown={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'down')}
              onPointerMove={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'move')}
              onPointerUp={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'up')}
              onPointerCancel={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'up')}
            />
            {(!romUrl || !nativeReady) && (
              <CartridgeInstallOverlay
                inline
                game={activeGame}
                title={getGameDisplayTitle(activeGame)}
                mode="insert"
              />
            )}
          </>
        ) : useWasmMelonNds ? (
          <>
            <canvas
              ref={wasmCanvasRef}
              className={`w-full h-full block bg-black touch-none select-none ${
                isNdsHybridLandscape ? 'pointer-events-none' : ''
              }`}
              style={{
                imageRendering: 'pixelated',
                filter: gameFilter && gameFilter !== 'none' ? gameFilter : undefined,
              }}
              onPointerDown={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'down')}
              onPointerMove={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'move')}
              onPointerUp={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'up')}
              onPointerCancel={isNdsHybridLandscape ? undefined : (e) => handleNdsPointer(e, 'up')}
            />
            {(!romUrl || !wasmReady) && (
              <CartridgeInstallOverlay
                inline
                game={activeGame}
                title={getGameDisplayTitle(activeGame)}
                mode="insert"
              />
            )}
          </>
        ) : activeGame.real ? (
          <>
            {romUrl && (
              <iframe
                key={romUrl}
                ref={emuFrameRef}
                title="emulator"
                className="w-full h-full block border-0 bg-black pointer-events-none"
                allow="autoplay; gamepad"
                style={{
                  filter: gameFilter && gameFilter !== 'none' ? gameFilter : undefined,
                  transform: 'translateZ(0)',
                  willChange: 'transform',
                  backfaceVisibility: 'hidden',
                  contain: 'strict',
                }}
                srcDoc={playerSrcDoc}
              />
            )}
            {(!romUrl || !emuReady) && (
              <CartridgeInstallOverlay
                inline
                game={activeGame}
                title={getGameDisplayTitle(activeGame)}
                mode="insert"
              />
            )}
          </>
        ) : (
          <div className="w-full h-full flex items-center justify-center text-xs font-mono text-zinc-400">
            No ROM loaded
          </div>
        )}

      {/* Shader Layer 1: CRT Horizontal Scanlines */}
      {shaders.scanlines && (
        <div
          className="absolute inset-0 pointer-events-none z-10"
          style={{
            // taste-skill-ignore: emulator visual post-processing CRT scanlines shader
            backgroundImage:
              'linear-gradient(rgba(18, 16, 16, 0) 50%, rgba(0, 0, 0, 0.38) 50%), linear-gradient(90deg, rgba(255,0,0,0.04), rgba(0,255,0,0.02), rgba(0,0,255,0.04))',
            backgroundSize: '100% 4px, 6px 100%',
            transform: 'translateZ(0)',
            willChange: 'transform',
            contain: 'strict',
          }}
        />
      )}

      {/* Shader Layer 2: Game Boy Dot-Matrix LCD Grid Lines */}
      {shaders.gbGrid && (
        <div
          className="absolute inset-0 pointer-events-none z-10 opacity-70"
          style={{
            // taste-skill-ignore: emulator visual post-processing dot-matrix LCD shader
            backgroundImage: shaders.amoled
              ? 'linear-gradient(to right, rgba(0, 0, 0, 0.55) 0.5px, transparent 0.5px), linear-gradient(to bottom, rgba(0, 0, 0, 0.55) 0.5px, transparent 0.5px)'
              : 'linear-gradient(to right, rgba(15, 23, 42, 0.18) 0.5px, transparent 0.5px), linear-gradient(to bottom, rgba(15, 23, 42, 0.18) 0.5px, transparent 0.5px)',
            backgroundSize: isGba || isNds ? '2px 2px' : '3px 3px',
            transform: 'translateZ(0)',
            willChange: 'transform',
            contain: 'strict',
          }}
        />
      )}

      {/* Shader Layer 3: Bezel Vignette & CRT Corner Shadow */}
      {shaders.bezelVignette && (
        <div
          className="absolute inset-0 pointer-events-none z-20"
          style={{
            // taste-skill-ignore: emulator visual post-processing CRT tube vignette shader
            background:
              'radial-gradient(circle at center, transparent 58%, rgba(0, 0, 0, 0.68) 100%)',
            transform: 'translateZ(0)',
            willChange: 'transform',
            contain: 'strict',
          }}
        />
      )}

        {isPaused && (
          <div
            className="absolute inset-0 z-20 bg-black/75 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 p-4 select-none"
          >
            <div className="flex flex-col items-center gap-1">
              <Pause className="w-7 h-7 text-amber-400" />
              <span className="font-mono font-black text-sm tracking-widest text-white">
                EMULATION PAUSED
              </span>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setIsPaused(false);
                }}
                className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold shadow-md transition active:scale-95 ${theme.accentBg}`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setInGameMenuOpen(true);
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700 text-xs font-semibold transition active:scale-95"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span>Menu & Saves</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerExitWithCeremony();
                }}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border border-zinc-700 text-xs font-semibold transition active:scale-95"
              >
                <Home className="w-3.5 h-3.5" />
                <span>Library</span>
              </button>
            </div>
          </div>
        )}
      </>
    );
  };

  const transportScale = (padLayout.transport?.s ?? 1) * padFitScale;
  const screenScale = padLayout.screen?.s ?? 1;
  const screenY = padLayout.screen?.y ?? 0.1;

  React.useEffect(() => {
    if (!useNativeNds || !nativeReady) return;
    const syncViewport = () => {
      const rect = getNdsViewportRect();
      if (rect) {
        setNativeNdsViewport(rect).catch(() => {});
      }
    };
    const raf = requestAnimationFrame(syncViewport);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && nativeViewportRef.current) {
      ro = new ResizeObserver(syncViewport);
      ro.observe(nativeViewportRef.current);
    }
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
      if (ro) ro.disconnect();
    };
  }, [useNativeNds, nativeReady, screenScale, screenY, isLandscape, shaders.edgeToEdge, getNdsViewportRect]);

  const renderCustomizer = () => {
    const activeKey = selectedPad;
    const currentScale = padLayout[activeKey]?.s ?? getDefaultPadLayout(isLandscape, systemKey)[activeKey]?.s ?? 1;
    const isTransport = activeKey === 'transport';
    const isScreen = activeKey === 'screen';

    return (
      <div
        ref={customizerRef}
        className="fixed z-50 w-[320px] max-w-[calc(100vw-20px)] rounded-2xl bg-[#131316] border border-[#26262c] p-3 shadow-xl space-y-2.5 select-none"
        style={
          customizerPos
            ? { left: `${customizerPos.x}px`, top: `${customizerPos.y}px` }
            : isLandscape
              ? activeKey === 'actions' || activeKey === 'btnR' || activeKey === 'start'
                ? { bottom: '16px', left: '16px' }
                : { bottom: '16px', right: '16px' }
              : isScreen
                ? { bottom: '16px', left: '50%', transform: 'translateX(-50%)' }
                : { top: 'max(env(safe-area-inset-top, 0px) + 12px, 20px)', left: '50%', transform: 'translateX(-50%)' }
        }
      >
        {/* Drag handle header */}
        <div
          className="w-full flex items-center justify-between pb-1.5 border-b border-zinc-800/80 cursor-grab active:cursor-grabbing select-none touch-none"
          onPointerDown={handleCustomizerDragStart}
          onPointerMove={handleCustomizerDragMove}
          onPointerUp={handleCustomizerDragEnd}
          onPointerCancel={handleCustomizerDragEnd}
        >
          <div className="flex items-center gap-1.5">
            <GripHorizontal className="w-4 h-4 text-emerald-400" />
            <span className="font-extrabold text-xs text-emerald-300">
              {PAD_LABELS[selectedPad] || 'Controls'}
            </span>
          </div>
          <span className="text-[10px] text-zinc-400 font-mono">
            Drag dialog
          </span>
        </div>

        {/* Layout Slot Selector Dropdown (Call of Duty Mobile style with custom rename) */}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl bg-zinc-900/90 border border-zinc-800 text-xs">
          {editingLayoutName ? (
            <div className="flex items-center gap-1.5 w-full">
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    const trimmed = nameInput.trim() || `Layout ${activeSlot}`;
                    setLayoutName(isLandscape, activeSlot, trimmed, systemKey);
                    setLayoutNames(getLayoutNames(isLandscape, systemKey));
                    setEditingLayoutName(false);
                    showToast(`Renamed to "${trimmed}"`);
                  } else if (e.key === 'Escape') {
                    setEditingLayoutName(false);
                  }
                }}
                maxLength={20}
                autoFocus
                placeholder={`Layout ${activeSlot}`}
                className={`flex-1 bg-zinc-800 ${theme.accentText} font-bold text-xs rounded-lg px-2 py-1 border accent-focus outline-none ${theme.focusRing}`}
              />
              <button
                onClick={() => {
                  const trimmed = nameInput.trim() || `Layout ${activeSlot}`;
                  setLayoutName(isLandscape, activeSlot, trimmed, systemKey);
                  setLayoutNames(getLayoutNames(isLandscape, systemKey));
                  setEditingLayoutName(false);
                  showToast(`Renamed to "${trimmed}"`);
                }}
                className={`p-1 rounded-lg font-bold transition active:scale-95 ${theme.accentBg}`}
                title="Save layout name"
                aria-label="Save layout name"
              >
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
              <button
                onClick={() => setEditingLayoutName(false)}
                className="p-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-400 hover:text-white transition active:scale-95"
                title="Cancel"
                aria-label="Cancel rename"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center gap-1.5 text-zinc-400 font-mono font-bold text-[11px] shrink-0">
                <Layers className={`w-3.5 h-3.5 ${theme.isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
                <span>LAYOUT</span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <select
                  aria-label="Preset layout selector"
                  value={activeSlot}
                  onChange={(e) => {
                    const newSlot = parseInt(e.target.value, 10) as LayoutSlot;
                    setActiveSlotHandler(newSlot);
                    showToast(`Loaded ${layoutNames[newSlot] || `Layout ${newSlot}`} (${isLandscape ? 'Landscape' : 'Portrait'})`);
                  }}
                  className={`bg-zinc-800 hover:bg-zinc-700 ${theme.isLight ? 'text-emerald-700' : 'text-emerald-300'} font-bold text-xs rounded-lg px-2.5 py-1 border border-zinc-700 outline-none ${theme.focusRing} cursor-pointer transition max-w-[145px] truncate`}
                >
                  <option value={1}>{layoutNames[1] || 'Layout 1'}</option>
                  <option value={2}>{layoutNames[2] || 'Layout 2'}</option>
                  <option value={3}>{layoutNames[3] || 'Layout 3'}</option>
                </select>
                <button
                  onClick={() => {
                    setNameInput(layoutNames[activeSlot] || `Layout ${activeSlot}`);
                    setEditingLayoutName(true);
                  }}
                  className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-300 hover:text-white border border-zinc-700 transition active:scale-95 shrink-0"
                  title="Rename this layout"
                  aria-label="Rename layout"
                >
                  <Pencil className="w-3 h-3" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Grouped Sliders: Scale, Vertical Position, Opacity */}
        <div className="space-y-2.5 pt-0.5">
          {/* Resizing slider */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] font-bold text-zinc-300">
              <span>{isScreen ? 'Screen Scale' : 'Button Scale'}</span>
              <span className={`text-[10px] font-mono ${theme.accentText}`}>
                {Math.round(currentScale * 100)}%
              </span>
            </div>
            <input
              type="range"
              min={isTransport ? '0.35' : isScreen ? '0.6' : '0.5'}
              max={isTransport ? '1.5' : isScreen ? '1.5' : '1.8'}
              step="0.05"
              value={currentScale}
              onChange={(e) => scalePad(activeKey, parseFloat(e.target.value))}
              className="w-full accent-range cursor-pointer"
              aria-label={isScreen ? 'Screen scale' : 'Button scale'}
            />
          </div>

          {/* Screen Vertical Slide Position Slider (Centered X, Only Moves Y Up/Down) */}
          {isScreen && !isLandscape && (
            <div className="space-y-1 pt-1.5 border-t border-zinc-800/80">
              <div className="flex items-center justify-between text-[11px] font-bold text-zinc-300">
                <span className="flex items-center gap-1.5">
                  <span>Vertical Position</span>
                  <span className={`text-[9px] font-mono px-1.5 py-0.2 rounded bg-zinc-800 ${theme.accentText}`}>Centered X</span>
                </span>
                <span className={`text-[10px] font-mono ${theme.accentText}`}>
                  {screenY === 0.5 ? 'Center (0%)' : `${Math.round((screenY - 0.5) * 200)}%`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-zinc-500">Up</span>
                <input
                  type="range"
                  min="0.1"
                  max="0.9"
                  step="0.02"
                  value={screenY}
                  onChange={(e) => {
                    const val = parseFloat(e.target.value);
                    const snapped = Math.abs(val - 0.5) < 0.03 ? 0.5 : val;
                    if (snapped === 0.5 && screenY !== 0.5) {
                      haptics.selection();
                    }
                    movePad('screen', 0.5, snapped);
                  }}
                  className="flex-1 accent-range cursor-pointer"
                />
                <span className="text-[9px] font-mono text-zinc-500">Down</span>
                <button
                  type="button"
                  onClick={() => {
                    movePad('screen', 0.5, 0.5);
                    haptics.selection();
                  }}
                  className="px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] font-bold transition active:scale-95"
                  title="Reset to center"
                >
                  Center
                </button>
              </div>
            </div>
          )}

          {/* Touch Controls Opacity / Transparency Slider */}
          <div className="space-y-1 pt-1.5 border-t border-zinc-800/80">
            <div className="flex items-center justify-between text-[11px] font-bold text-zinc-300">
              <span>Button Opacity</span>
              <span className={`text-[10px] font-mono ${theme.accentText}`}>
                {Math.round(padOpacity * 100)}%
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min="0.15"
                max="1"
                step="0.05"
                value={padOpacity}
                onChange={(e) => setPadOpacity(parseFloat(e.target.value))}
                className="flex-1 accent-range cursor-pointer"
                aria-label="Touch controls opacity"
              />
            </div>
          </div>
        </div>

        {/* Pad Selection Pills (both portrait and landscape) */}
        <div className="flex flex-wrap gap-1 pt-1.5 border-t border-zinc-800/80">
          {(['dpad', 'actions', 'btnL', 'btnR', 'select', 'start', 'transport', 'screen'] as PadGroupId[]).map((key) => (
            <button
              key={key}
              onClick={() => setSelectedPad(key)}
              className={`py-1 px-2 rounded-lg text-[10px] font-bold border transition ${
                selectedPad === key
                  ? `accent-surface ${theme.accentText}`
                  : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {key === 'screen'
                ? 'Screen'
                : key === 'dpad'
                ? 'D-Pad'
                : key === 'actions'
                ? 'ABXY'
                : key === 'btnL'
                ? 'L'
                : key === 'btnR'
                ? 'R'
                : key === 'select'
                ? 'Select'
                : key === 'start'
                ? 'Start'
                : isNds ? '2-Btn' : '3-Btn'}
            </button>
          ))}
        </div>

        {selectedPad === 'screen' && (
          <div className="text-[10px] text-zinc-400 text-center">
            Slide screen up/down or adjust scale. Screen stays strictly centered horizontally.
          </div>
        )}
        {selectedPad === 'transport' && (
          <div className="text-[10px] text-zinc-400 text-center">
            Resizing {isNds ? '2-button' : '3-button'} bar dynamically fits the controls
          </div>
        )}
        {selectedPad !== 'transport' && selectedPad !== 'screen' && (
          <div className="text-[10px] text-zinc-400 text-center">
            Drag the {PAD_LABELS[selectedPad]} on screen to move it
          </div>
        )}

        {/* Bottom Action Row: Cancel / Reset / Done */}
        <div className="flex items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
          <button
            onClick={() => {
              if (padSnapshotRef.current) {
                setPadLayoutPortrait(padSnapshotRef.current.portrait);
                setPadLayoutLandscape(padSnapshotRef.current.landscape);
                padSnapshotRef.current = null;
              }
              setCustomizing(false);
              setCustomizerPos(null);
              showToast('Changes discarded');
            }}
            className="px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 text-zinc-300 border border-zinc-700 text-xs font-semibold transition active:scale-95"
            title="Discard changes and revert layout"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              if (isLandscape) {
                setPadLayoutLandscape(getDefaultPadLayout(true, systemKey));
              } else {
                setPadLayoutPortrait(getDefaultPadLayout(false, systemKey));
              }
              showToast(`Reset Layout ${activeSlot} to default`);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-bold transition active:scale-95"
            title="Reset layout to default"
          >
            Reset
          </button>
          <button
            onClick={() => {
              padSnapshotRef.current = null;
              setCustomizing(false);
              setCustomizerPos(null);
              showToast('Controls saved');
            }}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-black transition active:scale-95 ${theme.accentBg}`}
          >
            Done
          </button>
        </div>
      </div>
    );
  };

  // Transport bar className (depends on theme, customizing state)
  const transportBorderClass = customizing && selectedPad === 'transport'
    ? 'accent-ring accent-surface cursor-pointer'
    : customizing
    ? 'border-white/30 cursor-pointer'
    : 'border-white/10';
  const transportClassName = `bg-black/90 px-2.5 py-0.5 rounded-lg border ${transportBorderClass} shadow-xl flex items-center transition-[transform,border-color,background-color] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] origin-center`;

  return (
    <div
      className={`fixed inset-0 w-full overflow-hidden touch-none select-none ${
        useNativeNds ? 'bg-transparent' : shaders.amoled ? 'bg-black' : 'bg-zinc-950'
      }`}
      style={{ height: '100lvh', touchAction: 'none' }}
    >
      {/* Handheld Shell — portrait: flex-col, landscape: flex-row (game + controls side by side) */}
      <div
        data-skin={skinKey}
        data-amoled={shaders.amoled ? '1' : '0'}
        className={`relative w-full h-full ${isLandscape ? '' : 'max-w-[560px]'} mx-auto flex ${
          isLandscape ? 'flex-row' : 'flex-col'
        } overflow-hidden ${
          useNativeNds
            ? 'bg-transparent border-zinc-900'
            : hasHardwareSkin
              ? 'nds-shell-surface border-zinc-900'
              : shaders.amoled
                ? 'bg-black border-zinc-900'
                : theme.shellBg
        } ${isLandscape ? '' : 'safe-bottom'}`}
      >
        {/* Draggable Icon-Only Menu Trigger (Portrait: free X/Y; Landscape/Fullscreen: slides horizontally along bottom edge) */}
        {!customizing && (() => {
          const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
          const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
          const clampedX = Math.max(8, Math.min(vw - 44, isLandscape ? menuXLandscape : menuPosPortrait.x));
          const clampedY = Math.max(8, Math.min(vh - 44, menuPosPortrait.y));
          return (
            <button
              type="button"
              aria-label="Open Game Menu"
              onPointerDown={(e) => {
                e.stopPropagation();
                menuDragRef.current = {
                  pointerId: e.pointerId,
                  startX: e.clientX,
                  startY: e.clientY,
                  origX: clampedX,
                  origY: clampedY,
                  lastX: clampedX,
                  lastY: clampedY,
                  moved: false,
                };
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
              }}
              onPointerMove={(e) => {
                const d = menuDragRef.current;
                if (!d || d.pointerId !== e.pointerId) return;
                const dx = e.clientX - d.startX;
                const dy = e.clientY - d.startY;
                if (!d.moved && Math.hypot(dx, dy) > 6) d.moved = true;
                if (d.moved) {
                  const nextX = Math.max(8, Math.min(window.innerWidth - 44, d.origX + dx));
                  d.lastX = nextX;
                  if (isLandscape) {
                    setMenuXLandscape(nextX);
                  } else {
                    const nextY = Math.max(8, Math.min(window.innerHeight - 44, d.origY + dy));
                    d.lastY = nextY;
                    setMenuPosPortrait({ x: nextX, y: nextY });
                  }
                }
              }}
              onPointerUp={(e) => {
                const d = menuDragRef.current;
                if (!d || d.pointerId !== e.pointerId) return;
                menuDragRef.current = null;
                try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                if (d.moved) {
                  try {
                    if (isLandscape) {
                      localStorage.setItem('retro_menu_btn_pos_landscape', JSON.stringify(d.lastX));
                    } else {
                      localStorage.setItem('retro_menu_btn_pos_portrait', JSON.stringify({ x: d.lastX, y: d.lastY }));
                    }
                  } catch {}
                } else {
                  setQuickMenuOpen((o) => !o);
                }
              }}
              onPointerCancel={() => {
                menuDragRef.current = null;
              }}
              className={`fixed z-50 w-9 h-9 rounded-full flex items-center justify-center border shadow-sm touch-none select-none cursor-grab active:cursor-grabbing transition-colors ${
                shaders.amoled
                  ? 'bg-black/90 border-white/15 text-zinc-300 hover:text-zinc-100'
                  : theme.isLight
                  ? 'bg-zinc-100/95 border-black/15 text-zinc-700 hover:bg-zinc-200'
                  : 'bg-zinc-900/90 border-white/15 text-zinc-300 hover:text-white'
              }`}
              style={
                isLandscape
                  ? {
                      left: `${clampedX}px`,
                      bottom: 'max(env(safe-area-inset-bottom, 0px) + 12px, 12px)',
                    }
                  : {
                      left: `${clampedX}px`,
                      top: `${clampedY}px`,
                    }
              }
            >
              <Sliders className="w-4 h-4" />
            </button>
          );
        })()}

        {/* ANCHORED ICON-ONLY DROP-UP / DROP-DOWN QUICK MENU */}
        {quickMenuOpen && (() => {
          const vw = typeof window !== 'undefined' ? window.innerWidth : 390;
          const vh = typeof window !== 'undefined' ? window.innerHeight : 844;
          const btnX = Math.max(8, Math.min(vw - 44, isLandscape ? menuXLandscape : menuPosPortrait.x));
          const btnY = Math.max(8, Math.min(vh - 44, menuPosPortrait.y));
          const dropUp = isLandscape || btnY > vh * 0.5;
          const alignRight = btnX > vw * 0.5;
          return (
            <div
              className="fixed inset-0 z-40"
              onClick={() => setQuickMenuOpen(false)}
            >
              <div
                className={`fixed z-50 flex flex-col gap-1 p-1 rounded-2xl border backdrop-blur-md shadow-xl modal-pop ${
                  shaders.amoled
                    ? 'bg-black/85 border-white/10 text-zinc-300'
                    : theme.isLight
                    ? 'bg-white/85 border-black/10 text-zinc-800'
                    : 'bg-[#16161b]/85 border-white/10 text-zinc-300'
                }`}
                style={{
                  ...(isLandscape
                    ? { bottom: 'max(env(safe-area-inset-bottom, 0px) + 56px, 56px)' }
                    : dropUp
                    ? { bottom: `${Math.max(8, vh - btnY + 8)}px` }
                    : { top: `${Math.max(8, btnY + 44)}px` }),
                  ...(alignRight
                    ? { right: `${Math.max(8, vw - (btnX + 36))}px` }
                    : { left: `${Math.max(8, btnX)}px` }),
                }}
                onClick={(e) => e.stopPropagation()}
              >
              <button
                onClick={() => {
                  setQuickMenuOpen(false);
                  triggerExitWithCeremony();
                }}
                aria-label="Home"
                title="Home"
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/10 transition active:scale-95"
              >
                <Home className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setQuickMenuOpen(false);
                  setInGameMenuOpen(true);
                }}
                aria-label="Config Dialog"
                title="Config Dialog"
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/10 transition active:scale-95"
              >
                <Sliders className={`w-4 h-4 ${theme.accentText}`} />
              </button>
              <button
                onClick={() => {
                  setQuickMenuOpen(false);
                  dismissPadHint();
                  setHidePad(false);
                  setCustomizing(true);
                  setSelectedPad('dpad');
                }}
                aria-label="Edit Buttons"
                title="Edit Buttons"
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/10 transition active:scale-95"
              >
                <Move className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setQuickMenuOpen(false);
                  const next = !hidePad;
                  setHidePad(next);
                  try { localStorage.setItem('retro_hide_pad', next ? '1' : '0'); } catch {}
                  showToast?.(next ? 'On-screen buttons hidden' : 'On-screen buttons visible');
                }}
                aria-label={hidePad ? 'Show Buttons' : 'Hide Buttons'}
                title={hidePad ? 'Show Buttons' : 'Hide Buttons'}
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/10 transition active:scale-95"
              >
                {hidePad ? <Eye className="w-4 h-4 text-amber-400" /> : <EyeOff className="w-4 h-4" />}
              </button>
              <button
                onClick={() => {
                  setQuickMenuOpen(false);
                  toggleFullscreen();
                }}
                aria-label={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
                title={isFullscreen ? 'Exit Full Screen' : 'Full Screen'}
                className="w-9 h-9 rounded-xl flex items-center justify-center hover:bg-white/10 transition active:scale-95"
              >
                {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
              </button>
              </div>
            </div>
          );
        })()}

        {/* CENTERED PAUSE / CONFIG DIALOG */}
        {inGameMenuOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
            style={{
              paddingTop: 'max(env(safe-area-inset-top, 0px) + 20px, 36px)',
              paddingBottom: 'max(env(safe-area-inset-bottom, 0px) + 20px, 36px)',
            }}
            onClick={() => setInGameMenuOpen(false)}
          >
            <div
              className="w-full max-w-[340px] max-h-[85vh] overflow-y-auto modal-scroll bg-[#131316] border border-[#222227] rounded-2xl shadow-2xl p-3.5 space-y-2.5 text-[#f4f4f6]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#222227]">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2 h-2 rounded-full accent-dot hardware-led shrink-0"
                    style={{ color: theme.hex }}
                  />
                  <span className="font-display text-sm font-bold text-[#f4f4f6] truncate">
                    {getGameDisplayTitle(activeGame)}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] font-mono text-zinc-300 shrink-0">
                    {activeGame.shortSystem || activeGame.core}
                  </span>
                  <button
                    type="button"
                    onClick={toggleVisualModeAb}
                    title="Tap to compare Original vs Enhanced"
                    className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-bold border transition shrink-0 ${
                      tier1Config.mode === 'tier3'
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : tier1Config.mode === 'tier2' && activeDepthPack
                          ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                          : tier1Config.mode !== 'original'
                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                            : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tier1Config.mode === 'tier3'
                      ? activeHd2dPack
                        ? 'HD-2D PACK'
                        : 'HD-2D'
                      : tier1Config.mode === 'tier2' && activeDepthPack
                        ? '2.5D'
                        : tier1Config.mode !== 'original'
                          ? 'PIXEL+'
                          : 'ORIGINAL'}
                  </button>
                  <span className={`text-[10px] font-mono font-bold shrink-0 ${theme.accentText}`}>
                    {isPaused ? 'PAUSED' : `${fps ?? 0} FPS`}
                  </span>
                </div>
                <button
                  onClick={() => setInGameMenuOpen(false)}
                  className="p-1.5 rounded-lg bg-[#1c1c21] text-[#8e8e93] hover:text-white tactile-btn border border-[#222227] shrink-0"
                  aria-label="Close Pause Menu"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Primary CTA: Resume */}
              <button
                onClick={() => setInGameMenuOpen(false)}
                className={`w-full py-2.5 px-4 rounded-xl ${theme.accentBg} text-xs font-bold flex items-center justify-center gap-2 tactile-btn transition active:scale-[0.98]`}
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Resume</span>
              </button>

              {/* Save / Load State */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setInGameMenuOpen(false);
                    setInGameSaveModalMode('save');
                  }}
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl ${theme.accentSoft} transition active:scale-[0.98] tactile-btn text-left`}
                >
                  <Save className={`w-4 h-4 shrink-0 ${theme.accentText}`} />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">Save State</div>
                    <div className={`text-[10px] font-mono ${theme.accentText} opacity-85 truncate`}>
                      {latestSaveSlot ? `Slot ${latestSaveSlot.slot}` : 'New slot'}
                    </div>
                  </div>
                </button>

                <button
                  onClick={() => {
                    setInGameMenuOpen(false);
                    setInGameSaveModalMode('load');
                  }}
                  className="flex items-center gap-2.5 p-2.5 rounded-xl bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 transition active:scale-[0.98] tactile-btn text-left"
                >
                  <FolderOpen className="w-4 h-4 shrink-0 text-cyan-400" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white">Load State</div>
                    <div className="text-[10px] font-mono text-cyan-400/85 truncate">
                      {latestSaveSlot ? `Slot ${latestSaveSlot.slot}` : 'Empty'}
                    </div>
                  </div>
                </button>
              </div>

              {/* 4-Button Quick Controls Row */}
              <div className="grid grid-cols-4 gap-1.5">
                <button
                  onClick={toggleAudio}
                  className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-center transition active:scale-95 ${
                    isMuted
                      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
                      : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className={`w-4 h-4 ${theme.accentText}`} />}
                  <span className="text-[10px] font-semibold">{isMuted ? 'Muted' : 'Audio'}</span>
                </button>

                <button
                  onClick={() => {
                    dismissPadHint();
                    setInGameMenuOpen(false);
                    setHidePad(false);
                    setCustomizing(true);
                    setSelectedPad('dpad');
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-zinc-900/80 hover:bg-zinc-900 border border-zinc-800 text-zinc-200 text-center transition active:scale-95"
                >
                  <Move className={`w-4 h-4 ${theme.accentText}`} />
                  <span className="text-[10px] font-semibold">Edit Pad</span>
                </button>

                <button
                  onClick={() => {
                    const next = !hidePad;
                    setHidePad(next);
                    try { localStorage.setItem('retro_hide_pad', next ? '1' : '0'); } catch {}
                    showToast?.(next ? 'On-screen buttons hidden' : 'On-screen buttons visible');
                  }}
                  className={`flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl border text-center transition active:scale-95 ${
                    hidePad
                      ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                      : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  {hidePad ? <EyeOff className="w-4 h-4 text-amber-400" /> : <Gamepad2 className={`w-4 h-4 ${theme.accentText}`} />}
                  <span className="text-[10px] font-semibold">{hidePad ? 'Show Pad' : 'Hide Pad'}</span>
                </button>

                <button
                  onClick={() => {
                    setInGameMenuOpen(false);
                    setGlobalSettingsOpen(true);
                  }}
                  className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-zinc-900/80 hover:bg-zinc-900 border border-zinc-800 text-zinc-300 text-center transition active:scale-95"
                >
                  <Settings className="w-4 h-4 text-zinc-300" />
                  <span className="text-[10px] font-semibold">Config</span>
                </button>
              </div>

              {/* Tier 3: Collapsible Cartridge Tools & Session Exit */}
              <div className="pt-2 border-t border-zinc-800/80 space-y-2">
                <button
                  type="button"
                  onClick={() => setShowCartridgeTools((v) => !v)}
                  aria-expanded={showCartridgeTools}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded-xl bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/80 text-[11px] font-bold text-zinc-300 transition"
                >
                  <span className="flex items-center gap-1.5">
                    <Download className="w-3.5 h-3.5 text-amber-400" />
                    <span>Cartridge Tools & Battery Export</span>
                  </span>
                  {showCartridgeTools ? (
                    <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
                  )}
                </button>

                {showCartridgeTools && (
                  <div className="space-y-2 pt-1">
                    {/* Unified Battery Save Export with Format Switcher */}
                    <div className="flex items-center justify-between gap-1.5 rounded-xl bg-zinc-900 border border-amber-500/30 p-1">
                      <button
                        onClick={() => exportBatterySave(activeGame, saveFormat)}
                        className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-[11px] font-bold transition active:scale-95"
                        title={
                          saveFormat === 'sav'
                            ? 'Download .sav for physical cartridge flashers (GB Operator / FlashGBX)'
                            : 'Download .srm for RetroArch'
                        }
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download Battery ({saveFormat.toUpperCase()})</span>
                      </button>
                      <div className="flex items-center gap-0.5 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800" role="group" aria-label="Save format">
                        <button
                          type="button"
                          onClick={() => setSaveFormat('sav')}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold transition ${
                            saveFormat === 'sav'
                              ? 'bg-amber-400 text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="Flasher format (.sav)"
                        >
                          .SAV
                        </button>
                        <button
                          type="button"
                          onClick={() => setSaveFormat('srm')}
                          className={`px-2 py-1 rounded-md text-[10px] font-mono font-bold transition ${
                            saveFormat === 'srm'
                              ? 'bg-amber-400 text-zinc-950'
                              : 'text-zinc-400 hover:text-zinc-200'
                          }`}
                          title="RetroArch format (.srm)"
                        >
                          .SRM
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {onOpenControls && (
                        <button
                          onClick={() => {
                            setInGameMenuOpen(false);
                            onOpenControls();
                          }}
                          className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 text-[11px] font-semibold transition active:scale-95"
                        >
                          <Gamepad2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Controls Guide</span>
                        </button>
                      )}

                      {(onReboot || launchGame) && (
                        <button
                          onClick={() => {
                            setInGameMenuOpen(false);
                            if (onReboot) {
                              onReboot();
                            } else {
                              launchGame?.(activeGame);
                            }
                            showToast(`Rebooted ${activeGame.title}`);
                          }}
                          className="flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-zinc-900/90 hover:bg-rose-950/30 border border-zinc-800 hover:border-rose-500/30 text-zinc-400 hover:text-rose-300 text-[11px] font-semibold transition active:scale-95"
                          title="Reload cartridge and restart emulator core"
                        >
                          <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                          <span>Reboot</span>
                        </button>
                      )}
                    </div>
                  </div>
                )}

                <button
                  onClick={triggerExitWithCeremony}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-300 hover:text-white text-xs font-bold transition active:scale-95"
                >
                  <Home className={`w-3.5 h-3.5 ${theme.isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
                  <span>Save & Power Off to Shelf</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 2. GAME VIEWPORT CONTAINER (Stable DOM element across orientations) */}
        <div
          key="game-screen-area"
          className={`${
            isNdsHybridLandscape
              ? 'flex-none h-full'
              : isLandscape
              ? 'flex-1 min-w-0 h-full'
              : 'flex-none w-full'
          } ${
            shaders.edgeToEdge || isNdsHybridLandscape || !isLandscape ? 'p-0' : 'p-2'
          } flex flex-col items-center justify-center relative ${
            useNativeNds
              ? 'bg-transparent'
              : !isLandscape && hasHardwareSkin
                ? 'nds-shell-surface'
                : shaders.edgeToEdge || shaders.amoled || isNds
                  ? 'bg-black'
                  : theme.bezelBg
          }`}
          style={{
            order: 0,
            paddingTop: isLandscape
              ? (shaders.edgeToEdge || isNdsHybridLandscape ? '0px' : '6px')
              : '0px',
            paddingBottom: shaders.edgeToEdge || isNdsHybridLandscape
              ? (isLandscape ? '0px' : undefined)
              : (isLandscape ? '6px' : undefined),
          }}
        >
          {/* Portrait Vertical Slide Spacer: reveals matte hardware skin above screen bezel with zero dead zone */}
          {!isLandscape && (
            <div
              className={`w-full shrink-0 pointer-events-none ${
                hasHardwareSkin ? 'nds-shell-surface' : shaders.amoled ? 'bg-black' : theme.bezelBg
              }`}
              style={{
                height: shaders.edgeToEdge
                  ? `calc(env(safe-area-inset-top, 0px) + ${((screenY - 0.1) / 0.8) * 28}vh)`
                  : `calc(max(env(safe-area-inset-top, 0px), 8px) + ${((screenY - 0.1) / 0.8) * 28}vh)`,
              }}
            />
          )}

          {/* Tight Black Bezel Housing (Screen + Console Badge move together as one unit) */}
          <div
            className={`w-full flex flex-col items-center justify-center ${
              !isLandscape && !shaders.edgeToEdge
                ? `${useNativeNds ? 'bg-transparent' : 'bg-black'} px-2 pt-2 pb-1`
                : ''
            }`}
          >
            <div
              onClick={() => {
                if (customizing) {
                  setSelectedPad('screen');
                }
              }}
              className={`relative ${useNativeNds ? 'bg-transparent' : 'bg-black'} overflow-hidden ${
                isPoweringOff ? 'crt-power-off' : isPoweringOn ? 'crt-power-on' : ''
              } ${
                customizing && selectedPad === 'screen'
                  ? 'border-2 accent-ring cursor-pointer'
                  : customizing
                  ? 'border-2 border-white/30 cursor-pointer'
                  : shaders.edgeToEdge || isNdsHybridLandscape
                  ? 'border-0 shadow-none'
                  : isNds
                  ? 'nds-recessed-bezel border-2 border-zinc-800/95'
                  : hasHardwareSkin
                  ? 'console-recessed-bezel border-2 border-zinc-800/95'
                  : shaders.amoled
                  ? 'border-2 border-zinc-900 shadow-none'
                  : 'border-2 border-zinc-800 shadow-inner'
              } ${
                shaders.edgeToEdge || isNds
                  ? 'rounded-none'
                  : isGba
                  ? 'rounded-xl'
                  : shaders.crtCurve
                  ? 'rounded-2xl scale-[0.99]'
                  : 'rounded-lg'
              }`}
              style={{
                aspectRatio: String(screenRatio),
                maxWidth: isNdsHybridLandscape
                  ? `min(calc(100vw - 120px), calc(100lvh * ${screenRatio} * ${screenScale}))`
                  : isLandscape
                  ? '100%'
                  : `min(100%, calc(48lvh * ${screenRatio} * ${screenScale}))`,
                maxHeight: isNdsHybridLandscape
                  ? `calc(100lvh * ${screenScale})`
                  : isLandscape
                  ? `calc((100lvh - ${Math.round(22 * transportScale + 10)}px) * ${screenScale})`
                  : `calc(48lvh * ${screenScale})`,
                width: isNdsHybridLandscape
                  ? `min(calc(100vw - 120px), calc(100lvh * ${screenRatio} * ${screenScale}))`
                  : isLandscape
                  ? `min(100%, calc((100lvh - ${Math.round(22 * transportScale + 10)}px) * ${screenRatio} * ${screenScale}))`
                  : shaders.edgeToEdge && !isNds
                  ? `calc(100% * ${screenScale})`
                  : `min(100%, calc(48lvh * ${screenRatio} * ${screenScale}))`,
                height: 'auto',
                boxShadow: isNdsHybridLandscape
                  ? 'none'
                  : !shaders.edgeToEdge && !shaders.amoled && (isNds || shaders.rgbBloom)
                  ? `0 0 24px ${theme.hex}2b`
                  : 'none',
                filter: 'none',
                transform: 'translateZ(0)',
                contain: isNds ? 'layout' : 'layout paint'
              }}
            >
              {renderGameScreen()}

              {/* NDS Portrait: subtle horizontal black hinge/bezel divider between top and bottom DS screens */}
              {isNds && !isLandscape && (
                <div
                  className="absolute inset-x-0 top-1/2 -translate-y-1/2 pointer-events-none z-10"
                  style={{
                    height: '3px',
                    backgroundColor: '#000000',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.08), inset 0 -1px 0 rgba(255,255,255,0.05), 0 1px 2px rgba(0,0,0,0.85)',
                  }}
                  aria-hidden="true"
                />
              )}

              {/* NDS Hybrid Landscape: Big primary screen bezel + small top-right touch screen + dark shell mask */}
              {isNdsHybridLandscape && (
                <>
                  {/* Big 4:3 Primary Screen sharp recessed bezel + touch hit-target when swapped */}
                  <div
                    className={`absolute top-0 left-0 h-full nds-recessed-bezel border-2 border-zinc-800/95 ${
                      isNdsHybridSwapped ? 'pointer-events-auto touch-none select-none z-20' : 'pointer-events-none z-10'
                    }`}
                    style={{
                      width: '75%',
                      boxShadow: !shaders.edgeToEdge && !shaders.amoled
                        ? `inset 0 2px 6px rgba(0,0,0,0.9), inset 0 0 0 2px #0d0e10, 0 0 24px ${theme.hex}2b`
                        : undefined,
                    }}
                    onPointerDown={isNdsHybridSwapped ? (e) => handleNdsHybridBottomPointer(e, 'down') : undefined}
                    onPointerMove={isNdsHybridSwapped ? (e) => handleNdsHybridBottomPointer(e, 'move') : undefined}
                    onPointerUp={isNdsHybridSwapped ? (e) => handleNdsHybridBottomPointer(e, 'up') : undefined}
                    onPointerCancel={isNdsHybridSwapped ? (e) => handleNdsHybridBottomPointer(e, 'up') : undefined}
                  />
                  {/* Small Top-Right Secondary Screen crisp recessed bezel + touch hit-target when not swapped */}
                  <div
                    className={`absolute top-0 nds-recessed-bezel border-2 border-zinc-800/95 ${
                      isNdsHybridSwapped ? 'pointer-events-none z-10' : 'pointer-events-auto touch-none select-none z-20'
                    }`}
                    style={{ left: '75%', width: '25%', height: '33.3333%' }}
                    onPointerDown={isNdsHybridSwapped ? undefined : (e) => handleNdsHybridBottomPointer(e, 'down')}
                    onPointerMove={isNdsHybridSwapped ? undefined : (e) => handleNdsHybridBottomPointer(e, 'move')}
                    onPointerUp={isNdsHybridSwapped ? undefined : (e) => handleNdsHybridBottomPointer(e, 'up')}
                    onPointerCancel={isNdsHybridSwapped ? undefined : (e) => handleNdsHybridBottomPointer(e, 'up')}
                  />
                  {/* Matte Dark Tactile Shell mask covering unused bottom-right 25% x 66.7% + speaker grille */}
                  <div
                    className="absolute right-0 bottom-0 pointer-events-none z-10 overflow-hidden nds-shell-surface"
                    style={{ left: '75%', top: '33.3333%' }}
                  >
                    {/* Recessed horizontal shell seam */}
                    <div className="w-full nds-shell-seam" />
                    {/* 4x5 dot-matrix speaker grille in bottom-right corner */}
                    <div className="absolute bottom-2.5 right-3 nds-speaker-grille" aria-hidden="true" />
                  </div>
                </>
              )}

              {/* Top-Right On-Screen Fast-Forward Indicator */}
              {isFastForward && (
                <div
                  className="absolute top-2 right-2 z-30 pointer-events-none select-none flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/90 border border-sky-400 text-sky-400 text-[10px] font-mono font-black shadow-lg"
                  aria-label={`Fast forwarding at ${ffSpeed}x speed`}
                >
                  <FastForward className="w-3.5 h-3.5" />
                  <span>{ffSpeed}x</span>
                </div>
              )}

              {/* Direct Vertical Screen Drag Handle in Customizing Mode (Strictly Centered Horizontally) */}
              {customizing && (
                <div
                  className={`absolute inset-0 touch-none cursor-ns-resize pointer-events-auto z-30 flex items-center justify-center ${
                    selectedPad === 'screen'
                      ? 'border-2 border-dashed accent-surface'
                      : 'border-2 border-dashed border-white/40 bg-black/40 hover:border-white/70'
                  }`}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    try {
                      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                    } catch (err) {}
                    screenDraggingRef.current = true;
                    screenStartClientYRef.current = e.clientY;
                    screenInitialYRef.current = padLayout.screen?.y ?? 0.5;
                    setSelectedPad('screen');
                  }}
                  onPointerMove={(e) => {
                    if (!screenDraggingRef.current) return;
                    const deltaY = (e.clientY - screenStartClientYRef.current) / (window.innerHeight * 0.35);
                    const rawY = Math.min(0.9, Math.max(0.1, screenInitialYRef.current + deltaY));
                    let snappedY = rawY;
                    let snapLabel: string | null = null;
                    if (Math.abs(rawY - 0.5) < 0.035) {
                      snappedY = 0.5;
                      snapLabel = 'Screen Centered (0%)';
                      if (!screenSnappedRef.current) {
                        haptics.selection();
                        screenSnappedRef.current = true;
                      }
                    } else {
                      screenSnappedRef.current = false;
                      const offsetPct = Math.round((snappedY - 0.5) * 200);
                      snapLabel = offsetPct > 0 ? `Screen Slide Down +${offsetPct}%` : `Screen Slide Up ${offsetPct}%`;
                    }
                    setActiveSnapGuide({ y: snappedY === 0.5 ? 0.5 : null, label: snapLabel });
                    movePad('screen', 0.5, snappedY); // X is strictly 0.5 (CENTERED, NO LEFT/RIGHT!)
                  }}
                  onPointerUp={(e) => {
                    if (screenDraggingRef.current) {
                      screenDraggingRef.current = false;
                      screenSnappedRef.current = false;
                      setActiveSnapGuide(null);
                      try {
                        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                      } catch (err) {}
                    }
                  }}
                  onPointerCancel={(e) => {
                    if (screenDraggingRef.current) {
                      screenDraggingRef.current = false;
                      screenSnappedRef.current = false;
                      setActiveSnapGuide(null);
                      try {
                        (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
                      } catch (err) {}
                    }
                  }}
                >
                  {selectedPad === 'screen' && (
                    <div className={`px-3 py-1.5 rounded-xl bg-black/90 border accent-surface ${theme.accentText} text-xs font-semibold shadow-lg flex items-center gap-2 pointer-events-none select-none`}>
                      <GripVertical className={`w-4 h-4 ${theme.accentText}`} />
                      <span>Slide Up / Down (Centered X)</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Authentic Handheld Screen Lens Badge (Only when not in Edge-to-Edge mode) */}
            {!shaders.edgeToEdge && !isLandscape && (
              <div className={`w-full flex items-center justify-center ${isNds ? 'pt-1.5 pb-0.5' : 'pt-2 pb-0.5'} select-none pointer-events-none`}>
                {isNds ? (
                  <div className="flex items-center gap-2 opacity-90 tracking-widest text-[11px] font-display">
                    <span
                      className="w-1.5 h-1.5 rounded-full accent-dot hardware-led"
                      style={{ color: theme.hex }}
                    />
                    <span className="font-bold text-zinc-300">NINTENDO</span>
                    <span className="italic font-bold text-sky-400 text-xs">DS</span>
                  </div>
                ) : isGba ? (
                  <div className="flex items-center gap-2 opacity-90 tracking-widest text-[11px] font-display">
                    <span
                      className="w-1.5 h-1.5 rounded-full accent-dot hardware-led"
                      style={{ color: theme.hex }}
                    />
                    <span className="font-bold text-zinc-300">GAME BOY</span>
                    <span className="italic font-bold text-sky-400 text-xs">ADVANCE</span>
                  </div>
                ) : isGbc ? (
                  <div className="flex items-center gap-1.5 opacity-90 font-display font-bold tracking-widest text-[10px] text-zinc-300">
                    <span
                      className="w-1.5 h-1.5 rounded-full accent-dot hardware-led mr-0.5"
                      style={{ color: theme.hex }}
                    />
                    <span>GAME BOY</span>
                    {/* taste-skill-ignore: authentic 1998 Nintendo Game Boy Color physical lens logo */}
                    <span className="font-bold tracking-normal inline-flex text-[9px] gap-0.5">
                      <span className="text-rose-500">C</span>
                      <span className="text-amber-400">O</span>
                      <span className="text-emerald-400">L</span>
                      <span className="text-cyan-400">O</span>
                      <span className="text-purple-400">R</span>
                    </span>
                  </div>
                ) : isGb ? (
                  <div className="w-full flex items-center justify-between px-3 opacity-80">
                    <div className="flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 hardware-led" style={{ color: '#f43f5e' }} />
                      <span className="text-[8px] font-mono font-bold tracking-wider text-zinc-400">BATTERY</span>
                    </div>
                    <span className="text-[8px] font-mono font-bold tracking-widest text-zinc-400">
                      DOT MATRIX WITH STEREO SOUND
                    </span>
                  </div>
                ) : isSnes ? (
                  <div className="flex items-center gap-2 opacity-90 tracking-widest text-[11px] font-display">
                    <span
                      className="w-1.5 h-1.5 rounded-full accent-dot hardware-led"
                      style={{ color: theme.hex }}
                    />
                    <span className="font-bold text-zinc-300">SUPER NINTENDO</span>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Compact Transport Bar in Landscape: Positioned cleanly BELOW screen so it never obscures game content */}
          {isLandscape && !isNdsHybridLandscape && (
            <div
              className="relative z-30 flex items-center justify-center pointer-events-auto shrink-0 select-none"
              style={{
                height: `${Math.round(22 * transportScale)}px`,
                marginTop: '2px',
              }}
            >
              <div
                onClick={() => {
                  if (customizing) {
                    setSelectedPad('transport');
                  }
                }}
                className={transportClassName}
                style={{
                  transform: `scale(${transportScale})`,
                  transformOrigin: 'center center',
                }}
              >
                {renderTransport(true)}
              </div>
            </div>
          )}
        </div>

        {/* 3. LANDSCAPE CONTROLS: MOVABLE CONTROLS OVERLAY */}
        {isLandscape && (!hidePad || customizing) && (
          <div
            ref={landscapeDeckRef}
            className="absolute inset-0 pointer-events-none z-20 overflow-hidden select-none"
          >
            {/* Canva Alignment Dot Grid & Guidelines (visible when customizing) */}
            {customizing && (
              <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
                <div
                  className="absolute inset-0 opacity-15"
                  style={{
                    // taste-skill-ignore: alignment dot grid for gamepad touch controls layout editor
                    backgroundImage: 'radial-gradient(circle, rgba(255, 255, 255, 0.4) 1px, transparent 1px)',
                    backgroundSize: '24px 24px'
                  }}
                />
                {activeSnapGuide?.x != null && (
                  <div
                    className="absolute top-0 bottom-0 w-0 border-l-2 border-dashed border-cyan-400 z-30 shadow-[0_0_12px_rgba(6,182,212,0.9)]"
                    style={{ left: `${activeSnapGuide.x * 100}%` }}
                  />
                )}
                {activeSnapGuide?.y != null && (
                  <div
                    className="absolute left-0 right-0 h-0 border-t-2 border-dashed border-cyan-400 z-30 shadow-[0_0_12px_rgba(6,182,212,0.9)]"
                    style={{ top: `${activeSnapGuide.y * 100}%` }}
                  />
                )}
                {activeSnapGuide?.label && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-full bg-cyan-950/95 border border-cyan-400/80 text-cyan-200 text-[10px] font-semibold shadow-md flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                    <span>{activeSnapGuide.label}</span>
                  </div>
                )}
              </div>
            )}

            {/* Movable D-Pad */}
            <PadGroup
              id="dpad"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'dpad'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                <DpadControl
                  customizing={customizing}
                  isLandscape={isLandscape}
                  dpadLayout={padLayout.dpad}
                  setButtonDown={handleDpadDown}
                  setButtonUp={handleDpadUp}
                />
              </div>
            </PadGroup>

            {/* Movable Actions */}
            <PadGroup
              id="actions"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'actions'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                {renderActions()}
              </div>
            </PadGroup>

            {/* Movable L Shoulder */}
            <PadGroup
              id="btnL"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'btnL'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                {renderBtnL()}
              </div>
            </PadGroup>

            {/* Movable R Shoulder */}
            <PadGroup
              id="btnR"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'btnR'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                {renderBtnR()}
              </div>
            </PadGroup>

            {/* Movable Select */}
            <PadGroup
              id="select"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'select'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                {renderSelect()}
              </div>
            </PadGroup>

            {/* Movable Start */}
            <PadGroup
              id="start"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'start'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={landscapeDeckRef}
              opacity={padOpacity}
            >
              <div className="pointer-events-auto">
                {renderStart()}
              </div>
            </PadGroup>

            {/* Movable 2-Btn Transport (Top-Left above L in NDS Hybrid Landscape) */}
            {isNdsHybridLandscape && (
              <PadGroup
                id="transport"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'transport'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={landscapeDeckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderTransport(true)}
                </div>
              </PadGroup>
            )}
          </div>
        )}

        {/* 4. LANDSCAPE FLANKS: BEZELS & GRIP ACCENTS */}
        {isLandscape && (!hidePad || customizing) && (
          <>
            {/* Left Flank (order: -1 -> placed visually on the LEFT) */}
            <div
              className={`${
                isNdsHybridLandscape
                  ? 'flex-1 min-w-[120px] nds-shell-surface'
                  : `flex-none ${isGba ? 'w-[96px] sm:w-[110px] md:w-[124px]' : 'w-[112px] sm:w-[130px] md:w-[150px]'} ${hasHardwareSkin ? 'nds-shell-surface' : ''}`
              } h-full select-none touch-none z-10 pointer-events-none relative overflow-hidden ${
                hasHardwareSkin
                  ? 'border-r border-black/60'
                  : shaders.amoled
                  ? 'bg-black border-r border-zinc-900'
                  : `${theme.deckBg} border-r border-white/5`
              }`}
              style={{
                order: -1,
                touchAction: 'none',
                WebkitTouchCallout: 'none',
                userSelect: 'none',
              }}
            >
              {hasHardwareSkin && (
                <div
                  className="absolute left-0 right-0 nds-shell-seam"
                  style={{ top: isNdsHybridLandscape ? '33.3333%' : '26%' }}
                />
              )}
              {!shaders.amoled && <div className="absolute inset-y-8 left-1.5 w-2 rounded-full cartridge-grip opacity-25" />}
            </div>

            {/* Right Flank (order: 1 -> omitted in NDS hybrid landscape so small screen sits flush right) */}
            {!isNdsHybridLandscape && (
              <div
                className={`flex-none ${isGba ? 'w-[96px] sm:w-[110px] md:w-[124px]' : 'w-[112px] sm:w-[130px] md:w-[150px]'} ${hasHardwareSkin ? 'nds-shell-surface' : ''} h-full select-none touch-none z-10 pointer-events-none relative overflow-hidden ${
                  hasHardwareSkin
                    ? 'border-l border-black/60'
                    : shaders.amoled
                    ? 'bg-black border-l border-zinc-900'
                    : `${theme.deckBg} border-l border-white/5`
                }`}
                style={{
                  order: 1,
                  touchAction: 'none',
                  WebkitTouchCallout: 'none',
                  userSelect: 'none',
                }}
              >
                {hasHardwareSkin && (
                  <div
                    className="absolute left-0 right-0 nds-shell-seam"
                    style={{ top: '26%' }}
                  />
                )}
                {!shaders.amoled && <div className="absolute inset-y-8 right-1.5 w-2 rounded-full cartridge-grip opacity-25" />}
              </div>
            )}
          </>
        )}

        {/* 4. PORTRAIT CONTROLS: BOTTOM CONTROL DECK */}
        {!isLandscape && (
          <div
            ref={deckRef}
            className={`relative flex-1 min-h-0 overflow-hidden select-none touch-none ${
              hasHardwareSkin ? 'nds-shell-surface' : shaders.amoled ? 'bg-black' : 'bg-black'
            }`}
            style={{
              order: 1,
              paddingBottom: 'max(env(safe-area-inset-bottom, 0px), 14px)',
              touchAction: 'none',
              WebkitTouchCallout: 'none',
              userSelect: 'none',
            }}
            onContextMenu={(e) => e.preventDefault()}
          >
            {hasHardwareSkin && (
              <>
                <div className="w-full nds-shell-seam" />
                {isNds && (
                  <div
                    className="absolute left-1/2 -translate-x-1/2 bottom-[88px] nds-speaker-grille pointer-events-none z-0 opacity-85"
                    aria-hidden="true"
                  />
                )}
              </>
            )}
            {/* Canva Alignment Dot Grid & Guidelines (visible when customizing) */}
            {customizing && (
              <div className="absolute inset-0 pointer-events-none z-10 overflow-hidden">
                {/* Dot Grid Pattern */}
                <div
                  className="absolute inset-0 opacity-20"
                  style={{
                    // taste-skill-ignore: alignment dot grid for gamepad touch controls layout editor
                    backgroundImage: 'radial-gradient(circle, rgba(255, 255, 255, 0.4) 1px, transparent 1px)',
                    backgroundSize: '24px 24px'
                  }}
                />
                {/* Center Crosshair Lines (Faint) */}
                <div className="absolute left-1/2 top-0 bottom-0 w-[1px] border-l border-dashed border-white/10" />
                <div className="absolute top-1/2 left-0 right-0 h-[1px] border-t border-dashed border-white/10" />

                {/* Magnetic Snap Guidelines (Active Canva Lines) */}
                {activeSnapGuide?.x != null && (
                  <div
                    className="absolute top-0 bottom-0 w-0 border-l-2 border-dashed border-cyan-400 z-30 shadow-[0_0_12px_rgba(6,182,212,0.9)]"
                    style={{ left: `${activeSnapGuide.x * 100}%` }}
                  />
                )}
                {activeSnapGuide?.y != null && (
                  <div
                    className="absolute left-0 right-0 h-0 border-t-2 border-dashed border-cyan-400 z-30 shadow-[0_0_12px_rgba(6,182,212,0.9)]"
                    style={{ top: `${activeSnapGuide.y * 100}%` }}
                  />
                )}

                {/* Canva Alignment Floating Pill Badge */}
                {activeSnapGuide?.label && (
                  <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 rounded-full bg-cyan-950/95 border border-cyan-400/80 text-cyan-200 text-[10px] font-semibold shadow-md animate-fade-in flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400" />
                    <span>{activeSnapGuide.label}</span>
                  </div>
                )}
              </div>
            )}

            {/* Movable L Shoulder Button in Portrait */}
            {(!hidePad || customizing) && (
              <PadGroup
                id="btnL"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'btnL'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderBtnL()}
                </div>
              </PadGroup>
            )}

            {/* Movable R Shoulder Button in Portrait */}
            {(!hidePad || customizing) && (
              <PadGroup
                id="btnR"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'btnR'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderBtnR()}
                </div>
              </PadGroup>
            )}

            <PadGroup
              id="transport"
              layout={scaledPadLayout}
              customizing={customizing}
              selected={customizing && selectedPad === 'transport'}
              onSelect={setSelectedPad}
              onMove={movePad}
              onSnapGuide={setActiveSnapGuide}
              deckRef={deckRef}
              opacity={padOpacity}
            >
              {renderTransport(false)}
            </PadGroup>

            {(!hidePad || customizing) && (
              <PadGroup
                id="dpad"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'dpad'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  <DpadControl
                    customizing={customizing}
                    isLandscape={isLandscape}
                    dpadLayout={padLayout.dpad}
                    setButtonDown={handleDpadDown}
                    setButtonUp={handleDpadUp}
                  />
                </div>
              </PadGroup>
            )}

            {(!hidePad || customizing) && (
              <PadGroup
                id="actions"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'actions'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderActions()}
                </div>
              </PadGroup>
            )}

            {/* Game Boy Diagonal Speaker Grille Accents (Bottom Right, non-NDS only) */}
            {!isNds && (
              <div className="absolute bottom-3 right-4 flex items-center gap-1.5 rotate-[28deg] opacity-40 pointer-events-none select-none" aria-hidden="true">
                <div className="w-1.5 h-7 rounded-full bg-black/70 shadow-inner" />
                <div className="w-1.5 h-8 rounded-full bg-black/70 shadow-inner" />
                <div className="w-1.5 h-9 rounded-full bg-black/70 shadow-inner" />
                <div className="w-1.5 h-9 rounded-full bg-black/70 shadow-inner" />
                <div className="w-1.5 h-8 rounded-full bg-black/70 shadow-inner" />
                <div className="w-1.5 h-7 rounded-full bg-black/70 shadow-inner" />
              </div>
            )}

            {/* Movable Select Button in Portrait */}
            {(!hidePad || customizing) && (
              <PadGroup
                id="select"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'select'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderSelect()}
                </div>
              </PadGroup>
            )}

            {/* Movable Start Button in Portrait */}
            {(!hidePad || customizing) && (
              <PadGroup
                id="start"
                layout={scaledPadLayout}
                customizing={customizing}
                selected={customizing && selectedPad === 'start'}
                onSelect={setSelectedPad}
                onMove={movePad}
                onSnapGuide={setActiveSnapGuide}
                deckRef={deckRef}
                opacity={padOpacity}
              >
                <div className="pointer-events-auto">
                  {renderStart()}
                </div>
              </PadGroup>
            )}

            {/* First-run subtle hint for new users to discover Edit Pad */}
            {showPadHint && !hidePad && !customizing && (
              <button
                type="button"
                onClick={dismissPadHint}
                className="absolute bottom-2 left-1/2 -translate-x-1/2 z-30 px-2.5 py-1 rounded-full bg-black/75 border border-white/15 text-[10px] text-zinc-300 whitespace-nowrap"
              >
                Tap top bar → Move icon to resize &amp; drag controls
              </button>
            )}
          </div>
        )}

        {/* Draggable Customizer Dialog (visible across all orientations, floats above all layers) */}
        {customizing && renderCustomizer()}
      </div>
    </div>
  );
};
