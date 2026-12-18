#!/usr/bin/env node
/**
 * @file scripts/sync-upstream.mts
 * @description Queries ChromiumDash for the latest Stable Linux release and
 * computes an incremental shared-shard build plan via `planIncrementalContentBuild`.
 * Gracefully falls back when offline or when `AWESOME_SYNC_DRY_RUN=true`.
 */
import {
  loadChromiumContentConfig,
  planIncrementalContentBuild,
  type ShardReceipts,
} from '../src/index.mts';

interface ChromiumDashRelease {
  version?: string;
  hashes?: {
    chromium?: string;
    v8?: string;
    skia?: string;
    dawn?: string;
  };
}

const config = loadChromiumContentConfig();
const dryRun = process.env.AWESOME_SYNC_DRY_RUN === 'true';
const dashUrl = process.env.AWESOME_UPSTREAM_URL || config.chromiumDashUrl;

async function fetchLatestStable(): Promise<{ version: string; hashes: Record<string, string>; offline: boolean }> {
  if (dryRun) {
    return {
      version: 'dry-run-stable',
      hashes: {},
      offline: false,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(dashUrl, {
      headers: { accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const payload = (await response.json()) as ChromiumDashRelease[];
    const latest = Array.isArray(payload) ? payload[0] : undefined;
    const version = latest?.version ?? 'unknown-stable';
    const hashes: Record<string, string> = {};
    if (latest?.hashes?.chromium) hashes.content = latest.hashes.chromium;
    if (latest?.hashes?.v8) hashes.v8 = latest.hashes.v8;
    if (latest?.hashes?.skia) hashes.skia = latest.hashes.skia;
    if (latest?.hashes?.dawn) hashes.dawn = latest.hashes.dawn;
    return { version, hashes, offline: false };
  } catch {
    return {
      version: 'offline-fallback',
      hashes: {},
      offline: true,
    };
  }
}

const upstream = await fetchLatestStable();

const previousReceipts: ShardReceipts = {
  skia: 'cached-skia',
  dawn: 'cached-dawn',
  content: 'cached-content',
};
const currentReceipts: ShardReceipts = {
  skia: upstream.hashes.skia ?? 'cached-skia',
  dawn: upstream.hashes.dawn ?? 'cached-dawn',
  content: upstream.hashes.content ?? 'cached-content',
};

for (const shard of config.sharedShards) {
  previousReceipts[shard] = `cached-${shard}`;
  currentReceipts[shard] = upstream.hashes[shard] ?? `cached-${shard}`;
}

const plan = planIncrementalContentBuild(previousReceipts, currentReceipts, config);

console.log(
  JSON.stringify({
    ok: true,
    upstreamVersion: upstream.version,
    dirtyShards: plan.dirtyShards,
    cacheHits: plan.cacheHits,
    relinkContentOnly: plan.relinkContentOnly,
  }),
);
