# Retro Station HD-2D — Session Handoff & Migration Summary

**Repository**: `/data/data/com.termux/files/home/projects/retro-station-capacitor`  
**Branch / Base Commit**: `main` at `7c4ed8c` (`tag: v1.1.4`) — working tree has uncommitted Phases 1–5 changes ready for Phase 6 & final release commit.  
**Master Roadmap**: `/storage/emulated/0/Download/retro-station-hd2d-master-roadmap.md`  
**Agent Rules**: `AGENTS.md`, `.agents/rules/rendering-safety.md`, `.agents/skills/{hd2d-rendering,renderer-forensics,rom-compatibility}/SKILL.md`

---

## 1. Current Status at a Glance

| Roadmap Phase | Status | Notes |
| :--- | :--- | :--- |
| **Phase 0** — Reconnaissance & Baseline | **Done & Verified** | Root-caused v1.1.4 washed-out output (`dof * 0.86` screen-Y blur, `pow(2.65)` crush, `acesFilm`, `-42%` shadow crush, double CSS filter, destructive `updateExistingGameRom`). |
| **Phase 1** — Universal Pixel-Preserving Renderer (Tier 1) | **Done & Verified** | Clean WebGL2/WebGL1 shader pipeline, single linear/sRGB conversion, halo-clamped sharpen, bright-pass-only bloom, 1-tap Original bypass. |
| **Phase 2** — Depth-Aware 2.5D Foundation (Tier 2) | **Done & Verified** | Real supplied depth/mask/normal maps only (zero screen-Y heuristics), DoF with UI/sprite protection, depth fog, D-pad parallax, normal lighting, synthetic test fixture, offline draft estimator. |
| **Phase 3** — ROM Identity & Enhancement-Patch Infrastructure | **Done & Verified** | Zero-dep streaming SHA-256, GBA/GBC header parser, hardened BPS/UPS patcher, atomic derived ROM cache (`enhanced:*`), save backups & rollback, original ROMs strictly read-only. |
| **Phase 4** — Versioned Game Profiles & Scene-Pack Delivery | **Done & Verified** | Declarative v1 schemas (`profile:*`, `scenepack:*`, `asset:*`), `.zip` bundle importer (`fflate`), full SHA-256 verification, dependency graph/cycle checks, rollback, GC. |
| **Phase 5** — True HD-2D Scene Reconstruction / Octopath Diorama (Tier 3) | **Implemented & Deployed (Awaiting Final User Visual Confirmation)** | Pivoted from external courtyard diorama to **Full-Screen Octopath 3D Diorama** directly on the live game, then fixed dark-on-light UI text blur (`textEdgeHint`) and bottom-locked perspective framing with blurred game-backdrop expansion. |
| **Phase 6** — Compatibility, Optimization & Release Hardening | **Implemented & Deployed (Awaiting User On-Device Verification)** | Quality presets (`Low / Medium / High`, auto-capped by GPU capability, live-recomputable), in-app local-only renderer diagnostics readout (Settings → Display while in-game), leak/context-loss stress suite (`tests/phase6Hardening.test.mjs`, 8 tests), cloud-sync isolation test, README compatibility matrix, v1.2.0 (`versionCode 7`). |

---

## 2. Target Device, Build & Verification Commands

- **Android Debug Package**: `com.retrostation.app.debug` (`android/app/build/outputs/apk/debug/app-debug.apk`)
- **ADB Target**: `adb -s 192.168.254.101:32909` (Xiaomi 17 `25069PTEBG`, Android 16, `ARM Mali-G720 MC7` OpenGL ES 3.2, WebView `158.0.8127.46`). *Always pass `-s 192.168.254.101:32909` because multiple ADB transports appear (`127.0.0.1:5555`, `emulator-5554`, etc.).*
- **Verified Checks (as of latest Phase 5 deploy)**:
  - `npm test`: **84 / 84 passing** (`node --test tests/*.test.mjs`)
  - `npx tsc --noEmit`: **0 errors**
  - `npm run build`: **Passing** (`dist/index.html` = `822.06 kB` raw / `226.06 kB` gzip via `vite-plugin-singlefile`)
  - `npx cap copy android && ./android/gradlew -p android :app:assembleDebug`: **BUILD SUCCESSFUL** (`app-debug.apk` ~4.8 MB)
  - `adb -s 192.168.254.101:32909 install -r android/app/build/outputs/apk/debug/app-debug.apk`: **Installed & launched**

---

## 3. Architecture & File Inventory

### A. Rendering Engine (`src/renderer/`)
- **`src/renderer/types.ts`**: `VisualMode` (`'original' | 'tier1' | 'tier2' | 'tier3'`), `FrameContract` (`getFrameContract`), `Tier1Config`, `resolveTier1Config`, `resolveTier2Config`, `resolveTier3Config`.
- **`src/renderer/shaders/tier1Shaders.ts`**: `TIER1_VERTEX_SHADER`, `TIER1_BRIGHT_PASS_FRAGMENT_SHADER`, `TIER1_BLUR_FRAGMENT_SHADER`, `TIER1_COMPOSITE_FRAGMENT_SHADER`.
- **`src/renderer/depthTypes.ts` & `src/renderer/depthFixtures.ts` & `src/renderer/shaders/tier2Shaders.ts`**:
  - `DepthPackBundle`, `validateDepthPack`, `clampTier2Config`, `createSyntheticDepthPack`, `estimateDraftDepthMapOffline`.
  - `TIER2_COMPOSITE_FRAGMENT_SHADER` (real-depth CoF blur, UI/sprite protection masks, depth fog, parallax, normal lighting, `debugDepth` view).
- **`src/renderer/hd2dTypes.ts` & `src/renderer/hd2dFixtures.ts` & `src/renderer/shaders/tier3Shaders.ts`**:
  - Records the Phase 5 PoC decision (`HD2D_RENDERER_DECISION`: custom WebGL2 chosen over Three.js to avoid ~620 KB bloat in `vite-plugin-singlefile` + `<iframe srcDoc>`).
  - `Tier3Config` (`dioramaTilt: 12`, `dioramaDof: 0.52`, `sunWarmth: 0.62`, `octopathBloom: 0.18`, `particles: 0.48`, `dioramaVignette: 0.34`, `cameraSway: 0.45`, `shadowQuality`, `pixelArtFilter`, etc.).
  - `TIER3_DIORAMA_VERTEX_SHADER` / `TIER3_DIORAMA_FRAGMENT_SHADER` / `TIER3_OCTOPATH_COMPOSITE_FRAGMENT_SHADER`:
    - Renders the live emulator frame on a subdivided `24×16` 3D tilted perspective mesh with hardware `DEPTH_COMPONENT16` Z-buffer.
    - Bottom-locked perspective math (`overscanY = camDist / (cosT*camDist + sinT)`, `overscanX = (camDist - sinT*overscanY) / camDist`) keeps the bottom edge 100% aligned to screen width/bottom while receding the top edge inward, filling upper/side margins with a softly feathered blurred expansion of the game (`_tex` blurred into `_fboC`).
    - `textEdgeHint` (local neighbor span + luma diff) protects both dark-on-light (`WINGULL ♀ Lv4`) and white-on-dark (`WINGULL appeared!`) UI text from tilt-shift blur and bloom.
  - Also retains full 3D mesh + 24-bit directional shadow map + upright cylindrical billboard shaders (`TIER3_SHADOW_*`, `TIER3_SCENE_*`) for optional external `hd2d` scene packs (`setHd2dPack`), plus `hd2dFixtures.ts` (`createVerdantCourtyardScenePack`, unused in default UI).
- **`src/renderer/iframeRendererScript.ts`**:
  - Self-contained WebGL2 -> WebGL1 overlay renderer injected into EmulatorJS `<iframe srcDoc>`.
  - Manages cached programs, FBOs (`_fboA`/`_fboB` bloom, `_fboC`/`_fboD` blur/DoF, `_sceneFbo` + `_shadowFbo` with `DEPTH_COMPONENT16`), `gm.getFrameNum()` dirty gating, `_setRendererPaused` rAF stop, WebGL context loss/restore, automatic fallback to Tier 1/Original, `getRendererDiagnostics()`.

### B. ROM Identity, Patching, Profiles & Scene Packs (`src/services/`)
- **`src/services/romIdentity.ts`**: Streaming FIPS 180-4 `Sha256Hasher`, `computeSha256Hex`, `computeSha256FromBlob`, `parseRomHeader`, `identifyRomBytes` (GBA/GBC `gameCode`, `makerCode`, `revisionLabel`, `hasRtc`).
- **`src/services/bpsPatcher.ts`**: Hardened BPS & UPS patchers (`MAX_PATCHED_ROM_BYTES = 128 MB`, varint overflow & skip-offset bounds checks).
- **`src/services/romEnhancement.ts`**: `validatePatchPlan`, `buildDerivedEnhancedRom`, `backupGameSavesBeforeEnhancement`, atomic `commitDerivedRomAtomically` (`enhanced_tmp:<id>` -> `enhanced_prev:<id>` -> `enhanced:<id>`), `rollbackToPreviousDerivedRom`.
- **`src/services/profileSchemas.ts`**: Strict declarative v1 schemas for `GameProfileManifest` and `ScenePackManifest`, v0->v1 migration, `validateScenePackGraph`, `matchRomToProfile` (`compatible` / `incompatible-revision` / `missing-rom-hash` / `unsupported`), and `hd2d` geometry/material asset validation.
- **`src/services/profileManager.ts`**: IndexedDB storage (`profile:<id>`, `scenepack:<id>`, `asset:<sha256>`), `.zip` bundle importer (`fflate`), SHA-256 verification before commit, rollback, unreferenced asset GC, and `resolveRuntimeEnhancementForRom` (resolving both `depthPack` and `hd2dPack`).

### C. UI & App Integration
- **`src/App.tsx`**: Non-destructive derived ROM install/launch (`Original` vs `Enhanced` toggle), pre-Phase-3 ROM hash/header hydration on boot/launch, `profileRev` invalidation, debounced `markLocalSaveModified` (`600ms`).
- **`src/services/emulator/playerBridge.ts`**: Bridges `ejs-set-renderer-config`, `ejs-set-depth-pack`, `ejs-set-hd2d-pack`, `ejs-set-parallax`, `ejs-set-hdr3d` into the iframe.
- **`src/constants/shaders.ts`**: Disables host DOM CSS `filter` during `'original'`, `'tier1'`, `'tier2'`, `'tier3'` modes to avoid double color grading.
- **`src/components/emulator/InGameView.tsx`**: 1-tap A/B visual mode toggle (`Sparkles`), D-pad parallax/sway dispatch, runtime profile/pack resolution.
- **`src/components/modals/SettingsModal.tsx`**: 4-tier Visual Mode selector (`Original`, `Pixel Enhanced`, `Depth-Aware 2.5D`, `HD-2D Diorama`), per-game vs global override toggle, **Reset Neutral**, and Tier 1/2/3 sliders.
- **`src/components/modals/PatchManagerModal.tsx` & `src/components/modals/SaveSlotsModal.tsx`**: Source-hash compatibility checks, non-destructive derived ROM patching & rollback, profile/scene-pack `.zip` import/enable/rollback/removal.

### D. Automated Tests (`tests/`)
All 84 tests in `tests/*.test.mjs` pass:
- Existing suites (`backupExport`, `binaryStorage`, `boxartMatch`, `bpsPatcher`, `cloudRomSettingsSync`, `cloudSync`, `cloudSyncOAuth`, `cloudSyncSafety`, `cores`, `romArchive`)
- New suites: `tests/tier1Renderer.test.mjs`, `tests/tier2Depth.test.mjs`, `tests/romEnhancement.test.mjs`, `tests/profileDelivery.test.mjs`, `tests/tier3Hd2dScene.test.mjs`.

---

## 4. Critical Technical Gotchas (Do Not Re-Introduce)

1. **Node 26 Native TypeScript Stripping (`npm test`)**:
   - Always use `import type { ... }` for TypeScript interfaces/types in `.ts` files imported by `tests/*.test.mjs`. Value imports of erased types throw `SyntaxError`.
   - Never put backticks inside comments or strings in `.ts` files if they could confuse parsers — keep GLSL comments plain ASCII without backticks.
2. **`tsconfig.json` has `"strict": false`**:
   - TypeScript does **not** narrow discriminated unions on `if (!res.ok)`. Return unified flat result interfaces (`{ ok: boolean; data: T | null; error: string | null }`).
3. **Never reload EmulatorJS `<iframe srcDoc>` on live settings changes**:
   - `playerSrcDoc` `useMemo` in `InGameView.tsx` must NOT depend on live slider/shader state (like `coreColorCorrection`); otherwise adjusting sliders reloads EmulatorJS from CDN mid-game and triggers `"Network Error"`.
4. **Cloud Sync Key Isolation**:
   - Keep `enhanced:*`, `profile:*`, `scenepack:*`, and `asset:*` out of `src/cloudSync.ts` sync prefixes so Google Drive `appDataFolder` is not bloated by derived binaries.

---

## 5. Exact Next Steps for the Next CLI

1. **Wait for User Confirmation on Latest Phase 5 Build**:
   - The user has the bottom-locked + blurred-backdrop Octopath Diorama APK installed on Xiaomi 17. Confirm it looks good and text (`WINGULL ♀ Lv4`, dialogue) is readable.
2. **Execute Phase 6 — Compatibility, Optimization & Release Hardening**:
   - **Design first -> get user approval -> implement**:
     - Device capability quality presets (`Low | Medium | High`) in `RendererCapabilities` + automatic fallback under low-GPU/context-loss conditions.
     - In-app privacy-respecting renderer diagnostics readout (WebGL version, GPU renderer string, active tier, FBO sizes, measured FPS, fallback reason).
     - Resource disposal & memory-leak stress test (repeated game switching, tier switching, WebGL context loss/restore across `original`, `tier1`, `tier2`, `tier3`).
     - Cross-core verification (`gambatte` GB/GBC + `mgba` GBA), ROM patching/rollback, save states & `.sav`/`.rtc` battery exports.
     - Update documentation / compatibility matrix (`README.md` or release notes).
   - Run `npm test && npx tsc --noEmit && npm run build && npx cap copy android`, assemble APK, install via ADB, verify on-device, and deliver the final Completion Report.
