/*
 * Penyangga luring — lihat aegis_outbox.h.
 *
 * Format berkas /antrian/q.bin: rangkaian [header 26 byte][JSON]. Posisi baca disimpan terpisah
 * di /antrian/pos agar catatan yang sudah terkirim tidak terkirim ulang setelah reboot (paling
 * banyak OB_SYNC_EVERY catatan terakhir bisa terkirim dua kali bila listrik padam saat menguras).
 *
 * Pembacaan selalu BERURUTAN lewat satu handle yang tetap terbuka. Di SPIFFS setiap fseek memindai
 * tabel lookup seluruh partisi, sehingga seek per catatan membuat pemindaian antrian ribuan catatan
 * berjalan kuadratik (terukur: macet bermenit-menit saat boot dengan antrian ±700 KB).
 */
#include "aegis_outbox.h"

#include <errno.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

#include "esp_log.h"
#include "esp_spiffs.h"

#define OB_BASE "/antrian"
#define OB_FILE OB_BASE "/q.bin"
#define OB_POS OB_BASE "/pos"
#define OB_MAGIC 0xAE61
#define OB_SYNC_EVERY 64
#define OB_MAX_RECORD 1024

static const char *TAG = "antrian";

typedef struct __attribute__((packed)) {
    uint16_t magic;
    uint8_t kind;
    uint8_t reserved;
    uint16_t len;
    uint32_t boot_id;
    int64_t uptime_ms;
    int64_t epoch_ms;
} ob_header_t;

static size_t s_max_bytes;
static uint32_t s_pos;      /* posisi baca dalam q.bin */
static uint32_t s_size;     /* ukuran q.bin */
static size_t s_count;
static uint32_t s_dropped;
static int s_unsynced_pops;
static bool s_ready;
static char s_label[17];

/* Handle baca berurutan; posisinya = s_pos + catatan yang sedang di-cache. */
static FILE *s_rd;
static bool s_cached;
static ob_header_t s_head;
static char s_body[OB_MAX_RECORD + 1];

static void close_reader(void)
{
    if (s_rd) {
        fclose(s_rd);
        s_rd = NULL;
    }
    s_cached = false;
}

static void save_pos(void)
{
    FILE *f = fopen(OB_POS, "wb");
    if (f) {
        fwrite(&s_pos, sizeof(s_pos), 1, f);
        fclose(f);
    }
    s_unsynced_pops = 0;
}

void ob_clear(void)
{
    close_reader();
    unlink(OB_FILE);
    unlink(OB_POS);
    s_pos = 0;
    s_size = 0;
    s_count = 0;
    s_unsynced_pops = 0;
}

/* Baca satu catatan dari posisi handle saat ini. */
static bool read_record(FILE *f, ob_header_t *h, char *body)
{
    return fread(h, sizeof(*h), 1, f) == 1 && h->magic == OB_MAGIC && h->len <= OB_MAX_RECORD &&
           fread(body, 1, h->len, f) == h->len;
}

/* Hitung catatan sah dari posisi baca; berkas rusak (mis. listrik padam saat menulis) dipotong
 * pada catatan sah terakhir. */
static void scan(void)
{
    close_reader();
    s_count = 0;
    struct stat st;
    if (stat(OB_FILE, &st) != 0) {
        s_pos = s_size = 0;
        return;
    }
    uint32_t size = (uint32_t)st.st_size;
    if (s_pos > size) {
        s_pos = 0;
    }
    uint32_t off = s_pos;
    FILE *f = fopen(OB_FILE, "rb");
    if (f) {
        setvbuf(f, NULL, _IOFBF, 4096);
        fseek(f, s_pos, SEEK_SET); /* satu-satunya seek */
        ob_header_t h;
        while (off + sizeof(h) <= size && read_record(f, &h, s_body)) {
            off += sizeof(h) + h.len;
            s_count++;
        }
        fclose(f);
    }
    if (off < size) {
        ESP_LOGW(TAG, "Ekor berkas antrian rusak (%u byte), dipotong", (unsigned)(size - off));
        truncate(OB_FILE, off);
    }
    s_size = off;
    if (s_count == 0) {
        ob_clear();
    }
}

/* Muat catatan terdepan ke cache tanpa seek per catatan. */
static esp_err_t load_front(void)
{
    if (s_cached) {
        return ESP_OK;
    }
    if (s_count == 0) {
        return ESP_ERR_NOT_FOUND;
    }
    for (int attempt = 0; attempt < 2; attempt++) {
        if (!s_rd) {
            s_rd = fopen(OB_FILE, "rb");
            if (!s_rd) {
                ob_clear();
                return ESP_ERR_NOT_FOUND;
            }
            setvbuf(s_rd, NULL, _IOFBF, 4096); /* lebih sedikit panggilan SPIFFS saat membaca berurutan */
            fseek(s_rd, s_pos, SEEK_SET);
        }
        long before = ftell(s_rd);
        if (read_record(s_rd, &s_head, s_body)) {
            s_body[s_head.len] = '\0';
            s_cached = true;
            return ESP_OK;
        }
        /* Akhir berkas menurut handle ini: catatan baru ditambahkan setelah handle dibuka.
         * Buka ulang sekali agar ukuran berkas terbaru terbaca. */
        bool at_eof = feof(s_rd) && before >= 0;
        close_reader();
        if (!at_eof) {
            break;
        }
    }
    ESP_LOGE(TAG, "Catatan antrian tak terbaca pada posisi %u — antrian dikosongkan", (unsigned)s_pos);
    ob_clear();
    return ESP_ERR_INVALID_STATE;
}

esp_err_t ob_init(const char *partition_label, size_t max_bytes)
{
    esp_vfs_spiffs_conf_t conf = {
        .base_path = OB_BASE,
        .partition_label = partition_label,
        .max_files = 4,
        .format_if_mount_failed = true,
    };
    strncpy(s_label, partition_label, sizeof(s_label) - 1);
    esp_err_t err = esp_vfs_spiffs_register(&conf);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "Gagal memasang partisi %s: %s", partition_label, esp_err_to_name(err));
        return err;
    }
    size_t total = 0, used = 0;
    esp_spiffs_info(partition_label, &total, &used);
    /* SPIFFS melambat tajam saat hampir penuh (pengumpulan sampah internal); pakai paling banyak separuh. */
    s_max_bytes = max_bytes < total / 2 ? max_bytes : total / 2;

    s_pos = 0;
    FILE *f = fopen(OB_POS, "rb");
    if (f) {
        if (fread(&s_pos, sizeof(s_pos), 1, f) != 1) {
            s_pos = 0;
        }
        fclose(f);
    }
    scan();
    s_ready = true;
    esp_spiffs_info(partition_label, &total, &used);
    ESP_LOGI(TAG, "Antrian siap: %u catatan tertunda (%u byte), batas %u byte; SPIFFS terpakai %u/%u byte",
             (unsigned)s_count, (unsigned)(s_size - s_pos), (unsigned)s_max_bytes, (unsigned)used, (unsigned)total);
    return ESP_OK;
}

void ob_deinit(void)
{
    if (s_ready) {
        ob_sync();
        close_reader();
        esp_vfs_spiffs_unregister(s_label);
        s_ready = false;
    }
}

esp_err_t ob_push(ob_kind_t kind, const ob_stamp_t *stamp, const char *json, size_t len)
{
    if (!s_ready) {
        return ESP_ERR_INVALID_STATE;
    }
    if (len > OB_MAX_RECORD) {
        return ESP_ERR_INVALID_SIZE;
    }
    if (s_size + sizeof(ob_header_t) + len > s_max_bytes) {
        s_dropped++;
        if (s_dropped == 1 || s_dropped % 100 == 0) {
            ESP_LOGW(TAG, "Antrian penuh — %u catatan baru dibuang sejauh ini", (unsigned)s_dropped);
        }
        return ESP_ERR_NO_MEM;
    }
    ob_header_t h = {
        .magic = OB_MAGIC,
        .kind = (uint8_t)kind,
        .len = (uint16_t)len,
        .boot_id = stamp->boot_id,
        .uptime_ms = stamp->uptime_ms,
        .epoch_ms = stamp->epoch_ms,
    };
    FILE *f = fopen(OB_FILE, "ab");
    bool ok = f && fwrite(&h, sizeof(h), 1, f) == 1 && fwrite(json, 1, len, f) == len;
    int write_errno = errno;
    if (f && fclose(f) != 0) {
        ok = false;
        write_errno = errno;
    }
    if (!ok) {
        size_t total = 0, used = 0;
        esp_spiffs_info(s_label, &total, &used);
        ESP_LOGE(TAG, "Gagal menulis catatan (%s, errno %d); SPIFFS terpakai %u/%u byte", f ? "fwrite" : "fopen",
                 write_errno, (unsigned)used, (unsigned)total);
        scan(); /* buang catatan yang tertulis setengah */
        return ESP_FAIL;
    }
    s_size += sizeof(h) + len;
    s_count++;
    return ESP_OK;
}

esp_err_t ob_peek(ob_kind_t *kind, ob_stamp_t *stamp, char *buf, size_t buflen, size_t *len)
{
    if (!s_ready) {
        return ESP_ERR_NOT_FOUND;
    }
    esp_err_t err = load_front();
    if (err != ESP_OK) {
        return err;
    }
    if (s_head.len >= buflen) {
        return ESP_ERR_INVALID_SIZE;
    }
    memcpy(buf, s_body, s_head.len + 1);
    *kind = (ob_kind_t)s_head.kind;
    *len = s_head.len;
    stamp->boot_id = s_head.boot_id;
    stamp->uptime_ms = s_head.uptime_ms;
    stamp->epoch_ms = s_head.epoch_ms;
    return ESP_OK;
}

esp_err_t ob_pop(void)
{
    if (!s_ready) {
        return ESP_ERR_NOT_FOUND;
    }
    esp_err_t err = load_front();
    if (err != ESP_OK) {
        return err;
    }
    s_pos += sizeof(s_head) + s_head.len;
    s_cached = false; /* handle baca sudah berada di catatan berikutnya */
    s_count--;
    if (s_count == 0 || s_pos >= s_size) {
        ob_clear(); /* terkuras: hapus berkas agar ruang flash kembali */
    } else if (++s_unsynced_pops >= OB_SYNC_EVERY) {
        save_pos();
    }
    return ESP_OK;
}

void ob_sync(void)
{
    if (s_ready && s_count > 0 && s_unsynced_pops > 0) {
        save_pos();
    }
}

size_t ob_count(void)
{
    return s_count;
}

size_t ob_bytes(void)
{
    return s_size > s_pos ? s_size - s_pos : 0;
}

uint32_t ob_dropped(void)
{
    return s_dropped;
}
