/*
 * AEGIS Drain — firmware unit ESP32-S3.
 *
 * Dua task:
 *   - Loop kendali (task utama, 1 detik): baca sensor (lewat HAL) → mesin keadaan → aktuator, lalu
 *     menaruh event/telemetri/ack ke antrean RAM. Tidak pernah menyentuh jaringan atau flash, sehingga
 *     keputusan fail-safe tidak tertunda oleh publish yang macet atau penulisan flash yang lambat.
 *   - Task I/O: mengirim pesan dari antrean bila tersambung, menyimpannya ke penyangga luring bila
 *     tidak, dan menguras penyangga dengan batas waktu per putaran.
 * Logika kendali tidak bergantung pada jaringan (aturan kontrak no. 1): Wi-Fi, jam, dan broker
 * boleh mati; keputusan fail-safe tetap diambil dan data menunggu di penyangga luring.
 */
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "aegis_control.h"
#include "aegis_messages.h"
#include "aegis_outbox.h"
#include "esp_app_desc.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_netif.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "freertos/task.h"
#include "hal.h"
#include "mqtt_link.h"
#include "net_wifi.h"
#include "nvs_flash.h"
#include "sdkconfig.h"
#include "settings.h"
#include "timebase.h"

static const char *TAG = "aegis";

#define LOOP_PERIOD_MS 1000
#define TELEMETRY_NORMAL_S 5.0
#define TELEMETRY_FAST_S 1.0
#define FLUSH_PER_LOOP 20          /* kiriman ulang per putaran task I/O */
#define FLUSH_SCAN_PER_LOOP 500    /* catatan basi yang boleh dibuang per putaran */
#define FLUSH_BUDGET_US 300000     /* batas waktu menguras penyangga per putaran */
#define FLUSH_MAX_PENDING_BYTES 8192
#define OUT_QUEUE_LEN 32
#define OUT_ACK 3                  /* ack perintah: hanya dikirim langsung, tidak pernah disangga */
#define OUTBOX_MAX_BYTES (512 * 1024) /* ±3 jam telemetri 5 detik (kontrak: unit offline 3 jam) */
#define RECENT_CMDS 8

static settings_t s_set;
static ag_ctrl_t s_ctrl;
static ag_inputs_t s_in;
static QueueHandle_t s_inbox;
static char s_firmware[32];
static uint32_t s_seq;
static volatile bool s_reboot_requested;
static volatile uint32_t s_reboot_at_ms;
static QueueHandle_t s_outq;
static volatile uint32_t s_out_overflow;
static int64_t s_recent_cmds[RECENT_CMDS];
static int s_recent_next;
static uint32_t s_unresolvable;

typedef struct {
    int kind; /* OB_TELEMETRY, OB_EVENT, atau OUT_ACK */
    ob_stamp_t st;
    cJSON *obj;
} out_msg_t;

/* power_restored ditahan di RAM sampai bisa dikirim LEBIH DULU daripada telemetri live, agar
 * penerima tahu `seq` yang kembali ke 1 adalah reboot, bukan paket mundur (aturan kontrak no. 5). */
static bool s_boot_pending = true;
static ob_stamp_t s_boot_stamp;
static ag_event_t s_boot_event;

static double now_s(void)
{
    return tb_uptime_ms() / 1000.0;
}

static const char *reset_reason_name(esp_reset_reason_t r)
{
    switch (r) {
    case ESP_RST_POWERON: return "poweron";
    case ESP_RST_EXT: return "pin_reset";
    case ESP_RST_SW: return "software";
    case ESP_RST_PANIC: return "panic";
    case ESP_RST_INT_WDT:
    case ESP_RST_TASK_WDT:
    case ESP_RST_WDT: return "watchdog";
    case ESP_RST_BROWNOUT: return "brownout";
    case ESP_RST_USB: return "usb";
    default: return "lainnya";
    }
}

static bool online(void)
{
    return mq_connected() && tb_synced();
}

/* [loop kendali] Serahkan pesan ke task I/O tanpa menunggu. */
static void emit(int kind, cJSON *obj, const ob_stamp_t *st)
{
    out_msg_t m = { .kind = kind, .st = *st, .obj = obj };
    if (xQueueSend(s_outq, &m, 0) != pdTRUE) {
        cJSON_Delete(obj);
        s_out_overflow++;
    }
}

/* [task I/O] Kirim sekarang bila bisa; selain itu simpan ke penyangga dengan stempel waktu pembacaan. */
static void deliver(out_msg_t *m)
{
    cJSON *obj = m->obj;
    if (m->kind == OUT_ACK) {
        char *txt = cJSON_PrintUnformatted(obj);
        if (mq_publish("cmd/ack", txt, false) < 0) {
            ESP_LOGW(TAG, "Ack tidak terkirim (broker terputus)");
        }
        free(txt);
        cJSON_Delete(obj);
        return;
    }
    ob_kind_t kind = (ob_kind_t)m->kind;
    const ob_stamp_t *st = &m->st;
    const char *sub = kind == OB_TELEMETRY ? "telemetry" : "event";
    int64_t ts;
    if (online() && !s_boot_pending && tb_resolve(st, &ts)) {
        ag_msg_set_ts(obj, ts);
        char *txt = cJSON_PrintUnformatted(obj);
        int id = mq_publish(sub, txt, false);
        free(txt);
        if (id >= 0) {
            cJSON_Delete(obj);
            return;
        }
        cJSON_DeleteItemFromObject(obj, "ts");
    }
    char *txt = cJSON_PrintUnformatted(obj);
    esp_err_t err = ob_push(kind, st, txt, strlen(txt));
    if (err != ESP_OK && err != ESP_ERR_NO_MEM) {
        ESP_LOGE(TAG, "Gagal menyimpan %s ke penyangga: %s", sub, esp_err_to_name(err));
    }
    free(txt);
    cJSON_Delete(obj);
}

static void send_boot_event(void)
{
    int64_t ts;
    if (!s_boot_pending || !online() || !tb_resolve(&s_boot_stamp, &ts)) {
        return;
    }
    cJSON *o = ag_msg_event(&s_boot_event);
    ag_msg_set_ts(o, ts);
    char *txt = cJSON_PrintUnformatted(o);
    if (mq_publish("event", txt, false) >= 0) {
        s_boot_pending = false;
        ESP_LOGI(TAG, "power_restored terkirim");
    }
    free(txt);
    cJSON_Delete(o);
}

/* Kuras penyangga luring secara bertahap: telemetri dikirim dengan `buffered: true` dan `ts` asli. */
static void flush_outbox(void)
{
    if (!online() || s_boot_pending || ob_count() == 0) {
        return;
    }
    static char buf[1100];
    int sent = 0;
    int64_t start = esp_timer_get_time();
    for (int scanned = 0; sent < FLUSH_PER_LOOP && scanned < FLUSH_SCAN_PER_LOOP &&
                          mq_pending_bytes() < FLUSH_MAX_PENDING_BYTES &&
                          esp_timer_get_time() - start < FLUSH_BUDGET_US;
         scanned++) {
        ob_kind_t kind;
        ob_stamp_t st;
        size_t len;
        if (ob_peek(&kind, &st, buf, sizeof(buf), &len) != ESP_OK) {
            break;
        }
        int64_t ts;
        cJSON *o = cJSON_ParseWithLength(buf, len);
        if (!o || !tb_resolve(&st, &ts)) {
            /* Dibuat sebelum jam tersinkron pada sesi nyala sebelumnya: waktu aslinya tidak bisa
             * dipulihkan. Dibuang dan dihitung — lebih baik daripada mengirim `ts` karangan. */
            s_unresolvable++;
            cJSON_Delete(o);
            ob_pop();
            continue;
        }
        ag_msg_set_ts(o, ts);
        if (kind == OB_TELEMETRY) {
            ag_msg_mark_buffered(o);
        }
        char *txt = cJSON_PrintUnformatted(o);
        int id = mq_publish(kind == OB_TELEMETRY ? "telemetry" : "event", txt, false);
        free(txt);
        cJSON_Delete(o);
        if (id < 0) {
            break;
        }
        ob_pop();
        sent++;
    }
    if (ob_count() == 0) {
        ESP_LOGI(TAG, "Penyangga luring terkuras; %u catatan dibuang karena waktu aslinya tidak diketahui",
                 (unsigned)s_unresolvable);
    }
}

static void io_task(void *arg)
{
    (void)arg;
    int64_t last_sync = 0;
    for (;;) {
        out_msg_t m;
        bool got = xQueueReceive(s_outq, &m, pdMS_TO_TICKS(200)) == pdTRUE;
        send_boot_event(); /* selalu lebih dulu daripada telemetri live */
        while (got) {
            deliver(&m);
            got = xQueueReceive(s_outq, &m, 0) == pdTRUE;
        }
        flush_outbox();
        int64_t now = tb_uptime_ms();
        if (now - last_sync >= 10000) {
            ob_sync();
            last_sync = now;
        }
        if (s_reboot_requested && (uint32_t)now >= s_reboot_at_ms) {
            ESP_LOGW(TAG, "Reboot atas perintah dashboard");
            ob_sync();
            mq_announce_offline(2000);
            esp_restart();
        }
    }
}

static void apply_actions(unsigned actions)
{
    if (actions & AG_ACT_BYPASS_ON) {
        esp_err_t err = aegis_hal_rake_set_bypass(true);
        ESP_LOGW(TAG, "BYPASS: rake diangkat penuh (%s)", err == ESP_OK ? "ok" : esp_err_to_name(err));
    }
    if (actions & AG_ACT_BYPASS_OFF) {
        aegis_hal_rake_set_bypass(false);
        ESP_LOGI(TAG, "Bypass selesai: rake diturunkan");
    }
    if (actions & AG_ACT_START_CYCLE) {
        esp_err_t err = aegis_hal_rake_start_cycle();
        if (err != ESP_OK) {
            ESP_LOGE(TAG, "Rake menolak siklus: %s", esp_err_to_name(err));
        }
    }
}

static void emit_events(const ag_output_t *out, const ob_stamp_t *st)
{
    for (int i = 0; i < out->n_events; i++) {
        const ag_event_t *e = &out->events[i];
        ESP_LOGI(TAG, "EVENT %s (%s) Δh=%.2f · keadaan %s", e->type, e->severity, e->delta_h_cm,
                 ag_state_name(s_ctrl.state));
        emit(OB_EVENT, ag_msg_event(e), st);
    }
}

static bool seen_recently(int64_t id)
{
    for (int i = 0; i < RECENT_CMDS; i++) {
        if (s_recent_cmds[i] == id) {
            return true;
        }
    }
    s_recent_cmds[s_recent_next] = id;
    s_recent_next = (s_recent_next + 1) % RECENT_CMDS;
    return false;
}

static void handle_command(const char *json, size_t len)
{
    ag_command_t cmd;
    if (!ag_msg_parse_command(json, len, &cmd) || !cmd.has_id) {
        ESP_LOGW(TAG, "Perintah tidak sah (bukan JSON / tanpa cmd_id), diabaikan");
        return;
    }
    if (seen_recently(cmd.cmd_id)) {
        ESP_LOGW(TAG, "Perintah %lld sudah diproses (kiriman ulang broker), diabaikan", (long long)cmd.cmd_id);
        return;
    }

    ag_cmd_result_t r = { 0 };
    ag_output_t out = { 0 };
    int64_t now_epoch = tb_epoch_ms();
    if (cmd.issued_ms >= 0 && now_epoch >= 0 && now_epoch - cmd.issued_ms > CONFIG_AEGIS_CMD_MAX_AGE_S * 1000LL) {
        r.status = AG_CMD_REJECTED;
        r.result[r.n_result++] = (ag_kv_t){ .key = "reason", .kind = 's', .str = "perintah kedaluwarsa" };
    } else if (strcmp(cmd.command, "run_cycle") == 0) {
        ag_cmd_run_cycle(&s_ctrl, &s_in, &r);
    } else if (strcmp(cmd.command, "bypass") == 0) {
        ag_cmd_bypass(&s_ctrl, cmd.has_enable ? cmd.enable : true, now_s(), &out, &r);
    } else if (strcmp(cmd.command, "set_config") == 0) {
        ag_cmd_set_config(&s_ctrl, cmd.threshold_cm, cmd.critical_cm, &r);
        if (r.status == AG_CMD_ACKED &&
            settings_save_thresholds(s_ctrl.cfg.threshold_cm, s_ctrl.cfg.critical_cm) != ESP_OK) {
            ESP_LOGE(TAG, "Ambang baru berlaku tetapi gagal disimpan ke NVS");
        }
    } else if (strcmp(cmd.command, "reboot") == 0) {
        r.status = AG_CMD_ACKED;
        if (cmd.cmd_id == s_set.last_reboot_cmd) {
            /* Kiriman ulang perintah yang sudah menyebabkan reboot ini: cukup konfirmasi ulang. */
            r.result[r.n_result++] = (ag_kv_t){ .key = "rebooted", .kind = 'b', .num = 1 };
        } else {
            settings_save_reboot_cmd(cmd.cmd_id);
            s_set.last_reboot_cmd = cmd.cmd_id;
            r.result[r.n_result++] = (ag_kv_t){ .key = "rebooting", .kind = 'b', .num = 1 };
            s_reboot_at_ms = (uint32_t)tb_uptime_ms() + 1500; /* beri waktu ack terkirim */
            s_reboot_requested = true;
        }
    } else {
        r.status = AG_CMD_REJECTED;
        r.result[r.n_result++] = (ag_kv_t){ .key = "reason", .kind = 's', .str = "perintah tidak dikenal" };
    }
    apply_actions(out.actions);

    cJSON *ack = ag_msg_ack(cmd.cmd_id, &r);
    if (now_epoch >= 0) {
        ag_msg_set_ts(ack, now_epoch);
    }
    ob_stamp_t st = tb_stamp();
    emit(OUT_ACK, ack, &st);
    ESP_LOGI(TAG, "Perintah %s (cmd_id %lld) → %s", cmd.command, (long long)cmd.cmd_id,
             ag_cmd_status_name(r.status));
}

static void handle_sim_control(const char *json, size_t len)
{
    cJSON *o = cJSON_ParseWithLength(json, len);
    const cJSON *action = cJSON_GetObjectItemCaseSensitive(o, "action");
    const cJSON *name = cJSON_GetObjectItemCaseSensitive(o, "name");
    if (cJSON_IsString(action)) {
        esp_err_t err = aegis_hal_sim_action(action->valuestring, cJSON_IsString(name) ? name->valuestring : NULL);
        if (err != ESP_OK) {
            ESP_LOGW(TAG, "Aksi simulasi \"%s\" ditolak: %s", action->valuestring, esp_err_to_name(err));
        }
    }
    cJSON_Delete(o);
}

static void read_inputs(void)
{
    float up = 0, down = 0, fill = 0;
    bool levels = aegis_hal_read_levels(&up, &down) == ESP_OK;
    /* Nilai di luar rentang fisik dianggap bacaan gagal, bukan muka air. */
    levels = levels && up >= 0 && up < 500 && down >= 0 && down < 500;
    bool fill_ok = aegis_hal_read_fill(&fill) == ESP_OK && fill >= 0 && fill <= 100;
    s_in = (ag_inputs_t){
        .h_upstream_cm = up,
        .h_downstream_cm = down,
        .levels_ok = levels,
        .fill_pct = fill,
        .fill_ok = fill_ok,
        .rake = aegis_hal_rake_state(),
        .rake_busy = aegis_hal_rake_busy(),
        .rake_available = aegis_hal_rake_available(),
    };
}

static void build_boot_event(void)
{
    s_boot_stamp = tb_stamp();
    s_boot_event = (ag_event_t){ .type = "power_restored", .severity = "info" };
    s_boot_event.detail[s_boot_event.n_detail++] = (ag_kv_t){ .key = "reason", .kind = 's', .str = "boot" };
    s_boot_event.detail[s_boot_event.n_detail++] =
        (ag_kv_t){ .key = "reset_reason", .kind = 's', .str = reset_reason_name(esp_reset_reason()) };
    s_boot_event.detail[s_boot_event.n_detail++] = (ag_kv_t){ .key = "firmware", .kind = 's', .str = s_firmware };
}

void app_main(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGE(TAG, "Partisi NVS tidak terbaca (%s) — dihapus; provisi ulang diperlukan", esp_err_to_name(err));
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    ESP_ERROR_CHECK(err);
    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());

    settings_load(&s_set);
    aegis_hal_init();
    snprintf(s_firmware, sizeof(s_firmware), "%.24s%s", esp_app_get_description()->version,
             aegis_hal_is_simulated() ? "+sim" : "");
    ESP_LOGI(TAG, "AEGIS Drain firmware %s · %s", s_firmware,
             aegis_hal_is_simulated() ? "SENSOR & AKTUATOR SIMULASI" : "HAL perangkat nyata");

    tb_init(CONFIG_AEGIS_NTP_SERVER);
    build_boot_event();
    ob_init("antrian", OUTBOX_MAX_BYTES);

    ag_config_t cfg;
    ag_config_default(&cfg);
    cfg.threshold_cm = s_set.threshold_cm;
    cfg.critical_cm = s_set.critical_cm;
    cfg.container_full_pct = CONFIG_AEGIS_FILL_FULL_PCT;
    cfg.preventive_interval_s = CONFIG_AEGIS_PREVENTIVE_MIN * 60.0f;
    ag_init(&s_ctrl, &cfg, now_s());

    for (int i = 0; i < RECENT_CMDS; i++) {
        s_recent_cmds[i] = -1;
    }
    s_inbox = xQueueCreate(6, sizeof(mq_in_t));
    s_outq = xQueueCreate(OUT_QUEUE_LEN, sizeof(out_msg_t));
    /* Task I/O di inti 1, loop kendali (task utama) di inti 0. */
    xTaskCreatePinnedToCore(io_task, "aegis_io", 6144, NULL, 1, NULL, 1);
    if (s_set.wifi_ssid[0]) {
        wifi_start(s_set.wifi_ssid, s_set.wifi_pass);
        mq_start(&s_set, s_firmware, aegis_hal_is_simulated(), s_inbox);
    } else {
        ESP_LOGE(TAG, "Wi-Fi belum diprovisi — unit berjalan luring; data menunggu di penyangga");
    }

    static mq_in_t msg;
    TickType_t wake = xTaskGetTickCount();
    double last_step = now_s();
    double last_telemetry = -1e9;
    double last_log = 0;

    for (;;) {
        double now = now_s();
        aegis_hal_step((float)(now - last_step));
        last_step = now;

        read_inputs();
        ob_stamp_t st = tb_stamp(); /* waktu pembacaan, dipakai untuk `ts` */
        ag_output_t out;
        ag_step(&s_ctrl, &s_in, now, &out);
        apply_actions(out.actions);

        emit_events(&out, &st);

        while (xQueueReceive(s_inbox, &msg, 0) == pdTRUE) {
            if (msg.kind == MQ_IN_CMD) {
                handle_command(msg.data, msg.len);
            } else {
                handle_sim_control(msg.data, msg.len);
            }
        }

        double period = ag_fast_telemetry(&s_ctrl) ? TELEMETRY_FAST_S : TELEMETRY_NORMAL_S;
        if (s_in.levels_ok && now - last_telemetry >= period - 0.05) {
            last_telemetry = now;
            ag_telemetry_t t = {
                .seq = ++s_seq,
                .h_upstream_cm = s_in.h_upstream_cm,
                .h_downstream_cm = s_in.h_downstream_cm,
                .fill_ok = s_in.fill_ok,
                .fill_pct = s_in.fill_pct,
                .rake = s_in.rake,
                .state = s_ctrl.state,
                .simulated = aegis_hal_is_simulated(),
            };
            t.has_rssi = wifi_rssi(&t.rssi_dbm);
            emit(OB_TELEMETRY, ag_msg_telemetry(&t), &st);
        }

        if (now - last_log >= 30) {
            last_log = now;
            ESP_LOGI(TAG, "keadaan=%s Δh=%.2f isi=%.1f%% rake=%s · wifi=%d mqtt=%d jam=%d · penyangga %u (%u B, %u dibuang) · antrean RAM %u/%d (%u luber)",
                     ag_state_name(s_ctrl.state), s_in.h_upstream_cm - s_in.h_downstream_cm, s_in.fill_pct,
                     ag_rake_name(s_in.rake), wifi_connected(), mq_connected(), tb_synced(), (unsigned)ob_count(),
                     (unsigned)ob_bytes(), (unsigned)ob_dropped(), (unsigned)uxQueueMessagesWaiting(s_outq),
                     OUT_QUEUE_LEN, (unsigned)s_out_overflow);
        }
        vTaskDelayUntil(&wake, pdMS_TO_TICKS(LOOP_PERIOD_MS));
    }
}
