/*
 * Uji penyangga luring pada partisi flash "antrian" sungguhan: urutan FIFO, stempel waktu asli,
 * bertahan melewati "reboot" (lepas–pasang partisi), dan perilaku saat penuh.
 */
#include <stdio.h>
#include <string.h>

#include "aegis_outbox.h"
#include "unity.h"

/* Unity bawaan ESP-IDF dikompilasi tanpa dukungan 64-bit, jadi int64 dibandingkan manual. */
static void assert_i64(long long expected, long long actual, int line)
{
    char msg[64];
    snprintf(msg, sizeof(msg), "diharapkan %lld, didapat %lld", expected, actual);
    UNITY_TEST_ASSERT(expected == actual, line, msg);
}
#define ASSERT_I64(e, a) assert_i64((e), (a), __LINE__)

#define SMALL_LIMIT 4096

static void push_n(int from, int to)
{
    char json[64];
    for (int i = from; i < to; i++) {
        int n = snprintf(json, sizeof(json), "{\"seq\":%d}", i);
        ob_stamp_t st = { .boot_id = 0xB007, .uptime_ms = 1000LL * i, .epoch_ms = i % 2 ? -1 : 1785925425000LL + i };
        TEST_ASSERT_EQUAL(ESP_OK, ob_push(i % 3 ? OB_TELEMETRY : OB_EVENT, &st, json, n));
    }
}

static void expect_pop(int i)
{
    char buf[128];
    char want[64];
    ob_kind_t kind;
    ob_stamp_t st;
    size_t len;
    TEST_ASSERT_EQUAL(ESP_OK, ob_peek(&kind, &st, buf, sizeof(buf), &len));
    snprintf(want, sizeof(want), "{\"seq\":%d}", i);
    TEST_ASSERT_EQUAL_STRING(want, buf);
    TEST_ASSERT_EQUAL(strlen(want), len);
    TEST_ASSERT_EQUAL(i % 3 ? OB_TELEMETRY : OB_EVENT, kind);
    TEST_ASSERT_EQUAL_UINT32(0xB007, st.boot_id);
    ASSERT_I64(1000LL * i, st.uptime_ms);
    ASSERT_I64(i % 2 ? -1 : 1785925425000LL + i, st.epoch_ms);
    TEST_ASSERT_EQUAL(ESP_OK, ob_pop());
}

static void test_fifo_dan_stempel_waktu(void)
{
    ob_deinit(); /* bila uji sebelumnya gagal di tengah jalan */
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", 64 * 1024));
    ob_clear();
    TEST_ASSERT_EQUAL(0, ob_count());
    push_n(0, 40);
    TEST_ASSERT_EQUAL(40, ob_count());
    for (int i = 0; i < 40; i++) {
        expect_pop(i);
    }
    TEST_ASSERT_EQUAL(0, ob_count());
    TEST_ASSERT_EQUAL(0, ob_bytes());
    char buf[16];
    ob_kind_t k;
    ob_stamp_t st;
    size_t len;
    TEST_ASSERT_EQUAL(ESP_ERR_NOT_FOUND, ob_peek(&k, &st, buf, sizeof(buf), &len));
    ob_deinit();
}

static void test_bertahan_setelah_reboot(void)
{
    ob_deinit(); /* bila uji sebelumnya gagal di tengah jalan */
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", 64 * 1024));
    ob_clear();
    push_n(0, 50);
    for (int i = 0; i < 20; i++) {
        expect_pop(i);
    }
    ob_sync();
    ob_deinit(); /* "listrik padam" */
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", 64 * 1024));
    TEST_ASSERT_EQUAL(30, ob_count());
    for (int i = 20; i < 50; i++) {
        expect_pop(i);
    }
    TEST_ASSERT_EQUAL(0, ob_count());
    ob_deinit();
}

static void test_penuh_membuang_catatan_baru(void)
{
    ob_deinit();
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", SMALL_LIMIT));
    ob_clear();
    uint32_t dropped_before = ob_dropped();
    char json[64];
    int stored = 0;
    esp_err_t err = ESP_OK;
    for (int i = 0; i < 1000 && err == ESP_OK; i++) {
        int n = snprintf(json, sizeof(json), "{\"seq\":%d}", i);
        ob_stamp_t st = { .boot_id = 0xB007, .uptime_ms = 1000LL * i, .epoch_ms = i % 2 ? -1 : 1785925425000LL + i };
        err = ob_push(i % 3 ? OB_TELEMETRY : OB_EVENT, &st, json, n);
        if (err == ESP_OK) {
            stored++;
        }
    }
    TEST_ASSERT_EQUAL(ESP_ERR_NO_MEM, err);
    TEST_ASSERT_EQUAL_UINT32(dropped_before + 1, ob_dropped());
    TEST_ASSERT_LESS_OR_EQUAL(SMALL_LIMIT, ob_bytes());
    TEST_ASSERT_EQUAL(stored, ob_count());
    expect_pop(0); /* catatan tertua dipertahankan */
    ob_clear();
    ob_deinit();
}

/* Catatan baru ditambahkan saat antrian sedang dikuras (handle baca tetap terbuka). */
static void test_tambah_saat_menguras(void)
{
    ob_deinit();
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", 64 * 1024));
    ob_clear();
    push_n(0, 5);
    expect_pop(0);
    expect_pop(1);
    push_n(5, 8);
    for (int i = 2; i < 8; i++) {
        expect_pop(i);
    }
    TEST_ASSERT_EQUAL(0, ob_count());
    push_n(8, 10); /* berkas sudah dihapus saat terkuras; mulai lagi dari awal */
    expect_pop(8);
    expect_pop(9);
    ob_deinit();
}

/* Publish gagal: catatan yang sama harus terbaca lagi sampai benar-benar di-pop. */
static void test_peek_berulang_tanpa_pop(void)
{
    ob_deinit();
    TEST_ASSERT_EQUAL(ESP_OK, ob_init("antrian", 64 * 1024));
    ob_clear();
    push_n(0, 2);
    char buf[128];
    ob_kind_t k;
    ob_stamp_t st;
    size_t len;
    for (int i = 0; i < 3; i++) {
        TEST_ASSERT_EQUAL(ESP_OK, ob_peek(&k, &st, buf, sizeof(buf), &len));
        TEST_ASSERT_EQUAL_STRING("{\"seq\":0}", buf);
    }
    expect_pop(0);
    expect_pop(1);
    ob_deinit();
}

void run_outbox_tests(void)
{
    RUN_TEST(test_fifo_dan_stempel_waktu);
    RUN_TEST(test_bertahan_setelah_reboot);
    RUN_TEST(test_tambah_saat_menguras);
    RUN_TEST(test_peek_berulang_tanpa_pop);
    RUN_TEST(test_penuh_membuang_catatan_baru);
}
