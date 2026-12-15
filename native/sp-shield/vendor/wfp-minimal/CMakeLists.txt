cmake_minimum_required(VERSION 3.20)
if(POLICY CMP0091)
    cmake_policy(SET CMP0091 NEW)
endif()

project(wfp_minimal VERSION 0.7.0 LANGUAGES C CXX)

set(CMAKE_C_STANDARD 11)
set(CMAKE_C_STANDARD_REQUIRED ON)
set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)

if(MSVC)
    # Static CRT (/MT) so wfp.dll and wfp_static.lib require zero external VCRUNTIME/MSVCP DLLs
    set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>")
endif()

# Shared object compilation unit for core protocol implementation
add_library(wfp_core_objs OBJECT
    src/core/crypto.cpp
    src/core/wire.cpp
    src/core/session.cpp
    src/core/transport.cpp
    src/core/config.cpp
)
set_target_properties(wfp_core_objs PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_include_directories(wfp_core_objs PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)

if(MSVC)
    target_compile_options(wfp_core_objs PRIVATE /W4 /utf-8 /EHsc $<$<CONFIG:Release>:/O2 /Oi /arch:AVX2>)
    target_compile_definitions(wfp_core_objs PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
else()
    target_compile_options(wfp_core_objs PRIVATE -Wall -Wextra -fvisibility=hidden $<$<CONFIG:Release>:-O3>)
    if(CMAKE_SYSTEM_PROCESSOR MATCHES "x86_64|AMD64")
        target_compile_options(wfp_core_objs PRIVATE -maes -mpclmul -mssse3 -msse4.1)
    endif()
    find_package(Threads REQUIRED)
endif()

# 1. Full Static Library distribution target (wfp_static.lib / libwfp_static.a)
add_library(wfp_static STATIC
    $<TARGET_OBJECTS:wfp_core_objs>
    src/core/c_api.cpp
)
set_target_properties(wfp_static PROPERTIES
    OUTPUT_NAME "wfp_static"
    POSITION_INDEPENDENT_CODE ON
)
target_include_directories(wfp_static PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
if(MSVC)
    target_compile_options(wfp_static PRIVATE /W4 /utf-8 /EHsc $<$<CONFIG:Release>:/O2 /Oi /arch:AVX2>)
    target_compile_definitions(wfp_static PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
    target_link_libraries(wfp_static PUBLIC ws2_32 bcrypt)
else()
    target_compile_options(wfp_static PRIVATE -Wall -Wextra $<$<CONFIG:Release>:-O3>)
    target_link_libraries(wfp_static PUBLIC Threads::Threads)
endif()

# 2. Dynamic Shared Library distribution target (wfp.dll + wfp.lib / libwfp.so)
set(WFP_SHARED_SOURCES
    $<TARGET_OBJECTS:wfp_core_objs>
    src/core/c_api.cpp
)
if(MSVC)
    list(APPEND WFP_SHARED_SOURCES src/core/wfp.def)
endif()

add_library(wfp SHARED ${WFP_SHARED_SOURCES})
set_target_properties(wfp PROPERTIES
    OUTPUT_NAME "wfp"
    VERSION ${PROJECT_VERSION}
    SOVERSION 1
    C_VISIBILITY_PRESET hidden
    CXX_VISIBILITY_PRESET hidden
    VISIBILITY_INLINES_HIDDEN ON
)
target_include_directories(wfp PUBLIC ${CMAKE_CURRENT_SOURCE_DIR}/include)
target_compile_definitions(wfp PRIVATE WFP_BUILD_SHARED)
if(MSVC)
    target_compile_options(wfp PRIVATE /W4 /utf-8 /EHsc $<$<CONFIG:Release>:/O2 /Oi /arch:AVX2>)
    target_compile_definitions(wfp PUBLIC NOMINMAX WIN32_LEAN_AND_MEAN _CRT_SECURE_NO_WARNINGS)
    target_link_libraries(wfp PRIVATE ws2_32 bcrypt)
else()
    target_compile_options(wfp PRIVATE -Wall -Wextra -fvisibility=hidden $<$<CONFIG:Release>:-O3>)
    target_link_libraries(wfp PRIVATE Threads::Threads)
endif()

# Internal test targets (verified via ctest, not distributed in dist/)
if(EXISTS "${CMAKE_CURRENT_SOURCE_DIR}/tests/wfp_tests.cpp")
enable_testing()

add_executable(wfp_tests_static tests/wfp_tests.cpp)
target_link_libraries(wfp_tests_static PRIVATE wfp_static)
if(MSVC)
    target_compile_options(wfp_tests_static PRIVATE /W4 /utf-8 /EHsc $<$<CONFIG:Release>:/O2>)
endif()
add_test(NAME wfp_tests_static COMMAND wfp_tests_static)

add_executable(wfp_tests_c_dynamic tests/wfp_c_api_test.c)
target_link_libraries(wfp_tests_c_dynamic PRIVATE wfp)
if(MSVC)
    target_compile_options(wfp_tests_c_dynamic PRIVATE /W4 /utf-8 $<$<CONFIG:Release>:/O2>)
else()
    target_compile_options(wfp_tests_c_dynamic PRIVATE -Wall -Wextra $<$<CONFIG:Release>:-O3>)
endif()
add_test(NAME wfp_tests_c_dynamic COMMAND wfp_tests_c_dynamic)
endif()
