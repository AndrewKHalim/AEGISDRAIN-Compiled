#include "settings.h"

#include <ctype.h>
#include <stdlib.h>
#include <string.h>

#include "aegis_control.h"
#include "esp_log.h"
#include "nvs.h"
#include "sdkconfig.h"

static const char *TAG = "settings";
#define NS "aegis"

static void get_str(nvs_handle_t h, const char *key, char *out, size_t len)
{
    size_t n = len;
    if (nvs_get_str(h, key, out, &n) != ESP_OK) {
        out[0] = '\0';
    }
}

/* Pola AEGIS-NN (2–4 digit), sama dengan validasi backend dan contract_check. */
static int valid_device_id(const char *id)
{
    if (strncmp(id, "AEGIS-", 6) != 0) {
        return 0;
    }
    size_t digits = strlen(id + 6);
    if (digits < 2 || digits > 4) {
        return 0;
    }
    for (const char *p = id + 6; *p; p++) {
        if (!isdigit((unsigned char)*p)) {
            return 0;
        }
    }
    return 1;
}

esp_err_t settings_load(settings_t *s)
{
    memset(s, 0, sizeof(*s));
    s->threshold_cm = CONFIG_AEGIS_THRESHOLD_MM / 10.0f;
    s->critical_cm = CONFIG_AEGIS_CRITICAL_MM / 10.0f;
    s->last_reboot_cmd = -1;

    nvs_handle_t h;
    esp_err_t err = nvs_open(NS, NVS_READONLY, &h);
    if (err == ESP_OK) {
        get_str(h, "device_id", s->device_id, sizeof(s->device_id));
        get_str(h, "wifi_ssid", s->wifi_ssid, sizeof(s->wifi_ssid));
        get_str(h, "wifi_pass", s->wifi_pass, sizeof(s->wifi_pass));
        get_str(h, "mqtt_uri", s->mqtt_uri, sizeof(s->mqtt_uri));
        get_str(h, "mqtt_pass", s->mqtt_pass, sizeof(s->mqtt_pass));
        size_t ca_len = 0;
        if (nvs_get_str(h, "mqtt_ca", NULL, &ca_len) == ESP_OK && ca_len > 1) {
            s->mqtt_ca = malloc(ca_len);
            if (s->mqtt_ca && nvs_get_str(h, "mqtt_ca", s->mqtt_ca, &ca_len) != ESP_OK) {
                free(s->mqtt_ca);
                s->mqtt_ca = NULL;
            }
        }
        int32_t thr, crit;
        if (nvs_get_i32(h, "thr_x100", &thr) == ESP_OK && nvs_get_i32(h, "crit_x100", &crit) == ESP_OK &&
            ag_config_check(thr / 100.0f, crit / 100.0f) == NULL) {
            s->threshold_cm = thr / 100.0f;
            s->critical_cm = crit / 100.0f;
        }
        int64_t rb;
        if (nvs_get_i64(h, "reboot_cmd", &rb) == ESP_OK) {
            s->last_reboot_cmd = rb;
        }
        nvs_close(h);
    } else {
        ESP_LOGW(TAG, "NVS \"%s\" belum diprovisi (%s) — jalankan provisi.py", NS, esp_err_to_name(err));
    }

    if (!valid_device_id(s->device_id)) {
        if (s->device_id[0]) {
            ESP_LOGE(TAG, "device_id \"%s\" tidak mengikuti pola AEGIS-NN", s->device_id);
        }
        strncpy(s->device_id, CONFIG_AEGIS_DEVICE_ID_DEFAULT, sizeof(s->device_id) - 1);
    }
    /* Kata sandi tidak pernah dicetak ke log. */
    ESP_LOGI(TAG, "Perangkat %s · Wi-Fi \"%s\" · broker %s%s · ambang %.2f/%.2f cm", s->device_id,
             s->wifi_ssid[0] ? s->wifi_ssid : "(belum diatur)", s->mqtt_uri[0] ? s->mqtt_uri : "(belum diatur)",
             s->mqtt_pass[0] ? " (dengan autentikasi)" : "", s->threshold_cm, s->critical_cm);
    return ESP_OK;
}

esp_err_t settings_save_thresholds(float threshold_cm, float critical_cm)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_i32(h, "thr_x100", (int32_t)(threshold_cm * 100.0f + 0.5f));
    if (err == ESP_OK) {
        err = nvs_set_i32(h, "crit_x100", (int32_t)(critical_cm * 100.0f + 0.5f));
    }
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

esp_err_t settings_save_reboot_cmd(int64_t cmd_id)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_i64(h, "reboot_cmd", cmd_id);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}
