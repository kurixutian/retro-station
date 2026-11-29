import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  validateDepthPack,
  clampTier2Config,
} from '../src/renderer/depthTypes.ts';
import {
  createSyntheticDepthPack,
  estimateDraftDepthMapOffline,
} from '../src/renderer/depthFixtures.ts';
import { TIER2_COMPOSITE_FRAGMENT_SHADER } from '../src/renderer/shaders/tier2Shaders.ts';
import {
  getFrameContract,
  resolveTier1Config,
  resolveTier2Config,
} from '../src/renderer/types.ts';
import { buildIframeRendererScript } from '../src/renderer/iframeRendererScript.ts';

test('validateDepthPack accepts synthetic fixture and rejects truncated, mismatched, or oversized buffers', () => {
  const valid = createSyntheticDepthPack(240, 160, 'emerald-test');
  const res = validateDepthPack(valid, 2048);
  assert.equal(res.ok, true);
  assert.equal(res.error, null);
  assert.equal(res.normalized.id, 'emerald-test');
  assert.equal(res.normalized.width, 240);
  assert.equal(res.normalized.height, 160);
  assert.equal(res.normalized.isTestFixture, true);

  // Missing bundle
  assert.equal(validateDepthPack(null).ok, false);

  // Truncated depth bytes
  const truncated = {
    id: 'bad-trunc',
    version: '1.0.0',
    depthMap: { width: 16, height: 16, data: new Uint8Array(100) },
  };
  const truncRes = validateDepthPack(truncated);
  assert.equal(truncRes.ok, false);
  assert.match(truncRes.error, /byte length mismatch/);

  // Oversized texture against GPU maxTextureSize
  const overRes = validateDepthPack(valid, 128);
  assert.equal(overRes.ok, false);
  assert.match(overRes.error, /exceed max/);

  // Mismatched mask aspect ratio
  const badMask = {
    id: 'bad-aspect',
    version: '1.0.0',
    depthMap: { width: 240, height: 160, data: new Uint8Array(240 * 160 * 4) },
    maskMap: { width: 160, height: 160, data: new Uint8Array(160 * 160 * 4) },
  };
  const maskRes = validateDepthPack(badMask);
  assert.equal(maskRes.ok, false);
  assert.match(maskRes.error, /aspect ratio mismatch/);
});

test('clampTier2Config and resolveTier2Config enforce profile-level safety caps', () => {
  const clamped = clampTier2Config(
    {
      dofStrength: 0.9,
      fogStrength: 0.9,
      parallaxStrength: 0.2,
      lightStrength: 0.9,
      focusDistance: 1.5,
      focusRange: 0.001,
    },
    { maxDof: 0.25, maxFog: 0.3, maxParallax: 0.015, maxLight: 0.2 }
  );
  assert.equal(clamped.dofStrength, 0.25);
  assert.equal(clamped.fogStrength, 0.3);
  assert.equal(clamped.parallaxStrength, 0.015);
  assert.equal(clamped.lightStrength, 0.2);
  assert.equal(clamped.focusDistance, 1);
  assert.equal(clamped.focusRange, 0.05);

  const t1 = resolveTier1Config({ visualMode: 'tier2' });
  assert.equal(t1.mode, 'tier2');
  const t2 = resolveTier2Config({ dofStrength: 0.3, debugDepth: true });
  assert.equal(t2.dofStrength, 0.3);
  assert.equal(t2.debugDepth, true);
});

test('Synthetic fixture encodes X-varying foreground columns plus UI and sprite protection masks', () => {
  const pack = createSyntheticDepthPack(240, 160);
  const w = 240;
  const depthAt = (x, y) => pack.depthMap.data[(y * w + x) * 4];
  const maskRAt = (x, y) => pack.maskMap.data[(y * w + x) * 4];
  const maskGAt = (x, y) => pack.maskMap.data[(y * w + x) * 4 + 1];

  // Near left column vs center ground at same Y=110 proves 2D depth (not screen-Y ramp)
  assert.ok(depthAt(16, 110) < depthAt(120, 110));
  // Far top horizon is deeper (larger depth value) than midground
  assert.ok(depthAt(120, 16) > depthAt(120, 80));
  // Bottom HUD bar has UI protection R=255
  assert.equal(maskRAt(120, 148), 255);
  // Center character region has sprite protection G=255
  assert.equal(maskGAt(120, 80), 255);

  // Offline authoring helper produces valid RGBA8 draft buffer and rejects bad input
  const draft = estimateDraftDepthMapOffline(new Uint8Array(16 * 16 * 4), 16, 16);
  assert.equal(draft.byteLength, 16 * 16 * 4);
  assert.throws(() => estimateDraftDepthMapOffline(new Uint8Array(10), 16, 16));
});

test('Tier 2 GLSL composite shader uses supplied depth/mask maps and contains zero screen-Y DoF heuristics', () => {
  assert.match(TIER2_COMPOSITE_FRAGMENT_SHADER, /uniform sampler2D u_depthTex;/);
  assert.match(TIER2_COMPOSITE_FRAGMENT_SHADER, /uniform sampler2D u_maskTex;/);
  assert.match(TIER2_COMPOSITE_FRAGMENT_SHADER, /uniform sampler2D u_normalTex;/);
  assert.match(TIER2_COMPOSITE_FRAGMENT_SHADER, /abs\(depth-u_dofParams\.y\)/);
  assert.match(TIER2_COMPOSITE_FRAGMENT_SHADER, /\(1\.0-uiMask\)\*\(1\.0-spriteProtect\)/);
  assert.ok(!/abs\(v-0\.47\)/.test(TIER2_COMPOSITE_FRAGMENT_SHADER));
  assert.ok(!/acesFilm/.test(TIER2_COMPOSITE_FRAGMENT_SHADER));
});

function createTier2MockEnv() {
  const stats = {
    createdTextures: 0,
    deletedTextures: 0,
    createdFbos: 0,
    deletedFbos: 0,
    uniforms: {},
  };
  let overlayEl = null;
  let frameNum = 1;
  const activeRafs = new Map();
  let rafSeq = 1;

  const srcCanvas = {
    width: 240,
    height: 160,
    dataset: {},
    style: { display: 'block' },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 480, height: 320 }),
  };

  const gl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    STATIC_DRAW: 6,
    FLOAT: 7,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE4: 0x84c4,
    TEXTURE5: 0x84c5,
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
    getParameter: (p) => (p === 0x0d33 ? 4096 : 'MockGPU'),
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
    getProgramParameter: () => true,
    deleteProgram: () => {},
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1i: () => {},
    uniform1f: (loc, v) => {
      if (loc) stats.uniforms[loc.name] = v;
    },
    uniform2f: (loc, x, y) => {
      if (loc) stats.uniforms[loc.name] = [x, y];
    },
    uniform3f: (loc, x, y, z) => {
      if (loc) stats.uniforms[loc.name] = [x, y, z];
    },
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    deleteBuffer: () => {},
    createTexture: () => {
      stats.createdTextures++;
      return {};
    },
    deleteTexture: () => {
      stats.deletedTextures++;
    },
    activeTexture: () => {},
    bindTexture: () => {},
    texParameteri: () => {},
    pixelStorei: () => {},
    texImage2D: () => {},
    texSubImage2D: () => {},
    createFramebuffer: () => {
      stats.createdFbos++;
      return {};
    },
    deleteFramebuffer: () => {
      stats.deletedFbos++;
    },
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    viewport: () => {},
    clearColor: () => {},
    clear: () => {},
    drawArrays: () => {},
  };

  const document = {
    body: {
      appendChild: (el) => {
        overlayEl = el;
      },
      removeChild: () => {
        overlayEl = null;
      },
    },
    createElement: () => ({
      width: 0,
      height: 0,
      dataset: {},
      style: { cssText: '', display: 'none', left: '', top: '', width: '', height: '' },
      parentNode: { removeChild: () => {} },
      setAttribute: () => {},
      addEventListener: () => {},
      getContext: (t) => (t === 'webgl2' ? gl : null),
    }),
    querySelectorAll: () => [srcCanvas],
  };

  const sandbox = {
    window: null,
    document,
    Float32Array,
    Uint8Array,
    ArrayBuffer,
    Array,
    Number,
    Math,
    String,
    console,
    isFinite,
    devicePixelRatio: 2,
    requestAnimationFrame: (cb) => {
      const id = rafSeq++;
      activeRafs.set(id, cb);
      return id;
    },
    cancelAnimationFrame: (id) => activeRafs.delete(id),
    EJS_emulator: {
      canvas: srcCanvas,
      gameManager: { getFrameNum: () => frameNum++ },
    },
  };
  sandbox.window = sandbox;

  const script = buildIframeRendererScript(getFrameContract('gba', true));
  vm.runInNewContext(script, sandbox);
  return { window: sandbox.window, stats, getOverlay: () => overlayEl };
}

test('Iframe renderer falls back to Tier 1 when depth pack is missing or invalid, and activates Tier 2 when valid', () => {
  const env = createTier2MockEnv();

  // Request tier2 without a depth pack -> falls back safely to tier1
  env.window.setRendererConfig({ mode: 'tier2', dofStrength: 0.3 });
  let diag = env.window.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier1');
  assert.equal(diag.tier2FallbackReason, 'no-depth-pack');
  assert.deepEqual(Array.from(diag.dofFboSize), [0, 0]);

  // Supply truncated/corrupt depth pack -> rejected safely, stays on tier1
  const badRes = env.window.setDepthPack({
    id: 'corrupt',
    depthMap: { width: 16, height: 16, data: new Uint8Array(12) },
  });
  assert.equal(badRes.ok, false);
  diag = env.window.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier1');
  assert.match(diag.tier2FallbackReason, /byte-length-mismatch/);

  // Supply valid synthetic depth pack -> activates tier2, allocates DoF FBOs, clamps uniforms
  const validPack = createSyntheticDepthPack(240, 160, 'fixture-gba');
  const okRes = env.window.setDepthPack(validPack);
  assert.equal(okRes.ok, true);
  env.window.setParallaxInput(1.0, -0.5);
  env.window.setRendererConfig({
    mode: 'tier2',
    dofStrength: 0.45,
    fogStrength: 0.3,
    parallaxStrength: 0.02,
    lightStrength: 0.4,
  });

  diag = env.window.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier2');
  assert.equal(diag.depthPackId, 'fixture-gba');
  assert.equal(diag.hasNormalMap, true);
  assert.equal(diag.tier2FallbackReason, null);
  assert.ok(diag.dofFboSize[0] > 0 && diag.dofFboSize[1] > 0);
  assert.ok(env.stats.uniforms.u_parallaxOffset[0] > 0);

  // Turning DoF strength to 0 disposes DoF FBOs immediately
  env.window.setRendererConfig({ dofStrength: 0 });
  diag = env.window.getRendererDiagnostics();
  assert.deepEqual(Array.from(diag.dofFboSize), [0, 0]);

  // Destroying renderer releases all FBOs and textures cleanly
  env.window._destroyHdr3dShader();
  assert.equal(env.stats.createdFbos, env.stats.deletedFbos);
  assert.equal(env.stats.createdTextures, env.stats.deletedTextures);
});
