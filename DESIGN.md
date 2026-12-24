# DESIGN.md

Numeric design and presentation contract for `dustinford02` portfolio
surfaces and companion web views. This is an internal maintenance document
and is excluded from GitHub Pages in `_config.yml`.

## Portfolio numeric tokens

Companion portfolio web surfaces (such as `dustin-ford-portfolio`) follow
these exact numeric constraints:

- **Surface depth (3 levels per mode):**
  - Professional mode: `#070b14` (canvas), `#0d1526` (surface), `#142038` (raised).
  - Innovation Lab mode: `#03050b` (void), `#0a1830` (stage), `#0f1a33` (panel).
- **Borders (1 hairline + 1 strong interactive per mode):**
  - Professional mode: `1px solid #2a3a5c` (primary), `1px solid #5a6f96` (strong).
  - Innovation Lab mode: `1px solid #31456e` (primary), `1px solid #6a80ab` (strong).
- **Radii:** primary card radius `12px` (`10px` buttons/controls, `6px` chips, `20px` featured bays, `999px` pills).
- **Elevation:** `0` drop shadows (`box-shadow` and `drop-shadow` disabled).
- **Accessibility floors:** `>= 7.0:1` body text (WCAG AAA), `>= 4.5:1` UI text, `>= 3.0:1` non-text borders/focus indicators, and `prefers-reduced-motion: reduce` disabling transitions and animations.

## GitHub profile Markdown rules (`README.md`)

- Exactly one top-level `#` heading and no skipped heading levels.
- Zero badge walls, visitor counters, tracking pixels, or raw executable HTML.
- Descriptive link text only (never "click here").
- Source-backed claims only per `docs/PROFILE_SOURCES.md`, separating completed credentials from work in progress.
