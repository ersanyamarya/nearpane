/* Host test for the DNS-SD TXT builder in dnssd_android.c. THIRD_PARTY: needs UxPlay headers. */
#include <assert.h>
#include <stdio.h>
#include <string.h>

#include "../../app/src/main/cpp/dnssd_android.c"

/* dnssd_android.c calls this; the real one lives in UxPlay's utils.c, which we do not link. */
int utils_hwaddr_airplay(char *str, int str_len, const char *hwaddr, int hwaddr_len)
{
    (void) str; (void) str_len; (void) hwaddr; (void) hwaddr_len;
    return -1;
}

static void test_prefix_and_bytes(void)
{
    txt_t t = { .length = 0 };
    assert(txt_add(&t, "ch", "2") == 0);
    assert(t.length == 5);
    assert((unsigned char) t.bytes[0] == 4);
    assert(memcmp(t.bytes + 1, "ch=2", 4) == 0);
    assert(txt_add(&t, "k", "") == 0); /* empty value is legal: "k=" */
    assert(t.length == 5 + 3 && memcmp(t.bytes + 6, "k=", 2) == 0);
}

static void test_entry_limit(void)
{
    char v[300];
    memset(v, 'x', sizeof v);
    txt_t t = { .length = 0 };
    v[253] = 0; /* "k=" + 253 = 255 bytes: the largest entry a length byte can hold */
    assert(txt_add(&t, "k", v) == 0 && (unsigned char) t.bytes[0] == 255);
    txt_t u = { .length = 0 };
    v[253] = 'x';
    v[254] = 0; /* 256 bytes: one too many */
    assert(txt_add(&u, "k", v) == -1 && u.length == 0);
}

static void test_total_limit(void)
{
    txt_t t = { .length = 0 };
    char v[201];
    memset(v, 'a', 200);
    v[200] = 0;
    int ok = 0;
    while (txt_add(&t, "key", v) == 0) ok++;
    assert(ok > 0 && t.length <= TXT_MAX);
    int before = t.length;
    assert(txt_add(&t, "key", v) == -1 && t.length == before); /* a failed add leaves the buffer intact */
}

int main(void)
{
    test_prefix_and_bytes();
    test_entry_limit();
    test_total_limit();
    puts("txt ok");
    return 0;
}
