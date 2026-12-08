#include "mqtt_link.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "aegis_messages.h"
#include "esp_log.h"
#include "freertos/task.h"
#include "mqtt_client.h"
#include "timebase.h"

static const char *TAG = "mqtt";

static esp_mqtt_client_handle_t s_client;
static volatile bool s_connected;
static QueueHandle_t s_inbox;
static bool s_simulated;
static char s_device_id[17];
static char s_firmware[32];
static char s_client_id[32];
static char s_topic_status[48];
static char s_topic_cmd[48];
static char s_topic_sim[48];

static void publish_online(void)
{
    cJSON *o = ag_msg_status_online(s_firmware, s_simulated);
    int64_t now = tb_epoch_ms();
    if (now >= 0) {
        ag_msg_set_ts(o, now);
    }
    char *txt = cJSON_PrintUnformatted(o);
    esp_mqtt_client_publish(s_client, s_topic_status, txt, 0, 1, 1);
    free(txt);
    cJSON_Delete(o);
}

static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    esp_mqtt_event_handle_t ev = data;
    switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED:
        s_connected = true;
        ESP_LOGI(TAG, "Tersambung ke broker (sesi lama %s)", ev->session_present ? "dilanjutkan" : "baru");
        publish_online();
        esp_mqtt_client_subscribe(s_client, s_topic_cmd, 1);
        if (s_simulated) {
            esp_mqtt_client_subscribe(s_client, s_topic_sim, 1);
        }
        break;
    case MQTT_EVENT_DISCONNECTED:
        if (s_connected) {
            ESP_LOGW(TAG, "Terputus dari broker — pesan baru disimpan ke penyangga luring");
        }
        s_connected = false;
        break;
    case MQTT_EVENT_DATA: {
        if (ev->total_data_len != ev->data_len || ev->data_len >= MQ_IN_MAX) {
            ESP_LOGW(TAG, "Pesan masuk %d byte terlalu besar, diabaikan", ev->total_data_len);
            break;
        }
        mq_in_t msg = { .len = (uint16_t)ev->data_len };
        size_t tl = (size_t)ev->topic_len;
        if (tl == strlen(s_topic_cmd) && strncmp(ev->topic, s_topic_cmd, tl) == 0) {
            msg.kind = MQ_IN_CMD;
        } else if (s_simulated && tl == strlen(s_topic_sim) && strncmp(ev->topic, s_topic_sim, tl) == 0) {
            msg.kind = MQ_IN_SIM;
        } else {
            break;
        }
        memcpy(msg.data, ev->data, ev->data_len);
        msg.data[ev->data_len] = '\0';
        if (xQueueSend(s_inbox, &msg, 0) != pdTRUE) {
            ESP_LOGW(TAG, "Antrean perintah penuh, pesan dibuang");
        }
        break;
    }
    case MQTT_EVENT_ERROR:
        if (ev->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED) {
            /* Mis. 5 = tidak berwenang: periksa device_id/kata sandi dan ACL broker. */
            ESP_LOGE(TAG, "Broker menolak koneksi (kode %d)", ev->error_handle->connect_return_code);
        } else if (ev->error_handle->error_type == MQTT_ERROR_TYPE_TCP_TRANSPORT) {
            ESP_LOGW(TAG, "Gagal transport (esp-tls 0x%x, socket errno %d)", ev->error_handle->esp_tls_last_esp_err,
                     ev->error_handle->esp_transport_sock_errno);
        }
        break;
    default:
        break;
    }
}

esp_err_t mq_start(const settings_t *s, const char *firmware, bool simulated, QueueHandle_t inbox)
{
    if (!s->mqtt_uri[0]) {
        ESP_LOGE(TAG, "mqtt_uri belum diprovisi — unit berjalan luring, semua data masuk penyangga");
        return ESP_ERR_INVALID_STATE;
    }
    bool tls = strncmp(s->mqtt_uri, "mqtts://", 8) == 0;
    if (tls && !s->mqtt_ca) {
        /* Tanpa CA, sertifikat broker tidak bisa diverifikasi — jangan sambung "asal terenkripsi". */
        ESP_LOGE(TAG, "mqtts:// butuh mqtt_ca (ca.crt broker) di NVS — koneksi tidak dibuat");
        return ESP_ERR_INVALID_STATE;
    }
    s_inbox = inbox;
    s_simulated = simulated;
    strncpy(s_device_id, s->device_id, sizeof(s_device_id) - 1);
    strncpy(s_firmware, firmware, sizeof(s_firmware) - 1);
    snprintf(s_client_id, sizeof(s_client_id), "aegis-%s", s->device_id);
    snprintf(s_topic_status, sizeof(s_topic_status), "aegis/%s/status", s->device_id);
    snprintf(s_topic_cmd, sizeof(s_topic_cmd), "aegis/%s/cmd", s->device_id);
    snprintf(s_topic_sim, sizeof(s_topic_sim), "sim/%s/control", s->device_id);

    esp_mqtt_client_config_t cfg = {
        .broker.address.uri = s->mqtt_uri,
        .broker.verification.certificate = tls ? s->mqtt_ca : NULL,
        .credentials.client_id = s_client_id,
        /* Mode aman broker: nama pengguna = device_id, kata sandi per perangkat. */
        .credentials.username = s->mqtt_pass[0] ? s->device_id : NULL,
        .credentials.authentication.password = s->mqtt_pass[0] ? s->mqtt_pass : NULL,
        .session.disable_clean_session = true,
        .session.keepalive = 30,
        .session.last_will = {
            .topic = s_topic_status,
            .msg = "{\"online\":false}",
            .qos = 1,
            .retain = 1,
        },
        .network.reconnect_timeout_ms = 5000,
        .outbox.limit = 32 * 1024,
    };
    s_client = esp_mqtt_client_init(&cfg);
    if (!s_client) {
        return ESP_FAIL;
    }
    esp_mqtt_client_register_event(s_client, ESP_EVENT_ANY_ID, on_event, NULL);
    ESP_LOGI(TAG, "Broker %s, client id %s%s", s->mqtt_uri, s_client_id, tls ? " (TLS)" : "");
    return esp_mqtt_client_start(s_client);
}

bool mq_connected(void)
{
    return s_connected;
}

int mq_publish(const char *sub, const char *payload, bool retain)
{
    if (!s_client || !s_connected) {
        return -1;
    }
    char topic[64];
    snprintf(topic, sizeof(topic), "aegis/%s/%s", s_device_id, sub);
    return esp_mqtt_client_publish(s_client, topic, payload, 0, 1, retain);
}

int mq_pending_bytes(void)
{
    return s_client ? esp_mqtt_client_get_outbox_size(s_client) : 0;
}

void mq_announce_offline(int timeout_ms)
{
    if (!s_client || !s_connected) {
        return;
    }
    esp_mqtt_client_publish(s_client, s_topic_status, "{\"online\":false}", 0, 1, 1);
    for (int waited = 0; waited < timeout_ms && esp_mqtt_client_get_outbox_size(s_client) > 0; waited += 50) {
        vTaskDelay(pdMS_TO_TICKS(50));
    }
}
