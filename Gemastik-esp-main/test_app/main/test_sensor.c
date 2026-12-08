/*
 * Uji perhitungan sensor (aegis_sensor) yang dipakai HAL perangkat nyata.
 */
#include "aegis_sensor.h"
#include "unity.h"

static void test_lebar_pulsa_ke_jarak(void)
{
    /* 1000 µs pulang-pergi pada 0,343 mm/µs → 171,5 mm */
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 171.5f, ag_echo_to_mm(1000));
    TEST_ASSERT_FLOAT_WITHIN(0.01f, 0.0f, ag_echo_to_mm(0));
}

static void test_median_mengabaikan_bacaan_gagal(void)
{
    float v[3] = { 100, 900, 104 };
    bool ok[3] = { true, true, true };
    float m;
    TEST_ASSERT_TRUE(ag_median(v, ok, 3, 2, &m));
    TEST_ASSERT_EQUAL_FLOAT(104, m); /* lonjakan 900 tersaring */

    bool satu_gagal[3] = { true, false, true };
    TEST_ASSERT_TRUE(ag_median(v, satu_gagal, 3, 2, &m));
    TEST_ASSERT_EQUAL_FLOAT(102, m); /* dua nilai: rata-rata tengah */

    bool dua_gagal[3] = { false, false, true };
    TEST_ASSERT_FALSE(ag_median(v, dua_gagal, 3, 2, &m));
}

static void test_jarak_ke_muka_air(void)
{
    float h;
    TEST_ASSERT_TRUE(ag_level_from_distance(250, 400, 20, &h));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 15.0f, h);
    /* sedikit melewati dasar (derau saat kering) → 0 */
    TEST_ASSERT_TRUE(ag_level_from_distance(410, 400, 20, &h));
    TEST_ASSERT_EQUAL_FLOAT(0, h);
    /* jauh melewati dasar → gagal */
    TEST_ASSERT_FALSE(ag_level_from_distance(450, 400, 20, &h));
    /* belum dikalibrasi */
    TEST_ASSERT_FALSE(ag_level_from_distance(250, 0, 20, &h));
}

static void test_jarak_tof_ke_kepenuhan(void)
{
    float f;
    TEST_ASSERT_TRUE(ag_fill_from_distance(200, 300, 100, &f));
    TEST_ASSERT_FLOAT_WITHIN(0.001f, 50.0f, f);
    TEST_ASSERT_TRUE(ag_fill_from_distance(320, 300, 100, &f));
    TEST_ASSERT_EQUAL_FLOAT(0, f);
    TEST_ASSERT_TRUE(ag_fill_from_distance(80, 300, 100, &f));
    TEST_ASSERT_EQUAL_FLOAT(100, f);
    /* kalibrasi tidak sah: kosong harus lebih jauh daripada penuh */
    TEST_ASSERT_FALSE(ag_fill_from_distance(200, 100, 300, &f));
    TEST_ASSERT_FALSE(ag_fill_from_distance(200, 0, 0, &f));
}

void run_sensor_tests(void)
{
    RUN_TEST(test_lebar_pulsa_ke_jarak);
    RUN_TEST(test_median_mengabaikan_bacaan_gagal);
    RUN_TEST(test_jarak_ke_muka_air);
    RUN_TEST(test_jarak_tof_ke_kepenuhan);
}
