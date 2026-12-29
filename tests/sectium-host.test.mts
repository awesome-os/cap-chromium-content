import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  buildContentShellArgs,
  createStorageProfile,
  describeSectiumHostPlan,
  isAllowedSectiumUrl,
  normalizeProfileId,
  resolveProfileUserDataDir,
} from '../src/sectium-host.mts';
import { loadChromiumContentConfig } from '../src/index.mts';

test('lockstep pins cap-skia and cap-dawn v0.1.0 upstream refs', () => {
  const config = loadChromiumContentConfig();
  const refs = config.externalCapabilityRefs;
  assert.ok(refs, 'expected externalCapabilityRefs in chromium-content.config.json');
  assert.equal(refs['io.github.awesome-os.cap-skia'].release, 'v0.1.0');
  assert.equal(
    refs['io.github.awesome-os.cap-skia'].upstreamRef,
    'a5cfbe337473ec03a109d1682e8d501132522a71',
  );
  assert.equal(refs['io.github.awesome-os.cap-dawn'].release, 'v0.1.0');
  assert.equal(
    refs['io.github.awesome-os.cap-dawn'].upstreamRef,
    '799aeec2346f2aa106bcca967efaab64d9bf4a6f',
  );
});

test('StorageProfile normalizes ids and isolates persistent vs ephemeral dirs', () => {
  assert.equal(normalizeProfileId(' Work Profile! '), 'work-profile');
  assert.equal(normalizeProfileId('pwa:notes'), 'pwa:notes');
  assert.equal(normalizeProfileId('   '), 'default');

  const work = createStorageProfile('work');
  assert.equal(work.mode, 'persistent');
  assert.equal(work.storagePrefix, 'profiles/work/');
  assert.equal(resolveProfileUserDataDir(work, '/var/cache/osmium'), '/var/cache/osmium/work');

  const pwa = createStorageProfile('pwa:notes');
  assert.equal(resolveProfileUserDataDir(pwa, '/var/cache/osmium/'), '/var/cache/osmium/pwa__notes');

  const incognito = createStorageProfile('ephemeral');
  assert.equal(incognito.mode, 'ephemeral');
  assert.equal(resolveProfileUserDataDir(incognito, '/var/cache/osmium'), null);
});

test('buildContentShellArgs maps persistent profile to --user-data-dir and ephemeral to --incognito', () => {
  const surface = {
    id: 'pwa-surface-notes',
    appId: 'org.awesomeos.pwa.notes',
    url: 'https://notes.example/',
    width: 1200,
    height: 800,
  };

  const workArgs = buildContentShellArgs(surface, createStorageProfile('work'), {
    ozonePlatform: 'wayland',
    profileBaseDir: '/tmp/osmium-profiles',
  });
  assert.ok(workArgs.includes('--ozone-platform=wayland'));
  assert.ok(workArgs.includes('--window-size=1200,800'));
  assert.ok(workArgs.includes('--site-per-process'));
  assert.ok(workArgs.includes('--enable-unsafe-webgpu'));
  assert.ok(workArgs.includes('--user-data-dir=/tmp/osmium-profiles/work'));
  assert.equal(workArgs.at(-1), 'https://notes.example/');

  const ephArgs = buildContentShellArgs(surface, createStorageProfile('ephemeral'), {
    ozonePlatform: 'headless',
    profileBaseDir: '/tmp/osmium-profiles',
  });
  assert.ok(ephArgs.includes('--ozone-platform=headless'));
  assert.ok(ephArgs.includes('--incognito'));
  assert.ok(!ephArgs.some((a) => a.startsWith('--user-data-dir=')));
});

test('SectiumSurface rejects disallowed URL schemes and declares Skia + Dawn deps', () => {
  assert.equal(isAllowedSectiumUrl('sectium://home'), true);
  assert.equal(isAllowedSectiumUrl('https://awesome-os.github.io/'), true);
  assert.equal(isAllowedSectiumUrl('javascript:alert(1)'), false);

  assert.throws(
    () =>
      buildContentShellArgs(
        { id: 'bad', appId: 'bad', url: 'javascript:alert(1)' },
        createStorageProfile('default'),
      ),
    /Disallowed SectiumSurface URL scheme/,
  );

  const plan = describeSectiumHostPlan({
    id: 'surf-1',
    appId: 'org.awesomeos.docs',
    url: 'https://awesome-os.github.io/react-native-osmium/',
    profileId: 'docs',
  });
  assert.equal(plan.profile.id, 'docs');
  assert.deepEqual(plan.requiredSharedLibraries, ['libskia.so', 'libwebgpu_dawn.so']);
});

test('native/sectium_content_abi.h exposes the 9 sealed moat-only C ABI entrypoints', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const header = readFileSync(join(root, 'native', 'sectium_content_abi.h'), 'utf8');

  assert.match(header, /#define SECTIUM_CONTENT_ABI_VERSION 1u/);
  const required = [
    'sectium_init',
    'sectium_shutdown',
    'sectium_surface_create',
    'sectium_surface_destroy',
    'sectium_navigate',
    'sectium_resize',
    'sectium_send_input',
    'sectium_eval_js',
    'sectium_on_frame',
  ];
  for (const fn of required) {
    assert.ok(header.includes(`${fn}(`), `missing sealed entrypoint ${fn} in sectium_content_abi.h`);
  }
});
