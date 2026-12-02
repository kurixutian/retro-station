import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';

function sanitizeLibretroTitle(title) {
  return title.replace(/[&*\/:\`<>?\\|"]/g, '_').trim();
}

function formatGameTitle(rawTitle) {
  if (!rawTitle) return '';
  let title = rawTitle
    .replace(/\.[a-zA-Z0-9]+$/, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (/, The$/i.test(title)) {
    title = `The ${title.replace(/, The$/i, '').trim()}`;
  }
  return title || rawTitle;
}

test('formatGameTitle strips tags, brackets and inverts "The"', () => {
  assert.equal(formatGameTitle('Pokemon - Emerald Version (USA, Europe) [!].gba'), 'Pokemon Emerald Version');
  assert.equal(formatGameTitle('Legend of Zelda, The.gbc'), 'The Legend of Zelda');
  assert.equal(formatGameTitle('Super_Mario_World.sfc'), 'Super Mario World');
});

test('sanitizeLibretroTitle replaces forbidden filename characters', () => {
  assert.equal(sanitizeLibretroTitle('Sonic & Knuckles: Special / Edition'), 'Sonic _ Knuckles_ Special _ Edition');
  assert.equal(sanitizeLibretroTitle('Game <Name>?*|`"'), 'Game _Name______');
});

test('input polling is configured for late reads during fast-forward', async () => {
  const { buildPlayerHtml } = await import('../src/services/emulator/playerBridge.ts');
  const html = buildPlayerHtml('gba', 'rom.gba');
  // RetroArch poll types: 0 = early, 1 = normal (default), 2 = late.
  assert.match(html, /input_poll_type_behavior",default:2,isString:false/);
  assert.match(html, /input_poll_type_behavior = 2/);
  assert.ok(!/input_poll_type_behavior",default:1/.test(html));
  assert.ok(!/input_poll_type_behavior = 1/.test(html));
});

test('emulator player avoids per-frame rewind serialization overhead and exposes FPS probe', async () => {
  const { buildPlayerHtml } = await import('../src/services/emulator/playerBridge.ts');
  const html = buildPlayerHtml('gba', 'rom.gba');
  assert.ok(!/"rewind_granularity",default:1\b/.test(html));
  assert.ok(!/rewind_granularity = \\"1\\"/.test(html));
  assert.match(html, /window\.getMeasuredFps=function/);
});

test('emulator player generates valid JS and wires Tier 1 WebGL renderer safely', async () => {
  const { buildPlayerHtml } = await import('../src/services/emulator/playerBridge.ts');
  const htmlDefault = buildPlayerHtml('gba', 'rom.gba', 'Golden Sun');
  const match = htmlDefault.match(/<div id="game"><\/div><script>([\s\S]*?)<\/script><script src=/);
  assert.ok(match, 'inline player script block should exist');
  assert.doesNotThrow(() => new vm.Script(match[1]), 'inline player script must be syntactically valid JS');

  assert.match(htmlDefault, /window\._hdr3dEnabled=false;/);
  assert.match(htmlDefault, /window\.setHdr3dShader=function/);
  assert.match(htmlDefault, /window\.setRendererConfig=function/);
  assert.match(htmlDefault, /window\.getRendererDiagnostics=function/);
  assert.match(htmlDefault, /ev\.data\.type==="ejs-set-hdr3d"/);
  assert.match(htmlDefault, /ev\.data\.type==="ejs-set-renderer-config"/);
  assert.match(htmlDefault, /nextAttrs\.preserveDrawingBuffer=true;/);
  assert.match(htmlDefault, /c\.dataset&&c\.dataset\.rsShaderOverlay==="1".*continue/);
  assert.match(htmlDefault, /window\._destroyHdr3dShader\(\)/);
  assert.ok(!/acesFilm\(/.test(htmlDefault), 'legacy washed-out ACES tone-mapping must be removed');
  assert.ok(!/abs\(v-0\.47\)/.test(htmlDefault), 'screen-Y fake DoF heuristic must be removed');

  const htmlEnabled = buildPlayerHtml('gba', 'rom.gba', 'Golden Sun', { hdr3d: true });
  assert.match(htmlEnabled, /window\._hdr3dEnabled=true;/);
});

test('Tier 1 renderer controls are wired across App, SettingsModal, and InGameView', () => {
  const root = path.resolve('.');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const settingsSrc = fs.readFileSync(path.join(root, 'src/components/modals/SettingsModal.tsx'), 'utf8');
  const inGameSrc = fs.readFileSync(path.join(root, 'src/components/emulator/InGameView.tsx'), 'utf8');

  assert.match(appSrc, /visualMode:\s*'original'/);
  assert.match(appSrc, /updateShaderPatch/);
  assert.match(settingsSrc, /Pixel Enhanced/);
  assert.match(inGameSrc, /ejs-set-renderer-config/);
  assert.match(inGameSrc, /toggleVisualModeAb/);
});

test('NDS player uses desmume2015, disables rewind/preserveDrawingBuffer, and bypasses HD-2D shaders', async () => {
  const { buildPlayerHtml } = await import('../src/services/emulator/playerBridge.ts');
  const html = buildPlayerHtml('desmume2015', 'rom.nds', 'Test DS');
  const match = html.match(/<div id="game"><\/div><script>([\s\S]*?)<\/script><script src=/);
  assert.ok(match, 'inline NDS player script block should exist');
  assert.doesNotThrow(() => new vm.Script(match[1]), 'inline NDS player script must be syntactically valid JS');

  assert.match(html, /window\.EJS_core="desmume2015"/);
  assert.match(html, /window\.EJS_threads=_canThread/);
  assert.match(html, /window\.EJS_rewindEnabled=false/);
  assert.match(html, /preserveDrawingBuffer=false/);
  assert.match(html, /nds-bypass/);
  assert.ok(!/_fboA/.test(html), 'NDS must bypass Tier 1-3 HD-2D FBOs');
  assert.ok(!/preserveDrawingBuffer=true/.test(html), 'NDS must not force preserveDrawingBuffer=true');
});

test('coreRatio returns 16/9 for NDS landscape hybrid and 2/3 for portrait, leaving GBA untouched', async () => {
  const { coreRatio } = await import('../src/constants/cores.ts');
  assert.equal(coreRatio('nds', true), 16 / 9);
  assert.equal(coreRatio('nds', false), 2 / 3);
  assert.equal(coreRatio('mgba', true), 3 / 2);
  assert.equal(coreRatio('mgba', false), 3 / 2);
  assert.equal(coreRatio('gambatte', true), 10 / 9);
});
