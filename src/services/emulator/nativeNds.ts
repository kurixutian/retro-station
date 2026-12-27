import { Capacitor, registerPlugin } from '@capacitor/core';

export interface NativeNdsViewport {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type NativeNdsScreenLayout = 'top-bottom' | 'hybrid-top' | 'hybrid-bottom';

interface NativeNdsPluginInterface {
  hasCachedRom(opts: { gameId: string; expectedSize: number; cacheKey?: string }): Promise<{ exists: boolean; path: string }>;
  beginRomCache(opts: { gameId: string; cacheKey?: string }): Promise<{ sessionId: string }>;
  writeRomChunk(opts: { sessionId: string; base64: string }): Promise<void>;
  finishRomCache(opts: { sessionId: string }): Promise<{ path: string }>;
  cancelRomCache(opts: { sessionId: string }): Promise<void>;
  start(opts: { gameId?: string; romPath: string; sramBase64?: string; screenLayout?: NativeNdsScreenLayout; muted?: boolean } & NativeNdsViewport): Promise<{ started: boolean }>;
  setViewport(opts: NativeNdsViewport & { screenLayout?: NativeNdsScreenLayout }): Promise<void>;
  setScreenLayout(opts: { layout: NativeNdsScreenLayout }): Promise<void>;
  sendButton(opts: { button: string; pressed: boolean }): Promise<void>;
  sendTouch(opts: { x: number; y: number; pressed: boolean }): Promise<void>;
  getSram(): Promise<{ base64: string }>;
  loadSram(opts: { base64: string }): Promise<{ ok: boolean }>;
  getState(): Promise<{ base64: string }>;
  loadState(opts: { base64: string }): Promise<{ ok: boolean }>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  setAudioMuted(opts: { muted: boolean }): Promise<void>;
  setFastForward(opts: { enabled: boolean; speed: number }): Promise<void>;
  stop(): Promise<void>;
}

const NativeNds = registerPlugin<NativeNdsPluginInterface>('NativeNds');

export const isNativeNdsSupported = (): boolean =>
  Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export async function ensureNativeNdsRomCached(
  gameId: string,
  romUrl: string,
  cacheKey?: string
): Promise<string> {
  const res = await fetch(romUrl);
  if (!res.ok) {
    throw new Error(`Failed to fetch NDS ROM: HTTP ${res.status}`);
  }
  const blob = await res.blob();
  const cached = await NativeNds.hasCachedRom({
    gameId,
    expectedSize: blob.size,
    ...(cacheKey ? { cacheKey } : {}),
  });
  if (cached.exists) return cached.path;

  let sessionId: string | null = null;
  try {
    const session = await NativeNds.beginRomCache({
      gameId,
      ...(cacheKey ? { cacheKey } : {}),
    });
    sessionId = session.sessionId;
    const CHUNK_SIZE = 2 * 1024 * 1024;
    for (let offset = 0; offset < blob.size; offset += CHUNK_SIZE) {
      const slice = blob.slice(offset, Math.min(blob.size, offset + CHUNK_SIZE));
      const buf = new Uint8Array(await slice.arrayBuffer());
      await NativeNds.writeRomChunk({ sessionId, base64: uint8ToBase64(buf) });
    }
    const finished = await NativeNds.finishRomCache({ sessionId });
    sessionId = null;
    return finished.path;
  } catch (err) {
    if (sessionId) {
      await NativeNds.cancelRomCache({ sessionId }).catch(() => {});
    }
    throw err;
  }
}

export const startNativeNds = (
  opts: { gameId?: string; romPath: string; sramBase64?: string; screenLayout?: NativeNdsScreenLayout; muted?: boolean } & NativeNdsViewport
) => NativeNds.start(opts);
export const stopNativeNds = () => NativeNds.stop();
export const setNativeNdsViewport = (opts: NativeNdsViewport & { screenLayout?: NativeNdsScreenLayout }) => NativeNds.setViewport(opts);
export const setNativeNdsScreenLayout = (layout: NativeNdsScreenLayout) => NativeNds.setScreenLayout({ layout });
export const sendNativeNdsButton = (button: string, pressed: boolean) => NativeNds.sendButton({ button, pressed });
export const sendNativeNdsTouch = (x: number, y: number, pressed: boolean) => NativeNds.sendTouch({ x, y, pressed });
export const pauseNativeNds = () => NativeNds.pause();
export const resumeNativeNds = () => NativeNds.resume();
export const setNativeNdsMuted = (muted: boolean) => NativeNds.setAudioMuted({ muted });
export const setNativeNdsFastForward = (enabled: boolean, speed: number) => NativeNds.setFastForward({ enabled, speed });

export function encodeBytesToBase64(bytes: Uint8Array): string {
  return uint8ToBase64(bytes);
}

export async function getNativeNdsSram(): Promise<Uint8Array | null> {
  const res = await NativeNds.getSram();
  if (!res?.base64) return null;
  try {
    const bin = atob(res.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function getNativeNdsState(): Promise<Uint8Array | null> {
  const res = await NativeNds.getState();
  if (!res?.base64) return null;
  try {
    const bin = atob(res.base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export async function loadNativeNdsState(bytes: Uint8Array): Promise<boolean> {
  if (!bytes || bytes.length === 0) return false;
  const res = await NativeNds.loadState({ base64: uint8ToBase64(bytes) });
  return Boolean(res?.ok);
}
