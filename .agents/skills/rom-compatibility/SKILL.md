---
name: rom-compatibility
description: ROM identification, versioning, patch management, and future update compatibility for Retro Station. Use when inspecting ROM loading, game profiles, or compatibility layers.
---

# ROM Compatibility

## When to Use
- Inspecting how ROMs are loaded, hashed, or identified
- Creating or updating game-specific rendering/compatibility profiles
- Managing optional, versioned ROM patches

## Guidelines
1. **Never Touch Originals**: Original ROM files must remain unmodified.
2. **Renderer First**: Do not use ROM patches to work around core renderer, shader, or color-space bugs. Fix the renderer first.
3. **Version Detection**: Identify ROMs by checksum/header/version before applying any profile or patch.
4. **Separation of Concerns**: Keep game-specific profiles in `profiles/` (or designated config) separate from core rendering code.
5. **Backward Compatibility**: Ensure existing ROMs and future updates continue to load cleanly when profiles are absent.
