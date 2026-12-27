import React, { useState, useEffect } from 'react';
import { Sliders, X, Tv, Check, Vibrate, Cloud, ChevronRight, ChevronLeft, Sparkles, Gamepad2, Coffee, Move, RotateCcw, Layers, Box, Activity, RefreshCw, Moon, Sun, Palette } from 'lucide-react';
import { COLOR_PROFILES } from '../../constants/shaders';
import { THEMES, ACCENT_COLORS } from '../../constants/themes';
import type { AccentColorId } from '../../constants/themes';
import {
  resolveTier1Config,
  resolveTier2Config,
  resolveTier3Config,
  DEFAULT_TIER1_CONFIG,
  DEFAULT_RENDERER_QUALITY,
} from '../../renderer/types';
import type { RendererDiagnosticsSnapshot, RendererQuality } from '../../renderer/types';
import { DEFAULT_TIER2_CONFIG } from '../../renderer/depthTypes';
import type { ShadowQuality } from '../../renderer/hd2dTypes';
import { DEFAULT_TIER3_CONFIG } from '../../renderer/hd2dTypes';
import type { ResolvedRuntimeEnhancement } from '../../services/profileManager';
import { resolveRuntimeEnhancementForRom } from '../../services/profileManager';
import { Game, Theme } from '../../types';
import { getGameDisplayTitle, isNdsCore } from '../../constants/cores';
import { haptics } from '../../services/haptics';
import { ModalShell } from '../common/ModalShell';
import { getSyncStatus } from '../../cloudSync';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme: Theme;
  themeId: string;
  applyTheme: (id: string) => void;
  accentId?: AccentColorId;
  applyAccent?: (id: AccentColorId) => void;
  isInGame?: boolean;
  shaders: Record<string, any>;
  toggleShader: (key: string) => void;
  updateShaderPatch?: (
    patch: Record<string, any>,
    toastMsg?: string,
    targetGameId?: string | null
  ) => void;
  activeGame?: Game | null;
  profileRev?: number;
  setColorProfile?: (profile: string) => void;
  hapticsEnabled?: boolean;
  setHapticsEnabled?: (val: boolean) => void;
  onOpenCloudSync?: () => void;
  onOpenControls?: () => void;
  /** Live local-only renderer telemetry (only populated while in-game). */
  rendererDiagnostics?: RendererDiagnosticsSnapshot | null;
  appVersion?: string;
  availableUpdate?: { tag: string; url: string } | null;
  checkingUpdate?: boolean;
  onCheckForUpdates?: () => void;
}

type SettingsPanel = 'menu' | 'display' | 'graphics' | 'controls';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  theme,
  themeId,
  applyTheme,
  accentId = 'emerald',
  applyAccent,
  isInGame = false,
  shaders,
  toggleShader,
  updateShaderPatch,
  activeGame,
  profileRev = 0,
  setColorProfile,
  hapticsEnabled = true,
  setHapticsEnabled,
  onOpenCloudSync,
  onOpenControls,
  rendererDiagnostics = null,
  appVersion,
  availableUpdate = null,
  checkingUpdate = false,
  onCheckForUpdates,
}) => {
  const [activePanel, setActivePanel] = useState<SettingsPanel>('menu');
  const shortSystem = (activeGame?.shortSystem || '').toUpperCase();
  const isNds = Boolean(activeGame && (isNdsCore(activeGame.core) || shortSystem === 'NDS'));
  const isHandheldGb = shortSystem === 'GB' || shortSystem === 'GBC' || shortSystem === 'GBA';
  const settingsPanels: { id: Exclude<SettingsPanel, 'menu'>; label: string; desc: string; icon: React.FC<{ className?: string }> }[] = [
    ...(isInGame
      ? [{
          id: 'graphics' as const,
          label: 'Shaders & Graphics',
          desc: isNds ? 'DS LCD & screen filters' : 'CRT/LCD filters & experimental graphics',
          icon: Sparkles,
        }]
      : []),
    { id: 'display', label: 'Display & Appearance', desc: 'Theme, accent color & AMOLED black', icon: Tv },
    { id: 'controls', label: 'Controls & Haptic', desc: 'Haptics, gamepad & keyboard shortcuts', icon: Vibrate },
  ];
  const [scopePerGame, setScopePerGame] = useState<boolean>(false);
  const [runtimeProfile, setRuntimeProfile] = useState<ResolvedRuntimeEnhancement | null>(null);
  const [reduceMotion, setReduceMotion] = useState(() => {
    try {
      return localStorage.getItem('retro_reduce_motion') === '1';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('retro_reduce_motion', reduceMotion ? '1' : '0');
      document.documentElement.classList.toggle('reduce-motion', reduceMotion);
    } catch {}
  }, [reduceMotion]);

  useEffect(() => {
    if (isOpen) {
      setActivePanel('menu');
      const hasOverride = Boolean(
        activeGame?.id && shaders?.perGame && typeof shaders.perGame[activeGame.id] === 'object'
      );
      setScopePerGame(hasOverride);
    }
  }, [isOpen, activeGame?.id]);

  useEffect(() => {
    if (!isOpen || !activeGame?.real) {
      setRuntimeProfile(null);
      return;
    }
    let cancelled = false;
    resolveRuntimeEnhancementForRom({
      platform: activeGame.shortSystem?.toLowerCase(),
      sha256: activeGame.sha256,
      gameCode: activeGame.gameCode,
    })
      .then((res) => {
        if (!cancelled) setRuntimeProfile(res);
      })
      .catch(() => {
        if (!cancelled) setRuntimeProfile(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeGame?.id, activeGame?.sha256, activeGame?.gameCode, activeGame?.shortSystem, profileRev]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (activePanel !== 'menu') setActivePanel('menu');
        else onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, activePanel, onClose]);

  const canScopeGame = Boolean(activeGame?.real && activeGame?.id);
  const targetGameId = canScopeGame && scopePerGame ? activeGame!.id : null;
  const hasGameOverride = Boolean(
    canScopeGame && shaders?.perGame && typeof shaders.perGame[activeGame!.id] === 'object'
  );
  const tier1 = resolveTier1Config(shaders, canScopeGame ? activeGame!.id : null);
  const tier2 = resolveTier2Config(shaders, canScopeGame ? activeGame!.id : null);
  const tier3 = resolveTier3Config(shaders, canScopeGame ? activeGame!.id : null);
  const hasInstalledDepthPack = Boolean(runtimeProfile?.depthPack);
  const hasDepthPackAvailable = Boolean(hasInstalledDepthPack || tier2.useTestFixture);
  const hasInstalledHd2dPack = Boolean(runtimeProfile?.hd2dPack);

  const applyTierPatch = (patch: Record<string, any>, toastMsg?: string) => {
    if (updateShaderPatch) {
      updateShaderPatch(patch, toastMsg, targetGameId);
    } else if ('hdr3d' in patch || patch.visualMode) {
      toggleShader('hdr3d');
    }
  };

  const ensureEnhancedMode = () => {
    if (tier1.mode === 'original') {
      return hasDepthPackAvailable ? 'tier2' : 'tier1';
    }
    return tier1.mode;
  };

  const handleResetNeutral = () => {
    const keepMode = tier1.mode === 'tier2' && !hasDepthPackAvailable ? 'tier1' : tier1.mode;
    applyTierPatch(
      {
        visualMode: keepMode,
        hdr3d: keepMode !== 'original',
        useHd2dSliceFixture: false,
        scalingMode: DEFAULT_TIER1_CONFIG.scalingMode,
        integerScale: DEFAULT_TIER1_CONFIG.integerScale,
        colorProfile: 'off',
        colorCorrection: false,
        coreColorCorrection: true,
        sharpen: 0,
        bloom: 0,
        vignette: 0,
        debugDepth: false,
        dofStrength: DEFAULT_TIER2_CONFIG.dofStrength,
        focusDistance: DEFAULT_TIER2_CONFIG.focusDistance,
        focusRange: DEFAULT_TIER2_CONFIG.focusRange,
        fogStrength: DEFAULT_TIER2_CONFIG.fogStrength,
        parallaxStrength: DEFAULT_TIER2_CONFIG.parallaxStrength,
        lightStrength: DEFAULT_TIER2_CONFIG.lightStrength,
        dioramaTilt: DEFAULT_TIER3_CONFIG.dioramaTilt,
        dioramaDof: DEFAULT_TIER3_CONFIG.dioramaDof,
        sunWarmth: DEFAULT_TIER3_CONFIG.sunWarmth,
        octopathBloom: DEFAULT_TIER3_CONFIG.octopathBloom,
        particles: DEFAULT_TIER3_CONFIG.particles,
        dioramaVignette: DEFAULT_TIER3_CONFIG.dioramaVignette,
        shadowQuality: DEFAULT_TIER3_CONFIG.shadowQuality,
        ambientIntensity: DEFAULT_TIER3_CONFIG.ambientIntensity,
        sunIntensity: DEFAULT_TIER3_CONFIG.sunIntensity,
        pointLightIntensity: DEFAULT_TIER3_CONFIG.pointLightIntensity,
        hd2dFogStrength: DEFAULT_TIER3_CONFIG.hd2dFogStrength,
        cameraSway: DEFAULT_TIER3_CONFIG.cameraSway,
        pixelArtFilter: DEFAULT_TIER3_CONFIG.pixelArtFilter,
        stageLightInfluence: DEFAULT_TIER3_CONFIG.stageLightInfluence,
        rendererQuality: DEFAULT_RENDERER_QUALITY,
      },
      'Reset enhancement settings to defaults'
    );
  };

  const syncState = getSyncStatus();
  const syncStatusBadge =
    syncState.status === 'syncing'
      ? { label: 'Syncing', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' }
      : syncState.status === 'needs_reauth' || syncState.status === 'error'
        ? { label: 'Not Synced', cls: 'bg-amber-500/20 text-amber-300 border-amber-500/30' }
        : syncState.user
          ? { label: 'Synced', cls: theme.accentSoft }
          : null;

  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      labelledBy="settings-dialog-title"
      closeOnScrim
      panelClassName={`w-full max-w-xl max-h-[88vh] shadow-xl ${
        theme.isLight
          ? 'bg-[#eae6dd] border-[#cfcac0] text-[#121214]'
          : 'bg-[#131316] border-[#222227] text-[#f4f4f6]'
      }`}
    >
        <div className={`flex-none flex items-center justify-between px-5 py-4 border-b ${
          theme.isLight ? 'border-[#cfcac0] bg-[#dedad0]' : 'border-[#222227] bg-[#0a0a0c]'
        }`}>
          <div className="flex items-center gap-2.5">
            {activePanel !== 'menu' && (
              <button
                onClick={() => setActivePanel('menu')}
                className={`p-2 rounded-xl tactile-btn border transition ${
                  theme.isLight
                    ? 'bg-[#dedad0] hover:bg-[#d5d0c5] text-[#121214] border-[#cfcac0]'
                    : 'bg-[#1c1c21] hover:bg-[#25252c] text-[#f4f4f6] border-[#222227]'
                }`}
                aria-label="Back to Configuration"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <Sliders className={`w-5 h-5 ${theme.accentText}`} />
            <h2 id="settings-dialog-title" className={`text-base font-bold ${
              theme.isLight ? 'text-[#121214]' : 'text-[#f4f4f6]'
            }`}>
              {activePanel === 'menu' ? 'Configuration' : settingsPanels.find((p) => p.id === activePanel)?.label}
            </h2>
          </div>
          <button
            onClick={onClose}
            className={`p-2 rounded-xl tactile-btn border transition ${
              theme.isLight
                ? 'bg-[#dedad0] hover:bg-[#d5d0c5] text-[#121214] border-[#cfcac0]'
                : 'bg-[#1c1c21] hover:bg-[#25252c] text-[#f4f4f6] border-[#222227]'
            }`}
            aria-label="Close Settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto modal-scroll p-5 space-y-6">
          {/* CATEGORY PICKER: choose which settings to open */}
          {activePanel === 'menu' && (
            <div className="grid grid-cols-1 gap-2.5">
              {settingsPanels.map((panel) => {
                const Icon = panel.icon;
                return (
                  <button
                    key={panel.id}
                    onClick={() => setActivePanel(panel.id)}
                    className={`text-left p-4 rounded-2xl border transition flex items-center gap-3 min-h-[74px] tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                      theme.isLight
                        ? 'bg-stone-100 hover:bg-white border-stone-300 hover:border-stone-400 text-zinc-900'
                        : 'bg-zinc-900/70 border-zinc-800 hover:bg-zinc-900 hover:border-zinc-700 text-zinc-100'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                      theme.isLight ? 'bg-stone-200 border-stone-300' : 'bg-zinc-950 border-zinc-800'
                    }`}>
                      <Icon className={`w-5 h-5 ${theme.accentText}`} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className={`text-sm font-extrabold truncate ${
                        theme.isLight ? 'text-zinc-900' : 'text-white'
                      }`}>{panel.label}</div>
                      <div className={`text-[11px] truncate ${
                        theme.isLight ? 'text-stone-600' : 'text-zinc-400'
                      }`}>{panel.desc}</div>
                    </div>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${
                      theme.isLight ? 'text-stone-400' : 'text-zinc-600'
                    }`} />
                  </button>
                );
              })}

              {onOpenCloudSync && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenCloudSync();
                  }}
                  className={`text-left p-4 rounded-2xl border transition flex items-center gap-3 min-h-[74px] tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                    theme.isLight
                      ? 'bg-stone-100 hover:bg-white border-stone-300 hover:border-stone-400 text-zinc-900'
                      : 'bg-zinc-900/70 border-zinc-800 hover:bg-zinc-900 hover:border-zinc-700 text-zinc-100'
                  }`}
                >
                  <div className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${
                    theme.isLight ? 'bg-stone-200 border-stone-300' : 'bg-zinc-950 border-zinc-800'
                  }`}>
                    <Cloud className={`w-5 h-5 ${theme.accentText}`} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className={`text-sm font-extrabold truncate ${
                        theme.isLight ? 'text-zinc-900' : 'text-white'
                      }`}>Cloud Save & Backup</span>
                      {syncStatusBadge && (
                        <span className={`px-2 py-0.5 rounded-md text-[9px] font-black tracking-wider uppercase border shrink-0 ${syncStatusBadge.cls}`}>
                          {syncStatusBadge.label}
                        </span>
                      )}
                    </div>
                    <div className={`text-[11px] truncate ${
                      theme.isLight ? 'text-stone-600' : 'text-zinc-400'
                    }`}>
                      {syncState.user?.email
                        ? `${syncState.user.email} • Drive sync & manual backup`
                        : 'Google Drive sync & offline backup file'}
                    </div>
                  </div>
                  <ChevronRight className={`w-4 h-4 shrink-0 ${
                    theme.isLight ? 'text-stone-400' : 'text-zinc-600'
                  }`} />
                </button>
              )}
            </div>
          )}

          {/* PANEL 1: DISPLAY & APPEARANCE (Global) */}
          {activePanel === 'display' && (
            <div className="space-y-5">
              {/* Theme Mode (Dark / Light) */}
              <div className="space-y-2.5">
                <h3 className={`text-xs font-bold ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                  Theme
                </h3>
                <div className="grid grid-cols-2 gap-2.5">
                  {([
                    { id: 'midnight', label: 'Dark Mode', Icon: Moon },
                    { id: 'trooper', label: 'Light Mode', Icon: Sun },
                  ] as const).map(({ id, label, Icon }) => {
                    const active = (theme.isLight ? 'trooper' : 'midnight') === id || themeId === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => applyTheme(id)}
                        className={`text-left p-3 rounded-xl border transition flex items-center justify-between gap-2.5 tactile-btn cursor-pointer ${theme.focusRing} ${
                          active
                            ? theme.isLight
                              ? 'accent-surface text-zinc-900 font-bold'
                              : 'accent-surface text-white font-bold'
                            : theme.isLight
                              ? 'bg-stone-200/70 border-stone-300 text-zinc-800 hover:bg-stone-200'
                              : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Icon className={`w-4 h-4 shrink-0 ${active ? theme.accentText : ''}`} />
                          <span className="text-xs truncate">{label}</span>
                        </div>
                        {active && (
                          <span className="w-4 h-4 rounded-md flex items-center justify-center accent-solid shrink-0">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Accent Color Picker */}
              <div className="space-y-2.5">
                <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                  <Palette className={`w-4 h-4 ${theme.accentText}`} />
                  <span>Accent Color</span>
                </h3>
                <div className="grid grid-cols-5 gap-2">
                  {ACCENT_COLORS.map((swatch) => {
                    const active = accentId === swatch.id;
                    const swatchHex = theme.isLight ? swatch.light.hex : swatch.dark.hex;
                    return (
                      <button
                        key={swatch.id}
                        type="button"
                        onClick={() => applyAccent?.(swatch.id)}
                        aria-pressed={active}
                        className={`p-2 rounded-xl border transition flex flex-col items-center justify-center gap-1.5 tactile-btn cursor-pointer ${theme.focusRing} ${
                          active
                            ? theme.isLight
                              ? 'accent-surface text-zinc-900 font-bold'
                              : 'accent-surface text-white font-bold'
                            : theme.isLight
                              ? 'bg-stone-200/70 border-stone-300 text-zinc-700 hover:bg-stone-200'
                              : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                        }`}
                      >
                        <span
                          className="w-5 h-5 rounded-full flex items-center justify-center border border-white/25 shadow-sm"
                          style={{ backgroundColor: swatchHex, color: theme.isLight ? swatch.light.fg : swatch.dark.fg }}
                        >
                          {active && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <span className="text-[10px] truncate w-full text-center">{swatch.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AMOLED Black Mode Toggle */}
              <div className="space-y-2.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={Boolean(shaders.amoled)}
                  onClick={() => toggleShader('amoled')}
                  className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                    shaders.amoled
                      ? theme.isLight
                        ? 'accent-surface text-zinc-900'
                        : 'accent-surface text-white'
                      : theme.isLight
                        ? 'bg-stone-200/80 border-stone-300 text-zinc-800 hover:bg-stone-200'
                        : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${shaders.amoled ? 'accent-dot' : theme.isLight ? 'bg-stone-400' : 'bg-zinc-600'}`} />
                      <span className={`text-sm font-bold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>AMOLED Black Mode</span>
                    </div>
                    <p className={`text-xs leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                      Pure true-black in-game shell to save battery on OLED displays.
                    </p>
                  </div>

                  <div
                    className={`shrink-0 w-12 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                      shaders.amoled
                        ? 'justify-end accent-solid'
                        : theme.isLight
                          ? 'bg-stone-300 border border-stone-400 justify-start'
                          : 'bg-zinc-800 border border-zinc-700 justify-start'
                    }`}
                  >
                    <div className="w-5 h-5 rounded-full bg-white shadow-md" />
                  </div>
                </button>
              </div>
            </div>
          )}

          {/* PANEL 2: SHADERS & GRAPHICS (In-Game Config only) */}
          {activePanel === 'graphics' && isInGame && (
            <div className="space-y-6">
              {!isNds && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={shaders.experimentalGraphics !== false}
                  onClick={() => {
                    const enabled = shaders.experimentalGraphics !== false;
                    if (updateShaderPatch) {
                      updateShaderPatch(
                        { experimentalGraphics: !enabled },
                        !enabled ? 'Experimental Graphics Enabled' : 'Experimental Graphics Disabled',
                        null
                      );
                    } else {
                      toggleShader('experimentalGraphics');
                    }
                  }}
                  className={`w-full text-left p-3.5 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                    shaders.experimentalGraphics !== false
                      ? theme.isLight
                        ? 'accent-surface text-zinc-900'
                        : 'accent-surface text-white'
                      : theme.isLight
                        ? 'bg-stone-200/80 border-stone-300 text-zinc-800 hover:bg-stone-200'
                        : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${shaders.experimentalGraphics !== false ? 'accent-dot' : theme.isLight ? 'bg-stone-400' : 'bg-zinc-600'}`} />
                      <span className={`text-sm font-bold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>Experimental Graphics</span>
                    </div>
                    <p className={`text-xs leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                      {shaders.experimentalGraphics !== false
                        ? 'Pixel Enhanced, Depth-Aware, and HD-2D modes are available.'
                        : 'Uses original emulator output and hides experimental graphics controls.'}
                    </p>
                  </div>
                  <div
                    className={`shrink-0 w-12 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                      shaders.experimentalGraphics !== false
                        ? 'justify-end accent-solid'
                        : theme.isLight
                          ? 'bg-stone-300 border border-stone-400 justify-start'
                          : 'bg-zinc-800 border border-zinc-700 justify-start'
                    }`}
                  >
                    <div className="w-5 h-5 rounded-full bg-white shadow-md" />
                  </div>
                </button>
              )}

              {!isNds && shaders.experimentalGraphics !== false && (
                <>
              {/* Visual Enhancement Tier Selector */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                    <Sparkles className={`w-4 h-4 ${theme.accentText}`} />
                    <span>Visual Mode</span>
                  </h3>
                  <button
                    type="button"
                    onClick={handleResetNeutral}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-bold transition tactile-btn ${
                      theme.isLight
                        ? 'bg-stone-200 hover:bg-stone-300 border-stone-300 text-stone-800'
                        : 'bg-zinc-900 hover:bg-zinc-800 border-zinc-800 text-zinc-300'
                    }`}
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset Neutral</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[
                    {
                      mode: 'original' as const,
                      key: 'original',
                      title: 'Original',
                      badge: 'Bypass',
                      disabled: false,
                      desc: 'Unmodified emulator output with zero shader overhead',
                    },
                    {
                      mode: 'tier1' as const,
                      key: 'hdr3d',
                      title: 'Pixel Enhanced',
                      badge: 'Tier 1',
                      disabled: false,
                      desc: 'Crisp pixel scaling, single-pass color & highlight bloom',
                    },
                    {
                      mode: 'tier2' as const,
                      key: 'tier2',
                      title: 'Depth-Aware 2.5D',
                      badge: hasInstalledDepthPack ? 'Pack Ready' : 'Tier 2',
                      disabled: !hasDepthPackAvailable,
                      desc: hasInstalledDepthPack
                        ? `Verified pack: ${runtimeProfile?.packManifest?.packId} v${runtimeProfile?.packManifest?.version}`
                        : runtimeProfile?.status === 'incompatible-revision'
                          ? runtimeProfile.reason
                          : hasDepthPackAvailable
                            ? 'Authored depth DoF, fog, parallax & normal lighting'
                            : 'Unavailable: no depth pack loaded (import pack or enable Test Fixture)',
                    },
                    {
                      mode: 'tier3' as const,
                      key: 'tier3',
                      title: 'HD-2D Diorama',
                      badge: hasInstalledHd2dPack ? 'Pack Ready' : 'Octopath',
                      disabled: false,
                      desc: hasInstalledHd2dPack
                        ? `Active HD-2D pack: ${runtimeProfile?.hd2dPackManifest?.packId} v${runtimeProfile?.hd2dPackManifest?.version}`
                        : '3D tilted world plane, shallow tilt-shift DoF, warm golden sunlight, bloom & floating motes',
                    },
                  ].map((opt) => {
                    const fallbackToTier1 = tier1.mode === 'tier2' && !hasDepthPackAvailable;
                    const selected =
                      opt.mode === 'tier3'
                        ? tier1.mode === 'tier3'
                        : opt.mode === 'tier2'
                          ? tier1.mode === 'tier2' && hasDepthPackAvailable
                          : opt.mode === 'tier1'
                            ? tier1.mode === 'tier1' || fallbackToTier1
                            : tier1.mode === 'original';
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        disabled={opt.disabled}
                        onClick={() =>
                          applyTierPatch(
                            {
                              visualMode: opt.mode,
                              hdr3d: opt.mode !== 'original',
                              useHd2dSliceFixture: false,
                            },
                            opt.mode === 'tier3'
                              ? 'Visual Mode: HD-2D Octopath Diorama'
                              : opt.mode === 'tier2'
                                ? 'Visual Mode: Depth-Aware 2.5D'
                                : opt.mode === 'tier1'
                                  ? 'Visual Mode: Pixel Enhanced (Tier 1)'
                                  : 'Visual Mode: Original (Raw Core)'
                          )
                        }
                        className={`text-left p-3 rounded-2xl border transition flex flex-col justify-between gap-1.5 tactile-btn ${theme.focusRing} disabled:opacity-50 disabled:cursor-not-allowed ${
                          selected
                            ? theme.isLight
                              ? 'accent-surface text-zinc-900'
                              : 'accent-surface text-white'
                            : theme.isLight
                              ? 'bg-stone-200/80 border-stone-300 text-zinc-700 hover:bg-stone-200'
                              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:bg-zinc-900'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <span className={`text-xs font-extrabold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>
                            {opt.title}
                          </span>
                          <span className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase font-bold border ${
                            selected
                              ? 'accent-solid'
                              : theme.isLight
                                ? 'bg-stone-300/70 border-stone-400 text-stone-700'
                                : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                          }`}>
                            {opt.badge}
                          </span>
                        </div>
                        <p className={`text-[11px] leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                          {opt.desc}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {canScopeGame && updateShaderPatch && (
                  <div className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                    theme.isLight ? 'bg-stone-200/70 border-stone-300 text-stone-800' : 'bg-zinc-900/70 border-zinc-800 text-zinc-300'
                  }`}>
                    <label className="flex items-center gap-2 cursor-pointer min-w-0">
                      <input
                        type="checkbox"
                        checked={scopePerGame}
                        onChange={(e) => setScopePerGame(e.target.checked)}
                        className="rounded accent-range"
                      />
                      <span className="truncate font-semibold">
                        Save settings only for {getGameDisplayTitle(activeGame)}
                      </span>
                    </label>
                    {hasGameOverride && (
                      <button
                        type="button"
                        onClick={() => {
                          updateShaderPatch({ _clearGameOverride: true }, 'Cleared per-game visual override', activeGame!.id);
                          setScopePerGame(false);
                        }}
                        className="text-[10px] font-mono font-bold underline shrink-0 opacity-80 hover:opacity-100"
                      >
                        Use Global
                      </button>
                    )}
                  </div>
                )}

                {/* Renderer Quality Preset (global, device capability aware) */}
                <div className="space-y-2.5">
                  <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                    <Layers className={`w-4 h-4 ${theme.accentText}`} />
                    <span>Renderer Quality</span>
                  </h3>
                  <div className="grid grid-cols-3 gap-2">
                    {([
                      { id: 'low' as const, title: 'Low', desc: 'Battery saver — minimal post-processing' },
                      { id: 'medium' as const, title: 'Medium', desc: 'Balanced effects & performance' },
                      { id: 'high' as const, title: 'High', desc: 'Full visual effects at max quality' },
                    ]).map((q) => {
                      const selected =
                        (shaders.rendererQuality === 'low' ||
                          shaders.rendererQuality === 'medium' ||
                          shaders.rendererQuality === 'high'
                          ? shaders.rendererQuality
                          : DEFAULT_RENDERER_QUALITY) === q.id;
                      return (
                        <button
                          key={q.id}
                          type="button"
                          onClick={() =>
                            updateShaderPatch?.(
                              { rendererQuality: q.id },
                              `Renderer Quality: ${q.title}`,
                              null
                            )
                          }
                          className={`text-left p-3 rounded-2xl border transition flex flex-col justify-between gap-1.5 tactile-btn ${theme.focusRing} ${
                            selected
                              ? theme.isLight
                                ? 'accent-surface text-zinc-900'
                                : 'accent-surface text-white'
                              : theme.isLight
                                ? 'bg-stone-200/80 border-stone-300 text-zinc-700 hover:bg-stone-200'
                                : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:bg-zinc-900'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 w-full">
                            <span className={`text-xs font-extrabold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>
                              {q.title}
                            </span>
                            {selected && (
                              <div className="w-4 h-4 rounded-md flex items-center justify-center accent-solid shrink-0">
                                <Check className="w-3 h-3 stroke-[3]" />
                              </div>
                            )}
                          </div>
                          <p className={`text-[11px] leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                            {q.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                  <p className={`text-[11px] leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                    Lower presets shrink post-processing buffers and disable heavy effects (shadows,
                    particles). Weaker GPUs are auto-capped even when High is selected.
                  </p>
                </div>

                {/* Tier 1 Controls */}
                <div className={`p-3.5 rounded-2xl border space-y-3.5 ${
                  theme.isLight ? 'bg-stone-200/60 border-stone-300' : 'bg-zinc-900/50 border-zinc-800'
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-bold ${theme.isLight ? 'text-zinc-900' : 'text-zinc-200'}`}>Pixel Scaling</span>
                    <div className="flex rounded-lg overflow-hidden border border-black/15 text-[11px] font-bold">
                      {[
                        { id: 'nearest' as const, label: 'Nearest (Crisp)' },
                        { id: 'sharp-bilinear' as const, label: 'Sharp AA' },
                      ].map((sc) => {
                        const active = tier1.scalingMode === sc.id;
                        return (
                          <button
                            key={sc.id}
                            type="button"
                            onClick={() => applyTierPatch({ visualMode: ensureEnhancedMode(), hdr3d: true, scalingMode: sc.id }, `Scaling: ${sc.label}`)}
                            className={`px-2.5 py-1 transition ${
                              active ? theme.accentBg : theme.isLight ? 'bg-stone-200 text-stone-700 hover:bg-stone-300' : 'bg-zinc-900 text-zinc-400 hover:text-white'
                            }`}
                          >
                            {sc.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tier1.integerScale}
                      onClick={() => applyTierPatch({ visualMode: ensureEnhancedMode(), hdr3d: true, integerScale: !tier1.integerScale }, !tier1.integerScale ? 'Integer Scale: On' : 'Integer Scale: Off')}
                      className={`text-left px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                        tier1.integerScale ? 'accent-surface font-bold' : theme.isLight ? 'bg-white/70 border-stone-300 text-stone-700' : 'bg-zinc-950/70 border-zinc-800 text-zinc-300'
                      }`}
                    >
                      <span>Integer Scale (1:1 Grid)</span>
                      <span className="font-mono text-[10px]">{tier1.integerScale ? 'ON' : 'OFF'}</span>
                    </button>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tier1.coreColorCorrection}
                      onClick={() => applyTierPatch({ coreColorCorrection: !tier1.coreColorCorrection }, !tier1.coreColorCorrection ? 'GBA LCD Correction: Auto (next launch)' : 'GBA LCD Correction: Raw (next launch)')}
                      className={`text-left px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                        tier1.coreColorCorrection ? 'accent-surface font-bold' : theme.isLight ? 'bg-white/70 border-stone-300 text-stone-700' : 'bg-zinc-950/70 border-zinc-800 text-zinc-300'
                      }`}
                    >
                      <span>GBA Core LCD (Next Launch)</span>
                      <span className="font-mono text-[10px]">{tier1.coreColorCorrection ? 'AUTO' : 'RAW'}</span>
                    </button>
                  </div>
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span>Sharpening (Halo-Clamped)</span>
                        <span className="font-mono opacity-80">{Math.round(tier1.sharpen * 200)}%</span>
                      </div>
                      <input type="range" min="0" max="0.5" step="0.05" value={tier1.sharpen} onChange={(e) => applyTierPatch({ visualMode: ensureEnhancedMode(), hdr3d: true, sharpen: parseFloat(e.target.value) })} className="w-full accent-range cursor-pointer" aria-label="Sharpening strength" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span>Highlight Bloom (Bright-Pass Only)</span>
                        <span className="font-mono opacity-80">{Math.round((tier1.bloom / 0.35) * 100)}%</span>
                      </div>
                      <input type="range" min="0" max="0.35" step="0.035" value={tier1.bloom} onChange={(e) => applyTierPatch({ visualMode: ensureEnhancedMode(), hdr3d: true, bloom: parseFloat(e.target.value) })} className="w-full accent-range cursor-pointer" aria-label="Highlight bloom strength" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span>Subtle Vignette</span>
                        <span className="font-mono opacity-80">{Math.round((tier1.vignette / 0.25) * 100)}%</span>
                      </div>
                      <input type="range" min="0" max="0.25" step="0.025" value={tier1.vignette} onChange={(e) => applyTierPatch({ visualMode: ensureEnhancedMode(), hdr3d: true, vignette: parseFloat(e.target.value) })} className="w-full accent-range cursor-pointer" aria-label="Vignette strength" />
                    </div>
                  </div>
                </div>

                {/* Tier 2 Controls */}
                <div className={`p-3.5 rounded-2xl border space-y-3 ${theme.isLight ? 'bg-stone-200/60 border-stone-300' : 'bg-zinc-900/50 border-zinc-800'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <Layers className="w-4 h-4 text-cyan-400" />
                      <span className={`text-xs font-bold ${theme.isLight ? 'text-zinc-900' : 'text-zinc-100'}`}>Depth-Aware 2.5D (Tier 2)</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tier2.useTestFixture}
                      onClick={() => {
                        const nextFixture = !tier2.useTestFixture;
                        applyTierPatch(
                          { useTestFixture: nextFixture, visualMode: nextFixture ? 'tier2' : tier1.mode === 'tier2' ? 'tier1' : tier1.mode, hdr3d: nextFixture ? true : tier1.mode !== 'original', ...(nextFixture ? {} : { debugDepth: false }) },
                          nextFixture ? 'Loaded Synthetic Depth Test Fixture (Tier 2)' : 'Unloaded Depth Test Fixture (Tier 1)'
                        );
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold transition ${
                        tier2.useTestFixture ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300' : theme.isLight ? 'bg-white border-stone-300 text-stone-700' : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {tier2.useTestFixture ? 'TEST FIXTURE: ON' : 'LOAD TEST FIXTURE'}
                    </button>
                  </div>
                  {!hasDepthPackAvailable ? (
                    <p className={`text-[11px] leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                      Depth effects require real per-scene depth & UI/sprite masks. Enable <span className="font-mono font-bold">LOAD TEST FIXTURE</span> to inspect depth debug, focus distance, fog, parallax, and normal lighting.
                    </p>
                  ) : (
                    <div className="space-y-2.5 pt-1">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={tier2.debugDepth}
                        onClick={() => applyTierPatch({ visualMode: 'tier2', hdr3d: true, debugDepth: !tier2.debugDepth }, !tier2.debugDepth ? 'Depth Debug View: On' : 'Depth Debug View: Off')}
                        className={`w-full text-left px-3 py-2 rounded-xl border text-xs flex items-center justify-between gap-2 transition ${
                          tier2.debugDepth ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-200 font-bold' : theme.isLight ? 'bg-white/70 border-stone-300 text-stone-700' : 'bg-zinc-950/70 border-zinc-800 text-zinc-300'
                        }`}
                      >
                        <span>Depth & Mask Debug View</span>
                        <span className="font-mono text-[10px]">{tier2.debugDepth ? 'ACTIVE' : 'OFF'}</span>
                      </button>
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold"><span>Depth Blur (DoF — UI & Sprites Protected)</span><span className="font-mono opacity-80">{Math.round((tier2.dofStrength / 0.45) * 100)}%</span></div>
                        <input type="range" min="0" max="0.45" step="0.045" value={tier2.dofStrength} onChange={(e) => applyTierPatch({ visualMode: 'tier2', hdr3d: true, dofStrength: parseFloat(e.target.value) })} className="w-full accent-cyan-400 cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold"><span>Focus Distance (Near 0% → Far 100%)</span><span className="font-mono opacity-80">{Math.round(tier2.focusDistance * 100)}%</span></div>
                        <input type="range" min="0" max="1" step="0.05" value={tier2.focusDistance} onChange={(e) => applyTierPatch({ visualMode: 'tier2', hdr3d: true, focusDistance: parseFloat(e.target.value) })} className="w-full accent-cyan-400 cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold"><span>Atmospheric Depth Fog</span><span className="font-mono opacity-80">{Math.round((tier2.fogStrength / 0.5) * 100)}%</span></div>
                        <input type="range" min="0" max="0.5" step="0.05" value={tier2.fogStrength} onChange={(e) => applyTierPatch({ visualMode: 'tier2', hdr3d: true, fogStrength: parseFloat(e.target.value) })} className="w-full accent-cyan-400 cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold"><span>Layered Parallax (D-Pad Shift)</span><span className="font-mono opacity-80">{Math.round((tier2.parallaxStrength / 0.025) * 100)}%</span></div>
                        <input type="range" min="0" max="0.025" step="0.0025" value={tier2.parallaxStrength} onChange={(e) => applyTierPatch({ visualMode: 'tier2', hdr3d: true, parallaxStrength: parseFloat(e.target.value) })} className="w-full accent-cyan-400 cursor-pointer" />
                      </div>
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-bold"><span>Normal-Map Directional Lighting</span><span className="font-mono opacity-80">{Math.round((tier2.lightStrength / 0.5) * 100)}%</span></div>
                        <input type="range" min="0" max="0.5" step="0.05" value={tier2.lightStrength} onChange={(e) => applyTierPatch({ visualMode: 'tier2', hdr3d: true, lightStrength: parseFloat(e.target.value) })} className="w-full accent-cyan-400 cursor-pointer" />
                      </div>
                    </div>
                  )}
                </div>

                {/* Tier 3: Full-Screen Octopath HD-2D Diorama Controls */}
                <div className={`p-3.5 rounded-2xl border space-y-3 ${theme.isLight ? 'bg-stone-200/60 border-stone-300' : 'bg-zinc-900/50 border-zinc-800'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Box className="w-4 h-4 text-amber-400 shrink-0" />
                      <span className={`text-xs font-bold truncate ${theme.isLight ? 'text-zinc-900' : 'text-zinc-100'}`}>HD-2D Octopath Diorama (Tier 3)</span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tier1.mode === 'tier3'}
                      onClick={() => {
                        const nextOn = tier1.mode !== 'tier3';
                        applyTierPatch({ visualMode: nextOn ? 'tier3' : 'tier1', hdr3d: true, useHd2dSliceFixture: false }, nextOn ? 'Enabled HD-2D Octopath Diorama' : 'Switched to Pixel Enhanced (Tier 1)');
                      }}
                      className={`px-2.5 py-1 rounded-lg border text-[10px] font-mono font-bold transition shrink-0 ${
                        tier1.mode === 'tier3' ? 'bg-amber-500/20 border-amber-500/50 text-amber-300' : theme.isLight ? 'bg-white border-stone-300 text-stone-700' : 'bg-zinc-950 border-zinc-800 text-zinc-400'
                      }`}
                    >
                      {tier1.mode === 'tier3' ? 'HD-2D: ACTIVE' : 'ENABLE HD-2D'}
                    </button>
                  </div>
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>3D Diorama Tilt Angle</span><span className="font-mono opacity-80">{Math.round(tier3.dioramaTilt)}°</span></div>
                      <input type="range" min="0" max="18" step="1" value={tier3.dioramaTilt} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, dioramaTilt: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>Miniature Tilt-Shift Blur (Center Sharp)</span><span className="font-mono opacity-80">{Math.round(tier3.dioramaDof * 100)}%</span></div>
                      <input type="range" min="0" max="1" step="0.05" value={tier3.dioramaDof} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, dioramaDof: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>Golden Sun & Shadow Contrast</span><span className="font-mono opacity-80">{Math.round((tier3.sunWarmth / 1.2) * 100)}%</span></div>
                      <input type="range" min="0" max="1.2" step="0.06" value={tier3.sunWarmth} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, sunWarmth: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>Luminous HD-2D Bloom</span><span className="font-mono opacity-80">{Math.round((tier3.octopathBloom / 0.6) * 100)}%</span></div>
                      <input type="range" min="0" max="0.6" step="0.03" value={tier3.octopathBloom} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, octopathBloom: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>Floating Light Motes / Spores</span><span className="font-mono opacity-80">{Math.round(tier3.particles * 100)}%</span></div>
                      <input type="range" min="0" max="1" step="0.05" value={tier3.particles} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, particles: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>Diorama Lens Vignette</span><span className="font-mono opacity-80">{Math.round((tier3.dioramaVignette / 0.65) * 100)}%</span></div>
                      <input type="range" min="0" max="0.65" step="0.0325" value={tier3.dioramaVignette} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, dioramaVignette: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                    <div>
                      <div className="flex items-center justify-between text-[11px] font-bold"><span>3D Camera Sway (D-Pad)</span><span className="font-mono opacity-80">{Math.round(tier3.cameraSway * 100)}%</span></div>
                      <input type="range" min="0" max="1" step="0.05" value={tier3.cameraSway} onChange={(e) => applyTierPatch({ visualMode: 'tier3', hdr3d: true, useHd2dSliceFixture: false, cameraSway: parseFloat(e.target.value) })} className="w-full accent-amber-400 cursor-pointer" />
                    </div>
                  </div>
                </div>
              </div>

              {/* Section: COLOR ACCURACY & CONTRAST (SINGLE-PASS LINEAR) */}
              <div className="space-y-2.5">
                <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  <span>Color Profile (Enhanced Modes)</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {COLOR_PROFILES.map((prof) => {
                    const isSelected = tier1.colorProfile === prof.id;
                    return (
                      <button
                        key={prof.id}
                        onClick={() => {
                          if (updateShaderPatch) {
                            updateShaderPatch(
                              {
                                visualMode: ensureEnhancedMode(),
                                hdr3d: true,
                                colorProfile: prof.id,
                                colorCorrection: prof.id !== 'off',
                              },
                              `Color Profile: ${prof.name}`,
                              targetGameId
                            );
                          } else if (setColorProfile) {
                            setColorProfile(prof.id);
                          } else {
                            toggleShader('colorCorrection');
                          }
                        }}
                        className={`text-left p-3 rounded-2xl border transition flex items-start justify-between gap-2 ${
                          isSelected
                            ? theme.isLight
                              ? 'bg-amber-500/15 border-amber-500/60 text-zinc-900 shadow-sm'
                              : 'bg-amber-500/15 border-amber-500/50 text-white shadow-md'
                            : theme.isLight
                              ? 'bg-stone-200/80 border-stone-300 text-zinc-700 hover:bg-stone-200'
                              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:bg-zinc-900'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className={`text-xs font-bold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>{prof.name}</span>
                            {prof.id === 'vivid' && (
                              <span className={`text-[9px] font-mono px-1.5 py-0.2 rounded uppercase font-bold border ${
                                theme.isLight
                                  ? 'bg-amber-500/20 text-amber-900 border-amber-600/30'
                                  : 'bg-zinc-800 text-amber-300 border-white/5'
                              }`}>
                                {prof.badge}
                              </span>
                            )}
                          </div>
                          <p className={`text-xs leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                            {prof.desc}
                          </p>
                        </div>
                        {isSelected && (
                          <div className="mt-0.5 w-5 h-5 rounded-md flex items-center justify-center bg-amber-400 text-zinc-950 shrink-0">
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

                </>
              )}

              {/* Section 1: CRT & LCD SHADER FILTER */}
              <div className="space-y-2.5">
                <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                  <Tv className={`w-4 h-4 ${theme.accentText}`} />
                  <span>CRT & LCD Shader Filters</span>
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {[
                    {
                      key: 'edgeToEdge',
                      title: 'Edge-to-Edge Screen (No Bezel)',
                      desc: 'Remove bezel borders and expand screen flush edge-to-edge'
                    },
                    {
                      key: 'scanlines',
                      title: 'CRT Scanlines',
                      desc: 'Authentic horizontal phosphor scanline grilles'
                    },
                    {
                      key: 'gbGrid',
                      title: isNds ? 'DS LCD Grid Lines' : 'Game Boy LCD Grid Lines',
                      desc: 'Dot-matrix pixel grid overlay (combines with AMOLED black!)'
                    },
                    {
                      key: 'rgbBloom',
                      title: 'Post-RGB Phosphor Bloom',
                      desc: 'High-contrast halation glow & color boost'
                    },
                    {
                      key: 'bezelVignette',
                      title: 'Bezel Vignette Shadow',
                      desc: 'Subtle tube corner darkening around screen edges'
                    },
                    {
                      key: 'crtCurve',
                      title: 'CRT Curved Glass',
                      desc: 'Rounded Trinitron-style cabinet bezel corners'
                    }
                  ].filter((item) => {
                    if (isNds) return item.key !== 'rgbBloom' && item.key !== 'crtCurve';
                    if (item.key === 'gbGrid' && !isHandheldGb) return false;
                    return true;
                  }).map((item) => {
                    const checked = shaders[item.key];
                    return (
                      <button
                        key={item.key}
                        onClick={() => toggleShader(item.key)}
                        className={`text-left p-3 rounded-xl border transition flex items-start gap-3 ${theme.focusRing} ${
                          checked
                            ? theme.isLight
                              ? 'accent-surface text-zinc-900'
                              : 'accent-surface text-white'
                            : theme.isLight
                              ? 'bg-stone-200/80 border-stone-300 text-zinc-700 hover:bg-stone-200'
                              : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:bg-zinc-900'
                        }`}
                      >
                        <div
                          className={`mt-0.5 w-5 h-5 rounded-md flex items-center justify-center border shrink-0 ${
                            checked
                              ? 'accent-solid'
                              : theme.isLight
                                ? 'border-stone-400 bg-white'
                                : 'border-zinc-700 bg-zinc-950'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                        </div>
                        <div>
                          <div className={`text-xs font-bold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>{item.title}</div>
                          <div className={`text-xs leading-snug mt-0.5 ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                            {item.desc}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Renderer Diagnostics (in-game non-NDS WebGL only, measured locally) */}
              {!isNds && rendererDiagnostics && (
                <div className="space-y-2.5">
                  <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                    <Activity className={`w-4 h-4 ${theme.accentText}`} />
                    <span>Renderer Diagnostics</span>
                  </h3>
                  <div className={`p-3.5 rounded-2xl border font-mono text-[11px] space-y-1.5 ${
                    theme.isLight ? 'bg-stone-200/60 border-stone-300 text-zinc-800' : 'bg-zinc-900/50 border-zinc-800 text-zinc-300'
                  }`}>
                    {(() => {
                      const caps = rendererDiagnostics.capabilities || null;
                      const cfg = rendererDiagnostics.config || null;
                      const fmtSize = (s?: number[] | null) =>
                        Array.isArray(s) && s.length === 2 ? `${s[0]}×${s[1]}` : '—';
                      const rows: [string, string][] = [
                        [
                          'WebGL',
                          caps ? `${caps.webglVersion === 2 ? '2' : caps.webglVersion === 1 ? '1 (fallback)' : 'unavailable'}` : '—',
                        ],
                        ['GPU', caps?.renderer ? caps.renderer.slice(0, 42) : 'unknown'],
                        [
                          'Active mode',
                          `${rendererDiagnostics.effectiveMode || '—'}${
                            rendererDiagnostics.hd2dSceneLabel ? ` (${rendererDiagnostics.hd2dSceneLabel})` : ''
                          }`,
                        ],
                        [
                          'Quality',
                          `${cfg?.rendererQuality || '—'} · effective: ${caps?.qualityPreset || '—'}`,
                        ],
                        ['FPS', rendererDiagnostics.measuredFps != null ? String(rendererDiagnostics.measuredFps) : '—'],
                        ['Source frame', fmtSize(rendererDiagnostics.sourceSize)],
                        ['Bloom FBO', fmtSize(rendererDiagnostics.fboSize)],
                        ['DoF FBO', fmtSize(rendererDiagnostics.dofFboSize)],
                        ['Scene FBO', fmtSize(rendererDiagnostics.sceneFboSize)],
                        [
                          'Shadow map',
                          rendererDiagnostics.shadowMapSize ? `${rendererDiagnostics.shadowMapSize}px` : 'off',
                        ],
                        [
                          'Fallback reason',
                          caps?.fallbackReason ||
                            rendererDiagnostics.tier2FallbackReason ||
                            rendererDiagnostics.tier3FallbackReason ||
                            'none',
                        ],
                      ];
                      return rows.map(([k, v]) => (
                        <div key={k} className="flex items-baseline justify-between gap-3">
                          <span className="opacity-60 shrink-0">{k}</span>
                          <span className="text-right break-all">{v}</span>
                        </div>
                      ));
                    })()}
                  </div>
                  <p className={`text-[10px] leading-snug ${theme.isLight ? 'text-stone-500' : 'text-zinc-500'}`}>
                    Measured locally on this device. Nothing is uploaded or shared.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* PANEL 2: CONTROLS & HAPTIC */}
          {activePanel === 'controls' && (
            <div className="space-y-6">
              {/* Motion Preferences */}
              <div className="space-y-2.5">
                <h3 className={`text-xs font-bold flex items-center gap-1.5 ${theme.isLight ? 'text-[#575654]' : 'text-[#8e8e93]'}`}>
                  <Move className={`w-4 h-4 ${theme.accentText}`} />
                  <span>Motion & Animation</span>
                </h3>
                <button
                  type="button"
                  role="switch"
                  aria-checked={reduceMotion}
                  onClick={() => setReduceMotion(!reduceMotion)}
                  className={`w-full text-left p-4 rounded-xl border transition cursor-pointer flex items-center justify-between gap-3 tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                    reduceMotion
                      ? theme.isLight
                        ? 'accent-surface text-zinc-900'
                        : 'accent-surface text-white'
                      : theme.isLight
                        ? 'bg-stone-200/80 border-stone-300 text-zinc-800 hover:bg-stone-200'
                        : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className={`w-2.5 h-2.5 rounded-full ${reduceMotion ? 'accent-dot' : theme.isLight ? 'bg-stone-400' : 'bg-zinc-600'}`} />
                      <span className={`text-sm font-bold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>Reduce Motion</span>
                    </div>
                    <p className={`text-xs leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                      Disable continuous animations (hero pan, backdrop drift) and shorten transitions.
                    </p>
                  </div>

                  <div
                    className={`shrink-0 w-12 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                      reduceMotion
                        ? 'justify-end'
                        : theme.isLight
                          ? 'bg-stone-300 border border-stone-400 justify-start'
                          : 'bg-zinc-800 border border-zinc-700 justify-start'
                    }`}
                    style={{ backgroundColor: reduceMotion ? theme.hex : undefined }}
                  >
                    <div className="w-5 h-5 rounded-full bg-white shadow-md" />
                  </div>
                </button>
              </div>

              {/* Controls & Haptic Feedback Toggle Card */}
              <button
                type="button"
                role="switch"
                aria-checked={Boolean(hapticsEnabled)}
                onClick={() => {
                  const next = !hapticsEnabled;
                  setHapticsEnabled?.(next);
                  haptics.setEnabled(next);
                }}
                className={`w-full text-left p-4 rounded-2xl border transition cursor-pointer flex items-center justify-between gap-3 tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                  hapticsEnabled
                    ? theme.isLight
                      ? 'accent-surface text-zinc-900'
                      : 'accent-surface text-white'
                    : theme.isLight
                      ? 'bg-stone-200/80 border-stone-300 text-zinc-800 hover:bg-stone-200'
                      : 'bg-zinc-900/70 border-zinc-800 text-zinc-300 hover:bg-zinc-900'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Vibrate className={`w-4 h-4 ${hapticsEnabled ? theme.accentText : theme.isLight ? 'text-stone-500' : 'text-zinc-500'}`} />
                    <span className={`text-sm font-extrabold ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>Haptic Vibration</span>
                  </div>
                  <p className={`text-xs leading-snug ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                    Tactile vibration feedback on on-screen button presses.
                  </p>
                </div>

                <div
                  className={`shrink-0 w-12 h-6 rounded-full transition-colors p-0.5 flex items-center ${
                    hapticsEnabled
                      ? 'accent-solid justify-end'
                      : theme.isLight
                        ? 'bg-stone-300 border border-stone-400 justify-start'
                        : 'bg-zinc-800 border border-zinc-700 justify-start'
                  }`}
                >
                  <div className="w-5 h-5 rounded-full bg-white shadow-md" />
                </div>
              </button>

              {/* Gamepad & Keyboard Integration Card */}
              <div className={`p-4 rounded-2xl border space-y-2 ${
                theme.isLight ? 'border-stone-300 bg-stone-200/80' : 'border-zinc-800 bg-zinc-900/50'
              }`}>
                <div className={`flex items-center gap-2 font-extrabold text-xs ${theme.isLight ? 'text-zinc-900' : 'text-white'}`}>
                  <Gamepad2 className={`w-4 h-4 ${theme.accentText}`} />
                  <span>Physical Gamepad Support</span>
                </div>
                <p className={`text-xs leading-relaxed ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                  Bluetooth & USB controllers connect automatically via HTML5 Gamepad API with zero battery overhead.
                </p>
                <div className={`text-[11px] font-mono pt-1 ${theme.isLight ? 'text-stone-600' : 'text-zinc-500'}`}>
                  Quick Save: <span className={`font-bold ${theme.isLight ? 'text-amber-700' : 'text-amber-300'}`}>Shift + F1</span> • Quick Load: <span className={`font-bold ${theme.isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>F3</span>
                </div>
              </div>

              {onOpenControls && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenControls();
                  }}
                  className={`w-full flex items-center justify-between p-3.5 rounded-2xl border text-xs font-bold transition active:scale-[0.98] tactile-btn focus-visible:outline-none ${theme.focusRing} ${
                    theme.isLight
                      ? 'bg-stone-200/80 hover:bg-stone-200 border-stone-300 text-zinc-900'
                      : 'bg-zinc-900/80 hover:bg-zinc-900 border-zinc-800 text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <div className={`w-7 h-7 rounded-lg accent-surface border flex items-center justify-center ${theme.accentText}`}>
                      <Gamepad2 className="w-4 h-4" />
                    </div>
                    <span>Open Full Keyboard & Gamepad Guide</span>
                  </div>
                  <ChevronRight className={`w-4 h-4 ${theme.isLight ? 'text-stone-500' : 'text-zinc-500'}`} />
                </button>
              )}
            </div>
          )}

          {/* Check for Updates + Support / Buy Me a Coffee Footer Banners (Main Menu only) */}
          {activePanel === 'menu' && (
            <>
              {onCheckForUpdates && (
                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={checkingUpdate}
                    onClick={() => {
                      haptics.selection();
                      onCheckForUpdates();
                    }}
                    className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 tactile-btn transition ${
                      availableUpdate
                        ? 'accent-surface'
                        : theme.isLight
                          ? 'bg-stone-200/80 hover:bg-stone-200 border-stone-300 text-zinc-900'
                          : 'bg-zinc-900/70 hover:bg-zinc-900 border-zinc-800 text-zinc-200'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 accent-surface ${theme.accentText}`}>
                        <RefreshCw className={`w-4 h-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
                      </div>
                      <div className="text-left">
                        <div className={`text-xs font-extrabold ${theme.isLight ? 'text-[#121214]' : 'text-white'}`}>
                          {checkingUpdate
                            ? 'Checking for Updates...'
                            : availableUpdate
                              ? `Update ${availableUpdate.tag} Available`
                              : 'Check for Updates'}
                        </div>
                        <div className={`text-[11px] ${theme.isLight ? 'text-stone-600' : 'text-zinc-400'}`}>
                          {availableUpdate
                            ? 'Tap below to view release, or tap to re-check'
                            : appVersion
                              ? `Installed: v${appVersion}`
                              : 'Tap to check for updates'}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${theme.isLight ? 'text-stone-500' : 'text-zinc-500'}`} />
                  </button>
                  {availableUpdate && (
                    <a
                      href={availableUpdate.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={`w-full px-3.5 py-2.5 rounded-xl border flex items-center justify-between text-xs font-bold transition accent-surface ${theme.accentText}`}
                    >
                      <span>Download {availableUpdate.tag} Release</span>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </a>
                  )}
                </div>
              )}

              <a
              href="https://buymeacoffee.com/kurixutian"
              target="_blank"
              rel="noopener noreferrer"
              className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 tactile-btn transition ${
                theme.isLight
                  ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-500/40 text-amber-800'
                  : 'bg-amber-500/10 hover:bg-amber-500/20 border-amber-500/30 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                <div
                  className={`w-8 h-8 rounded-xl border flex items-center justify-center shrink-0 ${
                    theme.isLight
                      ? 'bg-amber-400/25 border-amber-400/50 text-amber-700'
                      : 'bg-amber-400/20 border-amber-400/40 text-amber-300'
                  }`}
                >
                  <Coffee className="w-4 h-4" />
                </div>
                <div>
                  <div className={`text-xs font-extrabold ${theme.isLight ? 'text-[#121214]' : 'text-white'}`}>Enjoying Retro Station?</div>
                  <div className={`text-[11px] ${theme.isLight ? 'text-amber-700/90' : 'text-amber-300/90'}`}>Buy me a coffee to support development</div>
                </div>
              </div>
              <ChevronRight className={`w-4 h-4 shrink-0 ${theme.isLight ? 'text-amber-600' : 'text-amber-300'}`} />
            </a>
            </>
          )}
        </div>
    </ModalShell>
  );
};
