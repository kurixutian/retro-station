// Phase 6 — Compatibility, Optimization & Release Hardening
// Quality presets, diagnostics contract, leak/context-loss stress, cloud-sync exclusions.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  DEFAULT_RENDERER_QUALITY,
  detectRendererQuality,
  resolveRendererQuality,
  qualityFboScale,
  qualityShadowQuality,
  qualityParticles,
  getFrameContract,
  DEFAULT_TIER1_CONFIG,
} from '../src/renderer/types.ts';
import { DEFAULT_TIER2_CONFIG } from '../src/renderer/depthTypes.ts';
import { DEFAULT_TIER3_CONFIG } from '../src/renderer/hd2dTypes.ts';
import { buildIframeRendererScript } from '../src/renderer/iframeRendererScript.ts';
import { buildPlayerHtml } from '../src/services/emulator/playerBridge.ts';
import { isSyncableKey } from '../src/services/cloud/driveApi.ts';

// ---------------------------------------------------------------------------
// 1. Quality preset API (src/renderer/types.ts)
// ---------------------------------------------------------------------------

test('detectRendererQuality caps low-end GPUs and resolveRendererQuality takes the more restrictive preset', () => {
  assert.equal(DEFAULT_RENDERER_QUALITY, 'high');

  assert.equal(detectRendererQuality({ webglVersion: 0, maxTextureSize: 0, renderer: '', fallbackReason: null, qualityPreset: null }), 'low');
  assert.equal(detectRendererQuality({ webglVersion: 1, maxTextureSize: 8192, renderer: '', fallbackReason: null, qualityPreset: null }), 'low');
  assert.equal(detectRendererQuality({ webglVersion: 2, maxTextureSize: 2048, renderer: '', fallbackReason: null, qualityPreset: null }), 'medium');
  assert.equal(detectRendererQuality({ webglVersion: 2, maxTextureSize: 8192, renderer: '', fallbackReason: null, qualityPreset: null }), 'high');

  const lowCaps = { webglVersion: 2, maxTextureSize: 8192, renderer: '', fallbackReason: null, qualityPreset: 'low' };
  // User asks High but weak device caps to Low
  assert.equal(resolveRendererQuality('high', lowCaps), 'low');
  assert.equal(resolveRendererQuality('medium', lowCaps), 'low');
  // User preference can only lower, never raise past the detected cap
  assert.equal(resolveRendererQuality('low', { ...lowCaps, qualityPreset: 'high' }), 'low');
  // No capabilities detected -> pure user preference
  assert.equal(resolveRendererQuality('medium', null), 'medium');
});

test('quality tier scaling helpers pin Low/Medium/High resource budgets', () => {
  assert.equal(qualityFboScale('low'), 0.25);
  assert.equal(qualityFboScale('medium'), 0.45);
  assert.equal(qualityFboScale('high'), 0.6);
  assert.equal(qualityShadowQuality('low'), 'off');
  assert.equal(qualityShadowQuality('medium'), 'low');
  assert.equal(qualityShadowQuality('high'), 'medium');
  assert.equal(qualityParticles('low'), 0);
  assert.equal(qualityParticles('medium'), 0.35);
  assert.equal(qualityParticles('high'), 0.52);
});

// ---------------------------------------------------------------------------
// 2. Quality preset threading through buildPlayerHtml
// ---------------------------------------------------------------------------

test('buildPlayerHtml serializes the initial renderer quality preset into the iframe bootstrap', () => {
  const base = { tier1: { mode: 'tier1' } };
  assert.match(
    buildPlayerHtml('mgba', 'rom://x.gba', 'Test', { ...base, rendererQuality: 'low' }),
    /"rendererQuality":"low"/
  );
  assert.match(
    buildPlayerHtml('mgba', 'rom://x.gba', 'Test', { ...base, rendererQuality: 'medium' }),
    /"rendererQuality":"medium"/
  );
  // Invalid / missing values fall back to the documented default (High)
  assert.match(
    buildPlayerHtml('mgba', 'rom://x.gba', 'Test', { ...base, rendererQuality: 'ultra' }),
    /"rendererQuality":"high"/
  );
  assert.match(buildPlayerHtml('mgba', 'rom://x.gba', 'Test', { ...base }), /"rendererQuality":"high"/);
});

// ---------------------------------------------------------------------------
// 3. VM-executed renderer script: quality live-set + stress audit
// ---------------------------------------------------------------------------

function createHardeningMockEnv({ webgl2 = true, maxTextureSize = 8192, initialQuality } = {}) {
  const stats = {
    createdTextures: 0,
    deletedTextures: 0,
    createdBuffers: 0,
    deletedBuffers: 0,
    createdFbos: 0,
    deletedFbos: 0,
    createdRbs: 0,
    deletedRbs: 0,
    createdPrograms: 0,
    deletedPrograms: 0,
  };
  let texSeq = 1;
  let frameNum = 1;
  let rafSeq = 1;
  const activeRafs = new Map();
  const listeners = {};
  let overlayEl = null;
  const srcCanvas = {
    width: 240,
    height: 160,
    dataset: {},
    style: { display: 'block' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 320 }),
  };

  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, ELEMENT_ARRAY_BUFFER: 6, STATIC_DRAW: 7, FLOAT: 8,
    UNSIGNED_SHORT: 9, TRIANGLES: 4, TRIANGLE_STRIP: 5,
    DEPTH_TEST: 0x0b71, LEQUAL: 0x0203, DEPTH_BUFFER_BIT: 0x0100, COLOR_BUFFER_BIT: 0x4000,
    TEXTURE0: 0x84c0, TEXTURE1: 0x84c1, TEXTURE2: 0x84c2, TEXTURE3: 0x84c3,
    TEXTURE4: 0x84c4, TEXTURE5: 0x84c5,
    TEXTURE_2D: 0x0de1, TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, CLAMP_TO_EDGE: 0x812f,
    NEAREST: 0x2600, LINEAR: 0x2601, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240, FRAMEBUFFER: 0x8d40, RENDERBUFFER: 0x8d41,
    DEPTH_COMPONENT16: 0x81a5, COLOR_ATTACHMENT0: 0x8ce0, DEPTH_ATTACHMENT: 0x8d00,
    FRAMEBUFFER_COMPLETE: 0x8cd5, MAX_TEXTURE_SIZE: 0x0d33, RENDERER: 0x1f01,
    getParameter: (p) => (p === 0x0d33 ? maxTextureSize : 'MockMaliG720'),
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => { stats.createdPrograms++; return {}; },
    deleteProgram: () => { stats.deletedPrograms++; },
    attachShader: () => {},
    bindAttribLocation: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1i: () => {}, uniform1f: () => {}, uniform2f: () => {},
    uniform3f: () => {}, uniform4f: () => {}, uniformMatrix4fv: () => {},
    createBuffer: () => { stats.createdBuffers++; return {}; },
    deleteBuffer: () => { stats.deletedBuffers++; },
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    enable: () => {},
    disable: () => {},
    depthFunc: () => {},
    depthMask: () => {},
    createTexture: () => { stats.createdTextures++; return { id: texSeq++ }; },
    deleteTexture: () => { stats.deletedTextures++; },
    activeTexture: () => {},
    bindTexture: () => {},
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    texSubImage2D: () => {},
    createRenderbuffer: () => { stats.createdRbs++; return {}; },
    deleteRenderbuffer: () => { stats.deletedRbs++; },
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    createFramebuffer: () => { stats.createdFbos++; return {}; },
    deleteFramebuffer: () => { stats.deletedFbos++; },
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    framebufferRenderbuffer: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    viewport: () => {},
    clearColor: () => {},
    clear: () => {},
    drawArrays: () => {},
    drawElements: () => {},
  };

  const sandbox = {
    window: null,
    document: {
      body: {
        appendChild: (el) => { overlayEl = el; },
        removeChild: () => { overlayEl = null; },
      },
      documentElement: { appendChild: () => {} },
      createElement: () => ({
        width: 0,
        height: 0,
        dataset: {},
        style: { cssText: '', display: 'none', left: '', top: '', width: '', height: '' },
        setAttribute: () => {},
        addEventListener: (ev, fn) => { listeners[ev] = fn; },
        parentNode: null,
        getContext: (kind) => {
          if (kind === 'webgl2') return webgl2 ? gl : null;
          if (kind === 'webgl') return gl;
          return null;
        },
      }),
      querySelectorAll: () => [srcCanvas],
    },
    requestAnimationFrame: (cb) => {
      const id = rafSeq++;
      activeRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => { activeRafs.delete(id); },
    EJS_emulator: {
      canvas: srcCanvas,
      gameManager: { getFrameNum: () => frameNum },
    },
    devicePixelRatio: 1,
    Uint8Array, Uint16Array, Float32Array, ArrayBuffer,
    Math, Number, String, Boolean, Array, Date, isFinite, console,
  };
  sandbox.document.createElement = ((orig) => (tag) => {
    const el = orig(tag);
    el.parentNode = sandbox.document.body;
    return el;
  })(sandbox.document.createElement);
  sandbox.window = sandbox;

  const contract = getFrameContract('gba', true);
  const script = buildIframeRendererScript(
    contract,
    DEFAULT_TIER1_CONFIG,
    DEFAULT_TIER2_CONFIG,
    DEFAULT_TIER3_CONFIG,
    initialQuality
  );
  vm.runInNewContext(script, sandbox);

  return {
    sandbox,
    stats,
    gl,
    listeners,
    activeRafs,
    getOverlay: () => overlayEl,
    advanceFrame: () => { frameNum++; },
    stepRaf: () => {
      const next = activeRafs.entries().next().value;
      if (!next) return false;
      activeRafs.delete(next[0]);
      next[1]();
      return true;
    },
    assertNoLeaks: () => {
      assert.equal(activeRafs.size, 0);
      assert.equal(stats.createdFbos, stats.deletedFbos, 'FBO leak');
      assert.equal(stats.createdRbs, stats.deletedRbs, 'renderbuffer leak');
      assert.equal(stats.createdBuffers, stats.deletedBuffers, 'buffer leak');
      assert.equal(stats.createdTextures, stats.deletedTextures, 'texture leak');
      assert.equal(stats.createdPrograms, stats.deletedPrograms, 'program leak');
    },
  };
}

test('Initial quality preset is capped by detected GPU capability and reported in diagnostics', () => {
  // WebGL2 + 8192 max texture => detected 'high'; user 'low' wins because it is stricter
  const env = createHardeningMockEnv({ initialQuality: 'low' });
  env.sandbox.setRendererConfig({ mode: 'tier1' });
  const diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.capabilities.webglVersion, 2);
  assert.equal(diag.capabilities.qualityPreset, 'low');
  assert.equal(diag.config.rendererQuality, 'low');

  // Runtime quality switch via setRendererConfig is accepted and reported
  env.sandbox.setRendererConfig({ rendererQuality: 'medium' });
  const diag2 = env.sandbox.getRendererDiagnostics();
  assert.equal(diag2.config.rendererQuality, 'medium');
  // Detected cap is 'high', so effective reported preset becomes 'medium'
  assert.equal(diag2.capabilities.qualityPreset, 'medium');
  env.sandbox._destroyHdr3dShader();
  env.assertNoLeaks();
});

test('Repeated tier switching across all four modes x10 rounds leaks zero GPU resources', () => {
  const env = createHardeningMockEnv();
  const modes = ['original', 'tier1', 'tier2', 'tier3'];
  for (let round = 0; round < 10; round++) {
    for (const mode of modes) {
      env.sandbox.setRendererConfig({ mode });
      env.advanceFrame();
      env.stepRaf();
    }
  }
  const diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier3');
  env.sandbox._destroyHdr3dShader();
  env.assertNoLeaks();
});

test('WebGL context loss mid-Tier3 falls back to Original with a reason and recovers on restore', () => {
  const env = createHardeningMockEnv();
  env.sandbox.setRendererConfig({ mode: 'tier3' });
  env.advanceFrame();
  env.stepRaf();
  assert.equal(env.getOverlay().style.display, 'block');

  env.listeners.webglcontextlost({ preventDefault: () => {} });
  let diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.capabilities.fallbackReason, 'context-lost');
  assert.equal(env.getOverlay().style.display, 'none');
  assert.equal(env.activeRafs.size, 0);

  // Resources owned by the lost context are dropped with the context (driver-side),
  // not via gl.delete* — snapshot counters so the final leak check only covers the
  // post-restore context.
  const atLoss = { ...env.stats };

  // Restore: overlay comes back with the same requested mode (tier3) and reason cleared
  env.listeners.webglcontextrestored();
  diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.capabilities.fallbackReason, null);
  assert.equal(diag.effectiveMode, 'tier3');
  assert.equal(env.getOverlay().style.display, 'block');

  env.sandbox._destroyHdr3dShader();
  assert.equal(env.activeRafs.size, 0);
  // Post-restore context must be fully freed
  assert.equal(env.stats.createdFbos - atLoss.createdFbos, env.stats.deletedFbos - atLoss.deletedFbos, 'FBO leak');
  assert.equal(env.stats.createdRbs - atLoss.createdRbs, env.stats.deletedRbs - atLoss.deletedRbs, 'renderbuffer leak');
  assert.equal(env.stats.createdBuffers - atLoss.createdBuffers, env.stats.deletedBuffers - atLoss.deletedBuffers, 'buffer leak');
  assert.equal(env.stats.createdTextures - atLoss.createdTextures, env.stats.deletedTextures - atLoss.deletedTextures, 'texture leak');
  assert.equal(env.stats.createdPrograms - atLoss.createdPrograms, env.stats.deletedPrograms - atLoss.deletedPrograms, 'program leak');
});

test('Repeated game switching (destroy + rebuild renderer script x5) leaks zero GPU resources', () => {
  for (let i = 0; i < 5; i++) {
    const env = createHardeningMockEnv();
    env.sandbox.setRendererConfig({ mode: 'tier3', shadowQuality: 'medium' });
    env.advanceFrame();
    env.stepRaf();
    const diag = env.sandbox.getRendererDiagnostics();
    assert.equal(diag.effectiveMode, 'tier3');
    env.sandbox._destroyHdr3dShader();
    env.assertNoLeaks();
  }
});

// ---------------------------------------------------------------------------
// 4. Cloud-sync isolation of Phase 3/4 derived data
// ---------------------------------------------------------------------------

test('Derived ROM/profile/scene-pack/asset keys are excluded from cloud sync', () => {
  const excluded = [
    'enhanced:some-game',
    'enhanced_prev:some-game',
    'enhanced_tmp:some-game',
    'profile:pokemon-emerald',
    'scenepack:emerald-courtyard-pack',
    'asset:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    'srm_backup:some-game',
  ];
  for (const key of excluded) {
    assert.equal(isSyncableKey(key), false, `${key} must not sync to Drive appDataFolder`);
  }
  // Positive controls: core user data still syncs
  assert.equal(isSyncableKey('retro_games'), true);
  assert.equal(isSyncableKey('srm:some-game:slot'), true);
  assert.equal(isSyncableKey('rtc:some-game:slot'), true);
  assert.equal(isSyncableKey('rom:some-game'), true);
  assert.equal(isSyncableKey(''), false);
});
