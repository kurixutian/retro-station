---
name: renderer-forensics
description: Trace rendering pipeline, inspect GPU output, and diagnose visual defects in Retro Station. Use when investigating washed-out colors, missing depth, shader bugs, or discrepancies against visual references.
---

# Renderer Forensics

## When to Use
- Diagnosing why rendered output looks washed out, blurry, too dark, or different from the reference
- Tracing framebuffers, render targets, uniforms, and shader passes
- Identifying GPU/WebGL/WebGPU backend limitations

## Workflow
1. **Map the Pipeline**: Trace from ROM/frame source -> texture upload -> vertex/fragment shaders -> render targets -> final composite.
2. **Inspect State & Uniforms**: Check blend modes, clear colors, gamma/tone-mapping, texture filtering (`LINEAR` vs `NEAREST`), and mipmap settings.
3. **Prove Root Cause**: Cite exact files, shader lines, and render-pass order before proposing any fix.
4. **Verify Visually**: Compare before/after screenshots against the visual reference, not just build success.
