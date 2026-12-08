#pragma once

#include <stdbool.h>

#include "esp_err.h"

/* Wi-Fi mode stasiun dengan sambung-ulang otomatis (jeda bertambah hingga 30 detik). */
esp_err_t wifi_start(const char *ssid, const char *pass);
bool wifi_connected(void);
/* Kekuatan sinyal AP saat ini; false bila tidak tersambung. */
bool wifi_rssi(int *rssi_dbm);
