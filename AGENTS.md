# Retro Station — Agent Rules

## Model and Skill Workflow
- Use relevant skills before starting work.
- Use Caveman for concise agent communication.
- Use Ponytail to prevent overengineering.
- Use investigate-first for bugs and unexpected behavior.
- Use hd2d-rendering for rendering and shader work.
- Use renderer-forensics for pipeline tracing and visual defect diagnosis.
- Use rom-compatibility for ROM-related work.

## Development Rules
- Investigate before modifying existing architecture.
- Preserve existing emulator functionality.
- Do not replace working rendering systems without evidence.
- Prefer incremental, reversible changes.
- Avoid unnecessary dependencies and abstractions.
- Keep original ROM files untouched.
- Never apply ROM patches without verification.
- Support ROM version detection and compatibility checks.
- Keep game-specific profiles separate from core rendering.
- Preserve backward compatibility.

## Testing
- Build after meaningful changes.
- Test actual emulator output, not just compilation.
- Compare screenshots against approved visual references.
- Check color accuracy, lighting, depth and pixel clarity.
- Measure rendering performance.
- Test multiple ROMs and versions.

## Phase Protocol
- Execute one roadmap phase at a time.
- Report findings before implementation.
- Wait for user test results before advancing.
- Fix current-phase failures before proceeding.

## Completion Report
Always report:
- Features added
- Features updated
- Bugs fixed
- Tests performed
- Build status
- Known limitations
- Rollback instructions
