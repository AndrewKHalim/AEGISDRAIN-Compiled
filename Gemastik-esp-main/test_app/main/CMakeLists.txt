idf_component_register(SRCS "test_main.c" "test_control.c" "test_messages.c" "test_outbox.c" "test_sensor.c"
                       INCLUDE_DIRS "."
                       REQUIRES unity aegis_core aegis_outbox json)
