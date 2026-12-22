cmake_minimum_required(VERSION 4.0)

find_package(cmake-bare REQUIRED PATHS node_modules/cmake-bare)
find_package(cmake-fetch REQUIRED PATHS node_modules/cmake-fetch)
find_package(cmake-android REQUIRED PATHS node_modules/cmake-android)

project(bare_bonjour_android C CXX)

use_java()

fetch_package("github:holepunchto/libjstl#d38e6bb")
fetch_package("github:holepunchto/libjnitl#980b168")

add_bare_module(bare_bonjour_android)

target_sources(
  ${bare_bonjour_android}
  PRIVATE
    binding.cc
)

target_link_libraries(
  ${bare_bonjour_android}
  PUBLIC
    jstl
    jnitl
)

set_target_properties(
  ${bare_bonjour_android}
  PROPERTIES
  CXX_SCAN_FOR_MODULES OFF
)

find_android_jar(android_jar PLATFORM android-34)

set(CMAKE_JAVA_COMPILE_FLAGS --release 17)

add_dex(
  bare_bonjour_classes
  OUTPUT_NAME classes
  SOURCES
    lib/NsdTask.java
    lib/Advertiser.java
    lib/Browser.java
  INCLUDE_JARS
    ${android_jar}
)

bare_target(target)

bare_module_target("." module NAME name)

install(
  FILES
    $<TARGET_PROPERTY:bare_bonjour_classes,JAR_FILE>
    $<TARGET_PROPERTY:bare_bonjour_classes,DEX_FILE>
  DESTINATION ${target}/${name}
)
