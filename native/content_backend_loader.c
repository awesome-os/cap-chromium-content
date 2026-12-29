/**
 * @file native/content_backend_loader.c
 * @description Real C11 dynamic backend selector for
 * io.github.awesome-os.cap-chromium-content.
 *
 * Probes for a compiled Chromium `content_shell` binary (via `--bin <path>` or
 * `AWESOME_CONTENT_SHELL_BIN`) plus sibling `libskia.so`/`skia.dll` and
 * `libwebgpu_dawn.so`/`webgpu_dawn.dll` (`--skia-lib`, `--dawn-lib`,
 * `AWESOME_SKIA_LIB`, `AWESOME_DAWN_LIB`).
 *
 * Honesty contract:
 *   - Reports `backend: "content-shell"` and `isNativeBrowser: true` ONLY when
 *     a real `content_shell` executable exists and is runnable.
 *   - Otherwise honestly reports `backend: "abi-shard"` and
 *     `isNativeBrowser: false`, calling the linked freestanding
 *     `content_abi_shard` entrypoints directly.
 */

#if defined(_WIN32)
#define _CRT_SECURE_NO_WARNINGS 1
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#define AWESOME_CONTENT_IMPORT __declspec(dllimport)
#define AWESOME_CONTENT_PLATFORM "win32"
#else
#include <dlfcn.h>
#include <unistd.h>
#define AWESOME_CONTENT_IMPORT
#define AWESOME_CONTENT_PLATFORM "posix"
#endif

#include <inttypes.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sectium_content_abi.h"

AWESOME_CONTENT_IMPORT uint32_t awesome_content_abi_version(void);
AWESOME_CONTENT_IMPORT uint32_t awesome_content_requires_chrome_bloat(void);
AWESOME_CONTENT_IMPORT uint32_t awesome_content_shell_flags(void);
AWESOME_CONTENT_IMPORT uint32_t awesome_content_validate_url(const char *url);

typedef struct lib_probe {
  bool loaded;
  bool has_expected_symbol;
  const char *path;
} lib_probe_t;

static void print_json_string(const char *s) {
  if (s == NULL) {
    fputs("null", stdout);
    return;
  }
  fputc('"', stdout);
  for (const unsigned char *p = (const unsigned char *)s; *p != '\0'; ++p) {
    switch (*p) {
      case '"':
        fputs("\\\"", stdout);
        break;
      case '\\':
        fputs("\\\\", stdout);
        break;
      case '\b':
        fputs("\\b", stdout);
        break;
      case '\f':
        fputs("\\f", stdout);
        break;
      case '\n':
        fputs("\\n", stdout);
        break;
      case '\r':
        fputs("\\r", stdout);
        break;
      case '\t':
        fputs("\\t", stdout);
        break;
      default:
        if (*p < 0x20u) {
          fprintf(stdout, "\\u%04x", (unsigned int)*p);
        } else {
          fputc((int)*p, stdout);
        }
        break;
    }
  }
  fputc('"', stdout);
}

static bool probe_executable(const char *path) {
  if (path == NULL || path[0] == '\0') {
    return false;
  }
#if defined(_WIN32)
  DWORD attrs = GetFileAttributesA(path);
  return (attrs != INVALID_FILE_ATTRIBUTES) && ((attrs & FILE_ATTRIBUTE_DIRECTORY) == 0u);
#else
  return access(path, X_OK) == 0;
#endif
}

static lib_probe_t probe_shared_lib(
    const char *explicit_path,
    const char *const *defaults,
    size_t default_count,
    const char *const *symbols,
    size_t symbol_count) {
  lib_probe_t result;
  memset(&result, 0, sizeof(result));

  const char *candidates[8];
  size_t count = 0u;
  if (explicit_path != NULL && explicit_path[0] != '\0') {
    candidates[count++] = explicit_path;
  } else {
    for (size_t i = 0u; i < default_count && count < 8u; ++i) {
      candidates[count++] = defaults[i];
    }
  }

  for (size_t i = 0u; i < count; ++i) {
    const char *path = candidates[i];
#if defined(_WIN32)
    HMODULE handle = LoadLibraryA(path);
    if (handle == NULL) {
      continue;
    }
    bool sym_found = false;
    for (size_t s = 0u; s < symbol_count; ++s) {
      if (GetProcAddress(handle, symbols[s]) != NULL) {
        sym_found = true;
        break;
      }
    }
    result.loaded = true;
    result.has_expected_symbol = sym_found;
    result.path = path;
    FreeLibrary(handle);
    if (sym_found) {
      return result;
    }
#else
    void *handle = dlopen(path, RTLD_LAZY | RTLD_LOCAL);
    if (handle == NULL) {
      continue;
    }
    bool sym_found = false;
    for (size_t s = 0u; s < symbol_count; ++s) {
      if (dlsym(handle, symbols[s]) != NULL) {
        sym_found = true;
        break;
      }
    }
    result.loaded = true;
    result.has_expected_symbol = sym_found;
    result.path = path;
    dlclose(handle);
    if (sym_found) {
      return result;
    }
#endif
  }

  return result;
}

static const char *get_env_value(const char *cli_val, const char *env_name) {
  if (cli_val != NULL && cli_val[0] != '\0') {
    return cli_val;
  }
  const char *env = getenv(env_name);
  if (env != NULL && env[0] != '\0') {
    return env;
  }
  return NULL;
}

int main(int argc, char **argv) {
  const char *cli_bin = NULL;
  const char *cli_skia = NULL;
  const char *cli_dawn = NULL;
  bool selftest = false;

  for (int i = 1; i < argc; ++i) {
    if (strcmp(argv[i], "--selftest") == 0) {
      selftest = true;
    } else if (strcmp(argv[i], "--bin") == 0 && i + 1 < argc) {
      cli_bin = argv[++i];
    } else if (strncmp(argv[i], "--bin=", 6) == 0) {
      cli_bin = argv[i] + 6;
    } else if (strcmp(argv[i], "--skia-lib") == 0 && i + 1 < argc) {
      cli_skia = argv[++i];
    } else if (strncmp(argv[i], "--skia-lib=", 11) == 0) {
      cli_skia = argv[i] + 11;
    } else if (strcmp(argv[i], "--dawn-lib") == 0 && i + 1 < argc) {
      cli_dawn = argv[++i];
    } else if (strncmp(argv[i], "--dawn-lib=", 11) == 0) {
      cli_dawn = argv[i] + 11;
    } else if (strcmp(argv[i], "--help") == 0 || strcmp(argv[i], "-h") == 0) {
      fputs("usage: content_backend_loader [--bin <path>] [--skia-lib <path>] [--dawn-lib <path>] [--selftest]\n", stdout);
      return 0;
    } else {
      fprintf(stderr, "error: unknown or incomplete argument '%s'\n", argv[i]);
      return 2;
    }
  }

  const char *bin_path = get_env_value(cli_bin, "AWESOME_CONTENT_SHELL_BIN");
  const char *skia_path = get_env_value(cli_skia, "AWESOME_SKIA_LIB");
  const char *dawn_path = get_env_value(cli_dawn, "AWESOME_DAWN_LIB");

  bool bin_found = false;
  const char *resolved_bin = NULL;
  if (bin_path != NULL) {
    if (probe_executable(bin_path)) {
      bin_found = true;
      resolved_bin = bin_path;
    }
  } else {
#if defined(_WIN32)
    static const char *const default_bins[] = {"content_shell.exe", "content_shell"};
#else
    static const char *const default_bins[] = {"./content_shell", "content_shell"};
#endif
    for (size_t i = 0u; i < sizeof(default_bins) / sizeof(default_bins[0]); ++i) {
      if (probe_executable(default_bins[i])) {
        bin_found = true;
        resolved_bin = default_bins[i];
        break;
      }
    }
  }

#if defined(_WIN32)
  static const char *const skia_defaults[] = {"skia.dll", "libskia.so"};
  static const char *const dawn_defaults[] = {"webgpu_dawn.dll", "libwebgpu_dawn.so"};
#else
  static const char *const skia_defaults[] = {"libskia.so", "skia.dll"};
  static const char *const dawn_defaults[] = {"libwebgpu_dawn.so", "webgpu_dawn.dll"};
#endif

  static const char *const skia_syms[] = {
      "sk_surface_new_raster",
      "_ZN8SkCanvas4saveEv",
      "awesome_skia_abi_version",
  };
  static const char *const dawn_syms[] = {
      "wgpuCreateInstance",
      "awesome_dawn_abi_version",
  };

  const lib_probe_t skia_probe = probe_shared_lib(
      skia_path, skia_defaults, sizeof(skia_defaults) / sizeof(skia_defaults[0]),
      skia_syms, sizeof(skia_syms) / sizeof(skia_syms[0]));
  const lib_probe_t dawn_probe = probe_shared_lib(
      dawn_path, dawn_defaults, sizeof(dawn_defaults) / sizeof(dawn_defaults[0]),
      dawn_syms, sizeof(dawn_syms) / sizeof(dawn_syms[0]));

  const uint32_t abi_version = awesome_content_abi_version();
  const uint32_t chrome_bloat = awesome_content_requires_chrome_bloat();
  const uint32_t shell_flags = awesome_content_shell_flags();
  const uint32_t allow_https = awesome_content_validate_url("https://awesome-os.github.io/");
  const uint32_t allow_sectium = awesome_content_validate_url("sectium://home");
  const uint32_t deny_javascript = awesome_content_validate_url("javascript:alert(1)");

  const bool is_native_browser = bin_found;
  const char *backend = is_native_browser ? "content-shell" : "abi-shard";

  fputs("{\n", stdout);
  fputs("  \"ok\": true,\n", stdout);
  fprintf(stdout, "  \"selftest\": %s,\n", selftest ? "true" : "false");
  fputs("  \"platform\": ", stdout);
  print_json_string(AWESOME_CONTENT_PLATFORM);
  fputs(",\n", stdout);
  fputs("  \"backend\": ", stdout);
  print_json_string(backend);
  fputs(",\n", stdout);
  fprintf(stdout, "  \"isNativeBrowser\": %s,\n", is_native_browser ? "true" : "false");
  fputs("  \"contentShellBinary\": ", stdout);
  print_json_string(resolved_bin);
  fputs(",\n", stdout);
  fputs("  \"sharedCapabilities\": {\n", stdout);
  fputs("    \"skia\": {\n", stdout);
  fprintf(stdout, "      \"loaded\": %s,\n", skia_probe.loaded ? "true" : "false");
  fprintf(stdout, "      \"symbolVerified\": %s,\n", skia_probe.has_expected_symbol ? "true" : "false");
  fputs("      \"path\": ", stdout);
  print_json_string(skia_probe.path);
  fputs("\n    },\n", stdout);
  fputs("    \"dawn\": {\n", stdout);
  fprintf(stdout, "      \"loaded\": %s,\n", dawn_probe.loaded ? "true" : "false");
  fprintf(stdout, "      \"symbolVerified\": %s,\n", dawn_probe.has_expected_symbol ? "true" : "false");
  fputs("      \"path\": ", stdout);
  print_json_string(dawn_probe.path);
  fputs("\n    }\n", stdout);
  fputs("  },\n", stdout);
  fputs("  \"sectiumAbiVersion\": ", stdout);
  fprintf(stdout, "%" PRIu32 ",\n", (uint32_t)SECTIUM_CONTENT_ABI_VERSION);
  fputs("  \"abiShard\": {\n", stdout);
  fprintf(stdout, "    \"abiVersion\": %" PRIu32 ",\n", abi_version);
  fprintf(stdout, "    \"requiresChromeBloat\": %" PRIu32 ",\n", chrome_bloat);
  fprintf(stdout, "    \"shellFlags\": %" PRIu32 ",\n", shell_flags);
  fprintf(stdout, "    \"allowHttps\": %s,\n", allow_https ? "true" : "false");
  fprintf(stdout, "    \"allowSectium\": %s,\n", allow_sectium ? "true" : "false");
  fprintf(stdout, "    \"denyJavascript\": %s\n", deny_javascript == 0u ? "true" : "false");
  fputs("  }\n", stdout);
  fputs("}\n", stdout);
  return 0;
}
