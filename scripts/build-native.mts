#!/usr/bin/env node
/**
 * @file scripts/build-native.mts
 * @description Compiles the shared C11 ABI library `libawesome_chromium_content_abi.{so,dll,dylib}`
 * using Clang (zero Zig, zero external libraries).
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcPath = join(root, 'native', 'content_abi_shard.c');
const distDir = join(root, 'dist');
mkdirSync(distDir, { recursive: true });

const outFile = process.platform === 'win32'
  ? 'libawesome_chromium_content_abi.dll'
  : process.platform === 'darwin'
    ? 'libawesome_chromium_content_abi.dylib'
    : 'libawesome_chromium_content_abi.so';
const outPath = join(distDir, outFile);

const compiler = process.env.CC || 'clang';
const flags = [
  '-std=c11',
  '-O3',
  ...(process.platform === 'win32' ? [] : ['-fPIC']),
  '-shared',
  '-Wall',
  '-Wextra',
  '-Werror',
  '-o',
  outPath,
  srcPath,
];

const res = spawnSync(compiler, flags, { cwd: root, stdio: 'inherit' });
if (res.error) throw new Error(`Failed to execute ${compiler}: ${res.error.message}`);
if (res.status !== 0) throw new Error(`Native build failed with exit code ${res.status}`);

const bytes = readFileSync(outPath);
const sha256 = createHash('sha256').update(bytes).digest('hex');
console.log(JSON.stringify({ ok: true, file: outFile, bytes: bytes.byteLength, sha256 }));
