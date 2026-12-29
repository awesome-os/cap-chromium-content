/**
 * @file src/profile-snapshot.mts
 * @description Tier-2 Unbridged Browser Profile snapshots using structural
 * `ProfileStoragePort` and Web Crypto SHA-256 verification.
 *
 * Pure module: zero `node:*`, zero npm deps, `erasableSyntaxOnly: true`.
 */

import {
  createStorageProfile,
  normalizeProfileId,
  type StorageProfile,
  type StorageProfileMode,
} from './sectium-host.mts';

export const PROFILE_SNAPSHOT_SCHEMA = 'awesome-os.profile-snapshot.v1' as const;

export interface ProfileStoragePort {
  readonly scheme: string;
  get(key: string): Promise<Uint8Array | null>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  has(key: string): Promise<boolean>;
  delete(key: string): Promise<boolean>;
  list(prefix?: string): Promise<readonly string[]>;
}

export interface ProfileSnapshotEntry {
  readonly path: string;
  readonly bytesBase64: string;
  readonly sha256: string;
}

export interface ProfileSnapshot {
  readonly schema: typeof PROFILE_SNAPSHOT_SCHEMA;
  readonly profileId: string;
  readonly mode: StorageProfileMode;
  readonly createdAt: string;
  readonly entries: readonly ProfileSnapshotEntry[];
  readonly manifestSha256: string;
}

export type ProfileSnapshotFiles =
  | Readonly<Record<string, Uint8Array>>
  | ReadonlyMap<string, Uint8Array>;

export interface ProfileSnapshotVerificationResult {
  readonly ok: boolean;
  readonly reason?: string;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: true });
const SHA256_HEX_RE = /^[0-9a-f]{64}$/;

function encodeBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function decodeBase64(base64: string): Uint8Array {
  if (base64.length === 0) return new Uint8Array(0);
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'Web Crypto API (globalThis.crypto.subtle) is required for profile snapshots.',
    );
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await subtle.digest('SHA-256', copy.buffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function normalizeEntryPath(rawPath: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.split('/').some((seg) => seg === '' || seg === '.' || seg === '..')) {
    throw new Error(`Invalid profile snapshot entry path: "${rawPath}"`);
  }
  return normalized;
}

function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

async function computeManifestSha256(
  schema: string,
  profileId: string,
  mode: StorageProfileMode,
  createdAt: string,
  entries: readonly ProfileSnapshotEntry[],
): Promise<string> {
  const canonical = JSON.stringify({
    schema,
    profileId,
    mode,
    createdAt,
    entries: entries.map((entry) => ({
      path: entry.path,
      bytesBase64: entry.bytesBase64,
      sha256: entry.sha256,
    })),
  });
  return sha256Hex(textEncoder.encode(canonical));
}

function toFileEntries(files: ProfileSnapshotFiles): Array<[string, Uint8Array]> {
  if (files instanceof Map) {
    return Array.from(files.entries());
  }
  return Object.entries(files);
}

/**
 * Resolves the canonical storage key `<storagePrefix>snapshot.json` for a profile.
 */
export function resolveProfileSnapshotKey(profileOrId: StorageProfile | string): string {
  const profile =
    typeof profileOrId === 'string' ? createStorageProfile(profileOrId) : profileOrId;
  const prefix = profile.storagePrefix.endsWith('/')
    ? profile.storagePrefix
    : `${profile.storagePrefix}/`;
  return `${prefix}snapshot.json`;
}

/**
 * Creates a deterministic, SHA-256-sealed `ProfileSnapshot` using Web Crypto.
 * Entries are normalized and sorted strictly by path code units.
 */
export async function createProfileSnapshot(
  profile: StorageProfile,
  files: ProfileSnapshotFiles,
  createdAt: string = new Date().toISOString(),
): Promise<ProfileSnapshot> {
  const seen = new Set<string>();
  const rawEntries: Array<{ path: string; bytes: Uint8Array }> = [];

  for (const [rawPath, bytes] of toFileEntries(files)) {
    const path = normalizeEntryPath(rawPath);
    if (seen.has(path)) {
      throw new Error(`Duplicate normalized profile snapshot entry path: "${path}"`);
    }
    seen.add(path);
    rawEntries.push({ path, bytes });
  }

  rawEntries.sort((a, b) => compareCodeUnits(a.path, b.path));

  const entries: ProfileSnapshotEntry[] = [];
  for (const item of rawEntries) {
    entries.push({
      path: item.path,
      bytesBase64: encodeBase64(item.bytes),
      sha256: await sha256Hex(item.bytes),
    });
  }

  const manifestSha256 = await computeManifestSha256(
    PROFILE_SNAPSHOT_SCHEMA,
    profile.id,
    profile.mode,
    createdAt,
    entries,
  );

  return {
    schema: PROFILE_SNAPSHOT_SCHEMA,
    profileId: profile.id,
    mode: profile.mode,
    createdAt,
    entries,
    manifestSha256,
  };
}

/**
 * Verifies every entry's SHA-256 digest and the overall `manifestSha256`.
 * Fail-closed: returns `{ ok: false, reason }` on any tampering or schema violation.
 */
export async function verifyProfileSnapshot(
  snapshot: unknown,
): Promise<ProfileSnapshotVerificationResult> {
  if (!snapshot || typeof snapshot !== 'object') {
    return { ok: false, reason: 'Snapshot must be a non-null object.' };
  }

  const candidate = snapshot as Record<string, unknown>;
  if (candidate.schema !== PROFILE_SNAPSHOT_SCHEMA) {
    return {
      ok: false,
      reason: `Unsupported snapshot schema: expected "${PROFILE_SNAPSHOT_SCHEMA}".`,
    };
  }
  if (typeof candidate.profileId !== 'string' || candidate.profileId.length === 0) {
    return { ok: false, reason: 'Snapshot profileId must be a non-empty string.' };
  }
  if (candidate.mode !== 'persistent' && candidate.mode !== 'ephemeral') {
    return { ok: false, reason: 'Snapshot mode must be "persistent" or "ephemeral".' };
  }
  if (typeof candidate.createdAt !== 'string' || candidate.createdAt.length === 0) {
    return { ok: false, reason: 'Snapshot createdAt must be a non-empty string.' };
  }
  if (typeof candidate.manifestSha256 !== 'string' || !SHA256_HEX_RE.test(candidate.manifestSha256)) {
    return { ok: false, reason: 'Snapshot manifestSha256 must be a 64-character lowercase hex string.' };
  }
  if (!Array.isArray(candidate.entries)) {
    return { ok: false, reason: 'Snapshot entries must be an array.' };
  }

  const normalizedEntries: ProfileSnapshotEntry[] = [];
  let prevPath: string | null = null;

  for (let i = 0; i < candidate.entries.length; i++) {
    const raw = candidate.entries[i];
    if (!raw || typeof raw !== 'object') {
      return { ok: false, reason: `Snapshot entry ${i} must be a non-null object.` };
    }
    const entry = raw as Record<string, unknown>;
    if (typeof entry.path !== 'string') {
      return { ok: false, reason: `Snapshot entry ${i} path must be a string.` };
    }
    if (typeof entry.bytesBase64 !== 'string') {
      return { ok: false, reason: `Snapshot entry "${entry.path}" bytesBase64 must be a string.` };
    }
    if (typeof entry.sha256 !== 'string' || !SHA256_HEX_RE.test(entry.sha256)) {
      return {
        ok: false,
        reason: `Snapshot entry "${entry.path}" sha256 must be a 64-character lowercase hex string.`,
      };
    }

    let path: string;
    try {
      path = normalizeEntryPath(entry.path);
    } catch {
      return { ok: false, reason: `Snapshot entry "${entry.path}" has an invalid path.` };
    }
    if (path !== entry.path) {
      return { ok: false, reason: `Snapshot entry path "${entry.path}" is not normalized.` };
    }
    if (prevPath !== null && compareCodeUnits(prevPath, path) >= 0) {
      return {
        ok: false,
        reason: `Snapshot entries must be strictly sorted and unique (found "${path}" after "${prevPath}").`,
      };
    }
    prevPath = path;

    let decoded: Uint8Array;
    try {
      decoded = decodeBase64(entry.bytesBase64);
    } catch {
      return { ok: false, reason: `Snapshot entry "${entry.path}" contains invalid base64 data.` };
    }

    const actualSha256 = await sha256Hex(decoded);
    if (actualSha256 !== entry.sha256) {
      return {
        ok: false,
        reason: `SHA-256 mismatch for snapshot entry "${entry.path}".`,
      };
    }

    normalizedEntries.push({
      path: entry.path,
      bytesBase64: entry.bytesBase64,
      sha256: entry.sha256,
    });
  }

  const expectedManifestSha256 = await computeManifestSha256(
    candidate.schema,
    candidate.profileId,
    candidate.mode,
    candidate.createdAt,
    normalizedEntries,
  );
  if (expectedManifestSha256 !== candidate.manifestSha256) {
    return { ok: false, reason: 'Snapshot manifestSha256 mismatch.' };
  }

  return { ok: true };
}

/**
 * Persists a verified persistent `ProfileSnapshot` to `<storagePrefix>snapshot.json`.
 * Refuses to save `ephemeral` profiles or tampered snapshots.
 */
export async function saveProfileSnapshot(
  storage: ProfileStoragePort,
  snapshot: ProfileSnapshot,
): Promise<string> {
  if (snapshot.mode === 'ephemeral') {
    throw new Error(
      `Refusing to save snapshot for ephemeral profile "${snapshot.profileId}".`,
    );
  }

  const verification = await verifyProfileSnapshot(snapshot);
  if (!verification.ok) {
    throw new Error(
      `Refusing to save invalid profile snapshot "${snapshot.profileId}": ${verification.reason}`,
    );
  }

  const key = resolveProfileSnapshotKey(snapshot.profileId);
  const bytes = textEncoder.encode(JSON.stringify(snapshot));
  await storage.put(key, bytes);
  return key;
}

/**
 * Loads and verifies a `ProfileSnapshot` from `<storagePrefix>snapshot.json`.
 * Returns `null` when no snapshot exists; throws on corrupt, mismatched, or tampered data.
 */
export async function loadProfileSnapshot(
  storage: ProfileStoragePort,
  profileId: string,
): Promise<ProfileSnapshot | null> {
  const normalizedId = normalizeProfileId(profileId);
  const key = resolveProfileSnapshotKey(normalizedId);
  const raw = await storage.get(key);
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(textDecoder.decode(raw));
  } catch {
    throw new Error(`Corrupt JSON in profile snapshot at "${key}".`);
  }

  const verification = await verifyProfileSnapshot(parsed);
  if (!verification.ok) {
    throw new Error(
      `Invalid profile snapshot at "${key}": ${verification.reason}`,
    );
  }

  const snapshot = parsed as ProfileSnapshot;
  if (snapshot.profileId !== normalizedId) {
    throw new Error(
      `Profile snapshot id mismatch at "${key}": expected "${normalizedId}", got "${snapshot.profileId}".`,
    );
  }

  return snapshot;
}
