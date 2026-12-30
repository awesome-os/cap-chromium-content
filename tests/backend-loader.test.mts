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
