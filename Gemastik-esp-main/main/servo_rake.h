/*
 * Servo rake (SG90, posisi 0–180°) lewat PWM LEDC 50 Hz. Dipakai HAL nyata dan HAL simulasi: pada HAL
 * simulasi servo mengikuti keadaan rake virtual, sehingga model rake bergerak sungguhan saat demo walau
 * sensornya simulasi. SG90 tidak punya umpan balik posisi — keadaan yang dilaporkan adalah posisi yang
 * diperintahkan, bukan posisi terukur.
 */
#pragma once

#include <stdbool.h>

#include "aegis_control.h"
#include "esp_err.h"

esp_err_t servo_rake_init(void);
/* true bila servo diaktifkan di menuconfig (AEGIS_SERVO_RAKE) dan berhasil diinisialisasi. */
bool servo_rake_ready(void);
void servo_rake_set_angle(float deg);
/* Arahkan servo sesuai keadaan rake: diangkat (siklus naik / bypass) atau diam (turun / siaga). */
void servo_rake_follow(ag_rake_t state);
