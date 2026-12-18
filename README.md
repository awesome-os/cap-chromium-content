# `io.github.awesome-os.cap-chromium-content`

Awesome-OS / Osmium **Chromium Content Capability** (`@awesome-os/cap-chromium-content`).

## Architecture: Shared Component Shards + Final `//content`-Only Link

Instead of compiling a monolithic `//chrome` browser binary, `cap-chromium-content` builds every lower Chromium subsystem as an independent **shared component library** (`is_component_build = true`) and **links ONLY the `//content` subfolder at the final end**:

1. **Shared Component Libraries (`is_component_build = true`)**
   - Internal shared shards: `base`, `mojo`, `net`, `gpu`, `viz`, `cc`, `v8`, `blink`
   - External shared capabilities consumed over `native-abi`:
     - `io.github.awesome-os.cap-skia` (`libskia`)
     - `io.github.awesome-os.cap-dawn` (`libwebgpu_dawn`)
2. **Final `//content`-Only Link (Zero `//chrome` Bloat)**
   - Final link targets are strictly limited to `//content:content` and `//content/shell:content_shell`.
   - Monolithic browser targets (`//chrome:chrome`, `//chrome/browser`, `//extensions`, `//pdf`) are explicitly excluded and rejected by validation.
3. **Preserved Shared `.so` Artifacts & Future Extension Hooks**
   - Every shared component `.so` artifact and its SemVer-Triplet receipt is preserved in OCI-CAS.
   - Future **ChromeOS (`//ash`, `//chromeos`)**, the **Osmium Ozone backend (`//ui/ozone/platform/osmium`)**, or full browser extensions can link directly against the exact same shared libraries without rebuilding lower subsystems.
4. **Incremental Auto-Update Magic**
   - Daily upstream checks (`scripts/sync-upstream.mts`) query ChromiumDash Stable releases and compute an incremental build plan via `planIncrementalContentBuild(previousReceipts, currentReceipts)`.
   - Only dirty shared shards rebuild; when all shared shards hit cache and only `content` changes, `dirtyShards` is `[]` and `relinkContentOnly` is `true`, re-linking only `//content` at the end.

## Usage

```bash
npm run build:prebuilt
npm test
npm run sync:upstream
```

## Capability Metadata

- **ID:** `io.github.awesome-os.cap-chromium-content`
- **Kinds:** `runtime`, `web-engine`
- **Isolation:** `native-abi`
- **Provides:** `chromium.content`, `chromium.sharedShards`, `chromium.incrementalPlan`, `chromium.ozone`
- **Requires:** `io.github.awesome-os.cap-skia`, `io.github.awesome-os.cap-dawn`
