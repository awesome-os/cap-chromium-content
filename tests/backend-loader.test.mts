import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const loaderBin = join(
  root,
  'dist',
  process.platform === 'win32' ? 'content_backend_loader.exe' : 'content_backend_loader',
);
const smokeBin = join(
  root,
  'dist',
  process.platform === 'win32' ? 'sectium_abi_smoke.exe' : 'sectium_abi_smoke',
);
const cpuSurfaceTestBin = join(
  root,
  'dist',
  process.platform === 'win32' ? 'sectium_cpu_surface_test.exe' : 'sectium_cpu_surface_test',
);

test('content_backend_loader honestly reports abi-shard when no content_shell binary is present', {
  skip: !existsSync(loaderBin) ? `native loader not built yet: ${loaderBin}` : false,
}, () => {
  const raw = execFileSync(
    loaderBin,
    ['--bin', join(root, 'dist', 'nonexistent-content-shell'), '--selftest'],
    { encoding: 'utf8' },
  );
  const parsed = JSON.parse(raw) as {
    ok: boolean;
    selftest: boolean;
    backend: string;
    isNativeBrowser: boolean;
    contentShellBinary: string | null;
    sectiumAbiVersion: number;
    abiShard: {
      abiVersion: number;
      requiresChromeBloat: number;
      allowHttps: boolean;
      allowSectium: boolean;
      denyJavascript: boolean;
    };
  };

  assert.equal(parsed.ok, true);
  assert.equal(parsed.selftest, true);
  assert.equal(parsed.backend, 'abi-shard');
  assert.equal(parsed.isNativeBrowser, false);
  assert.equal(parsed.contentShellBinary, null);
  assert.equal(parsed.sectiumAbiVersion, 1);
  assert.equal(parsed.abiShard.abiVersion, 1);
  assert.equal(parsed.sectiumAbiVersion, parsed.abiShard.abiVersion);
  assert.equal(parsed.abiShard.requiresChromeBloat, 0);
  assert.equal(parsed.abiShard.allowHttps, true);
  assert.equal(parsed.abiShard.allowSectium, true);
  assert.equal(parsed.abiShard.denyJavascript, true);
});

test('sectium_abi_smoke passes strict C11 header conformance checks honestly', {
  skip: !existsSync(smokeBin) ? `native smoke binary not built yet: ${smokeBin}` : false,
}, () => {
  const raw = execFileSync(smokeBin, [], { encoding: 'utf8' });
  const parsed = JSON.parse(raw) as {
    ok: boolean;
    sectiumAbiVersion: number;
    isNativeBrowser: boolean;
    chromeBloat: boolean;
  };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.sectiumAbiVersion, 1);
  assert.equal(parsed.isNativeBrowser, false);
  assert.equal(parsed.chromeBloat, false);
});

test('sectium_cpu_surface_test exercises all 9 ABI entrypoints honestly', {
  skip: !existsSync(cpuSurfaceTestBin)
    ? `native CPU surface lifecycle test not built yet: ${cpuSurfaceTestBin}`
    : false,
}, () => {
  const raw = execFileSync(cpuSurfaceTestBin, [], { encoding: 'utf8' });
  const parsed = JSON.parse(raw) as {
    ok: boolean;
    engine: string;
    isNativeBrowser: boolean;
    entrypointsExercised: number;
    framesEmitted: number;
    lastWidth: number;
    lastHeight: number;
    lastByteLength: number;
    gpuHandle: number;
    evalStatus: number;
    persistentProfile: boolean;
    denyJavascript: boolean;
  };
  assert.equal(parsed.ok, true);
  assert.equal(parsed.engine, 'cpu-surface-shim');
  assert.equal(parsed.isNativeBrowser, false);
  assert.equal(parsed.entrypointsExercised, 9);
  assert.equal(parsed.framesEmitted, 4);
  assert.equal(parsed.lastWidth, 128);
  assert.equal(parsed.lastHeight, 72);
  assert.equal(parsed.lastByteLength, 128 * 72 * 4);
  assert.equal(parsed.gpuHandle, 0);
  assert.ok(parsed.evalStatus < 0);
  assert.equal(parsed.persistentProfile, true);
  assert.equal(parsed.denyJavascript, true);
});
