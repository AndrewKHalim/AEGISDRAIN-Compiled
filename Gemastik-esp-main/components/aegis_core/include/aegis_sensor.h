/*
 * Perhitungan sensor tanpa ketergantungan perangkat keras (dipakai hal_hw.c, diuji di test_app):
 * jarak pantulan ultrasonik, median jendela kecil, jarak → muka air, jarak ToF → kepenuhan kontainer.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

/* Kecepatan suara pada ±20 °C, mm per µs. Tanpa kompensasi suhu. */
#define AG_SOUND_MM_PER_US 0.343f

/* Jarak (mm) dari lebar pulsa ECHO (µs) pulang-pergi. */
float ag_echo_to_mm(int64_t pulse_us);

/* Median dari n nilai (n ≤ 8) yang valid; mengembalikan false bila valid < min_valid. */
bool ag_median(const float *values, const bool *valid, int n, int min_valid, float *out);

/* Muka air (cm dari dasar) = tinggi sensor − jarak. Jarak yang melebihi tinggi sensor sampai
 * tol_mm dibaca 0 (derau saat kering); lebih dari itu, atau sensor belum dikalibrasi
 * (sensor_height_mm ≤ 0), mengembalikan false. */
bool ag_level_from_distance(float distance_mm, float sensor_height_mm, float tol_mm, float *level_cm);

/* Kepenuhan kontainer 0–100 % dari jarak ToF, linear antara jarak saat kosong dan saat penuh
 * (hasil kalibrasi). false bila kalibrasi tidak sah (kosong harus lebih jauh daripada penuh). */
bool ag_fill_from_distance(float distance_mm, float empty_mm, float full_mm, float *fill_pct);
