# Firmware unit AEGIS Drain (ESP32-S3) — mengikuti docs/kontrak-mqtt.md.
cmake_minimum_required(VERSION 3.16)

set(PROJECT_VER "0.1.0")
# sdkconfig disimpan di folder build: seluruh pengaturan berasal dari sdkconfig.defaults (masuk git),
# sedangkan data per unit (ID, Wi-Fi, broker) diprovisikan ke NVS lewat provisi.py, bukan dikompilasi.
set(SDKCONFIG "${CMAKE_BINARY_DIR}/sdkconfig")

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(aegis_node)
