import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PROFILE_SNAPSHOT_SCHEMA,
  createProfileSnapshot,
  createStorageProfile,
  loadProfileSnapshot,
  resolveProfileSnapshotKey,
  saveProfileSnapshot,
  verifyProfileSnapshot,
  type ProfileStoragePort,
} from '../src/index.mts';

function createMemoryStorage(scheme = 'mem://'): ProfileStoragePort {
  const store = new Map<string, Uint8Array>();
  return {
    scheme,
    async get(key) {
      const value = store.get(key);
      return value ? value.slice() : null;
    },
    async put(key, bytes) {
      store.set(key, bytes.slice());
    },
    async has(key) {
      return store.has(key);
    },
    async delete(key) {
      return store.delete(key);
    },
    async list(prefix = '') {
      return Array.from(store.keys())
        .filter((k) => k.startsWith(prefix))
        .sort();
    },
  };
}

const enc = new TextEncoder();

test('round-trips a persistent profile snapshot through in-memory ProfileStoragePort', async () => {
  const storage = createMemoryStorage();
  const profile = createStorageProfile('work');
  const createdAt = '2026-12-29T10:00:00.000Z';

  const snapshot = await createProfileSnapshot(
    profile,
    {
      'Default/Preferences': enc.encode('{"theme":"dark"}'),
      'Default/Bookmarks': enc.encode('{"roots":{}}'),
      'Local State': enc.encode('{"os_crypt":{}}'),
    },
    createdAt,
  );

  assert.equal(snapshot.schema, PROFILE_SNAPSHOT_SCHEMA);
  assert.equal(snapshot.profileId, 'work');
  assert.equal(snapshot.mode, 'persistent');
  assert.equal(snapshot.createdAt, createdAt);
  assert.deepEqual(
    snapshot.entries.map((e) => e.path),
    ['Default/Bookmarks', 'Default/Preferences', 'Local State'],
  );

  const verification = await verifyProfileSnapshot(snapshot);
  assert.deepEqual(verification, { ok: true });

  const key = await saveProfileSnapshot(storage, snapshot);
  assert.equal(key, 'profiles/work/snapshot.json');
  assert.equal(key, resolveProfileSnapshotKey(profile));
  assert.equal(await storage.has(key), true);

  const loaded = await loadProfileSnapshot(storage, 'work');
  assert.deepEqual(loaded, snapshot);

  const missing = await loadProfileSnapshot(storage, 'nonexistent');
  assert.equal(missing, null);
});

test('createProfileSnapshot is deterministic regardless of input key ordering or Map vs object', async () => {
  const profile = createStorageProfile('pwa:notes');
  const createdAt = '2026-12-29T11:00:00.000Z';
  const aBytes = enc.encode('alpha');
  const bBytes = enc.encode('beta');
  const emptyBytes = new Uint8Array(0);

  const s1 = await createProfileSnapshot(
    profile,
    {
      'z/file.bin': emptyBytes,
      'b/file.txt': bBytes,
      'a/file.txt': aBytes,
    },
    createdAt,
  );

  const map = new Map<string, Uint8Array>([
    ['a/file.txt', aBytes],
    ['z/file.bin', emptyBytes],
    ['b/file.txt', bBytes],
  ]);
  const s2 = await createProfileSnapshot(profile, map, createdAt);

  assert.deepEqual(s1, s2);
  assert.equal(s1.manifestSha256, s2.manifestSha256);
});

test('verifyProfileSnapshot and loadProfileSnapshot fail closed on any tampering', async () => {
  const storage = createMemoryStorage();
  const profile = createStorageProfile('docs');
  const snapshot = await createProfileSnapshot(
    profile,
    {
      'Default/Bookmarks': enc.encode('original-bookmarks'),
      'Default/Preferences': enc.encode('original-prefs'),
    },
    '2026-12-29T12:00:00.000Z',
  );

  // Tampered entry bytes
  const tamperedBytes = {
    ...snapshot,
    entries: [
      { ...snapshot.entries[0]!, bytesBase64: btoa('evil-bookmarks') },
      snapshot.entries[1]!,
    ],
  };
  const bytesResult = await verifyProfileSnapshot(tamperedBytes);
  assert.equal(bytesResult.ok, false);
  assert.match(bytesResult.reason ?? '', /SHA-256 mismatch/);

  // Tampered entry sha256
  const tamperedSha = {
    ...snapshot,
    entries: [
      { ...snapshot.entries[0]!, sha256: '0'.repeat(64) },
      snapshot.entries[1]!,
    ],
  };
  const shaResult = await verifyProfileSnapshot(tamperedSha);
  assert.equal(shaResult.ok, false);
  assert.match(shaResult.reason ?? '', /SHA-256 mismatch/);

  // Tampered manifestSha256
  const tamperedManifest = {
    ...snapshot,
    manifestSha256: 'f'.repeat(64),
  };
  const manifestResult = await verifyProfileSnapshot(tamperedManifest);
  assert.equal(manifestResult.ok, false);
  assert.match(manifestResult.reason ?? '', /manifestSha256 mismatch/);

  // Tampered createdAt metadata (entry hashes still valid, manifest must catch it)
  const tamperedMeta = {
    ...snapshot,
    createdAt: '2099-01-01T00:00:00.000Z',
  };
  const metaResult = await verifyProfileSnapshot(tamperedMeta);
  assert.equal(metaResult.ok, false);
  assert.match(metaResult.reason ?? '', /manifestSha256 mismatch/);

  // Unsorted entries
  const unsorted = {
    ...snapshot,
    entries: [snapshot.entries[1]!, snapshot.entries[0]!],
  };
  const unsortedResult = await verifyProfileSnapshot(unsorted);
  assert.equal(unsortedResult.ok, false);
  assert.match(unsortedResult.reason ?? '', /strictly sorted/);

  // Save refuses tampered snapshot
  await assert.rejects(
    () => saveProfileSnapshot(storage, tamperedManifest),
    /Refusing to save invalid profile snapshot/,
  );

  // Load fails closed if stored bytes are tampered in-place
  const key = resolveProfileSnapshotKey(profile);
  await storage.put(key, enc.encode(JSON.stringify(tamperedBytes)));
  await assert.rejects(
    () => loadProfileSnapshot(storage, 'docs'),
    /Invalid profile snapshot/,
  );

  // Load fails closed on cross-profile swap
  const otherProfile = createStorageProfile('other');
  await storage.put(resolveProfileSnapshotKey(otherProfile), enc.encode(JSON.stringify(snapshot)));
  await assert.rejects(
    () => loadProfileSnapshot(storage, 'other'),
    /id mismatch/,
  );
});

test('refuses to persist ephemeral profile snapshots', async () => {
  const storage = createMemoryStorage();
  const ephemeral = createStorageProfile('ephemeral');
  const snapshot = await createProfileSnapshot(
    ephemeral,
    { 'Default/Cookies': enc.encode('temp') },
    '2026-12-29T13:00:00.000Z',
  );

  assert.equal((await verifyProfileSnapshot(snapshot)).ok, true);
  await assert.rejects(
    () => saveProfileSnapshot(storage, snapshot),
    /Refusing to save snapshot for ephemeral profile/,
  );
  assert.deepEqual(await storage.list(), []);
});
