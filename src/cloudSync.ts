// ============================================================================
// RETROSTATION CLOUD SYNC ENGINE (GOOGLE DRIVE APPDATA + OFFLINE-FIRST)
// ----------------------------------------------------------------------------
// Architecture:
//   - Zero server cost ($0.00 forever): saves are stored directly in each
//     player's own Google Drive hidden `appDataFolder` via OAuth 2.0.
//   - One JSON file per item (`rs_v2_<encodeURIComponent(key)>.json`) with
//     lossless bijective key encoding (fixes the old `__` gameId corruption).
//   - All binary payloads (save states `Uint8Array`, SRAM `.srm`, RTC clocks)
//     are serialized as base64 inside valid JSON and restored to exact
//     `Uint8Array` instances on pull (fixes the old JSON.stringify Uint8Array
//     and binary `.srm` corruption bugs).
//   - ROM binaries sync optionally via resumable raw binary upload when
//     enabled per device (disabled only when the user opts out).
//   - Access tokens are cached with their expiry timestamp so page reloads
//     within the hour stay connected; expired sessions surface `needs_reauth`
//     cleanly and reconnect in one tap.
//   - Tombstones propagate deletions across devices and actually remove stale
//     files from Drive.
// ============================================================================

import { gzipSync, gunzipSync } from 'fflate';
import { idbGet, idbPut, idbDelete, idbGetAllKeys } from './services/storage/idb';
import {
  base64ToUint8Array as base64ToUint8,
  uint8ArrayToBase64 as uint8ToBase64,
  normalizeBinaryData,
} from './services/storage/binary';
import { isDsv, dsvToRawSrm } from './services/emulator/ndsSaveFormat';
import {
  TOMBSTONES_DRIVE_FILENAME,
  DEMO_GAME_IDS,
  isRomKey,
  romLocalIdbKey,
  isSyncableKey,
  keyToDriveFilename,
  driveFilenameToKey,
  DriveFileEntry,
  UploadedFileInfo,
  DriveUnauthorizedError,
  listAppDataFiles as rawListAppDataFiles,
  downloadDriveJson as rawDownloadDriveJson,
  downloadDriveBlob as rawDownloadDriveBlob,
  uploadDriveBinary as rawUploadDriveBinary,
  uploadDriveJson as rawUploadDriveJson,
  deleteDriveFile as rawDeleteDriveFile,
} from './services/cloud/driveApi';
import {
  SETTINGS_SYNC_KEY,
  collectSettingsSnapshot,
  applySettingsSnapshot,
  applySettingsSnapshotDetailed,
  isRomSyncEnabled,
  setRomSyncEnabledStorage,
  findLocalGame,
  blobSizeOf,
} from './services/cloud/settingsSync';

export {
  SETTINGS_SYNC_KEY,
  applySettingsSnapshot,
  isRomSyncEnabled,
  romLocalIdbKey,
  isSyncableKey,
  keyToDriveFilename,
  driveFilenameToKey,
};

declare global {
  interface Window {
    google?: any;
  }
}

export type CloudSyncStatus =
  | 'unlinked'
  | 'idle'
  | 'syncing'
  | 'needs_reauth'
  | 'offline'
  | 'error';

export interface GoogleUserProfile {
  email: string;
  name?: string;
  picture?: string;
}

export interface SyncStatusInfo {
  status: CloudSyncStatus;
  details: string;
  lastSyncTime: string | null;
  syncCode: string | null;
  user: GoogleUserProfile | null;
}

export interface SyncReport {
  at: number;
  success: boolean;
  pulled: number;
  pushed: number;
  skipped: { key: string; size: number; reason: string }[];
  errors: { key?: string; message: string }[];
  revision: number;
}

const EMPTY_SYNC_REPORT: SyncReport = {
  at: 0,
  success: false,
  pulled: 0,
  pushed: 0,
  skipped: [],
  errors: [],
  revision: 0,
};

// Storage Keys
const CLIENT_ID_STORAGE_KEY = 'retro_google_client_id';
const USER_PROFILE_STORAGE_KEY = 'retro_google_user';
const TOKEN_STORAGE_KEY = 'retro_google_token';
const LAST_SYNC_TIME_KEY = 'retro_last_sync_time';
const SYNC_META_KEY = 'retro_sync_meta';
const DELETED_GAMES_KEY = 'retro_deleted_games';

// Per-item size caps (visible in the sync report; no silent skips)
const CAP_STATE_BYTES = 25 * 1024 * 1024; // 25 MB state payload (covers uncompressed 19.2 MB melonDS states)
const CAP_SRAM_BYTES = 5 * 1024 * 1024;   // 5 MB SRAM/RTC bytes
const CAP_COVER_BYTES = 1024 * 1024;      // 1 MB cover data URL
const CAP_ROM_BYTES = 600 * 1024 * 1024;  // 600 MB per ROM binary (covers 512 MB NDS ROMs)
const MAX_CONCURRENT_PULLS = 4;

export function setRomSyncEnabled(enabled: boolean): void {
  setRomSyncEnabledStorage(enabled);
  if (enabled) {
    markAllRomsForUpload();
  }
  markLocalSaveModified(SETTINGS_SYNC_KEY).catch(() => {});
  triggerDebouncedCloudSync(enabled ? 2500 : 500);
}

/** Queue every library ROM currently on this device for upload. */
function markAllRomsForUpload(): string[] {
  const out: string[] = [];
  if (!isRomSyncEnabled()) return out;
  try {
    const raw = localStorage.getItem('retro_games');
    const list: any[] = raw ? JSON.parse(raw) || [] : [];
    const ids = new Set(
      (Array.isArray(list) ? list : [])
        .filter((g) => g && g.id && g.real && !DEMO_GAME_IDS.has(String(g.id)))
        .map((g) => String(g.id))
    );
    for (const id of ids) {
      markLocalSaveModified(`rom:${id}`).catch(() => {});
      out.push(`rom:${id}`);
    }
  } catch (e) {}
  return out;
}

const DEFAULT_GOOGLE_CLIENT_ID =
  '812701015700-srefneer1disk609pa2s4pqj7s2c8ln0.apps.googleusercontent.com';

// ============================================================================
// GOOGLE OAUTH 2.0 & USER PROFILE MANAGEMENT
// ============================================================================

function getGoogleClientId(): string {
  try {
    const custom = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (custom && custom.trim()) return custom.trim();
    return (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID;
  } catch (e) {
    return DEFAULT_GOOGLE_CLIENT_ID;
  }
}

export function setGoogleClientId(id: string | null): void {
  try {
    const clean = (id || '').trim();
    if (!clean || clean === DEFAULT_GOOGLE_CLIENT_ID) {
      localStorage.removeItem(CLIENT_ID_STORAGE_KEY);
    } else {
      localStorage.setItem(CLIENT_ID_STORAGE_KEY, clean);
    }
    tokenClient = null;
  } catch (e) {}
}

export function getCustomGoogleClientId(): string | null {
  try {
    return localStorage.getItem(CLIENT_ID_STORAGE_KEY);
  } catch (e) {
    return null;
  }
}

export function getCachedUserProfile(): GoogleUserProfile | null {
  try {
    const raw = localStorage.getItem(USER_PROFILE_STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function setCachedUserProfile(profile: GoogleUserProfile | null): void {
  try {
    if (profile) {
      localStorage.setItem(USER_PROFILE_STORAGE_KEY, JSON.stringify(profile));
    } else {
      localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
    }
  } catch (e) {}
}

interface StoredToken {
  accessToken: string;
  expiresAt: number;
  refreshToken?: string;
}

function loadStoredToken(): StoredToken | null {
  try {
    const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredToken;
    if (parsed?.accessToken && parsed?.expiresAt && Date.now() < parsed.expiresAt - 60_000) {
      return parsed;
    }
    if (!parsed?.refreshToken) {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch (e) {}
  return null;
}

function saveStoredToken(accessToken: string | null, expiresAt = 0, refreshToken?: string): void {
  try {
    if (accessToken && expiresAt > Date.now()) {
      localStorage.setItem(TOKEN_STORAGE_KEY, JSON.stringify({ accessToken, expiresAt, refreshToken }));
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch (e) {}
}

const initialToken = loadStoredToken();
let inMemoryAccessToken: string | null = initialToken?.accessToken || null;
let tokenExpiresAt: number = initialToken?.expiresAt || 0;
let tokenClient: any = null;

export function hasValidToken(): boolean {
  if (inMemoryAccessToken && Date.now() < tokenExpiresAt - 60_000) {
    return true;
  }
  const stored = loadStoredToken();
  if (stored) {
    inMemoryAccessToken = stored.accessToken;
    tokenExpiresAt = stored.expiresAt;
    return true;
  }
  // In Capacitor native, a refresh token counts as "valid" because we can refresh silently
  if (isCapacitorNative()) {
    try {
      const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed?.refreshToken) return true;
    } catch (e) {}
  }
  return false;
}

// Compatibility helper used by App.tsx / SettingsModal.tsx to check if cloud sync is linked
export function getSyncCode(): string | null {
  const user = getCachedUserProfile();
  if (user?.email) return user.email;
  if (hasValidToken()) return 'google-drive';
  return null;
}

// Dynamically load Google Identity Services script
let gisLoadingPromise: Promise<boolean> | null = null;
export async function loadGisScript(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (window.google?.accounts?.oauth2) return true;
  if (gisLoadingPromise) return gisLoadingPromise;

  gisLoadingPromise = new Promise<boolean>((resolve) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      gisLoadingPromise = null;
      resolve(false);
      return;
    }
    const existing = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      if (window.google?.accounts?.oauth2) {
        resolve(true);
        return;
      }
      let done = false;
      const finish = (ok: boolean) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (!ok) gisLoadingPromise = null;
        resolve(ok);
      };
      const timer = setTimeout(() => finish(Boolean(window.google?.accounts?.oauth2)), 15_000);
      existing.addEventListener('load', () => finish(true), { once: true });
      existing.addEventListener('error', () => finish(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(true);
    script.onerror = () => {
      console.warn('[CloudSync] GIS script failed to load.');
      gisLoadingPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gisLoadingPromise;
}

// ============================================================================
// CAPACITOR NATIVE OAUTH (Chrome Custom Tab + PKCE)
// ============================================================================

const PKCE_VERIFIER_KEY = 'retro_pkce_verifier';
const OAUTH_STATE_KEY = 'retro_oauth_state';
// Custom scheme redirect URI for Capacitor Browser plugin (matches AndroidManifest intent filter)
const REDIRECT_URI = 'com.retrostation.app:/oauth2redirect';

async function getNativeRedirectUri(): Promise<string> {
  const envRedirect = (import.meta as any).env?.VITE_GOOGLE_REDIRECT_URI;
  if (envRedirect && String(envRedirect).trim()) return String(envRedirect).trim();
  if (isCapacitorNative()) {
    try {
      const { App } = await import('@capacitor/app');
      const info = await App.getInfo();
      if (info?.id) return `${info.id}:/oauth2redirect`;
    } catch {}
  }
  return REDIRECT_URI;
}

function isCapacitorNative(): boolean {
  return typeof window !== 'undefined' && (window as any).Capacitor?.isNativePlatform?.() === true;
}

// Platform-specific Google Client ID
// Web/PWA: uses the configured web client ID (from localStorage or VITE_GOOGLE_CLIENT_ID)
// Android (Capacitor): uses a separate Android-type OAuth client ID
// Create one at: https://console.cloud.google.com/apis/credentials → OAuth client ID → Android
// Package: com.retrostation.app, SHA-1: from debug.keystore
const ANDROID_CLIENT_ID = '812701015700-q01748676a4kl199qnp2uuo6u8um05u2.apps.googleusercontent.com';

function getPlatformClientId(): string {
  if (isCapacitorNative()) {
    try {
      const custom = localStorage.getItem(CLIENT_ID_STORAGE_KEY);
      if (custom && custom.trim()) return custom.trim();
    } catch {}
    const envAndroid = (import.meta as any).env?.VITE_GOOGLE_ANDROID_CLIENT_ID;
    if (envAndroid && String(envAndroid).trim()) return String(envAndroid).trim();
    return ANDROID_CLIENT_ID || getGoogleClientId();
  }
  return getGoogleClientId();
}

function base64URLEncode(buf: ArrayBuffer): string {
  return btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=/g, '');
}

async function generatePKCEPair(): Promise<{ verifier: string; challenge: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const verifier = base64URLEncode(bytes.buffer);
  const challengeBuf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64URLEncode(challengeBuf);
  return { verifier, challenge };
}

export function parseOAuthRedirectUrl(
  url: string,
  expectedState?: string | null,
  redirectUri = REDIRECT_URI
): { code: string } | { error: string } | null {
  if (!url || !url.startsWith(redirectUri)) return null;
  const parsed = new URL(url);
  const oauthError = parsed.searchParams.get('error');
  if (oauthError) {
    const desc = parsed.searchParams.get('error_description') || oauthError;
    return { error: `Google sign-in failed: ${desc}` };
  }
  if (expectedState) {
    const returnedState = parsed.searchParams.get('state');
    if (!returnedState || returnedState !== expectedState) {
      return { error: 'OAuth state mismatch — please try signing in again' };
    }
  }
  const code = parsed.searchParams.get('code');
  if (!code) return { error: 'OAuth canceled or no code returned' };
  return { code };
}

async function waitForOAuthRedirect(authUrl: string, expectedState?: string, redirectUri = REDIRECT_URI): Promise<string> {
  const { Browser } = await import('@capacitor/browser');
  const { App } = await import('@capacitor/app');

  return new Promise<string>(async (resolve, reject) => {
    let settled = false;
    let cancelTimer: ReturnType<typeof setTimeout> | null = null;
    let urlHandle: { remove: () => Promise<void> } | null = null;
    let finishedHandle: { remove: () => Promise<void> } | null = null;

    const cleanup = () => {
      if (cancelTimer) {
        clearTimeout(cancelTimer);
        cancelTimer = null;
      }
      urlHandle?.remove().catch(() => {});
      finishedHandle?.remove().catch(() => {});
    };

    const finishResolve = (code: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(code);
    };

    const finishReject = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    try {
      urlHandle = await App.addListener('appUrlOpen', ({ url }) => {
        try {
          const stateToCheck =
            expectedState ??
            (() => {
              try {
                return sessionStorage.getItem(OAUTH_STATE_KEY) || localStorage.getItem(OAUTH_STATE_KEY);
              } catch {
                return null;
              }
            })();
          const parsed = parseOAuthRedirectUrl(url, stateToCheck, redirectUri);
          if (!parsed) return;
          Browser.close().catch(() => {});
          if ('error' in parsed) {
            finishReject(new Error(parsed.error));
            return;
          }
          finishResolve(parsed.code);
        } catch (e: any) {
          finishReject(new Error(e?.message || 'Invalid OAuth redirect URL'));
        }
      });

      finishedHandle = await Browser.addListener('browserFinished', () => {
        // Give appUrlOpen a brief grace period in case Custom Tab closes just before onNewIntent fires
        if (settled || cancelTimer) return;
        cancelTimer = setTimeout(() => {
          finishReject(new Error('Google sign-in was cancelled'));
        }, 750);
      });

      await Browser.open({ url: authUrl, presentationStyle: 'fullscreen' });
    } catch (err: any) {
      finishReject(new Error(err?.message || 'Could not open Google sign-in'));
    }
  });
}

async function getAccessTokenNative(): Promise<string> {
  const clientId = getPlatformClientId();
  if (!clientId) {
    setStatus('unlinked', 'Google Client ID not configured');
    throw new Error('Google Client ID not configured');
  }

  const { verifier, challenge } = await generatePKCEPair();
  const stateBytes = crypto.getRandomValues(new Uint8Array(16));
  const state = base64URLEncode(stateBytes.buffer);
  localStorage.setItem(PKCE_VERIFIER_KEY, verifier);
  try {
    localStorage.setItem(OAUTH_STATE_KEY, state);
  } catch {}
  try {
    sessionStorage.setItem(OAUTH_STATE_KEY, state);
  } catch {}

  const redirectUri = await getNativeRedirectUri();
  const scope = 'openid email profile https://www.googleapis.com/auth/drive.appdata';
  const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
    `client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent(scope)}` +
    `&access_type=offline` +
    `&prompt=consent` +
    `&state=${encodeURIComponent(state)}` +
    `&code_challenge=${challenge}` +
    `&code_challenge_method=S256`;

  let code: string;
  try {
    code = await waitForOAuthRedirect(authUrl, state, redirectUri);
  } finally {
    try {
      localStorage.removeItem(OAUTH_STATE_KEY);
    } catch {}
    try {
      sessionStorage.removeItem(OAUTH_STATE_KEY);
    } catch {}
  }

  const verifierStored = localStorage.getItem(PKCE_VERIFIER_KEY) || verifier;
  localStorage.removeItem(PKCE_VERIFIER_KEY);

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: clientId,
      redirect_uri: redirectUri,
      grant_type: 'authorization_code',
      code_verifier: verifierStored,
    }),
  });
  const tokens = await tokenRes.json();
  if (!tokens.access_token) throw new Error('Token exchange failed: ' + (tokens.error_description || tokens.error || JSON.stringify(tokens)));

  const expiresInSec = Number(tokens.expires_in) || 3599;
  const expiry = Date.now() + (expiresInSec - 60) * 1000;
  saveStoredToken(tokens.access_token, expiry, tokens.refresh_token);
  if (!getCachedUserProfile()) {
    setCachedUserProfile({ email: 'Google Drive User', name: 'Player' });
  }
  await fetchUserProfile(tokens.access_token);

  return tokens.access_token;
}

async function refreshAccessTokenNative(): Promise<string> {
  const stored = JSON.parse(localStorage.getItem(TOKEN_STORAGE_KEY) || '{}') as Partial<StoredToken>;
  if (!stored.refreshToken) throw new Error('No refresh token');

  const clientId = getPlatformClientId();
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      grant_type: 'refresh_token',
      refresh_token: stored.refreshToken,
    }),
  });
  const data = await res.json();
  if (!data.access_token) throw new Error(data.error_description || data.error || 'Refresh failed');

  const expiresInSec = Number(data.expires_in) || 3599;
  saveStoredToken(
    data.access_token,
    Date.now() + (expiresInSec - 60) * 1000,
    data.refresh_token || stored.refreshToken
  );
  tokenExpiresAt = loadStoredToken()?.expiresAt || Date.now() + 3500_000;
  return data.access_token;
}

async function revokeAccessNative(): Promise<void> {
  const stored = JSON.parse(localStorage.getItem(TOKEN_STORAGE_KEY) || '{}') as Partial<StoredToken>;
  const token = stored.accessToken || stored.refreshToken;
  if (token) {
    await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(() => {});
  }
  localStorage.removeItem(TOKEN_STORAGE_KEY);
  localStorage.removeItem(USER_PROFILE_STORAGE_KEY);
}

async function fetchUserProfile(token: string): Promise<GoogleUserProfile | null> {
  try {
    const res = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      const profile: GoogleUserProfile = {
        email: data.email || 'Google Drive Connected',
        name: data.name || data.given_name || 'Player',
        picture: data.picture || '',
      };
      setCachedUserProfile(profile);
      notifyStatusListeners();
      return profile;
    }
  } catch (e) {}
  return null;
}

async function initTokenClient(): Promise<any> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    setStatus('unlinked', 'Google Client ID not configured');
    return null;
  }

  const loaded = await loadGisScript();
  if (!loaded || !window.google?.accounts?.oauth2) {
    setStatus(
      typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error',
      'Google Identity Services unavailable'
    );
    return null;
  }

  try {
    tokenClient = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope:
        'https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
      callback: () => {},
    });
    return tokenClient;
  } catch (err: any) {
    console.error('[CloudSync] Failed to initialize token client:', err);
    setStatus('error', err?.message || 'Failed to initialize Google OAuth');
    return null;
  }
}

export async function ensureToken(interactive = false): Promise<string | null> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setStatus('offline', 'Offline (saves kept locally)');
    return null;
  }

  // Capacitor Native: use Chrome Custom Tab + PKCE flow
  if (isCapacitorNative()) {
    if (hasValidToken() && inMemoryAccessToken && Date.now() < tokenExpiresAt - 60_000) {
      return inMemoryAccessToken;
    }
    // Try refresh token if we have one
    if (hasValidToken()) {
      try {
        const newToken = await refreshAccessTokenNative();
        inMemoryAccessToken = newToken;
        return newToken;
      } catch (e) {
        console.warn('[CloudSync] Native refresh failed, will re-auth:', e);
        // Fall through to interactive sign-in
      }
    }
    if (!interactive) {
      if (getCachedUserProfile()) {
        setStatus('needs_reauth', 'Session expired — tap Reconnect or Sync Now');
      } else {
        setStatus('unlinked', 'Not signed in');
      }
      return null;
    }
    try {
      const token = await getAccessTokenNative();
      inMemoryAccessToken = token;
      const stored = loadStoredToken();
      tokenExpiresAt = stored?.expiresAt || Date.now() + 3600_000;
      setStatus('idle', 'Connected to Google Drive');
      return token;
    } catch (err: any) {
      setStatus('error', err?.message || 'Native sign-in failed');
      return null;
    }
  }

  // Browser/PWA: existing GIS flow
  if (hasValidToken() && inMemoryAccessToken) {
    return inMemoryAccessToken;
  }

  // Never trigger popup in background when not interactive
  if (!interactive) {
    if (getCachedUserProfile()) {
      setStatus('needs_reauth', 'Session expired — tap Reconnect or Sync Now');
    } else {
      setStatus('unlinked', 'Not signed in');
    }
    return null;
  }

  if (!tokenClient) {
    await initTokenClient();
  }
  if (!tokenClient) return null;

  return new Promise<string | null>((resolve) => {
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      setStatus(getCachedUserProfile() ? 'needs_reauth' : 'unlinked', 'Google sign-in timed out');
      finish(null);
    }, 120_000);
    const finish = (token: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      resolve(token);
    };

    tokenClient.callback = async (resp: any) => {
      if (resp?.error) {
        if (
          resp.error === 'interaction_required' ||
          resp.error === 'consent_required' ||
          resp.error === 'access_denied'
        ) {
          setStatus('needs_reauth', 'Sign-in cancelled or requires approval');
        } else {
          setStatus('error', resp.error_description || resp.error);
        }
        finish(null);
        return;
      }

      if (resp?.access_token) {
        inMemoryAccessToken = resp.access_token;
        const expiresInSec = Number(resp.expires_in) || 3599;
        tokenExpiresAt = Date.now() + (expiresInSec - 60) * 1000;
        saveStoredToken(inMemoryAccessToken, tokenExpiresAt);
        if (!getCachedUserProfile()) {
          setCachedUserProfile({ email: 'Google Drive User', name: 'Player' });
        }
        await fetchUserProfile(resp.access_token);
        setStatus('idle', 'Connected to Google Drive');
        finish(resp.access_token);
      } else {
        finish(null);
      }
    };

    tokenClient.error_callback = (err: any) => {
      const msg = err?.message || err?.type || 'Sign-in window closed';
      setStatus(getCachedUserProfile() ? 'needs_reauth' : 'unlinked', msg);
      finish(null);
    };

    try {
      const cached = getCachedUserProfile();
      const reqOpts: Record<string, string> = { prompt: '' };
      if (cached?.email && cached.email.includes('@')) {
        reqOpts.hint = cached.email;
      }
      tokenClient.requestAccessToken(reqOpts);
    } catch (err: any) {
      setStatus('error', err?.message || 'Could not open Google sign-in');
      finish(null);
    }
  });
}

export async function signInWithGoogle(): Promise<boolean> {
  const token = await ensureToken(true);
  if (!token) return false;
  return true;
}

export async function signOutGoogle(): Promise<void> {
  const tok = inMemoryAccessToken;
  inMemoryAccessToken = null;
  tokenExpiresAt = 0;

  if (isCapacitorNative()) {
    await revokeAccessNative();
  } else if (tok && typeof window !== 'undefined' && window.google?.accounts?.oauth2?.revoke) {
    try {
      window.google.accounts.oauth2.revoke(tok, () => {});
    } catch (e) {}
  }

  saveStoredToken(null, 0);
  setCachedUserProfile(null);
  try {
    localStorage.removeItem(LAST_SYNC_TIME_KEY);
  } catch (e) {}
  setStatus('unlinked', 'Disconnected from Google Drive');
}

// ============================================================================
// TOMBSTONE MANAGEMENT
// ============================================================================

export function getDeletedGameIds(): string[] {
  try {
    const raw = localStorage.getItem(DELETED_GAMES_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

export function recordDeletedGame(gameId: string): void {
  try {
    const existing = new Set(getDeletedGameIds());
    existing.add(gameId);
    localStorage.setItem(DELETED_GAMES_KEY, JSON.stringify(Array.from(existing)));
    markLocalSaveModified(DELETED_GAMES_KEY);
    markLocalSaveModified('retro_games');
    markLocalSaveModified('library_games');
  } catch (e) {}
}

export function unrecordDeletedGame(gameId: string): void {
  try {
    const existing = new Set(getDeletedGameIds());
    if (existing.has(gameId)) {
      existing.delete(gameId);
      localStorage.setItem(DELETED_GAMES_KEY, JSON.stringify(Array.from(existing)));
      markLocalSaveModified(DELETED_GAMES_KEY);
    }
  } catch (e) {}
}

// ============================================================================
// STATUS STATE & LISTENERS
// ============================================================================

function getInitialStatus(): { status: CloudSyncStatus; details: string } {
  try {
    const user = getCachedUserProfile();
    const valid = hasValidToken();
    if (!user && !valid) return { status: 'unlinked', details: 'Not signed in to Google Drive' };
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      return { status: 'offline', details: 'Offline (saves kept locally)' };
    }
    if (!valid) {
      return { status: 'needs_reauth', details: 'Session expired — tap Sync Now to reconnect' };
    }
    const lastSync = localStorage.getItem(LAST_SYNC_TIME_KEY);
    return {
      status: 'idle',
      details: lastSync ? `Synced (${lastSync})` : 'Connected to Google Drive',
    };
  } catch (e) {
    return { status: 'unlinked', details: '' };
  }
}

const initStatus = getInitialStatus();
let currentStatus: CloudSyncStatus = initStatus.status;
let statusDetails = initStatus.details;
const statusListeners = new Set<(status: CloudSyncStatus, details: string) => void>();

function notifyStatusListeners() {
  statusListeners.forEach((fn) => {
    try {
      fn(currentStatus, statusDetails);
    } catch (e) {}
  });
}

export function getSyncStatus(): SyncStatusInfo {
  let lastSyncTime: string | null = null;
  try {
    lastSyncTime = localStorage.getItem(LAST_SYNC_TIME_KEY);
  } catch (e) {}
  return {
    status: currentStatus,
    details: statusDetails,
    lastSyncTime,
    syncCode: getSyncCode(),
    user: getCachedUserProfile(),
  };
}

export function subscribeSyncStatus(
  listener: (status: CloudSyncStatus, details: string) => void
): () => void {
  statusListeners.add(listener);
  listener(currentStatus, statusDetails);
  return () => statusListeners.delete(listener);
}

function setStatus(status: CloudSyncStatus, details = '') {
  currentStatus = status;
  statusDetails = details;
  notifyStatusListeners();
}

const dataUpdateListeners = new Set<(updatedKeys: string[]) => void>();

export function onDataUpdated(listener: (updatedKeys: string[]) => void): () => void {
  dataUpdateListeners.add(listener);
  return () => dataUpdateListeners.delete(listener);
}

function notifyDataUpdated(updatedKeys: string[]) {
  if (updatedKeys.length === 0) return;
  dataUpdateListeners.forEach((fn) => {
    try {
      fn(updatedKeys);
    } catch (e) {}
  });
}

let lastSyncReport: SyncReport = { ...EMPTY_SYNC_REPORT };
export function getSyncReport(): SyncReport {
  return lastSyncReport;
}

// ============================================================================
// KEY FILTERING, FILENAME ENCODING & BINARY HELPERS
// ============================================================================

const isStateLikeKey = (key: string) => key.startsWith('state:');
const isBinaryKey = (key: string) => key.startsWith('srm:') || key.startsWith('rtc:');
const isItemKey = (key: string) =>
  isStateLikeKey(key) || isBinaryKey(key) || key.startsWith('cover:') || isRomKey(key);

function gameIdFromItemKey(key: string): string | null {
  if (key.startsWith('state:')) {
    const parts = key.split(':');
    if (
      parts.length >= 4 &&
      (parts[parts.length - 2] === 'melonds' ||
        parts[parts.length - 2] === 'native-melondsds' ||
        parts[parts.length - 2] === 'wasm-desmume2015')
    ) {
      return parts.slice(1, parts.length - 2).join(':') || null;
    }
    return parts.length > 2 ? parts.slice(1, parts.length - 1).join(':') : parts[1] || null;
  }
  if (key.startsWith('srm:') || key.startsWith('rtc:') || key.startsWith('cover:')) {
    return key.slice(key.indexOf(':') + 1) || null;
  }
  if (isRomKey(key)) {
    return romLocalIdbKey(key);
  }
  return null;
}

export function mergeAndDeduplicateGames(
  localList: any[],
  remoteList: any[] = [],
  preferRemote = true
): any[] {
  const deletedSet = new Set(getDeletedGameIds());
  const result: any[] = [];

  const getKey = (g: any) => {
    const titleKey =
      g?.title && g?.core
        ? `${String(g.title).trim().toLowerCase()}::${String(g.core).toLowerCase()}`
        : null;
    const fileKey = g?.fileName ? String(g.fileName).trim().toLowerCase() : null;
    const idKey = g?.id ? String(g.id).trim().toLowerCase() : null;
    const crcKey = g?.crc32 ? String(g.crc32).trim().toLowerCase() : null;
    return { idKey, fileKey, titleKey, crcKey };
  };

  const findExistingIndex = (g: any): number => {
    if (!g) return -1;
    const gKeys = getKey(g);
    return result.findIndex((item) => {
      const itemKeys = getKey(item);
      if (gKeys.idKey && itemKeys.idKey && gKeys.idKey === itemKeys.idKey) return true;
      if (gKeys.fileKey && itemKeys.fileKey && gKeys.fileKey === itemKeys.fileKey) return true;
      if (gKeys.titleKey && itemKeys.titleKey && gKeys.titleKey === itemKeys.titleKey) return true;
      if (gKeys.crcKey && itemKeys.crcKey && gKeys.crcKey === itemKeys.crcKey) return true;
      return false;
    });
  };

  const primary = preferRemote ? remoteList : localList;
  const secondary = preferRemote ? localList : remoteList;

  if (Array.isArray(primary)) {
    for (const g of primary) {
      if (!g || !g.id || deletedSet.has(g.id)) continue;
      const idx = findExistingIndex(g);
      if (idx >= 0) {
        const aliases = Array.from(
          new Set([...(result[idx].aliasIds || []), ...(g.aliasIds || []), result[idx].id, g.id])
        );
        result[idx] = { ...result[idx], ...g, aliasIds: aliases };
      } else {
        result.push({ ...g });
      }
    }
  }

  if (Array.isArray(secondary)) {
    for (const g of secondary) {
      if (!g || !g.id || deletedSet.has(g.id)) continue;
      const idx = findExistingIndex(g);
      if (idx >= 0) {
        const aliases = Array.from(
          new Set([...(result[idx].aliasIds || []), ...(g.aliasIds || []), result[idx].id, g.id])
        );
        result[idx] = { ...result[idx], aliasIds: aliases };
      } else {
        result.push({ ...g });
      }
    }
  }

  return result.filter((g) => g && g.id && !deletedSet.has(g.id));
}

// ============================================================================
// LOCAL SYNC METADATA & SCHEDULING
// ============================================================================

interface SyncMeta {
  updatedAt: number;
  pendingUpload?: boolean;
  fileId?: string;
  deleted?: boolean;
  baseRemoteUpdatedAt?: number;
}

function getLocalMetaMap(): Record<string, SyncMeta> {
  try {
    return JSON.parse(localStorage.getItem(SYNC_META_KEY) || '{}');
  } catch (e) {
    return {};
  }
}

function saveLocalMetaMap(map: Record<string, SyncMeta>) {
  try {
    localStorage.setItem(SYNC_META_KEY, JSON.stringify(map));
  } catch (e) {}
}

export function recordDeletedItem(key: string): void {
  if (!key || !isSyncableKey(key)) return;
  const map = getLocalMetaMap();
  map[key] = {
    updatedAt: Date.now(),
    pendingUpload: true,
    deleted: true,
    fileId: map[key]?.fileId,
    baseRemoteUpdatedAt: map[key]?.baseRemoteUpdatedAt,
  };
  saveLocalMetaMap(map);
  const isUrgentSave = key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:');
  triggerDebouncedCloudSync(isUrgentSave ? 2500 : 8000, isUrgentSave);
}

export async function markLocalSaveModified(key: string): Promise<void> {
  if (key.startsWith('autosave:')) return;
  if (key.startsWith('rom:')) {
    // ROM binaries only sync when the user opted in (they can be large)
    if (!isRomSyncEnabled()) return;
  } else if (key.startsWith('rom_')) return;
  const map = getLocalMetaMap();
  map[key] = {
    ...map[key],
    updatedAt: Date.now(),
    pendingUpload: true,
    deleted: false,
  };
  saveLocalMetaMap(map);
  // Save states and battery saves sync quickly (2.5s) even while in-game
  const isUrgentSave = key.startsWith('state:') || key.startsWith('srm:') || key.startsWith('rtc:');
  triggerDebouncedCloudSync(isUrgentSave ? 2500 : 8000, isUrgentSave);
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let gameplayActive = false;
let deferredSyncPending = false;

export function setGameplayActive(active: boolean): void {
  gameplayActive = active;
  if (!active && deferredSyncPending) {
    deferredSyncPending = false;
    if (hasValidToken() && typeof navigator !== 'undefined' && navigator.onLine) {
      triggerDebouncedCloudSync(2000, true);
    }
  }
}

function triggerDebouncedCloudSync(delayMs = 8000, allowDuringGameplay = false) {
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    if (gameplayActive && !allowDuringGameplay) {
      deferredSyncPending = true;
      return;
    }
    if (hasValidToken() && typeof navigator !== 'undefined' && navigator.onLine) {
      syncNow(false).catch((e) => console.warn('[CloudSync] Auto-sync warning:', e));
    }
  }, delayMs);
}

const RETRY_DELAYS = [5_000, 30_000, 2 * 60_000, 10 * 60_000];
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryAttempt = 0;

function resetRetryTimer() {
  if (retryTimer) {
    clearTimeout(retryTimer);
    retryTimer = null;
  }
  retryAttempt = 0;
}

function scheduleRetry() {
  if (['syncing', 'offline', 'unlinked', 'needs_reauth'].includes(currentStatus)) return;
  const delay = RETRY_DELAYS[Math.min(retryAttempt, RETRY_DELAYS.length - 1)];
  retryAttempt++;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    if (hasValidToken() && navigator.onLine && !gameplayActive) {
      syncNow(false).catch(() => {});
    } else if (hasValidToken() && gameplayActive) {
      deferredSyncPending = true;
    }
  }, delay);
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    if (getCachedUserProfile()) {
      if (hasValidToken()) {
        setStatus('idle', 'Back online; syncing...');
        resetRetryTimer();
        syncNow(false).catch(() => {});
      } else {
        setStatus('needs_reauth', 'Session expired — tap Sync Now');
      }
    }
  });

  window.addEventListener('offline', () => {
    if (getCachedUserProfile()) {
      setStatus('offline', 'Offline (saves kept locally)');
    }
  });
}

// ============================================================================
// GOOGLE DRIVE REST API HELPERS (appDataFolder)
// ============================================================================

let pendingRefreshPromise: Promise<string | null> | null = null;

async function recoverFromUnauthorized(): Promise<string | null> {
  if (pendingRefreshPromise) return pendingRefreshPromise;
  inMemoryAccessToken = null;
  tokenExpiresAt = 0;
  pendingRefreshPromise = (async () => {
    if (isCapacitorNative()) {
      try {
        const raw = localStorage.getItem(TOKEN_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed?.refreshToken) {
          const refreshed = await refreshAccessTokenNative();
          inMemoryAccessToken = refreshed;
          return refreshed;
        }
      } catch (e) {
        console.warn('[CloudSync] Native refresh after 401 failed:', e);
      }
    }
    saveStoredToken(null, 0);
    setStatus('needs_reauth', 'Session expired — tap Reconnect');
    return null;
  })();
  try {
    return await pendingRefreshPromise;
  } finally {
    pendingRefreshPromise = null;
  }
}

async function withDriveAuthRetry<T>(
  token: string,
  fn: (activeToken: string) => Promise<T>
): Promise<T> {
  const activeToken = inMemoryAccessToken || token;
  try {
    return await fn(activeToken);
  } catch (err) {
    if (err instanceof DriveUnauthorizedError) {
      const fresh = await recoverFromUnauthorized();
      if (fresh) {
        return await fn(fresh);
      }
    }
    throw err;
  }
}

async function listAppDataFiles(token: string): Promise<DriveFileEntry[]> {
  return withDriveAuthRetry(token, (t) => rawListAppDataFiles(t));
}

async function downloadDriveJson(token: string, fileId: string): Promise<any> {
  return withDriveAuthRetry(token, (t) => rawDownloadDriveJson(t, fileId));
}

async function downloadDriveBlob(token: string, fileId: string): Promise<Blob | null> {
  return withDriveAuthRetry(token, (t) => rawDownloadDriveBlob(t, fileId));
}

async function uploadDriveBinary(
  token: string,
  filename: string,
  data: Blob | Uint8Array | ArrayBuffer,
  existingFileId?: string
): Promise<UploadedFileInfo> {
  return withDriveAuthRetry(token, (t) => rawUploadDriveBinary(t, filename, data, existingFileId));
}

async function uploadDriveJson(
  token: string,
  filename: string,
  jsonString: string,
  existingFileId?: string
): Promise<UploadedFileInfo> {
  return withDriveAuthRetry(token, (t) => rawUploadDriveJson(t, filename, jsonString, existingFileId));
}

async function deleteDriveFile(token: string, fileId: string): Promise<boolean> {
  return withDriveAuthRetry(token, (t) => rawDeleteDriveFile(t, fileId));
}

export interface FetchRomResult {
  file: File | null;
  error?: string;
}

/**
 * On-demand single ROM download from Google Drive appDataFolder.
 * Used when a game is launched on a secondary device and the ROM hasn't been downloaded yet.
 * Returns the downloaded File, stores it in IndexedDB, and updates local metadata.
 */
export async function fetchRomFromCloud(
  gameId: string,
  preferredFileName?: string,
  interactive = false
): Promise<FetchRomResult> {
  if (!gameId) return { file: null, error: 'Invalid game ID' };
  const token = await ensureToken(interactive);
  if (!token) return { file: null, error: 'Not connected to Google Drive' };

  try {
    const allFiles = await listAppDataFiles(token);
    const romFilesOnDrive = allFiles.filter(
      (f) => f.name.startsWith('rs_v2_rom%3A') && f.name.endsWith('.bin')
    );

    if (romFilesOnDrive.length === 0) {
      return {
        file: null,
        error: 'No ROM files in Cloud Vault yet. Open RetroStation on your phone and tap Sync to upload your ROM!',
      };
    }

    const targetKey = `rom:${gameId}`;
    const targetFilename = `rs_v2_${encodeURIComponent(targetKey)}.bin`;

    // 1. Exact filename match
    let entry = romFilesOnDrive.find((f) => f.name === targetFilename && f.size > 0);

    // 2. Decoded key match
    if (!entry) {
      entry = romFilesOnDrive.find((f) => driveFilenameToKey(f.name) === targetKey && f.size > 0);
    }

    // 3. Match via aliasIds from local metadata
    const meta = findLocalGame(gameId);
    if (!entry && meta?.aliasIds && Array.isArray(meta.aliasIds)) {
      for (const alias of meta.aliasIds) {
        const aKey = `rom:${alias}`;
        const aFilename = `rs_v2_${encodeURIComponent(aKey)}.bin`;
        entry = romFilesOnDrive.find(
          (f) => (f.name === aFilename || driveFilenameToKey(f.name) === aKey) && f.size > 0
        );
        if (entry) break;
      }
    }

    // 4. Match via crc32
    if (!entry && meta?.crc32) {
      const crcKey = `rom:rom_${String(meta.crc32).toLowerCase()}`;
      entry = romFilesOnDrive.find((f) => driveFilenameToKey(f.name) === crcKey && f.size > 0);
    }

    if (!entry) {
      return {
        file: null,
        error: `ROM for "${meta?.title || gameId}" not found in Cloud Vault. Tap Sync on your phone to upload it.`,
      };
    }

    const blob = await downloadDriveBlob(token, entry.id);
    if (!blob || blob.size === 0) {
      return { file: null, error: 'ROM file in Cloud Vault is empty or corrupt.' };
    }

    const fileName =
      preferredFileName || (meta?.fileName && String(meta.fileName)) || `${gameId}.rom`;
    const file = new File([blob], fileName, {
      type: 'application/octet-stream',
    });

    await idbPut(gameId, file);

    const metaMap = getLocalMetaMap();
    metaMap[targetKey] = {
      updatedAt: entry.updatedAt || Date.now(),
      baseRemoteUpdatedAt: entry.updatedAt || Date.now(),
      pendingUpload: false,
      fileId: entry.id,
    };
    saveLocalMetaMap(metaMap);

    return { file };
  } catch (err: any) {
    console.warn(`[CloudSync] Failed to fetch ROM for ${gameId} from cloud:`, err);
    return { file: null, error: err?.message || 'Download failed' };
  }
}



export async function deleteAllCloudSaves(): Promise<boolean> {
  const token = await ensureToken(true);
  if (!token) return false;

  setStatus('syncing', 'Clearing Google Drive saves...');
  try {
    const files = await listAppDataFiles(token);
    for (const f of files) {
      await deleteDriveFile(token, f.id);
    }
    saveLocalMetaMap({});
    setStatus('idle', 'Google Drive saves cleared');
    return true;
  } catch (err: any) {
    setStatus('error', err?.message || 'Failed to clear cloud saves');
    return false;
  }
}

// ============================================================================
// GOOGLE DRIVE SYNC ENGINE
// ============================================================================

let activeSyncPromise: Promise<{
  success: boolean;
  error?: string;
  pulledCount: number;
  pushedCount: number;
}> | null = null;

export async function syncNow(forceInteractive = false): Promise<{
  success: boolean;
  error?: string;
  pulledCount: number;
  pushedCount: number;
}> {
  if (activeSyncPromise) {
    if (forceInteractive) {
      const prior = activeSyncPromise;
      const chained = (async () => {
        await prior.catch(() => {});
        return executeSync(true);
      })();
      activeSyncPromise = chained;
      try {
        return await chained;
      } finally {
        if (activeSyncPromise === chained) {
          activeSyncPromise = null;
        }
      }
    }
    return activeSyncPromise;
  }
  const run = executeSync(forceInteractive);
  activeSyncPromise = run;
  try {
    return await run;
  } finally {
    if (activeSyncPromise === run) {
      activeSyncPromise = null;
    }
  }
}

interface RemoteTombstones {
  deletedItems: Record<string, number>;
  deletedGames: string[];
}

function markItemTombstone(tombstones: RemoteTombstones, key: string, ts: number): void {
  const existing = tombstones.deletedItems[key] || 0;
  if (ts > existing) {
    tombstones.deletedItems[key] = ts;
  }
}

async function executeSync(interactive = false): Promise<{
  success: boolean;
  error?: string;
  pulledCount: number;
  pushedCount: number;
}> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    setStatus('offline', 'Offline (changes kept locally)');
    return { success: false, error: 'Device is offline', pulledCount: 0, pushedCount: 0 };
  }

  const token = await ensureToken(interactive);
  if (!token) {
    const errMsg = getCachedUserProfile()
      ? 'Google Drive session expired — tap Reconnect or Sync Now'
      : 'Not signed in to Google Drive';
    return { success: false, error: errMsg, pulledCount: 0, pushedCount: 0 };
  }

  setStatus('syncing', 'Syncing with Google Drive...');

  const metaMap = getLocalMetaMap();
  const updatedLocalKeys: string[] = [];
  const touchedThisRun = new Set<string>();
  const skipped: SyncReport['skipped'] = [];
  const errors: SyncReport['errors'] = [];
  let pulledCount = 0;
  let pushedCount = 0;

  try {
    // -------- 1. List all files in Google Drive appDataFolder --------
    const allFiles = await listAppDataFiles(token);
    const remoteItems: Record<string, DriveFileEntry> = {};
    let tombstonesFile: DriveFileEntry | null = null;

    for (const f of allFiles) {
      if (f.name === TOMBSTONES_DRIVE_FILENAME) {
        if (!tombstonesFile || f.updatedAt > tombstonesFile.updatedAt) {
          tombstonesFile = f;
        }
        continue;
      }
      const key = driveFilenameToKey(f.name);
      if (!key) continue;

      const existing = remoteItems[key];
      if (!existing) {
        remoteItems[key] = f;
      } else {
        // Deduplicate if multiple files for the same key exist; keep newest
        if (f.updatedAt >= existing.updatedAt) {
          deleteDriveFile(token, existing.id).catch(() => {});
          remoteItems[key] = f;
        } else {
          deleteDriveFile(token, f.id).catch(() => {});
        }
      }
    }

    let remoteTombstones: RemoteTombstones = { deletedItems: {}, deletedGames: [] };
    if (tombstonesFile) {
      try {
        const tData = await downloadDriveJson(token, tombstonesFile.id);
        if (tData && typeof tData === 'object') {
          remoteTombstones = {
            deletedItems: tData.deletedItems || {},
            deletedGames: Array.isArray(tData.deletedGames) ? tData.deletedGames : [],
          };
        }
      } catch (e) {}
    }

    let tombstonesDirty = false;
    const localDeletedIds = new Set(getDeletedGameIds());
    let localActiveGameIds = new Set<string>();
    try {
      const rawGames = localStorage.getItem('retro_games');
      const parsed = rawGames ? JSON.parse(rawGames) : [];
      if (Array.isArray(parsed)) {
        localActiveGameIds = new Set(parsed.map((g: any) => g?.id).filter(Boolean).map(String));
      }
    } catch {}
    const retroGamesPendingPush = Boolean(metaMap['retro_games']?.pendingUpload);

    const filteredRemoteTombstones = remoteTombstones.deletedGames.filter(
      (id) => !(retroGamesPendingPush && localActiveGameIds.has(id) && !localDeletedIds.has(id))
    );
    if (filteredRemoteTombstones.length !== remoteTombstones.deletedGames.length) {
      remoteTombstones.deletedGames = filteredRemoteTombstones;
      tombstonesDirty = true;
    }

    const mergedDeletedGames = new Set<string>([
      ...localDeletedIds,
      ...filteredRemoteTombstones,
    ]);
    if (mergedDeletedGames.size !== localDeletedIds.size) {
      localStorage.setItem(DELETED_GAMES_KEY, JSON.stringify(Array.from(mergedDeletedGames)));
      updatedLocalKeys.push(DELETED_GAMES_KEY);
    }
    if (mergedDeletedGames.size !== remoteTombstones.deletedGames.length) {
      remoteTombstones.deletedGames = Array.from(mergedDeletedGames);
      tombstonesDirty = true;
    }

    // -------- 2. Pull phase: download remote items newer than local (or missing from IDB) --------
    let localIdbKeySet: Set<string> | null = null;
    try {
      const idbKeysBeforePull = await idbGetAllKeys();
      localIdbKeySet = new Set(idbKeysBeforePull.map(String));
    } catch (e) {}

    const pullKeys = Object.keys(remoteItems).filter((k) => {
      const owningGame = isItemKey(k) ? gameIdFromItemKey(k) : null;
      if (owningGame && mergedDeletedGames.has(owningGame)) return false;
      // ROM binaries only travel when the user opted in
      if (isRomKey(k) && !isRomSyncEnabled()) return false;
      const rItem = remoteItems[k];
      const tombTs = remoteTombstones.deletedItems[k] || 0;
      if (tombTs > rItem.updatedAt) return false;
      const local = metaMap[k];
      if (!local) return true;
      if (local.deleted) return false;
      if (local.pendingUpload) {
        return rItem.updatedAt > local.updatedAt;
      }
      if (rItem.updatedAt > local.updatedAt) return true;
      // If IndexedDB lost the item locally while localMeta survived, re-pull it from Drive
      if (localIdbKeySet && isItemKey(k)) {
        if (isRomKey(k)) {
          const gId = romLocalIdbKey(k) || '';
          const gMeta = gId ? findLocalGame(gId) : undefined;
          const hasLocalRom =
            (gId && localIdbKeySet.has(gId)) ||
            localIdbKeySet.has(k) ||
            Boolean(gMeta?.aliasIds?.some((alias: string) => localIdbKeySet!.has(alias)));
          if (!hasLocalRom) return true;
        } else if (!localIdbKeySet.has(k)) {
          return true;
        }
      }
      return false;
    });

    // Pull manifests & settings before binary assets so local metadata is ready
    pullKeys.sort((a, b) => {
      const aPrio = a === 'retro_games' || a === 'library_games' ? 0 : a === SETTINGS_SYNC_KEY ? 1 : 2;
      const bPrio = b === 'retro_games' || b === 'library_games' ? 0 : b === SETTINGS_SYNC_KEY ? 1 : 2;
      return aPrio - bPrio;
    });

    pulledCount = await pullItemsFromDrive({
      token,
      keys: pullKeys,
      remoteItems,
      metaMap,
      updatedLocalKeys,
      touchedThisRun,
      skipped,
      errors,
    });

    // -------- 3. Push & Reconcile phase --------
    const candidates = new Set<string>(['retro_games', 'library_games', DELETED_GAMES_KEY]);
    candidates.add(SETTINGS_SYNC_KEY);
    for (const k of Object.keys(metaMap)) if (isSyncableKey(k)) candidates.add(k);
    for (const k of Object.keys(remoteItems)) if (isSyncableKey(k)) candidates.add(k);
    if (isRomSyncEnabled()) {
      try {
        const rawGames = localStorage.getItem('retro_games');
        const list = rawGames ? JSON.parse(rawGames) : [];
        if (Array.isArray(list)) {
          for (const g of list) {
            if (g && g.id && g.real && !DEMO_GAME_IDS.has(String(g.id))) {
              candidates.add(`rom:${g.id}`);
            }
          }
        }
      } catch (e) {}
    }
    try {
      const idbKeys = await idbGetAllKeys();
      for (const k of idbKeys) {
        const ks = String(k);
        if (isSyncableKey(ks)) {
          candidates.add(ks);
        } else if (
          isRomSyncEnabled() &&
          !ks.includes(':') &&
          ks !== 'library_games' &&
          ks !== 'retro_games' &&
          !DEMO_GAME_IDS.has(ks)
        ) {
          candidates.add(`rom:${ks}`);
        }
      }
    } catch (e) {}

    for (const key of Array.from(candidates)) {
      if (touchedThisRun.has(key)) continue;
      const localMeta = metaMap[key];
      const remote = remoteItems[key];
      const remoteTombTs = remoteTombstones.deletedItems[key] || 0;

      // Purge any remote files belonging to a deleted game
      const owningGameId = isItemKey(key) ? gameIdFromItemKey(key) : null;
      if (owningGameId && mergedDeletedGames.has(owningGameId)) {
        if (remote) {
          await deleteDriveFile(token, remote.id);
          delete remoteItems[key];
        }
        delete metaMap[key];
        touchedThisRun.add(key);
        continue;
      }

      // Load local value
      let localVal: any = null;
      if (key === 'retro_games') {
        try {
          localVal = JSON.parse(localStorage.getItem('retro_games') || 'null');
        } catch (e) {}
      } else if (key === DELETED_GAMES_KEY) {
        localVal = Array.from(mergedDeletedGames);
      } else if (key === SETTINGS_SYNC_KEY) {
        const snap = collectSettingsSnapshot();
        localVal = Object.keys(snap).length > 0 ? snap : null;
      } else if (isRomKey(key)) {
        const gId = romLocalIdbKey(key) || '';
        localVal = await idbGet(gId).catch(() => null);
        if (!localVal) localVal = await idbGet(key).catch(() => null);
        if (!localVal) {
          const gMeta = findLocalGame(gId);
          if (gMeta?.aliasIds && Array.isArray(gMeta.aliasIds)) {
            for (const alias of gMeta.aliasIds) {
              localVal = await idbGet(alias).catch(() => null);
              if (localVal) break;
            }
          }
        }
      } else if (key === 'library_games' || isItemKey(key)) {
        localVal = await idbGet(key).catch(() => null);
      }

      // Remote tombstoned this item
      if (remoteTombTs > 0 && (!remote || remoteTombTs > remote.updatedAt)) {
        if (localVal != null && localMeta?.pendingUpload && localMeta.updatedAt > remoteTombTs) {
          // Local has a fresher edit; re-upload below and clear tombstone
          delete remoteTombstones.deletedItems[key];
          tombstonesDirty = true;
        } else {
          if (localVal != null && isItemKey(key)) {
            const localIdbKey = isRomKey(key) ? romLocalIdbKey(key) : key;
            if (localIdbKey) await idbDelete(localIdbKey).catch(() => {});
            delete metaMap[key];
            updatedLocalKeys.push(key);
          }
          touchedThisRun.add(key);
          continue;
        }
      }

      // ROM binaries only push/pull when the user opted in
      if (isRomKey(key) && !isRomSyncEnabled()) continue;

      // Explicit local deletion (never triggered by missing local IDB data alone)
      if (localVal == null && localMeta?.deleted === true) {
        if (remote && remote.updatedAt > localMeta.updatedAt) {
          delete metaMap[key];
          touchedThisRun.add(key);
          continue;
        }
        markItemTombstone(remoteTombstones, key, localMeta.updatedAt);
        tombstonesDirty = true;
        let remoteDeleted = true;
        if (remote) {
          remoteDeleted = await deleteDriveFile(token, remote.id);
          if (remoteDeleted) delete remoteItems[key];
        }
        metaMap[key] = { ...localMeta, pendingUpload: !remoteDeleted };
        touchedThisRun.add(key);
        continue;
      }

      if (localVal == null) continue;

      const remoteMissingOrEmpty = !remote || !remote.size || remote.size <= 0;
      if (!remoteMissingOrEmpty && remote.updatedAt > (localMeta?.updatedAt || 0)) {
        continue;
      }

      const needsPush =
        Boolean(localMeta?.pendingUpload) ||
        remoteMissingOrEmpty ||
        (localMeta?.updatedAt || 0) > remote.updatedAt;

      if (!needsPush) continue;

      // For game list keys, merge with remote list before pushing
      let remoteListForMerge: any[] | null = null;
      let remoteSettingsForMerge: any = null;
      if ((key === 'retro_games' || key === 'library_games') && remote) {
        try {
          const rList = await downloadDriveJson(token, remote.id);
          if (Array.isArray(rList)) remoteListForMerge = rList;
        } catch (e) {}
      } else if (key === SETTINGS_SYNC_KEY && remote) {
        try {
          const rSnap = await downloadDriveJson(token, remote.id);
          if (rSnap && typeof rSnap === 'object' && !Array.isArray(rSnap)) {
            remoteSettingsForMerge = rSnap;
          }
        } catch (e) {}
      }

      const prepared = prepareDrivePayload(key, localVal, remoteListForMerge, remoteSettingsForMerge);
      if (!prepared.ok || (!prepared.jsonString && !prepared.raw)) {
        if (prepared.reason && prepared.reason !== 'no local value') {
          skipped.push({ key, size: prepared.size || 0, reason: prepared.reason });
        }
        continue;
      }

      try {
        const uploaded = isRomKey(key)
          ? await uploadDriveBinary(
              token,
              `rs_v2_${encodeURIComponent(key)}.bin`,
              prepared.raw!,
              remote?.id
            )
          : await uploadDriveJson(token, keyToDriveFilename(key), prepared.jsonString!, remote?.id);
        metaMap[key] = {
          updatedAt: uploaded.updatedAt,
          baseRemoteUpdatedAt: uploaded.updatedAt,
          pendingUpload: false,
          fileId: uploaded.id,
        };
        if (remoteTombstones.deletedItems[key]) {
          delete remoteTombstones.deletedItems[key];
          tombstonesDirty = true;
        }
        touchedThisRun.add(key);
        pushedCount++;
      } catch (upErr: any) {
        errors.push({ key, message: upErr?.message || 'Upload failed' });
        if (localMeta) metaMap[key] = { ...localMeta, pendingUpload: true };
      }
    }

    if (tombstonesDirty) {
      try {
        await uploadDriveJson(
          token,
          TOMBSTONES_DRIVE_FILENAME,
          JSON.stringify(remoteTombstones),
          tombstonesFile?.id
        );
      } catch (e) {}
    }

    const latest = getLocalMetaMap();
    const mergedMeta: Record<string, SyncMeta> = { ...latest };
    for (const k of touchedThisRun) {
      const localLatest = latest[k];
      const runEntry = metaMap[k];
      if (
        localLatest &&
        (localLatest.pendingUpload || localLatest.deleted) &&
        localLatest.updatedAt > (runEntry?.updatedAt || 0)
      ) {
        continue;
      }
      if (runEntry) {
        mergedMeta[k] = runEntry;
      } else {
        delete mergedMeta[k];
      }
    }
    for (const k of Object.keys(metaMap)) {
      if (touchedThisRun.has(k)) continue;
      const localLatest = latest[k];
      const runEntry = metaMap[k];
      if (!localLatest) {
        mergedMeta[k] = runEntry;
      } else if (
        (localLatest.pendingUpload || localLatest.deleted) &&
        localLatest.updatedAt > runEntry.updatedAt
      ) {
        continue;
      } else if (runEntry.updatedAt >= localLatest.updatedAt) {
        mergedMeta[k] = runEntry;
      }
    }
    saveLocalMetaMap(mergedMeta);

    const timeStr = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    try {
      localStorage.setItem(LAST_SYNC_TIME_KEY, timeStr);
    } catch (e) {}

    lastSyncReport = {
      at: Date.now(),
      success: errors.length === 0,
      pulled: pulledCount,
      pushed: pushedCount,
      skipped,
      errors,
      revision: Date.now(),
    };
    resetRetryTimer();

    setStatus(
      errors.length > 0 ? 'error' : 'idle',
      errors.length > 0 ? `${errors.length} item(s) failed` : `Synced (${timeStr})`
    );

    if (updatedLocalKeys.length > 0) notifyDataUpdated(updatedLocalKeys);

    return {
      success: lastSyncReport.success,
      error: errors.length > 0 ? errors[0].message : undefined,
      pulledCount,
      pushedCount,
    };
  } catch (err: any) {
    console.error('[CloudSync] Google Drive sync error:', err);
    const msg = err?.message || 'Google Drive sync failed';
    lastSyncReport = {
      at: Date.now(),
      success: false,
      pulled: pulledCount,
      pushed: pushedCount,
      skipped,
      errors: [{ message: msg }],
      revision: 0,
    };
    if (currentStatus !== 'needs_reauth') {
      setStatus('error', msg);
      scheduleRetry();
    }
    return { success: false, error: msg, pulledCount, pushedCount };
  }
}

function prepareDrivePayload(
  key: string,
  localVal: any,
  remoteListForMerge: any[] | null,
  remoteSettingsForMerge: any = null
): {
  ok: boolean;
  jsonString?: string;
  raw?: Blob | Uint8Array | ArrayBuffer;
  size?: number;
  reason?: string;
} {
  if (localVal == null) return { ok: false, reason: 'no local value' };

  if (key === DELETED_GAMES_KEY) {
    const ids = Array.isArray(localVal) ? localVal : getDeletedGameIds();
    const merged = Array.from(new Set([...(remoteListForMerge || []), ...ids]));
    const jsonString = JSON.stringify(merged);
    return { ok: true, jsonString, size: jsonString.length };
  }

  if (key === SETTINGS_SYNC_KEY) {
    if (typeof localVal !== 'object' || Array.isArray(localVal)) {
      return { ok: false, reason: 'local settings snapshot malformed' };
    }
    if (Object.keys(localVal).length === 0) {
      return { ok: false, reason: 'no local settings recorded yet' };
    }
    // Local always wins (we only push when local is fresher), but keep any
    // settings that were discovered remotely and not set on this device.
    const merged = { ...(remoteSettingsForMerge || {}), ...localVal };
    const jsonString = JSON.stringify(merged);
    return { ok: true, jsonString, size: jsonString.length };
  }

  if (isRomKey(key)) {
    const size = blobSizeOf(localVal);
    if (!size || size <= 0) {
      return { ok: false, reason: 'no local ROM data' };
    }
    if (size > CAP_ROM_BYTES) {
      return {
        ok: false,
        reason: `ROM too large (${Math.round(size / 1048576)} MB > ${Math.round(CAP_ROM_BYTES / 1048576)} MB)`,
        size,
      };
    }
    // Uploaded as RAW BINARY (resumable) — no base64 inflation for big files
    return { ok: true, raw: localVal, size };
  }

  if (key === 'retro_games' || key === 'library_games') {
    const localGames = Array.isArray(localVal) ? localVal : [];
    const deletedSet = new Set(getDeletedGameIds());
    const merged = mergeAndDeduplicateGames(localGames, remoteListForMerge || [], false).filter(
      (g: any) => g && g.id && !deletedSet.has(g.id) && !DEMO_GAME_IDS.has(String(g.id))
    );
    const jsonString = JSON.stringify(merged);
    return { ok: true, jsonString, size: jsonString.length };
  }

  if (isStateLikeKey(key)) {
    if (!localVal || typeof localVal !== 'object') return { ok: false, reason: 'no local value' };

    // Extract raw binary BEFORE cloning metadata so JSON.stringify never touches multi-MB Uint8Arrays
    const { emuState: rawEmuState, stateData: rawStateData, ...restMeta } = localVal;
    const serializable: any = { ...restMeta };
    if (rawStateData && typeof rawStateData === 'object') {
      const { emuState: _nestedEmu, ...restStateData } = rawStateData;
      serializable.stateData = { ...restStateData };
    }

    const emuBytes = rawEmuState ? normalizeBinaryData(rawEmuState) : null;
    const stateBytes = rawStateData?.emuState
      ? normalizeBinaryData(rawStateData.emuState)
      : null;
    const existingB64 =
      localVal.emuStateBase64 || rawStateData?.emuStateBase64 || null;

    if (!emuBytes && !stateBytes && !existingB64) {
      return { ok: false, reason: 'no save state payload' };
    }

    const biggest = Math.max(emuBytes?.length || 0, stateBytes?.length || 0);
    if (biggest > CAP_STATE_BYTES) {
      return {
        ok: false,
        reason: `state too large (${biggest} > ${CAP_STATE_BYTES} bytes)`,
        size: biggest,
      };
    }
    if (emuBytes) {
      if (emuBytes.length > 2 * 1024 * 1024) {
        serializable.emuStateBase64 = uint8ToBase64(gzipSync(emuBytes, { level: 6 }));
        serializable.emuStateGzip = true;
      } else {
        serializable.emuStateBase64 = uint8ToBase64(emuBytes);
      }
    }
    if (stateBytes) {
      if (stateBytes.length > 2 * 1024 * 1024) {
        serializable.stateData = {
          ...(serializable.stateData || {}),
          emuStateBase64: uint8ToBase64(gzipSync(stateBytes, { level: 6 })),
          emuStateGzip: true,
        };
      } else {
        serializable.stateData = {
          ...(serializable.stateData || {}),
          emuStateBase64: uint8ToBase64(stateBytes),
        };
      }
    }
    const jsonString = JSON.stringify(serializable);
    return { ok: true, jsonString, size: jsonString.length };
  }

  if (isBinaryKey(key)) {
    let bytes = normalizeBinaryData(localVal);
    if (!bytes || bytes.length === 0) {
      return { ok: false, reason: 'empty or unrecognized binary' };
    }
    if (key.startsWith('srm:') && isDsv(bytes)) {
      try {
        bytes = dsvToRawSrm(bytes);
      } catch (err: any) {
        return { ok: false, reason: `invalid NDS .dsv save: ${err?.message || err}` };
      }
    }
    if (bytes.length > CAP_SRAM_BYTES) {
      return {
        ok: false,
        reason: `${key.startsWith('srm:') ? 'SRAM' : 'RTC'} too large (${bytes.length} > ${CAP_SRAM_BYTES} bytes)`,
        size: bytes.length,
      };
    }
    const jsonString = JSON.stringify({
      __rsBinary: true,
      key,
      base64: uint8ToBase64(bytes),
    });
    return { ok: true, jsonString, size: bytes.length };
  }

  if (key.startsWith('cover:')) {
    if (typeof localVal !== 'string') return { ok: false, reason: 'cover not a data URL' };
    if (localVal.length > CAP_COVER_BYTES) {
      return {
        ok: false,
        reason: `cover art too large (${localVal.length} > ${CAP_COVER_BYTES} bytes)`,
        size: localVal.length,
      };
    }
    const jsonString = JSON.stringify({
      __rsCover: true,
      dataUrl: localVal,
    });
    return { ok: true, jsonString, size: localVal.length };
  }

  return { ok: false, reason: 'unsupported key type' };
}

async function pullItemsFromDrive(opts: {
  token: string;
  keys: string[];
  remoteItems: Record<string, DriveFileEntry>;
  metaMap: Record<string, SyncMeta>;
  updatedLocalKeys: string[];
  touchedThisRun: Set<string>;
  skipped: SyncReport['skipped'];
  errors: SyncReport['errors'];
}): Promise<number> {
  const {
    token,
    keys,
    remoteItems,
    metaMap,
    updatedLocalKeys,
    touchedThisRun,
    skipped,
    errors,
  } = opts;
  let pulledCount = 0;

  const pullOne = async (rKey: string) => {
    const entry = remoteItems[rKey];
    if (!entry) return;
    try {
      // ROM fast-path: a device that already has the ROM never re-downloads it.
      // Same size  -> treat as already synced (no bytes moved).
      // Diff. size -> keep the local copy and queue IT for upload (local wins).
      if (isRomKey(rKey)) {
        const gameId = romLocalIdbKey(rKey) || '';
        const localRom = gameId ? await idbGet(gameId).catch(() => null) : null;
        const localSize = blobSizeOf(localRom);
        if (localSize && localSize > 0) {
          if (entry.size && localSize === entry.size) {
            metaMap[rKey] = {
              updatedAt: entry.updatedAt || Date.now(),
              baseRemoteUpdatedAt: entry.updatedAt || Date.now(),
              pendingUpload: false,
              fileId: entry.id,
            };
            touchedThisRun.add(rKey);
            skipped.push({
              key: rKey,
              size: localSize,
              reason: 'ROM already on device — skipped re-download',
            });
            return;
          }
          // Keep the local copy and let this same sync run re-upload it
          // (NOT added to touchedThisRun, so the push phase picks it up now)
          metaMap[rKey] = {
            updatedAt: entry.updatedAt || Date.now(),
            baseRemoteUpdatedAt: entry.updatedAt || Date.now(),
            pendingUpload: true,
            fileId: entry.id,
          };
          skipped.push({
            key: rKey,
            size: localSize,
            reason: 'kept local ROM copy (different size than Drive)',
          });
          return;
        }
      }

      const data = isRomKey(rKey)
        ? await downloadDriveBlob(token, entry.id)
        : await downloadDriveJson(token, entry.id);
      if (data == null) return;

      await applyPulledItem(rKey, data, updatedLocalKeys, skipped);

      metaMap[rKey] = {
        updatedAt: entry.updatedAt || Date.now(),
        baseRemoteUpdatedAt: entry.updatedAt || Date.now(),
        pendingUpload: false,
        fileId: entry.id,
      };
      touchedThisRun.add(rKey);
      pulledCount++;
    } catch (itemErr: any) {
      console.warn(`[CloudSync] Error pulling ${rKey} from Drive:`, itemErr);
      errors.push({ key: rKey, message: itemErr?.message || String(itemErr) });
    }
  };

  const queue = [...keys];
  const runners = Array.from(
    { length: Math.min(MAX_CONCURRENT_PULLS, queue.length) },
    async () => {
      while (queue.length > 0) {
        const next = queue.shift();
        if (next) await pullOne(next);
      }
    }
  );
  await Promise.all(runners);
  return pulledCount;
}

async function applyPulledItem(
  rKey: string,
  data: any,
  updatedLocalKeys: string[],
  skipped: SyncReport['skipped']
): Promise<void> {
  if (rKey === DELETED_GAMES_KEY) {
    if (Array.isArray(data)) {
      const merged = Array.from(new Set([...getDeletedGameIds(), ...data]));
      localStorage.setItem(DELETED_GAMES_KEY, JSON.stringify(merged));
      updatedLocalKeys.push(DELETED_GAMES_KEY);
    }
    return;
  }

  if (isRomKey(rKey)) {
    const isValidBlob = typeof Blob !== 'undefined' && data instanceof Blob && data.size > 0;
    const isValidBytes = data instanceof Uint8Array && data.length > 0;
    if (!isValidBlob && !isValidBytes) {
      skipped.push({ key: rKey, size: 0, reason: 'corrupt or empty ROM on Drive' });
      return;
    }
    const gameId = romLocalIdbKey(rKey) || '';
    const meta = findLocalGame(gameId);
    const fileName =
      (meta?.fileName && String(meta.fileName)) || `${gameId}.rom`;
    const file = new File(
      [isValidBlob ? data : (data as unknown as BlobPart)],
      fileName,
      { type: 'application/octet-stream' }
    );
    await idbPut(gameId, file);
    updatedLocalKeys.push(rKey);
    return;
  }

  if (rKey === SETTINGS_SYNC_KEY) {
    const res = applySettingsSnapshotDetailed(data);
    if (!res.valid) {
      skipped.push({
        key: rKey,
        size: 0,
        reason: 'settings snapshot malformed — left local values intact',
      });
    } else if (res.changed) {
      updatedLocalKeys.push(SETTINGS_SYNC_KEY);
    }
    return;
  }

  if (rKey === 'retro_games' || rKey === 'library_games') {
    if (!Array.isArray(data)) {
      skipped.push({ key: rKey, size: 0, reason: 'malformed games list on Drive' });
      return;
    }
    const deletedSet = new Set(getDeletedGameIds());
    let localList: any[] = [];
    if (rKey === 'retro_games') {
      try {
        localList = JSON.parse(localStorage.getItem('retro_games') || '[]');
      } catch (e) {}
    } else {
      localList = (await idbGet('library_games').catch(() => [])) || [];
      if (!Array.isArray(localList)) localList = [];
    }
    const filteredLocal = localList.filter((g: any) => g && g.id && !deletedSet.has(g.id));
    const filteredRemote = data.filter((g: any) => g && g.id && !deletedSet.has(g.id));
    const merged = mergeAndDeduplicateGames(filteredLocal, filteredRemote, true).filter(
      (g: any) => g && g.id && !deletedSet.has(g.id)
    );

    localStorage.setItem('retro_games', JSON.stringify(merged));
    await idbPut(
      'library_games',
      merged.filter((g: any) => g && g.real && !DEMO_GAME_IDS.has(String(g.id)))
    );
    updatedLocalKeys.push('retro_games', 'library_games');
    return;
  }

  if (isStateLikeKey(rKey)) {
    if (!data || typeof data !== 'object') return;
    if (data.emuStateBase64) {
      const decoded = base64ToUint8(data.emuStateBase64);
      data.emuState = data.emuStateGzip ? gunzipSync(decoded) : decoded;
      delete data.emuStateGzip;
    } else if (data.emuState) {
      const repaired = normalizeBinaryData(data.emuState);
      if (repaired) data.emuState = repaired;
    }
    if (data.stateData?.emuStateBase64) {
      const decoded = base64ToUint8(data.stateData.emuStateBase64);
      data.stateData.emuState = data.stateData.emuStateGzip ? gunzipSync(decoded) : decoded;
      delete data.stateData.emuStateGzip;
    } else if (data.stateData?.emuState) {
      const repaired = normalizeBinaryData(data.stateData.emuState);
      if (repaired) data.stateData.emuState = repaired;
    }
    await idbPut(rKey, data);
    const gId = gameIdFromItemKey(rKey);
    if (gId) await idbDelete(`autosave:${gId}`).catch(() => {});
    updatedLocalKeys.push(rKey);
    return;
  }

  if (isBinaryKey(rKey)) {
    let bytes = normalizeBinaryData(data);
    if (!bytes || bytes.length === 0) {
      skipped.push({ key: rKey, size: 0, reason: 'corrupt or empty binary on Drive' });
      return;
    }
    if (rKey.startsWith('srm:') && isDsv(bytes)) {
      try {
        bytes = dsvToRawSrm(bytes);
      } catch (err: any) {
        skipped.push({ key: rKey, size: bytes.length, reason: `corrupt NDS .dsv save on Drive: ${err?.message || err}` });
        return;
      }
    }
    await idbPut(rKey, bytes);
    if (rKey.startsWith('srm:')) {
      await idbDelete(`autosave:${rKey.slice('srm:'.length)}`).catch(() => {});
    }
    updatedLocalKeys.push(rKey);
    return;
  }

  if (rKey.startsWith('cover:')) {
    const dataUrl =
      typeof data === 'string'
        ? data
        : typeof data?.dataUrl === 'string'
          ? data.dataUrl
          : null;
    if (dataUrl) {
      await idbPut(rKey, dataUrl);
      updatedLocalKeys.push(rKey);
    }
    return;
  }

  await idbPut(rKey, data);
  updatedLocalKeys.push(rKey);
}
