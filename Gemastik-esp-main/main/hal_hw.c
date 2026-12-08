/*
 * HAL PERANGKAT NYATA.
 *
 * Sensor (rangkaian tim, pin bawaan di menuconfig "Perangkat keras nyata"):
 *   - 2× JSN-SR04T muka air hulu & hilir: pulsa TRIG 10 µs, lebar pulsa ECHO diukur lewat interupsi
 *     GPIO; dibaca bergantian dengan jeda ≥ HAL_ULTRASONIC_GAP_MS; median 3 bacaan terakhir.
 *     h = tinggi_sensor − jarak (aegis_sensor.h).
 *   - VL53L0X (I2C) kepenuhan kontainer, linear antara jarak saat kosong dan saat penuh.
 *
 * Kalibrasi per unit dibaca dari NVS (namespace "aegis", diisi provisi.py, satuan mm):
 *   us_up_h_mm / us_dn_h_mm   jarak muka sensor ke dasar saluran (hulu / hilir)
 *   fill_empty_mm / fill_full_mm  jarak VL53L0X ke isi kontainer saat kosong / penuh
 * Sebelum dikalibrasi, pembacaan dilaporkan gagal (pengendali masuk fail-safe) dan jarak mentah
 * dicetak berkala ke log serial sebagai bahan kalibrasi — tidak pernah mengirim angka tebakan.
 *
 * Aktuator rake: servo SG90 (servo_rake.c, menuconfig "Servo rake"). Satu siklus = angkat → tahan
 * AEGIS_SERVO_HOLD_MS → turun; bypass = tetap terangkat. SG90 tanpa umpan balik posisi, jadi keadaan
 * rake adalah posisi yang diperintahkan dan macet tidak terdeteksi. Bila servo dimatikan di menuconfig,
 * rake dilaporkan tidak tersedia dan perintah siklus ditolak.
 */
#include "sdkconfig.h"

#if !CONFIG_AEGIS_HAL_SIMULASI

#include <string.h>

#include "aegis_sensor.h"
#include "driver/gpio.h"
#include "driver/i2c_master.h"
#include "esp_log.h"
#include "esp_rom_sys.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "freertos/task.h"
#include "hal.h"
#include "nvs.h"
#include "servo_rake.h"
#include "vl53l0x.h"

static const char *TAG = "hal_hw";

#define WINDOW 3               /* median bacaan ultrasonik terakhir */
#define VL_RETRY_US 5000000LL  /* jeda percobaan ulang inisialisasi VL53L0X */
#define VL_REINIT_AFTER 3      /* gagal berturut-turut sebelum VL53L0X diinisialisasi ulang */

typedef struct {
    const char *name;
    gpio_num_t trig, echo;
    volatile int64_t t_rise, t_fall;
    SemaphoreHandle_t done;
    float window[WINDOW];
    bool valid[WINDOW];
    int next;
    float last_mm;              /* bacaan mentah terakhir (−1 = gagal), untuk log kalibrasi */
} us_sensor_t;

static us_sensor_t s_up = { .name = "hulu", .trig = CONFIG_AEGIS_HW_US_UP_TRIG, .echo = CONFIG_AEGIS_HW_US_UP_ECHO };
static us_sensor_t s_dn = { .name = "hilir", .trig = CONFIG_AEGIS_HW_US_DN_TRIG, .echo = CONFIG_AEGIS_HW_US_DN_ECHO };

static i2c_master_bus_handle_t s_bus;
static vl53l0x_handle_t s_vl;
static bool s_vl_ready;
static int64_t s_vl_next_try;
static float s_vl_last_mm = -1;
static uint8_t s_vl_last_status;
static int s_vl_fail_streak;

static struct {
    int32_t up_h_mm, dn_h_mm, empty_mm, full_mm;
} s_cal;

static int64_t s_next_raw_log;

static bool s_bypass;
static bool s_cycle;
static int64_t s_cycle_start_us;
static ag_rake_t s_rake = AG_RAKE_IDLE;

static void IRAM_ATTR echo_isr(void *arg)
{
    us_sensor_t *s = arg;
    int64_t now = esp_timer_get_time();
    if (gpio_get_level(s->echo)) {
        s->t_rise = now;
    } else if (s->t_rise) {
        s->t_fall = now;
        BaseType_t woken = pdFALSE;
        xSemaphoreGiveFromISR(s->done, &woken);
        if (woken) {
            portYIELD_FROM_ISR();
        }
    }
}

static esp_err_t us_init(us_sensor_t *s)
{
    s->done = xSemaphoreCreateBinary();
    if (!s->done) {
        return ESP_ERR_NO_MEM;
    }
    gpio_config_t trig = { .pin_bit_mask = 1ULL << s->trig, .mode = GPIO_MODE_OUTPUT };
    /* pull-down: ECHO yang belum tersambung tidak mengambang dan memicu interupsi palsu */
    gpio_config_t echo = { .pin_bit_mask = 1ULL << s->echo, .mode = GPIO_MODE_INPUT,
                           .pull_down_en = GPIO_PULLDOWN_ENABLE, .intr_type = GPIO_INTR_ANYEDGE };
    esp_err_t err = gpio_config(&trig);
    if (err == ESP_OK) {
        err = gpio_config(&echo);
    }
    if (err == ESP_OK) {
        gpio_set_level(s->trig, 0);
        err = gpio_isr_handler_add(s->echo, echo_isr, s);
    }
    return err;
}

/* Satu pengukuran; mengembalikan jarak mm atau −1 bila tidak ada pantulan dalam batas waktu. */
static float us_measure(us_sensor_t *s)
{
    s->t_rise = 0;
    s->t_fall = 0;
    xSemaphoreTake(s->done, 0);
    gpio_set_level(s->trig, 0);
    esp_rom_delay_us(2);
    gpio_set_level(s->trig, 1);
    esp_rom_delay_us(10);
    gpio_set_level(s->trig, 0);
    if (xSemaphoreTake(s->done, pdMS_TO_TICKS(CONFIG_AEGIS_HW_US_TIMEOUT_US / 1000 + 10)) != pdTRUE) {
        return -1;
    }
    int64_t pulse = s->t_fall - s->t_rise;
    if (pulse <= 0 || pulse > CONFIG_AEGIS_HW_US_TIMEOUT_US) {
        return -1;
    }
    return ag_echo_to_mm(pulse);
}

static void us_push(us_sensor_t *s, float mm)
{
    s->last_mm = mm;
    s->window[s->next] = mm;
    s->valid[s->next] = mm >= 0;
    s->next = (s->next + 1) % WINDOW;
}

static void load_calibration(void)
{
    nvs_handle_t h;
    if (nvs_open("aegis", NVS_READONLY, &h) == ESP_OK) {
        nvs_get_i32(h, "us_up_h_mm", &s_cal.up_h_mm);
        nvs_get_i32(h, "us_dn_h_mm", &s_cal.dn_h_mm);
        nvs_get_i32(h, "fill_empty_mm", &s_cal.empty_mm);
        nvs_get_i32(h, "fill_full_mm", &s_cal.full_mm);
        nvs_close(h);
    }
    ESP_LOGI(TAG, "Kalibrasi: tinggi sensor hulu %ld mm, hilir %ld mm; ToF kosong %ld mm, penuh %ld mm",
             (long)s_cal.up_h_mm, (long)s_cal.dn_h_mm, (long)s_cal.empty_mm, (long)s_cal.full_mm);
    if (s_cal.up_h_mm <= 0 || s_cal.dn_h_mm <= 0) {
        ESP_LOGW(TAG, "Sensor muka air belum dikalibrasi (us_up_h_mm/us_dn_h_mm) — pembacaan dilaporkan gagal");
    }
    if (s_cal.empty_mm <= s_cal.full_mm) {
        ESP_LOGW(TAG, "Kepenuhan kontainer belum dikalibrasi (fill_empty_mm > fill_full_mm) — pembacaan dilaporkan gagal");
    }
}

static void vl_try_init(void)
{
    int64_t now = esp_timer_get_time();
    if (s_vl_ready || now < s_vl_next_try) {
        return;
    }
    s_vl_next_try = now + VL_RETRY_US;
    esp_err_t err = ESP_OK;
    if (!s_vl) {
        err = vl53l0x_create(&s_vl, s_bus);
    }
    vl53l0x_ref_spad_calibration_t spad;
    vl53l0x_ref_calibration_t ref;
    if (err == ESP_OK) {
        err = vl53l0x_init(s_vl);
    }
    if (err == ESP_OK) {
        err = vl53l0x_perform_ref_spad_management(s_vl, &spad);
    }
    if (err == ESP_OK) {
        err = vl53l0x_perform_ref_calibration(s_vl, &ref);
    }
    s_vl_ready = err == ESP_OK;
    if (s_vl_ready) {
        ESP_LOGI(TAG, "VL53L0X siap (SPAD %lu%s)", (unsigned long)spad.count, spad.is_aperture ? " aperture" : "");
    } else {
        ESP_LOGW(TAG, "VL53L0X belum merespons (%s) — periksa kabel I2C; dicoba lagi", esp_err_to_name(err));
    }
}

esp_err_t aegis_hal_init(void)
{
    load_calibration();

    esp_err_t err = gpio_install_isr_service(0);
    if (err != ESP_OK && err != ESP_ERR_INVALID_STATE) { /* INVALID_STATE: layanan sudah terpasang */
        ESP_LOGE(TAG, "Layanan interupsi GPIO gagal: %s", esp_err_to_name(err));
        return err;
    }
    esp_err_t us = us_init(&s_up);
    if (us == ESP_OK) {
        us = us_init(&s_dn);
    }
    if (us != ESP_OK) {
        ESP_LOGE(TAG, "Inisialisasi pin ultrasonik gagal: %s", esp_err_to_name(us));
    }

    i2c_master_bus_config_t bus = {
        .clk_source = I2C_CLK_SRC_DEFAULT,
        .i2c_port = I2C_NUM_0,
        .sda_io_num = CONFIG_AEGIS_HW_I2C_SDA,
        .scl_io_num = CONFIG_AEGIS_HW_I2C_SCL,
        .glitch_ignore_cnt = 7,
        .flags.enable_internal_pullup = true,
    };
    err = i2c_new_master_bus(&bus, &s_bus);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Bus I2C gagal: %s", esp_err_to_name(err));
    } else {
        vl_try_init();
    }
    servo_rake_init();
    ESP_LOGI(TAG, "JSN-SR04T hulu TRIG %d/ECHO %d, hilir TRIG %d/ECHO %d; VL53L0X SDA %d/SCL %d",
             s_up.trig, s_up.echo, s_dn.trig, s_dn.echo, CONFIG_AEGIS_HW_I2C_SDA, CONFIG_AEGIS_HW_I2C_SCL);
    return us != ESP_OK ? us : err;
}

bool aegis_hal_is_simulated(void)
{
    return false;
}

void aegis_hal_step(float dt_s)
{
    (void)dt_s;
#if CONFIG_AEGIS_SERVO_RAKE
    if (s_bypass || !s_cycle) {
        return;
    }
    int64_t ms = (esp_timer_get_time() - s_cycle_start_us) / 1000;
    if (ms < CONFIG_AEGIS_SERVO_MOVE_MS + CONFIG_AEGIS_SERVO_HOLD_MS) {
        s_rake = AG_RAKE_LIFTING;
    } else if (ms < 2 * CONFIG_AEGIS_SERVO_MOVE_MS + CONFIG_AEGIS_SERVO_HOLD_MS) {
        s_rake = AG_RAKE_LOWERING;
    } else {
        s_rake = AG_RAKE_IDLE;
        s_cycle = false;
    }
    servo_rake_follow(s_rake);
#endif
}

static void raw_log(void)
{
    if (CONFIG_AEGIS_HW_RAW_LOG_S <= 0) {
        return;
    }
    int64_t now = esp_timer_get_time();
    if (now < s_next_raw_log) {
        return;
    }
    s_next_raw_log = now + CONFIG_AEGIS_HW_RAW_LOG_S * 1000000LL;
    ESP_LOGI(TAG, "Jarak mentah: hulu %.0f mm, hilir %.0f mm, ToF %.0f mm (status %u) [-1 = gagal]",
             s_up.last_mm, s_dn.last_mm, s_vl_last_mm, s_vl_last_status);
}

esp_err_t aegis_hal_read_levels(float *h_upstream_cm, float *h_downstream_cm)
{
    if (!s_up.done || !s_dn.done) {
        return ESP_ERR_INVALID_STATE;
    }
    us_push(&s_up, us_measure(&s_up));
    vTaskDelay(pdMS_TO_TICKS(HAL_ULTRASONIC_GAP_MS));
    us_push(&s_dn, us_measure(&s_dn));

    float d_up, d_dn;
    if (!ag_median(s_up.window, s_up.valid, WINDOW, 2, &d_up) ||
        !ag_median(s_dn.window, s_dn.valid, WINDOW, 2, &d_dn)) {
        return ESP_ERR_TIMEOUT;
    }
    float tol = CONFIG_AEGIS_HW_LEVEL_TOL_MM;
    if (!ag_level_from_distance(d_up, s_cal.up_h_mm, tol, h_upstream_cm) ||
        !ag_level_from_distance(d_dn, s_cal.dn_h_mm, tol, h_downstream_cm)) {
        return ESP_ERR_INVALID_STATE;
    }
    return ESP_OK;
}

static esp_err_t read_fill(float *fill_pct);

esp_err_t aegis_hal_read_fill(float *fill_pct)
{
    esp_err_t err = read_fill(fill_pct);
    raw_log(); /* sesudah kedua jenis sensor dibaca pada putaran ini */
    return err;
}

static esp_err_t read_fill(float *fill_pct)
{
    if (!s_bus) {
        return ESP_ERR_INVALID_STATE;
    }
    vl_try_init();
    if (!s_vl_ready) {
        s_vl_last_mm = -1;
        return ESP_ERR_INVALID_STATE;
    }
    vl53l0x_data_t d;
    esp_err_t err = vl53l0x_single_measure(s_vl, &d);
    if (err != ESP_OK) {
        s_vl_last_mm = -1;
        if (++s_vl_fail_streak >= VL_REINIT_AFTER) { /* gagal sesaat (mis. range error) tidak perlu inisialisasi ulang */
            s_vl_ready = false;
            s_vl_fail_streak = 0;
            ESP_LOGW(TAG, "VL53L0X gagal %d kali berturut-turut — diinisialisasi ulang", VL_REINIT_AFTER);
        }
        return err;
    }
    s_vl_fail_streak = 0;
    s_vl_last_status = d.range_status;
    s_vl_last_mm = d.valid ? d.distance_mm : -1;
    if (!d.valid) {
        return ESP_ERR_INVALID_RESPONSE;
    }
    return ag_fill_from_distance(d.distance_mm, s_cal.empty_mm, s_cal.full_mm, fill_pct) ? ESP_OK
                                                                                         : ESP_ERR_INVALID_STATE;
}

bool aegis_hal_rake_available(void)
{
    return servo_rake_ready();
}

esp_err_t aegis_hal_rake_start_cycle(void)
{
    if (!servo_rake_ready()) {
        return ESP_ERR_NOT_SUPPORTED;
    }
    if (s_bypass || s_cycle) {
        return ESP_ERR_INVALID_STATE;
    }
    s_cycle = true;
    s_cycle_start_us = esp_timer_get_time();
    s_rake = AG_RAKE_LIFTING;
    servo_rake_follow(s_rake);
    return ESP_OK;
}

esp_err_t aegis_hal_rake_set_bypass(bool enable)
{
    if (!servo_rake_ready()) {
        return ESP_ERR_NOT_SUPPORTED;
    }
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
    /* tanpa servo: jangan dilaporkan "idle" seolah aktuator ada */
    return servo_rake_ready() ? s_rake : AG_RAKE_FAULT;
}

bool aegis_hal_rake_busy(void)
{
    return s_cycle;
}

esp_err_t aegis_hal_sim_action(const char *action, const char *arg)
{
    (void)action;
    (void)arg;
    return ESP_ERR_NOT_SUPPORTED;
}

#endif /* !CONFIG_AEGIS_HAL_SIMULASI */
