/*
 * Payload MQTT — lihat aegis_messages.h. Field dan pembulatan mengikuti simulator/sim_core.py
 * agar backend dan dashboard menerima data perangkat nyata persis seperti data simulator.
 */
#include "aegis_messages.h"

#include <math.h>
#include <stdio.h>
#include <string.h>

double ag_round(double v, int decimals)
{
    double f = 1.0;
    for (int i = 0; i < decimals; i++) {
        f *= 10.0;
    }
    return round(v * f) / f;
}

static void add_kv(cJSON *obj, const ag_kv_t *kv)
{
    switch (kv->kind) {
    case 'i': cJSON_AddNumberToObject(obj, kv->key, (double)(long long)llround(kv->num)); break;
    case 'b': cJSON_AddBoolToObject(obj, kv->key, kv->num != 0); break;
    case 's': cJSON_AddStringToObject(obj, kv->key, kv->str ? kv->str : ""); break;
    default: cJSON_AddNumberToObject(obj, kv->key, ag_round(kv->num, 2)); break;
    }
}

cJSON *ag_msg_telemetry(const ag_telemetry_t *t)
{
    cJSON *o = cJSON_CreateObject();
    /* Δh dihitung dari nilai yang sudah dibulatkan agar h_up − h_down = Δh tepat di penerima. */
    double up = ag_round(t->h_upstream_cm, 2);
    double down = ag_round(t->h_downstream_cm, 2);
    cJSON_AddNumberToObject(o, "schema_version", AG_SCHEMA_VERSION);
    cJSON_AddNumberToObject(o, "seq", t->seq);
    cJSON_AddNumberToObject(o, "h_upstream_cm", up);
    cJSON_AddNumberToObject(o, "h_downstream_cm", down);
    cJSON_AddNumberToObject(o, "delta_h_cm", ag_round(up - down, 2));
    if (t->fill_ok) {
        double fill = ag_round(t->fill_pct, 1);
        cJSON_AddNumberToObject(o, "container_fill_pct", fill < 0 ? 0 : fill > 100 ? 100 : fill);
    }
    cJSON_AddStringToObject(o, "rake_state", ag_rake_name(t->rake));
    cJSON_AddStringToObject(o, "control_state", ag_state_name(t->state));
    if (t->has_rssi) {
        cJSON_AddNumberToObject(o, "rssi_dbm", t->rssi_dbm);
    }
    cJSON_AddBoolToObject(o, "buffered", false);
    if (t->simulated) {
        /* Di luar kontrak (diabaikan backend), sebagai label jujur pada lalu lintas mentah. */
        cJSON_AddBoolToObject(o, "simulated", true);
    }
    return o;
}

cJSON *ag_msg_event(const ag_event_t *e)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "schema_version", AG_SCHEMA_VERSION);
    cJSON_AddStringToObject(o, "type", e->type);
    cJSON_AddStringToObject(o, "severity", e->severity);
    if (e->has_delta_h) {
        cJSON_AddNumberToObject(o, "delta_h_cm", ag_round(e->delta_h_cm, 2));
    }
    if (e->n_detail > 0) {
        cJSON *d = cJSON_AddObjectToObject(o, "detail");
        for (int i = 0; i < e->n_detail; i++) {
            add_kv(d, &e->detail[i]);
        }
    }
    return o;
}

cJSON *ag_msg_ack(int64_t cmd_id, const ag_cmd_result_t *r)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddNumberToObject(o, "cmd_id", (double)cmd_id);
    cJSON_AddStringToObject(o, "status", ag_cmd_status_name(r->status));
    cJSON *res = cJSON_AddObjectToObject(o, "result");
    for (int i = 0; i < r->n_result; i++) {
        add_kv(res, &r->result[i]);
    }
    return o;
}

cJSON *ag_msg_status_online(const char *firmware, bool simulated)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddBoolToObject(o, "online", true);
    cJSON_AddStringToObject(o, "firmware", firmware);
    if (simulated) {
        cJSON_AddBoolToObject(o, "simulated", true);
    }
    return o;
}

void ag_msg_set_ts(cJSON *obj, int64_t epoch_ms)
{
    char iso[AG_ISO_LEN];
    ag_format_iso(epoch_ms, iso);
    cJSON_DeleteItemFromObject(obj, "ts");
    cJSON_AddStringToObject(obj, "ts", iso);
}

void ag_msg_mark_buffered(cJSON *obj)
{
    if (cJSON_HasObjectItem(obj, "buffered")) {
        cJSON_ReplaceItemInObject(obj, "buffered", cJSON_CreateTrue());
    }
}

/* ------------------------------------------------------------------ waktu */

/* Algoritme kalender sipil (H. Hinnant) — tanpa gmtime agar hasilnya sama di mana pun diuji. */
static int64_t days_from_civil(int y, unsigned m, unsigned d)
{
    y -= m <= 2;
    const int64_t era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = (unsigned)(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + (int64_t)doe - 719468;
}

static void civil_from_days(int64_t z, int *y, unsigned *m, unsigned *d)
{
    z += 719468;
    const int64_t era = (z >= 0 ? z : z - 146096) / 146097;
    const unsigned doe = (unsigned)(z - era * 146097);
    const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    const unsigned mp = (5 * doy + 2) / 153;
    *d = doy - (153 * mp + 2) / 5 + 1;
    *m = mp < 10 ? mp + 3 : mp - 9;
    *y = (int)(yoe + era * 400) + (*m <= 2);
}

void ag_format_iso(int64_t epoch_ms, char out[AG_ISO_LEN])
{
    int64_t secs = epoch_ms >= 0 ? epoch_ms / 1000 : (epoch_ms - 999) / 1000;
    int64_t days = secs >= 0 ? secs / 86400 : (secs - 86399) / 86400;
    int64_t rem = secs - days * 86400;
    int y;
    unsigned m, d;
    civil_from_days(days, &y, &m, &d);
    char tmp[64]; /* lebih lebar dari keluaran agar kompilator yakin tidak ada pemotongan */
    snprintf(tmp, sizeof(tmp), "%04d-%02u-%02uT%02d:%02d:%02dZ", y, m, d,
             (int)(rem / 3600), (int)(rem % 3600 / 60), (int)(rem % 60));
    memcpy(out, tmp, AG_ISO_LEN - 1);
    out[AG_ISO_LEN - 1] = '\0';
}

int64_t ag_parse_iso(const char *s)
{
    int y, mo, d, h, mi, sec, n = 0;
    if (!s || sscanf(s, "%4d-%2d-%2dT%2d:%2d:%2d%n", &y, &mo, &d, &h, &mi, &sec, &n) != 6 || n != 19) {
        return -1;
    }
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || sec > 60) {
        return -1;
    }
    const char *p = s + n;
    int ms = 0;
    if (*p == '.') {
        int digits = 0;
        for (p++; *p >= '0' && *p <= '9'; p++, digits++) {
            if (digits < 3) {
                ms = ms * 10 + (*p - '0');
            }
        }
        for (; digits < 3; digits++) {
            ms *= 10;
        }
    }
    if (strcmp(p, "Z") != 0 && strcmp(p, "+00:00") != 0) {
        return -1; /* kontrak hanya memakai UTC */
    }
    int64_t days = days_from_civil(y, (unsigned)mo, (unsigned)d);
    return ((days * 86400) + h * 3600 + mi * 60 + sec) * 1000 + ms;
}

/* ------------------------------------------------------------------ perintah */

bool ag_msg_parse_command(const char *json, size_t len, ag_command_t *out)
{
    memset(out, 0, sizeof(*out));
    out->threshold_cm = -1;
    out->critical_cm = -1;
    out->issued_ms = -1;
    cJSON *root = cJSON_ParseWithLength(json, len);
    if (!cJSON_IsObject(root)) {
        cJSON_Delete(root);
        return false;
    }
    const cJSON *id = cJSON_GetObjectItemCaseSensitive(root, "cmd_id");
    if (cJSON_IsNumber(id)) {
        out->has_id = true;
        out->cmd_id = (int64_t)id->valuedouble;
    }
    const cJSON *cmd = cJSON_GetObjectItemCaseSensitive(root, "command");
    if (cJSON_IsString(cmd)) {
        strncpy(out->command, cmd->valuestring, sizeof(out->command) - 1);
    }
    const cJSON *issued = cJSON_GetObjectItemCaseSensitive(root, "issued_at");
    if (cJSON_IsString(issued)) {
        out->issued_ms = ag_parse_iso(issued->valuestring);
    }
    const cJSON *params = cJSON_GetObjectItemCaseSensitive(root, "params");
    if (cJSON_IsObject(params)) {
        const cJSON *v = cJSON_GetObjectItemCaseSensitive(params, "delta_h_threshold_cm");
        if (cJSON_IsNumber(v)) {
            out->threshold_cm = (float)v->valuedouble;
        }
        v = cJSON_GetObjectItemCaseSensitive(params, "delta_h_critical_cm");
        if (cJSON_IsNumber(v)) {
            out->critical_cm = (float)v->valuedouble;
        }
        v = cJSON_GetObjectItemCaseSensitive(params, "enable");
        if (cJSON_IsBool(v)) {
            out->has_enable = true;
            out->enable = cJSON_IsTrue(v);
        }
    }
    cJSON_Delete(root);
    return true;
}
