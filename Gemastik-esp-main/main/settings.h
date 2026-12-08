/*
 * Pengaturan per unit di NVS (namespace "aegis"). Diisi lewat provisi.py dari berkas CSV lokal
 * yang tidak masuk git, sehingga kata sandi Wi-Fi/broker tidak pernah ikut dikompilasi.
 */
#pragma once

#include <stdint.h>

#include "esp_err.h"

typedef struct {
    char device_id[17];
    char wifi_ssid[33];
    char wifi_pass[65];
    char mqtt_uri[129];
    char mqtt_pass[65];
    char *mqtt_ca;          /* PEM CA broker untuk mqtts:// (heap), NULL bila tidak ada */
    float threshold_cm;
    float critical_cm;
    int64_t last_reboot_cmd;/* cmd_id reboot terakhir, agar kiriman ulang broker tidak me-reboot lagi */
} settings_t;

esp_err_t settings_load(settings_t *s);
esp_err_t settings_save_thresholds(float threshold_cm, float critical_cm);
esp_err_t settings_save_reboot_cmd(int64_t cmd_id);
