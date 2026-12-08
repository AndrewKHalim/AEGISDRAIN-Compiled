# Driver VL53L0X untuk ESP-IDF — salinan pkolt/vl53l0x v1.0.0 (MIT, https://github.com/pkolt/vl53l0x-esp-idf),
# berisi API resmi STMicroelectronics (lisensi BSD di kepala tiap berkas private/). Disalin ke repo
# karena manifest aslinya mensyaratkan ESP-IDF >= 6.0, sedangkan proyek ini memakai v5.5.6; kode
# sumbernya tidak diubah, kecuali satu tambalan bertanda "AEGIS:" di src/vl53l0x.c (penanda
# pengukuran dilepas saat gagal). Contoh-contoh bawaan tidak disertakan.
idf_component_register(
    SRC_DIRS
        "src"
        "private/core/src"
        "private/platform/src"

    INCLUDE_DIRS
        "include"

    PRIV_INCLUDE_DIRS
        "private/core/inc"
        "private/platform/inc"

    REQUIRES
        esp_driver_i2c
        esp_driver_gpio
        esp_timer
)

target_compile_definitions(${COMPONENT_LIB} PUBLIC
    USE_I2C_2V8=1
)
