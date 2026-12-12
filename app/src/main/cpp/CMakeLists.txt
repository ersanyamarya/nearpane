cmake_minimum_required(VERSION 3.22.1)
project(nearpane C)

set(CMAKE_C_STANDARD 17)

set(TP ${CMAKE_CURRENT_SOURCE_DIR}/third_party)
set(UX ${TP}/UxPlay/lib)
set(PLIST ${TP}/libplist)

# libplist, built from source
add_library(plist STATIC
    ${PLIST}/src/base64.c ${PLIST}/src/bplist.c ${PLIST}/src/bytearray.c ${PLIST}/src/hashtable.c
    ${PLIST}/src/jplist.c ${PLIST}/src/jsmn.c ${PLIST}/src/oplist.c ${PLIST}/src/out-default.c
    ${PLIST}/src/out-limd.c ${PLIST}/src/out-plutil.c ${PLIST}/src/plist.c ${PLIST}/src/ptrarray.c
    ${PLIST}/src/time64.c ${PLIST}/src/xplist.c
    ${PLIST}/libcnary/cnary.c ${PLIST}/libcnary/node.c ${PLIST}/libcnary/node_list.c)
target_include_directories(plist PUBLIC ${PLIST}/include PRIVATE ${PLIST}/src ${PLIST}/libcnary/include)
target_compile_definitions(plist PRIVATE _GNU_SOURCE HAVE_STRNDUP PACKAGE_VERSION="2.7.0")

# UxPlay's embedded helpers
add_library(llhttp STATIC ${UX}/llhttp/api.c ${UX}/llhttp/http.c ${UX}/llhttp/llhttp.c)
target_include_directories(llhttp PUBLIC ${UX}/llhttp)

add_library(playfair STATIC
    ${UX}/playfair/hand_garble.c ${UX}/playfair/modified_md5.c ${UX}/playfair/omg_hax.c
    ${UX}/playfair/playfair.c ${UX}/playfair/sap_hash.c)
target_include_directories(playfair PUBLIC ${UX}/playfair)

# OpenSSL (static, from scripts/setup-deps.sh)
set(SSL ${TP}/openssl/${ANDROID_ABI})
add_library(crypto STATIC IMPORTED)
set_target_properties(crypto PROPERTIES IMPORTED_LOCATION ${SSL}/lib/libcrypto.a)

add_library(nearpane SHARED
    ${UX}/airplay_video.c ${UX}/byteutils.c ${UX}/compat.c ${UX}/crypto.c ${UX}/dnssd.c
    ${UX}/fairplay_playfair.c ${UX}/http_request.c ${UX}/http_response.c ${UX}/httpd.c
    ${UX}/logger.c ${UX}/mirror_buffer.c ${UX}/netutils.c ${UX}/pairing.c ${UX}/raop.c
    ${UX}/raop_buffer.c ${UX}/raop_ntp.c ${UX}/raop_rtp.c ${UX}/raop_rtp_mirror.c ${UX}/srp.c
    ${UX}/utils.c
    dnssd_android.c native_bridge.c audio.c ring.c)
target_include_directories(nearpane PRIVATE ${UX} ${SSL}/include)
target_compile_definitions(nearpane PRIVATE
    ANDROID __STDC_CONSTANT_MACROS PLIST_210 PLIST_230 OPENSSL_API_COMPAT=0x10101000L NOHOLD)
target_compile_options(nearpane PRIVATE -O2 -Wno-unused-parameter)
target_link_options(nearpane PRIVATE -Wl,--exclude-libs,ALL)
target_link_libraries(nearpane llhttp playfair plist crypto mediandk aaudio android log m)
