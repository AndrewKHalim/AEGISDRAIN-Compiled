/*
 * HAL SIMULASI — sensor & aktuator virtual untuk menguji firmware di papan tanpa sensor terpasang.
 * Fisikanya sama dengan simulator/sim_core.py (DeviceModel). SELURUH PEMBACAAN DI SINI ADALAH
 * SIMULASI, bukan pengukuran nyata; status & telemetri unit ini ditandai `simulated: true`.
 */
#include "sdkconfig.h"

#if CONFIG_AEGIS_HAL_SIMULASI

#include <math.h>
#include <string.h>

#include "esp_log.h"
#include "esp_random.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "hal.h"
#include "servo_rake.h"

static const char *TAG = "hal_sim";

#if CONFIG_AEGIS_SERVO_RAKE
/* Servo sungguhan: siklus virtual mengikuti waktu gerak servo (tempuh + tahan + tempuh). */
#define SIM_CYCLE_DURATION_S ((2 * CONFIG_AEGIS_SERVO_MOVE_MS + CONFIG_AEGIS_SERVO_HOLD_MS) / 1000.0f)
#define SIM_LIFT_PHASE_S ((CONFIG_AEGIS_SERVO_MOVE_MS + CONFIG_AEGIS_SERVO_HOLD_MS) / 1000.0f)
#else
#define SIM_CYCLE_DURATION_S 15.0f   /* lama satu siklus rake virtual (sama dengan simulator) */
#define SIM_LIFT_PHASE_S (SIM_CYCLE_DURATION_S / 2)
#endif
#define SIM_CYCLE_SUCCESS 0.88f      /* peluang siklus mengangkat sebagian besar sampah */
/* Skala keluaran muka air (menuconfig): model 1:10 di U-ditch 6 cm memakai 15 %. */
#define SIM_SCALE (CONFIG_AEGIS_SIM_SKALA_PERSEN / 100.0f)
#define SIM_WALL_CM (CONFIG_AEGIS_SIM_TINGGI_SALURAN_MM / 10.0f)
#define SIM_CAPACITY 15.0f           /* kapasitas kontainer virtual, dalam satuan sampah simulasi */

static float s_rain;
static float s_h_down;
static float s_debris;    /* sampah tertahan di rake (satuan simulasi) */
static float s_influx;    /* laju sampah masuk per detik */
static float s_fill;      /* isi kontainer (satuan simulasi) */
static float s_noise;
static bool s_normal_scenario = true;
static bool s_bypass;
static bool s_cycle;
static float s_cycle_elapsed;
static ag_rake_t s_rake = AG_RAKE_IDLE;

static float frand(void)
{
    return (float)(esp_random() >> 8) / 16777216.0f; /* [0, 1) */
}

static float uniform(float a, float b)
{
    return a + (b - a) * frand();
}

static float gauss(float mu, float sigma)
{
    float u1 = frand();
    float u2 = frand();
    if (u1 < 1e-7f) {
        u1 = 1e-7f;
    }
    return mu + sigma * sqrtf(-2.0f * logf(u1)) * cosf(2.0f * (float)M_PI * u2);
}

static float delta_h(void)
{
    /* Jeruji bersih menimbulkan kehilangan tinggi tekan kecil (~0,5 cm). */
    float flow = 0.7f + 0.6f * s_rain;
    float dh = 0.5f + 1.1f * s_debris * flow + s_noise;
    return dh > 0.1f ? dh : 0.1f;
}

esp_err_t aegis_hal_init(void)
{
    s_h_down = uniform(8.0f, 12.0f);
    s_debris = uniform(0.0f, 0.3f);
    s_fill = uniform(0.0f, 3.0f);
    ESP_LOGW(TAG, "HAL SIMULASI aktif — semua pembacaan sensor adalah data simulasi");
    if (servo_rake_init() == ESP_OK) {
        ESP_LOGW(TAG, "Servo rake sungguhan mengikuti rake virtual (sensor tetap simulasi)");
    }
    return ESP_OK;
}

bool aegis_hal_is_simulated(void)
{
    return true;
}

void aegis_hal_step(float dt)
{
    if (s_rain > 0) {
        s_rain = fmaxf(0.0f, s_rain - uniform(0.0005f, 0.002f) * dt);
    } else if (s_normal_scenario && frand() < 0.0008f * dt) {
        s_rain = uniform(0.4f, 1.0f);
    }
    float target_down = 9.0f + s_rain * 14.0f;
    s_h_down += (target_down - s_h_down) * fminf(1.0f, 0.03f * dt) + gauss(0, 0.05f);
    s_noise = gauss(0, 0.06f);

    /* Sampah masuk; saat bypass rake terangkat penuh sehingga sampah ikut aliran. */
    if (!s_bypass) {
        s_debris += s_influx * dt;
    } else {
        s_debris *= expf(-dt / 8.0f);
    }
    s_influx *= expf(-dt / 240.0f);
    if (s_normal_scenario && s_influx < 0.005f && s_debris < 0.8f && frand() < 0.002f * dt * (1 + 3 * s_rain)) {
        s_influx = uniform(0.01f, 0.05f) * (1 + s_rain); /* sampah mulai berdatangan */
    }

    if (s_bypass) {
        s_rake = AG_RAKE_BYPASS;
    } else if (s_cycle) {
        s_cycle_elapsed += dt;
        s_rake = s_cycle_elapsed < SIM_LIFT_PHASE_S ? AG_RAKE_LIFTING : AG_RAKE_LOWERING;
        if (s_cycle_elapsed >= SIM_CYCLE_DURATION_S) {
            bool success = frand() < SIM_CYCLE_SUCCESS;
            float picked = s_debris * (success ? uniform(0.85f, 0.95f) : uniform(0.1f, 0.25f));
            s_debris -= picked;
            s_fill += picked;
            s_cycle = false;
            s_rake = AG_RAKE_IDLE;
        }
    } else {
        s_rake = AG_RAKE_IDLE;
    }
    servo_rake_follow(s_rake);
}

esp_err_t aegis_hal_read_levels(float *h_upstream_cm, float *h_downstream_cm)
{
    /* Pada perangkat nyata: picu sensor hulu, tunggu ≥ 60 ms, lalu sensor hilir. Jedanya
     * dipertahankan di simulasi agar pewaktuan loop sama dengan perangkat nyata. */
    float up = (s_h_down + delta_h()) * SIM_SCALE;
    float down = s_h_down * SIM_SCALE;
    if (SIM_WALL_CM > 0) { /* air tidak bisa lebih tinggi dari dinding saluran */
        up = fminf(up, SIM_WALL_CM);
        down = fminf(down, SIM_WALL_CM);
    }
    *h_upstream_cm = up;
    vTaskDelay(pdMS_TO_TICKS(HAL_ULTRASONIC_GAP_MS + 10));
    *h_downstream_cm = down;
    return ESP_OK;
}

esp_err_t aegis_hal_read_fill(float *fill_pct)
{
    float pct = s_fill / SIM_CAPACITY * 100.0f;
    *fill_pct = pct > 100.0f ? 100.0f : pct;
    return ESP_OK;
}

bool aegis_hal_rake_available(void)
{
    return true;
}

esp_err_t aegis_hal_rake_start_cycle(void)
{
    if (s_bypass || s_cycle) {
        return ESP_ERR_INVALID_STATE;
    }
    s_cycle = true;
    s_cycle_elapsed = 0;
    s_rake = AG_RAKE_LIFTING;
    servo_rake_follow(s_rake);
    return ESP_OK;
}

esp_err_t aegis_hal_rake_set_bypass(bool enable)
{
    s_bypass = enable;
    if (enable) {
        s_cycle = false; /* bypass membatalkan siklus yang sedang berjalan */
    }
    s_rake = enable ? AG_RAKE_BYPASS : AG_RAKE_IDLE;
    servo_rake_follow(s_rake);
    return ESP_OK;
}

ag_rake_t aegis_hal_rake_state(void)
{
    return s_rake;
}

bool aegis_hal_rake_busy(void)
{
    return s_cycle;
}

esp_err_t aegis_hal_sim_action(const char *action, const char *arg)
{
    if (strcmp(action, "empty_container") == 0) {
        s_fill = 0;
    } else if (strcmp(action, "scenario") == 0 && arg) {
        /* Sama dengan skenario uji simulator (Timeline T R72). */
        s_normal_scenario = strcmp(arg, "normal") == 0;
        if (strcmp(arg, "normal") == 0) {
            s_influx = 0;
            s_rain = 0;
        } else if (strcmp(arg, "akumulasi") == 0) {
            s_influx = 0.012f;
        } else if (strcmp(arg, "sumbat") == 0) {
            s_rain = 0.6f;
            s_influx = 0.12f;
        } else if (strcmp(arg, "bypass") == 0) {
            s_rain = 1.0f;
            s_influx = 0.45f;
        } else if (strcmp(arg, "penuh") == 0) {
            s_fill = SIM_CAPACITY * 0.8f;
            s_influx = 0.12f;
        } else {
            return ESP_ERR_INVALID_ARG;
        }
    } else {
        return ESP_ERR_INVALID_ARG;
    }
    ESP_LOGI(TAG, "Aksi simulasi: %s %s", action, arg ? arg : "");
    return ESP_OK;
}

#endif /* CONFIG_AEGIS_HAL_SIMULASI */
