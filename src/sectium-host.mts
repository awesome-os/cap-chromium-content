/**
 * @file src/sectium-host.mts
 * @description Zero-dependency host contract mapping an Osmium `SectiumSurface`
 * and `StorageProfile` onto deterministic `content_shell` launch flags.
 *
 * Pure module: zero `node:*`, zero npm deps, `erasableSyntaxOnly: true`.
 */

export type StorageProfileMode = 'persistent' | 'ephemeral';

export interface StorageProfile {
  readonly id: string;
  readonly mode: StorageProfileMode;
  readonly storagePrefix: string;
  readonly userDataDir?: string;
}

export interface SectiumSurfaceRequest {
  readonly id: string;
  readonly appId: string;
  readonly url: string;
  readonly width?: number;
  readonly height?: number;
  readonly profileId?: string;
}

export interface ContentShellLaunchOptions {
  readonly ozonePlatform?: 'wayland' | 'headless';
  readonly enableWebGpu?: boolean;
  readonly sitePerProcess?: boolean;
  readonly profileBaseDir?: string;
}

export interface SectiumHostPlan {
  readonly surfaceId: string;
  readonly appId: string;
  readonly url: string;
  readonly profile: StorageProfile;
  readonly args: readonly string[];
  readonly requiredSharedLibraries: readonly string[];
}

const ALLOWED_SCHEMES = ['sectium://', 'https://', 'http://', 'file://'] as const;

export function normalizeProfileId(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9:_-]+/g, '-')
    .replace(/^[-:]+|[-:]+$/g, '');
  return cleaned || 'default';
}

export function createStorageProfile(
  rawId: string,
  opts: { mode?: StorageProfileMode; userDataDir?: string } = {},
): StorageProfile {
  const id = normalizeProfileId(rawId);
  const mode: StorageProfileMode =
    opts.mode ?? (id === 'ephemeral' || id === 'incognito' ? 'ephemeral' : 'persistent');
  return {
    id,
    mode,
    storagePrefix: `profiles/${id}/`,
    ...(opts.userDataDir ? { userDataDir: opts.userDataDir } : {}),
  };
}

/**
 * Computes a deterministic OS directory path for `storage-adapter-posix` to
 * materialize a persistent profile for Chromium's `--user-data-dir`.
 * Returns `null` for ephemeral profiles.
 */
export function resolveProfileUserDataDir(
  profile: StorageProfile,
  baseDir: string,
): string | null {
  if (profile.mode === 'ephemeral') return null;
  if (profile.userDataDir) return profile.userDataDir;
  const trimmedBase = baseDir.replace(/[\\/]+$/, '');
  const safeDirName = profile.id.replace(/:/g, '__');
  return `${trimmedBase}/${safeDirName}`;
}

export function isAllowedSectiumUrl(url: string): boolean {
  return ALLOWED_SCHEMES.some((prefix) => url.startsWith(prefix));
}

export function buildContentShellArgs(
  surface: SectiumSurfaceRequest,
  profile: StorageProfile,
  opts: ContentShellLaunchOptions = {},
): string[] {
  if (!isAllowedSectiumUrl(surface.url)) {
    throw new Error(`Disallowed SectiumSurface URL scheme: "${surface.url}"`);
  }

  const width = Math.max(1, Math.round(surface.width ?? 1024));
  const height = Math.max(1, Math.round(surface.height ?? 680));
  const ozonePlatform = opts.ozonePlatform ?? 'wayland';
  const args: string[] = [
    `--ozone-platform=${ozonePlatform}`,
    `--window-size=${width},${height}`,
  ];

  if (opts.sitePerProcess !== false) {
    args.push('--site-per-process');
  }
  if (opts.enableWebGpu !== false) {
    args.push('--enable-unsafe-webgpu');
  }

  if (profile.mode === 'ephemeral') {
    args.push('--incognito');
  } else {
    const dir = opts.profileBaseDir
      ? resolveProfileUserDataDir(profile, opts.profileBaseDir)
      : (profile.userDataDir ?? null);
    if (dir) {
      args.push(`--user-data-dir=${dir}`);
    }
  }

  args.push(surface.url);
  return args;
}

export function describeSectiumHostPlan(
  surface: SectiumSurfaceRequest,
  profile?: StorageProfile,
  opts: ContentShellLaunchOptions = {},
): SectiumHostPlan {
  const effectiveProfile = profile ?? createStorageProfile(surface.profileId ?? 'default');
  return {
    surfaceId: surface.id,
    appId: surface.appId,
    url: surface.url,
    profile: effectiveProfile,
    args: buildContentShellArgs(surface, effectiveProfile, opts),
    requiredSharedLibraries: ['libskia.so', 'libwebgpu_dawn.so'],
  };
}
