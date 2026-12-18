/**
 * @file src/capability.mts
 * @description Awesome-OS Capability entrypoint (`io.github.awesome-os.cap-chromium-content`).
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatChromiumGnArgs,
  loadChromiumContentConfig,
  planIncrementalContentBuild,
  validateChromiumContentConfig,
  type ChromiumContentConfig,
  type ShardReceipts,
} from './index.mts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export const capabilityManifest = JSON.parse(
  readFileSync(join(root, 'manifest.json'), 'utf8'),
) as Record<string, unknown>;

export {
  formatChromiumGnArgs,
  loadChromiumContentConfig,
  planIncrementalContentBuild,
  validateChromiumContentConfig,
};

export function createChromiumContentCapability(config: ChromiumContentConfig = loadChromiumContentConfig()) {
  validateChromiumContentConfig(config);
  return {
    'chromium.content': () => ({
      buildMode: config.buildMode,
      finalLinkTargets: [...config.finalLinkTargets],
      excludedBloatTargets: [...config.excludedBloatTargets],
      gnArgsFormatted: formatChromiumGnArgs(config.gnArgs),
    }),
    'chromium.sharedShards': () => ({
      sharedShards: [...config.sharedShards],
      externalSharedCapabilities: [...config.externalSharedCapabilities],
      futureExtensionHooks: [...config.futureExtensionHooks],
    }),
    'chromium.incrementalPlan': (
      previousReceipts: ShardReceipts,
      currentReceipts: ShardReceipts,
    ) => planIncrementalContentBuild(previousReceipts, currentReceipts, config),
    'chromium.ozone': () => ({
      use_ozone: config.gnArgs.use_ozone,
      ozone_platform_wayland: config.gnArgs.ozone_platform_wayland,
      ozone_platform_headless: config.gnArgs.ozone_platform_headless,
      use_aura: config.gnArgs.use_aura,
      osmiumPlatformHook: config.futureExtensionHooks.find((h) => h.includes('ozone')) ?? null,
    }),
  };
}
