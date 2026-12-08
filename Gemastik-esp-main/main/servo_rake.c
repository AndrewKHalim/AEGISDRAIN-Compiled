#include "servo_rake.h"

#include "driver/ledc.h"
#include "esp_log.h"
#include "sdkconfig.h"

static const char *TAG = "servo";

#if CONFIG_AEGIS_SERVO_RAKE

#define SERVO_FREQ_HZ 50
#define SERVO_PERIOD_US 20000
#define SERVO_RES LEDC_TIMER_14_BIT
#define SERVO_MODE LEDC_LOW_SPEED_MODE
#define SERVO_CH LEDC_CHANNEL_0

static bool s_ready;
static float s_angle = -1;

esp_err_t servo_rake_init(void)
{
    ledc_timer_config_t timer = {
        .speed_mode = SERVO_MODE,
        .duty_resolution = SERVO_RES,
        .timer_num = LEDC_TIMER_0,
        .freq_hz = SERVO_FREQ_HZ,
        .clk_cfg = LEDC_AUTO_CLK,
    };
    esp_err_t err = ledc_timer_config(&timer);
    if (err == ESP_OK) {
        ledc_channel_config_t ch = {
            .gpio_num = CONFIG_AEGIS_SERVO_GPIO,
            .speed_mode = SERVO_MODE,
            .channel = SERVO_CH,
            .timer_sel = LEDC_TIMER_0,
            .duty = 0,
        };
        err = ledc_channel_config(&ch);
    }
    s_ready = err == ESP_OK;
    if (s_ready) {
        ESP_LOGI(TAG, "Servo rake di GPIO %d (pulsa %d–%d µs, diam %d°, angkat %d°)", CONFIG_AEGIS_SERVO_GPIO,
                 CONFIG_AEGIS_SERVO_MIN_US, CONFIG_AEGIS_SERVO_MAX_US, CONFIG_AEGIS_SERVO_ANGLE_DIAM,
                 CONFIG_AEGIS_SERVO_ANGLE_ANGKAT);
        servo_rake_set_angle(CONFIG_AEGIS_SERVO_ANGLE_DIAM);
    } else {
        ESP_LOGE(TAG, "Servo rake gagal diinisialisasi: %s", esp_err_to_name(err));
    }
    return err;
}

bool servo_rake_ready(void)
{
    return s_ready;
}

void servo_rake_set_angle(float deg)
{
    if (!s_ready) {
        return;
    }
    deg = deg < 0 ? 0 : (deg > 180 ? 180 : deg);
    if (deg == s_angle) {
        return;
    }
    float pulse_us = CONFIG_AEGIS_SERVO_MIN_US + (CONFIG_AEGIS_SERVO_MAX_US - CONFIG_AEGIS_SERVO_MIN_US) * deg / 180.0f;
    uint32_t duty = (uint32_t)(pulse_us / SERVO_PERIOD_US * ((1 << SERVO_RES) - 1));
    ledc_set_duty(SERVO_MODE, SERVO_CH, duty);
    ledc_update_duty(SERVO_MODE, SERVO_CH);
    s_angle = deg;
    ESP_LOGI(TAG, "Servo rake → %.0f°", deg);
}

void servo_rake_follow(ag_rake_t state)
{
    bool up = state == AG_RAKE_LIFTING || state == AG_RAKE_BYPASS;
    servo_rake_set_angle(up ? CONFIG_AEGIS_SERVO_ANGLE_ANGKAT : CONFIG_AEGIS_SERVO_ANGLE_DIAM);
}

#else /* servo tidak diaktifkan */

esp_err_t servo_rake_init(void)
{
    return ESP_ERR_NOT_SUPPORTED;
}

bool servo_rake_ready(void)
{
    return false;
}

void servo_rake_set_angle(float deg)
{
    (void)deg;
}

void servo_rake_follow(ag_rake_t state)
{
    (void)state;
    (void)TAG;
}

#endif
