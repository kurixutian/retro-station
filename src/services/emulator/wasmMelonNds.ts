const DS_WIDTH = 256;
const DS_HEIGHT = 384;
const DS_HALF_HEIGHT = 192;
const DS_FRAME_BYTES = DS_WIDTH * DS_HEIGHT * 4;
const HYBRID_WIDTH = 1024;
const HYBRID_HEIGHT = 576;
const MELON_STATE_MAJOR = 14;
const DS_FRAME_MS = 1000 / 59.8261;
const AUDIO_MAX_FRAMES = 4096;

export type WasmMelonNdsLayout = 'portrait' | 'hybrid' | 'hybrid-swapped';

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

interface GlBlitter {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  tex: WebGLTexture;
  vertexCount: number;
}

interface MelonSession {
  mod: any;
  inst: number;
  canvas: HTMLCanvasElement;
  layout: WasmMelonNdsLayout;
  glBlitter: GlBlitter | null;
  ctx2d: CanvasRenderingContext2D | null;
  offscreen2d: HTMLCanvasElement | null;
  offscreenCtx2d: CanvasRenderingContext2D | null;
  imageData: ImageData | null;
  audioCtx: AudioContext | null;
  audioNode: AudioWorkletNode | ScriptProcessorNode | null;
  audioBufPtr: number;
  fallbackQueue: Float32Array[];
  fallbackCurrent: Float32Array | null;
  fallbackOffset: number;
  unlockCleanup: (() => void) | null;
  contextLostHandler: ((e: Event) => void) | null;
  contextRestoredHandler: (() => void) | null;
  visibilityHandler: (() => void) | null;
  rafId: number;
  lastFrameTime: number;
  accumulatorMs: number;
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
let startSeq = 0;

function getMelonAssetUrl(file: string): string {
  const base = typeof document !== 'undefined' && document.baseURI
    ? document.baseURI
    : window.location.href;
  return new URL(`melonds/${file}`, base).href;
}

async function loadPilasModule(): Promise<any> {
  if (!cachedModulePromise) {
    const jsUrl = getMelonAssetUrl('pilas-melonds-core.js');
    cachedModulePromise = import(/* @vite-ignore */ jsUrl)
      .then((m) =>
        m.default({
          locateFile: (p: string) => getMelonAssetUrl(p),
        })
      )
      .catch((err) => {
        cachedModulePromise = null;
        throw err;
      });
  }
  return cachedModulePromise;
}

function allocBytes(mod: any, bytes: Uint8Array | null | undefined): number {
  if (!bytes || bytes.length === 0) return 0;
  const ptr = mod._malloc(bytes.length);
  if (!ptr) throw new Error('WASM OOM');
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

function clearAudioBuffer(s: MelonSession | null): void {
  if (!s) return;
  s.fallbackQueue.length = 0;
  s.fallbackCurrent = null;
  s.fallbackOffset = 0;
  if (s.audioNode && 'port' in s.audioNode && s.audioNode.port) {
    try {
      s.audioNode.port.postMessage({ type: 'clear' });
    } catch {}
  }
}

function attachScriptProcessorFallback(s: MelonSession, audioCtx: AudioContext): void {
  try {
    const proc = audioCtx.createScriptProcessor(1024, 0, 2);
    proc.onaudioprocess = (ev) => {
      const left = ev.outputBuffer.getChannelData(0);
      const right = ev.outputBuffer.getChannelData(1);
      if (s.destroyed || s.muted) {
        left.fill(0);
        right.fill(0);
        s.fallbackCurrent = null;
        s.fallbackOffset = 0;
        return;
      }
      for (let i = 0; i < left.length; i++) {
        if (!s.fallbackCurrent || s.fallbackOffset >= s.fallbackCurrent.length) {
          s.fallbackCurrent = s.fallbackQueue.shift() || null;
          s.fallbackOffset = 0;
        }
        if (s.fallbackCurrent) {
          left[i] = s.fallbackCurrent[s.fallbackOffset];
          right[i] = s.fallbackCurrent[s.fallbackOffset + 1] ?? s.fallbackCurrent[s.fallbackOffset];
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

  let audioCtx: AudioContext;
  try {
    audioCtx = new AudioCtx({ sampleRate: 48000, latencyHint: 'interactive' });
  } catch {
    audioCtx = new AudioCtx();
  }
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
      if (!s.audioBufPtr) {
        s.audioBufPtr = s.mod._malloc(AUDIO_MAX_FRAMES * 4);
      }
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
  if (!s.audioBufPtr) return;
  const frames = s.mod._pilas_pull_audio(s.inst, s.audioBufPtr, AUDIO_MAX_FRAMES);
  if (frames <= 0 || s.muted || !s.audioNode || !s.audioCtx || s.audioCtx.state !== 'running') return;
  const out = packMelonAudioSamples(s.mod.HEAP16 as Int16Array, s.audioBufPtr, frames);
  if ('port' in s.audioNode && s.audioNode.port) {
    s.audioNode.port.postMessage({ type: 'samples', samples: out }, [out.buffer]);
  } else {
    s.fallbackQueue.push(out);
    while (s.fallbackQueue.length > 8) s.fallbackQueue.shift();
  }
}

const PORTRAIT_VERTS = new Float32Array([
  -1,  1, 0, 0,
   1,  1, 1, 0,
  -1, -1, 0, 1,
  -1, -1, 0, 1,
   1,  1, 1, 0,
   1, -1, 1, 1,
]);

const HYBRID_VERTS = new Float32Array([
  // Big left 4:3 top screen (x: -1..0.5, y: -1..1, v: 0..0.5)
  -1.0,  1.0, 0, 0.0,
   0.5,  1.0, 1, 0.0,
  -1.0, -1.0, 0, 0.5,
  -1.0, -1.0, 0, 0.5,
   0.5,  1.0, 1, 0.0,
   0.5, -1.0, 1, 0.5,
  // Small top-right 4:3 bottom screen (x: 0.5..1.0, y: 1/3..1.0, v: 0.5..1.0)
   0.5,  1.0,     0, 0.5,
   1.0,  1.0,     1, 0.5,
   0.5,  1 / 3,   0, 1.0,
   0.5,  1 / 3,   0, 1.0,
   1.0,  1.0,     1, 0.5,
   1.0,  1 / 3,   1, 1.0,
]);

const HYBRID_SWAPPED_VERTS = new Float32Array([
  // Big left 4:3 bottom screen (x: -1..0.5, y: -1..1, v: 0.5..1.0)
  -1.0,  1.0, 0, 0.5,
   0.5,  1.0, 1, 0.5,
  -1.0, -1.0, 0, 1.0,
  -1.0, -1.0, 0, 1.0,
   0.5,  1.0, 1, 0.5,
   0.5, -1.0, 1, 1.0,
  // Small top-right 4:3 top screen (x: 0.5..1.0, y: 1/3..1.0, v: 0..0.5)
   0.5,  1.0,     0, 0.0,
   1.0,  1.0,     1, 0.0,
   0.5,  1 / 3,   0, 0.5,
   0.5,  1 / 3,   0, 0.5,
   1.0,  1.0,     1, 0.0,
   1.0,  1 / 3,   1, 0.5,
]);

function disposeGlBlitter(glBlitter: GlBlitter | null): void {
  if (!glBlitter) return;
  try {
    const { gl, tex, vbo, vao, program } = glBlitter;
    gl.deleteTexture(tex);
    gl.deleteBuffer(vbo);
    gl.deleteVertexArray(vao);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {}
}

function createGlBlitter(canvas: HTMLCanvasElement): GlBlitter | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
  });
  if (!gl) return null;

  const vsSrc = `#version 300 es
in vec2 a_pos;
in vec2 a_uv;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
  v_uv = a_uv;
}`;
  const fsSrc = `#version 300 es
precision highp float;
uniform sampler2D u_tex;
in vec2 v_uv;
out vec4 outColor;
void main() {
  outColor = texture(u_tex, v_uv);
}`;

  const compile = (type: number, src: string): WebGLShader | null => {
    const sh = gl.createShader(type);
    if (!sh) return null;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  };

  const vs = compile(gl.VERTEX_SHADER, vsSrc);
  const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const tex = gl.createTexture();
  if (!vao || !vbo || !tex) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    if (tex) gl.deleteTexture(tex);
    gl.deleteProgram(program);
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, PORTRAIT_VERTS, gl.STATIC_DRAW);

  const posLoc = gl.getAttribLocation(program, 'a_pos');
  const uvLoc = gl.getAttribLocation(program, 'a_uv');
  gl.enableVertexAttribArray(posLoc);
  gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
  gl.enableVertexAttribArray(uvLoc);
  gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);

  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, DS_WIDTH, DS_HEIGHT, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);

  gl.useProgram(program);
  const texLoc = gl.getUniformLocation(program, 'u_tex');
  if (texLoc) gl.uniform1i(texLoc, 0);
  gl.clearColor(0, 0, 0, 1);

  return { gl, program, vao, vbo, tex, vertexCount: 6 };
}

function applyCanvasLayout(s: MelonSession, layout: WasmMelonNdsLayout): void {
  s.layout = layout;
  const isHybrid = layout === 'hybrid' || layout === 'hybrid-swapped';
  const targetW = isHybrid ? HYBRID_WIDTH : DS_WIDTH;
  const targetH = isHybrid ? HYBRID_HEIGHT : DS_HEIGHT;
  if (s.canvas.width !== targetW) s.canvas.width = targetW;
  if (s.canvas.height !== targetH) s.canvas.height = targetH;

  if (s.glBlitter) {
    const { gl, vbo } = s.glBlitter;
    const verts =
      layout === 'hybrid-swapped'
        ? HYBRID_SWAPPED_VERTS
        : layout === 'hybrid'
          ? HYBRID_VERTS
          : PORTRAIT_VERTS;
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, verts, gl.STATIC_DRAW);
    s.glBlitter.vertexCount = isHybrid ? 12 : 6;
    gl.viewport(0, 0, targetW, targetH);
    gl.clear(gl.COLOR_BUFFER_BIT);
  } else if (s.ctx2d) {
    s.ctx2d.imageSmoothingEnabled = false;
    s.ctx2d.fillStyle = '#000000';
    s.ctx2d.fillRect(0, 0, targetW, targetH);
  }
}

function drawFrame(s: MelonSession): void {
  const ptr = s.mod._pilas_get_framebuffer_ptr(s.inst);
  const size = s.mod._pilas_get_framebuffer_size(s.inst);
  if (!ptr || size < DS_FRAME_BYTES) return;
  const frameBytes = s.mod.HEAPU8.subarray(ptr, ptr + DS_FRAME_BYTES);

  if (s.glBlitter) {
    const { gl, program, vao, tex, vertexCount } = s.glBlitter;
    gl.viewport(0, 0, s.canvas.width, s.canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindVertexArray(vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, DS_WIDTH, DS_HEIGHT, gl.RGBA, gl.UNSIGNED_BYTE, frameBytes);
    gl.drawArrays(gl.TRIANGLES, 0, vertexCount);
    return;
  }

  if (s.ctx2d && s.imageData) {
    s.imageData.data.set(frameBytes);
    if ((s.layout === 'hybrid' || s.layout === 'hybrid-swapped') && s.offscreen2d && s.offscreenCtx2d) {
      const swapped = s.layout === 'hybrid-swapped';
      s.offscreenCtx2d.putImageData(s.imageData, 0, 0);
      s.ctx2d.imageSmoothingEnabled = false;
      s.ctx2d.fillStyle = '#000000';
      s.ctx2d.fillRect(0, 0, HYBRID_WIDTH, HYBRID_HEIGHT);
      s.ctx2d.drawImage(s.offscreen2d, 0, swapped ? DS_HALF_HEIGHT : 0, DS_WIDTH, DS_HALF_HEIGHT, 0, 0, 768, HYBRID_HEIGHT);
      s.ctx2d.drawImage(s.offscreen2d, 0, swapped ? 0 : DS_HALF_HEIGHT, DS_WIDTH, DS_HALF_HEIGHT, 768, 0, 256, 192);
    } else {
      s.ctx2d.putImageData(s.imageData, 0, 0);
    }
  }
}

function tick(now: number): void {
  const s = session;
  if (!s || s.destroyed) return;
  s.rafId = requestAnimationFrame(tick);
  if (s.paused) {
    s.lastFrameTime = now;
    s.accumulatorMs = 0;
    return;
  }

  const rawElapsed = now - s.lastFrameTime;
  s.lastFrameTime = now;
  if (rawElapsed <= 0) return;

  const elapsed = Math.min(rawElapsed, DS_FRAME_MS * 2);
  const ff = s.ffSpeed > 1 ? s.ffSpeed : 1;
  const maxSteps = Math.min(16, Math.max(2, Math.round(s.ffSpeed > 1 ? s.ffSpeed : 2)));
  s.accumulatorMs += elapsed * ff;
  const maxAccum = DS_FRAME_MS * maxSteps;
  if (s.accumulatorMs > maxAccum) s.accumulatorMs = maxAccum;

  let executedSteps = 0;
  const budgetStart = performance.now();
  while (s.accumulatorMs >= DS_FRAME_MS && executedSteps < maxSteps) {
    if (executedSteps > 0 && performance.now() - budgetStart >= 12) {
      s.accumulatorMs = Math.min(s.accumulatorMs, DS_FRAME_MS);
      break;
    }
    s.mod._pilas_run_frame(s.inst);
    pumpAudio(s);
    s.accumulatorMs -= DS_FRAME_MS;
    executedSteps++;
  }
  if (executedSteps > 0) {
    drawFrame(s);
    s.fpsFrames += executedSteps;
  }

  if (now - s.fpsLastTs >= 500) {
    s.measuredFps = Math.max(0, Math.round((s.fpsFrames * 1000) / (now - s.fpsLastTs)));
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
  layout?: WasmMelonNdsLayout;
}

export async function startWasmMelonNds(opts: StartWasmMelonNdsOpts): Promise<void> {
  stopWasmMelonNds();
  const mySeq = ++startSeq;

  const {
    canvas,
    romBytes,
    romName = 'game.nds',
    initialSram,
    initialState,
    muted = false,
    layout = 'portrait',
  } = opts;
  const isHybridInit = layout === 'hybrid' || layout === 'hybrid-swapped';
  canvas.width = isHybridInit ? HYBRID_WIDTH : DS_WIDTH;
  canvas.height = isHybridInit ? HYBRID_HEIGHT : DS_HEIGHT;

  const glBlitter = createGlBlitter(canvas);
  let ctx2d: CanvasRenderingContext2D | null = null;
  let offscreen2d: HTMLCanvasElement | null = null;
  let offscreenCtx2d: CanvasRenderingContext2D | null = null;
  let imageData: ImageData | null = null;
  if (!glBlitter) {
    ctx2d = canvas.getContext('2d', { alpha: false });
    if (!ctx2d) throw new Error('Canvas WebGL2 and 2D contexts unavailable');
    offscreen2d = document.createElement('canvas');
    offscreen2d.width = DS_WIDTH;
    offscreen2d.height = DS_HEIGHT;
    offscreenCtx2d = offscreen2d.getContext('2d');
    imageData = ctx2d.createImageData(DS_WIDTH, DS_HEIGHT);
  }

  let mod: any;
  try {
    mod = await loadPilasModule();
  } catch (err) {
    disposeGlBlitter(glBlitter);
    throw err;
  }
  if (mySeq !== startSeq) {
    disposeGlBlitter(glBlitter);
    return;
  }

  const inst = mod._pilas_create();
  if (!inst) {
    disposeGlBlitter(glBlitter);
    throw new Error('Failed to create melonDS WASM instance');
  }

  let romPtr = 0;
  let savePtr = 0;
  let namePtr = 0;
  let ok = 0;
  try {
    romPtr = allocBytes(mod, romBytes);
    savePtr = allocBytes(mod, initialSram);
    namePtr = allocCString(mod, romName);
    ok = mod._pilas_load_rom(
      inst,
      romPtr,
      romBytes.length,
      savePtr,
      initialSram ? initialSram.length : 0,
      namePtr
    );
  } catch (err) {
    try { mod._pilas_destroy(inst); } catch {}
    disposeGlBlitter(glBlitter);
    throw err;
  } finally {
    if (romPtr) mod._free(romPtr);
    if (savePtr) mod._free(savePtr);
    if (namePtr) mod._free(namePtr);
  }

  if (!ok) {
    mod._pilas_destroy(inst);
    disposeGlBlitter(glBlitter);
    throw new Error('melonDS WASM failed to load NDS ROM');
  }

  if (typeof mod._pilas_set_rtc === 'function') {
    const d = new Date();
    mod._pilas_set_rtc(inst, d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds());
  }

  if (initialState && isValidMelonDsState(initialState)) {
    let stPtr = 0;
    try {
      stPtr = allocBytes(mod, initialState);
      if (stPtr) {
        mod._pilas_load_state(inst, stPtr, initialState.length);
      }
    } catch (err) {
      try { mod._pilas_destroy(inst); } catch {}
      disposeGlBlitter(glBlitter);
      throw err;
    } finally {
      if (stPtr) mod._free(stPtr);
    }
  }

  const now = performance.now();
  const nextSession: MelonSession = {
    mod,
    inst,
    canvas,
    layout,
    glBlitter,
    ctx2d,
    offscreen2d,
    offscreenCtx2d,
    imageData,
    audioCtx: null,
    audioNode: null,
    audioBufPtr: 0,
    fallbackQueue: [],
    fallbackCurrent: null,
    fallbackOffset: 0,
    unlockCleanup: null,
    contextLostHandler: null,
    contextRestoredHandler: null,
    visibilityHandler: null,
    rafId: 0,
    lastFrameTime: now,
    accumulatorMs: 0,
    keyMask: 0xfff,
    paused: false,
    ffSpeed: 1,
    muted,
    fpsFrames: 0,
    fpsLastTs: now,
    measuredFps: 60,
    destroyed: false,
  };

  if (glBlitter) {
    const onContextLost = (e: Event) => {
      e.preventDefault();
      if (nextSession.destroyed) return;
      nextSession.glBlitter = null;
    };
    const onContextRestored = () => {
      if (nextSession.destroyed) return;
      const rebuilt = createGlBlitter(nextSession.canvas);
      if (rebuilt) {
        nextSession.glBlitter = rebuilt;
        applyCanvasLayout(nextSession, nextSession.layout);
        drawFrame(nextSession);
      }
    };
    nextSession.contextLostHandler = onContextLost;
    nextSession.contextRestoredHandler = onContextRestored;
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);
  }

  if (typeof document !== 'undefined') {
    const onVisibility = () => {
      if (nextSession.destroyed) return;
      nextSession.lastFrameTime = performance.now();
      nextSession.accumulatorMs = 0;
    };
    nextSession.visibilityHandler = onVisibility;
    document.addEventListener('visibilitychange', onVisibility);
  }

  session = nextSession;
  applyCanvasLayout(nextSession, layout);
  initAudio(nextSession).catch((err) => {
    console.error('[wasmMelonNds] initAudio failed:', err);
  });
  nextSession.rafId = requestAnimationFrame(tick);
}

export function setWasmMelonNdsLayout(layout: WasmMelonNdsLayout): void {
  const s = session;
  if (!s || s.destroyed || s.layout === layout) return;
  applyCanvasLayout(s, layout);
  drawFrame(s);
}

export function stopWasmMelonNds(): void {
  startSeq++;
  const s = session;
  session = null;
  if (!s) return;
  s.destroyed = true;
  if (s.unlockCleanup) {
    try { s.unlockCleanup(); } catch {}
  }
  if (s.contextLostHandler) {
    try { s.canvas.removeEventListener('webglcontextlost', s.contextLostHandler); } catch {}
    s.contextLostHandler = null;
  }
  if (s.contextRestoredHandler) {
    try { s.canvas.removeEventListener('webglcontextrestored', s.contextRestoredHandler); } catch {}
    s.contextRestoredHandler = null;
  }
  if (s.visibilityHandler && typeof document !== 'undefined') {
    try { document.removeEventListener('visibilitychange', s.visibilityHandler); } catch {}
    s.visibilityHandler = null;
  }
  if (s.rafId) cancelAnimationFrame(s.rafId);
  if (s.glBlitter) {
    disposeGlBlitter(s.glBlitter);
    s.glBlitter = null;
  }
  if (s.audioNode) {
    if ('onaudioprocess' in s.audioNode) {
      try { (s.audioNode as ScriptProcessorNode).onaudioprocess = null; } catch {}
    }
    try { s.audioNode.disconnect(); } catch {}
  }
  clearAudioBuffer(s);
  if (s.audioCtx) {
    try { s.audioCtx.close(); } catch {}
  }
  if (s.audioBufPtr) {
    try { s.mod._free(s.audioBufPtr); } catch {}
  }
  try { s.mod._pilas_destroy(s.inst); } catch {}
}

export function pauseWasmMelonNds(): void {
  if (session) {
    session.paused = true;
    clearAudioBuffer(session);
  }
}

export function resumeWasmMelonNds(): void {
  if (session) {
    session.paused = false;
    session.lastFrameTime = performance.now();
    session.accumulatorMs = 0;
    unlockWasmMelonNdsAudio();
  }
}

export function setWasmMelonNdsMuted(muted: boolean): void {
  if (session) {
    session.muted = muted;
    if (muted) clearAudioBuffer(session);
  }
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

export function sendWasmMelonNdsBottomTouch(u: number, v: number, pressed: boolean): void {
  const s = session;
  if (!s || s.destroyed) return;
  if (pressed) unlockWasmMelonNdsAudio();
  if (!pressed) {
    s.mod._pilas_set_touch(s.inst, 0, 0, 0);
    return;
  }
  const x = Math.min(DS_WIDTH - 1, Math.max(0, Math.floor(u * DS_WIDTH)));
  const y = Math.min(DS_HALF_HEIGHT - 1, Math.max(0, Math.floor(v * DS_HALF_HEIGHT)));
  s.mod._pilas_set_touch(s.inst, x, y, 1);
}

export function sendWasmMelonNdsTouch(normX: number, normY: number, pressed: boolean): void {
  const s = session;
  if (!s || s.destroyed) return;
  if (pressed) unlockWasmMelonNdsAudio();
  if (!pressed) {
    s.mod._pilas_set_touch(s.inst, 0, 0, 0);
    return;
  }
  if (s.layout === 'hybrid') {
    if (normX < 0.75 || normX > 1 || normY < 0 || normY > 1 / 3) {
      s.mod._pilas_set_touch(s.inst, 0, 0, 0);
      return;
    }
    sendWasmMelonNdsBottomTouch((normX - 0.75) / 0.25, normY * 3, true);
    return;
  }
  if (s.layout === 'hybrid-swapped') {
    if (normX < 0 || normX > 0.75 || normY < 0 || normY > 1) {
      s.mod._pilas_set_touch(s.inst, 0, 0, 0);
      return;
    }
    sendWasmMelonNdsBottomTouch(normX / 0.75, normY, true);
    return;
  }
  const x = Math.min(DS_WIDTH - 1, Math.floor(normX * DS_WIDTH));
  const y = Math.min(DS_HEIGHT - 1, Math.floor(normY * DS_HEIGHT));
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
  let ptr = 0;
  try {
    ptr = allocBytes(s.mod, bytes);
    if (!ptr) return false;
    const ok = s.mod._pilas_load_state(s.inst, ptr, bytes.length);
    if (ok) {
      clearAudioBuffer(s);
      drawFrame(s);
    }
    return ok === 1;
  } catch {
    return false;
  } finally {
    if (ptr) s.mod._free(ptr);
  }
}

export function getWasmMelonNdsFps(): number {
  return session?.measuredFps ?? 60;
}

export function captureWasmMelonNdsScreenshot(): string | null {
  try {
    const s = session;
    if (!s || s.destroyed || !s.canvas) return null;
    drawFrame(s);
    const src = s.canvas;
    const maxW = 320;
    let w = src.width || maxW;
    let h = src.height || 240;
    if (w > maxW) {
      const scale = maxW / w;
      w = Math.round(w * scale);
      h = Math.round(h * scale);
    }
    const thumb = document.createElement('canvas');
    thumb.width = w;
    thumb.height = h;
    const ctx = thumb.getContext('2d');
    if (ctx) {
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(src, 0, 0, w, h);
      return thumb.toDataURL('image/jpeg', 0.85);
    }
    return src.toDataURL('image/jpeg', 0.85);
  } catch {
    return null;
  }
}
