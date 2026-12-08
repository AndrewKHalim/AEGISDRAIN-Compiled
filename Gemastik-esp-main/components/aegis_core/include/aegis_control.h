/*
 * Mesin keadaan pengendali AEGIS Drain (P §6.4.1, Gbr 6.4.1.1), versi C dari simulator/sim_core.py.
 *
 *     NORMAL → AKUMULASI → TERSUMBAT → MEMBERSIHKAN → PEMULIHAN → NORMAL
 *                               │            │
 *                               │            └─ tidak terverifikasi: ulangi (maks 3×)
 *                               │            └─ gagal 3× ───────────────┐
 *                               └─ Δh ≥ ambang kritis (PRIORITAS 1) ────┼─▶ BYPASS
 *                  kontainer penuh (PRIORITAS 2) ───────────────────────┘
 *
 * Murni C tanpa ESP-IDF: masukan hanya besaran yang terukur (muka air hulu/hilir, kepenuhan
 * kontainer, status rake), keluaran berupa permintaan aksi ke aktuator dan daftar event kontrak.
 * Waktu memakai detik monotonik (uptime), bukan jam dinding, agar logika fail-safe tetap jalan
 * walau jam belum tersinkron dan internet mati (aturan kontrak no. 1).
 */
#pragma once

#include <stdbool.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    AG_STATE_NORMAL,
    AG_STATE_ACCUMULATING,
    AG_STATE_BLOCKED,
    AG_STATE_CLEANING,
    AG_STATE_RECOVERING,
    AG_STATE_BYPASS,
} ag_state_t;

typedef enum {
    AG_RAKE_IDLE,
    AG_RAKE_LIFTING,
    AG_RAKE_LOWERING,
    AG_RAKE_BYPASS,
    AG_RAKE_FAULT,
} ag_rake_t;

typedef struct {
    float threshold_cm;          /* ambang operasi Δh (dapat diubah lewat set_config) */
    float critical_cm;           /* ambang kritis Δh → bypass, prioritas 1 */
    float accumulate_frac;       /* NORMAL → AKUMULASI saat Δh ≥ frac × ambang (proposal tidak mengkuantifikasi; parameter kalibrasi) */
    float recover_frac;          /* PEMULIHAN → NORMAL saat Δh < frac × ambang (proposal: 40%) */
    float container_full_pct;    /* kepenuhan kontainer yang memicu container_full (parameter kalibrasi) */
    float container_reset_pct;   /* di bawah ini kontainer dianggap sudah dikosongkan (backend: < 15%) */
    float fill_rise_min_pct;     /* kenaikan kepenuhan minimum agar siklus dianggap mengangkat sampah */
    float debounce_s;            /* Δh harus bertahan ≥ ini sebelum blockage_detected (kontrak: ≥ 30 s) */
    int max_attempts;            /* percobaan siklus sebelum cycle_failed (proposal: 3) */
    float bypass_min_s;          /* lama minimum di BYPASS otomatis sebelum rake boleh diturunkan (bypass manual: tidak) */
    float cycle_timeout_s;       /* siklus rake yang tak selesai dalam batas ini dianggap gagal */
    float preventive_interval_s; /* jadwal preventif (prioritas 4); 0 = nonaktif */
} ag_config_t;

/* Masukan satu langkah kendali. */
typedef struct {
    float h_upstream_cm;
    float h_downstream_cm;
    bool levels_ok;     /* false bila salah satu sensor muka air gagal dibaca */
    float fill_pct;
    bool fill_ok;
    ag_rake_t rake;     /* status rake menurut aktuator */
    bool rake_busy;     /* aktuator sedang menjalankan siklus */
    bool rake_available;/* aktuator terpasang dan siap */
} ag_inputs_t;

/* Satu pasangan kunci–nilai pada `detail` event. Teks harus literal statis. */
typedef struct {
    const char *key;
    char kind;          /* 'n' angka, 'i' bilangan bulat, 'b' boolean, 's' teks */
    double num;
    const char *str;
} ag_kv_t;

#define AG_MAX_DETAIL 7
#define AG_MAX_EVENTS 6

typedef struct {
    const char *type;     /* jenis event kontrak, mis. "blockage_detected" */
    const char *severity; /* "info" | "warning" | "critical" */
    double delta_h_cm;
    bool has_delta_h;
    ag_kv_t detail[AG_MAX_DETAIL];
    int n_detail;
} ag_event_t;

/* Permintaan aksi ke aktuator (bit flag). */
enum {
    AG_ACT_START_CYCLE = 1 << 0,
    AG_ACT_BYPASS_ON = 1 << 1,
    AG_ACT_BYPASS_OFF = 1 << 2,
};

typedef struct {
    unsigned actions;
    ag_event_t events[AG_MAX_EVENTS];
    int n_events;
} ag_output_t;

typedef struct {
    ag_config_t cfg;
    ag_state_t state;
    double state_since;
    double over_threshold_since; /* < 0 = tidak sedang di atas ambang */
    bool blockage_reported;
    int cycle_attempts;
    const char *cycle_reason;
    double cycle_started_at;
    bool cycle_seen_busy;
    float cycle_fill_before;
    float cycle_dh_before;
    const char *bypass_reason;
    bool manual_hold;
    bool container_full_reported;
    bool sensor_fault_reported;
    double last_cycle_at;
    bool pending_manual_cycle;
    float last_dh;
    bool last_levels_ok;
    int level_fail_streak;
    int fill_fail_streak;
} ag_ctrl_t;

/* Hasil perintah dari dashboard → isi ack kontrak. */
typedef enum { AG_CMD_ACKED, AG_CMD_REJECTED, AG_CMD_FAILED } ag_cmd_status_t;

typedef struct {
    ag_cmd_status_t status;
    ag_kv_t result[AG_MAX_DETAIL];
    int n_result;
} ag_cmd_result_t;

void ag_config_default(ag_config_t *cfg);
/* Validasi pasangan ambang; NULL bila sah, selain itu alasan penolakan. */
const char *ag_config_check(float threshold_cm, float critical_cm);

void ag_init(ag_ctrl_t *c, const ag_config_t *cfg, double now_s);
void ag_step(ag_ctrl_t *c, const ag_inputs_t *in, double now_s, ag_output_t *out);

/* Perintah manual = prioritas 5 (terendah). `in` = masukan langkah terakhir. */
void ag_cmd_run_cycle(ag_ctrl_t *c, const ag_inputs_t *in, ag_cmd_result_t *res);
void ag_cmd_bypass(ag_ctrl_t *c, bool enable, double now_s, ag_output_t *out, ag_cmd_result_t *res);
/* Nilai < 0 = tidak diubah. */
void ag_cmd_set_config(ag_ctrl_t *c, float threshold_cm, float critical_cm, ag_cmd_result_t *res);

/* Kecepatan telemetri: 1 detik saat Δh ≥ ambang atau siklus berjalan, selain itu 5 detik. */
bool ag_fast_telemetry(const ag_ctrl_t *c);

const char *ag_state_name(ag_state_t s);
const char *ag_rake_name(ag_rake_t r);
const char *ag_cmd_status_name(ag_cmd_status_t s);

#ifdef __cplusplus
}
#endif
