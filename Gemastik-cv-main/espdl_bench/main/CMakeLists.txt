idf_component_register(SRCS app_main.cpp
                       REQUIRES esp-dl esp_timer)

# Model hasil scripts/export_espdl.py --test-values (weights/espdl, tidak masuk git).
# Urutan & label partisi harus sama dengan partitions.csv dan MODELS di app_main.cpp.
set(MODEL_DIR ${COMPONENT_DIR}/../../weights/espdl)
set(MODEL_FILES
    "mnv3s_i8=mnv3s_160_4kelas_rujukan_esp32s3_int8.espdl"
    "mnv2_i8=mnv2_160_4kelas_rujukan_esp32s3_int8.espdl"
    "mnv3s_i16=mnv3s_160_4kelas_rujukan_esp32s3_int16.espdl"
    "mnv2_i16=mnv2_160_4kelas_rujukan_esp32s3_int16.espdl")

foreach(entry ${MODEL_FILES})
    string(REPLACE "=" ";" pair ${entry})
    list(GET pair 0 label)
    list(GET pair 1 file)
    if(NOT EXISTS ${MODEL_DIR}/${file})
        message(FATAL_ERROR "Model ${MODEL_DIR}/${file} belum ada. Jalankan export_espdl.py --test-values "
                            "(lihat espdl_bench/README.md).")
    endif()
    esptool_py_flash_to_partition(flash "${label}" "${MODEL_DIR}/${file}")
endforeach()
