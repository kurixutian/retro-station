import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  DEFAULT_TIER1_CONFIG,
  getFrameContract,
  resolveTier1Config,
} from '../src/renderer/types.ts';
import {
  TIER1_BRIGHT_PASS_FRAGMENT_SHADER,
  TIER1_BLUR_FRAGMENT_SHADER,
  TIER1_COMPOSITE_FRAGMENT_SHADER,
} from '../src/renderer/shaders/tier1Shaders.ts';
import { buildIframeRendererScript } from '../src/renderer/iframeRendererScript.ts';
import { getComputedGameFilter } from '../src/constants/shaders.ts';

test('getFrameContract defines native dimensions and per-core color flags', () => {
  const gba = getFrameContract('mgba', true);
  assert.equal(gba.nativeWidth, 240);
  assert.equal(gba.nativeHeight, 160);
  assert.equal(gba.coreColorCorrection, true);

  const gbaRaw = getFrameContract('gba', false);
  assert.equal(gbaRaw.coreColorCorrection, false);

  const gbc = getFrameContract('gambatte', true);
  assert.equal(gbc.nativeWidth, 160);
  assert.equal(gbc.nativeHeight, 144);
  assert.equal(gbc.coreColorCorrection, false);
});

test('resolveTier1Config migrates legacy hdr3d, merges perGame overrides, and clamps ranges', () => {
  assert.deepEqual(resolveTier1Config(null), DEFAULT_TIER1_CONFIG);

  const migrated = resolveTier1Config({ hdr3d: true, colorProfile: 'vivid', colorCorrection: true });
  assert.equal(migrated.mode, 'tier1');
  assert.equal(migrated.colorProfile, 'vivid');
  assert.equal(migrated.scalingMode, 'nearest');
  assert.equal(migrated.sharpen, 0);
  assert.equal(migrated.bloom, 0);

  const clamped = resolveTier1Config({
    visualMode: 'tier1',
    sharpen: 9,
    bloom: -2,
    vignette: 5,
    colorProfile: 'punch',
    colorCorrection: false,
  });
  assert.equal(clamped.sharpen, 0.5);
  assert.equal(clamped.bloom, 0);
  assert.equal(clamped.vignette, 0.25);
  assert.equal(clamped.colorProfile, 'off');

  const withGameOverride = resolveTier1Config(
    {
      visualMode: 'original',
      scalingMode: 'nearest',
      perGame: {
        rom_0xabc: { visualMode: 'tier1', integerScale: true, bloom: 0.15 },
      },
    },
    'rom_0xabc'
  );
  assert.equal(withGameOverride.mode, 'tier1');
  assert.equal(withGameOverride.integerScale, true);
  assert.equal(withGameOverride.bloom, 0.15);
});

test('getComputedGameFilter prevents double color grading in Original and WebGL Tier 1 modes', () => {
  assert.equal(
    getComputedGameFilter({ visualMode: 'original', colorProfile: 'vivid', colorCorrection: true }),
    'none'
  );
  assert.equal(
    getComputedGameFilter({ visualMode: 'tier1', colorProfile: 'punch', colorCorrection: true }),
    'none'
  );
  assert.match(
    getComputedGameFilter({
      visualMode: 'tier1',
      colorProfile: 'vivid',
      colorCorrection: true,
      _webglFallback: true,
    }),
    /contrast\(1\.08\) saturate\(1\.16\)/
  );
});

test('Tier 1 GLSL shaders remove washed-out heuristics and enforce single linear-sRGB conversion', () => {
  const allGlsl =
    TIER1_BRIGHT_PASS_FRAGMENT_SHADER +
    '\n' +
    TIER1_BLUR_FRAGMENT_SHADER +
    '\n' +
    TIER1_COMPOSITE_FRAGMENT_SHADER;

  assert.ok(!/acesFilm/.test(allGlsl), 'must not force ACES tone mapping on retro RGB');
  assert.ok(!/dof\s*\*\s*0\.86/.test(allGlsl), 'must not apply 86% screen-Y blur');
  assert.ok(!/occTap/.test(allGlsl), 'must not smear luma-edge fake shadows');
  assert.ok(!/rayMask/.test(allGlsl), 'must not wash upper-left with sinusoidal sunbeams');
  assert.ok(!/0\.94\+0\.06\*v/.test(allGlsl), 'must not warp pixel grid with trapezoid UV');

  // Composite shader fast-path preserves exact neutral sRGB pixels
  assert.match(
    TIER1_COMPOSITE_FRAGMENT_SHADER,
    /if\(u_bloom<=0\.001&&u_colorProfile<0\.5&&u_vignette<=0\.001\)/
  );
});

function createMockRuntime({ webgl2 = true, linkOk = true, rectW = 540, rectH = 375, dpr = 2 } = {}) {
  const listeners = {};
  const glCalls = { texImage2D: 0, texSubImage2D: 0, drawArrays: 0, viewports: [] };
  let rafSeq = 1;
  const activeRafs = new Map();
  let frameNum = 10;

  const srcCanvas = {
    width: 240,
    height: 160,
    dataset: {},
    style: { display: 'block' },
    getBoundingClientRect: () => ({ left: 10, top: 20, width: rectW, height: rectH }),
  };

  let overlayEl = null;

  const makeGl = () => ({
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE_2D: 0x0de1,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    CLAMP_TO_EDGE: 0x812f,
    NEAREST: 0x2600,
    LINEAR: 0x2601,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    COLOR_BUFFER_BIT: 0x4000,
    TRIANGLE_STRIP: 0x0005,
    MAX_TEXTURE_SIZE: 0x0d33,
    RENDERER: 0x1f01,
    getParameter: (p) => (p === 0x0d33 ? 8192 : 'Mali-G720 MC7'),
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    bindAttribLocation: () => {},
    linkProgram: () => {},
    getProgramParameter: () => linkOk,
    deleteProgram: () => {},
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    pixelStorei: () => {},
    texImage2D: () => {
      glCalls.texImage2D++;
    },
    texSubImage2D: () => {
      glCalls.texSubImage2D++;
    },
    createFramebuffer: () => ({}),
    deleteFramebuffer: () => {},
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    viewport: (x, y, w, h) => {
      glCalls.viewports.push([x, y, w, h]);
    },
    clearColor: () => {},
    clear: () => {},
    drawArrays: () => {
      glCalls.drawArrays++;
    },
  });

  const glInstance = makeGl();

  const document = {
    body: {
      appendChild: (el) => {
        overlayEl = el;
      },
      removeChild: () => {
        overlayEl = null;
      },
    },
    createElement: (tag) => {
      assert.equal(tag, 'canvas');
      const el = {
        width: 0,
        height: 0,
        dataset: {},
        style: { cssText: '', display: 'none', left: '', top: '', width: '', height: '' },
        parentNode: null,
        setAttribute: () => {},
        addEventListener: (ev, fn) => {
          listeners[ev] = fn;
        },
        getContext: (type) => {
          if (type === 'webgl2') return webgl2 ? glInstance : null;
          if (type === 'webgl') return glInstance;
          return null;
        },
      };
      el.parentNode = document.body;
      return el;
    },
    querySelectorAll: () => [srcCanvas],
  };

  const sandbox = {
    window: null,
    document,
    Float32Array,
    Uint8Array,
    Number,
    Math,
    String,
    console,
    isFinite,
    devicePixelRatio: dpr,
    requestAnimationFrame: (cb) => {
      const id = rafSeq++;
      activeRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => {
      activeRafs.delete(id);
    },
    EJS_emulator: {
      canvas: srcCanvas,
      gameManager: {
        getFrameNum: () => frameNum,
      },
    },
  };
  sandbox.window = sandbox;

  const script = buildIframeRendererScript(getFrameContract('gba', true), DEFAULT_TIER1_CONFIG);
  vm.runInNewContext(script, sandbox);

  return {
    window: sandbox.window,
    glCalls,
    activeRafs,
    listeners,
    getOverlay: () => overlayEl,
    advanceFrame: () => {
      frameNum++;
    },
    stepRaf: () => {
      const next = activeRafs.entries().next().value;
      if (!next) return false;
      activeRafs.delete(next[0]);
      next[1]();
      return true;
    },
  };
}

test('Iframe renderer probes WebGL2, skips redundant frame uploads, and halts rAF when paused', () => {
  const env = createMockRuntime({ webgl2: true });
  env.window.setRendererConfig({ mode: 'tier1', integerScale: true });

  const diag1 = env.window.getRendererDiagnostics();
  assert.equal(diag1.capabilities.webglVersion, 2);
  assert.equal(diag1.capabilities.maxTextureSize, 8192);
  assert.equal(env.getOverlay().style.display, 'block');
  // 540x375 * dpr(2) = 1080x750 -> integer scale for 240x160 is 4x = 960x640 centered at (60, 55)
  assert.deepEqual(Array.from(diag1.viewport), [60, 55, 960, 640]);

  const uploadsAfterInit = env.glCalls.texImage2D + env.glCalls.texSubImage2D;
  const drawsAfterInit = env.glCalls.drawArrays;

  // Step rAF without advancing emulator frame -> zero GPU uploads or draws!
  assert.equal(env.stepRaf(), true);
  assert.equal(env.glCalls.texImage2D + env.glCalls.texSubImage2D, uploadsAfterInit);
  assert.equal(env.glCalls.drawArrays, drawsAfterInit);

  // Advance emulator frame -> uploads via texSubImage2D and draws once
  env.advanceFrame();
  assert.equal(env.stepRaf(), true);
  assert.equal(env.glCalls.texSubImage2D, 1);
  assert.equal(env.glCalls.drawArrays, drawsAfterInit + 1);

  // Pausing stops rAF loop completely
  env.window._setRendererPaused(true);
  assert.equal(env.activeRafs.size, 0);

  // Switching back to original hides overlay and keeps rAF at 0
  env.window.setRendererConfig({ mode: 'original' });
  assert.equal(env.getOverlay().style.display, 'none');
  assert.equal(env.activeRafs.size, 0);
});

test('Iframe renderer falls back cleanly to original output on shader link failure and context loss', () => {
  const broken = createMockRuntime({ webgl2: false, linkOk: false });
  broken.window.setRendererConfig({ mode: 'tier1' });
  const brokenDiag = broken.window.getRendererDiagnostics();
  assert.equal(brokenDiag.capabilities.webglVersion, 1);
  assert.equal(brokenDiag.capabilities.fallbackReason, 'program-link-failed');
  assert.equal(broken.getOverlay().style.display, 'none');
  assert.equal(broken.activeRafs.size, 0);

  // Context loss & restoration on a healthy WebGL2 instance
  const healthy = createMockRuntime({ webgl2: true, linkOk: true });
  healthy.window.setRendererConfig({ mode: 'tier1' });
  assert.equal(healthy.getOverlay().style.display, 'block');

  healthy.listeners.webglcontextlost({ preventDefault: () => {} });
  assert.equal(healthy.getOverlay().style.display, 'none');
  assert.equal(healthy.activeRafs.size, 0);

  healthy.listeners.webglcontextrestored();
  assert.equal(healthy.getOverlay().style.display, 'block');
  assert.equal(healthy.window.getRendererDiagnostics().capabilities.fallbackReason, null);
});
