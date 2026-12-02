# Rendering & ROM Safety Rules

1. **No blind rewrites**: Never replace working rendering or shader code without first proving the root cause of a defect with file/line evidence.
2. **Preserve baseline**: Keep existing emulator output, save states, and input handling intact.
3. **Incremental & reversible**: Isolate new rendering passes (lighting, depth, color grading, post-processing) behind toggles or profiles so each change can be tested and rolled back independently.
4. **ROM integrity**: Never modify original ROM files. Treat ROM patches as a versioned, optional compatibility layer—not a requirement for core rendering.
5. **Profile separation**: Keep game-specific tuning and compatibility profiles separate from core renderer logic.
