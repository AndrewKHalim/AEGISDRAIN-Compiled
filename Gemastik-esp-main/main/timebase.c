#include "timebase.h"

#include <sys/time.h>

#include "esp_log.h"
#include "esp_netif_sntp.h"
#include "esp_random.h"
#include "esp_timer.h"

static const char *TAG = "waktu";

/* Jam di bawah ini (2024-01-01) pasti belum tersinkron. */
#define TB_MIN_VALID_EPOCH_S 1704067200LL

static uint32_t s_boot_id;
static volatile bool s_synced;

static void on_sync(struct timeval *tv)
{
    if (tv->tv_sec >= TB_MIN_VALID_EPOCH_S) {
        if (!s_synced) {
            ESP_LOGI(TAG, "Jam tersinkron lewat SNTP");
        }
        s_synced = true;
    }
}

void tb_init(const char *ntp_server)
{
    s_boot_id = esp_random();
    esp_sntp_config_t cfg = ESP_NETIF_SNTP_DEFAULT_CONFIG(ntp_server);
    cfg.sync_cb = on_sync;
    esp_netif_sntp_init(&cfg);
}

bool tb_synced(void)
{
    return s_synced;
}

uint32_t tb_boot_id(void)
{
    return s_boot_id;
}

int64_t tb_uptime_ms(void)
{
    return esp_timer_get_time() / 1000;
}

int64_t tb_epoch_ms(void)
{
    if (!s_synced) {
        return -1;
    }
    struct timeval tv;
    gettimeofday(&tv, NULL);
    return (int64_t)tv.tv_sec * 1000 + tv.tv_usec / 1000;
}

ob_stamp_t tb_stamp(void)
{
    return (ob_stamp_t){ .boot_id = s_boot_id, .uptime_ms = tb_uptime_ms(), .epoch_ms = tb_epoch_ms() };
}

bool tb_resolve(const ob_stamp_t *stamp, int64_t *epoch_ms)
{
    if (stamp->epoch_ms >= 0) {
        *epoch_ms = stamp->epoch_ms;
        return true;
    }
    if (stamp->boot_id != s_boot_id || !s_synced) {
        return false;
    }
    *epoch_ms = tb_epoch_ms() - (tb_uptime_ms() - stamp->uptime_ms);
    return true;
}
