#!/usr/bin/env node
/**
 * @file scripts/build-native.mts
 * @description Compiles the shared C11 ABI library
 * `libawesome_chromium_content_abi.{so,dll,dylib}` and the dynamic backend
 * selector `content_backend_loader{.exe,}` using Clang (zero external deps).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const shardSrc = join(root, 'native', 'content_abi_shard.c');
const loaderSrc = join(root, 'native', 'content_backend_loader.c');
const smokeSrc = join(root, 'native', 'sectium_abi_smoke.c');
const cpuShimSrc = join(root, 'native', 'sectium_cpu_surface_shim.c');
const cpuTestSrc = join(root, 'native', 'sectium_cpu_surface_test.c');
const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });

const isWin = process.platform === 'win32';
const isMac = process.platform === 'darwin';

const outFile = isWin
  ? 'libawesome_chromium_content_abi.dll'
  : isMac
    ? 'libawesome_chromium_content_abi.dylib'
    : 'libawesome_chromium_content_abi.so';
const outPath = join(distDir, outFile);
const implibPath = join(distDir, 'libawesome_chromium_content_abi.lib');

const loaderFile = isWin ? 'content_backend_loader.exe' : 'content_backend_loader';
const loaderPath = join(distDir, loaderFile);

const smokeFile = isWin ? 'sectium_abi_smoke.exe' : 'sectium_abi_smoke';
const smokePath = join(distDir, smokeFile);

const cpuShimFile = isWin
  ? 'libsectium_cpu_surface.dll'
  : isMac
    ? 'libsectium_cpu_surface.dylib'
    : 'libsectium_cpu_surface.so';
const cpuShimPath = join(distDir, cpuShimFile);
const cpuShimImplibPath = join(distDir, 'libsectium_cpu_surface.lib');

const cpuTestFile = isWin ? 'sectium_cpu_surface_test.exe' : 'sectium_cpu_surface_test';
const cpuTestPath = join(distDir, cpuTestFile);

const compiler = process.env.CC || 'clang';

const shardFlags = [
  '-std=c11',
  '-O3',
  ...(isWin ? [`-Wl,/implib:${implibPath}`] : ['-fPIC']),
  '-shared',
  '-Wall',
  '-Wextra',
  '-Werror',
  '-o',
  outPath,
  shardSrc,
];

const t0 = performance.now();
const useShell = isWin && /\.(cmd|bat)$/i.test(compiler);
const shardRes = spawnSync(compiler, shardFlags, { cwd: root, stdio: 'inherit', shell: useShell });
if (shardRes.error) throw new Error(`Failed to execute ${compiler}: ${shardRes.error.message}`);
if (shardRes.status !== 0) throw new Error(`Native shard build failed with exit code ${shardRes.status}`);

const loaderFlags = [
  '-std=c11',
  '-O2',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-o',
  loaderPath,
  loaderSrc,
  ...(isWin
    ? [implibPath]
    : [
        outPath,
        ...(isMac ? ['-Wl,-rpath,@loader_path'] : ['-Wl,-rpath,$ORIGIN', '-ldl']),
      ]),
];

const loaderRes = spawnSync(compiler, loaderFlags, { cwd: root, stdio: 'inherit', shell: useShell });
if (loaderRes.error) throw new Error(`Failed to execute ${compiler}: ${loaderRes.error.message}`);
if (loaderRes.status !== 0) throw new Error(`Native loader build failed with exit code ${loaderRes.status}`);

const smokeFlags = [
  '-std=c11',
  '-O2',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-o',
  smokePath,
  smokeSrc,
];

const smokeRes = spawnSync(compiler, smokeFlags, { cwd: root, stdio: 'inherit', shell: useShell });
if (smokeRes.error) throw new Error(`Failed to execute ${compiler}: ${smokeRes.error.message}`);
if (smokeRes.status !== 0) throw new Error(`Native ABI smoke build failed with exit code ${smokeRes.status}`);

const cpuShimFlags = [
  '-std=c11',
  '-O2',
  '-DAWESOME_SECTIUM_CONTENT_BUILD',
  ...(isWin ? [`-Wl,/implib:${cpuShimImplibPath}`] : ['-fPIC']),
  '-shared',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-o',
  cpuShimPath,
  cpuShimSrc,
];

const cpuShimRes = spawnSync(compiler, cpuShimFlags, { cwd: root, stdio: 'inherit', shell: useShell });
if (cpuShimRes.error) throw new Error(`Failed to execute ${compiler}: ${cpuShimRes.error.message}`);
if (cpuShimRes.status !== 0) throw new Error(`CPU surface shim build failed with exit code ${cpuShimRes.status}`);

const cpuTestFlags = [
  '-std=c11',
  '-O2',
  '-Wall',
  '-Wextra',
  '-Wpedantic',
  '-Werror',
  '-o',
  cpuTestPath,
  cpuTestSrc,
  ...(isWin
    ? [cpuShimImplibPath]
    : [
        cpuShimPath,
        ...(isMac ? ['-Wl,-rpath,@loader_path'] : ['-Wl,-rpath,$ORIGIN']),
      ]),
];

const cpuTestRes = spawnSync(compiler, cpuTestFlags, { cwd: root, stdio: 'inherit', shell: useShell });
if (cpuTestRes.error) throw new Error(`Failed to execute ${compiler}: ${cpuTestRes.error.message}`);
if (cpuTestRes.status !== 0) throw new Error(`CPU surface lifecycle test build failed with exit code ${cpuTestRes.status}`);

const bytes = readFileSync(outPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
const loaderBytes = readFileSync(loaderPath);
const loaderSha256 = createHash('sha256').update(loaderBytes).digest('hex');
const smokeBytes = readFileSync(smokePath);
const smokeSha256 = createHash('sha256').update(smokeBytes).digest('hex');
const cpuShimBytes = readFileSync(cpuShimPath);
const cpuShimSha256 = createHash('sha256').update(cpuShimBytes).digest('hex');
const cpuTestBytes = readFileSync(cpuTestPath);
const cpuTestSha256 = createHash('sha256').update(cpuTestBytes).digest('hex');

console.log(JSON.stringify({
  ok: true,
  timingMs: Number((performance.now() - t0).toFixed(2)),
  file: outFile,
  bytes: bytes.byteLength,
  sha256,
  loader: {
    file: loaderFile,
    bytes: loaderBytes.byteLength,
    sha256: loaderSha256,
  },
  smoke: {
    file: smokeFile,
    bytes: smokeBytes.byteLength,
    sha256: smokeSha256,
  },
  cpuSurfaceShim: {
    file: cpuShimFile,
    bytes: cpuShimBytes.byteLength,
    sha256: cpuShimSha256,
  },
  cpuSurfaceTest: {
    file: cpuTestFile,
    bytes: cpuTestBytes.byteLength,
    sha256: cpuTestSha256,
  },
}));
