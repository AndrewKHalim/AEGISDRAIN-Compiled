/*
 * Lapisan abstraksi perangkat keras (HAL). Logika kendali, MQTT, dan penyangga tidak pernah
 * menyentuh pin secara langsung — semuanya lewat fungsi di sini.
 *
 * Dua implementasi, dipilih lewat menuconfig (AEGIS_HAL_SIMULASI):
 *   - hal_sim.c : sensor & aktuator SIMULASI (fisika sama dengan simulator/sim_core.py). Dipakai
 *                 untuk menguji firmware di papan tanpa sensor terpasang. Data yang dihasilkan
 *                 BUKAN pembacaan nyata dan ditandai `simulated: true`.
 *   - hal_hw.c  : kerangka untuk sensor & aktuator nyata. Pin, wiring, dan driver diisi tim
 *                 hardware sesuai rangkaian yang benar-benar dirakit — tidak ada pin rekaan di sini.
 */
#pragma once

#include <stdbool.h>

#include "aegis_control.h"
#include "esp_err.h"

/* Jeda minimum antar-pembacaan dua sensor ultrasonik agar tidak saling mengganggu (aturan kontrak no. 7). */
#define HAL_ULTRASONIC_GAP_MS 60

esp_err_t aegis_hal_init(void);
/* true bila implementasi ini simulasi. */
bool aegis_hal_is_simulated(void);
/* Majukan model internal (hanya bermakna pada HAL simulasi). */
void aegis_hal_step(float dt_s);

/* Muka air hulu & hilir dalam cm dari dasar saluran (h = tinggi_sensor − jarak_terukur).
 * Implementasi wajib membaca kedua sensor bergantian dengan jeda ≥ HAL_ULTRASONIC_GAP_MS. */
esp_err_t aegis_hal_read_levels(float *h_upstream_cm, float *h_downstream_cm);
/* Kepenuhan kontainer 0–100 % (sensor jarak ToF). */
esp_err_t aegis_hal_read_fill(float *fill_pct);

/* Aktuator rake. */
bool aegis_hal_rake_available(void);
esp_err_t aegis_hal_rake_start_cycle(void);
esp_err_t aegis_hal_rake_set_bypass(bool enable);
ag_rake_t aegis_hal_rake_state(void);
bool aegis_hal_rake_busy(void);

/* Aksi uji untuk HAL simulasi (topik sim/{id}/control); HAL nyata mengembalikan ESP_ERR_NOT_SUPPORTED.
 *   "empty_container"            petugas mengosongkan kontainer
 *   "scenario" + nama            normal | akumulasi | sumbat | bypass | penuh  */
esp_err_t aegis_hal_sim_action(const char *action, const char *arg);
