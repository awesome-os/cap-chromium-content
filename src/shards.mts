/**
 * @file src/shards.mts
 * @description Real independent Chromium shared-library shard catalog (ported from
 * `awesome-os/sectium-browser` `v0.6.0-chromium-shards`) plus PGO / non-PGO final
 * link helper using pure Clang + LLD (zero monolithic 40-100 GB checkout).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface ChromiumShardArtifact {
  filename: string;
  sha256: string;
  kind: 'headers' | 'shared-lib';
  download_url: string;
}

export interface ChromiumShardsManifest {
  schema: string;
  tag: string;
  total_artifacts: number;
  artifacts: ChromiumShardArtifact[];
}

export interface ShardLinkOptions {
  pgo?: boolean;
  pgoProfilePath?: string;
  target?: 'linux-x64' | 'linux-arm64' | 'win32-x64' | 'darwin-arm64';
  useLld?: boolean;
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST_PATH = join(root, 'manifests', 'chromium-shards.json');

export function loadChromiumShardsManifest(path: string = MANIFEST_PATH): ChromiumShardsManifest {
  return JSON.parse(readFileSync(path, 'utf8')) as ChromiumShardsManifest;
}

export function listSharedLibraryShards(
  manifest: ChromiumShardsManifest = loadChromiumShardsManifest(),
): ChromiumShardArtifact[] {
  return manifest.artifacts.filter((a) => a.kind === 'shared-lib');
}

/**
 * Generates deterministic Clang + LLD final link flags for linking the
 * prebuilt independent Chromium shards **with or without PGO** at the last step.
 */
export function buildFinalLinkFlags(options: ShardLinkOptions = {}): string[] {
  const useLld = options.useLld ?? true;
  const pgo = options.pgo ?? false;
  const flags: string[] = [
    '-O3',
    ...(useLld ? ['-fuse-ld=lld'] : []),
    ...(options.target === 'win32-x64' ? [] : ['-fPIC', '-shared']),
  ];
  if (pgo) {
    flags.push(`-fprofile-use=${options.pgoProfilePath ?? 'profiles/chromium-content.profdata'}`);
    flags.push('-fprofile-correction');
  } else {
    flags.push('-fno-profile-generate');
  }
  return flags;
}
