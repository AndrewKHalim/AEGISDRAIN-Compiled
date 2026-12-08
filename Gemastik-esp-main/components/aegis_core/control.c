/*
 * Mesin keadaan pengendali — lihat aegis_control.h dan simulator/sim_core.py (logika yang sama).
 */
#include "aegis_control.h"

#include <stddef.h>
#include <string.h>

/* Bacaan gagal beruntun sebelum dilaporkan sensor_fault (1 langkah ≈ 1 detik). Satu-dua bacaan
 * ultrasonik yang hilang karena riak atau gema adalah hal biasa, bukan kerusakan sensor. */
#define AG_SENSOR_FAULT_STREAK 5

void ag_config_default(ag_config_t *cfg)
{
    cfg->threshold_cm = 5.0f;
    cfg->critical_cm = 12.0f;
    cfg->accumulate_frac = 0.5f;
    cfg->recover_frac = 0.4f;
    cfg->container_full_pct = 90.0f;
    cfg->container_reset_pct = 15.0f;
    cfg->fill_rise_min_pct = 1.0f;
    cfg->debounce_s = 30.0f;
    cfg->max_attempts = 3;
    cfg->bypass_min_s = 60.0f;
    cfg->cycle_timeout_s = 120.0f;
    cfg->preventive_interval_s = 0.0f;
}

const char *ag_config_check(float threshold_cm, float critical_cm)
{
    /* Batas sama dengan validasi DeviceUpdate di backend (gt=0, le=200 / le=300). */
    if (!(threshold_cm > 0.0f && threshold_cm <= 200.0f)) {
        return "delta_h_threshold_cm harus > 0 dan ≤ 200";
    }
    if (!(critical_cm > 0.0f && critical_cm <= 300.0f)) {
        return "delta_h_critical_cm harus > 0 dan ≤ 300";
    }
    if (critical_cm <= threshold_cm) {
        return "ambang kritis harus lebih besar dari ambang operasi";
    }
    return NULL;
}

const char *ag_state_name(ag_state_t s)
{
    switch (s) {
    case AG_STATE_NORMAL: return "normal";
    case AG_STATE_ACCUMULATING: return "accumulating";
    case AG_STATE_BLOCKED: return "blocked";
    case AG_STATE_CLEANING: return "cleaning";
    case AG_STATE_RECOVERING: return "recovering";
    case AG_STATE_BYPASS: return "bypass";
    }
    return "normal";
}

const char *ag_rake_name(ag_rake_t r)
{
    switch (r) {
    case AG_RAKE_IDLE: return "idle";
    case AG_RAKE_LIFTING: return "lifting";
    case AG_RAKE_LOWERING: return "lowering";
    case AG_RAKE_BYPASS: return "bypass";
    case AG_RAKE_FAULT: return "fault";
    }
    return "fault";
}

const char *ag_cmd_status_name(ag_cmd_status_t s)
{
    switch (s) {
    case AG_CMD_ACKED: return "acked";
    case AG_CMD_REJECTED: return "rejected";
    case AG_CMD_FAILED: return "failed";
    }
    return "failed";
}

/* ------------------------------------------------------------------ pembantu */

static ag_event_t *push_event(ag_output_t *out, const char *type, const char *severity, double dh, bool has_dh)
{
    if (out->n_events >= AG_MAX_EVENTS) {
        return NULL;
    }
    ag_event_t *e = &out->events[out->n_events++];
    e->type = type;
    e->severity = severity;
    e->delta_h_cm = dh;
    e->has_delta_h = has_dh;
    e->n_detail = 0;
    return e;
}

static void kv_num(ag_kv_t *list, int *n, const char *key, double v)
{
    if (*n < AG_MAX_DETAIL) {
        list[(*n)++] = (ag_kv_t){ .key = key, .kind = 'n', .num = v };
    }
}

static void kv_int(ag_kv_t *list, int *n, const char *key, int v)
{
    if (*n < AG_MAX_DETAIL) {
        list[(*n)++] = (ag_kv_t){ .key = key, .kind = 'i', .num = v };
    }
}

static void kv_bool(ag_kv_t *list, int *n, const char *key, bool v)
{
    if (*n < AG_MAX_DETAIL) {
        list[(*n)++] = (ag_kv_t){ .key = key, .kind = 'b', .num = v };
    }
}

static void kv_str(ag_kv_t *list, int *n, const char *key, const char *v)
{
    if (*n < AG_MAX_DETAIL) {
        list[(*n)++] = (ag_kv_t){ .key = key, .kind = 's', .str = v };
    }
}

#define EV_NUM(e, k, v) do { if (e) kv_num((e)->detail, &(e)->n_detail, k, v); } while (0)
#define EV_INT(e, k, v) do { if (e) kv_int((e)->detail, &(e)->n_detail, k, v); } while (0)
#define EV_STR(e, k, v) do { if (e) kv_str((e)->detail, &(e)->n_detail, k, v); } while (0)

static void enter(ag_ctrl_t *c, ag_state_t s, double now)
{
    c->state = s;
    c->state_since = now;
}

static bool container_full(const ag_ctrl_t *c, const ag_inputs_t *in)
{
    return in->fill_ok && in->fill_pct >= c->cfg.container_full_pct;
}

static void start_cycle(ag_ctrl_t *c, const char *reason, float dh, const ag_inputs_t *in, double now, ag_output_t *out)
{
    if (c->cycle_attempts == 0) {
        c->cycle_dh_before = dh;
    }
    c->cycle_attempts++;
    c->cycle_reason = reason;
    c->cycle_started_at = now;
    c->cycle_seen_busy = false;
    c->cycle_fill_before = in->fill_pct;
    enter(c, AG_STATE_CLEANING, now);
    out->actions |= AG_ACT_START_CYCLE;
    ag_event_t *e = push_event(out, "cycle_start", "info", dh, true);
    EV_STR(e, "reason", reason);
    EV_INT(e, "attempt", c->cycle_attempts);
}

static void start_bypass(ag_ctrl_t *c, const char *reason, double now, ag_output_t *out)
{
    c->bypass_reason = reason;
    c->cycle_attempts = 0;
    c->cycle_started_at = -1;
    enter(c, AG_STATE_BYPASS, now);
    out->actions |= AG_ACT_BYPASS_ON;
}

/* ------------------------------------------------------------------ API */

void ag_init(ag_ctrl_t *c, const ag_config_t *cfg, double now_s)
{
    *c = (ag_ctrl_t){ 0 };
    c->cfg = *cfg;
    c->state = AG_STATE_NORMAL;
    c->state_since = now_s;
    c->over_threshold_since = -1;
    c->cycle_started_at = -1;
    c->cycle_reason = "";
    c->bypass_reason = "";
    c->last_cycle_at = now_s;
}

/* MEMBERSIHKAN: tunggu rake selesai, lalu verifikasi siklus (P §6.4.2). Dievaluasi sebelum
 * prioritas 2 agar siklus yang selesai tepat saat kontainer menjadi penuh tetap tercatat sebagai
 * cycle_complete (sampah terangkatnya ikut dihitung) sebelum rake diangkat ke bypass. */
static void step_cleaning(ag_ctrl_t *c, const ag_inputs_t *in, float dh, double now, ag_output_t *out)
{
    const ag_config_t *cfg = &c->cfg;
    double elapsed = now - c->cycle_started_at;
    if (in->rake_busy) {
        c->cycle_seen_busy = true;
    }
    bool fault = in->rake == AG_RAKE_FAULT;
    bool timeout = elapsed >= cfg->cycle_timeout_s;
    bool done = c->cycle_seen_busy && !in->rake_busy;
    if (fault || timeout) {
        ag_event_t *e = push_event(out, "cycle_failed", "critical", dh, true);
        EV_INT(e, "attempts", c->cycle_attempts);
        EV_STR(e, "reason", fault ? "aktuator rake melaporkan gangguan"
                                  : "rake tidak menyelesaikan siklus dalam batas waktu");
        EV_NUM(e, "delta_h_cm", dh);
        c->blockage_reported = false;
        start_bypass(c, "rake_gagal", now, out);
        return;
    }
    if (!done) {
        return;
    }
    float fill_delta = in->fill_pct - c->cycle_fill_before;
    /* Verifikasi (P §6.4.2): isi kontainer bertambah DAN Δh kembali di bawah ambang.
     * Bila sensor kepenuhan gagal, verifikasi hanya bisa memakai Δh. */
    bool fill_rose = in->fill_ok ? fill_delta >= cfg->fill_rise_min_pct : true;
    bool verified = fill_rose && dh < cfg->threshold_cm;
    if (verified) {
        ag_event_t *e = push_event(out, "cycle_complete", "info", dh, true);
        EV_STR(e, "reason", c->cycle_reason);
        EV_INT(e, "attempts", c->cycle_attempts);
        EV_NUM(e, "cycle_duration_s", elapsed);
        if (in->fill_ok) {
            EV_NUM(e, "fill_delta_pct", fill_delta);
        } else {
            EV_STR(e, "verification", "hanya_delta_h");
        }
        EV_NUM(e, "delta_h_before", c->cycle_dh_before);
        EV_NUM(e, "delta_h_after", dh);
        c->cycle_attempts = 0;
        c->blockage_reported = false;
        c->over_threshold_since = -1;
        c->last_cycle_at = now;
        enter(c, AG_STATE_RECOVERING, now);
    } else if (c->cycle_attempts >= cfg->max_attempts) {
        ag_event_t *e = push_event(out, "cycle_failed", "critical", dh, true);
        EV_INT(e, "attempts", c->cycle_attempts);
        EV_STR(e, "reason", "Δh tetap tinggi setelah siklus maksimum — butuh intervensi manual");
        EV_NUM(e, "delta_h_cm", dh);
        c->blockage_reported = false;
        start_bypass(c, "siklus_gagal", now, out);
    } else if (strcmp(c->cycle_reason, "ambang_operasi") == 0 || dh >= cfg->threshold_cm) {
        /* Tidak terverifikasi → ulangi dari TERSUMBAT tanpa debounce baru. */
        c->blockage_reported = true;
        if (c->over_threshold_since < 0) {
            c->over_threshold_since = now;
        }
        enter(c, AG_STATE_BLOCKED, now);
    } else {
        /* Siklus preventif/manual pada saluran yang belum tersumbat: selesai tanpa verifikasi Δh. */
        c->cycle_attempts = 0;
        c->last_cycle_at = now;
        enter(c, AG_STATE_RECOVERING, now);
    }
}

void ag_step(ag_ctrl_t *c, const ag_inputs_t *in, double now, ag_output_t *out)
{
    const ag_config_t *cfg = &c->cfg;
    out->actions = 0;
    out->n_events = 0;

    /* ---------------- Sensor kepenuhan: tanpa bacaan, aturan kontainer dilewati */
    c->fill_fail_streak = in->fill_ok ? 0 : c->fill_fail_streak + 1;
    if (c->fill_fail_streak == AG_SENSOR_FAULT_STREAK) {
        ag_event_t *e = push_event(out, "sensor_fault", "critical", c->last_dh, c->last_levels_ok);
        EV_STR(e, "sensor", "kepenuhan_kontainer");
        EV_STR(e, "reason", "sensor kepenuhan tidak merespons atau di luar rentang");
    }

    /* ---------------- Sensor muka air: tanpa Δh tidak ada keputusan yang aman selain bypass */
    if (!in->levels_ok) {
        c->last_levels_ok = false;
        c->level_fail_streak++;
        if (c->level_fail_streak >= AG_SENSOR_FAULT_STREAK && !c->sensor_fault_reported) {
            c->sensor_fault_reported = true;
            ag_event_t *e = push_event(out, "sensor_fault", "critical", 0, false);
            EV_STR(e, "sensor", "muka_air");
            EV_STR(e, "reason", "sensor ultrasonik tidak merespons atau di luar rentang");
            EV_INT(e, "failed_reads", c->level_fail_streak);
            if (c->state != AG_STATE_BYPASS) {
                /* Rake diangkat agar tidak menahan aliran selama kondisi saluran tak diketahui. */
                start_bypass(c, "sensor_gagal", now, out);
                ag_event_t *b = push_event(out, "failsafe_bypass", "critical", 0, false);
                EV_STR(b, "reason", "sensor muka air gagal — kondisi saluran tidak diketahui");
            }
        }
        return; /* bacaan gagal sesaat: tahan keadaan, tunggu bacaan berikutnya */
    }
    c->level_fail_streak = 0;
    c->sensor_fault_reported = false;
    c->last_levels_ok = true;

    const float dh = in->h_upstream_cm - in->h_downstream_cm;
    c->last_dh = dh;

    /* ---------------- PRIORITAS 1: Δh kritis → bypass (dievaluasi lebih dulu, aturan kontrak no. 2) */
    if (dh >= cfg->critical_cm && c->state != AG_STATE_BYPASS) {
        start_bypass(c, "ambang_kritis", now, out);
        ag_event_t *e = push_event(out, "failsafe_bypass", "critical", dh, true);
        EV_STR(e, "reason", "Δh melewati ambang kritis");
        EV_NUM(e, "critical_cm", cfg->critical_cm);
    }

    /* Satu transisi keadaan per langkah, seperti pada simulator. */
    bool handled = false;
    if (c->state == AG_STATE_CLEANING) {
        step_cleaning(c, in, dh, now, out);
        handled = true;
    }

    /* ---------------- PRIORITAS 2: kontainer penuh → bypass + notifikasi pengambilan */
    if (container_full(c, in) && !c->container_full_reported) {
        c->container_full_reported = true;
        ag_event_t *e = push_event(out, "container_full", "warning", dh, true);
        EV_NUM(e, "fill_pct", in->fill_pct);
        EV_NUM(e, "threshold_pct", cfg->container_full_pct);
        if (c->state != AG_STATE_BYPASS) {
            start_bypass(c, "kontainer_penuh", now, out);
        }
    }
    if (in->fill_ok && in->fill_pct < cfg->container_reset_pct) {
        c->container_full_reported = false; /* petugas sudah mengosongkan kontainer */
    }

    switch (handled ? AG_STATE_CLEANING : c->state) {
    case AG_STATE_NORMAL:
        if (dh >= cfg->accumulate_frac * cfg->threshold_cm) {
            enter(c, AG_STATE_ACCUMULATING, now);
        }
        break;

    case AG_STATE_ACCUMULATING:
        if (dh >= cfg->threshold_cm) {
            c->over_threshold_since = now;
            enter(c, AG_STATE_BLOCKED, now);
        } else if (dh < cfg->recover_frac * cfg->threshold_cm) {
            /* Sampah terbawa arus sendiri; histeresis mencegah bolak-balik di sekitar batas. */
            enter(c, AG_STATE_NORMAL, now);
        }
        break;

    case AG_STATE_BLOCKED:
        if (dh < cfg->threshold_cm && !c->blockage_reported) {
            /* Riak sesaat, bukan sumbatan (debounce gagal). */
            c->over_threshold_since = -1;
            enter(c, AG_STATE_ACCUMULATING, now);
        } else {
            double since = c->over_threshold_since >= 0 ? c->over_threshold_since : now;
            double held = now - since;
            if (!c->blockage_reported && held >= cfg->debounce_s) {
                c->blockage_reported = true;
                ag_event_t *e = push_event(out, "blockage_detected", "warning", dh, true);
                EV_NUM(e, "threshold_cm", cfg->threshold_cm);
                EV_INT(e, "duration_s", (int)(held + 0.5));
                /* Konfirmasi visual Lapis 2 (cv_class/cv_confidence) berasal dari unit kamera,
                 * bukan dari firmware ini — sengaja tidak diisi agar tidak ada data rekaan. */
            }
            if (c->blockage_reported && in->rake_available) {
                start_cycle(c, "ambang_operasi", dh, in, now, out);
            }
        }
        break;

    case AG_STATE_CLEANING:
        break; /* sudah dievaluasi di step_cleaning() */

    case AG_STATE_RECOVERING:
        if (dh < cfg->recover_frac * cfg->threshold_cm) {
            enter(c, AG_STATE_NORMAL, now);
        } else if (dh >= cfg->threshold_cm) {
            c->over_threshold_since = now;
            enter(c, AG_STATE_BLOCKED, now);
        }
        break;

    case AG_STATE_BYPASS: {
        bool recovered = dh < cfg->recover_frac * cfg->threshold_cm;
        bool container_ok = !container_full(c, in);
        /* Lama minimum hanya untuk bypass otomatis (cegah naik-turun). Bypass manual yang dilepas operator
         * langsung turun begitu aliran aman — sebelumnya operator menunggu sampai 60 dtk (uji servo, 29 Okt). */
        bool min_ok = strcmp(c->bypass_reason, "manual") == 0 || (now - c->state_since) >= cfg->bypass_min_s;
        if (!c->manual_hold && recovered && container_ok && min_ok) {
            c->bypass_reason = "";
            c->over_threshold_since = -1;
            c->blockage_reported = false;
            out->actions |= AG_ACT_BYPASS_OFF;
            enter(c, AG_STATE_NORMAL, now);
        }
        break;
    }
    }

    /* ---------------- PRIORITAS 4: jadwal preventif */
    if (cfg->preventive_interval_s > 0 && in->rake_available &&
        (c->state == AG_STATE_NORMAL || c->state == AG_STATE_ACCUMULATING) &&
        now - c->last_cycle_at >= cfg->preventive_interval_s) {
        c->cycle_attempts = 0;
        start_cycle(c, "jadwal_preventif", dh, in, now, out);
    }

    /* ---------------- PRIORITAS 5: perintah manual */
    if (c->pending_manual_cycle) {
        c->pending_manual_cycle = false;
        if (in->rake_available &&
            (c->state == AG_STATE_NORMAL || c->state == AG_STATE_ACCUMULATING ||
             c->state == AG_STATE_BLOCKED || c->state == AG_STATE_RECOVERING)) {
            c->cycle_attempts = 0;
            start_cycle(c, "perintah_manual", dh, in, now, out);
        }
    }
}

bool ag_fast_telemetry(const ag_ctrl_t *c)
{
    return c->state == AG_STATE_CLEANING || (c->last_levels_ok && c->last_dh >= c->cfg.threshold_cm);
}

/* ------------------------------------------------------------------ perintah */

static void reject(ag_cmd_result_t *res, const char *reason, const ag_ctrl_t *c)
{
    res->status = AG_CMD_REJECTED;
    kv_str(res->result, &res->n_result, "reason", reason);
    kv_str(res->result, &res->n_result, "state", ag_state_name(c->state));
}

void ag_cmd_run_cycle(ag_ctrl_t *c, const ag_inputs_t *in, ag_cmd_result_t *res)
{
    res->n_result = 0;
    if (!in->rake_available) {
        reject(res, "aktuator rake belum terpasang/siap", c);
        return;
    }
    if (!in->levels_ok) {
        reject(res, "sensor muka air tidak valid", c);
        return;
    }
    float dh = in->h_upstream_cm - in->h_downstream_cm;
    if (dh >= c->cfg.critical_cm || container_full(c, in)) {
        reject(res, "kondisi berprioritas lebih tinggi aktif (Δh kritis/kontainer penuh)", c);
        return;
    }
    if (c->state == AG_STATE_CLEANING) {
        reject(res, "siklus sedang berjalan", c);
        return;
    }
    if (c->state == AG_STATE_BYPASS) {
        reject(res, "unit dalam mode bypass", c);
        return;
    }
    c->pending_manual_cycle = true;
    res->status = AG_CMD_ACKED;
    kv_str(res->result, &res->n_result, "state", "cleaning_queued");
}

void ag_cmd_bypass(ag_ctrl_t *c, bool enable, double now_s, ag_output_t *out, ag_cmd_result_t *res)
{
    res->n_result = 0;
    out->actions = 0;
    out->n_events = 0;
    c->manual_hold = enable;
    if (enable && c->state != AG_STATE_BYPASS) {
        start_bypass(c, "manual", now_s, out);
    }
    res->status = AG_CMD_ACKED;
    kv_str(res->result, &res->n_result, "state", ag_state_name(c->state));
    kv_bool(res->result, &res->n_result, "manual_hold", enable);
}

void ag_cmd_set_config(ag_ctrl_t *c, float threshold_cm, float critical_cm, ag_cmd_result_t *res)
{
    res->n_result = 0;
    float thr = threshold_cm >= 0 ? threshold_cm : c->cfg.threshold_cm;
    float crit = critical_cm >= 0 ? critical_cm : c->cfg.critical_cm;
    const char *err = ag_config_check(thr, crit);
    if (err) {
        res->status = AG_CMD_REJECTED;
        kv_str(res->result, &res->n_result, "reason", err);
        return;
    }
    c->cfg.threshold_cm = thr;
    c->cfg.critical_cm = crit;
    res->status = AG_CMD_ACKED;
    kv_num(res->result, &res->n_result, "delta_h_threshold_cm", thr);
    kv_num(res->result, &res->n_result, "delta_h_critical_cm", crit);
}
