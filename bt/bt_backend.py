#!/usr/bin/env python3
"""SYNC 2 Bluetooth Audio backend (Windows, bundled embedded Python).

Real backend only -- no Ford assets, no invented UI. Two real profiles:
  * A2DP sink via Windows AudioPlaybackConnection: StartAsync() for
    every paired A2DP source when SYNC opens (PC advertises itself as
    a Bluetooth audio sink for the already-paired iPhone; Phone Link
    pairing qualifies, Phone Link itself is never touched -- A2DP is
    a separate profile from its HFP/MAP/PBAP), OpenAsync() when the
    Bluetooth Audio source is selected, close/dispose on source-away
    and on quit so the sink is withdrawn with SYNC.
  * Apple Media Service (AMS) over BLE for title/artist/album/
    duration/playback state + remote commands (play/pause/next/prev).
    Windows exposes no AVRCP metadata/control to A2DP sink apps.
    AMS solicitation advertisement prompts the paired iPhone; the
    backend also connects as BLE central to paired devices and
    discovers the AMS service directly. No artwork (AMS has none).

Protocol: JSON lines. stdin commands:
  {"cmd":"open"} {"cmd":"close"} {"cmd":"control","action":"play|pause|toggle|next|prev"}
  {"cmd":"duck","level":0.25} {"cmd":"unduck"} {"cmd":"volume","level":0.8}
  {"cmd":"status"} {"cmd":"quit"}
stdout events:
  {"event":"state", available, started, opened, device, devices[],
   a2dpStatus, a2dpSources, a2dpStartedSources, noA2dpSource,
   title, artist, album, playing, duration, elapsed, ams, ducked,
   duckLevel, duckDetail, volume, volumeDetail,
   errors{backend,a2dp,open,amsAdvertise,ams,control,duck,volume},
   error}
The separate errors object is authoritative; `error` is only a
backwards-compatible joined summary. In particular, a successful
AMS connection must not erase an A2DP failure (or vice versa), and
"selector returned zero sources" is reported explicitly instead of
looking like a silent, still-starting backend.
"""
import asyncio
import json
import os
import sys
import threading
import time
import uuid

AMS_SERVICE = uuid.UUID("89D3502B-0F36-433A-8EF4-C502AD55F8DC")
AMS_REMOTE = uuid.UUID("9B3C81D8-57B1-4A8A-B8DF-0E56F7CA51C2")
AMS_ENTITY_UPDATE = uuid.UUID("2F7CABCE-808D-411F-9A0C-BB92BA96C102")
AMS_ENTITY_ATTR = uuid.UUID("C6B2F38C-23AB-46D8-A6AB-A3A870BBD5D7")
# AMS remote command IDs (Apple Media Service spec)
REMOTE = {"play": 0, "pause": 1, "toggle": 2, "next": 3, "prev": 4,
          "volup": 5, "voldown": 6}
# EntityUpdate subscriptions: [entity, attr...] per write.
# Player(0): name/playbackInfo/volume; Queue(1): index/count/shuffle/
# repeat; Track(2): artist/album/title/duration.
SUBSCRIPTIONS = [bytes([2, 0, 1, 2, 3]), bytes([0, 0, 1, 2]),
                 bytes([1, 0, 1, 2, 3])]

ERROR_CHANNELS = ("backend", "a2dp", "open", "amsAdvertise", "ams",
                  "control", "duck", "volume")
state = {
    "available": False, "started": False, "opened": False,
    "device": "", "devices": [],
    # a2dpStatus: unknown | no-source | source-found | start-failed |
    # error. noA2dpSource is true only after a successful enumeration
    # proves there is no usable source; an enumeration exception is
    # "unknown/error", never silently relabelled as no source.
    "a2dpStatus": "unknown", "a2dpSources": 0,
    "a2dpStartedSources": 0, "noA2dpSource": False,
    "title": "", "artist": "", "album": "", "playing": False,
    "duration": 0, "elapsed": 0, "ams": False, "lastControl": "",
    "ducked": False, "duckLevel": 1.0, "duckDetail": "",
    "volume": None, "volumeDetail": "",
    "lastEvent": "",
    "errors": {channel: "" for channel in ERROR_CHANNELS},
    "error": "",
}
_lock = threading.RLock()


def error_summary(errors):
    return "; ".join(f"{channel}: {errors[channel]}"
                     for channel in ERROR_CHANNELS if errors.get(channel))


def emit():
    with _lock:
        snapshot = dict(state)
        snapshot["devices"] = list(state["devices"])
        snapshot["errors"] = dict(state["errors"])
        sys.stdout.write(json.dumps({"event": "state", **snapshot}) + "\n")
        sys.stdout.flush()


def set_state(**kw):
    with _lock:
        changed = False
        for k, v in kw.items():
            if k == "errors":
                merged = dict(state["errors"])
                merged.update(v or {})
                v = merged
            if state.get(k) != v:
                state[k] = v
                changed = True
        summary = error_summary(state["errors"])
        if state.get("error") != summary:
            state["error"] = summary
            changed = True
        if changed:
            emit()
        return changed


def set_error(channel, message):
    """Update one diagnostic channel without touching the others."""
    if channel not in ERROR_CHANNELS:
        raise ValueError(f"unknown BT error channel: {channel}")
    return set_state(errors={channel: str(message or "")})


def parse_entity_update(data):
    """AMS EntityUpdate notification: [entity, attr, flags, value...].
    Pure function (unit-tested headless). Returns dict of state updates."""
    if not data or len(data) < 3:
        return {}
    entity, attr = data[0], data[1]
    value = bytes(data[3:]).decode("utf-8", "replace")
    out = {}
    if entity == 2:  # Track
        if attr == 0:
            out["artist"] = value
        elif attr == 1:
            out["album"] = value
        elif attr == 2:
            out["title"] = value
        elif attr == 3:
            try:
                out["duration"] = float(value)
            except ValueError:
                pass
    elif entity == 0 and attr == 1:  # Player PlaybackInfo "state,rate,elapsed"
        parts = value.split(",")
        if parts:
            out["playing"] = parts[0].strip() == "1"
        if len(parts) > 2:
            try:
                out["elapsed"] = float(parts[2])
            except ValueError:
                pass
    return out


def parse_entity_attribute(entity, attr, data):
    """AMS Entity Attribute read: raw value bytes for one
    [entity, attr] (no header). Subscribing does not replay current
    values, so initial title/artist come from here."""
    if data is None:
        return {}
    return parse_entity_update(bytes([entity, attr, 0]) + bytes(data))


def buffer_bytes(buf):
    """WinRT IBuffer -> bytes. IBuffer supports the buffer protocol
    in pywinrt; DataReader.read_bytes() instead takes a writable
    array to fill (passing the length int was the 2026-12-21
    'UInt8 ... not in int' decode failure on the Dell)."""
    try:
        return bytes(buf)
    except Exception:
        from winrt.windows.storage.streams import DataReader
        reader = DataReader.from_buffer(buf)
        out = bytearray(reader.unconsumed_buffer_length)
        reader.read_bytes(out)
        return bytes(out)


def session_volume_target(wheel, duck_wanted, duck_level, original):
    """WASAPI A2DP SNK session scalar for the SYNC volume wheel.

    Wheel (0..1, SYNC 0-30 scale) is the base level, exactly like
    the USB media element (a.volume = state.volume). Samantha/
    ringtone/call/crash duck multiplies it by duck_level (0.25),
    so turning the wheel during a duck moves the ducked level
    too and unduck lands on the new wheel level, never a stale
    pre-duck original. wheel=None (app has not sent one yet)
    keeps the legacy duck-only behaviour: duck scales the
    session's own original, unduck restores it exactly."""
    factor = duck_level if duck_wanted else 1.0
    base = original if wheel is None else wheel
    return min(1.0, max(0.0, base * factor))


def recovery_delay(attempt):
    """Backoff before the next dropout-recovery attempt.

    attempt is the 0-based count of consecutive failed/unstable
    recoveries: 5, 10, 20, 40, then capped at 60s. The first
    recovery after a stable stream is immediate (attempt reset);
    this only spaces retries so a dead adapter/endpoint is not
    hammered -- and the phone BT icon not flapped -- every few
    seconds forever."""
    return min(60.0, 5.0 * (2 ** max(0, int(attempt))))


class Backend:
    def __init__(self):
        self.conns = {}          # device_id -> AudioPlaybackConnection
        self.started_ids = set() # device_ids whose StartAsync succeeded
        self.names = {}          # device_id -> name
        self.open_wanted = False
        self.publisher = None
        self.ams_device = None
        self.ams_remote = None
        self.ams_chars = []
        self.ams_service = None
        self.autoplay_pending = False  # BT source selected: play on AMS connect
        # Samantha/ringtone duck: TURN DOWN, never pause . WASAPI session volume of this
        # process's A2DP stream; originals saved for exact restore.
        self.duck_wanted = False
        self.duck_level = 0.25
        self._duck_saved = {}   # key -> (kind, original scalar)
        self._duck_task = None
        # Volume wheel tie : the A2DP SNK
        # session scalar follows the SYNC wheel (state.volume
        # 0..1) like the USB media element does, duck factor on
        # top. None until the app sends its first wheel level;
        # retained across source away/back, dropout recovery and
        # theme reboot, applied on every (re)open. Originals are
        # saved in _duck_saved (shared) and restored on close/
        # quit so the Windows mixer is not left altered.
        self.volume_wanted = None
        self.quit = False
        self._reopening = set()  # device_ids mid silent-fix/recovery
        # Dropout recovery with backoff :
        # plain OpenAsync on the same spontaneously-closed
        # connection retried every 8s forever and could never
        # heal a dead endpoint. Recovery now dispose/recreate/
        # Start/Open, spaced by recovery_delay(); attempts reset
        # only after a stream stayed open >=60s, so rapid
        # open->drop flapping backs off instead of spinning.
        self._recovery_attempts = {}  # device_id -> consecutive fails
        self._recovery_next = {}      # device_id -> monotonic due
        self._opened_since = {}       # device_id -> monotonic
        self._publisher_restart_at = 0.0
        # Drop-flap fixes :
        #  * silent-fix close/reopen ran on EVERY fresh open incl.
        #    dropout recovery, deliberately breaking a recovered
        #    stream 1.2s later (16:41:48Z drop 3.7s after open,
        #    16:58:52Z silent-fix OpenAsync status 2). Once per
        #    device per backend lifetime now.
        #  * one enumeration miss disposed (closed) the live
        #    connection. Debounce: 3 consecutive misses (~15s).
        self._silent_fixed = set()
        self._gone_misses = {}
        self._publisher_wanted = True

    # ---------- A2DP sink ----------
    async def a2dp_loop(self):
        from winrt.windows.devices.enumeration import DeviceInformation
        from winrt.windows.media.audio import AudioPlaybackConnection
        while not self.quit:
            try:
                selector = AudioPlaybackConnection.get_device_selector()
                # pywinrt overload name: the plain find_all_async is
                # the no-arg/DeviceClass overload, not AQS-string.
                infos = list(await DeviceInformation.find_all_async_aqs_filter(selector))
                seen = set()
                create_failures = 0
                start_failures = []
                for info in infos:
                    seen.add(info.id)
                    self.names[info.id] = info.name or ""
                    if info.id in self.conns or info.id in self._reopening:
                        continue
                    conn = AudioPlaybackConnection.try_create_from_id(info.id)
                    if conn is None:
                        create_failures += 1
                        continue
                    self.conns[info.id] = conn
                    conn.add_state_changed(self._on_conn_state)
                    try:
                        # Start on SYNC open: advertise sink to the
                        # already-paired phone .
                        await conn.start_async()
                    except Exception as e:
                        # Do not leave a half-started connection in
                        # self.conns: that would suppress every retry
                        # and make the failure look like "no source".
                        start_failures.append(
                            f"{self.names.get(info.id) or info.id}: {e}")
                        self._dispose(info.id)
                        continue
                    self.started_ids.add(info.id)
                    if (self.open_wanted
                            and time.monotonic()
                            >= self._recovery_next.get(info.id, 0)):
                        # (Backoff gate: a recreated connection
                        # during recovery backoff only Starts --
                        # advertising -- and the recovery block
                        # below opens it when due, so enumeration
                        # cannot bypass the backoff.)
                        self.autoplay_pending = True
                        ok, detail = await self._open_with_silent_fix(info.id)
                        set_state(opened=ok,
                                  device=(self.names.get(info.id, "")
                                          if ok else state["device"]),
                                  errors={"open": "" if ok else detail})
                        if ok and (self.duck_wanted
                                   or self.volume_wanted is not None):
                            self._schedule_volume_apply()
                for dev_id in seen:
                    self._gone_misses.pop(dev_id, None)
                for gone_id in [dev_id for dev_id in self.conns
                                if dev_id not in seen]:
                    misses = self._gone_misses.get(gone_id, 0) + 1
                    self._gone_misses[gone_id] = misses
                    if misses >= 3:
                        set_state(lastEvent=(
                            f"dispose gone x{misses} "
                            f"{self.names.get(gone_id, gone_id)}"))
                        self._dispose(gone_id)
                        self._gone_misses.pop(gone_id, None)
                    else:
                        set_state(lastEvent=(
                            f"enumeration miss x{misses} "
                            f"{self.names.get(gone_id, gone_id)} "
                            "(keeping connection)"))
                for gone_id in [dev_id for dev_id in self.names
                                if dev_id not in seen
                                and dev_id not in self.conns]:
                    self.names.pop(gone_id, None)

                # Dropout recovery (Dell live 2026-12-21):
                # opened flipped true->false spontaneously and
                # audio fell back to the phone speaker while AMS
                # controls kept working. Plain OpenAsync on the
                # same closed connection every 8s could not heal
                # a dead endpoint (status 3 forever) and flapped
                # the phone BT icon. Now: dispose/recreate/
                # Start/Open, first attempt immediate after a
                # stable stream, retries backed off 5/10/20/40/
                # 60s. No silent-fix: that would close the
                # just-recovered stream again.
                if self.open_wanted:
                    for dev_id in list(self.conns):
                        if dev_id in self._reopening:
                            continue
                        if dev_id not in self.started_ids:
                            continue
                        try:
                            closed = int(self.conns[dev_id].state) == 0
                        except Exception:
                            closed = False
                        if not closed:
                            continue
                        now = time.monotonic()
                        if now < self._recovery_next.get(dev_id, 0):
                            continue
                        attempt = self._recovery_attempts.get(
                            dev_id, 0)
                        self.autoplay_pending = True
                        set_state(lastEvent=(
                            "dropout recovery dispose/recreate/"
                            f"Start/Open attempt {attempt + 1} "
                            f"{self.names.get(dev_id, dev_id)}"))
                        ok, detail = await self._recover_one(dev_id)
                        if ok:
                            # Keep the attempt count until the
                            # stream proves stable (>=60s, see
                            # _on_conn_state); a drop seconds
                            # later backs off from here.
                            self._recovery_next.pop(dev_id, None)
                        else:
                            delay = recovery_delay(attempt)
                            self._recovery_attempts[dev_id] = (
                                attempt + 1)
                            self._recovery_next[dev_id] = (
                                time.monotonic() + delay)
                            detail = (f"{detail}; next recovery "
                                      f"in {delay:.0f}s")
                        set_state(
                            opened=ok,
                            device=(self.names.get(dev_id, "")
                                    if ok else state["device"]),
                            errors={"open": "" if ok else
                                    f"dropout recovery: {detail}"})
                        if ok and (self.duck_wanted
                                   or self.volume_wanted is not None):
                            self._schedule_volume_apply()

                devices = sorted(set(
                    self.names[dev_id] for dev_id in self.conns
                    if self.names.get(dev_id)))
                # Sources row shows the connected device name; an
                # enumerated paired A2DP source counts even if its
                # StartAsync hiccuped, so fall back to info names.
                # Selector empty (nothing paired/available) -> ""
                # -> OEM "BT Stereo" in AS.
                device = next(
                    (self.names[dev_id] for dev_id in self.conns
                     if self.names.get(dev_id)),
                    next((self.names[dev_id] for dev_id in seen
                          if self.names.get(dev_id)), ""))
                started_count = len(self.started_ids & set(self.conns))
                if not infos:
                    status = "no-source"
                    a2dp_error = ("no A2DP source found "
                                  "(AudioPlaybackConnection selector "
                                  "returned 0 paired sources)")
                elif not self.conns and create_failures:
                    status = "no-source"
                    a2dp_error = ("no usable A2DP source "
                                  f"({len(infos)} enumerated, "
                                  "try_create_from_id returned None "
                                  f"for {create_failures})")
                elif start_failures and not started_count:
                    status = "start-failed"
                    a2dp_error = ("A2DP StartAsync failed for "
                                  + "; ".join(start_failures))
                elif start_failures or create_failures:
                    status = "source-found"
                    details = []
                    if create_failures:
                        details.append(
                            f"try_create_from_id returned None for "
                            f"{create_failures} of {len(infos)} sources")
                    if start_failures:
                        details.append("StartAsync failed for "
                                       + "; ".join(start_failures))
                    a2dp_error = "; ".join(details)
                else:
                    status = "source-found"
                    a2dp_error = ""
                set_state(
                    available=True,
                    started=started_count > 0,
                    opened=state["opened"] and started_count > 0,
                    devices=devices, device=device,
                    a2dpStatus=status, a2dpSources=len(infos),
                    a2dpStartedSources=started_count,
                    noA2dpSource=(status == "no-source"),
                    errors={"a2dp": a2dp_error})
                # Session can appear after the apply retry window
                # (slow autoplay / adapter recovery): keep trying
                # on the enumeration cadence until it lands.
                if (self.open_wanted and state["opened"]
                        and (self.volume_wanted is not None
                             or self.duck_wanted)
                        and state["errors"].get("volume")):
                    self._schedule_volume_apply()
            except Exception as e:  # adapter/driver/API absence: report, retry
                set_state(available=False, started=False, opened=False,
                          a2dpStatus="error", noA2dpSource=False,
                          errors={"a2dp": f"enumerate/start: {e}"})
            await asyncio.sleep(5)

    def _on_conn_state(self, conn, _args):
        try:
            # AudioPlaybackConnectionState: Closed=0, Opened=1
            opened = int(conn.state) == 1
        except Exception as e:
            opened = False
            set_error("open", f"connection state read failed: {e}")
        dev_id = next((k for k, v in self.conns.items()
                       if v is conn), None)
        if dev_id is not None:
            if opened:
                self._opened_since.setdefault(
                    dev_id, time.monotonic())
            else:
                since = self._opened_since.pop(dev_id, None)
                if (since is not None
                        and time.monotonic() - since >= 60):
                    # Stable stream: next drop recovers
                    # immediately, backoff starts over.
                    self._recovery_attempts.pop(dev_id, None)
                    self._recovery_next.pop(dev_id, None)
        set_state(opened=opened and self.open_wanted,
                  lastEvent=f"conn-state {'opened' if opened else 'closed'}")

    async def _open_one(self, device_id):
        """Returns (ok, diagnostic). Caller aggregates multiple
        sources so one success is not overwritten by another failure."""
        conn = self.conns.get(device_id)
        name = self.names.get(device_id, "") or device_id
        if conn is None:
            return False, f"{name}: connection disappeared before OpenAsync"
        try:
            result = await conn.open_async()
            # AudioPlaybackConnectionOpenResultStatus.Success = 0
            status = int(result.status)
            if status == 0:
                self._opened_since.setdefault(
                    device_id, time.monotonic())
                return True, ""
            return False, f"{name}: OpenAsync status {result.status} ({status})"
        except Exception as e:
            return False, f"{name}: OpenAsync failed: {e}"

    async def _open_with_silent_fix(self, device_id):
        """Windows A2DP sink 'connected but no sound' on first
        connection (Dell live 2026-12-21: opened=true, phone routed
        to PC, silent): 1.2s after first successful OpenAsync, close
        and immediately reopen once -- the documented workaround
        automated by AudioPlaybackConnector forks. Applied to every
        fresh connection (source switch / resume / device appears),
        skipped if already opened."""
        conn = self.conns.get(device_id)
        try:
            if conn is not None and int(conn.state) == 1:
                return True, ""
        except Exception:
            pass
        if device_id in self._silent_fixed:
            # Already done once this backend lifetime: plain open.
            # Repeating it flapped the route (icon cut, audio fell
            # back to phone speaker) on every recovery/reselect.
            return await self._open_one(device_id)
        ok, detail = await self._open_one(device_id)
        if not ok:
            return ok, detail
        self._silent_fixed.add(device_id)
        set_state(lastEvent=(
            "silent-fix close/reopen (once) "
            f"{self.names.get(device_id, device_id)}"))
        await asyncio.sleep(1.2)
        if self.quit or not self.open_wanted:
            return True, ""
        name = self.names.get(device_id, "") or device_id
        self._reopening.add(device_id)
        try:
            self._dispose(device_id)
            from winrt.windows.media.audio import AudioPlaybackConnection
            conn = AudioPlaybackConnection.try_create_from_id(device_id)
            if conn is None:
                return False, f"{name}: silent-fix reopen create returned None"
            self.conns[device_id] = conn
            conn.add_state_changed(self._on_conn_state)
            await conn.start_async()
            self.started_ids.add(device_id)
            ok, detail = await self._open_one(device_id)
            if not ok:
                return False, f"silent-fix reopen: {detail}"
            return True, ""
        except Exception as e:
            return False, f"{name}: silent-fix reopen failed: {e}"
        finally:
            self._reopening.discard(device_id)

    def _dispose(self, device_id):
        self.started_ids.discard(device_id)
        conn = self.conns.pop(device_id, None)
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass

    async def _recover_one(self, device_id):
        """Dropout recovery: dispose the closed connection and
        recreate it fresh -- try_create_from_id, StartAsync,
        OpenAsync. A spontaneously-closed AudioPlaybackConnection
        can be a dead endpoint that plain OpenAsync never revives
        (Dell live: status 3 repeated); a fresh connection is the
        same sequence that works on source select. Caller owns
        backoff timing. Returns (ok, diagnostic)."""
        name = self.names.get(device_id, "") or device_id
        self._reopening.add(device_id)
        try:
            self._dispose(device_id)
            from winrt.windows.media.audio import AudioPlaybackConnection
            conn = AudioPlaybackConnection.try_create_from_id(device_id)
            if conn is None:
                return False, (f"{name}: recovery recreate "
                               "returned None")
            self.conns[device_id] = conn
            conn.add_state_changed(self._on_conn_state)
            await conn.start_async()
            self.started_ids.add(device_id)
            ok, detail = await self._open_one(device_id)
            if not ok:
                return False, f"recovery Start/Open: {detail}"
            return True, ""
        except Exception as e:
            # Leave no half-started connection behind: next
            # backoff attempt (or enumeration) recreates clean.
            self._dispose(device_id)
            return False, (f"{name}: recovery dispose/recreate/"
                           f"Start/Open failed: {e}")
        finally:
            self._reopening.discard(device_id)

    async def open(self):
        self.open_wanted = True
        # Manual source select is immediate: never make the user
        # wait out a dropout backoff he did not cause.
        self._recovery_attempts.clear()
        self._recovery_next.clear()
        if not self.conns:
            # Explicit, current-state diagnostic: selecting Bluetooth
            # Audio with no enumerated/usable source is not a silent
            # no-op and is distinct from the A2DP enumeration error.
            if state["noA2dpSource"]:
                detail = ("open requested but no A2DP source is "
                          "available to open")
            elif state["a2dpStatus"] == "error":
                detail = ("open requested but A2DP enumeration is in "
                          "error; see errors.a2dp")
            else:
                detail = ("open requested before any A2DP source has "
                          "been enumerated/started")
            set_state(opened=False, errors={"open": detail})
            emit()
            return
        results = []
        opened_device = ""
        for device_id in list(self.conns):
            ok, detail = await self._open_with_silent_fix(device_id)
            results.append((ok, detail))
            if ok and not opened_device:
                opened_device = self.names.get(device_id, "")
        opened = any(ok for ok, _ in results)
        failures = [detail for ok, detail in results if not ok and detail]
        set_state(opened=opened,
                  device=opened_device or state["device"],
                  errors={"open": "" if opened else "; ".join(failures)})
        emit()
        if opened:
            # Switching to Bluetooth Audio auto-presses play , like a car. AMS may connect after A2DP:
            # pending flag fires play on AMS connect instead.
            self.autoplay_pending = True
            await self._maybe_autoplay()
            if self.duck_wanted or self.volume_wanted is not None:
                self._schedule_volume_apply()

    # ---------- Samantha/ringtone duck (volume, never pause) ----------
    def _wasapi_sessions(self):
        """Return (own, inventory, call, release).

        own: [(key, ISimpleAudioVolume ptr)] for the A2DP sink
        session(s) to duck; caller must Release each ptr.
        inventory: short strings describing every session seen
        (flow/pid/name/state) for launch.log diagnosis.

        The AudioPlaybackConnection stream is a session of the
        process that opened it, but it surfaces under CAPTURE on
        the Bluetooth sink's own capture endpoint -- NOT on the
        default capture endpoint  and not
        necessarily on the default render endpoint either. The
        first duck build enumerated only the two default
        endpoints, never found our session, and fell back to
        ducking the render ENDPOINT volume, which Samantha
        shares: music went down and Samantha went down with it
        . So enumerate sessions on EVERY
        active/unplugged endpoint, both flows. Session match is
        by "A2DP SNK" display name (the stream is owned by
        Windows' audio engine, not this backend -- live
        inventory 2026-12-21), own PID as fallback. Endpoint
        volume is never touched again.
        COM via ctypes; no extra dependency in the bundle."""
        import ctypes
        from ctypes import wintypes
        ole32 = ctypes.windll.ole32
        ole32.CoInitializeEx(None, 0)  # STA; S_FALSE if already init

        class GUID(ctypes.Structure):
            _fields_ = [("d1", wintypes.DWORD), ("d2", wintypes.WORD),
                        ("d3", wintypes.WORD), ("d4", ctypes.c_ubyte * 8)]

        def guid(text):
            u = uuid.UUID(text)
            return GUID(u.time_low, u.time_mid, u.time_hi_version,
                        (ctypes.c_ubyte * 8).from_buffer_copy(u.bytes[8:]))

        def call(ptr, index, restype, argtypes, *args):
            vtbl = ctypes.cast(ptr, ctypes.POINTER(ctypes.c_void_p))[0]
            fn = ctypes.cast(
                ctypes.cast(vtbl, ctypes.POINTER(ctypes.c_void_p))[index],
                ctypes.CFUNCTYPE(restype, ctypes.c_void_p, *argtypes))
            return fn(ptr, *args)

        def release(ptr):
            if ptr:
                call(ptr, 2, wintypes.ULONG, [])

        def qi(ptr, iid_text):
            out = ctypes.c_void_p()
            hr = call(ptr, 0, ctypes.c_long,
                      [ctypes.POINTER(GUID), ctypes.POINTER(ctypes.c_void_p)],
                      ctypes.byref(guid(iid_text)), ctypes.byref(out))
            return out.value if hr == 0 else None

        def wstr(ptr_holder):
            text = ptr_holder.value or ""
            if ptr_holder.value:
                ole32.CoTaskMemFree(ptr_holder)
            return text

        CLSID_ENUM = "{BCDE0395-E52F-467C-8E3D-C4579291692E}"
        IID_ENUM = "{A95664D2-9614-4F35-A746-DE8DB63617E6}"
        IID_MGR2 = "{77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F}"
        IID_CTRL2 = "{BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D}"
        IID_SIMPLE = "{87CE5498-68D6-44E5-9215-6DA47EF883D8}"
        CLSCTX_ALL = 23
        # DEVICE_STATE_ACTIVE | DEVICE_STATE_UNPLUGGED: the BT
        # sink capture endpoint can report unplugged between
        # streams; disabled/not-present endpoints have no live
        # sessions worth ducking.
        STATE_MASK = 0x1 | 0x8
        enumerator = ctypes.c_void_p()
        hr = ole32.CoCreateInstance(
            ctypes.byref(guid(CLSID_ENUM)), None, CLSCTX_ALL,
            ctypes.byref(guid(IID_ENUM)), ctypes.byref(enumerator))
        if hr != 0 or not enumerator.value:
            raise OSError(f"MMDeviceEnumerator create hr=0x{hr & 0xffffffff:08x}")
        own = []        # (key, volume_ptr) -- caller releases
        inventory = []
        try:
            seen = set()
            for flow in (0, 1):        # eRender, eCapture
                collection = ctypes.c_void_p()
                # IMMDeviceEnumerator::EnumAudioEndpoints (vtbl 3)
                hr = call(enumerator.value, 3, ctypes.c_long,
                          [ctypes.c_int, wintypes.DWORD,
                           ctypes.POINTER(ctypes.c_void_p)],
                          flow, STATE_MASK, ctypes.byref(collection))
                if hr != 0 or not collection.value:
                    continue
                try:
                    ep_count = ctypes.c_uint()
                    call(collection.value, 3, ctypes.c_long,
                         [ctypes.POINTER(ctypes.c_uint)],
                         ctypes.byref(ep_count))
                    for e in range(ep_count.value):
                        device = ctypes.c_void_p()
                        # IMMDeviceCollection::Item (vtbl 4)
                        hr = call(collection.value, 4, ctypes.c_long,
                                  [ctypes.c_uint,
                                   ctypes.POINTER(ctypes.c_void_p)],
                                  e, ctypes.byref(device))
                        if hr != 0 or not device.value:
                            continue
                        try:
                            ep_id_holder = ctypes.c_wchar_p()
                            # IMMDevice::GetId (vtbl 5)
                            call(device.value, 5, ctypes.c_long,
                                 [ctypes.POINTER(ctypes.c_wchar_p)],
                                 ctypes.byref(ep_id_holder))
                            ep_id = wstr(ep_id_holder) or f"ep{e}"
                            mgr = ctypes.c_void_p()
                            hr = call(device.value, 3, ctypes.c_long,
                                      [ctypes.POINTER(GUID), wintypes.DWORD,
                                       ctypes.c_void_p,
                                       ctypes.POINTER(ctypes.c_void_p)],
                                      ctypes.byref(guid(IID_MGR2)),
                                      CLSCTX_ALL, None, ctypes.byref(mgr))
                            if hr != 0 or not mgr.value:
                                continue
                            try:
                                enum = ctypes.c_void_p()
                                hr = call(mgr.value, 5, ctypes.c_long,
                                          [ctypes.POINTER(ctypes.c_void_p)],
                                          ctypes.byref(enum))
                                if hr != 0 or not enum.value:
                                    continue
                                try:
                                    count = ctypes.c_int()
                                    call(enum.value, 3, ctypes.c_long,
                                         [ctypes.POINTER(ctypes.c_int)],
                                         ctypes.byref(count))
                                    for i in range(count.value):
                                        ctrl = ctypes.c_void_p()
                                        hr = call(
                                            enum.value, 4, ctypes.c_long,
                                            [ctypes.c_int,
                                             ctypes.POINTER(
                                                 ctypes.c_void_p)],
                                            i, ctypes.byref(ctrl))
                                        if hr != 0 or not ctrl.value:
                                            continue
                                        try:
                                            ctrl2 = qi(ctrl.value,
                                                       IID_CTRL2)
                                            if not ctrl2:
                                                continue
                                            try:
                                                pid = wintypes.DWORD()
                                                # GetProcessId (vtbl 14)
                                                call(
                                                    ctrl2, 14, ctypes.c_long,
                                                    [ctypes.POINTER(
                                                        wintypes.DWORD)],
                                                    ctypes.byref(pid))
                                                name_h = ctypes.c_wchar_p()
                                                # GetDisplayName (vtbl 4
                                                # on IAudioSessionControl)
                                                call(
                                                    ctrl.value, 4,
                                                    ctypes.c_long,
                                                    [ctypes.POINTER(
                                                        ctypes.c_wchar_p)],
                                                    ctypes.byref(name_h))
                                                name = wstr(name_h)
                                                sess_state = ctypes.c_int()
                                                # GetState (vtbl 3):
                                                # 0 inactive 1 active
                                                # 2 expired
                                                call(
                                                    ctrl.value, 3,
                                                    ctypes.c_long,
                                                    [ctypes.POINTER(
                                                        ctypes.c_int)],
                                                    ctypes.byref(sess_state))
                                                inventory.append(
                                                    f"{'render' if flow == 0 else 'capture'}"
                                                    f"/pid={pid.value}"
                                                    f"/{name or '?'}"
                                                    f"/state={sess_state.value}")
                                                # The A2DP stream session
                                                # is NOT owned by this
                                                # backend: live inventory
                                                # 2026-12-21 showed
                                                # render/pid=3184/
                                                # "Microphone "/
                                                # state=1 while backend
                                                # pid=30760 had no
                                                # session at all --
                                                # Windows' audio engine
                                                # owns the sink stream.
                                                # Match by the A2DP SNK
                                                # session name (scoped
                                                # to the connected
                                                # device when known),
                                                # plus our own PID as a
                                                # fallback. Expired
                                                # sessions (state 2)
                                                # are dead, skip.
                                                device_name = state["device"]
                                                is_a2dp_snk = (
                                                    "A2DP SNK" in name
                                                    and sess_state.value != 2
                                                    and (not device_name
                                                         or device_name
                                                         in name))
                                                if (pid.value != os.getpid()
                                                        and not is_a2dp_snk):
                                                    continue
                                                inst_h = ctypes.c_wchar_p()
                                                # GetSessionInstance-
                                                # Identifier (vtbl 13)
                                                call(
                                                    ctrl2, 13, ctypes.c_long,
                                                    [ctypes.POINTER(
                                                        ctypes.c_wchar_p)],
                                                    ctypes.byref(inst_h))
                                                inst = wstr(inst_h)
                                                key = (f"session:{flow}:"
                                                       f"{ep_id}:{inst or i}")
                                                if key in seen:
                                                    continue
                                                seen.add(key)
                                                vol = qi(ctrl.value,
                                                         IID_SIMPLE)
                                                if vol:
                                                    own.append((key, vol))
                                            finally:
                                                release(ctrl2)
                                        finally:
                                            release(ctrl.value)
                                finally:
                                    release(enum.value)
                            finally:
                                release(mgr.value)
                        finally:
                            release(device.value)
                finally:
                    release(collection.value)
        finally:
            release(enumerator.value)
        return own, inventory, call, release

    def _volume_apply(self):
        """Set ONLY the A2DP SNK session(s) to the wheel level
        (x duck factor while ducked). Returns (applied, detail).
        Originals saved once per session so re-apply (session
        recreated by reopen, wheel moved mid-duck) never saves
        an already-scaled value as the restore target.

        SESSION-ONLY, no endpoint fallback: endpoint volume is
        shared with Samantha/Electron, so scaling it turns her
        down too . If our session cannot
        be found, music stays as-is; the inventory in detail/
        launch.log shows exactly which sessions Windows exposed.
        Enforced only while Bluetooth Audio is the selected
        source (open_wanted): moving the wheel on USB must not
        reach into the BT session in the Windows mixer, and a
        late unduck/volume racing source-away close must not
        re-scale a session close() just restored."""
        import ctypes
        if not self.open_wanted:
            return False, "BT source not selected; wheel level retained"
        sessions, inventory, call, release = self._wasapi_sessions()
        applied = []
        try:
            for key, vol in sessions:
                cur = ctypes.c_float()
                hr = call(vol, 4, ctypes.c_long,
                          [ctypes.POINTER(ctypes.c_float)], ctypes.byref(cur))
                if hr != 0:
                    continue
                if key not in self._duck_saved:
                    self._duck_saved[key] = ("session", cur.value)
                target = session_volume_target(
                    self.volume_wanted, self.duck_wanted,
                    self.duck_level, self._duck_saved[key][1])
                hr = call(vol, 3, ctypes.c_long,
                          [ctypes.c_float, ctypes.c_void_p], target, None)
                if hr == 0:
                    applied.append(key)
            if applied:
                return True, (f"session-only duck/volume {len(applied)} "
                              f"wheel={self.volume_wanted} "
                              f"ducked={self.duck_wanted} "
                              f"level={self.duck_level} "
                              f"sessions={inventory[:12]}")
            return False, ("no A2DP SNK audio session found "
                           f"(backend pid={os.getpid()}) on any "
                           f"endpoint; sessions={inventory[:12]}")
        finally:
            for _key, vol in sessions:
                release(vol)

    # Back-compat name: duck and wheel share one apply path.
    _duck_apply = _volume_apply

    def _duck_restore(self):
        """Restore every saved session original exactly.
        Sessions that vanished (source away / reopen) need no
        restore -- their replacement starts at full volume and
        gets the wheel level applied on open."""
        import ctypes
        if not self._duck_saved:
            return "nothing saved"
        sessions, _inventory, call, release = self._wasapi_sessions()
        restored = []
        try:
            for key, vol in sessions:
                saved = self._duck_saved.get(key)
                if saved:
                    hr = call(vol, 3, ctypes.c_long,
                              [ctypes.c_float, ctypes.c_void_p],
                              saved[1], None)
                    if hr == 0:
                        restored.append(key)
        finally:
            for _key, vol in sessions:
                release(vol)
            self._duck_saved = {}
        return f"restored {len(restored)} session(s)"

    def _schedule_volume_apply(self):
        if self._duck_task and not self._duck_task.done():
            return
        self._duck_task = asyncio.create_task(self._volume_loop())

    async def volume(self, level):
        """SYNC volume wheel level (0..1). Retained even while
        BT is not the selected source; applied on select/open
        and live on every wheel move while BT plays."""
        try:
            level = float(level)
        except (TypeError, ValueError):
            return
        self.volume_wanted = min(1.0, max(0.0, level))
        set_state(volume=self.volume_wanted)
        emit()
        if self.open_wanted:
            self._schedule_volume_apply()

    async def duck(self, level=0.25):
        try:
            level = float(level)
        except (TypeError, ValueError):
            level = 0.25
        self.duck_level = min(1.0, max(0.0, level))
        self.duck_wanted = True
        self._schedule_volume_apply()

    async def _volume_loop(self):
        # Session may appear a beat after OpenAsync/autoplay;
        # retry session-only for ~3s. NEVER endpoint fallback
        # (shared with Samantha). Re-reads wheel/duck each pass
        # so a wheel move mid-retry lands on the newest level.
        detail = ""
        for attempt in range(10):
            if self.quit or not self.open_wanted:
                return
            if not self.duck_wanted and self.volume_wanted is None:
                return
            snapshot = (self.volume_wanted, self.duck_wanted,
                        self.duck_level)
            try:
                applied, detail = self._volume_apply()
            except Exception as e:
                applied, detail = False, f"volume/duck failed: {e}"
            if applied and snapshot != (self.volume_wanted,
                                        self.duck_wanted,
                                        self.duck_level):
                continue  # wheel/duck moved mid-apply: newest wins
            if applied:
                set_state(ducked=self.duck_wanted,
                          duckLevel=(self.duck_level
                                     if self.duck_wanted else 1.0),
                          duckDetail=detail, volumeDetail=detail,
                          errors={"duck": "", "volume": ""})
                emit()
                return
            await asyncio.sleep(0.3)
        errors = {"volume": detail}
        if self.duck_wanted:
            errors["duck"] = detail
        set_state(ducked=False, duckDetail=detail,
                  volumeDetail=detail, errors=errors)
        emit()

    # Back-compat name for the shared apply loop.
    _duck_loop = _volume_loop

    async def unduck(self):
        self.duck_wanted = False
        if self.volume_wanted is not None and self.open_wanted:
            # Unduck lands on the current wheel level (which may
            # have moved during the duck), not the pre-duck
            # original. Saved originals stay for close/quit.
            set_state(ducked=False, duckLevel=1.0)
            emit()
            self._schedule_volume_apply()
            return
        try:
            detail = self._duck_restore()
            set_state(ducked=False, duckLevel=1.0,
                      duckDetail=detail, errors={"duck": ""})
        except Exception as e:
            set_state(ducked=False, duckDetail=f"unduck failed: {e}",
                      errors={"duck": f"unduck failed: {e}"})
        emit()

    async def close(self):
        """Source switched away: close the stream, keep StartAsync
        advertisement (recreated connections re-Start) so returning
        to Bluetooth Audio reconnects like a car."""
        self.open_wanted = False
        self.autoplay_pending = False
        self.duck_wanted = False
        self._recovery_attempts.clear()
        self._recovery_next.clear()
        self._opened_since.clear()
        try:
            # Never leave our session turned down / wheel-scaled
            # in the Windows mixer after source-away. Wheel level
            # itself is retained and re-applied on return.
            detail = self._duck_restore()
            set_state(ducked=False, duckLevel=1.0,
                      duckDetail=detail, volumeDetail=detail,
                      errors={"duck": "", "volume": ""})
        except Exception as e:
            set_state(ducked=False, duckLevel=1.0,
                      duckDetail=f"close restore failed: {e}",
                      errors={"duck": f"close restore failed: {e}"})
        for device_id in list(self.conns):
            self._dispose(device_id)
        set_state(opened=False, started=False, a2dpStartedSources=0,
                  errors={"open": ""})
        emit()

    # ---------- AMS (title/artist/controls) ----------
    def start_publisher(self):
        """BLE advertisement soliciting AMS (128-bit service
        solicitation data section, type 0x15) so the paired iPhone
        connects/offers AMS. Best-effort: central connect below is
        the other path; either may be the one iOS answers."""
        try:
            from winrt.windows.devices.bluetooth.advertisement import (
                BluetoothLEAdvertisementPublisher,
                BluetoothLEAdvertisementDataSection,
                BluetoothLEAdvertisementFlags)
            from winrt.windows.storage.streams import DataWriter
            writer = DataWriter()
            writer.write_bytes(AMS_SERVICE.bytes_le)
            section = BluetoothLEAdvertisementDataSection(0x15, writer.detach_buffer())
            self.publisher = BluetoothLEAdvertisementPublisher()
            adv = self.publisher.advertisement
            adv.data_sections.append(section)
            try:
                adv.flags = (BluetoothLEAdvertisementFlags
                             .GENERAL_DISCOVERABLE_MODE)
            except Exception:
                pass
            self.publisher.add_status_changed(
                lambda pub, args: set_error(
                    "amsAdvertise",
                    "" if int(args.status) == 2 else
                    f"advertisement status {args.status} ({int(args.status)})"))
            self.publisher.start()
            set_error("amsAdvertise", "")
        except Exception as e:
            set_error("amsAdvertise", f"advertisement failed: {e}")

    async def ams_loop(self):
        while not self.quit:
            # AMS solicitation publisher aborted live (status 5
            # from 15:50:54Z onward, never recovered): restart
            # it when Stopped(4)/Aborted(5), 15s guard.
            # Once AMS is connected, stop BLE solicitation
            # advertising: constant advertising on the combo
            # Realtek radio is needless churn next to A2DP.
            # Restart below when AMS drops.
            self._publisher_wanted = self.ams_remote is None
            if not self._publisher_wanted and self.publisher is not None:
                try:
                    if int(self.publisher.status) == 2:
                        self.publisher.stop()
                        set_state(lastEvent="ams connected: "
                                            "advertising stopped")
                except Exception:
                    pass
            try:
                if self._publisher_wanted and (
                        self.publisher is None or int(
                            self.publisher.status) in (4, 5)):
                    now = time.monotonic()
                    if now - self._publisher_restart_at >= 15:
                        self._publisher_restart_at = now
                        try:
                            self.publisher.stop()
                        except Exception:
                            pass
                        self.publisher = None
                        self.start_publisher()
            except Exception:
                pass
            if self.ams_remote is None:
                try:
                    await self._ams_connect_once()
                except Exception as e:
                    set_state(ams=False, errors={"ams": f"connect failed: {e}"})
            await asyncio.sleep(5)

    async def _maybe_autoplay(self):
        if self.autoplay_pending and self.open_wanted and self.ams_remote is not None:
            self.autoplay_pending = False
            await self.control('play')

    async def _ams_connect_once(self):
        from winrt.windows.devices.bluetooth import (
            BluetoothLEDevice, BluetoothCacheMode)
        from winrt.windows.devices.enumeration import DeviceInformation
        selector = BluetoothLEDevice.get_device_selector_from_pairing_state(True)
        infos = list(await DeviceInformation.find_all_async_aqs_filter(selector))
        if not infos:
            set_state(ams=False, errors={
                "ams": "no paired BLE device found for AMS"})
            return
        failures = []
        for info in infos:
            name = getattr(info, "name", "") or info.id
            device = await BluetoothLEDevice.from_id_async(info.id)
            if device is None:
                failures.append(f"{name}: BluetoothLEDevice unavailable")
                continue
            result = await device.get_gatt_services_for_uuid_async(
                AMS_SERVICE, BluetoothCacheMode.UNCACHED)
            # GattCommunicationStatus.Success = 0
            if int(result.status) != 0:
                failures.append(
                    f"{name}: AMS service query status "
                    f"{result.status} ({int(result.status)})")
                continue
            if not result.services:
                failures.append(f"{name}: no AMS service")
                continue
            service = result.services[0]
            # Dell live 2026-12-21: service found, characteristics
            # AccessDenied (3) on plain uncached enumeration.
            # Escalate: request access, open shared read/write,
            # maintain GATT session, then cached + per-UUID reads.
            notes = []
            try:
                acc = await device.request_access_async()
                notes.append(f"deviceAccess={acc}({int(acc)})")
            except Exception as e:
                notes.append(f"deviceAccessErr={e}")
            try:
                acc = await service.request_access_async()
                notes.append(f"serviceAccess={acc}({int(acc)})")
            except Exception as e:
                notes.append(f"serviceAccessErr={e}")
            try:
                from winrt.windows.devices.bluetooth.genericattributeprofile import GattSharingMode
                op = await service.open_async(
                    GattSharingMode.SHARED_READ_AND_WRITE)
                notes.append(f"open={op}({int(op)})")
            except Exception as e:
                notes.append(f"openErr={e}")
            try:
                sess = service.session
                if sess is not None:
                    sess.maintain_connection = True
                    notes.append("maintain=1")
            except Exception as e:
                notes.append(f"maintainErr={e}")
            by_uuid = {}
            for mode_name, mode in (("uncached", BluetoothCacheMode.UNCACHED),
                                    ("cached", BluetoothCacheMode.CACHED)):
                try:
                    cr = await service.get_characteristics_async(mode)
                    notes.append(f"chars-{mode_name}={cr.status}({int(cr.status)})")
                    if int(cr.status) == 0:
                        for c in cr.characteristics:
                            by_uuid[str(c.uuid).lower()] = c
                        break
                except Exception as e:
                    notes.append(f"chars-{mode_name}Err={e}")
            if str(AMS_REMOTE).lower() not in by_uuid or \
               str(AMS_ENTITY_UPDATE).lower() not in by_uuid or \
               str(AMS_ENTITY_ATTR).lower() not in by_uuid:
                for label, cuuid in (("remote", AMS_REMOTE),
                                     ("update", AMS_ENTITY_UPDATE),
                                     ("attr", AMS_ENTITY_ATTR)):
                    if str(cuuid).lower() in by_uuid:
                        continue
                    for mode_name, mode in (("uncached", BluetoothCacheMode.UNCACHED),
                                            ("cached", BluetoothCacheMode.CACHED)):
                        try:
                            cr = await service.get_characteristics_for_uuid_async(cuuid, mode)
                            notes.append(f"{label}-{mode_name}={cr.status}({int(cr.status)})")
                            if int(cr.status) == 0 and cr.characteristics:
                                by_uuid[str(cuuid).lower()] = cr.characteristics[0]
                                break
                        except Exception as e:
                            notes.append(f"{label}-{mode_name}Err={e}")
            remote = by_uuid.get(str(AMS_REMOTE).lower())
            update = by_uuid.get(str(AMS_ENTITY_UPDATE).lower())
            if remote is None or update is None:
                failures.append(f"{name}: AMS characteristics denied/missing "
                                f"[{'; '.join(notes)}]")
                for obj in (service, device):
                    try:
                        obj.close()
                    except Exception:
                        pass
                continue
            from winrt.windows.devices.bluetooth.genericattributeprofile import (
                GattClientCharacteristicConfigurationDescriptorValue)
            notify = GattClientCharacteristicConfigurationDescriptorValue.NOTIFY
            # All GATT writes return GattCommunicationStatus; check
            # them (ignoring it hid the dead-buttons failure).
            cccd = await update.write_client_characteristic_configuration_descriptor_async(notify)
            notes.append(f"cccd-update={cccd}({int(cccd)})")
            try:
                cccd = await remote.write_client_characteristic_configuration_descriptor_async(notify)
                notes.append(f"cccd-remote={cccd}({int(cccd)})")
            except Exception as e:
                notes.append(f"cccd-remoteErr={e}")
            update.add_value_changed(self._on_entity_update)
            from winrt.windows.storage.streams import DataWriter
            for sub in SUBSCRIPTIONS:
                writer = DataWriter()
                writer.write_bytes(sub)
                st = await update.write_value_async(writer.detach_buffer())
                notes.append(f"sub{sub[0]}={st}({int(st)})")
            self.ams_device = device
            self.ams_service = service
            self.ams_remote = remote
            self.ams_chars = [update, remote]
            device.add_connection_status_changed(self._on_ams_status)
            # Clear only AMS: an A2DP/open failure remains visible.
            set_state(ams=True, errors={"ams": ""})
            # Subscribing does not replay current values: read each
            # subscribed attribute once via Entity Attribute so a
            # song already playing shows title/artist immediately
            # instead of Unknown until the next track change.
            attr_char = by_uuid.get(str(AMS_ENTITY_ATTR).lower())
            if attr_char is not None:
                for entity, attrs in ((2, (0, 1, 2, 3)), (0, (1,))):
                    for attr in attrs:
                        try:
                            writer = DataWriter()
                            writer.write_bytes(bytes([entity, attr]))
                            st = await attr_char.write_value_async(
                                writer.detach_buffer())
                            if int(st) != 0:
                                continue
                            rr = await attr_char.read_value_async(
                                BluetoothCacheMode.UNCACHED)
                            if int(rr.status) == 0 and rr.value is not None:
                                upd = parse_entity_attribute(
                                    entity, attr, buffer_bytes(rr.value))
                                if upd:
                                    set_state(**upd)
                        except Exception:
                            pass
            await self._maybe_autoplay()
            return
        set_state(ams=False, errors={
            "ams": "no AMS service found on paired BLE devices"
                   + (f" ({'; '.join(failures)})" if failures else "")})

    def _on_ams_status(self, device, _args):
        # BluetoothConnectionStatus: Disconnected=0, Connected=1
        if int(device.connection_status) == 0:
            self.ams_remote = None
            self.ams_device = None
            self.ams_service = None
            set_state(ams=False, playing=False,
                      errors={"ams": "AMS device disconnected"})

    def _on_entity_update(self, _char, args):
        try:
            data = buffer_bytes(args.characteristic_value)
        except Exception as e:
            set_error("ams", f"entity update decode failed: {e}")
            return
        updates = parse_entity_update(data)
        # Successful decode clears the AMS error channel.
        set_state(errors={"ams": ""}, **updates)

    async def control(self, action):
        code = REMOTE.get(action)
        if code is None:
            set_error("control", f"unknown AMS control action: {action}")
            return
        if self.ams_remote is None:
            set_state(lastControl=f"{action}:unavailable",
                      errors={"control":
                              f"AMS remote unavailable; cannot send {action}"})
            return
        # write_value_async returns GattCommunicationStatus -- the
        # old code ignored it, so buttons could fail silently
        # (Dell live 2026-12-21: play/pause did nothing, no error).
        # Check it; on non-success retry write-without-response
        # (some AMS stacks only accept that), then report status.
        try:
            from winrt.windows.storage.streams import DataWriter
            from winrt.windows.devices.bluetooth.genericattributeprofile import (
                GattWriteOption)
            statuses = []
            for option in (GattWriteOption.WRITE_WITH_RESPONSE,
                           GattWriteOption.WRITE_WITHOUT_RESPONSE):
                writer = DataWriter()
                writer.write_bytes(bytes([code]))
                status = await self.ams_remote.write_value_async(
                    writer.detach_buffer(), option)
                statuses.append(f"{option}={status}({int(status)})")
                if int(status) == 0:
                    set_state(lastControl=f"{action}:ok[{statuses[-1]}]",
                              errors={"control": ""})
                    return
            set_state(lastControl=f"{action}:failed[{';'.join(statuses)}]",
                      errors={"control":
                              f"{action} AMS write failed: "
                              + "; ".join(statuses)})
        except Exception as e:
            set_state(lastControl=f"{action}:exception",
                      errors={"control": f"{action} failed: {e}"})

    def shutdown(self):
        self.quit = True
        self.duck_wanted = False
        try:
            self._duck_restore()
        except Exception:
            pass
        for device_id in list(self.conns):
            self._dispose(device_id)
        if self.publisher is not None:
            try:
                self.publisher.stop()
            except Exception:
                pass
        set_state(started=False, opened=False, ams=False, ducked=False,
                  duckLevel=1.0, a2dpStartedSources=0)


async def main():
    backend = Backend()
    try:
        import winrt.windows.media.audio  # noqa: F401  (probe import)
        set_state(available=True, errors={"backend": ""})
    except Exception as e:
        set_state(available=False,
                  errors={"backend": f"winrt import failed: {e}"})
        emit()
        # Stay alive answering status/quit so the host sees the error
        # instead of a crash loop.
    backend.start_publisher()
    tasks = [asyncio.create_task(backend.a2dp_loop()),
             asyncio.create_task(backend.ams_loop())]
    loop = asyncio.get_running_loop()
    queue = asyncio.Queue()

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if line:
                loop.call_soon_threadsafe(queue.put_nowait, line)
        loop.call_soon_threadsafe(queue.put_nowait, '{"cmd":"quit"}')

    threading.Thread(target=reader, daemon=True).start()
    emit()
    while True:
        line = await queue.get()
        try:
            cmd = json.loads(line)
        except ValueError:
            continue
        action = cmd.get("cmd")
        if action == "open":
            await backend.open()
        elif action == "close":
            await backend.close()
        elif action == "duck":
            await backend.duck(cmd.get("level", 0.25))
        elif action == "unduck":
            await backend.unduck()
        elif action == "volume":
            await backend.volume(cmd.get("level"))
        elif action == "control":
            await backend.control(str(cmd.get("action", "")))
        elif action == "status":
            emit()
        elif action == "quit":
            break
    backend.shutdown()
    for t in tasks:
        t.cancel()
    emit()


if __name__ == "__main__":
    if "--selftest" in sys.argv:
        # Headless protocol checks (no Windows APIs touched).
        assert parse_entity_update(bytes([2, 2, 0]) + "Song".encode()) == {"title": "Song"}
        assert parse_entity_update(bytes([2, 0, 0]) + "Artist".encode()) == {"artist": "Artist"}
        assert parse_entity_update(bytes([0, 1, 0]) + b"1,1.0,42.5") == {
            "playing": True, "elapsed": 42.5}
        assert parse_entity_update(b"") == {}
        assert parse_entity_attribute(2, 2, b"Song") == {"title": "Song"}
        assert parse_entity_attribute(2, 0, b"Artist") == {"artist": "Artist"}
        assert buffer_bytes(b"\x02\x02\x00Song") == b"\x02\x02\x00Song"
        # Separate channels: clearing AMS in a summary must not hide
        # an A2DP no-source diagnostic, and vice versa.
        errs = {channel: "" for channel in ERROR_CHANNELS}
        errs["a2dp"] = "no A2DP source found"
        errs["ams"] = "no AMS service found"
        assert error_summary(errs) == (
            "a2dp: no A2DP source found; ams: no AMS service found")
        errs["ams"] = ""
        assert error_summary(errs) == "a2dp: no A2DP source found"
        assert "duck" in ERROR_CHANNELS and "volume" in ERROR_CHANNELS
        assert state["ducked"] is False and state["duckLevel"] == 1.0
        assert state["volume"] is None
        # Wheel tie: base = wheel, duck multiplies, mute = 0,
        # legacy no-wheel duck scales the session original.
        assert session_volume_target(0.8, False, 0.25, 1.0) == 0.8
        assert session_volume_target(0.8, True, 0.25, 1.0) == 0.2
        assert session_volume_target(0.4, True, 0.25, 1.0) == 0.1
        assert session_volume_target(0.0, False, 0.25, 1.0) == 0.0
        assert session_volume_target(1.0, False, 0.25, 0.5) == 1.0
        assert session_volume_target(None, True, 0.25, 0.8) == 0.2
        assert session_volume_target(None, False, 0.25, 0.8) == 0.8
        # Dropout recovery backoff: 5/10/20/40 capped 60.
        assert [recovery_delay(n) for n in range(6)] == [
            5.0, 10.0, 20.0, 40.0, 60.0, 60.0]
        print("bt_backend selftest ok")
    else:
        asyncio.run(main())
