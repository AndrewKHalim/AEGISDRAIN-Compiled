/*
 * Pelari uji. Menunggu beberapa detik agar pembaca serial sempat tersambung setelah reset,
 * lalu mencetak "SELESAI" sebagai penanda akhir bagi tools/baca_serial.py.
 */
#include <stdio.h>

#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "unity.h"

void run_control_tests(void);
void run_message_tests(void);
void run_outbox_tests(void);
void run_sensor_tests(void);

void setUp(void) {}
void tearDown(void) {}

void app_main(void)
{
    for (int i = 5; i > 0; i--) {
        printf("Mulai uji dalam %d detik...\n", i);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
    UNITY_BEGIN();
    run_control_tests();
    run_message_tests();
    run_outbox_tests();
    run_sensor_tests();
    int failures = UNITY_END();
    printf("HASIL uji=%d gagal=%d\n", Unity.NumberOfTests, failures);
    printf("SELESAI\n");
    for (;;) {
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}
