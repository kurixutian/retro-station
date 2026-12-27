import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
  HD2D_RENDERER_DECISION,
  validateHd2dScenePack,
  clampTier3Config,
  shadowQualityToResolution,
  applyCameraSway,
  computeCameraRightAxis,
  computeBillboardCorners,
  buildLookAtMatrix,
  buildPerspectiveMatrix,
  multiplyMat4,
} from '../src/renderer/hd2dTypes.ts';
import { createVerdantCourtyardScenePack } from '../src/renderer/hd2dFixtures.ts';
import {
  TIER3_SHADOW_FRAGMENT_SHADER,
  TIER3_SCENE_SPRITE_VERTEX_SHADER,
  TIER3_SCENE_FRAGMENT_SHADER,
} from '../src/renderer/shaders/tier3Shaders.ts';
import {
  getFrameContract,
  resolveTier1Config,
  resolveTier3Config,
} from '../src/renderer/types.ts';
import { buildIframeRendererScript } from '../src/renderer/iframeRendererScript.ts';
import { validateScenePackManifest } from '../src/services/profileSchemas.ts';
import {
  installGameProfile,
  installScenePack,
  resolveRuntimeEnhancementForRom,
  computeCanonicalManifestSha256,
} from '../src/services/profileManager.ts';
import { computeSha256Hex } from '../src/services/romIdentity.ts';

test('PoC renderer decision selects custom WebGL2 and documents bundle/pixel-art rationale', () => {
  assert.equal(HD2D_RENDERER_DECISION.selected, 'custom-webgl2');
  assert.ok(
    HD2D_RENDERER_DECISION.bundleOverheadApproxKb['custom-webgl2'] <
      HD2D_RENDERER_DECISION.bundleOverheadApproxKb['threejs-webgl2']
  );
  assert.ok(HD2D_RENDERER_DECISION.rationale.length >= 3);
});

test('validateHd2dScenePack accepts Verdant Courtyard vertical slice and rejects invalid geometry/cameras/atlases', () => {
  const valid = createVerdantCourtyardScenePack('courtyard-test', 1.5);
  const res = validateHd2dScenePack(valid, 2048);
  assert.equal(res.ok, true);
  assert.equal(res.error, null);
  assert.equal(res.normalized.id, 'courtyard-test');
  assert.equal(res.normalized.isVerticalSlice, true);
  assert.ok(res.normalized.triangleCount >= 40);
  assert.equal(res.normalized.sprites.length, 5);
  assert.equal(res.normalized.lighting.pointLights.length, 2);

  // Reject NaN vertex component
  const nanVerts = createVerdantCourtyardScenePack();
  nanVerts.mesh.vertices[3] = Number.NaN;
  const nanRes = validateHd2dScenePack(nanVerts);
  assert.equal(nanRes.ok, false);
  assert.match(nanRes.error, /NaN|non-finite/);

  // Reject non-12 stride vertex array
  const badStride = createVerdantCourtyardScenePack();
  badStride.mesh.vertices = new Float32Array(25);
  assert.equal(validateHd2dScenePack(badStride).ok, false);

  // Reject out-of-bounds triangle index
  const badIdx = createVerdantCourtyardScenePack();
  badIdx.mesh.indices = new Uint16Array([0, 1, 65000]);
  const idxRes = validateHd2dScenePack(badIdx);
  assert.equal(idxRes.ok, false);
  assert.match(idxRes.error, /exceeds vertexCount|out of vertex range/);

  // Reject degenerate camera (position == target)
  const badCam = createVerdantCourtyardScenePack();
  badCam.camera.position = [...badCam.camera.target];
  assert.equal(validateHd2dScenePack(badCam).ok, false);

  // Reject missing spriteAtlas when world-sprite is present
  const noSprAtlas = createVerdantCourtyardScenePack();
  noSprAtlas.spriteAtlas = null;
  const noSprRes = validateHd2dScenePack(noSprAtlas);
  assert.equal(noSprRes.ok, false);
  assert.match(noSprRes.error, /spriteAtlas is missing/);
});

test('Upright cylindrical sprite billboarding, camera sway bounds, and frustum projection stay aligned', () => {
  const pack = validateHd2dScenePack(createVerdantCourtyardScenePack()).normalized;
  assert.ok(pack);

  // Extreme D-pad input is clamped within authored maxSway and never clips underground
  const swayedRight = applyCameraSway(pack.camera, 99, -99, 1.0);
  assert.ok(Math.abs(swayedRight[0] - pack.camera.position[0]) <= pack.camera.maxSway[0] + 1e-6);
  assert.ok(swayedRight[1] >= 0.35);

  // Upright cylindrical billboard corners keep exact vertical Y axis and width span
  const rightAxis = computeCameraRightAxis(swayedRight, pack.camera.target);
  assert.equal(rightAxis[1], 0);
  assert.ok(Math.abs(Math.hypot(rightAxis[0], rightAxis[1], rightAxis[2]) - 1.0) < 1e-5);

  const corners = computeBillboardCorners([-1.85, 0.0, 1.72], [0.68, 1.32], rightAxis, true);
  const [bl, br, tl, tr] = corners;
  // Top corners sit directly above bottom corners (strictly upright in 3D space)
  assert.ok(Math.abs(tl[0] - bl[0]) < 1e-6);
  assert.ok(Math.abs(tl[2] - bl[2]) < 1e-6);
  assert.ok(Math.abs(tl[1] - bl[1] - 1.32) < 1e-6);
  assert.ok(Math.abs(tr[1] - br[1] - 1.32) < 1e-6);
  // Horizontal width equals authored sprite width (0.68)
  assert.ok(Math.abs(Math.hypot(br[0] - bl[0], br[2] - bl[2]) - 0.68) < 1e-5);

  // Target point projects cleanly inside NDC [-1, 1]^3 with positive W
  const view = buildLookAtMatrix(swayedRight, pack.camera.target);
  const proj = buildPerspectiveMatrix(pack.camera.fovDeg, 1.5, pack.camera.near, pack.camera.far);
  const vp = multiplyMat4(proj, view);
  const [tx, ty, tz] = pack.camera.target;
  const clipX = vp[0] * tx + vp[4] * ty + vp[8] * tz + vp[12];
  const clipY = vp[1] * tx + vp[5] * ty + vp[9] * tz + vp[13];
  const clipZ = vp[2] * tx + vp[6] * ty + vp[10] * tz + vp[14];
  const clipW = vp[3] * tx + vp[7] * ty + vp[11] * tz + vp[15];
  assert.ok(clipW > 0.5);
  assert.ok(Math.abs(clipX / clipW) < 0.35);
  assert.ok(Math.abs(clipY / clipW) < 0.35);
  assert.ok(Math.abs(clipZ / clipW) < 1.0);
});

test('Tier 3 GLSL shaders include shadow PCF, sprite UV animation, alpha cutout, and linear lighting without ACES', () => {
  assert.match(TIER3_SHADOW_FRAGMENT_SHADER, /packDepth24/);
  assert.match(TIER3_SHADOW_FRAGMENT_SHADER, /discard;/);
  assert.match(TIER3_SCENE_SPRITE_VERTEX_SHADER, /mod\(floor\(u_time \* fps\), frames\)/);
  assert.match(TIER3_SCENE_FRAGMENT_SHADER, /computeShadowVisibility/);
  assert.match(TIER3_SCENE_FRAGMENT_SHADER, /u_pointPosRad\[4\]/);
  assert.match(TIER3_SCENE_FRAGMENT_SHADER, /toLinear/);
  assert.match(TIER3_SCENE_FRAGMENT_SHADER, /toSrgb/);
  assert.ok(!/acesFilm/.test(TIER3_SCENE_FRAGMENT_SHADER));
  assert.ok(!/abs\(v-0\.47\)/.test(TIER3_SCENE_FRAGMENT_SHADER));

  assert.equal(shadowQualityToResolution('off'), 0);
  assert.equal(shadowQualityToResolution('low'), 512);
  assert.equal(shadowQualityToResolution('medium'), 1024);
  assert.equal(shadowQualityToResolution('high'), 2048);

  const cfg = clampTier3Config({ shadowQuality: 'high', sunIntensity: 5.0 });
  assert.equal(cfg.shadowQuality, 'high');
  assert.equal(cfg.sunIntensity, 1.6);
  assert.equal(resolveTier1Config({ visualMode: 'tier3' }).mode, 'tier3');
  assert.equal(resolveTier3Config({ pixelArtFilter: 'nearest' }).pixelArtFilter, 'nearest');
});

function createTier3MockEnv({ webgl2 = true } = {}) {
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
    depthTestEnabledCount: 0,
    drawElementsCalls: 0,
    texFilters: new Map(),
  };
  let texSeq = 1;
  let boundTex = null;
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
    ELEMENT_ARRAY_BUFFER: 6,
    STATIC_DRAW: 7,
    FLOAT: 8,
    UNSIGNED_SHORT: 9,
    TRIANGLES: 4,
    TRIANGLE_STRIP: 5,
    DEPTH_TEST: 0x0b71,
    LEQUAL: 0x0203,
    DEPTH_BUFFER_BIT: 0x0100,
    COLOR_BUFFER_BIT: 0x4000,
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
    RENDERBUFFER: 0x8d41,
    DEPTH_COMPONENT16: 0x81a5,
    COLOR_ATTACHMENT0: 0x8ce0,
    DEPTH_ATTACHMENT: 0x8d00,
    FRAMEBUFFER_COMPLETE: 0x8cd5,
    MAX_TEXTURE_SIZE: 0x0d33,
    RENDERER: 0x1f01,
    getParameter: (p) => (p === 0x0d33 ? 4096 : 'MockMaliG720'),
    getExtension: () => null,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader: () => {},
    createProgram: () => {
      stats.createdPrograms++;
      return {};
    },
    deleteProgram: () => {
      stats.deletedPrograms++;
    },
    attachShader: () => {},
    bindAttribLocation: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    useProgram: () => {},
    getUniformLocation: (_p, name) => ({ name }),
    uniform1i: () => {},
    uniform1f: () => {},
    uniform2f: () => {},
    uniform3f: () => {},
    uniform4f: () => {},
    uniformMatrix4fv: () => {},
    createBuffer: () => {
      stats.createdBuffers++;
      return {};
    },
    deleteBuffer: () => {
      stats.deletedBuffers++;
    },
    bindBuffer: () => {},
    bufferData: () => {},
    enableVertexAttribArray: () => {},
    disableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    enable: (cap) => {
      if (cap === 0x0b71) stats.depthTestEnabledCount++;
    },
    disable: () => {},
    depthFunc: () => {},
    depthMask: () => {},
    createTexture: () => {
      stats.createdTextures++;
      return { id: texSeq++ };
    },
    deleteTexture: () => {
      stats.deletedTextures++;
    },
    activeTexture: () => {},
    bindTexture: (_target, t) => {
      boundTex = t;
    },
    pixelStorei: () => {},
    texParameteri: (_target, pname, param) => {
      if (boundTex && (pname === 0x2801 || pname === 0x2800)) {
        stats.texFilters.set(boundTex.id, { w: boundTex.w, h: boundTex.h, filter: param });
      }
    },
    texImage2D: (_t, _l, _if, w, h) => {
      if (boundTex && typeof w === 'number' && typeof h === 'number') {
        boundTex.w = w;
        boundTex.h = h;
        const entry = stats.texFilters.get(boundTex.id);
        if (entry) {
          entry.w = w;
          entry.h = h;
        }
      }
    },
    texSubImage2D: () => {},
    createRenderbuffer: () => {
      stats.createdRbs++;
      return {};
    },
    deleteRenderbuffer: () => {
      stats.deletedRbs++;
    },
    bindRenderbuffer: () => {},
    renderbufferStorage: () => {},
    createFramebuffer: () => {
      stats.createdFbos++;
      return {};
    },
    deleteFramebuffer: () => {
      stats.deletedFbos++;
    },
    bindFramebuffer: () => {},
    framebufferTexture2D: () => {},
    framebufferRenderbuffer: () => {},
    checkFramebufferStatus: () => 0x8cd5,
    viewport: () => {},
    clearColor: () => {},
    clear: () => {},
    drawArrays: () => {},
    drawElements: () => {
      stats.drawElementsCalls++;
    },
  };

  const sandbox = {
    window: null,
    document: {
      body: { appendChild: () => {} },
      documentElement: { appendChild: () => {} },
      createElement: () => ({
        width: 0,
        height: 0,
        dataset: {},
        style: { cssText: '', display: 'none', left: '', top: '', width: '', height: '' },
        setAttribute: () => {},
        addEventListener: () => {},
        getContext: (kind) => {
          if (kind === 'webgl2') return webgl2 ? gl : null;
          if (kind === 'webgl') return gl;
          return null;
        },
        parentNode: { removeChild: () => {} },
      }),
      querySelectorAll: () => [srcCanvas],
    },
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
      gameManager: { getFrameNum: () => frameNum },
    },
    devicePixelRatio: 1,
    Uint8Array,
    Uint16Array,
    Float32Array,
    ArrayBuffer,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Date,
    isFinite,
    console,
  };
  sandbox.window = sandbox;

  const contract = getFrameContract('gba', true);
  const script = buildIframeRendererScript(contract);
  vm.runInNewContext(script, sandbox);

  return {
    sandbox,
    stats,
    gl,
    activeRafs,
    advanceFrame: () => {
      frameNum++;
    },
  };
}

test('Iframe WebGL2 Tier 3 pipeline renders 3D scene + shadow map, preserves NEAREST pixel art, falls back on WebGL1/missing pack, and frees all GPU resources', () => {
  // 1. WebGL1 device requesting Tier 3 immediately falls back to Tier 1
  const wgl1 = createTier3MockEnv({ webgl2: false });
  const pack = createVerdantCourtyardScenePack();
  assert.equal(wgl1.sandbox.setHd2dPack(pack).ok, true);
  wgl1.sandbox.setRendererConfig({ mode: 'tier3' });
  const diagWgl1 = wgl1.sandbox.getRendererDiagnostics();
  assert.equal(diagWgl1.capabilities.webglVersion, 1);
  assert.equal(diagWgl1.effectiveMode, 'tier1');
  assert.equal(diagWgl1.tier3FallbackReason, 'webgl2-required');
  wgl1.sandbox._destroyHdr3dShader();

  // 2. WebGL2 device requesting Tier 3 with NO external pack activates Full-Screen Octopath 3D Diorama!
  const env = createTier3MockEnv({ webgl2: true });
  env.sandbox.setRendererConfig({ mode: 'tier3', shadowQuality: 'medium', pixelArtFilter: 'nearest' });
  let diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.capabilities.webglVersion, 2);
  assert.equal(diag.effectiveMode, 'tier3');
  assert.equal(diag.hd2dMode, 'octopath-diorama');
  assert.equal(diag.hd2dTriangleCount, 768);
  assert.deepEqual(Array.from(diag.sceneFboSize), [480, 320]);
  assert.ok(env.stats.depthTestEnabledCount >= 1);

  // 3. Reject invalid external HD-2D pack safely and keep Octopath Diorama active
  const badRes = env.sandbox.setHd2dPack({ id: 'broken', mesh: {} });
  assert.equal(badRes.ok, false);
  assert.equal(env.sandbox.getRendererDiagnostics().effectiveMode, 'tier3');
  assert.equal(env.sandbox.getRendererDiagnostics().hd2dMode, 'octopath-diorama');

  // 4. Load valid external HD-2D scene pack -> switches to scene-pack mode with 1024 shadow map
  const okRes = env.sandbox.setHd2dPack(pack);
  assert.equal(okRes.ok, true);
  diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier3');
  assert.equal(diag.hd2dMode, 'scene-pack');
  assert.equal(diag.hd2dPackId, 'verdant-courtyard-slice');
  assert.equal(diag.isVerticalSlice, true);
  assert.deepEqual(Array.from(diag.sceneFboSize), [480, 320]);
  assert.equal(diag.shadowMapSize, 1024);
  assert.ok(env.stats.drawElementsCalls >= 7);

  // Verify 64x64 material atlas & 64x32 sprite atlas both use gl.NEAREST (0x2600)
  let foundAtlasNearest = false;
  let foundSpriteNearest = false;
  for (const { w, h, filter } of env.stats.texFilters.values()) {
    if (w === 64 && h === 64 && filter === env.gl.NEAREST) foundAtlasNearest = true;
    if (w === 64 && h === 32 && filter === env.gl.NEAREST) foundSpriteNearest = true;
  }
  assert.equal(foundAtlasNearest, true, 'expected 64x64 material atlas to use gl.NEAREST');
  assert.equal(foundSpriteNearest, true, 'expected 64x32 sprite atlas to use gl.NEAREST');

  // 5. Shadow quality scaling: high (2048) -> low (512) -> off (0, shadow FBO disposed)
  env.advanceFrame();
  env.sandbox.setRendererConfig({ shadowQuality: 'high' });
  assert.equal(env.sandbox.getRendererDiagnostics().shadowMapSize, 2048);

  env.advanceFrame();
  env.sandbox.setRendererConfig({ shadowQuality: 'low' });
  assert.equal(env.sandbox.getRendererDiagnostics().shadowMapSize, 512);

  env.advanceFrame();
  env.sandbox.setRendererConfig({ shadowQuality: 'off' });
  assert.equal(env.sandbox.getRendererDiagnostics().shadowMapSize, 0);

  // 6. Switching Tier 3 -> Tier 1 immediately disposes scene & shadow FBOs
  env.sandbox.setRendererConfig({ mode: 'tier1' });
  diag = env.sandbox.getRendererDiagnostics();
  assert.equal(diag.effectiveMode, 'tier1');
  assert.deepEqual(Array.from(diag.sceneFboSize), [0, 0]);
  assert.equal(diag.shadowMapSize, 0);

  // 7. Full teardown frees every buffer, texture, FBO, renderbuffer, program, and rAF
  env.sandbox._destroyHdr3dShader();
  assert.equal(env.activeRafs.size, 0);
  assert.equal(env.stats.createdFbos, env.stats.deletedFbos);
  assert.equal(env.stats.createdRbs, env.stats.deletedRbs);
  assert.equal(env.stats.createdBuffers, env.stats.deletedBuffers);
  assert.equal(env.stats.createdTextures, env.stats.deletedTextures);
  assert.equal(env.stats.createdPrograms, env.stats.deletedPrograms);
});

test('Phase 4 + Phase 5 end-to-end: hd2d ScenePackManifest validates, installs by SHA-256, and resolves Hd2dScenePackBundle', async () => {
  // Reject hd2d manifest without geometry asset
  const missingGeom = validateScenePackManifest({
    schemaVersion: 1,
    packId: 'bad-hd2d',
    gameId: 'emerald-hd2d',
    platform: 'gba',
    version: '1.0.0',
    tier: 'hd2d',
    dependsOn: [],
    assets: [
      {
        id: 'mat-only',
        kind: 'material',
        path: 'mat.rgba',
        format: 'rgba8',
        sha256: 'a'.repeat(64),
        byteLength: 16 * 16 * 4,
        width: 16,
        height: 16,
      },
    ],
  });
  assert.equal(missingGeom.ok, false);
  assert.match(missingGeom.error, /geometry/);

  // Build valid hd2d scene pack + profile in isolated memory store
  const mem = new Map();
  const store = {
    get: async (k) => mem.get(k) ?? null,
    put: async (k, v) => {
      mem.set(k, v);
    },
    del: async (k) => {
      mem.delete(k);
    },
    entriesByPrefix: async (p) => [...mem.entries()].filter(([k]) => k.startsWith(p)),
  };

  const slice = createVerdantCourtyardScenePack('emerald-courtyard');
  const geomPayload = new TextEncoder().encode(
    JSON.stringify({
      sceneId: slice.sceneId,
      sceneLabel: slice.sceneLabel,
      isVerticalSlice: true,
      camera: slice.camera,
      lighting: slice.lighting,
      mesh: {
        vertices: Array.from(slice.mesh.vertices),
        indices: Array.from(slice.mesh.indices),
        castShadow: true,
      },
      sprites: slice.sprites,
    })
  );
  const matBytes = slice.materialAtlas.data;
  const sprBytes = slice.spriteAtlas.data;

  const packManifest = {
    schemaVersion: 1,
    packId: 'emerald-courtyard-pack',
    gameId: 'pokemon-emerald',
    platform: 'gba',
    version: '1.0.0',
    tier: 'hd2d',
    dependsOn: [],
    assets: [
      {
        id: 'courtyard-geom',
        kind: 'geometry',
        path: 'scene.json',
        format: 'json',
        sha256: computeSha256Hex(geomPayload),
        byteLength: geomPayload.byteLength,
      },
      {
        id: 'courtyard-mat',
        kind: 'material',
        path: 'atlas.rgba',
        format: 'rgba8',
        sha256: computeSha256Hex(matBytes),
        byteLength: matBytes.byteLength,
        width: slice.materialAtlas.width,
        height: slice.materialAtlas.height,
      },
      {
        id: 'courtyard-sprites',
        kind: 'sprite-atlas',
        path: 'sprites.rgba',
        format: 'rgba8',
        sha256: computeSha256Hex(sprBytes),
        byteLength: sprBytes.byteLength,
        width: slice.spriteAtlas.width,
        height: slice.spriteAtlas.height,
      },
    ],
    scenes: [
      {
        sceneId: 'verdant-courtyard-01',
        label: 'Littleroot Shrine Courtyard (Vertical Slice)',
        geometryAssetId: 'courtyard-geom',
        materialAssetId: 'courtyard-mat',
        spriteAtlasAssetId: 'courtyard-sprites',
      },
    ],
  };

  const pInstall = await installScenePack(
    packManifest,
    {
      'scene.json': geomPayload,
      'atlas.rgba': matBytes,
      'sprites.rgba': sprBytes,
    },
    store
  );
  assert.equal(pInstall.ok, true);

  const romSha = 'e'.repeat(64);
  const profInstall = await installGameProfile(
    {
      schemaVersion: 1,
      gameId: 'pokemon-emerald',
      title: 'Pokemon Emerald',
      platform: 'gba',
      profileVersion: '1.0.0',
      supportedRomHashes: [{ algorithm: 'sha256', value: romSha, revision: 'USA-1.0', gameCode: 'BPEE' }],
      rendering: {
        supportedTiers: ['universal', 'hd2d'],
        defaultTier: 'hd2d',
        pixelPreservation: true,
      },
      patches: [],
      scenePacks: [
        {
          id: 'emerald-courtyard-pack',
          version: '1.0.0',
          tier: 'hd2d',
          sha256: computeCanonicalManifestSha256(pInstall.manifest),
        },
      ],
      limitations: ['Single vertical-slice scene only'],
    },
    store
  );
  assert.equal(profInstall.ok, true);

  const resolved = await resolveRuntimeEnhancementForRom(
    { platform: 'gba', sha256: romSha, gameCode: 'BPEE' },
    store
  );
  assert.equal(resolved.status, 'compatible');
  assert.ok(resolved.hd2dPack);
  assert.equal(resolved.hd2dPack.sceneLabel, 'Littleroot Shrine Courtyard (Vertical Slice)');
  assert.equal(resolved.hd2dPack.isVerticalSlice, true);
  assert.equal(resolved.hd2dPack.sprites.length, 5);
});
