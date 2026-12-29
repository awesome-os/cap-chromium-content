/**
 * @file src/index.mts
 * @description Shared-component Chromium Content capability configuration,
 * GN argument formatting, and incremental shard build planner for Awesome-OS
 * (`io.github.awesome-os.cap-chromium-content`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type GnArgValue = boolean | number | string;

export interface ChromiumContentGnArgs {
  is_component_build: boolean;
  is_debug: boolean;
  symbol_level: number;
  enable_nacl: boolean;
  enable_extensions: boolean;
  enable_pdf: boolean;
  enable_printing: boolean;
  use_ozone: boolean;
  ozone_platform_wayland: boolean;
  ozone_platform_headless: boolean;
  use_aura: boolean;
  treat_warnings_as_errors: boolean;
  [key: string]: GnArgValue;
}

export interface ExternalCapabilityRef {
  release: string;
  upstreamRef: string;
  sharedLibrary: string;
}

export interface ChromiumContentConfig {
  upstreamChannel: string;
  chromiumDashUrl: string;
  buildMode: 'shared-component-final-content-link';
  gnArgs: ChromiumContentGnArgs;
  sharedShards: string[];
  externalSharedCapabilities: string[];
  externalCapabilityRefs?: Record<string, ExternalCapabilityRef>;
  finalLinkTargets: string[];
  excludedBloatTargets: string[];
  futureExtensionHooks: string[];
}

export type ShardReceipts = Record<string, string | undefined>;

export interface IncrementalContentBuildPlan {
  buildMode: ChromiumContentConfig['buildMode'];
  dirtyShards: string[];
  cacheHits: string[];
  contentChanged: boolean;
  relinkContent: boolean;
  relinkContentOnly: boolean;
  finalLinkTargets: string[];
  scheduledTargets: string[];
  excludedBloatTargets: string[];
  futureExtensionHooks: string[];
  externalSharedCapabilities: string[];
}

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_CONFIG_PATH = join(root, 'chromium-content.config.json');

/**
 * Validates that the Chromium Content configuration strictly enforces
 * shared-component builds (`is_component_build === true`) and links ONLY
 * `//content` targets at the final end with zero `//chrome` browser bloat.
 */
export function validateChromiumContentConfig(config: ChromiumContentConfig): void {
  if (config.gnArgs?.is_component_build !== true) {
    throw new Error(
      'Invalid Chromium Content config: gnArgs.is_component_build must be true so lower subsystems remain reusable shared component libraries.',
    );
  }

  if (!Array.isArray(config.finalLinkTargets) || config.finalLinkTargets.length === 0) {
    throw new Error('Invalid Chromium Content config: finalLinkTargets must contain at least one //content target.');
  }

  const excludedPrefixes = [
    '//chrome',
    ...(config.excludedBloatTargets ?? []),
  ];

  for (const target of config.finalLinkTargets) {
    const isBloated = excludedPrefixes.some(
      (bloat) => target === bloat || target.startsWith(`${bloat}:`) || target.startsWith(`${bloat}/`),
    );
    if (isBloated) {
      throw new Error(
        `Invalid Chromium Content config: finalLinkTargets must exclude monolithic bloat target "${target}".`,
      );
    }
    if (!target.startsWith('//content:') && !target.startsWith('//content/')) {
      throw new Error(
        `Invalid Chromium Content config: finalLinkTargets may only link //content targets, got "${target}".`,
      );
    }
  }
}

/**
 * Loads and validates `chromium-content.config.json` (or an explicit path).
 */
export function loadChromiumContentConfig(configPath: string = DEFAULT_CONFIG_PATH): ChromiumContentConfig {
  const raw = readFileSync(configPath, 'utf8');
  const parsed = JSON.parse(raw) as ChromiumContentConfig;
  validateChromiumContentConfig(parsed);
  return parsed;
}

/**
 * Formats GN build arguments into deterministic `key = value` lines for
 * `gn gen out/Release --args="..."`.
 */
export function formatChromiumGnArgs(gnArgs: Record<string, GnArgValue>): string {
  if (gnArgs.is_component_build !== true) {
    throw new Error('formatChromiumGnArgs requires is_component_build = true.');
  }
  return Object.entries(gnArgs)
    .map(([key, value]) => {
      if (typeof value === 'string') {
        return `${key} = ${JSON.stringify(value)}`;
      }
      return `${key} = ${String(value)}`;
    })
    .join('\n');
}

/**
 * Computes an incremental shared-shard build plan from previous and current
 * SemVer-Triplet / digest receipts.
 *
 * - Enforces `is_component_build === true` and zero `//chrome` bloat in `finalLinkTargets`.
 * - Classifies each shared shard (including external shared capabilities like `skia`/`dawn`)
 *   into `dirtyShards` vs. `cacheHits`.
 * - Guarantees `finalLinkTargets` (`//content`) only re-links when at least one shard
 *   or `content` itself changes.
 * - Sets `relinkContentOnly = true` when all shared shards hit cache and only `content` changed.
 */
export function planIncrementalContentBuild(
  previousReceipts: ShardReceipts,
  currentReceipts: ShardReceipts,
  config: ChromiumContentConfig = loadChromiumContentConfig(),
): IncrementalContentBuildPlan {
  validateChromiumContentConfig(config);

  const shardSet = new Set<string>(config.sharedShards);
  for (const key of Object.keys(previousReceipts)) {
    if (key !== 'content') shardSet.add(key);
  }
  for (const key of Object.keys(currentReceipts)) {
    if (key !== 'content') shardSet.add(key);
  }

  const dirtyShards: string[] = [];
  const cacheHits: string[] = [];

  for (const shard of shardSet) {
    const prev = previousReceipts[shard];
    const curr = currentReceipts[shard];
    if (prev !== curr) {
      dirtyShards.push(shard);
    } else {
      cacheHits.push(shard);
    }
  }

  const contentChanged = previousReceipts.content !== currentReceipts.content;
  const relinkContent = dirtyShards.length > 0 || contentChanged;
  const relinkContentOnly = dirtyShards.length === 0 && contentChanged;
  const finalLinkTargets = relinkContent ? [...config.finalLinkTargets] : [];
  const scheduledTargets = [...dirtyShards, ...finalLinkTargets];

  return {
    buildMode: config.buildMode,
    dirtyShards,
    cacheHits,
    contentChanged,
    relinkContent,
    relinkContentOnly,
    finalLinkTargets,
    scheduledTargets,
    excludedBloatTargets: [...config.excludedBloatTargets],
    futureExtensionHooks: [...config.futureExtensionHooks],
    externalSharedCapabilities: [...config.externalSharedCapabilities],
  };
}

export * from './sectium-host.mts';
export * from './profile-snapshot.mts';
