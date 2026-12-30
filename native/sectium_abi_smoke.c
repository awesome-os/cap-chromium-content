/**
 * @file native/sectium_abi_smoke.c
 * @description Strict ISO C11 header conformance smoke test for
 * `native/sectium_content_abi.h`.
 *
 * Verifies ABI version, feature flag bit uniqueness, struct layout sanity,
 * and callback typedef compatibility under:
 *   -std=c11 -O2 -Wall -Wextra -Wpedantic -Werror
 *
 * Honesty contract:
 *   - Does NOT link `//content:content` and always reports
 *     `isNativeBrowser: false`.
 */

#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>

#include "sectium_content_abi.h"

_Static_assert(SECTIUM_CONTENT_ABI_VERSION == 1u,
               "SECTIUM_CONTENT_ABI_VERSION must equal 1u");

_Static_assert(SECTIUM_CAP_SITE_ISOLATION != 0u, "SITE_ISOLATION bit required");
_Static_assert(SECTIUM_CAP_SHARED_SKIA != 0u, "SHARED_SKIA bit required");
_Static_assert(SECTIUM_CAP_SHARED_DAWN != 0u, "SHARED_DAWN bit required");
_Static_assert(SECTIUM_CAP_WEBGPU != 0u, "WEBGPU bit required");
_Static_assert(SECTIUM_CAP_NO_CHROME != 0u, "NO_CHROME bit required");
_Static_assert(SECTIUM_CAP_ZERO_COPY != 0u, "ZERO_COPY bit required");

_Static_assert(
    (SECTIUM_CAP_SITE_ISOLATION & SECTIUM_CAP_SHARED_SKIA) == 0u &&
    (SECTIUM_CAP_SITE_ISOLATION & SECTIUM_CAP_SHARED_DAWN) == 0u &&
    (SECTIUM_CAP_SITE_ISOLATION & SECTIUM_CAP_WEBGPU) == 0u &&
    (SECTIUM_CAP_SITE_ISOLATION & SECTIUM_CAP_NO_CHROME) == 0u &&
    (SECTIUM_CAP_SITE_ISOLATION & SECTIUM_CAP_ZERO_COPY) == 0u &&
    (SECTIUM_CAP_SHARED_SKIA & SECTIUM_CAP_SHARED_DAWN) == 0u &&
    (SECTIUM_CAP_SHARED_SKIA & SECTIUM_CAP_WEBGPU) == 0u &&
    (SECTIUM_CAP_SHARED_SKIA & SECTIUM_CAP_NO_CHROME) == 0u &&
    (SECTIUM_CAP_SHARED_SKIA & SECTIUM_CAP_ZERO_COPY) == 0u &&
    (SECTIUM_CAP_SHARED_DAWN & SECTIUM_CAP_WEBGPU) == 0u &&
    (SECTIUM_CAP_SHARED_DAWN & SECTIUM_CAP_NO_CHROME) == 0u &&
    (SECTIUM_CAP_SHARED_DAWN & SECTIUM_CAP_ZERO_COPY) == 0u &&
    (SECTIUM_CAP_WEBGPU & SECTIUM_CAP_NO_CHROME) == 0u &&
    (SECTIUM_CAP_WEBGPU & SECTIUM_CAP_ZERO_COPY) == 0u &&
    (SECTIUM_CAP_NO_CHROME & SECTIUM_CAP_ZERO_COPY) == 0u,
    "SECTIUM_CAP_* flags must be mutually disjoint");

_Static_assert(sizeof(sectium_config_t) >= 16u, "sectium_config_t sanity check");
_Static_assert(sizeof(sectium_input_t) >= 32u, "sectium_input_t sanity check");
_Static_assert(sizeof(sectium_frame_t) >= 24u, "sectium_frame_t sanity check");

static void dummy_frame_cb(
    sectium_surface_t surface,
    const sectium_frame_t *frame,
    void *user_data) {
  (void)surface;
  (void)frame;
  (void)user_data;
}

static void dummy_eval_cb(
    sectium_surface_t surface,
    int32_t status,
    const char *json_result,
    void *user_data) {
  (void)surface;
  (void)status;
  (void)json_result;
  (void)user_data;
}

int main(void) {
  sectium_config_t cfg;
  memset(&cfg, 0, sizeof(cfg));
  cfg.abi_version = SECTIUM_CONTENT_ABI_VERSION;
  cfg.flags = SECTIUM_CAP_SITE_ISOLATION | SECTIUM_CAP_NO_CHROME;

  sectium_input_t ev;
  memset(&ev, 0, sizeof(ev));
  ev.kind = SECTIUM_INPUT_POINTER_MOVE;

  sectium_frame_t fr;
  memset(&fr, 0, sizeof(fr));
  fr.width = 1u;
  fr.height = 1u;

  sectium_profile_mode_t mode = SECTIUM_PROFILE_EPHEMERAL;
  sectium_frame_cb_t fcb = dummy_frame_cb;
  sectium_eval_cb_t ecb = dummy_eval_cb;

  if (cfg.abi_version != SECTIUM_CONTENT_ABI_VERSION ||
      ev.kind != SECTIUM_INPUT_POINTER_MOVE ||
      fr.width != 1u ||
      mode != SECTIUM_PROFILE_EPHEMERAL ||
      fcb == NULL ||
      ecb == NULL) {
    return 1;
  }

  printf(
      "{\"ok\":true,\"sectiumAbiVersion\":%u,\"isNativeBrowser\":false,\"chromeBloat\":false}\n",
      (unsigned int)cfg.abi_version);
  return 0;
}
