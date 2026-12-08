idf_component_register(SRCS "app_main.c" "settings.c" "net_wifi.c" "timebase.c" "mqtt_link.c"
                            "hal_sim.c" "hal_hw.c" "servo_rake.c"
                       INCLUDE_DIRS "."
                       REQUIRES aegis_core aegis_outbox nvs_flash esp_wifi esp_netif esp_event esp_timer
                                mqtt json esp_app_format esp_driver_gpio esp_driver_i2c esp_driver_ledc vl53l0x)
