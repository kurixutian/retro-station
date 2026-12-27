# Changelog

## v1.3.4
- **Up to 16x Fast-Forward & Smoother Gameplay**: Added a `16x` speed option for fast-forward, fixed the FPS counter during fast-forward, and prevented freezes or slow-motion on 90 Hz / 144 Hz phones and after switching apps.
- **Safer Nintendo DS Saves & Audio**: Touch-only DS games now auto-save properly, saving/loading while paused no longer stalls, backgrounding saves your progress right away, and the Mute button now works on Android Nintendo DS.
- **More Reliable Controls & Navigation**: Android Back button now closes menus and pauses games naturally, haptics now work reliably on Android, held buttons release cleanly if a controller disconnects or you switch apps, and typing inside menus no longer triggers game buttons.
- **Improved Patched Games Support**: Added a `PATCHED` badge on game cards and hero covers, cleaner patched game filenames without duplicate version tags, better `.ups` and `.xdelta` patch compatibility, and faster importing for large games.
- **Stronger Cloud Sync & Backups**: Kept local patched games and scene packs on your device instead of using Drive storage, stopped deleted save slots from reappearing, prevented older offline saves from overwriting newer ones, added support for showing and cleaning up save slots beyond Slot 4, and improved backup reliability.
- **Sharper Visuals & Faster Performance**: Fixed double-image blur in HD-2D Diorama mode, smoother lighting and shadows, crisper pixel scaling, faster control layout dragging, smoother library scrolling, and improved offline support.
- **Security & Privacy Polish**: Tightened sign-in, backup, and offline caching protections, updated the Privacy Policy, and fixed false "update available" alerts.

## v1.3.3
- **NDS Landscape Hybrid Fix**: Fixed Nintendo DS landscape hybrid black screen by using an `RGBA_8888` EGL surface and `GL_RGB` blit copy texture in `NativeNdsPlugin`.
- **NDS Landscape Swap Screens**: Added a **Swap Screens** toggle next to Fast-Forward in NDS landscape hybrid mode (with automatic active-touch release and dynamic touch routing) for both native Android and Web/PWA.
- **NDS Stability & Memory Fix**: Disabled `melonds_jit_fast_memory` (eliminating `ARMJIT_Memory::SigsegvHandler` double-fault `SIGSEGV` crashes and ~2 GB FastMem memory spikes) and guarded `pause()`/`resume()` on `isGameLoaded()`.

## v1.3.2
- **Nintendo DS Hybrid Landscape Layout**: Full-height primary top screen paired with a top-right bottom touch screen, balanced left/right control decks, accurate touch mapping, and seamless portrait-to-landscape switching.
- **Tactile Matte Hardware Skins**: Pure-CSS matte dark-charcoal handheld shells (with AMOLED Black Mode support), recessed screen bezels, recessed D-pad and button wells, and system-authentic speaker grilles for Nintendo DS, GBA, GBC, GB, and SNES.
- **Symmetrical Layout Editor**: Automatic mirror dragging for `L`/`R` and `Select`/`Start`, top-pinned default portrait screens, dead-zone-free vertical position slider, and a cleaner grouped layout editor dialog.
- **Themes, Accent Colors & In-Game Graphics**: Simplified global Dark/Light theme toggle with 5 accent color swatches (`Emerald`, `Magenta`, `Cyan`, `Amber`, `Violet`), and moved system-filtered CRT/LCD shaders and experimental graphics into the in-game Config menu.
- **Large ROM Cloud Sync & Platform-Split Backups**: Raised Google Drive ROM sync up to 600 MB with chunked uploads, added direct folder export/import on Android APK, uncompressed `.zip` archive backup on web/PWA, and cross-platform restore.
- **UI & Save Slot Polish**: Custom binder sort popover, crisp hero carousel card snapping, streamlined Cloud Save modal, and compact 1-row State Slots in both in-game and library details modals.

## v1.3.1
- **Native `.xdelta` ROM Patching**: Added built-in `.xdelta` patch support alongside `.bps` and `.ups` so large Nintendo DS ROM hacks can be patched directly in-app without external tools.
- **Check for Updates**: Added a **Check for Updates** button in Settings above Buy Me a Coffee and improved automatic update notifications.

## v1.3.0
- **Nintendo DS Support (Android & Web)**: Added full Nintendo DS gameplay with dual-screen rendering, accurate bottom-screen touch input, and X/Y/A/B, L/R, D-Pad, Start, and Select controls.
- **Cross-Device DS Saves & Save States**: Battery saves and save states now sync seamlessly between the Android app and the web app, including full backup and restore support.
- **Dedicated DS Control Layout**: Added an independent Nintendo DS layout profile with a centered 2-button Pause/Fast-Forward bar and non-overlapping default button placement for portrait and landscape.
- **DS Screen & Display Polish**: Added a pure-black Nintendo DS bezel with sharp square corners, a console badge, AMOLED Black Mode, Edge-to-Edge Screen, CRT Scanlines, DS LCD Grid Lines, and Bezel Vignette Shadow.
