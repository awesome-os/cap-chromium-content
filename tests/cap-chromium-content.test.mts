import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatChromiumGnArgs,
  loadChromiumContentConfig,
  planIncrementalContentBuild,
  validateChromiumContentConfig,
  type ChromiumContentConfig,
  type ShardReceipts,
} from '../src/index.mts';
import { capabilityManifest, createChromiumContentCapability } from '../src/capability.mts';
import {
  buildFinalLinkFlags,
  listSharedLibraryShards,
  loadChromiumShardsManifest,
} from '../src/shards.mts';

function makeBaselineReceipts(config: ChromiumContentConfig): ShardReceipts {
  const receipts: ShardReceipts = {
    skia: 'skia-sha-1',
    dawn: 'dawn-sha-1',
    content: 'content-sha-1',
  };
  for (const shard of config.sharedShards) {
    receipts[shard] = `${shard}-sha-1`;
  }
  return receipts;
}

test('enforces is_component_build === true and excludes //chrome bloat from finalLinkTargets', () => {
  const config = loadChromiumContentConfig();

  assert.equal(config.gnArgs.is_component_build, true);
  assert.deepEqual(config.finalLinkTargets, ['//content:content', '//content/shell:content_shell']);
  assert.ok(config.excludedBloatTargets.includes('//chrome:chrome'));
  assert.ok(config.finalLinkTargets.every((t) => t.startsWith('//content') && !t.includes('//chrome')));

  const formatted = formatChromiumGnArgs(config.gnArgs);
  assert.match(formatted, /^is_component_build = true$/m);
  assert.match(formatted, /^use_ozone = true$/m);

  assert.throws(
    () =>
      validateChromiumContentConfig({
        ...config,
        gnArgs: { ...config.gnArgs, is_component_build: false },
      }),
    /is_component_build must be true/,
  );

  assert.throws(
    () =>
      validateChromiumContentConfig({
        ...config,
        finalLinkTargets: ['//content:content', '//chrome:chrome'],
      }),
    /exclude monolithic bloat target/,
  );
});

test('when all shared shards hit cache and only content changes, dirtyShards is [] and relinkContentOnly is true', () => {
  const config = loadChromiumContentConfig();
  const prev = makeBaselineReceipts(config);
  const curr: ShardReceipts = {
    ...prev,
    content: 'content-sha-2',
  };

  const plan = planIncrementalContentBuild(prev, curr, config);

  assert.deepEqual(plan.dirtyShards, []);
  assert.equal(plan.contentChanged, true);
  assert.equal(plan.relinkContent, true);
  assert.equal(plan.relinkContentOnly, true);
  assert.deepEqual(plan.finalLinkTargets, ['//content:content', '//content/shell:content_shell']);
  assert.deepEqual(plan.scheduledTargets, ['//content:content', '//content/shell:content_shell']);
  assert.ok(plan.cacheHits.includes('v8'));
  assert.ok(plan.cacheHits.includes('blink'));
  assert.ok(plan.cacheHits.includes('skia'));
  assert.ok(plan.cacheHits.includes('dawn'));
});

test('when only skia or v8 changes, only that shard plus final //content link are scheduled', () => {
  const config = loadChromiumContentConfig();
  const prev = makeBaselineReceipts(config);

  const skiaPlan = planIncrementalContentBuild(prev, { ...prev, skia: 'skia-sha-2' }, config);
  assert.deepEqual(skiaPlan.dirtyShards, ['skia']);
  assert.equal(skiaPlan.relinkContent, true);
  assert.equal(skiaPlan.relinkContentOnly, false);
  assert.deepEqual(skiaPlan.scheduledTargets, ['skia', '//content:content', '//content/shell:content_shell']);
  assert.ok(!skiaPlan.dirtyShards.includes('v8'));

  const v8Plan = planIncrementalContentBuild(prev, { ...prev, v8: 'v8-sha-2' }, config);
  assert.deepEqual(v8Plan.dirtyShards, ['v8']);
  assert.equal(v8Plan.relinkContent, true);
  assert.equal(v8Plan.relinkContentOnly, false);
  assert.deepEqual(v8Plan.scheduledTargets, ['v8', '//content:content', '//content/shell:content_shell']);
  assert.ok(!v8Plan.dirtyShards.includes('skia'));
});

test('preserves future ChromeOS (//ash, //chromeos) and Osmium Ozone extension hooks', () => {
  const config = loadChromiumContentConfig();
  const prev = makeBaselineReceipts(config);
  const plan = planIncrementalContentBuild(prev, prev, config);

  assert.ok(config.futureExtensionHooks.includes('//ash'));
  assert.ok(config.futureExtensionHooks.includes('//chromeos'));
  assert.ok(config.futureExtensionHooks.includes('//ui/ozone/platform/osmium'));
  assert.deepEqual(plan.futureExtensionHooks, config.futureExtensionHooks);
  assert.equal(plan.relinkContent, false);
  assert.deepEqual(plan.scheduledTargets, []);

  assert.equal(capabilityManifest.id, 'io.github.awesome-os.cap-chromium-content');
  const cap = createChromiumContentCapability(config);
  assert.deepEqual(cap['chromium.sharedShards']().futureExtensionHooks, config.futureExtensionHooks);
  assert.equal(cap['chromium.ozone']().osmiumPlatformHook, '//ui/ozone/platform/osmium');
});

test('loads real SHA-256-pinned Chromium independent shared-library shards manifest', () => {
  const manifest = loadChromiumShardsManifest();
  assert.equal(manifest.tag, 'v0.6.0-chromium-shards');
  const libs = listSharedLibraryShards(manifest);
  assert.ok(libs.length >= 10, 'expected >= 10 real shared-lib shards');
  assert.ok(libs.some((l) => l.filename === 'boringssl-shared-linux-x64.tar.gz'));
  assert.ok(libs.some((l) => l.filename === 'harfbuzz-shared-linux-x64.tar.gz'));
});

test('buildFinalLinkFlags supports both PGO and non-PGO final linking with Clang + LLD', () => {
  const noPgo = buildFinalLinkFlags({ pgo: false, target: 'linux-x64' });
  assert.ok(noPgo.includes('-fuse-ld=lld'));
  assert.ok(noPgo.includes('-fno-profile-generate'));

  const withPgo = buildFinalLinkFlags({ pgo: true, pgoProfilePath: 'prof/lumi.profdata', target: 'linux-x64' });
  assert.ok(withPgo.includes('-fuse-ld=lld'));
  assert.ok(withPgo.includes('-fprofile-use=prof/lumi.profdata'));
  assert.ok(withPgo.includes('-fprofile-correction'));
});
