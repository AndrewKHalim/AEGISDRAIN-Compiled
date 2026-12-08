/*
 * Klien MQTT sesuai kontrak: QoS 1, clean_session=false, LWT retained di aegis/{id}/status,
 * status online saat tersambung, subscribe aegis/{id}/cmd (+ sim/{id}/control bila HAL simulasi).
 * Pesan masuk diteruskan ke antrian FreeRTOS dan diproses loop utama, bukan di task MQTT.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"
#include "settings.h"

#define MQ_IN_MAX 512

typedef enum { MQ_IN_CMD, MQ_IN_SIM } mq_in_kind_t;

typedef struct {
    mq_in_kind_t kind;
    uint16_t len;
    char data[MQ_IN_MAX];
} mq_in_t;

esp_err_t mq_start(const settings_t *s, const char *firmware, bool simulated, QueueHandle_t inbox);
bool mq_connected(void);
/* Publish ke aegis/{id}/{sub}. Mengembalikan msg_id ≥ 0 bila masuk antrean kirim, < 0 bila gagal. */
int mq_publish(const char *sub, const char *payload, bool retain);
/* Byte yang masih menunggu PUBACK di klien (untuk menahan laju pengurasan penyangga). */
int mq_pending_bytes(void);
/* Sebelum restart terencana: umumkan status offline (retained) dan tunggu sampai terkirim, sebab
 * LWT tidak terpicu bila unit sudah tersambung lagi sebelum keepalive broker habis. */
void mq_announce_offline(int timeout_ms);
