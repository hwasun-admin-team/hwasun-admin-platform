# 행정망 한글 문서 편집기

Source: https://github.com/edwardkim/rhwp
Pinned upstream commit: `1a76570e833917d15817415a53c09ad61ab3203f` (`@rhwp/core`, `@rhwp/editor` 0.8.7).
License: MIT; upstream copyright and third-party notices are preserved alongside this file.

This directory contains the Studio TypeScript/CSS/HTML required to build a complete self-hosted editor. It contains no example documents, tests, developer documentation, sample files, private records or prebuilt application JavaScript. The WASM parser is supplied by the integrity-locked npm dependency. `upstream-manifest.json` records the original upstream file hashes before the small local changes below.

Local integration changes:

- `main.ts`: reports mutation metadata to the exact same-origin parent with a per-frame session identifier; disables document recovery backups.
- `recovery/autosave-store.ts`, `recent/recent-store.ts`, `history/idb-store.ts`: use their existing ephemeral memory paths, never IndexedDB. Document history and names disappear with the frame.
- `core/font-loader.ts`: substitutes four self-hosted OFL Noto fonts for every font request. Original document font names remain in the serialized document. Exact Hancom layout is not guaranteed.
- `core/wasm-bridge.ts`: rejects external linked image fetches. Embedded document images are supported.
- The embedded export handlers use the engine's content-loss report and refuse to return a file when it reports omitted controls, reduced metadata or lost binary resources. The original and unsaved working copy remain available.
- `hwasun-host-policy.ts` and the command dispatcher restrict editing in read-only mode while keeping viewport zoom and scrolling available.
- `canvaskit-disabled.ts`: omits the optional CanvasKit renderer and binary; Canvas2D remains active.
- The local build strips console diagnostics, disables the HwpCtrl plugin and external webfonts, omits PWA/service worker registration, and adds a restrictive CSP. The host uses upstream `chrome=embed`, which removes new/open/save/drop/recovery document replacement commands.

Build with `node scripts/build-document-editor.mjs`. It uses installed npm dependencies only and writes ignored static assets to `public/document-editor`; it does not download code or upload documents. The host bridge always supplies a local `studioUrl` and never opens the upstream hosted demo.

Noto Sans KR and Noto Serif KR fonts are distributed unmodified under SIL OFL 1.1; their copyright and license texts are in `rhwp-studio/public/fonts`.

HWP and HWPX can be edited and serialized in their original formats. This is an independent open-source editor, with compatibility limits; preserve the uploaded original and verify a downloaded edited file in Hancom before final submission. No claim of perfect Hancom compatibility is made.
