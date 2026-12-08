/*
 * Uji payload MQTT terhadap docs/kontrak-mqtt.md (field wajib, tipe, format ts, konsistensi Δh).
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "aegis_messages.h"
#include "unity.h"

/* Unity bawaan ESP-IDF dikompilasi tanpa dukungan 64-bit, jadi int64 dibandingkan manual. */
static void assert_i64(long long expected, long long actual, int line)
{
    char msg[64];
    snprintf(msg, sizeof(msg), "diharapkan %lld, didapat %lld", expected, actual);
    UNITY_TEST_ASSERT(expected == actual, line, msg);
}
#define ASSERT_I64(e, a) assert_i64((e), (a), __LINE__)

static void test_format_iso_utc_berakhiran_z(void)
{
    char iso[AG_ISO_LEN];
    ag_format_iso(0, iso);
    TEST_ASSERT_EQUAL_STRING("1970-01-01T00:00:00Z", iso);
    ag_format_iso(1785925425000LL, iso);
    TEST_ASSERT_EQUAL_STRING("2026-08-05T10:23:45Z", iso);
    ag_format_iso(1835481599999LL, iso); /* milidetik dibuang, bukan dibulatkan */
    TEST_ASSERT_EQUAL_STRING("2028-02-29T23:59:59Z", iso);
    ag_format_iso(951868800000LL, iso);
    TEST_ASSERT_EQUAL_STRING("2000-03-01T00:00:00Z", iso);
}

static void test_urai_iso(void)
{
    ASSERT_I64(1792836000000LL, ag_parse_iso("2026-10-24T10:00:00Z"));
    ASSERT_I64(1792836000000LL, ag_parse_iso("2026-10-24T10:00:00+00:00"));
    ASSERT_I64(1792836000123LL, ag_parse_iso("2026-10-24T10:00:00.123456Z"));
    ASSERT_I64(1835481599000LL, ag_parse_iso("2028-02-29T23:59:59Z"));
    ASSERT_I64(-1, ag_parse_iso("2026-10-24 10:00:00Z"));
    ASSERT_I64(-1, ag_parse_iso("2026-10-24T10:00:00+07:00"));
    ASSERT_I64(-1, ag_parse_iso("bukan waktu"));
    ASSERT_I64(-1, ag_parse_iso(NULL));
}

static void test_telemetri_sesuai_kontrak(void)
{
    ag_telemetry_t t = {
        .seq = 18432,
        .h_upstream_cm = 12.404f,
        .h_downstream_cm = 9.798f,
        .fill_ok = true,
        .fill_pct = 21.34f,
        .rake = AG_RAKE_IDLE,
        .state = AG_STATE_ACCUMULATING,
        .has_rssi = true,
        .rssi_dbm = -62,
        .simulated = true,
    };
    cJSON *o = ag_msg_telemetry(&t);
    ag_msg_set_ts(o, 1785925425000LL);

    TEST_ASSERT_EQUAL_INT(1, cJSON_GetObjectItem(o, "schema_version")->valueint);
    TEST_ASSERT_EQUAL_STRING("2026-08-05T10:23:45Z", cJSON_GetObjectItem(o, "ts")->valuestring);
    TEST_ASSERT_EQUAL_INT(18432, cJSON_GetObjectItem(o, "seq")->valueint);
    double up = cJSON_GetObjectItem(o, "h_upstream_cm")->valuedouble;
    double down = cJSON_GetObjectItem(o, "h_downstream_cm")->valuedouble;
    double dh = cJSON_GetObjectItem(o, "delta_h_cm")->valuedouble;
    TEST_ASSERT_EQUAL_DOUBLE(12.40, up);
    TEST_ASSERT_EQUAL_DOUBLE(9.80, down);
    TEST_ASSERT_DOUBLE_WITHIN(1e-9, up - down, dh); /* aturan kontrak no. 1 */
    TEST_ASSERT_EQUAL_DOUBLE(21.3, cJSON_GetObjectItem(o, "container_fill_pct")->valuedouble);
    TEST_ASSERT_EQUAL_STRING("idle", cJSON_GetObjectItem(o, "rake_state")->valuestring);
    TEST_ASSERT_EQUAL_STRING("accumulating", cJSON_GetObjectItem(o, "control_state")->valuestring);
    TEST_ASSERT_EQUAL_INT(-62, cJSON_GetObjectItem(o, "rssi_dbm")->valueint);
    TEST_ASSERT_TRUE(cJSON_IsFalse(cJSON_GetObjectItem(o, "buffered")));
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(o, "simulated")));
    TEST_ASSERT_NULL_MESSAGE(cJSON_GetObjectItem(o, "container_weight_kg"), "D14: tanpa sensor berat");
    TEST_ASSERT_NULL_MESSAGE(cJSON_GetObjectItem(o, "temperature_c"), "tidak ada sensor suhu enclosure");

    /* seq dicetak sebagai bilangan bulat JSON (contract_check menolak float untuk int). */
    char *txt = cJSON_PrintUnformatted(o);
    TEST_ASSERT_NOT_NULL(strstr(txt, "\"seq\":18432,"));
    free(txt);

    ag_msg_mark_buffered(o);
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(o, "buffered")));
    cJSON_Delete(o);
}

static void test_telemetri_tanpa_bacaan_kepenuhan_dan_rssi(void)
{
    ag_telemetry_t t = { .seq = 1, .h_upstream_cm = 10, .h_downstream_cm = 10, .rake = AG_RAKE_BYPASS,
                         .state = AG_STATE_BYPASS };
    cJSON *o = ag_msg_telemetry(&t);
    TEST_ASSERT_NULL(cJSON_GetObjectItem(o, "container_fill_pct"));
    TEST_ASSERT_NULL(cJSON_GetObjectItem(o, "rssi_dbm"));
    TEST_ASSERT_NULL(cJSON_GetObjectItem(o, "simulated"));
    TEST_ASSERT_NULL_MESSAGE(cJSON_GetObjectItem(o, "ts"), "ts ditempel saat kirim, bukan saat disusun");
    TEST_ASSERT_EQUAL_DOUBLE(0.0, cJSON_GetObjectItem(o, "delta_h_cm")->valuedouble);
    cJSON_Delete(o);
}

static void test_event_blockage(void)
{
    ag_event_t e = { .type = "blockage_detected", .severity = "warning", .delta_h_cm = 6.8049, .has_delta_h = true };
    e.detail[e.n_detail++] = (ag_kv_t){ .key = "threshold_cm", .kind = 'n', .num = 5.0 };
    e.detail[e.n_detail++] = (ag_kv_t){ .key = "duration_s", .kind = 'i', .num = 30 };
    cJSON *o = ag_msg_event(&e);
    ag_msg_set_ts(o, 1785925442000LL);
    char *txt = cJSON_PrintUnformatted(o);
    TEST_ASSERT_EQUAL_STRING("{\"schema_version\":1,\"type\":\"blockage_detected\",\"severity\":\"warning\","
                             "\"delta_h_cm\":6.8,\"detail\":{\"threshold_cm\":5,\"duration_s\":30},"
                             "\"ts\":\"2026-08-05T10:24:02Z\"}",
                             txt);
    free(txt);
    cJSON_Delete(o);
}

static void test_ack_perintah(void)
{
    ag_cmd_result_t r = { .status = AG_CMD_REJECTED };
    r.result[r.n_result++] = (ag_kv_t){ .key = "reason", .kind = 's', .str = "siklus sedang berjalan" };
    r.result[r.n_result++] = (ag_kv_t){ .key = "manual_hold", .kind = 'b', .num = 1 };
    cJSON *o = ag_msg_ack(1042, &r);
    char *txt = cJSON_PrintUnformatted(o);
    TEST_ASSERT_EQUAL_STRING("{\"cmd_id\":1042,\"status\":\"rejected\",\"result\":"
                             "{\"reason\":\"siklus sedang berjalan\",\"manual_hold\":true}}",
                             txt);
    free(txt);
    cJSON_Delete(o);
}

static void test_status_online(void)
{
    cJSON *o = ag_msg_status_online("0.1.0+sim", true);
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(o, "online")));
    TEST_ASSERT_EQUAL_STRING("0.1.0+sim", cJSON_GetObjectItem(o, "firmware")->valuestring);
    TEST_ASSERT_TRUE(cJSON_IsTrue(cJSON_GetObjectItem(o, "simulated")));
    cJSON_Delete(o);
}

static void test_urai_perintah(void)
{
    /* Bentuk persis yang dikirim backend (mqtt_ingest.publish_command). */
    const char *json = "{\"schema_version\":1,\"cmd_id\":1042,\"command\":\"set_config\","
                       "\"params\":{\"delta_h_threshold_cm\":6.0},\"issued_at\":\"2026-10-24T10:00:00Z\"}";
    ag_command_t c;
    TEST_ASSERT_TRUE(ag_msg_parse_command(json, strlen(json), &c));
    TEST_ASSERT_TRUE(c.has_id);
    ASSERT_I64(1042, c.cmd_id);
    TEST_ASSERT_EQUAL_STRING("set_config", c.command);
    TEST_ASSERT_EQUAL_FLOAT(6.0f, c.threshold_cm);
    TEST_ASSERT_TRUE(c.critical_cm < 0);
    TEST_ASSERT_FALSE(c.has_enable);
    ASSERT_I64(1792836000000LL, c.issued_ms);

    const char *bp = "{\"cmd_id\":7,\"command\":\"bypass\",\"params\":{\"enable\":false}}";
    TEST_ASSERT_TRUE(ag_msg_parse_command(bp, strlen(bp), &c));
    TEST_ASSERT_TRUE(c.has_enable);
    TEST_ASSERT_FALSE(c.enable);
    TEST_ASSERT_TRUE(c.issued_ms < 0);

    const char *noid = "{\"command\":\"reboot\"}";
    TEST_ASSERT_TRUE(ag_msg_parse_command(noid, strlen(noid), &c));
    TEST_ASSERT_FALSE(c.has_id);
    TEST_ASSERT_FALSE(ag_msg_parse_command("bukan json", 10, &c));
    TEST_ASSERT_FALSE(ag_msg_parse_command("[1,2]", 5, &c));
}

void run_message_tests(void)
{
    RUN_TEST(test_format_iso_utc_berakhiran_z);
    RUN_TEST(test_urai_iso);
    RUN_TEST(test_telemetri_sesuai_kontrak);
    RUN_TEST(test_telemetri_tanpa_bacaan_kepenuhan_dan_rssi);
    RUN_TEST(test_event_blockage);
    RUN_TEST(test_ack_perintah);
    RUN_TEST(test_status_online);
    RUN_TEST(test_urai_perintah);
}
