# Native threading (native_bridge.c, audio.c)

## Threads
- **Android main / caller threads**: `Native.setSurface` (UI, main thread), `Native.start`/`stop`/`txt`/`serviceName`
  (Receiver, off the main thread). `Native.display`/`discardUntilShown` are `@Synchronized` in Kotlin.
- **RAOP threads (UxPlay)**: the mirror thread calls `cb_set_codec_and_size`, `cb_video_process` and `conn_reset`;
  the httpd/connection threads call `video_reset` and the audio callbacks. `raop_destroy` can also run
  `conn_reset` on the thread that calls `Native.stop`.
- **Drain thread**: one per decoder, detached. Pulls output buffers (10 ms timeout) and renders them.
- **AAudio callback thread**: `on_audio` in audio.c, pops PCM from the ring.
- **AAudio error thread**: `on_error` in audio.c (HDMI or Bluetooth output changed). It only sets `a.broken`, because
  a stream may not be closed from its own callback; `audio_decode` reopens it under `a.lock`, once a second at most.

## Locks (none is ever held while taking another one, except a.lock -> a.ring_lock)
| lock | guards | max hold |
|---|---|---|
| `g.lock` + `g.idle` | window, current decoder `g.dec`, `refs`, `live`, `start_pending`, size, pts; client id/name, `admitted` (multi-mac.md) | pointer swaps and bounded string copies, plus one `AMediaCodec_setOutputSurface` |
| `lst.lock` + `lst.idle` | listener global ref, method id, VM, `busy` | pointer reads |
| `a.lock` (audio.c) | audio codec and AAudio stream | up to a 10 ms input dequeue |
| `a.ring_lock` (audio.c) | playout ring | a memcpy |

Lock order: `a.lock` -> `a.ring_lock`. `g.lock`, `lst.lock` are leaves: never call `audio_*`, `notify_mirroring`,
`raop_destroy` or any Java upcall while holding them. Never hold a lock across a codec dequeue
(the one exception is `audio_decode`, which owns `a.lock` and is only contended by audio callbacks).

## Codec ownership (video)
- `decoder_t` is refcounted under `g.lock`. The drain thread holds one ref for its life; `cb_video_process`
  takes one per frame and dequeues/queues **outside** `g.lock`. Whoever drops the last ref
  (`decoder_put`) stops and deletes the codec, frees the struct and decrements `g.live`.
- `decoder_stop` only clears `running` and unlinks `g.dec`; it never joins or waits. Once unlinked, nobody can
  take a new ref, so the refcount only falls.
- `decoder_start` runs only on RAOP threads. It first waits for `g.live == 0` (an old codec may still be
  connected to the window, and configuring a second one on it fails), reserves `live`, creates the codec with
  `g.lock` released, then re-checks window/size and either installs it or retires it.
- `g.window` holds our own `ANativeWindow` reference; the codec holds its own, so releasing ours is safe.

## Surface changes (main thread)
`setSurface` never creates, stops or waits for a codec. Same window: nothing changes. New window: try
`AMediaCodec_setOutputSurface` (decoder keeps running, reference frames survive); if that fails or the
window is NULL, `decoder_stop()`. If a window and size exist but no decoder runs, it sets `start_pending`
and the next `cb_video_process` starts one. A failed start clears `start_pending` (no retry per frame).

## Listener
`upcall_begin`/`upcall_end` wrap every call into Kotlin (`notify_mirroring`, `notify_client`). Client names
reach Java through `NewString` after a UTF-8 -> UTF-16 conversion, never `NewStringUTF`, because raw network
bytes are not always valid modified UTF-8. `upcall_begin` copies the global ref under `lst.lock` and bumps
`busy`; the call runs without the lock and is followed by `jni_failed`; `upcall_end` decrements `busy`.
Nothing is called once the ref is NULL. `listener_clear` NULLs
the ref, waits until `busy` falls to this thread's own upcalls (`in_upcall`), then deletes the ref.

## Teardown (`Native.stop`, failed `start`, start of `start`)
1. `raop_destroy` with no lock held (it joins RAOP threads, which may still call `end_mirroring` -> upcall).
2. `dnssd_destroy`.
3. `decoder_stop`, then wait on `g.idle` for `g.live == 0` (bounded by one 10 ms drain timeout + codec stop).
4. `listener_clear`.
After `stop` returns no codec exists and no upcall is in flight.

## Invariants to keep
- The main thread never waits on a codec timeout, a `pthread_join` or a codec stop.
- Only `decoder_put` deletes a video codec; only RAOP threads call `decoder_start`.
- Every JNI upcall or object creation is followed by `jni_failed` (ExceptionCheck + log + clear) before any
  other JNI call.
- Do not call `Native.stop` from `onMirroring`/`onClient`: `raop_destroy` would join the calling RAOP thread.
- `Native.start`/`stop` run on one worker thread shared by all `ReceiverService` instances. A worker per instance let
  a quitting service's late `stop` tear down the receiver a quick relaunch had just started.
- Listener methods must stay non-blocking (they set StateFlows); `listener_clear` waits for them.
