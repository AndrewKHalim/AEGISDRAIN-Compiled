/*
 * Penyangga luring di flash (partisi SPIFFS "antrian") — aturan kontrak no. 3:
 * "Publish gagal ≠ data hilang". Telemetri/event yang tidak bisa dikirim disimpan bersama stempel
 * waktunya, lalu dikirim menyusul saat koneksi pulih dengan `ts` asli.
 *
 * Proposal menyebut microSD; papan uji (DevKitC tanpa modul tambahan) memakai flash internal.
 * Antarmukanya sama — saat modul microSD dipasang, cukup ganti titik mount/penyimpanannya.
 *
 * Antrian FIFO append-only. Bila penuh, catatan BARU dibuang dan dihitung (ob_dropped) —
 * catatan lama dipertahankan agar riwayat awal kejadian tidak hilang.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    OB_TELEMETRY = 1,
    OB_EVENT = 2,
} ob_kind_t;

/* Kapan pesan dibuat. epoch_ms < 0 = jam belum tersinkron saat itu; waktu aslinya dihitung
 * kemudian dari uptime, asalkan masih di sesi nyala (boot_id) yang sama. */
typedef struct {
    uint32_t boot_id;
    int64_t uptime_ms;
    int64_t epoch_ms;
} ob_stamp_t;

esp_err_t ob_init(const char *partition_label, size_t max_bytes);
/* Lepas partisi (dipakai uji untuk meniru reboot: ob_init lagi membaca ulang dari flash). */
void ob_deinit(void);
esp_err_t ob_push(ob_kind_t kind, const ob_stamp_t *stamp, const char *json, size_t len);
/* Baca catatan terdepan tanpa menghapusnya. ESP_ERR_NOT_FOUND bila kosong. */
esp_err_t ob_peek(ob_kind_t *kind, ob_stamp_t *stamp, char *buf, size_t buflen, size_t *len);
/* Buang catatan terdepan (sudah terkirim atau tidak dapat dipakai). */
esp_err_t ob_pop(void);
/* Simpan posisi baca ke flash (dipanggil otomatis tiap beberapa ob_pop). */
void ob_sync(void);
/* Kosongkan seluruh antrian. */
void ob_clear(void);

size_t ob_count(void);
size_t ob_bytes(void);
uint32_t ob_dropped(void);

#ifdef __cplusplus
}
#endif
