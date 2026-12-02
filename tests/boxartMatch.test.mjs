import test from 'node:test';
import assert from 'node:assert/strict';

// ---- Mirror of src/services/boxartResolver.ts pure matching logic ----

function normalizeForMatch(str) {
  if (!str) return '';
  return str
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[''`´]/g, '')
    .replace(/&/g, ' and ')
    .trim();
}

function getCoreKey(name) {
  const stripped = (name || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(?:rev\s*\d+|v\d+(?:\.\d+)*[a-z]?)\b/gi, '')
    .replace(/\b(?:full\s+release|cartridge)\b/gi, '');
  let folded = normalizeForMatch(stripped);
  folded = folded.replace(/,\s*the(?=\s*-|\s*$)/g, '').replace(/^the /, '');
  return folded.replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizeBoxartSearchTitle(name) {
  const cleaned = (name || '')
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\([^)]*\)/g, '')
    .replace(/\b(?:rev\s*\d+|v\d+(?:\.\d+)*[a-z]?)\b/gi, '')
    .replace(/\b(?:full\s+release|cartridge)\b/gi, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const reordered = /,\s*The(?=\s+-|\s*$)/i.test(cleaned)
    ? `The ${cleaned.replace(/,\s*The(?=\s+-|\s*$)/i, '').trim()}`
    : cleaned;
  return reordered.replace(/\s+-\s+/g, ' ').replace(/\bPokemon\b/gi, 'Pokémon').replace(/\s+/g, ' ').trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function computeBoxartSimilarity(queryTitle, candidateTitle) {
  const qCore = getCoreKey(queryTitle);
  const cCore = getCoreKey(candidateTitle);
  if (!qCore || !cCore) return 0;
  if (qCore === cCore) return 1;
  const qTokens = new Set(qCore.split(' ').filter(Boolean));
  const cTokens = new Set(cCore.split(' ').filter(Boolean));
  let inter = 0;
  for (const t of qTokens) {
    if (cTokens.has(t)) inter++;
  }
  const union = qTokens.size + cTokens.size - inter;
  const jaccard = union > 0 ? inter / union : 0;
  const maxLen = Math.max(qCore.length, cCore.length);
  const editSim = maxLen > 0 ? 1 - levenshtein(qCore, cCore) / maxLen : 0;
  return Math.max(jaccard, editSim * 0.85);
}

const SYSTEM_TAG_PATTERNS = {
  GB: /\b(game\s*boy|gb)\b/i,
  GBC: /\b(game\s*boy\s*color|gbc)\b/i,
  GBA: /\b(game\s*boy\s*advance|gba)\b/i,
  SNES: /\b(super\s*nintendo|snes|sfc)\b/i,
  SFC: /\b(super\s*nintendo|snes|sfc)\b/i,
  NDS: /\b(nintendo\s*ds|nds)\b/i,
};

function matchesSystemPlatform(candidateLabel, shortSystem) {
  if (!shortSystem || !candidateLabel) return true;
  const sysUpper = shortSystem.toUpperCase();
  const mentioned = Object.entries(SYSTEM_TAG_PATTERNS)
    .filter(([, re]) => re.test(candidateLabel))
    .map(([sys]) => sys);
  if (mentioned.length === 0) return true;
  if (sysUpper === 'SFC' || sysUpper === 'SNES') {
    return mentioned.includes('SNES') || mentioned.includes('SFC');
  }
  return mentioned.includes(sysUpper);
}

function getFullKey(name) {
  return normalizeForMatch(name)
    .replace(/\.[a-z0-9]+$/i, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getRegionScore(fullKey) {
  if (/\bjapan\b/.test(fullKey)) return 1;
  if (/\busa\b/.test(fullKey)) return 10;
  if (/\bworld\b/.test(fullKey)) return 7;
  if (/\beurope\b/.test(fullKey)) return 6;
  if (/\b(en|fr|de|es|it|nl|sv|pt|pl|ko|zh|ru)\b/.test(fullKey)) return 5;
  if (/\baustralia\b/.test(fullKey)) return 3;
  return 4;
}

const SPECIAL_TOKENS =
  / (sample|beta|proto|debug|kiosk|promo|unl|bios|aftermarket|homebrew|hack|redux|romhack|fan|reborn|rebalanced) /;

const PATCH_MOD_TOKENS =
  /^(patched|patch|mod|modded|hack|romhack|redux|kaizo|randomizer|randomized|rando|nuzlocke|translated|translation|english|eng|uncensored|restored|rebalanced|reborn|remix|beta|alpha|proto|demo|ips|bps|ups|v\d+|\d+)$/;

function buildCandidates(titles) {
  return titles.map((title) => {
    const fullKey = getFullKey(title);
    const coreKey = getCoreKey(title);
    return {
      title,
      fullKey,
      coreKey,
      coreTokens: new Set(coreKey.split(' ').filter(Boolean)),
      regionScore: getRegionScore(fullKey),
      parens: (title.match(/\([^)]*\)/g) || []).length,
      special: SPECIAL_TOKENS.test(` ${fullKey} `),
    };
  });
}

function betterCandidate(a, b, fuzzy = false) {
  if (a.special !== b.special) return a.special ? b : a;
  if (fuzzy) {
    const ax = a.extra ?? Number.MAX_SAFE_INTEGER;
    const bx = b.extra ?? Number.MAX_SAFE_INTEGER;
    if (ax !== bx) return ax < bx ? a : b;
  }
  if (a.regionScore !== b.regionScore) return a.regionScore > b.regionScore ? a : b;
  if (a.parens !== b.parens) return a.parens < b.parens ? a : b;
  return a.title <= b.title ? a : b;
}

function matchBoxartTitle(romName, titles) {
  if (!romName || !titles?.length) return null;
  const romCore = getCoreKey(romName);
  if (!romCore) return null;
  const romFull = getFullKey(romName);
  const romTokens = romCore.split(' ').filter(Boolean);

  const candidates = buildCandidates(titles);
  let bestAll = null;
  let bestCore = null;
  let bestFuzzy = null;

  for (const c of candidates) {
    if (c.fullKey && c.fullKey === romFull) {
      bestAll = bestAll ? betterCandidate(c, bestAll) : c;
      continue;
    }
    if (c.coreKey === romCore) {
      bestCore = bestCore ? betterCandidate(c, bestCore) : c;
      continue;
    }
    if (romTokens.length >= 2 && romTokens.every((t) => c.coreTokens.has(t))) {
      const withExtra = { ...c, extra: c.coreTokens.size - romTokens.length };
      bestFuzzy = bestFuzzy ? betterCandidate(withExtra, bestFuzzy, true) : withExtra;
    }
  }

  if (bestAll) return { title: bestAll.title, level: 0 };
  if (bestCore) return { title: bestCore.title, level: 1 };
  if (bestFuzzy) return { title: bestFuzzy.title, level: 2 };

  const baseTokens = romTokens.filter((t) => !PATCH_MOD_TOKENS.test(t));
  if (baseTokens.length >= 2 && baseTokens.length < romTokens.length) {
    const baseCore = baseTokens.join(' ');
    let bestBaseCore = null;
    let bestBaseFuzzy = null;
    for (const c of candidates) {
      if (c.coreKey === baseCore) {
        bestBaseCore = bestBaseCore ? betterCandidate(c, bestBaseCore) : c;
        continue;
      }
      if (baseTokens.every((t) => c.coreTokens.has(t))) {
        const withExtra = { ...c, extra: c.coreTokens.size - baseTokens.length };
        bestBaseFuzzy = bestBaseFuzzy ? betterCandidate(withExtra, bestBaseFuzzy, true) : withExtra;
      }
    }
    if (bestBaseCore) return { title: bestBaseCore.title, level: 1 };
    if (bestBaseFuzzy) return { title: bestBaseFuzzy.title, level: 2 };
  }

  return null;
}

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
    "Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png",
    "Legend of Zelda, The - Links Awakening DX - Redux (USA).png",
    "Legend of Zelda, The - Links Awakening DX - DX Plus (USA).png",
  ];
  const r = matchBoxartTitle('Zelda Links Awakening DX.gbc', titles);
  assert.equal(r.title, "Legend of Zelda, The - Links Awakening DX (USA, Europe) (SGB Enhanced) (GB Compatible).png");
  assert.equal(r.level, 2);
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

test('diacritics and quotes are folded for matching', () => {
  assert.equal(getCoreKey('Pokémon - Crystal Version [!].gbc'), getCoreKey('Pokemon Crystal Version'));
  assert.equal(getCoreKey("Link's Awakening"), getCoreKey('Links Awakening'));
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
});
