/*
 * Uji mesin keadaan (aegis_control) — skenario yang sama dengan simulator/tests/test_sim_core.py
 * dan tabel prioritas P Gbr 6.4.1.1. Waktu dimajukan 1 detik per langkah, seperti loop firmware.
 */
#include <string.h>

#include "aegis_control.h"
#include "unity.h"

typedef struct {
    ag_ctrl_t c;
    double t;
    ag_output_t out;
    ag_inputs_t last;
} rig_t;

static ag_inputs_t in_dh(float dh, float fill)
{
    return (ag_inputs_t){
        .h_upstream_cm = 10.0f + dh,
        .h_downstream_cm = 10.0f,
        .levels_ok = true,
        .fill_pct = fill,
        .fill_ok = true,
        .rake = AG_RAKE_IDLE,
        .rake_busy = false,
        .rake_available = true,
    };
}

static ag_inputs_t busy(ag_inputs_t in)
{
    in.rake_busy = true;
    in.rake = AG_RAKE_LIFTING;
    return in;
}

static void setup(rig_t *r)
{
    ag_config_t cfg;
    ag_config_default(&cfg);
    ag_init(&r->c, &cfg, 0);
    r->t = 0;
}

static void step(rig_t *r, ag_inputs_t in)
{
    r->t += 1;
    r->last = in;
    ag_step(&r->c, &in, r->t, &r->out);
}

static const ag_event_t *find(const ag_output_t *o, const char *type)
{
    for (int i = 0; i < o->n_events; i++) {
        if (strcmp(o->events[i].type, type) == 0) {
            return &o->events[i];
        }
    }
    return NULL;
}

static const ag_kv_t *kv(const ag_kv_t *list, int n, const char *key)
{
    for (int i = 0; i < n; i++) {
        if (strcmp(list[i].key, key) == 0) {
            return &list[i];
        }
    }
    return NULL;
}

static double dnum(const ag_event_t *e, const char *key)
{
    const ag_kv_t *v = kv(e->detail, e->n_detail, key);
    TEST_ASSERT_NOT_NULL_MESSAGE(v, key);
    return v->num;
}

static const char *dstr(const ag_event_t *e, const char *key)
{
    const ag_kv_t *v = kv(e->detail, e->n_detail, key);
    TEST_ASSERT_NOT_NULL_MESSAGE(v, key);
    return v->str;
}

/* NORMAL → AKUMULASI → TERSUMBAT, bertahan 30 detik → blockage_detected + siklus pertama. */
static void drive_to_cleaning(rig_t *r)
{
    setup(r);
    step(r, in_dh(3.0f, 20));                         /* t=1: ≥ 50% ambang → AKUMULASI */
    TEST_ASSERT_EQUAL(AG_STATE_ACCUMULATING, r->c.state);
    step(r, in_dh(6.0f, 20));                         /* t=2: ≥ ambang → TERSUMBAT */
    TEST_ASSERT_EQUAL(AG_STATE_BLOCKED, r->c.state);
    while (r->t < 31) {
        step(r, in_dh(6.0f, 20));
        TEST_ASSERT_NULL_MESSAGE(find(&r->out, "blockage_detected"), "event sebelum debounce 30 s");
    }
    step(r, in_dh(6.0f, 20));                         /* t=32: bertahan 30 s */
}

static void test_tetap_normal_saat_dh_kecil(void)
{
    rig_t r;
    setup(&r);
    for (int i = 0; i < 300; i++) {
        step(&r, in_dh(0.6f, 10));
        TEST_ASSERT_EQUAL(0, r.out.n_events);
        TEST_ASSERT_EQUAL(0, r.out.actions);
    }
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
}

static void test_debounce_30_detik_sebelum_blockage(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    const ag_event_t *e = find(&r.out, "blockage_detected");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_STRING("warning", e->severity);
    TEST_ASSERT_EQUAL_INT(30, (int)dnum(e, "duration_s"));
    TEST_ASSERT_EQUAL_FLOAT(5.0f, (float)dnum(e, "threshold_cm"));
    const ag_event_t *s = find(&r.out, "cycle_start");
    TEST_ASSERT_NOT_NULL(s);
    TEST_ASSERT_EQUAL_STRING("ambang_operasi", dstr(s, "reason"));
    TEST_ASSERT_EQUAL_INT(1, (int)dnum(s, "attempt"));
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_START_CYCLE);
    TEST_ASSERT_EQUAL(AG_STATE_CLEANING, r.c.state);
}

static void test_riak_sesaat_bukan_sumbatan(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(3.0f, 10));
    for (int i = 0; i < 10; i++) {
        step(&r, in_dh(6.0f, 10));
    }
    step(&r, in_dh(4.0f, 10));
    TEST_ASSERT_EQUAL(AG_STATE_ACCUMULATING, r.c.state);
    for (int i = 0; i < 60; i++) {
        step(&r, in_dh(4.0f, 10));
        TEST_ASSERT_EQUAL(0, r.out.n_events);
    }
}

static void test_akumulasi_kembali_normal_dengan_histeresis(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(3.0f, 10));
    TEST_ASSERT_EQUAL(AG_STATE_ACCUMULATING, r.c.state);
    step(&r, in_dh(2.2f, 10)); /* di antara 40% dan 50% ambang: tetap */
    TEST_ASSERT_EQUAL(AG_STATE_ACCUMULATING, r.c.state);
    step(&r, in_dh(1.5f, 10)); /* < 40% ambang */
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
}

static void test_siklus_terverifikasi_lalu_pulih(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    double start = r.t;
    for (int i = 0; i < 15; i++) {
        step(&r, busy(in_dh(6.0f, 20)));
        TEST_ASSERT_EQUAL(AG_STATE_CLEANING, r.c.state);
    }
    step(&r, in_dh(1.0f, 30)); /* rake selesai: isi +10%, Δh di bawah ambang */
    const ag_event_t *e = find(&r.out, "cycle_complete");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_FLOAT(10.0f, (float)dnum(e, "fill_delta_pct"));
    TEST_ASSERT_EQUAL_FLOAT(6.0f, (float)dnum(e, "delta_h_before"));
    TEST_ASSERT_EQUAL_FLOAT(1.0f, (float)dnum(e, "delta_h_after"));
    TEST_ASSERT_EQUAL_INT(1, (int)dnum(e, "attempts"));
    TEST_ASSERT_EQUAL_FLOAT((float)(r.t - start), (float)dnum(e, "cycle_duration_s"));
    TEST_ASSERT_EQUAL_STRING("ambang_operasi", dstr(e, "reason"));
    TEST_ASSERT_EQUAL(AG_STATE_RECOVERING, r.c.state);
    step(&r, in_dh(1.0f, 30)); /* < 40% ambang */
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
}

static void test_gagal_tiga_kali_masuk_bypass(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    for (int attempt = 1; attempt <= 3; attempt++) {
        for (int i = 0; i < 15; i++) {
            step(&r, busy(in_dh(6.0f, 20)));
        }
        step(&r, in_dh(6.0f, 20)); /* selesai tanpa sampah terangkat, Δh tetap tinggi */
        if (attempt < 3) {
            TEST_ASSERT_EQUAL(AG_STATE_BLOCKED, r.c.state);
            TEST_ASSERT_NULL(find(&r.out, "cycle_failed"));
            step(&r, in_dh(6.0f, 20)); /* ulangi tanpa debounce baru */
            const ag_event_t *s = find(&r.out, "cycle_start");
            TEST_ASSERT_NOT_NULL(s);
            TEST_ASSERT_EQUAL_INT(attempt + 1, (int)dnum(s, "attempt"));
            TEST_ASSERT_NULL(find(&r.out, "blockage_detected"));
        }
    }
    const ag_event_t *f = find(&r.out, "cycle_failed");
    TEST_ASSERT_NOT_NULL(f);
    TEST_ASSERT_EQUAL_STRING("critical", f->severity);
    TEST_ASSERT_EQUAL_INT(3, (int)dnum(f, "attempts"));
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_ON);

    /* Rake baru boleh turun setelah Δh pulih DAN minimal 60 detik di BYPASS. */
    double entered = r.t;
    while (r.t - entered < 59) {
        step(&r, in_dh(1.0f, 20));
        TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    }
    step(&r, in_dh(1.0f, 20));
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_OFF);
}

static void test_kritis_prioritas_satu_membatalkan_siklus(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    step(&r, busy(in_dh(13.0f, 20)));
    const ag_event_t *e = find(&r.out, "failsafe_bypass");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_FLOAT(12.0f, (float)dnum(e, "critical_cm"));
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_ON);
    step(&r, in_dh(13.0f, 20));
    TEST_ASSERT_NULL_MESSAGE(find(&r.out, "failsafe_bypass"), "failsafe tidak boleh berulang");
}

static void test_kontainer_penuh_sekali_lalu_reset_setelah_dikosongkan(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(0.5f, 95));
    const ag_event_t *e = find(&r.out, "container_full");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_FLOAT(95.0f, (float)dnum(e, "fill_pct"));
    TEST_ASSERT_EQUAL_FLOAT(90.0f, (float)dnum(e, "threshold_pct"));
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    for (int i = 0; i < 100; i++) {
        step(&r, in_dh(0.5f, 95));
        TEST_ASSERT_NULL(find(&r.out, "container_full"));
        TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state); /* masih penuh: rake tetap terangkat */
    }
    step(&r, in_dh(0.5f, 5)); /* petugas mengosongkan kontainer */
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
    step(&r, in_dh(0.5f, 95));
    TEST_ASSERT_NOT_NULL_MESSAGE(find(&r.out, "container_full"), "penuh lagi setelah dikosongkan");
}

/* Regresi uji papan 25 Okt: siklus yang membuat kontainer penuh tetap tercatat cycle_complete
 * (sampah terangkatnya dihitung) sebelum container_full memicu bypass. */
static void test_siklus_selesai_saat_kontainer_menjadi_penuh(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    for (int i = 0; i < 15; i++) {
        step(&r, busy(in_dh(6.0f, 20)));
    }
    step(&r, in_dh(1.0f, 95));
    const ag_event_t *done = find(&r.out, "cycle_complete");
    const ag_event_t *full = find(&r.out, "container_full");
    TEST_ASSERT_NOT_NULL(done);
    TEST_ASSERT_NOT_NULL(full);
    TEST_ASSERT_TRUE_MESSAGE(done < full, "cycle_complete harus lebih dulu daripada container_full");
    TEST_ASSERT_EQUAL_FLOAT(75.0f, (float)dnum(done, "fill_delta_pct"));
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_ON);
}

static void test_perintah_run_cycle(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(0.5f, 20));
    ag_cmd_result_t res;
    ag_cmd_run_cycle(&r.c, &r.last, &res);
    TEST_ASSERT_EQUAL(AG_CMD_ACKED, res.status);
    TEST_ASSERT_EQUAL_STRING("cleaning_queued", kv(res.result, res.n_result, "state")->str);
    step(&r, in_dh(0.5f, 20));
    const ag_event_t *s = find(&r.out, "cycle_start");
    TEST_ASSERT_NOT_NULL(s);
    TEST_ASSERT_EQUAL_STRING("perintah_manual", dstr(s, "reason"));
    TEST_ASSERT_EQUAL(AG_STATE_CLEANING, r.c.state);

    ag_cmd_run_cycle(&r.c, &r.last, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
    TEST_ASSERT_EQUAL_STRING("siklus sedang berjalan", kv(res.result, res.n_result, "reason")->str);

    for (int i = 0; i < 15; i++) {
        step(&r, busy(in_dh(0.5f, 20)));
    }
    /* Saluran tidak tersumbat dan tak ada sampah terangkat: selesai tanpa event verifikasi. */
    step(&r, in_dh(0.5f, 20));
    TEST_ASSERT_EQUAL(AG_STATE_RECOVERING, r.c.state);
    TEST_ASSERT_NULL(find(&r.out, "cycle_complete"));
    TEST_ASSERT_NULL(find(&r.out, "cycle_failed"));
}

static void test_run_cycle_ditolak_saat_prioritas_lebih_tinggi(void)
{
    rig_t r;
    setup(&r);
    ag_inputs_t crit = in_dh(13.0f, 20);
    ag_cmd_result_t res;
    ag_cmd_run_cycle(&r.c, &crit, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
    ag_inputs_t full = in_dh(0.5f, 95);
    ag_cmd_run_cycle(&r.c, &full, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
    ag_inputs_t no_rake = in_dh(0.5f, 20);
    no_rake.rake_available = false;
    ag_cmd_run_cycle(&r.c, &no_rake, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
}

static void test_set_config_divalidasi(void)
{
    rig_t r;
    setup(&r);
    ag_cmd_result_t res;
    ag_cmd_set_config(&r.c, 6.0f, 4.0f, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
    TEST_ASSERT_EQUAL_FLOAT(5.0f, r.c.cfg.threshold_cm);
    ag_cmd_set_config(&r.c, 0.0f, -1, &res);
    TEST_ASSERT_EQUAL(AG_CMD_REJECTED, res.status);
    ag_cmd_set_config(&r.c, 6.0f, -1, &res); /* hanya ambang operasi */
    TEST_ASSERT_EQUAL(AG_CMD_ACKED, res.status);
    TEST_ASSERT_EQUAL_FLOAT(6.0f, r.c.cfg.threshold_cm);
    TEST_ASSERT_EQUAL_FLOAT(12.0f, r.c.cfg.critical_cm);
    TEST_ASSERT_EQUAL_FLOAT(6.0f, (float)kv(res.result, res.n_result, "delta_h_threshold_cm")->num);
    ag_cmd_set_config(&r.c, -1, 15.0f, &res);
    TEST_ASSERT_EQUAL(AG_CMD_ACKED, res.status);
    TEST_ASSERT_EQUAL_FLOAT(15.0f, r.c.cfg.critical_cm);
}

static void test_sensor_muka_air_gagal_masuk_bypass(void)
{
    rig_t r;
    setup(&r);
    ag_inputs_t bad = in_dh(0.5f, 20);
    bad.levels_ok = false;
    for (int i = 0; i < 4; i++) {
        step(&r, bad);
        TEST_ASSERT_EQUAL_MESSAGE(0, r.out.n_events, "bacaan gagal sesaat bukan kerusakan");
        TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
    }
    step(&r, bad);
    const ag_event_t *e = find(&r.out, "sensor_fault");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_STRING("muka_air", dstr(e, "sensor"));
    TEST_ASSERT_FALSE(e->has_delta_h);
    TEST_ASSERT_NOT_NULL(find(&r.out, "failsafe_bypass"));
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    step(&r, bad);
    TEST_ASSERT_EQUAL(0, r.out.n_events);
}

static void test_sensor_kepenuhan_gagal_verifikasi_hanya_dh(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    ag_inputs_t in = busy(in_dh(6.0f, 0));
    in.fill_ok = false;
    for (int i = 0; i < 15; i++) {
        step(&r, in);
        if (i == 4) {
            const ag_event_t *e = find(&r.out, "sensor_fault");
            TEST_ASSERT_NOT_NULL(e);
            TEST_ASSERT_EQUAL_STRING("kepenuhan_kontainer", dstr(e, "sensor"));
        } else {
            TEST_ASSERT_NULL(find(&r.out, "sensor_fault"));
        }
    }
    in = in_dh(1.0f, 0);
    in.fill_ok = false;
    step(&r, in);
    const ag_event_t *e = find(&r.out, "cycle_complete");
    TEST_ASSERT_NOT_NULL(e);
    TEST_ASSERT_EQUAL_STRING("hanya_delta_h", dstr(e, "verification"));
    TEST_ASSERT_NULL(kv(e->detail, e->n_detail, "fill_delta_pct"));
}

static void test_rake_tidak_selesai_dianggap_gagal(void)
{
    rig_t r;
    drive_to_cleaning(&r);
    double start = r.t;
    while (r.t - start < 119) {
        step(&r, in_dh(6.0f, 20)); /* aktuator tidak pernah bergerak */
        TEST_ASSERT_NULL(find(&r.out, "cycle_failed"));
    }
    step(&r, in_dh(6.0f, 20));
    const ag_event_t *f = find(&r.out, "cycle_failed");
    TEST_ASSERT_NOT_NULL(f);
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
}

static void test_jadwal_preventif(void)
{
    ag_config_t cfg;
    ag_config_default(&cfg);
    cfg.preventive_interval_s = 3600;
    ag_ctrl_t c;
    ag_init(&c, &cfg, 0);
    ag_output_t out;
    ag_inputs_t in = in_dh(0.5f, 20);
    ag_step(&c, &in, 3599, &out);
    TEST_ASSERT_NULL(find(&out, "cycle_start"));
    ag_step(&c, &in, 3600, &out);
    const ag_event_t *s = find(&out, "cycle_start");
    TEST_ASSERT_NOT_NULL(s);
    TEST_ASSERT_EQUAL_STRING("jadwal_preventif", dstr(s, "reason"));
}

static void test_bypass_manual_ditahan_sampai_dilepas(void)
{
    rig_t r;
    setup(&r);
    ag_output_t out;
    ag_cmd_result_t res;
    ag_cmd_bypass(&r.c, true, r.t, &out, &res);
    TEST_ASSERT_EQUAL(AG_CMD_ACKED, res.status);
    TEST_ASSERT_TRUE(out.actions & AG_ACT_BYPASS_ON);
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    for (int i = 0; i < 120; i++) {
        step(&r, in_dh(0.5f, 20));
        TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    }
    ag_cmd_bypass(&r.c, false, r.t, &out, &res);
    TEST_ASSERT_EQUAL(AG_CMD_ACKED, res.status);
    step(&r, in_dh(0.5f, 20));
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_OFF);
}

static void test_bypass_manual_dilepas_langsung_turun(void)
{
    rig_t r;
    setup(&r);
    ag_output_t out;
    ag_cmd_result_t res;
    ag_cmd_bypass(&r.c, true, r.t, &out, &res);
    for (int i = 0; i < 5; i++) {
        step(&r, in_dh(0.5f, 20));
    }
    ag_cmd_bypass(&r.c, false, r.t, &out, &res);
    step(&r, in_dh(0.5f, 20)); /* tanpa menunggu bypass_min_s */
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
    TEST_ASSERT_TRUE(r.out.actions & AG_ACT_BYPASS_OFF);
}

static void test_bypass_manual_dilepas_tetap_ditahan_bila_dh_tinggi(void)
{
    rig_t r;
    setup(&r);
    ag_output_t out;
    ag_cmd_result_t res;
    ag_cmd_bypass(&r.c, true, r.t, &out, &res);
    step(&r, in_dh(6.0f, 20));
    ag_cmd_bypass(&r.c, false, r.t, &out, &res);
    step(&r, in_dh(6.0f, 20)); /* aliran belum aman: rake tetap terangkat */
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    step(&r, in_dh(0.5f, 20));
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
}

static void test_bypass_otomatis_tetap_menunggu_minimum(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(13.0f, 20)); /* Δh kritis → bypass otomatis */
    TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    for (int i = 0; i < 30; i++) {
        step(&r, in_dh(0.5f, 20));
        TEST_ASSERT_EQUAL(AG_STATE_BYPASS, r.c.state);
    }
    for (int i = 0; i < 40 && r.c.state == AG_STATE_BYPASS; i++) {
        step(&r, in_dh(0.5f, 20));
    }
    TEST_ASSERT_EQUAL(AG_STATE_NORMAL, r.c.state);
}

static void test_telemetri_cepat_saat_dh_tinggi(void)
{
    rig_t r;
    setup(&r);
    step(&r, in_dh(1.0f, 20));
    TEST_ASSERT_FALSE(ag_fast_telemetry(&r.c));
    step(&r, in_dh(5.5f, 20));
    TEST_ASSERT_TRUE(ag_fast_telemetry(&r.c));
}

void run_control_tests(void)
{
    RUN_TEST(test_tetap_normal_saat_dh_kecil);
    RUN_TEST(test_debounce_30_detik_sebelum_blockage);
    RUN_TEST(test_riak_sesaat_bukan_sumbatan);
    RUN_TEST(test_akumulasi_kembali_normal_dengan_histeresis);
    RUN_TEST(test_siklus_terverifikasi_lalu_pulih);
    RUN_TEST(test_gagal_tiga_kali_masuk_bypass);
    RUN_TEST(test_kritis_prioritas_satu_membatalkan_siklus);
    RUN_TEST(test_kontainer_penuh_sekali_lalu_reset_setelah_dikosongkan);
    RUN_TEST(test_siklus_selesai_saat_kontainer_menjadi_penuh);
    RUN_TEST(test_perintah_run_cycle);
    RUN_TEST(test_run_cycle_ditolak_saat_prioritas_lebih_tinggi);
    RUN_TEST(test_set_config_divalidasi);
    RUN_TEST(test_sensor_muka_air_gagal_masuk_bypass);
    RUN_TEST(test_sensor_kepenuhan_gagal_verifikasi_hanya_dh);
    RUN_TEST(test_rake_tidak_selesai_dianggap_gagal);
    RUN_TEST(test_jadwal_preventif);
    RUN_TEST(test_bypass_manual_ditahan_sampai_dilepas);
    RUN_TEST(test_bypass_manual_dilepas_langsung_turun);
    RUN_TEST(test_bypass_manual_dilepas_tetap_ditahan_bila_dh_tinggi);
    RUN_TEST(test_bypass_otomatis_tetap_menunggu_minimum);
    RUN_TEST(test_telemetri_cepat_saat_dh_tinggi);
}
