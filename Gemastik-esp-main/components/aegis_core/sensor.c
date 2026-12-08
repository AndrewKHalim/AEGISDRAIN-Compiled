#include "aegis_sensor.h"

float ag_echo_to_mm(int64_t pulse_us)
{
    return (float)pulse_us * AG_SOUND_MM_PER_US / 2.0f;
}

bool ag_median(const float *values, const bool *valid, int n, int min_valid, float *out)
{
    float v[8];
    int k = 0;
    for (int i = 0; i < n && i < 8; i++) {
        if (valid[i]) {
            v[k++] = values[i];
        }
    }
    if (k == 0 || k < min_valid) {
        return false;
    }
    for (int i = 1; i < k; i++) { /* sisip: jendelanya kecil */
        float x = v[i];
        int j = i - 1;
        while (j >= 0 && v[j] > x) {
            v[j + 1] = v[j];
            j--;
        }
        v[j + 1] = x;
    }
    *out = (k % 2) ? v[k / 2] : (v[k / 2 - 1] + v[k / 2]) / 2.0f;
    return true;
}

bool ag_level_from_distance(float distance_mm, float sensor_height_mm, float tol_mm, float *level_cm)
{
    if (sensor_height_mm <= 0 || distance_mm < 0) {
        return false;
    }
    float h_mm = sensor_height_mm - distance_mm;
    if (h_mm < -tol_mm) {
        return false;
    }
    *level_cm = (h_mm < 0 ? 0 : h_mm) / 10.0f;
    return true;
}

bool ag_fill_from_distance(float distance_mm, float empty_mm, float full_mm, float *fill_pct)
{
    if (empty_mm <= full_mm || full_mm < 0 || distance_mm < 0) {
        return false;
    }
    float pct = (empty_mm - distance_mm) / (empty_mm - full_mm) * 100.0f;
    *fill_pct = pct < 0 ? 0 : (pct > 100 ? 100 : pct);
    return true;
}
