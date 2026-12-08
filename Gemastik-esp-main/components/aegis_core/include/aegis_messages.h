/*
 * Penyusun & pengurai payload MQTT sesuai docs/kontrak-mqtt.md (schema_version 1).
 *
 * Payload disusun TANPA `ts`: stempel waktu baru ditempel saat dikirim, karena pesan yang dibuat
 * sebelum jam tersinkron atau saat koneksi putus disimpan dulu ke penyangga luring dan baru
 * memperoleh `ts` aslinya (waktu pembacaan, bukan waktu kirim) ketika dikirim menyusul.
 */
#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "cJSON.h"
#include "aegis_control.h"

#ifdef __cplusplus
extern "C" {
#endif

#define AG_SCHEMA_VERSION 1
#define AG_ISO_LEN 21 /* "YYYY-MM-DDTHH:MM:SSZ" + NUL */

typedef struct {
    uint32_t seq;
    float h_upstream_cm;
    float h_downstream_cm;
    bool fill_ok;
    float fill_pct;
    ag_rake_t rake;
    ag_state_t state;
    bool has_rssi;
    int rssi_dbm;
    bool simulated; /* true bila pembacaan berasal dari HAL simulasi, bukan sensor nyata */
} ag_telemetry_t;

typedef struct {
    bool has_id;
    int64_t cmd_id;
    char command[16];
    float threshold_cm; /* < 0 = tidak ada di params */
    float critical_cm;
    bool has_enable;
    bool enable;
    int64_t issued_ms;  /* < 0 = tidak ada / tidak terbaca */
} ag_command_t;

double ag_round(double v, int decimals);

cJSON *ag_msg_telemetry(const ag_telemetry_t *t);
cJSON *ag_msg_event(const ag_event_t *e);
cJSON *ag_msg_ack(int64_t cmd_id, const ag_cmd_result_t *r);
cJSON *ag_msg_status_online(const char *firmware, bool simulated);

/* Tempel `ts` (ISO 8601 UTC berakhiran Z). */
void ag_msg_set_ts(cJSON *obj, int64_t epoch_ms);
/* Telemetri yang dikirim menyusul dari penyangga: `buffered: true` (aturan kontrak no. 3). */
void ag_msg_mark_buffered(cJSON *obj);

void ag_format_iso(int64_t epoch_ms, char out[AG_ISO_LEN]);
/* Urai "YYYY-MM-DDTHH:MM:SS[.fff](Z|+00:00)" → milidetik epoch, atau -1 bila tidak sah. */
int64_t ag_parse_iso(const char *s);

bool ag_msg_parse_command(const char *json, size_t len, ag_command_t *out);

#ifdef __cplusplus
}
#endif
