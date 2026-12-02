---
name: hd2d-rendering
description: HD-2D rendering, shaders, lighting, depth, and color management for Retro Station. Use when designing, implementing, or tuning 3D/HD-2D visual effects, post-processing, color grading, or depth-based passes.
---

# HD-2D Rendering

## When to Use
- Designing or modifying the HD-2D rendering pipeline
- Writing or tuning shaders (lighting, bloom, depth of field, tilt-shift, shadows, color grading)
- Fixing washed-out rendering, contrast, gamma/sRGB, or texture filtering issues

## Guidelines
1. **Color Space & Gamma**: Verify linear vs. sRGB conversions at every pass boundary. Avoid double-gamma or washed-out blending.
2. **Pixel Clarity**: Preserve crisp pixel-art sprites (nearest-neighbor / integer-friendly sampling) while allowing smooth lighting, depth, and post-processing on the 3D/environment layers.
3. **Depth & Lighting**: Check whether scene depth is actually populated and bound before adding depth-dependent effects (DoF, fog, ambient occlusion).
4. **Independent Passes**: Keep each visual effect modular and toggleable so performance and visual quality can be measured per pass.
5. **Performance**: Target smooth frame times on mobile/Android WebView/GPU; avoid unnecessary full-screen passes or high-tap blurs without profiling.
