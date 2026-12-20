/**
 * @file native/content_abi_shard.c
 * @description Freestanding C11 shared-library ABI shard for
 * io.github.awesome-os.cap-chromium-content (schemaVersion 1).
 *
 * Strictly //content-only (zero //chrome bloat, zero CDP wrapper).
 * Exports deterministic C ABI entrypoints matching manifest.json:
 *   - awesome_content_abi_version()
 *   - awesome_content_requires_chrome_bloat()
 *   - awesome_content_shell_flags()
 *   - awesome_content_validate_url(url)
 */
#include <stdint.h>

#if defined(_WIN32)
  #define AWESOME_CONTENT_EXPORT __declspec(dllexport)
#elif defined(__GNUC__) || defined(__clang__)
  #define AWESOME_CONTENT_EXPORT __attribute__((visibility("default")))
#else
  #define AWESOME_CONTENT_EXPORT
#endif

#define AWESOME_CONTENT_ABI_VERSION 1u

#define AWESOME_CONTENT_FLAG_CONTENT_ONLY (1u << 0u)
#define AWESOME_CONTENT_FLAG_SKIA_SHARED  (1u << 1u)
#define AWESOME_CONTENT_FLAG_DAWN_SHARED  (1u << 2u)
#define AWESOME_CONTENT_FLAG_LUMI_SHELL   (1u << 3u)
#define AWESOME_CONTENT_FLAG_NO_CDP       (1u << 4u)

AWESOME_CONTENT_EXPORT uint32_t awesome_content_abi_version(void) {
  return AWESOME_CONTENT_ABI_VERSION;
}

/** Always returns 0 — Awesome-OS links //content only, never //chrome. */
AWESOME_CONTENT_EXPORT uint32_t awesome_content_requires_chrome_bloat(void) {
  return 0u;
}

/** Returns capability flags for the native Lumi Shell host contract. */
AWESOME_CONTENT_EXPORT uint32_t awesome_content_shell_flags(void) {
  return AWESOME_CONTENT_FLAG_CONTENT_ONLY |
         AWESOME_CONTENT_FLAG_SKIA_SHARED |
         AWESOME_CONTENT_FLAG_DAWN_SHARED |
         AWESOME_CONTENT_FLAG_LUMI_SHELL |
         AWESOME_CONTENT_FLAG_NO_CDP;
}

static int starts_with(const char *s, const char *prefix) {
  if (!s || !prefix) return 0;
  while (*prefix) {
    if (*s++ != *prefix++) return 0;
  }
  return 1;
}

/**
 * Validates allowed navigation schemes for the Lumi shell (sectium://, https://,
 * http://, file://). Returns 1 if allowed, 0 otherwise.
 */
AWESOME_CONTENT_EXPORT uint32_t awesome_content_validate_url(const char *url) {
  if (!url) return 0u;
  if (starts_with(url, "sectium://") ||
      starts_with(url, "https://") ||
      starts_with(url, "http://") ||
      starts_with(url, "file://")) {
    return 1u;
  }
  return 0u;
}
