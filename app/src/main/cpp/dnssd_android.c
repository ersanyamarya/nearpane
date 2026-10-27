/*
 * dnssd backend for Android. UxPlay only needs the TXT records and names;
 * the actual mDNS registration is done from Kotlin with NsdManager, which
 * reads them back through dnssd_get_*_txt (standard length-prefixed TXT bytes).
 */
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "dnssd.h"
#include "dnssdint.h"
#include "utils.h"

#define TXT_MAX 1024

typedef struct {
    char bytes[TXT_MAX];
    int length;
} txt_t;

typedef struct dnssd_private_s {
    txt_t raop;
    txt_t airplay;
} dnssd_private_t;

static int txt_add(txt_t *txt, const char *key, const char *value)
{
    int klen = (int) strlen(key), vlen = (int) strlen(value);
    int entry = klen + 1 + vlen;
    if (entry > 255 || txt->length + 1 + entry > TXT_MAX) return -1;
    txt->bytes[txt->length++] = (char) entry;
    memcpy(txt->bytes + txt->length, key, klen);
    txt->length += klen;
    txt->bytes[txt->length++] = '=';
    memcpy(txt->bytes + txt->length, value, vlen);
    txt->length += vlen;
    return 0;
}

void *dnssd_private_init(dnssd_t *dnssd_public, int *error)
{
    (void) dnssd_public;
    void *priv = calloc(1, sizeof(dnssd_private_t));
    if (!priv && error) *error = DNSSD_ERROR_OUTOFMEM;
    return priv;
}

void dnssd_private_destroy(void *priv)
{
    free(priv);
}

int dnssd_register_raop(dnssd_t *dnssd, unsigned short port)
{
    (void) port;
    txt_t *t = &((dnssd_private_t *) dnssd->dnssd_private)->raop;
    char features[22];
    const char *pw = dnssd->pin_pw ? "true" : "false";
    const char *sf = dnssd->pin_pw == 1 ? "0x8c" : dnssd->pin_pw ? "0x84" : RAOP_SF;
    snprintf(features, sizeof(features), "0x%X,0x%X", dnssd->features1, dnssd->features2);
    t->length = 0;
    return txt_add(t, "ch", RAOP_CH) || txt_add(t, "cn", RAOP_CN) || txt_add(t, "da", RAOP_DA) ||
           txt_add(t, "et", RAOP_ET) || txt_add(t, "vv", RAOP_VV) || txt_add(t, "ft", features) ||
           txt_add(t, "am", GLOBAL_MODEL) || txt_add(t, "md", RAOP_MD) || txt_add(t, "rhd", RAOP_RHD) ||
           txt_add(t, "pw", pw) || txt_add(t, "sr", RAOP_SR) || txt_add(t, "ss", RAOP_SS) ||
           txt_add(t, "sv", RAOP_SV) || txt_add(t, "tp", RAOP_TP) || txt_add(t, "txtvers", RAOP_TXTVERS) ||
           txt_add(t, "sf", sf) || txt_add(t, "vs", RAOP_VS) || txt_add(t, "vn", RAOP_VN) ||
           txt_add(t, "pk", dnssd->pk ? dnssd->pk : "");
}

int dnssd_register_airplay(dnssd_t *dnssd, unsigned short port)
{
    (void) port;
    txt_t *t = &((dnssd_private_t *) dnssd->dnssd_private)->airplay;
    char device_id[3 * MAX_HWADDR_LEN], features[22];
    if (utils_hwaddr_airplay(device_id, sizeof(device_id), dnssd->hw_addr, dnssd->hw_addr_len) < 0) return -1;
    snprintf(features, sizeof(features), "0x%X,0x%X", dnssd->features1, dnssd->features2);
    t->length = 0;
    return txt_add(t, "deviceid", device_id) || txt_add(t, "features", features) ||
           txt_add(t, "pw", dnssd->pin_pw ? "true" : "false") || txt_add(t, "flags", "0x4") ||
           txt_add(t, "model", GLOBAL_MODEL) || txt_add(t, "pk", dnssd->pk ? dnssd->pk : "") ||
           txt_add(t, "pi", AIRPLAY_PI) || txt_add(t, "srcvers", AIRPLAY_SRCVERS) ||
           txt_add(t, "vv", AIRPLAY_VV);
}

void dnssd_unregister_raop(dnssd_t *dnssd) { (void) dnssd; }
void dnssd_unregister_airplay(dnssd_t *dnssd) { (void) dnssd; }

const char *dnssd_get_raop_txt(dnssd_t *dnssd, int *length)
{
    txt_t *t = &((dnssd_private_t *) dnssd->dnssd_private)->raop;
    *length = t->length;
    return t->bytes;
}

const char *dnssd_get_airplay_txt(dnssd_t *dnssd, int *length)
{
    txt_t *t = &((dnssd_private_t *) dnssd->dnssd_private)->airplay;
    *length = t->length;
    return t->bytes;
}

int dnssd_get_service_fd(dnssd_t *dnssd, int service) { (void) dnssd; (void) service; return -1; }
int dnssd_process_service(dnssd_t *dnssd, int service) { (void) dnssd; (void) service; return 0; }

void dnssd_error_text(int *error, const char *appname)
{
    (void) appname;
    fprintf(stderr, "dnssd (android) error %d\n", *error);
}
