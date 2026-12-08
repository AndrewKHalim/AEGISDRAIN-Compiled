/*
 * Waktu: uptime monotonik untuk logika kendali, jam dinding UTC (SNTP) untuk `ts` kontrak.
 */
#pragma once

#include <stdbool.h>
#include <stdint.h>

#include "aegis_outbox.h"

void tb_init(const char *ntp_server);
bool tb_synced(void);
uint32_t tb_boot_id(void);
int64_t tb_uptime_ms(void);
/* Milidetik epoch UTC, atau -1 bila jam belum tersinkron. */
int64_t tb_epoch_ms(void);
/* Stempel untuk pesan yang dibuat sekarang. */
ob_stamp_t tb_stamp(void);
/* Waktu asli sebuah stempel. Pesan yang dibuat sebelum sinkron hanya bisa dipulihkan bila masih
 * di sesi nyala yang sama (selisih uptime diketahui); selain itu false. */
bool tb_resolve(const ob_stamp_t *stamp, int64_t *epoch_ms);
