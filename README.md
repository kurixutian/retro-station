# Retro Pocket (Retro Station)

[![Live Web App](https://img.shields.io/badge/Play%20Now-kurixutian.github.io%2Fretro--station-10b981?style=for-the-badge&logo=github)](https://kurixutian.github.io/retro-station/)
[![Android APK](https://img.shields.io/badge/Download-Android%20APK-3DDC84?style=for-the-badge&logo=android&logoColor=white)](https://github.com/kurixutian/retro-station/releases/latest)
[![Buy Me A Coffee](https://img.shields.io/badge/Buy%20Me%20A%20Coffee-Support%20Development-FFDD00?style=for-the-badge&logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/kurixutian)

A tactile, offline-first mobile & web Libretro handheld emulator frontend with automatic core detection, per-game save state slots, customizable on-screen touch controls, CRT/LCD hardware shaders, and private zero-cost Google Drive cloud sync.

## Play Now

- **Play in your browser:** [https://kurixutian.github.io/retro-station/](https://kurixutian.github.io/retro-station/)
- **Install the Android App (APK):** [Download v1.3.4 from GitHub Releases](https://github.com/kurixutian/retro-station/releases/latest) — install the native app so your ROMs and saves are stored on your device instead of depending on browser local storage.

### What's New in v1.3.4
- **Up to 16x Fast-Forward & Smoother Gameplay**: Added `16x` fast-forward speed, fixed the in-game FPS readout during fast-forward, and improved frame pacing on high-refresh-rate screens and after switching apps.
- **Safer Nintendo DS Saves & Working Mute**: Touch-only DS games now auto-save reliably, saving/loading while paused works smoothly, backgrounding saves your progress immediately, and the Mute toggle now works on Android Nintendo DS.
- **Better Controls, Haptics & Back Button**: Added Android Back button navigation, working vibration feedback on Android, automatic button release on controller disconnect/app switch, and fixed typing inside menus.
- **Patched Game Badges & Smoother Imports**: Added a `PATCHED` label on game covers, cleaner patched ROM filenames, improved `.ups` and `.xdelta` patch support, and faster large-game importing.
- **More Reliable Cloud Sync & Backups**: Protected newer cloud saves from being overwritten by older offline copies, stopped deleted save slots from coming back, fixed save slots beyond Slot 4, kept device-local packs off Google Drive, and improved backup safety.
- **Sharper Visuals & Faster Performance**: Fixed blur ghosting in HD-2D Diorama mode, improved lighting/pixel clarity, smoother layout editing and library scrolling, better offline support, and updated the Privacy Policy.

### What's New in v1.3.3
- **NDS Landscape Hybrid Fix**: Fixed Nintendo DS landscape hybrid black screen via `RGBA_8888` EGL surface and `GL_RGB` blit copy texture in `NativeNdsPlugin`.
- **NDS Landscape Swap Screens**: Added a **Swap Screens** toggle next to Fast-Forward in NDS landscape hybrid mode (with automatic active-touch release and dynamic touch routing) for both native Android and Web/PWA.
- **NDS Stability & Memory Fix**: Disabled `melonds_jit_fast_memory` (eliminating `ARMJIT_Memory::SigsegvHandler` double-fault `SIGSEGV` crashes and ~2 GB FastMem memory spikes) and guarded `pause()`/`resume()` on `isGameLoaded()`.

### What's New in v1.3.2
- **Nintendo DS Hybrid Landscape Mode**: Full-height primary top screen with a top-right touch screen, balanced control decks, and instant portrait-to-landscape rotation.
- **Matte Hardware Skins**: Tactile dark-charcoal handheld shells, recessed screen bezels, domed action buttons, and console-specific speaker grilles across Nintendo DS, GBA, GBC, GB, and SNES.
- **Accent Colors & Dark/Light Themes**: Choose between Dark Mode, Light Mode, AMOLED Black Mode, and 5 accent colors (`Emerald`, `Magenta`, `Cyan`, `Amber`, `Violet`).
- **Large ROM Cloud Sync & Offline Backups**: Sync ROMs up to 600 MB via Google Drive, export/import directly to a device folder on Android APK, or export/import uncompressed `.zip` archives on web/PWA.
- **UI & Control Polish**: Symmetrical `L`/`R` and `Select`/`Start` layout mirroring, top-pinned portrait screens, compact 1-row save state slots, custom sort menu, and system-filtered in-game shader controls.

### What's New in v1.3.1
- **Native `.xdelta` ROM Patching**: Added built-in support for `.xdelta` patch files alongside `.bps` and `.ups` (including large Nintendo DS ROM hacks), with automatic base-ROM checksum verification.
- **Check for Updates**: Added a manual **Check for Updates** button in Settings above Buy Me a Coffee and improved automatic release update notifications.

### What's New in v1.3.0
- **Nintendo DS Support (Android & Web)**: Play Nintendo DS games with dual-screen rendering, responsive bottom-screen touch input, and full X/Y/A/B, L/R, D-Pad, Start, and Select controls.
- **Cross-Device DS Saves & Save States**: Battery saves and save states sync cleanly between the Android app and browser, with automatic save backup and import/export support.
- **Dedicated DS Layout & Controls**: Added an independent Nintendo DS control layout profile with a centered 2-button Pause/Fast-Forward bar and non-overlapping default button placement in both portrait and landscape.
- **DS Screen & Display Polish**: Added a pure-black Nintendo DS bezel with crisp square screen corners, a glowing console badge, AMOLED Black Mode, Edge-to-Edge Screen, CRT Scanlines, DS LCD Grid Lines, and Bezel Vignette Shadow.

### What's New in v1.2.1
- **Graphics Controls**: Added Original, Pixel Enhanced, Depth-Aware 2.5D, and HD-2D Diorama modes, an Experimental Graphics master switch, Low / Medium / High renderer quality presets, and local renderer diagnostics.
- **ROM Compatibility & Safe Enhancements**: Added ROM hash/header identification, version-aware profile checks, BPS/UPS patch compatibility validation, derived patched ROMs, save backups, and rollback. Original ROM files remain untouched.
- **Versioned Profiles & Scene Packs**: Added verified profile and scene-pack imports with SHA-256 validation, compatibility checks, dependency validation, and rollback.
- **Save Slot Improvements**: Added slot renaming, dynamic slot growth, and confirmation prompts for destructive state actions.
- **Release Hardening**: Added renderer resource/context-loss stress coverage and cloud-sync isolation coverage for device-local derived ROM and scene-pack data.

### What's New in v1.1.4
- **HD-2D Diorama (WebGL) Shader**: Multi-pass GPU shader with separable Gaussian tilt-shift focus, warm highlight bloom, feathered directional cast shadows, and deep ACES/black-contrast grading.
- **RTC Time-of-Day Lighting**: Automatically detects hardware RTC support (GB/GBC MBC3 & GBA RTC titles) to shift sun angle and day/sunset/moonlight mood with your clock.
- **mGBA Color Correction**: Enabled `mgba_color_correction: "Auto"` for GBA cores to eliminate washed-out raw LCD brightness, plus `.debug` side-by-side package ID for debug builds.

### What's New in v1.1.3
- **Updated App & PWA Icon**: Replaced all legacy icons across the web app, PWA manifest, and Android adaptive/round launchers with the updated Retro Station icon.

### What's New in v1.1.2
- **New Minimalist App & PWA Icon**: Replaced all legacy icons across the web app, PWA manifest, and Android adaptive/round launchers with the new black-and-white Retro Station icon.

### What's New in v1.1.1
- **Draggable Menu & Control Customizer Fixes**: Menu button is draggable in portrait and slides horizontally along the bottom edge in landscape; Start/Select and L/R resize together, 3-button transport bar scales down to 35%, and the Edit Controls `Done` button fits cleanly inside the dialog.
- **Reliable Downloads & Full Backup Export**: Patched ROMs and full-library backups stream directly to Android `Downloads` (without crashing on large libraries) and support `Choose Folder…` via the system file picker.
- **Rename & Release Toast**: Fixed cover/sync issues when renaming cartridges and added a non-blocking update toast when a new GitHub release is available.

### What's New in v1.1.0
- **Cartridge Insertion Animation**: Custom cartridge plug-in animation with the selected game's cover art replaces raw loading/decompression screens.
- **Compact In-Game Menu**: Icon-only Menu trigger fixed at the bottom-left with a drop-up quick menu (`Home`, `Config Dialog`, `Edit Buttons`, `Hide/Show Buttons`, `Full Screen`).
- **Fixed Fullscreen & Carousel Sync**: Improved cross-browser Fullscreen toggle and instant featured hero dot indicator sync while swiping.
- **Cleaner Fallback Covers & Modular Services**: Removed overlapping text/badges from missing-boxart placeholders and split cloud sync, D-pad, and layout state into dedicated modules.

## Screenshots

| Cartridge Binder (Portrait) | Pause Menu & Save States | Edit Touch Controls |
| :---: | :---: | :---: |
| ![Catalog Portrait](screenshots/01-catalog-portrait.png) | ![In-Game Menu](screenshots/07-ingame-menu.png) | ![Edit Controls](screenshots/08-edit-controls-portrait.png) |

| Display & Shaders | Cloud Save Vault | Controls & Keybindings |
| :---: | :---: | :---: |
| ![Appearance & Shaders](screenshots/03-appearance-shaders.png) | ![Cloud Vault](screenshots/04-cloud-vault.png) | ![Controls Guide](screenshots/05-controls-guide.png) |

**Landscape Mode:**

![Catalog Landscape](screenshots/02-catalog-landscape.png)

## Features

- **Multi-System Cores**: Automatic core matching for Game Boy (`.gb` → `gambatte`), Game Boy Color (`.gbc` → `gambatte`), Game Boy Advance (`.gba` → `mgba`), and Nintendo DS (`.nds` → native ARM64 `libmelondsds` on Android / WASM `pilas-melonds` on web/PWA). (NES/SNES/Genesis detection exists for boxart metadata only; those systems are not launchable yet.)
- **Tactile Cartridge Binder & Slot-1 Deck**: Physical cartridge shelf with automatic Libretro boxart resolution, quick cartridge swapping, and 4 isolated save state slots per game.
- **Visual Enhancement Tiers (Settings → Display)**: `Original` (raw core bypass), `Pixel Enhanced` (Tier 1: crisp pixel scaling, single-pass color, highlight bloom), `Depth-Aware 2.5D` (Tier 2: authored depth-pack DoF/fog/parallax/normal lighting — needs a compatible pack), and `HD-2D Diorama` (Tier 3: full-screen Octopath-style 3D tilted diorama, or external HD-2D scene packs). One-tap A/B toggle in-game; every tier falls back safely to Original on unsupported hardware.
- **Renderer Quality Presets**: Low / Medium / High with automatic device-capability capping and graceful WebGL context-loss recovery (see Diagnostics in Settings → Display while in-game).
- **Hardware-Style Touch & Controller Input**: Zero-drop sliding D-pad, customizable & scalable portrait/landscape control layouts (3 saved slots per orientation), haptic feedback, and plug-and-play Bluetooth/USB Gamepad & Keyboard support.
- **CRT & Handheld Shaders**: Combinable scanlines, Game Boy dot-matrix LCD grid, RGB phosphor bloom, Trinitron curved bezel vignette, color accuracy profiles, and true-black AMOLED battery saver mode.
- **Private Cloud Vault & Offline Backups**: Synchronize save states, SRAM battery saves (`.sav` / `.srm`), and library metadata directly to your personal Google Drive `appDataFolder`, or export/restore a single offline `.json` backup file anytime.
- **Flasher-Ready Battery Exports**: Export raw `.sav` (GB Operator / FlashGBX) or `.srm` (RetroArch) battery RAM directly from any cartridge.

## Compatibility Matrix (v1.3.4)

| System | Core | Original | Tier 1 Pixel Enhanced | Tier 2 Depth 2.5D | Tier 3 HD-2D Diorama | Battery Saves |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| Game Boy (`.gb`) | `gambatte` | ✅ | ✅ | ✅ (needs depth pack) | ✅ | ✅ `.sav` / `.srm` |
| Game Boy Color (`.gbc`) | `gambatte` | ✅ | ✅ | ✅ (needs depth pack) | ✅ | ✅ `.sav` / `.srm` + `.rtc` (RTC carts) |
| Game Boy Advance (`.gba`) | `mgba` | ✅ | ✅ (mGBA color correction) | ✅ (needs depth pack) | ✅ | ✅ `.sav` / `.srm` + `.rtc` (RTC carts) |
| Nintendo DS (`.nds`) | `libmelondsds` (Android) / `pilas-melonds` (Web) | ✅ | — | — | — | ✅ `.sav` / `.srm` / `.dsv` |

- **Renderer quality presets** apply to all systems; effective quality is auto-capped by GPU capability (WebGL1 → Low; `MAX_TEXTURE_SIZE < 4096` → Medium).
- **Tier 2 / Tier 3** require no ROM modification: depth/HD-2D packs are optional content-addressed imports; unsupported or invalid packs fall back to Tier 1 with a reason shown in Diagnostics.
- **Non-destructive ROM enhancement**: BPS/UPS patches are applied to a derived cached copy (`enhanced:*`) only after exact source-hash verification, with save backups and rollback. Originals are never touched.
- **Cloud sync isolation**: Only your library, settings, save states, and battery saves sync to Drive. Derived ROMs, patches, profiles, scene packs, and assets (`enhanced:*`, `profile:*`, `scenepack:*`, `asset:*`) stay on-device.

## Local Development

```bash
npm install
npm run dev
```

### Build Single-File Production Bundle

```bash
npm run build
npm test
```

## Support the Project

If you enjoy using **Retro Pocket**, consider supporting its development:

[![Buy Me A Coffee](https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png)](https://buymeacoffee.com/kurixutian)

- **Buy Me a Coffee:** [https://buymeacoffee.com/kurixutian](https://buymeacoffee.com/kurixutian)


## License & Legal

- **Copyright:** Copyright (c) 2026 `kurixutian`. All rights reserved. Unauthorized copying, redistribution, rebranding, or plagiarism of this project's source code, UI, or assets without explicit permission is prohibited.
- **No Copyrighted Content Included:** Retro Pocket is a frontend only. It does **not** include, host, or distribute any copyrighted game ROMs or BIOS files. Users are solely responsible for supplying their own legally obtained game backups.
- **Third-Party Licenses:** Libretro cores, Capacitor, React, and other open-source libraries used by this project remain subject to their respective open-source licenses.
