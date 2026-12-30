/**
 * @file native/sectium_cpu_surface_shim.c
 * @description Clean, strict ISO C11 reference implementation of all 9
 * `sectium_content_v1` ABI entrypoints backed by an in-process RGBA8 CPU
 * surface buffer.
 *
 * Zero `//chrome` bloat. Zero external dependencies.
 *
 * Honesty contract:
 *   - This is a reference CPU surface harness proving the full 9-function
 *     `sectium_content_abi.h` lifecycle (`init` -> `surface_create` ->
 *     `navigate` -> `resize` -> `send_input` -> `eval_js` -> `on_frame` ->
 *     `surface_destroy` -> `shutdown`).
 *   - It is NOT a Blink/V8 `//content:content` engine (`isNativeBrowser: false`).
 *   - `gpu_handle` is always `0` (CPU RGBA8 fallback only).
 *   - `sectium_eval_js` honestly invokes its callback with `-ENOSYS` and JSON
 *     indicating `"isNativeBrowser":false`.
 */

#include <errno.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "sectium_content_abi.h"

#define SECTIUM_MAX_SURFACE_DIM 4096u

typedef struct sectium_runtime_state {
  bool initialized;
  uint32_t flags;
  char *profile_base_dir;
  uint32_t active_surfaces;
} sectium_runtime_state_t;

struct sectium_surface_opaque {
  char *profile_id;
  sectium_profile_mode_t mode;
  uint32_t width;
  uint32_t height;
  uint32_t stride_bytes;
  uint8_t *rgba_pixels;
  size_t rgba_byte_length;
  char *current_url;
  uint32_t nav_count;
  uint32_t input_count;
  double pointer_x;
  double pointer_y;
  sectium_input_kind_t last_input_kind;
  sectium_frame_cb_t frame_cb;
  void *frame_user_data;
};

static sectium_runtime_state_t g_runtime = {false, 0u, NULL, 0u};

static char *dup_cstr(const char *s) {
  if (s == NULL) {
    return NULL;
  }
  size_t len = strlen(s);
  char *copy = (char *)malloc(len + 1u);
  if (copy == NULL) {
    return NULL;
  }
  memcpy(copy, s, len + 1u);
  return copy;
}

static bool starts_with(const char *s, const char *prefix) {
  if (s == NULL || prefix == NULL) {
    return false;
  }
  while (*prefix != '\0') {
    if (*s++ != *prefix++) {
      return false;
    }
  }
  return true;
}

static bool is_allowed_scheme(const char *url) {
  return starts_with(url, "sectium://") ||
         starts_with(url, "https://") ||
         starts_with(url, "http://") ||
         starts_with(url, "file://");
}

static uint32_t hash_cstr(const char *s) {
  uint32_t h = 2166136261u;
  if (s == NULL) {
    return h;
  }
  for (const unsigned char *p = (const unsigned char *)s; *p != '\0'; ++p) {
    h ^= (uint32_t)*p;
    h *= 16777619u;
  }
  return h;
}

static bool compute_rgba_layout(
    uint32_t width,
    uint32_t height,
    uint32_t *out_stride,
    size_t *out_byte_len) {
  if (width == 0u || height == 0u ||
      width > SECTIUM_MAX_SURFACE_DIM || height > SECTIUM_MAX_SURFACE_DIM) {
    return false;
  }
  uint32_t stride = width * 4u;
  size_t byte_len = (size_t)stride * (size_t)height;
  if (byte_len / (size_t)height != (size_t)stride) {
    return false;
  }
  *out_stride = stride;
  *out_byte_len = byte_len;
  return true;
}

static void render_surface(sectium_surface_t surface) {
  if (surface == NULL || surface->rgba_pixels == NULL) {
    return;
  }
  const uint32_t url_hash = hash_cstr(surface->current_url);
  const uint8_t base_r = (uint8_t)(0x18u + (url_hash & 0x3fu));
  const uint8_t base_g = (uint8_t)(0x22u + ((url_hash >> 8u) & 0x3fu));
  const uint8_t base_b = (uint8_t)(0x38u + ((url_hash >> 16u) & 0x3fu));

  for (uint32_t y = 0u; y < surface->height; ++y) {
    uint8_t *row = surface->rgba_pixels + ((size_t)y * (size_t)surface->stride_bytes);
    const uint8_t grad = (uint8_t)((y * 32u) / surface->height);
    for (uint32_t x = 0u; x < surface->width; ++x) {
      uint8_t *px = row + ((size_t)x * 4u);
      px[0] = (uint8_t)(base_r + grad);
      px[1] = (uint8_t)(base_g + grad);
      px[2] = (uint8_t)(base_b + grad);
      px[3] = 0xffu;
    }
  }

  /* Draw a crisp 2x2 marker at the last pointer position when input was seen. */
  if (surface->input_count > 0u) {
    int32_t cx = (int32_t)surface->pointer_x;
    int32_t cy = (int32_t)surface->pointer_y;
    if (cx < 0) cx = 0;
    if (cy < 0) cy = 0;
    if ((uint32_t)cx >= surface->width) cx = (int32_t)(surface->width - 1u);
    if ((uint32_t)cy >= surface->height) cy = (int32_t)(surface->height - 1u);

    for (int32_t dy = 0; dy < 2; ++dy) {
      uint32_t py = (uint32_t)cy + (uint32_t)dy;
      if (py >= surface->height) break;
      for (int32_t dx = 0; dx < 2; ++dx) {
        uint32_t px_x = (uint32_t)cx + (uint32_t)dx;
        if (px_x >= surface->width) break;
        uint8_t *px = surface->rgba_pixels +
                      ((size_t)py * (size_t)surface->stride_bytes) +
                      ((size_t)px_x * 4u);
        px[0] = 0x38u;
        px[1] = 0xbdu;
        px[2] = 0xf8u;
        px[3] = 0xffu;
      }
    }
  }
}

static void emit_frame(sectium_surface_t surface) {
  if (surface == NULL || surface->frame_cb == NULL || surface->rgba_pixels == NULL) {
    return;
  }
  sectium_frame_t frame;
  frame.width = surface->width;
  frame.height = surface->height;
  frame.stride_bytes = surface->stride_bytes;
  frame.gpu_handle = 0u; /* CPU RGBA8 fallback only. */
  frame.rgba_pixels = surface->rgba_pixels;
  frame.rgba_byte_length = surface->rgba_byte_length;
  surface->frame_cb(surface, &frame, surface->frame_user_data);
}

SECTIUM_API int32_t sectium_init(const sectium_config_t *cfg) {
  if (cfg == NULL) {
    return -EINVAL;
  }
  if (cfg->abi_version != SECTIUM_CONTENT_ABI_VERSION) {
    return -EINVAL;
  }

  free(g_runtime.profile_base_dir);
  g_runtime.profile_base_dir = NULL;

  if (cfg->profile_base_dir != NULL && cfg->profile_base_dir[0] != '\0') {
    g_runtime.profile_base_dir = dup_cstr(cfg->profile_base_dir);
    if (g_runtime.profile_base_dir == NULL) {
      return -ENOMEM;
    }
  }

  g_runtime.flags = cfg->flags;
  g_runtime.initialized = true;
  return 0;
}

SECTIUM_API void sectium_shutdown(void) {
  free(g_runtime.profile_base_dir);
  g_runtime.profile_base_dir = NULL;
  g_runtime.flags = 0u;
  g_runtime.active_surfaces = 0u;
  g_runtime.initialized = false;
}

SECTIUM_API sectium_surface_t sectium_surface_create(
    const char *profile_id,
    sectium_profile_mode_t mode,
    uint32_t width,
    uint32_t height) {
  if (!g_runtime.initialized) {
    return NULL;
  }
  if (mode != SECTIUM_PROFILE_PERSISTENT && mode != SECTIUM_PROFILE_EPHEMERAL) {
    return NULL;
  }
  if (mode == SECTIUM_PROFILE_PERSISTENT) {
    if (g_runtime.profile_base_dir == NULL ||
        profile_id == NULL ||
        profile_id[0] == '\0') {
      return NULL;
    }
  }

  uint32_t stride = 0u;
  size_t byte_len = 0u;
  if (!compute_rgba_layout(width, height, &stride, &byte_len)) {
    return NULL;
  }

  sectium_surface_t surface = (sectium_surface_t)calloc(1u, sizeof(*surface));
  if (surface == NULL) {
    return NULL;
  }

  if (profile_id != NULL && profile_id[0] != '\0') {
    surface->profile_id = dup_cstr(profile_id);
    if (surface->profile_id == NULL) {
      free(surface);
      return NULL;
    }
  }

  surface->rgba_pixels = (uint8_t *)calloc(1u, byte_len);
  if (surface->rgba_pixels == NULL) {
    free(surface->profile_id);
    free(surface);
    return NULL;
  }

  surface->mode = mode;
  surface->width = width;
  surface->height = height;
  surface->stride_bytes = stride;
  surface->rgba_byte_length = byte_len;

  render_surface(surface);
  g_runtime.active_surfaces += 1u;
  return surface;
}

SECTIUM_API void sectium_surface_destroy(sectium_surface_t surface) {
  if (surface == NULL) {
    return;
  }
  free(surface->profile_id);
  free(surface->current_url);
  free(surface->rgba_pixels);
  free(surface);
  if (g_runtime.active_surfaces > 0u) {
    g_runtime.active_surfaces -= 1u;
  }
}

SECTIUM_API int32_t sectium_navigate(sectium_surface_t surface, const char *url) {
  if (!g_runtime.initialized || surface == NULL || url == NULL || url[0] == '\0') {
    return -EINVAL;
  }
  if (!is_allowed_scheme(url)) {
    return -EACCES;
  }

  char *url_copy = dup_cstr(url);
  if (url_copy == NULL) {
    return -ENOMEM;
  }

  free(surface->current_url);
  surface->current_url = url_copy;
  surface->nav_count += 1u;

  render_surface(surface);
  emit_frame(surface);
  return 0;
}

SECTIUM_API void sectium_resize(sectium_surface_t surface, uint32_t width, uint32_t height) {
  if (!g_runtime.initialized || surface == NULL) {
    return;
  }

  uint32_t stride = 0u;
  size_t byte_len = 0u;
  if (!compute_rgba_layout(width, height, &stride, &byte_len)) {
    return;
  }

  uint8_t *next_buf = (uint8_t *)calloc(1u, byte_len);
  if (next_buf == NULL) {
    return;
  }

  free(surface->rgba_pixels);
  surface->rgba_pixels = next_buf;
  surface->width = width;
  surface->height = height;
  surface->stride_bytes = stride;
  surface->rgba_byte_length = byte_len;

  render_surface(surface);
  emit_frame(surface);
}

SECTIUM_API void sectium_send_input(sectium_surface_t surface, const sectium_input_t *event) {
  if (!g_runtime.initialized || surface == NULL || event == NULL) {
    return;
  }
  surface->last_input_kind = event->kind;
  surface->pointer_x = event->x;
  surface->pointer_y = event->y;
  surface->input_count += 1u;

  render_surface(surface);
  emit_frame(surface);
}

SECTIUM_API void sectium_eval_js(
    sectium_surface_t surface,
    const char *script,
    sectium_eval_cb_t callback,
    void *user_data) {
  if (callback == NULL) {
    return;
  }
  if (!g_runtime.initialized || surface == NULL || script == NULL) {
    callback(surface, -EINVAL, "{\"ok\":false,\"error\":\"invalid_argument\",\"isNativeBrowser\":false}", user_data);
    return;
  }

  char buf[256];
  snprintf(
      buf,
      sizeof(buf),
      "{\"ok\":false,\"error\":\"no_v8_engine\",\"isNativeBrowser\":false,"
      "\"engine\":\"cpu-surface-shim\",\"navCount\":%u,\"inputCount\":%u}",
      (unsigned int)surface->nav_count,
      (unsigned int)surface->input_count);
  callback(surface, -ENOSYS, buf, user_data);
}

SECTIUM_API void sectium_on_frame(
    sectium_surface_t surface,
    sectium_frame_cb_t callback,
    void *user_data) {
  if (surface == NULL) {
    return;
  }
  surface->frame_cb = callback;
  surface->frame_user_data = user_data;
  if (callback != NULL) {
    emit_frame(surface);
  }
}
