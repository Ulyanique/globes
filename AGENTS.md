# Agent Notes

## Verification commands

- Full build + typecheck + unit/architecture tests: `npm run check`
- Unit & architecture tests only: `npm test` (`node --test tests/*.test.mjs`)
- Visual browser checks against `./dist`: `npm run test:visual` (`node --test tests/visual/*.test.mjs`)
  - Screenshots are written to `tests/visual/output/` (git-ignored; override with `GLOBES_VISUAL_DIR`).

## Visual testing with `@sparticuz/chromium`

This repo uses `@sparticuz/chromium` + `playwright-core` (zero system browser or apt packages required) for headless visual and DOM checks via `tests/visual/browser.mjs` and `tests/visual/visual.test.mjs`.

Key implementation details when extending visual tests:

1. **Bundled shared libraries on non-AL2023 Linux** — Outside Amazon Linux 2023, `chromium.executablePath()` skips inflating `node_modules/@sparticuz/chromium/bin/al2023.tar.br`, causing `libnspr4.so: cannot open shared object file`. `tests/visual/browser.mjs` explicitly calls `inflate(al2023Tar)` and `setupLambdaEnvironment(path.join(os.tmpdir(), 'al2023', 'lib'))`, which satisfies all `ldd` dependencies without installing OS packages.
2. **Headless flag & WebGPU** — Strip Chromium's `--headless='shell'` flag when launching through Playwright (`headless: true`), pass `--enable-unsafe-webgpu`, and set `VK_ICD_FILENAMES` to `path.join(os.tmpdir(), 'vk_swiftshader_icd.json')`. Always navigate to an `http://127.0.0.1` (secure context) URL — `navigator.gpu` is undefined on `about:blank`.
3. **SwiftShader limits & headless swapchain** — Bundled SwiftShader WebGPU exposes `maxStorageBuffersPerShaderStage = 10` and `maxSampledTexturesPerShaderStage = 16`. `g2p.wgsl` strips the unused `affine` binding when `affineStrength === 0` (11 → 10), `kelp_build.wgsl` and `reef_build.wgsl` bind only per-entry-point resources (max 9 and 10 storage buffers), `kelpKernels` disables kelp simulation with a warning below 11 storage buffers, and `GlobeView.precompile()` skips `foamMesh` (17 sampled textures) below 17 textures. All compute shaders and the 7 non-foam render pipelines compile and render with zero WebGPU validation errors on SwiftShader. However, `@sparticuz/chromium` `158.0.1` crashes on WebGPU canvas swapchain presentation (`OperationError: A valid external Instance reference no longer exists.` even on a blank `clearValue` pass), while offscreen `GPUTexture` rendering succeeds. `tests/visual/visual.test.mjs` therefore uses a test-only `GPUCanvasContext` offscreen readback shim (only when `maxStorageBuffersPerShaderStage < 11`) to verify real rendered WebGPU pixels; `Clear Water`, `Koi`, and `Anemone Reef` all render live through this path.
4. **Testing real UI states without mocks in `src/`** — `AppShell` constructs `AppUI` and `Cursor` before `createWorld()`. Use `addInitScript` to override `navigator.gpu` when testing the splash screen, no-WebGPU fallback, responsive viewports, or cursor/reduced-motion behavior.
5. **Running Electron / full WebGPU** — Real desktop windows, macOS/Windows wallpaper capture, Wayland `workArea` centering, native swapchain presentation, kelp simulation (`>= 11` storage buffers), and Sea Foam rendering (`>= 17` sampled textures) require a host GPU or desktop display server.
