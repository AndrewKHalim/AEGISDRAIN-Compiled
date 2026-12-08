// Uji klasifikator ESP-DL di ESP32-S3: kecocokan hasil dengan PC (model->test()),
// waktu inferensi satu & dua inti, dan pemakaian memori tiap model .espdl.
// Model arsitektur rujukan (kepala belum terlatih) — mengukur kecepatan & memori, bukan akurasi.

#include <algorithm>
#include <cinttypes>
#include <cstdio>

#include "dl_model_base.hpp"
#include "esp_heap_caps.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

// Label partisi (partitions.csv). mnv3s_i8 terakhir: pada uji 24 Okt 2026 model ini crash
// (LoadProhibited di kernel konv 1×1 INT8) sehingga papan reboot sebelum model lain sempat diukur.
static const char *MODELS[] = {"mnv2_i8", "mnv2_i16", "mnv3s_i16", "mnv3s_i8"};
static constexpr int WARMUP = 2;
static constexpr int RUNS = 20;
static constexpr int START_DELAY_S = 8;  // waktu bagi pembaca serial tersambung setelah reset

static size_t free_internal() { return heap_caps_get_free_size(MALLOC_CAP_INTERNAL | MALLOC_CAP_8BIT); }
static size_t free_psram() { return heap_caps_get_free_size(MALLOC_CAP_SPIRAM); }

struct Timing {
    double mean_ms, min_ms, max_ms;
};

static Timing time_runs(dl::Model *model, dl::runtime_mode_t mode)
{
    for (int i = 0; i < WARMUP; i++) {
        model->run(mode);
        vTaskDelay(1);
    }
    int64_t total = 0, lo = INT64_MAX, hi = 0;
    for (int i = 0; i < RUNS; i++) {
        int64_t t0 = esp_timer_get_time();
        model->run(mode);
        int64_t d = esp_timer_get_time() - t0;
        total += d;
        lo = std::min(lo, d);
        hi = std::max(hi, d);
        vTaskDelay(1);  // beri giliran idle task agar watchdog tidak terpicu
    }
    return {total / 1000.0 / RUNS, lo / 1000.0, hi / 1000.0};
}

static void bench(const char *label)
{
    printf("\n===== %s =====\n", label);
    size_t int0 = free_internal(), ps0 = free_psram();
    int64_t t0 = esp_timer_get_time();
    dl::Model *model = new dl::Model(label, fbs::MODEL_LOCATION_IN_FLASH_PARTITION);
    double load_ms = (esp_timer_get_time() - t0) / 1000.0;

    // Menjalankan masukan uji yang ditanam esp-ppq dan membandingkan keluarannya dengan hasil di PC
    esp_err_t test = model->test();
    model->profile_memory();

    Timing single = time_runs(model, dl::RUNTIME_MODE_SINGLE_CORE);
    Timing multi = time_runs(model, dl::RUNTIME_MODE_MULTI_CORE);
    size_t int1 = free_internal(), ps1 = free_psram();
    delete model;
    size_t int2 = free_internal(), ps2 = free_psram();

    printf("HASIL model=%s test=%s muat_ms=%.1f satu_inti_rata_ms=%.2f satu_inti_min_ms=%.2f satu_inti_maks_ms=%.2f "
           "dua_inti_rata_ms=%.2f internal_terpakai_kb=%.1f psram_terpakai_kb=%.1f sisa_bocor_internal_b=%d "
           "sisa_bocor_psram_b=%d\n",
           label, test == ESP_OK ? "COCOK" : esp_err_to_name(test), load_ms, single.mean_ms, single.min_ms,
           single.max_ms, multi.mean_ms, (int0 - int1) / 1024.0, (ps0 - ps1) / 1024.0, (int)(int0 - int2),
           (int)(ps0 - ps2));
}

extern "C" void app_main(void)
{
    for (int i = START_DELAY_S; i > 0; i--) {
        printf("Mulai uji dalam %d detik...\n", i);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    printf("INFO psram_total_kb=%u internal_bebas_kb=%u psram_bebas_kb=%u runs=%d\n",
           (unsigned)(heap_caps_get_total_size(MALLOC_CAP_SPIRAM) / 1024), (unsigned)(free_internal() / 1024),
           (unsigned)(free_psram() / 1024), RUNS);
    for (const char *label : MODELS) {
        bench(label);
    }
    printf("SELESAI\n");
    while (true) {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
