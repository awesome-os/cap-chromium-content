/**
 * @file native/sectium_content_abi.h
 * @description Sealed minimal C11 embedder ABI (`sectium_content_v1`) over
 * `//content:content` — exposing ONLY the Chromium moat (Site Isolation, Blink,
 * V8, Viz, Mojo IPC, //net) with zero `//chrome` bloat (no search/omnibox,
 * sync, accounts, Finch, Safe Browsing, RLZ, or test-runner chrome).
 *
 * Shared capabilities:
 *   - Reuses `awesome-os/cap-skia` (`libskia.so`) and `awesome-os/cap-dawn`
 *     (`libwebgpu_dawn.so`) instead of bundling duplicate copies.
 *   - Profile state is scoped by `profile_id` (`StorageProfile`) — persistent
 *     profiles map to an isolated directory or `tmpfs` snapshot; ephemeral
 *     profiles run in-memory with zero disk residue.
 *
 * Honesty note:
 *   - This header defines the sealed C11 ABI contract. Linking the live
 *     `//content:content` implementation requires running the opt-in full
 *     Chromium build; `content_abi_shard.c` supplies the freestanding ABI
 *     checks today (`isNativeBrowser: false` in `content_backend_loader`).
 */
#ifndef AWESOME_SECTIUM_CONTENT_ABI_H
#define AWESOME_SECTIUM_CONTENT_ABI_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
  #if defined(AWESOME_SECTIUM_CONTENT_BUILD)
    #define SECTIUM_API __declspec(dllexport)
  #else
    #define SECTIUM_API __declspec(dllimport)
  #endif
#elif defined(__GNUC__) || defined(__clang__)
  #define SECTIUM_API __attribute__((visibility("default")))
#else
  #define SECTIUM_API
#endif

#define SECTIUM_CONTENT_ABI_VERSION 1u

/** Feature bits reported by a live `//content:content` provider. */
#define SECTIUM_CAP_SITE_ISOLATION (1u << 0u)
#define SECTIUM_CAP_SHARED_SKIA    (1u << 1u)
#define SECTIUM_CAP_SHARED_DAWN    (1u << 2u)
#define SECTIUM_CAP_WEBGPU         (1u << 3u)
#define SECTIUM_CAP_NO_CHROME      (1u << 4u)
#define SECTIUM_CAP_ZERO_COPY      (1u << 5u)

/** Opaque handle to an isolated `SectiumSurface` webview instance. */
typedef struct sectium_surface_opaque *sectium_surface_t;

typedef enum sectium_profile_mode {
  SECTIUM_PROFILE_PERSISTENT = 0,
  SECTIUM_PROFILE_EPHEMERAL  = 1
} sectium_profile_mode_t;

typedef enum sectium_input_kind {
  SECTIUM_INPUT_POINTER_MOVE = 0,
  SECTIUM_INPUT_POINTER_DOWN = 1,
  SECTIUM_INPUT_POINTER_UP   = 2,
  SECTIUM_INPUT_WHEEL        = 3,
  SECTIUM_INPUT_KEY_DOWN     = 4,
  SECTIUM_INPUT_KEY_UP       = 5,
  SECTIUM_INPUT_CHAR         = 6
} sectium_input_kind_t;

typedef struct sectium_config {
  uint32_t abi_version;        /**< Must equal SECTIUM_CONTENT_ABI_VERSION. */
  const char *skia_lib_path;   /**< Optional path to shared libskia.so/skia.dll. */
  const char *dawn_lib_path;   /**< Optional path to shared libwebgpu_dawn.so. */
  const char *profile_base_dir;/**< Optional host dir for persistent profiles (NULL = ephemeral only). */
  uint32_t flags;              /**< SECTIUM_CAP_* requested features. */
} sectium_config_t;

typedef struct sectium_input {
  sectium_input_kind_t kind;
  double x;
  double y;
  double delta_x;
  double delta_y;
  uint32_t button;
  uint32_t key_code;
  uint32_t modifiers;
  uint32_t unicode_char;
} sectium_input_t;

/**
 * Delivered frame descriptor. When `gpu_handle != 0`, Osmium can composite
 * zero-copy via Dawn/Skia; otherwise `rgba_pixels` holds a CPU RGBA8 fallback.
 */
typedef struct sectium_frame {
  uint32_t width;
  uint32_t height;
  uint32_t stride_bytes;
  uint64_t gpu_handle;         /**< DMA-BUF fd / Vulkan handle / DXGI shared handle (0 if CPU). */
  const uint8_t *rgba_pixels;  /**< Valid only during the frame callback invocation. */
  size_t rgba_byte_length;
} sectium_frame_t;

typedef void (*sectium_frame_cb_t)(
    sectium_surface_t surface,
    const sectium_frame_t *frame,
    void *user_data);

typedef void (*sectium_eval_cb_t)(
    sectium_surface_t surface,
    int32_t status,
    const char *json_result,
    void *user_data);

/** Lifecycle (0 on success, negative errno-style code on failure). */
SECTIUM_API int32_t sectium_init(const sectium_config_t *cfg);
SECTIUM_API void    sectium_shutdown(void);

/** Surface lifecycle scoped to a `StorageProfile` (`profile_id`). */
SECTIUM_API sectium_surface_t sectium_surface_create(
    const char *profile_id,
    sectium_profile_mode_t mode,
    uint32_t width,
    uint32_t height);
SECTIUM_API void sectium_surface_destroy(sectium_surface_t surface);

/** Navigation (scheme-gated: sectium://, https://, http://, file://). */
SECTIUM_API int32_t sectium_navigate(sectium_surface_t surface, const char *url);
SECTIUM_API void    sectium_resize(sectium_surface_t surface, uint32_t width, uint32_t height);

/** Input, JS evaluation, and compositor frame subscription. */
SECTIUM_API void sectium_send_input(sectium_surface_t surface, const sectium_input_t *event);
SECTIUM_API void sectium_eval_js(
    sectium_surface_t surface,
    const char *script,
    sectium_eval_cb_t callback,
    void *user_data);
SECTIUM_API void sectium_on_frame(
    sectium_surface_t surface,
    sectium_frame_cb_t callback,
    void *user_data);

#ifdef __cplusplus
}
#endif

#endif /* AWESOME_SECTIUM_CONTENT_ABI_H */
