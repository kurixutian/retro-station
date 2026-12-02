const DS_WIDTH = 256;
const DS_HEIGHT = 384;
const DS_HALF_HEIGHT = 192;
const DS_FRAME_BYTES = DS_WIDTH * DS_HEIGHT * 4;
const MELON_STATE_MAJOR = 14;
const AUDIO_MAX_FRAMES = 4096;

const KEY_BIT_MAP: Record<string, number> = {
  actionA: 0,
  a: 0,
  actionB: 1,
  b: 1,
  select: 2,
  start: 3,
  right: 4,
  left: 5,
  up: 6,
  down: 7,
  btnR: 8,
  r: 8,
  btnL: 9,
  l: 9,
  actionX: 10,
  x: 10,
  actionY: 11,
  y: 11,
};

export function isValidMelonDsState(bytes: Uint8Array | null | undefined): boolean {
  if (!bytes || bytes.length < 16) return false;
  if (bytes[0] !== 0x4d || bytes[1] !== 0x45 || bytes[2] !== 0x4c || bytes[3] !== 0x4e) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, 16);
  const major = view.getUint16(4, true);
  return major === MELON_STATE_MAJOR;
}

export function packMelonAudioSamples(
  heap16: Int16Array,
  bytePtr: number,
  frames: number
): Float32Array {
  const totalSamples = frames * 2;
  const int16Offset = bytePtr >> 1;
  const out = new Float32Array(totalSamples);
  for (let i = 0; i < totalSamples; i++) {
    out[i] = Math.max(-1, Math.min(1, heap16[int16Offset + i] / 32768));
  }
  return out;
}

interface MelonSession {
  mod: any;
  inst: number;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  imageData: ImageData;
  audioCtx: AudioContext | null;
  audioNode: AudioWorkletNode | ScriptProcessorNode | null;
  audioBufPtr: number;
  fallbackQueue: Float32Array[];
  fallbackOffset: number;
  unlockCleanup: (() => void) | null;
  rafId: number;
  lastFrameTime: number;
  keyMask: number;
  paused: boolean;
  ffSpeed: number;
  muted: boolean;
  fpsFrames: number;
  fpsLastTs: number;
  measuredFps: number;
  destroyed: boolean;
}

let session: MelonSession | null = null;
let cachedModulePromise: Promise<any> | null = null;

function getMelonAssetUrl(file: string): string {
  const base = typeof document !== 'undefined' && document.baseURI
    ? document.baseURI
    : window.location.href;
  return new URL(`melonds/${file}`, base).href;
}

async function loadPilasModule(): Promise<any> {
  if (!cachedModulePromise) {
    const jsUrl = getMelonAssetUrl('pilas-melonds-core.js');
    cachedModulePromise = import(/* @vite-ignore */ jsUrl).then((m) =>
      m.default({
        locateFile: (p: string) => getMelonAssetUrl(p),
      })
    );
  }
  return cachedModulePromise;
}

function allocBytes(mod: any, bytes: Uint8Array | null | undefined): number {
  if (!bytes || bytes.length === 0) return 0;
  const ptr = mod._malloc(bytes.length);
  mod.HEAPU8.set(bytes, ptr);
  return ptr;
}

function allocCString(mod: any, text: string): number {
  const bytes = new TextEncoder().encode(text + '\0');
  return allocBytes(mod, bytes);
}

function attachAudioUnlockListeners(s: MelonSession): void {
  if (s.unlockCleanup || typeof window === 'undefined') return;
  const tryUnlock = () => {
    if (s.destroyed || !s.audioCtx) return;
    if (s.audioCtx.state === 'suspended') {
      s.audioCtx.resume().catch((err) => {
        console.warn('[wasmMelonNds] AudioContext.resume() failed:', err);
      });
    }
    if (s.audioCtx.state === 'running' && s.unlockCleanup) {
      s.unlockCleanup();
      s.unlockCleanup = null;
    }
  };
  const opts: AddEventListenerOptions = { capture: true, passive: true };
  window.addEventListener('pointerdown', tryUnlock, opts);
  window.addEventListener('touchstart', tryUnlock, opts);
  window.addEventListener('keydown', tryUnlock, { capture: true });
  s.unlockCleanup = () => {
    window.removeEventListener('pointerdown', tryUnlock, opts);
    window.removeEventListener('touchstart', tryUnlock, opts);
    window.removeEventListener('keydown', tryUnlock, { capture: true });
  };
}

function attachScriptProcessorFallback(s: MelonSession, audioCtx: AudioContext): void {
  try {
    const proc = audioCtx.createScriptProcessor(1024, 0, 2);
    let current: Float32Array | null = null;
    proc.onaudioprocess = (ev) => {
      const left = ev.outputBuffer.getChannelData(0);
      const right = ev.outputBuffer.getChannelData(1);
      for (let i = 0; i < left.length; i++) {
        if (!current || s.fallbackOffset >= current.length) {
          current = s.fallbackQueue.shift() || null;
          s.fallbackOffset = 0;
        }
        if (current) {
          left[i] = current[s.fallbackOffset];
          right[i] = current[s.fallbackOffset + 1] ?? current[s.fallbackOffset];
          s.fallbackOffset += 2;
        } else {
          left[i] = 0;
          right[i] = 0;
        }
      }
    };
    proc.connect(audioCtx.destination);
    s.audioNode = proc;
    if (!s.audioBufPtr && !s.destroyed) {
      s.audioBufPtr = s.mod._malloc(AUDIO_MAX_FRAMES * 4);
    }
  } catch (err) {
    console.error('[wasmMelonNds] ScriptProcessor audio fallback failed:', err);
  }
}

async function initAudio(s: MelonSession): Promise<void> {
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) {
    console.error('[wasmMelonNds] WebAudio AudioContext is unavailable');
    return;
  }

  const audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' });
  s.audioCtx = audioCtx;
  attachAudioUnlockListeners(s);
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }

  if (audioCtx.audioWorklet) {
    try {
      await audioCtx.audioWorklet.addModule(getMelonAssetUrl('audio-worklet.js'));
      if (s.destroyed) {
        audioCtx.close().catch(() => {});
        return;
      }
      const node = new AudioWorkletNode(audioCtx, 'pilas-audio-worklet', {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
      });
      node.connect(audioCtx.destination);
      s.audioNode = node;
      s.audioBufPtr = s.mod._malloc(AUDIO_MAX_FRAMES * 4);
      return;
    } catch (e) {
      console.error('[wasmMelonNds] AudioWorklet addModule failed, falling back to ScriptProcessor:', e);
    }
  }

  if (!s.destroyed) {
    attachScriptProcessorFallback(s, audioCtx);
  }
}

export function unlockWasmMelonNdsAudio(): void {
  const s = session;
  if (!s || s.destroyed || !s.audioCtx) return;
  if (s.audioCtx.state === 'suspended') {
    s.audioCtx.resume().catch((err) => {
      console.warn('[wasmMelonNds] AudioContext.resume() failed:', err);
    });
  }
}

function pumpAudio(s: MelonSession): void {
  if (!s.audioNode || !s.audioCtx || !s.audioBufPtr || s.audioCtx.state !== 'running') return;
  const frames = s.mod._pilas_pull_audio(s.inst, s.audioBufPtr, AUDIO_MAX_FRAMES);
  if (frames <= 0 || s.muted) return;
  const out = packMelonAudioSamples(s.mod.HEAP16 as Int16Array, s.audioBufPtr, frames);
  if ('port' in s.audioNode && s.audioNode.port) {
    s.audioNode.port.postMessage({ type: 'samples', samples: out }, [out.buffer]);
  } else {
    s.fallbackQueue.push(out);
    while (s.fallbackQueue.length > 8) s.fallbackQueue.shift();
  }
}

function drawFrame(s: MelonSession): void {
  const ptr = s.mod._pilas_get_framebuffer_ptr(s.inst);
  const size = s.mod._pilas_get_framebuffer_size(s.inst);
  if (!ptr || size < DS_FRAME_BYTES) return;
  s.imageData.data.set(s.mod.HEAPU8.subarray(ptr, ptr + DS_FRAME_BYTES));
  s.ctx.putImageData(s.imageData, 0, 0);
}

function tick(now: number): void {
  const s = session;
  if (!s || s.destroyed) return;
  s.rafId = requestAnimationFrame(tick);
  if (s.paused) {
    s.lastFrameTime = now;
    return;
  }

  const frameStep = 1000 / 60;
  if (now - s.lastFrameTime < frameStep * 0.75) return;
  s.lastFrameTime = now;

  const steps = s.ffSpeed > 1 ? Math.min(4, Math.round(s.ffSpeed)) : 1;
  for (let i = 0; i < steps; i++) {
    s.mod._pilas_run_frame(s.inst);
    pumpAudio(s);
  }
  drawFrame(s);

  s.fpsFrames++;
  if (now - s.fpsLastTs >= 500) {
    s.measuredFps = Math.min(60, Math.max(1, Math.round((s.fpsFrames * 1000) / (now - s.fpsLastTs))));
    s.fpsFrames = 0;
    s.fpsLastTs = now;
  }
}

export interface StartWasmMelonNdsOpts {
  canvas: HTMLCanvasElement;
  romBytes: Uint8Array;
  romName?: string;
  initialSram?: Uint8Array | null;
  initialState?: Uint8Array | null;
  muted?: boolean;
}

export async function startWasmMelonNds(opts: StartWasmMelonNdsOpts): Promise<void> {
  stopWasmMelonNds();

  const { canvas, romBytes, romName = 'game.nds', initialSram, initialState, muted = false } = opts;
  canvas.width = DS_WIDTH;
  canvas.height = DS_HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas 2D context unavailable');

  const mod = await loadPilasModule();
  const inst = mod._pilas_create();
  if (!inst) throw new Error('Failed to create melonDS WASM instance');

  const romPtr = allocBytes(mod, romBytes);
  const savePtr = allocBytes(mod, initialSram);
  const namePtr = allocCString(mod, romName);
  const ok = mod._pilas_load_rom(
    inst,
    romPtr,
    romBytes.length,
    savePtr,
    initialSram ? initialSram.length : 0,
    namePtr
  );
  if (romPtr) mod._free(romPtr);
  if (savePtr) mod._free(savePtr);
  if (namePtr) mod._free(namePtr);

  if (!ok) {
    mod._pilas_destroy(inst);
    throw new Error('melonDS WASM failed to load NDS ROM');
  }

  if (typeof mod._pilas_set_rtc === 'function') {
    const d = new Date();
    mod._pilas_set_rtc(inst, d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  }

  if (initialState && isValidMelonDsState(initialState)) {
    const stPtr = allocBytes(mod, initialState);
    if (stPtr) {
      mod._pilas_load_state(inst, stPtr, initialState.length);
      mod._free(stPtr);
    }
  }

  const nextSession: MelonSession = {
    mod,
    inst,
    canvas,
    ctx,
    imageData: ctx.createImageData(DS_WIDTH, DS_HEIGHT),
    audioCtx: null,
    audioNode: null,
    audioBufPtr: 0,
    fallbackQueue: [],
    fallbackOffset: 0,
    unlockCleanup: null,
    rafId: 0,
    lastFrameTime: performance.now(),
    keyMask: 0xfff,
    paused: false,
    ffSpeed: 1,
    muted,
    fpsFrames: 0,
    fpsLastTs: performance.now(),
    measuredFps: 60,
    destroyed: false,
  };
  session = nextSession;
  initAudio(nextSession);
  nextSession.rafId = requestAnimationFrame(tick);
}

export function stopWasmMelonNds(): void {
  const s = session;
  session = null;
  if (!s) return;
  s.destroyed = true;
  if (s.unlockCleanup) {
    try { s.unlockCleanup(); } catch {}
  }
  if (s.rafId) cancelAnimationFrame(s.rafId);
  if (s.audioNode) {
    try { s.audioNode.disconnect(); } catch {}
  }
  if (s.audioCtx) {
    try { s.audioCtx.close(); } catch {}
  }
  if (s.audioBufPtr) {
    try { s.mod._free(s.audioBufPtr); } catch {}
  }
  try { s.mod._pilas_destroy(s.inst); } catch {}
}

export function pauseWasmMelonNds(): void {
  if (session) session.paused = true;
}

export function resumeWasmMelonNds(): void {
  if (session) {
    session.paused = false;
    session.lastFrameTime = performance.now();
    unlockWasmMelonNdsAudio();
  }
}

export function setWasmMelonNdsMuted(muted: boolean): void {
  if (session) session.muted = muted;
}

export function setWasmMelonNdsFastForward(enabled: boolean, speed: number): void {
  if (session) session.ffSpeed = enabled ? Math.max(2, speed) : 1;
}

export function sendWasmMelonNdsButton(name: string, pressed: boolean): void {
  const s = session;
  if (!s || s.destroyed) return;
  if (pressed) unlockWasmMelonNdsAudio();
  const bit = KEY_BIT_MAP[name] ?? KEY_BIT_MAP[name.toLowerCase()];
  if (bit === undefined) return;
  const clear = ~(1 << bit);
  s.keyMask = pressed ? (s.keyMask & clear) : (s.keyMask | (1 << bit));
  s.mod._pilas_set_key_mask(s.inst, s.keyMask);
}

export function sendWasmMelonNdsTouch(normX: number, normY: number, pressed: boolean): void {
  const s = session;
  if (!s || s.destroyed) return;
  if (pressed) unlockWasmMelonNdsAudio();
  if (!pressed) {
    s.mod._pilas_set_touch(s.inst, 0, 0, 0);
    return;
  }
  const x = Math.floor(normX * DS_WIDTH);
  const y = Math.floor(normY * DS_HEIGHT);
  if (x < 0 || x >= DS_WIDTH || y < DS_HALF_HEIGHT || y >= DS_HEIGHT) {
    s.mod._pilas_set_touch(s.inst, 0, 0, 0);
    return;
  }
  s.mod._pilas_set_touch(s.inst, x, y - DS_HALF_HEIGHT, 1);
}

export function getWasmMelonNdsSram(): Uint8Array | null {
  const s = session;
  if (!s || s.destroyed) return null;
  const ptr = s.mod._pilas_get_nds_save_ptr(s.inst);
  const len = s.mod._pilas_get_nds_save_length(s.inst);
  if (!ptr || len <= 0) return null;
  return s.mod.HEAPU8.slice(ptr, ptr + len);
}

export function getWasmMelonNdsState(): Uint8Array | null {
  const s = session;
  if (!s || s.destroyed) return null;
  const ok = s.mod._pilas_save_state(s.inst);
  if (!ok) return null;
  const ptr = s.mod._pilas_get_state_ptr(s.inst);
  const len = s.mod._pilas_get_state_length(s.inst);
  if (!ptr || len <= 0) return null;
  const copy = s.mod.HEAPU8.slice(ptr, ptr + len);
  return isValidMelonDsState(copy) ? copy : null;
}

export function loadWasmMelonNdsState(bytes: Uint8Array): boolean {
  const s = session;
  if (!s || s.destroyed || !isValidMelonDsState(bytes)) return false;
  const ptr = allocBytes(s.mod, bytes);
  if (!ptr) return false;
  const ok = s.mod._pilas_load_state(s.inst, ptr, bytes.length);
  s.mod._free(ptr);
  if (ok) drawFrame(s);
  return ok === 1;
}

export function getWasmMelonNdsFps(): number {
  return session?.measuredFps ?? 60;
}

export function captureWasmMelonNdsScreenshot(): string | null {
  try {
    return session?.canvas ? session.canvas.toDataURL('image/jpeg', 0.85) : null;
  } catch {
    return null;
  }
}
