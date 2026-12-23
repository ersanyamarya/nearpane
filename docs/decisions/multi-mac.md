# Multi-Mac: the newest connection takes over

## Decision
One session at a time. When another Mac starts mirroring, it replaces the current one, with no prompt and
no "busy" reply. `Session.clientName` holds the current Mac's name (null when none). The Phase 3 UI states
and the Phase 5 clock rely on this.

## How UxPlay behaves (we pass `nohold = 1` to `raop_init2`)
- All RTSP connections run on one httpd thread. The first RTSP request from a new connection (anything
  with a CSeq, e.g. `GET /info`) while a RAOP connection exists makes `conn_request` (raop.c) mark every
  known connection `pending_remove` and call `video_reset(RESET_TYPE_NOHOLD)` on that thread. With
  `nohold = 0` it would answer `409 Conflict` instead.
- On the next httpd loop pass, before reading any more requests, the old connection is destroyed:
  `conn_destroy` -> `raop_rtp_mirror_destroy` joins the old mirror thread. That thread may call
  `conn_reset` as it exits (only after a socket error); a clean stop calls nothing.
- `report_client_request(cls, deviceid, model, name, &admit)` runs later, in the new connection's session
  SETUP (the one with ekey/eiv), and always before its stream SETUP starts a mirror thread.
- Callbacks carry no connection identity: `cls` is one shared pointer, copied into every mirror session.

## What native_bridge.c does
- `video_reset(NOHOLD)` -> `end_mirroring(takeover)`: stops video and audio, clears the client, remembers it
  as `taken_*`, clears `admitted`. Kotlin gets `onMirroring(false)` and `onClient(null)`.
- `cb_report_client`: if a different client is still recorded (defensive), ends it as a takeover. Then it
  stores bounded copies of id (63 bytes) and name (127 bytes, falling back to the model, then
  "AirPlay device"), sets `admitted`, calls `onClient(name)` and admits the client.
- `cb_set_codec_and_size` and `cb_audio_get_format` do nothing while `!admitted`. This keeps late video
  from the replaced connection (before its mirror thread is joined) from starting a decoder or reporting
  `onMirroring(true)` for a Mac that is gone. Ignored video returns 0, so UxPlay does not reset.
- `conn_init`/`conn_destroy` count open connections. When the last one closes, the session ends even without a
  TEARDOWN (the Mac gave up before any video, or only played audio). `admitted` is withdrawn first, because
  UxPlay reports the close before it joins the mirror thread.
- A Mac that vanishes (sleep, Wi-Fi off) closes nothing. UxPlay leaves that to the app: `conn_feedback` counts
  the Mac's `/feedback` keep-alives into `Native.heartbeats()` together with shown frames. `ReceiverService`
  shows "Reconnecting" after 5 s of silence and restarts the receiver after 15 s (UxPlay's own default). Frames
  alone are not enough: a static Mac screen sends none.
- Any other `video_reset` or `conn_reset` ends the session and clears the client ("mirroring ended").
- All client fields live under `g.lock` (see native-threading.md). Upcalls follow the R9 rules.

## Log lines (logcat tag `Nearpane`)
- `client connected: <name>`: first client, or the same Mac again.
- `client gone: <name> (newer connection)`: NOHOLD dropped the old one.
- `client replaced: <old> -> <new>`: the new Mac passed SETUP.
- `client gone: <name>`: mirroring stopped or the connection reset.
- `ignoring video from a replaced connection`: the gate worked.

## Limits
- Late resets are only safe because UxPlay joins the old connection on the httpd thread before the new
  connection's SETUP. Without a connection id, a reset that arrives after the new SETUP (not possible in the
  current UxPlay) would end the new session.
- Any RTSP request with a CSeq from another device (another Mac opening the AirPlay menu and probing
  `/info`) triggers NOHOLD and ends the current session, even if that device never mirrors. The UI then
  shows "no client" until something connects.
- If the old Mac's SETUP request lands in the same httpd pass as the NOHOLD request, the old Mac can be
  briefly re-admitted until the new Mac's SETUP replaces it.
- When mirroring stops but the RTSP connection stays open, the name is cleared. If the same connection
  restarts the stream without a new session SETUP, video plays while `clientName` stays null.
