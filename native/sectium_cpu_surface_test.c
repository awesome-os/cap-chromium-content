/**
 * @file native/sectium_cpu_surface_test.c
 * @description End-to-end C11 lifecycle test for all 9 `sectium_content_v1`
 * entrypoints implemented by `sectium_cpu_surface_shim.c`:
 *   init -> create surface (persistent profile) -> on_frame -> navigate ->
 *   resize -> send_input -> eval_js -> destroy -> shutdown.
 *
 * Honesty contract:
 *   - Reports `"isNativeBrowser":false` and `"engine":"cpu-surface-shim"`.
 */

#include <errno.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "sectium_content_abi.h"

typedef struct frame_capture {
  uint32_t count;
  uint32_t last_width;
  uint32_t last_height;
  uint32_t last_stride;
  uint64_t last_gpu_handle;
  size_t last_byte_len;
  uint8_t marker_r;
  uint8_t marker_g;
  uint8_t marker_b;
  uint8_t marker_a;
  bool valid_rgba;
} frame_capture_t;

typedef struct eval_capture {
  uint32_t count;
  int32_t last_status;
  char last_json[256];
} eval_capture_t;

static void on_frame_capture(
    sectium_surface_t surface,
    const sectium_frame_t *frame,
    void *user_data) {
  (void)surface;
  frame_capture_t *cap = (frame_capture_t *)user_data;
  if (cap == NULL || frame == NULL) {
    return;
  }
  cap->count += 1u;
  cap->last_width = frame->width;
  cap->last_height = frame->height;
  cap->last_stride = frame->stride_bytes;
  cap->last_gpu_handle = frame->gpu_handle;
  cap->last_byte_len = frame->rgba_byte_length;
  cap->valid_rgba = (frame->rgba_pixels != NULL) &&
                    (frame->rgba_byte_length == (size_t)frame->stride_bytes * (size_t)frame->height) &&
                    (frame->stride_bytes == frame->width * 4u);
  if (cap->valid_rgba && frame->width > 4u && frame->height > 4u) {
    const uint8_t *px = frame->rgba_pixels +
                        ((size_t)4u * (size_t)frame->stride_bytes) +
                        ((size_t)4u * 4u);
    cap->marker_r = px[0];
    cap->marker_g = px[1];
    cap->marker_b = px[2];
    cap->marker_a = px[3];
  }
}

static void on_eval_capture(
    sectium_surface_t surface,
    int32_t status,
    const char *json_result,
    void *user_data) {
  (void)surface;
  eval_capture_t *cap = (eval_capture_t *)user_data;
  if (cap == NULL) {
    return;
  }
  cap->count += 1u;
  cap->last_status = status;
  if (json_result != NULL) {
    size_t len = strlen(json_result);
    if (len >= sizeof(cap->last_json)) {
      len = sizeof(cap->last_json) - 1u;
    }
    memcpy(cap->last_json, json_result, len);
    cap->last_json[len] = '\0';
  }
}

int main(void) {
  sectium_config_t cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.abi_version = SECTIUM_CONTENT_ABI_VERSION;
  cfg.profile_base_dir = "/tmp/sectium-profiles";
  cfg.flags = SECTIUM_CAP_SITE_ISOLATION | SECTIUM_CAP_NO_CHROME;

  /* Wrong ABI version must fail cleanly. */
  sectium_config_t bad_cfg = cfg;
  bad_cfg.abi_version = 999u;
  if (sectium_init(&bad_cfg) == 0) {
    fprintf(stderr, "error: sectium_init accepted invalid abi_version\n");
    return 1;
  }

  /* 1. sectium_init */
  if (sectium_init(&cfg) != 0) {
    fprintf(stderr, "error: sectium_init failed\n");
    return 2;
  }

  /* 2. sectium_surface_create (persistent profile) */
  sectium_surface_t surface = sectium_surface_create(
      "profile-default",
      SECTIUM_PROFILE_PERSISTENT,
      64u,
      32u);
  if (surface == NULL) {
    fprintf(stderr, "error: sectium_surface_create failed\n");
    sectium_shutdown();
    return 3;
  }

  /* 3. sectium_on_frame */
  frame_capture_t fcap;
  memset(&fcap, 0, sizeof(fcap));
  sectium_on_frame(surface, on_frame_capture, &fcap);
  if (fcap.count != 1u || !fcap.valid_rgba || fcap.last_gpu_handle != 0u ||
      fcap.last_width != 64u || fcap.last_height != 32u) {
    fprintf(stderr, "error: initial sectium_on_frame mismatch\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 4;
  }

  /* 4. sectium_navigate (scheme-gated) */
  if (sectium_navigate(surface, "javascript:alert(1)") != -EACCES) {
    fprintf(stderr, "error: sectium_navigate failed to deny javascript:\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 5;
  }
  if (sectium_navigate(surface, "sectium://home") != 0 || fcap.count != 2u) {
    fprintf(stderr, "error: sectium_navigate sectium://home failed\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 6;
  }

  /* 5. sectium_resize */
  sectium_resize(surface, 128u, 72u);
  if (fcap.count != 3u || !fcap.valid_rgba ||
      fcap.last_width != 128u || fcap.last_height != 72u ||
      fcap.last_byte_len != (size_t)128u * 72u * 4u) {
    fprintf(stderr, "error: sectium_resize mismatch\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 7;
  }

  /* 6. sectium_send_input (pointer down at 4,4 paints cyan marker pixel) */
  sectium_input_t ev;
  memset(&ev, 0, sizeof(ev));
  ev.kind = SECTIUM_INPUT_POINTER_DOWN;
  ev.x = 4.0;
  ev.y = 4.0;
  ev.button = 1u;
  sectium_send_input(surface, &ev);
  if (fcap.count != 4u || !fcap.valid_rgba ||
      fcap.marker_r != 0x38u || fcap.marker_g != 0xbdu ||
      fcap.marker_b != 0xf8u || fcap.marker_a != 0xffu) {
    fprintf(stderr, "error: sectium_send_input frame marker mismatch\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 8;
  }

  /* 7. sectium_eval_js (honestly reports -ENOSYS with no V8 engine) */
  eval_capture_t ecap;
  memset(&ecap, 0, sizeof(ecap));
  sectium_eval_js(surface, "1 + 1", on_eval_capture, &ecap);
  if (ecap.count != 1u || ecap.last_status != -ENOSYS ||
      strstr(ecap.last_json, "\"isNativeBrowser\":false") == NULL) {
    fprintf(stderr, "error: sectium_eval_js honesty check failed\n");
    sectium_surface_destroy(surface);
    sectium_shutdown();
    return 9;
  }

  /* 8. sectium_surface_destroy */
  sectium_surface_destroy(surface);

  /* 9. sectium_shutdown */
  sectium_shutdown();

  printf(
      "{\"ok\":true,\"engine\":\"cpu-surface-shim\",\"isNativeBrowser\":false,"
      "\"entrypointsExercised\":9,\"framesEmitted\":%u,\"lastWidth\":%u,"
      "\"lastHeight\":%u,\"lastByteLength\":%lu,\"gpuHandle\":%llu,"
      "\"evalStatus\":%d,\"persistentProfile\":true,\"denyJavascript\":true}\n",
      (unsigned int)fcap.count,
      (unsigned int)fcap.last_width,
      (unsigned int)fcap.last_height,
      (unsigned long)fcap.last_byte_len,
      (unsigned long long)fcap.last_gpu_handle,
      (int)ecap.last_status);
  return 0;
}
