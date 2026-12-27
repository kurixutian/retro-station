import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function loadBoxartResolver() {
  const res = await build({
    entryPoints: ['src/services/boxartResolver.ts'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
  });
  const code = `/* ${Math.random()} */\n` + res.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}

const {
  matchBoxartTitle,
  normalizeForMatch,
  matchesSystemPlatform,
  getCoreKey,
  normalizeBoxartSearchTitle,
  computeBoxartSimilarity,
} = await loadBoxartResolver();

// Real titles from libretro-thumbnails (Nintendo - Game Boy Color)
const GBC_TITLES = [
  'Pokemon - Crystal Version (Australia).png',
  'Pokemon - Crystal Version (USA).png',
  'Pokemon - Crystal Version (USA, Europe) (Rev 1).png',
  'Pokemon - Crystal Version (Japan).png',
  'Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  'Pocket Monsters - Crystal Version (Japan).png',
  'Tetris DX (World) (SGB Enhanced) (GB Compatible).png',
  'Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png',
  'Donkey Kong Country (USA, Europe) (En,Fr,De,Es,It).png',
  'Donkey Kong Country (USA, Europe) (En,Fr,De,Es,It) (Sample).png',
];

test('exact full filename match wins (level 0)', () => {
  const r = matchBoxartTitle('Pokemon - Crystal Version (USA, Europe) (Rev 1).gbc', GBC_TITLES);
  assert.equal(r.title, 'Pokemon - Crystal Version (USA, Europe) (Rev 1).png');
  assert.equal(r.level, 0);
});

test('clean title match maps to the realized Libretro name with region preference', () => {
  const r = matchBoxartTitle('Pokemon Crystal Version.gbc', GBC_TITLES);
  assert.equal(r.title, 'Pokemon - Crystal Version (USA).png');
  assert.equal(r.level, 1);
});

test('hyphenated rom name matches with clean title (level 1)', () => {
  const r = matchBoxartTitle('Pokemon - Gold Version (USA).gbc', GBC_TITLES);
  assert.equal(r.title, 'Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png');
});

test('Tetris DX (World) hits the SGB-tagged real file', () => {
  const r = matchBoxartTitle('Tetris DX (World).gbc', GBC_TITLES);
  assert.equal(r.title, 'Tetris DX (World) (SGB Enhanced) (GB Compatible).png');
});

test('", The" inversion matches both directions', () => {
  const files = matchBoxartTitle('Legend of Zelda - Links Awakening DX (UE) [!].gbc', GBC_TITLES);
  assert.equal(files.title, 'Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png');
});

test('fuzzy token match (level 2) for stripped rom names', () => {
  const r = matchBoxartTitle('Pokemon Crystal (UE) [!].gbc', GBC_TITLES);
  assert.equal(r.title, 'Pokemon - Crystal Version (USA).png');
  assert.equal(r.level, 2);
});

test('prefers exact core candidate over fuzzy extras with same tokens', () => {
  const titles = ['Donkey Kong (USA, Europe) (Rev 1).png', 'Donkey Kong Land - DX (USA).png'];
  const r = matchBoxartTitle('Donkey Kong (U).gb', titles);
  assert.equal(r.title, 'Donkey Kong (USA, Europe) (Rev 1).png');
});

test('sample/beta candidates are demoted', () => {
  const r = matchBoxartTitle('Donkey Kong Country (E).gbc', GBC_TITLES);
  assert.equal(r.title, 'Donkey Kong Country (USA, Europe) (En,Fr,De,Es,It).png');
});

test('unknown game returns null', () => {
  assert.equal(matchBoxartTitle('Random Unknown Game (USA).gbc', GBC_TITLES), null);
});

test('fuzzy match prefers fewest extra tokens (real title over hack suffixes)', () => {
  const titles = [
    'Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png',
    'Legend of Zelda, The - Links Awakening DX - Redux (USA).png',
    'Legend of Zelda, The - Links Awakening DX - DX Plus (USA).png',
  ];
  const r = matchBoxartTitle('Zelda Links Awakening DX.gbc', titles);
  assert.equal(r.title, 'Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png');
  assert.equal(r.level, 2);
});

test('fuzzy match enforces <= 3 extra-token cap', () => {
  const titles = [
    'Super Mario Advance - Four Extra Bonus Words Here (USA).png',
  ];
  assert.equal(matchBoxartTitle('Super Mario.gba', titles), null);

  const withinCap = ['Super Mario - Advance Three Words (USA).png'];
  const hit = matchBoxartTitle('Super Mario.gba', withinCap);
  assert.equal(hit?.title, 'Super Mario - Advance Three Words (USA).png');
  assert.equal(hit?.level, 2);
});

test('redux/hack candidates are demoted at every level', () => {
  const titles = [
    'Tetris DX - Redux (USA).png',
    'Tetris DX (World) (SGB Enhanced) (GB Compatible).png',
  ];
  const r = matchBoxartTitle('Tetris DX (World).gbc', titles);
  assert.equal(r.title, 'Tetris DX (World) (SGB Enhanced) (GB Compatible).png');
  assert.equal(r.level, 1);
});

test('diacritics, apostrophes, and ampersands normalize consistently', () => {
  assert.equal(normalizeForMatch('Pokémon'), 'pokemon');
  assert.equal(normalizeForMatch('Mario & Luigi'), 'mario   luigi');
  assert.equal(getCoreKey('Pokémon - Crystal Version [!].gbc'), getCoreKey('Pokemon Crystal Version'));
  assert.equal(getCoreKey("Link's Awakening"), getCoreKey('Links Awakening'));
  assert.equal(
    getCoreKey('Mario & Luigi - Superstar Saga (USA).gba'),
    getCoreKey('Mario _ Luigi - Superstar Saga (USA).png')
  );

  const titles = ['Mario _ Luigi - Superstar Saga (USA).png'];
  const r = matchBoxartTitle('Mario & Luigi - Superstar Saga (USA).gba', titles);
  assert.equal(r?.title, 'Mario _ Luigi - Superstar Saga (USA).png');
});

test('core of real SGB-tagged file equals clean rom title core', () => {
  assert.equal(getCoreKey('Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png'), 'pokemon gold version');
});

test('patched and modded ROM filenames fall back to base game boxart', () => {
  const r1 = matchBoxartTitle('Pokemon - Crystal Version (Patched) [v1.2].gbc', GBC_TITLES);
  assert.equal(r1?.title, 'Pokemon - Crystal Version (USA).png');

  const r2 = matchBoxartTitle('Pokemon Crystal Kaizo v2.1.gbc', GBC_TITLES);
  assert.equal(r2?.title, 'Pokemon - Crystal Version (USA).png');

  const r3 = matchBoxartTitle('Pokemon_Gold_Randomized_Eng.gbc', GBC_TITLES);
  assert.equal(r3?.title, 'Pokemon - Gold Version (USA, Europe) (SGB Enhanced) (GB Compatible).png');

  const r4 = matchBoxartTitle('Tetris DX Redux.gbc', GBC_TITLES);
  assert.equal(r4?.title, 'Tetris DX (World) (SGB Enhanced) (GB Compatible).png');
});

test('sequel "Black 2" matches sequel entry rather than "Black" base game', () => {
  const ndsTitles = [
    'Pokemon - Black Version (USA, Europe).png',
    'Pokemon - Black Version 2 (USA, Europe).png',
  ];
  const r = matchBoxartTitle('Pokemon Black 2 (USA).nds', ndsTitles);
  assert.equal(r?.title, 'Pokemon - Black Version 2 (USA, Europe).png');
});

test('boxartResolver normalizes titles, rejects ROM hack false matches, and enforces platform', () => {
  assert.equal(
    normalizeBoxartSearchTitle('Pokemon - Emerald Version (USA) [Rev 1] v1.1 Full Release.gba'),
    'Pokémon Emerald Version'
  );
  assert.equal(
    normalizeBoxartSearchTitle('Legend of Zelda, The - Minish Cap (USA) Cartridge.gba'),
    'The Legend of Zelda Minish Cap'
  );

  // ROM hack should NOT match an unrelated commercial title
  assert.equal(matchBoxartTitle('Generation 3 Evolved v1.2.gba', GBC_TITLES), null);
  assert.ok(computeBoxartSimilarity('Generation 3 Evolved', 'Generation of Chaos (PS2)') < 0.6);

  // Official title with (USA) / Rev 1 / Pokemon matches cleanly
  assert.ok(computeBoxartSimilarity('Pokemon Emerald', 'Pokémon - Emerald Version (USA)') >= 0.6);
  assert.equal(matchesSystemPlatform('Pokémon Emerald (GBA)', 'GBA'), true);
  assert.equal(matchesSystemPlatform('Pokémon HeartGold (NDS)', 'GBA'), false);
  // GB must not match Game Boy Advance or Game Boy Color
  assert.equal(matchesSystemPlatform('Pokémon Crystal (Game Boy Color)', 'GB'), false);
  assert.equal(matchesSystemPlatform('Pokémon Emerald (Game Boy Advance)', 'GB'), false);
  assert.equal(matchesSystemPlatform('Pokémon Red (Game Boy)', 'GB'), true);
});
