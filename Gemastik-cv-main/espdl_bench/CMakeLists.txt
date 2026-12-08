# Program uji klasifikator ESP-DL di ESP32-S3 (latensi, memori, kecocokan hasil dengan PC).
# Bukan firmware produksi — firmware alat milik tim hardware.
cmake_minimum_required(VERSION 3.16)

include($ENV{IDF_PATH}/tools/cmake/project.cmake)
project(espdl_bench)
