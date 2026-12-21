// Tuner/CD/AUX source logic for the fake media backend (our code).
// Event names/payloads are the listener methods the real SWFs implement
// (decompiled AMFM/SIRIUS/CD/MediaConsoleObject/MediaSmartCorner).
class MediaUtil {
    static function m() { return Bootstrap.S.media; }
    static function fire(name, val) { Bootstrap.mediaFire(name, val); }
    // Library (re)load from host: see Bootstrap onHostEvent.
    static function libraryLoaded(a, b, c) {
        // records: index \x1f title \x1f artist \x1f album \x1f genre \x1f file \x1f folder \x1f duration \x1f art
        var recs = String(a).split("\x1e"), tracks = [];
        for (var i = 0; i < recs.length; i++) {
            if (!recs[i]) continue;
            var f = recs[i].split("\x1f");
            tracks.push({ index: Number(f[0]), title: f[1], artist: f[2], album: f[3],
                          genre: f[4], file: f[5], folder: f[6], duration: Number(f[7]), art: f[8] || "" });
        }
        // Preserve the current track + queue order across a
        // re-index . Identity is
        // folder|file. Old queue entries map to their new
        // indices; newly indexed tracks append at the end
        // (shuffled among themselves when shuffle is on).
        // c = optional boot cue "idx|pos": with no current
        // track yet, cue the resumed song in this same
        // announce so Home never flashes track 1.
        var mm = Bootstrap.S.media;
        var keyOf = function(tr) { return tr ? (tr.folder + "|" + tr.file) : ""; };
        var oldCur = Bootstrap.curTrack();
        var oldQueue = mm.queue, oldQpos = mm.qpos;
        var newIdx = {};
        for (var ni = 0; ni < tracks.length; ni++)
            if (newIdx[keyOf(tracks[ni])] == undefined)
                newIdx[keyOf(tracks[ni])] = ni;
        mm.tracks = tracks;
        mm.deviceName = b || "USB";
        mm.usbName = b || "USB";
        // Never signal ready mid-index: libraryLoaded runs during
        // the rescan announce, and flipping to 4 here told the
        // native UI indexing was complete (transient/box/Start)
        // before the host finished .
        if (mm.indexState != 0 && !mm._indexingActive) mm.indexState = 4;
        var cueParts = c ? String(c).split("|") : null;
        if (oldCur && newIdx[keyOf(oldCur)] != undefined) {
            var nq = [], seen = {};
            for (var oi = 0; oi < oldQueue.length; oi++) {
                var ot = null;
                // old queue holds indices into the OLD track list,
                // already replaced above -- recover via stored keys
                ot = mm._queueKeys ? mm._queueKeys[oi] : null;
                var mapped = ot != null ? newIdx[ot] : undefined;
                if (mapped != undefined && !seen[mapped]) {
                    seen[mapped] = true; nq.push(mapped);
                }
            }
            var added = [];
            for (var ai = 0; ai < tracks.length; ai++)
                if (!seen[ai]) added.push(ai);
            if (mm.shuffle == 3)
                for (var aj = added.length - 1; aj > 0; aj--) {
                    var ak = Math.floor(Math.random() * (aj + 1)), at = added[aj];
                    added[aj] = added[ak]; added[ak] = at;
                }
            mm.queue = nq.concat(added);
            mm.qpos = 0;
            for (var pi = 0; pi < mm.queue.length; pi++)
                if (mm.queue[pi] == newIdx[keyOf(oldCur)]) { mm.qpos = pi; break; }
            Bootstrap.log("library re-index: kept current \"" + oldCur.title +
                          "\" at queue " + (mm.qpos + 1) + "/" + mm.queue.length);
        } else if (cueParts && tracks.length) {
            var built = MediaUtil.buildQueueFor(Number(cueParts[0]));
            mm.queue = built[0]; mm.qpos = built[1];
            mm.time = Math.max(0, Number(cueParts[1]) || 0);
            mm.opMode = 3; // cued, paused until safety line ends
        } else {
            mm.queue = [];
            for (var qi = 0; qi < tracks.length; qi++) mm.queue.push(qi);
            mm.qpos = Math.min(oldQpos || 0, Math.max(0, tracks.length - 1));
            if (!oldCur) mm.qpos = 0;
        }
        MediaUtil.refreshQueueKeys();
        Bootstrap.log("library: " + tracks.length + " tracks on " + mm.deviceName);
        // No AUXDeviceIndexing here: Device.AUXDeviceIndexing shows
        // the A2 "Indexing <device>... Please wait" SyncDialog
        // (timeout 0) -- firing it AFTER the load left that popup
        // up with nothing to dispose it, and firing it on every
        // boot load was never the firmware sequence. It fires at
        // index start (mediaIndexStart) and mediaIndexDone closes
        // the cycle (AUXIndexState 1 -> 4).
        Bootstrap.mediaAnnounce();
        // If this announce disposed the native Device A2
        // (Device.receive disposes on list data), re-show the
        // indexing box: it stays until mediaIndexDone.
        if (mm._indexingActive) {
            Bootstrap.mediaFire("AUXDeviceIndexing",
                mm.deviceName || "USB");
            MediaUtil.holdNativeIndexDialog();
            MediaUtil.showIndexingDialog();
        }
    }
    // Queue for a chosen track. Shuffle-all (3) puts the chosen
    // track first and Fisher-Yates shuffles the rest, so every boot
    // resume / track pick gets a FRESH shuffle mix after it .
    // Returns [queue, qpos].
    static function buildQueueFor(idx) {
        var m = MediaUtil.m(), q = [], i;
        if (idx < 0 || idx >= m.tracks.length) idx = 0;
        if (m.shuffle == 3 && m.tracks.length > 1) {
            var rest = [];
            for (i = 0; i < m.tracks.length; i++) if (i != idx) rest.push(i);
            for (var j = rest.length - 1; j > 0; j--) {
                var k = Math.floor(Math.random() * (j + 1)), tmp = rest[j];
                rest[j] = rest[k]; rest[k] = tmp;
            }
            return [[idx].concat(rest), 0];
        }
        for (i = 0; i < m.tracks.length; i++) q.push(i);
        return [q, idx];
    }
    // Cue a track WITHOUT playing it: queue (fresh shuffle if on),
    // position and paused opMode are announced immediately, so Home
    // shows the resumed song during Samantha's boot safety line
    // instead of defaulting to track 1 until playback starts.
    static function mediaCue(idx, pos) {
        var m = MediaUtil.m();
        if (!m.tracks.length) return;
        var built = MediaUtil.buildQueueFor(Number(idx));
        m.queue = built[0]; m.qpos = built[1];
        m.time = Math.max(0, Number(pos) || 0);
        m.opMode = 3; // paused until host resumes after safety line
        MediaUtil.refreshQueueKeys();
        Bootstrap.log("mediaCue track " + idx + " pos " + m.time +
                      " shuffle " + m.shuffle);
        Bootstrap.mediaAnnounce();
    }
    // Native transient-message arbitration (fake-backend role):
    // AppConsole.DisplayTransientMessage forwards to the plugin;
    // native then calls back AppConsole.DisplayMessageImmediate
    // (content), routing "<!> Volume VOL n <!>" to Media.
    // DisplayVolumeMessageImmediate (mcVolume bar) and other
    // content to Media.DisplayMessageImmediate (txtInfoField).
    // Volume-only forwarding swallowed every other transient:
    // ShowIndexingMessage's infinite "Indexing device..."
    // (MESSAGE_INDEXING_DEVICE=25) and "Indexing complete"
    // never showed . Forward all, expire finite
    // durations (DEFAULT 3000; INFINITE 60000000 until cancelled
    // or replaced). Returns native-like message id.
    static function displayTransient(content, messageID, duration) {
        var id = (Bootstrap.S.__transientId || 0) + 1;
        Bootstrap.S.__transientId = id;
        Bootstrap.S.__transientCurId = id;
        if (Number(messageID) == 33 &&
            String(content).indexOf("<!> Volume ") == 0)
            Bootstrap.S.__transientVolId = id;
        var vc = Bootstrap.appClip && Bootstrap.appClip.viewClass;
        Bootstrap.log("DisplayTransientMessage id=" + id +
            " msg=" + messageID + " dur=" + duration +
            " appConsole=" +
            (vc && vc.DisplayMessageImmediate ? "ok" : "missing") +
            " " + content);
        if (vc && vc.DisplayMessageImmediate)
            vc.DisplayMessageImmediate(content);
        var dur = Number(duration);
        if (dur > 0 && dur < 60000000) {
            setTimeout(function() {
                if (Bootstrap.S.__transientCurId != id) return;
                Bootstrap.S.__transientCurId = 0;
                if (Bootstrap.S.__transientVolId == id)
                    Bootstrap.S.__transientVolId = 0;
                var vc2 = Bootstrap.appClip &&
                    Bootstrap.appClip.viewClass;
                if (vc2 && vc2.DisplayMessageImmediate)
                    vc2.DisplayMessageImmediate("");
            }, dur);
        }
        return id;
    }
    static function cancelTransient(id) {
        if (Number(id) == 0) return;
        if (Number(id) != Bootstrap.S.__transientCurId &&
            Number(id) != Bootstrap.S.__transientVolId) return;
        Bootstrap.S.__transientCurId = 0;
        Bootstrap.S.__transientVolId = 0;
        var vc = Bootstrap.appClip && Bootstrap.appClip.viewClass;
        if (vc && vc.DisplayMessageImmediate)
            vc.DisplayMessageImmediate("");
    }
    // Index start (MPOptions AUXSetMediaIndex(1) or debug "index
    // music" via host mediaIndexStart): official firmware UI --
    // IndexStatus 0 (in-progress) + AUXIndexState(0) makes
    // MediaPlayer/MediaConsoleObject ShowIndexingMessage show the
    // infinite transient "Indexing device..." (TRS_MSG_INDEXING_
    // DEVICE, MESSAGE_INDEXING_DEVICE=25), and AUXDeviceIndexing
    // makes Device show the SyncDialog A2 "Indexing USB... /
    // Please wait" box (spinner = compTypeA2 timeline in the
    // official Dialog SWF; decompiled Device.AUXDeviceIndexing).
    // Idempotent: MPOptions path sets state 0 before the host
    // round-trip, debug path arrives here first.
    // Official A2 "Indexing <device>... / Please wait" box
    // (spinner = compTypeA2 timeline). Device.AUXDeviceIndexing
    // shows it, but Device only exists/listens while Browse is
    // up -- indexing from MPOptions/debug on the player/Home
    // fired the event to nobody and no box showed . Mirror Device.AUXDeviceIndexing exactly
    // (same SyncDialog A2, DM strings Browse.57/.58, timeout 0,
    // APPTYPE_BOTLEFT=3) when Browse is not the current screen;
    // in Browse, Device shows its own. The original (pre-
    // 2026-12-21, stage1-fix/a.patch + app-volume-fix.asar SWF:
    // single AUXDeviceIndexing fire in libraryLoaded, no shim
    // dialog, no transient, no beep) let native Device parent
    // the dialog to its own clip (Device.pThis). the user: shim
    // earlier version -- so parent to
    // the Device clip whenever it exists and is visible, exactly
    // like native, and drop the swapDepths-to-top hack native
    // never did. Media clip only as fallback so the box still
    // shows from debug/MPOptions when Device was never loaded.
    static function showIndexingDialog() {
        var scr = Bootstrap.S.currentScreen || "";
        if (scr.indexOf("Browse") >= 0 ||
            scr.indexOf("Media.Device") >= 0) return;
        var SD = _global.sync && _global.sync.components &&
            _global.sync.components.dialog &&
            _global.sync.components.dialog.SyncDialog;
        var media = Bootstrap.appClip && Bootstrap.appClip.Media;
        // Parent by CURRENT SCREEN only, never Device._visible:
        // loaded-but-not-current screens keep _visible=true in
        // the stack, so parenting to Device off-Browse rendered
        // the box inside the stale Browse layer ("Select Media"
        // behind it, the user) and the box vanished with
        // that layer. Off-Browse the box belongs on Media.
        var parent = media || Bootstrap.appClip;
        if (!SD || !parent) {
            Bootstrap.log("media index: A2 unavailable SD=" +
                (SD ? "ok" : "missing") + " parent=" +
                (parent ? "ok" : "missing"));
            return;
        }
        MediaUtil.hideIndexingDialog();
        var m = MediaUtil.m();
        var tmpl = Bootstrap.dmGet("Resource.Media.Browse.57").m_result ||
            "Indexing <x>...";
        var wait = Bootstrap.dmGet("Resource.Media.Browse.58").m_result ||
            "Please wait";
        var dlg = new SD(parent, "A2");
        dlg.bodyText1 = String(tmpl).split("<x>").join(
            m.deviceName || "USB");
        dlg.bodyText2 = wait;
        dlg.icon = "";
        // timeout=0 is NOT infinite: A2 is a timeout dialog
        // (SyncDialogBase.isTimeoutDialog: A except A4), and
        // SetDialogTimeout turns 0 into DEFAULT_DLG_TIMEOUT
        // 3000ms -- the box auto-hid after 3s while indexing
        // was still running . The
        // real backend must re-fire AUXDeviceIndexing to keep
        // Device's A2 alive; our box instead gets a timeout
        // past the hung-host fallback and is hidden explicitly
        // by mediaIndexDone, so it stays until done + new song.
        dlg.timeout = 600000;
        dlg.appType = 3; // SyncConst.APPTYPE_BOTLEFT
        dlg.Show();
        m._indexDialog = dlg;
        Bootstrap.log("media index: A2 dialog shown (" +
            dlg.bodyText1 + ") screen=" + scr);
    }
    static function hideIndexingDialog() {
        var m = MediaUtil.m();
        if (m._indexDialog) {
            try { m._indexDialog.Hide(); } catch (e) {}
            m._indexDialog = null;
            Bootstrap.log("media index: A2 dialog hidden");
        }
    }
    // Device's native A2 (Browse) has the same 3s auto-hide:
    // Device.AUXDeviceIndexing sets timeout=0, which
    // SyncDialogBase turns into 3000ms. Neutralize the four
    // timeout intervals on the live dialog object so the box
    // cannot expire mid-index; mediaIndexDone hides it
    // explicitly. Returns the dialog if reached, else null
    // (watchdog then re-fires AUXDeviceIndexing periodically,
    // refreshing the 3s window like the real backend).
    static function nativeIndexDialog() {
        try {
            var media = Bootstrap.appClip && Bootstrap.appClip.Media;
            var vc = media && media.Device && media.Device.viewClass;
            return (vc && vc.dialog) ? vc.dialog : null;
        } catch (e) { return null; }
    }
    static function holdNativeIndexDialog() {
        // Fully guarded (2026-12-21 launch-failure hardening):
        // dialog internals are native firmware objects; nothing
        // here may throw into a caller on any path.
        try {
            var dlg = MediaUtil.nativeIndexDialog();
            if (!dlg || dlg.visible === false) return false;
            if (dlg._indexHeld) return true;
            dlg._indexHeld = true;
            if (dlg.dialogIntervalID != -1) clearInterval(dlg.dialogIntervalID);
            if (dlg.dialogIntervalID2 != -1) clearInterval(dlg.dialogIntervalID2);
            if (dlg.dialogIntervalID3 != -1) clearInterval(dlg.dialogIntervalID3);
            if (dlg.dialogIntervalID4 != -1) clearInterval(dlg.dialogIntervalID4);
            dlg.dialogIntervalID = -1;
            dlg.dialogIntervalID2 = -1;
            dlg.dialogIntervalID3 = -1;
            dlg.dialogIntervalID4 = -1;
            dlg.timeout = 600000;
            Bootstrap.log("media index: native A2 held (3s auto-hide cleared)");
            return true;
        } catch (e) { return false; }
    }
    static function hideNativeIndexDialog() {
        try {
            var media = Bootstrap.appClip && Bootstrap.appClip.Media;
            var vc = media && media.Device && media.Device.viewClass;
            if (vc && vc.dialog) {
                try {
                    if (vc.disposeDialog) vc.disposeDialog();
                    else vc.dialog.Hide();
                } catch (e) {}
                Bootstrap.log("media index: native A2 hidden at done");
            }
        } catch (e) {}
    }
    static function mediaIndexStart() {
        var m = MediaUtil.m();
        if (m.indexState == 0 && m._indexingActive) return;
        m.indexState = 0;
        m._indexingActive = true;
        Bootstrap.mediaFire("AUXIndexState", 0);
        Bootstrap.mediaFire("AUXDeviceIndexing", m.deviceName || "USB");
        MediaUtil.showIndexingDialog();
        // Message-box beep with the indexing box : host
        // plays the same 2-beep negative jingle as the other
        // message boxes / safety-message end.
        Bootstrap.host("indexingChime");
        Bootstrap.log("media index: start UI (AUXIndexState 0 + A2 dialog)");
        // Watchdog: the box must stay visible until
        // mediaIndexDone (done + new song). Threats, all seen
        // live: (a) SyncDialogBase 3s auto-hide (timeout=0 ->
        // DEFAULT_DLG_TIMEOUT) -- shim dialog now carries a
        // 600s timeout, native Device dialog intervals are
        // cleared by holdNativeIndexDialog; (b) Device.receive()
        // disposes native A2 on ANY list data; (c) the old
        // watchdog trusted the cached _indexDialog object --
        // after auto-hide it stayed non-null, so it never
        // re-showed (round 4 root cause off-Browse), and in
        // Browse it did nothing when viewClass was unreachable.
        // Now: check ACTUAL visibility every tick, hold the
        // native dialog when reachable, re-fire/re-show when
        // hidden, and if the native dialog object cannot be
        // reached at all, re-fire every 2s to refresh its 3s
        // window.
        MediaUtil.holdNativeIndexDialog();
        if (m._indexWatch) clearInterval(m._indexWatch);
        m._indexWatchTicks = 0;
        m._indexWatch = setInterval(function() {
          try {
            var mm = MediaUtil.m();
            if (!mm._indexingActive) {
                clearInterval(mm._indexWatch); mm._indexWatch = null;
                return;
            }
            mm._indexWatchTicks++;
            var scr = Bootstrap.S.currentScreen || "";
            if (scr.indexOf("Browse") >= 0 ||
                scr.indexOf("Media.Device") >= 0) {
                var dlg = MediaUtil.nativeIndexDialog();
                if (dlg && dlg.visible !== false) {
                    MediaUtil.holdNativeIndexDialog();
                } else if (dlg || mm._indexWatchTicks % 5 == 0) {
                    // Dialog explicitly gone/hidden: re-fire now.
                    // Dialog object unreachable: re-fire every
                    // 2s (5 ticks) before its 3s auto-hide.
                    Bootstrap.log("media index: watchdog re-showing A2");
                    Bootstrap.mediaFire("AUXDeviceIndexing",
                        mm.deviceName || "USB");
                    MediaUtil.holdNativeIndexDialog();
                }
            } else if (!mm._indexDialog ||
                       mm._indexDialog.visible === false) {
                Bootstrap.log("media index: watchdog re-showing shim A2");
                MediaUtil.showIndexingDialog();
            }
          } catch (e) {
            // A watchdog tick must never throw into Ruffle's
            // interval dispatch or spin on a broken dialog.
            try { Bootstrap.log("media index: watchdog tick error"); }
            catch (e2) {}
          }
        }, 400);
        // Fallback: a hung host rescan must not leave IndexStatus
        // at 0 forever (MPOptions Start disabled, A2 dialog stuck).
        // mediaIndexDone bumps _indexGen and cancels this.
        var gen = (m._indexGen = (m._indexGen || 0) + 1);
        setTimeout(function() {
            if (MediaUtil.m()._indexGen == gen &&
                MediaUtil.m().indexState == 0) {
                Bootstrap.log("media index: host timeout, completing");
                MediaUtil.mediaIndexDone();
            }
        }, 600000);
    }
    // Update Media Index finished in the host (real rescan): cycle
    // 1 (complete) -> 4 (ready, Start re-enabled) and re-announce
    // the CURRENT track -- never reset the UI to track 1.
    static function mediaIndexDone() {
        var m = MediaUtil.m();
        m._indexGen = (m._indexGen || 0) + 1; // cancel fallback timer
        m._indexingActive = false;
        if (m._indexWatch) { clearInterval(m._indexWatch); m._indexWatch = null; }
        MediaUtil.hideIndexingDialog();
        MediaUtil.hideNativeIndexDialog();
        m.indexState = 1;
        Bootstrap.mediaFire("AUXIndexState", 1);
        setTimeout(function() {
            if (MediaUtil.m().indexState == 1) {
                MediaUtil.m().indexState = 4;
                Bootstrap.mediaFire("AUXIndexState", 4);
            }
        }, 700);
        Bootstrap.mediaAnnounce();
        // Screen update without restart : browseStack items are snapshots
        // of the OLD track list (counts/track rows), so they must
        // never survive a re-index. If Browse is up now, rebuild
        // its top level from the new tracks (GetCategories
        // re-fires AUXList/AUXListBatch; Device.receive() also
        // disposes Device's A2). If Browse is not up, drop the
        // stale stack/items entirely -- firing AUXList at a
        // hidden Device would pop its loading dialog -- so the
        // next Browse entry rebuilds categories from the new
        // library (Device.followUpDisplayCurrSettings ->
        // GetCategories) with no restart.
        var scr = Bootstrap.S.currentScreen || "";
        if (scr.indexOf("Browse") >= 0 ||
            scr.indexOf("Media.Device") >= 0) {
            // Rebuild even with an empty stack: a previous
            // index-done off-Browse cleared it, and requiring
            // stack.length here left Browse sitting on a dead
            // "Select Media" list after a folder switch
            // . GetCategories repopulates.
            var cmds = Bootstrap.S.plugins["MediaCommands"];
            if (cmds && cmds.GetCategories) {
                Bootstrap.log("media index: refreshing browse list, " +
                    m.tracks.length + " tracks");
                cmds.GetCategories(1);
            }
        } else {
            m.browseStack = [];
            m.browseItems = [];
            Bootstrap.log("media index: cleared stale browse stack, " +
                m.tracks.length + " tracks");
        }
    }
    // Identity keys parallel to m.queue, so a re-index can map the
    // old queue onto the new track list (indices alone are useless
    // once tracks[] is replaced).
    static function refreshQueueKeys() {
        var m = MediaUtil.m();
        m._queueKeys = [];
        for (var i = 0; i < m.queue.length; i++) {
            var t = m.tracks[m.queue[i]];
            m._queueKeys.push(t ? (t.folder + "|" + t.file) : "");
        }
    }
    static function isFm(band) { return band == 1 || band == 2 || band == 3 || band == 6; }
    static function isAm(band) { return band == 4 || band == 5; }
    static function isSat(band) { return band == 9 || band == 10 || band == 11; }
    // GET band -> preset-bank (SET) index used in GetTUPresetInfo()[1]:
    // IsMatching*Band_GetToSet in Common.MediaSharedObject.
    static function bankFor(band) {
        return [0, 1, 2, 4, 5, 6, 3, 8, 9, 10, 11, 12, 7][band];
    }
    // SET band (SetCurrTUBand arg) -> GET band
    static function getBand(setBand) {
        var g = [0, 1, 2, 6, 3, 4, 5, 7, 8, 9, 10, 11, 12][Number(setBand)];
        return g == undefined ? 1 : g;
    }
    static function mem(band) {
        var m = MediaUtil.m();
        if (!m.tuner[band]) m.tuner[band] = { freq: 101.1, chan: 2, preset: 31 };
        return m.tuner[band];
    }
    static function fmtFreq(band, freq) {
        if (MediaUtil.isAm(band)) return String(Math.round(freq));
        var s = String(Math.round(freq * 10) / 10);
        if (s.indexOf(".") < 0) s += ".0";
        return s;
    }
    static function freqIndex(band, freq) {
        if (MediaUtil.isAm(band)) return Math.round(freq - 153);
        return Math.round((freq - 76) / 0.05);
    }
    // ---- station / channel lookup ----
    static function lookupStation(band, freq) {
        var m = MediaUtil.m(), lists = [], i, j;
        if (MediaUtil.isFm(band)) lists = [m.fm[band], m.fm[1], m.fm[2], m.fm[3], m.fm[6]];
        else lists = [m.am[band], m.am[4], m.am[5]];
        for (i = 0; i < lists.length; i++) {
            var list = lists[i];
            if (!list) continue;
            for (j = 0; j < list.length; j++)
                if (Math.abs(list[j][0] - freq) < 0.01)
                    return { freq: list[j][0], ps: list[j][1], pty: list[j][2], songs: list[j][3] };
        }
        return { freq: freq, ps: "", pty: 0, songs: [] };
    }
    static function curStation() {
        var m = MediaUtil.m();
        return MediaUtil.lookupStation(m.band, MediaUtil.mem(m.band).freq);
    }
    // Radio station even when current band is SAT/CD/AUX (console/corner
    // read PS name/freq regardless of the active source).
    static function radioBand() {
        var m = MediaUtil.m();
        return (MediaUtil.isFm(m.band) || MediaUtil.isAm(m.band)) ? m.band : m.lastFmBand;
    }
    static function radioStation() {
        var band = MediaUtil.radioBand();
        return MediaUtil.lookupStation(band, MediaUtil.mem(band).freq);
    }
    static function lookupChannel(chan) {
        var m = MediaUtil.m();
        for (var i = 0; i < m.sirius.length; i++)
            if (m.sirius[i][0] == chan)
                return { num: m.sirius[i][0], name: m.sirius[i][1], cat: m.sirius[i][2], songs: m.sirius[i][3] };
        return null;
    }
    static function curChannel() {
        var m = MediaUtil.m();
        var band = MediaUtil.isSat(m.band) ? m.band : m.lastSatBand;
        var ch = MediaUtil.lookupChannel(MediaUtil.mem(band).chan);
        return ch ? ch : MediaUtil.lookupChannel(2);
    }
    // Songs rotate on a 3-minute bucket so metadata advances over time;
    // channel/station changes land on a different song deterministically.
    static function songBucket() { return Math.floor(getTimer() / 180000); }
    static function pickSong(songs, seed) {
        if (!songs || songs.length == 0) return ["", ""];
        var idx = (MediaUtil.songBucket() + seed) % songs.length;
        if (idx < 0) idx += songs.length;
        return songs[idx];
    }
    static function stationSong() {
        var st = MediaUtil.radioStation();
        return MediaUtil.pickSong(st.songs, Math.round(st.freq * 10));
    }
    static function channelSong() {
        var m = MediaUtil.m(), ch = MediaUtil.curChannel();
        return MediaUtil.pickSong(ch.songs, ch.num + m.sat.songSkip);
    }
    static function radioText() {
        var st = MediaUtil.radioStation(), song = MediaUtil.stationSong();
        if (!song[0]) return st.ps ? st.ps : "";
        return song[0] + " - " + song[1];
    }
    static function errorMsg(invalidChan) {
        // SIRIUSConst: *_INACTIVE = 1, *_ACTIVE = 2 for every field
        return { ReceiverError: 1, AntennaError: 1, FirmwareUpdate: 1,
                 GCIUpdate: 1, SubscriptionUpdate: 1, UnsubscribedReceiver: 1,
                 LossOfAntennaSignal: 1, UnsubscribedChannel: 1,
                 InvalidChannel: invalidChan ? 2 : 1, SeekScanNoChansAvailable: 1 };
    }
    // ---- presets ----
    // Tuner owns preset banks (VNI AMFMHD_Tuner_Interface
    // SelectPreset/StorePreset; investigation §4). Banks are state,
    // seeded once from the static lineup, written by StorePreset,
    // persisted by PersistShim -- previously presetList rebuilt from
    // static tables on every announce, so a stored preset was
    // overwritten, and PersistShim snapshot/restore mutated a
    // throwaway list (media.preset.* persisted as "undefined,...").
    static function presetBank(band) {
        var m = MediaUtil.m();
        if (!m.presetBanks) m.presetBanks = {};
        if (!m.presetBanks[band]) {
            var bank = [], i;
            if (MediaUtil.isSat(band)) {
                var chans = m.satPresetChans[band] || [];
                for (i = 0; i < 6; i++) bank.push(chans[i] || 2);
            } else {
                var list = MediaUtil.isFm(band) ? m.fm[band] : m.am[band];
                if (!list) list = [];
                for (i = 0; i < 6; i++)
                    bank.push(list[i] ? list[i][0] :
                        (MediaUtil.isAm(band) ? 760 : 87.9));
            }
            m.presetBanks[band] = bank;
        }
        return m.presetBanks[band];
    }
    static function presetList(band) {
        var out = [], i, bank = MediaUtil.presetBank(band);
        for (i = 0; i < 6; i++) {
            if (MediaUtil.isSat(band)) {
                var ch = MediaUtil.lookupChannel(bank[i]);
                out.push({ PresetNumber: i + 1, Frequency: bank[i],
                           StationName: ch ? MediaUtil.shortChanName(ch.name) : "",
                           ChannelNumber: bank[i] });
            } else {
                var st = MediaUtil.lookupStation(band, bank[i]);
                out.push({ PresetNumber: i + 1,
                           Frequency: MediaUtil.freqIndex(band, bank[i]),
                           StationName: st.ps, freq: bank[i] });
            }
        }
        return out;
    }
    static function presetInfo() {
        var m = MediaUtil.m();
        var band = (MediaUtil.isFm(m.band) || MediaUtil.isAm(m.band) || MediaUtil.isSat(m.band))
            ? m.band : m.lastFmBand;
        var out = [6, MediaUtil.bankFor(band)], list = MediaUtil.presetList(band);
        for (var i = 0; i < list.length; i++)
            out.push(Bootstrap.castItem("TUPresetInfo", list[i]));
        return out;
    }
    // Preset panels truncate at ~10 chars; tuner StationName is short.
    static function shortChanName(name) {
        var full = ["SiriusXM Hits 1", "Classic Rewind", "Classic Vinyl",
                    "Hip-Hop Nation", "The Highway", "Heart & Soul",
                    "Prime Country", "Watercolors", "Outlaw Country",
                    "FOX News Channel", "The Beatles Channel"];
        var short = ["Hits 1", "Rewind", "Vinyl", "Hip-Hop", "Highway",
                     "Heart&Soul", "Prime Cntry", "Watercolor", "Outlaw",
                     "FOX News", "Beatles"];
        for (var i = 0; i < full.length; i++) if (full[i] == name) return short[i];
        return name;
    }
    static function curPreset() {
        var m = MediaUtil.m();
        if (!(MediaUtil.isFm(m.band) || MediaUtil.isAm(m.band) || MediaUtil.isSat(m.band))) return 31;
        return MediaUtil.mem(m.band).preset;
    }
    // ---- announce (fire listener events so screens update in place) ----
    static function announceTuner() {
        PersistShim.schedule();
        var m = MediaUtil.m(), band = m.band;
        MediaUtil.fire("CurrentTUBand", band);
        MediaUtil.fire("GetTUPresetInfo", MediaUtil.presetInfo());
        MediaUtil.fire("CurrentPreset2", MediaUtil.curPreset());
        MediaUtil.fire("RadioSeekMode2", m.seekMode);
        if (MediaUtil.isSat(band)) {
            var ch = MediaUtil.curChannel(), song = MediaUtil.channelSong();
            MediaUtil.fire("ErrorMsg", MediaUtil.errorMsg(false));
            MediaUtil.fire("CurrentChanNum", ch.num);
            MediaUtil.fire("ChannelName", ch.name);
            MediaUtil.fire("CatName", ch.cat);
            MediaUtil.fire("SDARSArtistName", song[0]);
            MediaUtil.fire("SDARSSongTitle", song[1]);
            MediaUtil.fire("GetChannelArt", "");
            MediaUtil.fire("OperationMode", m.sat.op);
            MediaUtil.fire("SRReplay", m.sat.replay);
            MediaUtil.fire("ESN", m.sat.esn);
        } else if (MediaUtil.isFm(band) || MediaUtil.isAm(band)) {
            var st = MediaUtil.curStation(), s2 = MediaUtil.stationSong();
            MediaUtil.fire("OnCurrentFreqChanged", MediaUtil.fmtFreq(band, st.freq));
            MediaUtil.fire("CurrentPSName", st.ps);
            MediaUtil.fire("CurrentStationName", st.ps);
            MediaUtil.fire("CurrentSSName", "");
            MediaUtil.fire("CurrentPTYCode", st.pty);
            MediaUtil.fire("RadioText", MediaUtil.radioText());
            MediaUtil.fire("HDSongTitle", s2[1]);
            MediaUtil.fire("HDArtistName", s2[0]);
            MediaUtil.fire("RBDSMode", m.radio.rbds);
            MediaUtil.fire("HDMode", m.radio.hd);
            MediaUtil.fire("TagMode", m.radio.tag);
        }
        // Tuner has no album art (Sirius channel art is the
        // separate GetChannelArt above): clear any USB albArt
        // clip so it cannot bleed onto/return from this source.
        MediaUtil.fireAlbumArt("");
    }
    static function cdTrack() {
        var m = MediaUtil.m();
        var t = m.cdDisc.tracks[m.cd.track - 1];
        if (!t) return { title: "No disc", duration: 0, artist: "",
                         album: "No disc", genre: "" };
        return { title: t[0], duration: t[1], artist: m.cdDisc.artist,
                 album: m.cdDisc.album, genre: m.cdDisc.genre };
    }
    static function announceCD() {
        var m = MediaUtil.m(), t = MediaUtil.cdTrack();
        MediaUtil.fire("CDFunctionStatus", m.cdReal ? 3 : 1); // LOADEDDISC only with a disc
        MediaUtil.fire("CDCoding", 6);         // CDDA_CD (with CD-Text)
        MediaUtil.fire("CDNumberOfTracks", m.cdDisc.tracks.length);
        MediaUtil.fire("CD_ActiveTrackNum1", m.cd.track);
        MediaUtil.fire("TrackName", t.title);
        MediaUtil.fire("CDArtistName", t.artist);
        MediaUtil.fire("AlbumName", t.album);
        MediaUtil.fire("GenreName", t.genre);
        MediaUtil.fire("FileName", "");
        MediaUtil.fire("FolderName", "");
        MediaUtil.fire("CDTotalPlayTime", t.duration);
        MediaUtil.fire("CDTrackPlaytime", Math.floor(m.cd.time));
        MediaUtil.fire("CDOperationMode", m.cd.op);
        MediaUtil.fire("CDRepeat", m.cd.repeat);
        MediaUtil.fire("CDShuffle", m.cd.shuffle);
        MediaUtil.fire("CDIntroScan", m.cd.scan);
        MediaUtil.fire("CDMagazineSlots", m.cdReal ? 1 : 0);
        MediaUtil.fire("CDError", 1);          // CDERROR_NOERROR
        // Real SYNC CD screen shows NO album art  — neither
        // real-disc art nor borrowed USB art. Must go through
        // fireAlbumArt, not a raw fire: the raw event stacked an
        // empty albArt clip over the still-present USB clip
        // (never removed, _artFired never reset), so USB art
        // showed on CD .
        MediaUtil.fireAlbumArt("");
    }
    // Album art (2026-12-18 investigation §3): MediaPlayer.ShowAlbumArt
    // createEmptyMovieClip("albArt", nextDepth) on EVERY GetAlbumArt
    // event and stores mcAlbumArt.albArt BY NAME; MPSongInfo snapshots
    // that name lookup, which in Ruffle resolves to the FIRST stacked
    // clip (track 1) while the player shows the newest on top. Fire
    // only on actual art change (native contract), remove stale
    // albArt child(ren) first so the official clip is sole/unambiguous,
    // and re-fire if the player clip was recreated without art
    // (Home-and-back) even when the URL is unchanged.
    // Album art belongs ONLY to the USB/SD library source
    // (resource 8, DeviceSrcId 1/2). CD, AM/FM, Sirius, BT and
    // LineIn have no album art in real SYNC -- the USB queue
    // stays in state for the return to USB, but its art must
    // never be announced or served by the getter on another
    // source (USB art showed on CD, the user).
    static function currentArt() {
        var m = MediaUtil.m();
        if (m.resource != 8 || !m.auxSrc) return "";
        // BT lookup art (debug toggle, default off): host only
        // sends btArt when enabled, so stock BT stays art-free.
        if (m.auxSrc.DeviceSrcId == 3) return m.btArt ? m.btArt : "";
        if (m.auxSrc.DeviceSrcId != 1 && m.auxSrc.DeviceSrcId != 2)
            return "";
        var t = Bootstrap.curTrack();
        return t && t.art ? t.art : "";
    }
    static function fireAlbumArt(url) {
        var m = Bootstrap.S.media;
        url = url ? String(url) : "";
        var mp = Bootstrap.appClip && Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.MediaPlayer;
        var artMc = mp && mp.mcAlbumArt;
        var hasArt = false;
        if (artMc) for (var k in artMc)
            if (k.indexOf("albArt") == 0) hasArt = true;
        // Dedupe only when the clip state already matches: art
        // shown for a non-empty url, or NO clip for the empty
        // (no-art) url. Empty url + a stale albArt clip must
        // still remove it and fire, or cleared art resurfaces.
        // Identity matters too : leaving
        // and returning recreates MediaPlayer/mcAlbumArt with a
        // fresh EMPTY albArt placeholder, which hasArt counted
        // as "already shown" and deduped the re-fire forever.
        // Only dedupe when this exact clip+child is the one we
        // last fired into.
        var artChild = artMc ? artMc.albArt : null;
        if (m._artFired == url &&
            (url ? (hasArt && m._artClip == artMc &&
                    m._artChild == artChild) : !hasArt)) {
            // Same art already fired: still heal a dimmed/hidden
            // clip (BT lookup art rendered transparent, the user
            // 2026-12-21) instead of deduping past it.
            if (url) MediaUtil.fixAlbumArtAlpha();
            return;
        }
        if (artMc) for (var k2 in artMc)
            if (k2.indexOf("albArt") == 0 && artMc[k2] &&
                artMc[k2].removeMovieClip) artMc[k2].removeMovieClip();
        m._artFired = url;
        Bootstrap.log("GetAlbumArt fire changed=" + (url != "") +
            " hadStacked=" + hasArt);
        Bootstrap.mediaFire("GetAlbumArt", url);
        // Remember exactly which clip+child received this fire;
        // a recreated screen (source away/back, Home-and-back)
        // has different objects and must be re-fired into.
        m._artClip = artMc;
        m._artChild = artMc ? artMc.albArt : null;
        if (url) MediaUtil.fixAlbumArtAlpha();
    }
    // Album art must be OPAQUE . Native ShowAlbumArt sets no _alpha, so a
    // dimmed mcAlbumArt/albArt (fade/screen recreation in
    // Ruffle) is never restored by Ford code. Force alpha 100
    // + visible on the OEM art clip, its albArt child(ren) and
    // the MPSongInfo snapshot clip whenever art is fired.
    // Tick-wired from Bootstrap so a later fade/recreation
    // heals within a second. No-op when no art is showing.
    static function fixAlbumArtAlpha() {
        var m = Bootstrap.S.media;
        if (!m || !m._artFired) return;
        var mp = Bootstrap.appClip && Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.MediaPlayer;
        if (!mp) return;
        var fixed = "";
        // BT waves OVER art .
        // Authored depths in MediaPlayer.swf: mcAlbumArt 104,
        // mcBTStereo (Bluetooth waves) 125 -- stock BT never
        // had art, so the waves' dark radial gradient draws
        // ON TOP of lookup art (~70% opaque at the art's left
        // edge, ~96% at the right, headless solid-red proof).
        // No _alpha is dimmed; the overlay is the waves clip.
        // Swap art above waves while art shows; tick-wired, so
        // a recreated screen re-swaps. Stock no-art BT is a
        // no-op above (_artFired empty returns first).
        if (mp.mcAlbumArt && mp.mcBTStereo &&
            mp.mcAlbumArt.getDepth() < mp.mcBTStereo.getDepth()) {
            mp.mcAlbumArt.swapDepths(mp.mcBTStereo);
            fixed += " depthSwap art=" + mp.mcAlbumArt.getDepth() +
                     " waves=" + mp.mcBTStereo.getDepth();
        }
        var clips = [mp.mcAlbumArt,
                     mp.MPSongInfo && mp.MPSongInfo.albumArt];
        for (var i = 0; i < clips.length; i++) {
            var c = clips[i];
            if (!c) continue;
            if (c._alpha < 100) { fixed += " a" + c._alpha; c._alpha = 100; }
            if (!c._visible) { fixed += " vis"; c._visible = true; }
            for (var k in c) {
                if (k.indexOf("albArt") != 0 || !c[k]) continue;
                if (c[k]._alpha < 100) {
                    fixed += " " + k + "a" + c[k]._alpha;
                    c[k]._alpha = 100;
                }
                if (!c[k]._visible) c[k]._visible = true;
            }
        }
        if (fixed && !m._artAlphaLogged) {
            m._artAlphaLogged = true;
            Bootstrap.log("albumArt alpha healed:" + fixed);
        }
    }
    static function announceCurrent() {
        var m = MediaUtil.m();
        if (m.resource == 1) MediaUtil.announceCD();
        else if (m.resource == 0 || m.resource == 2) MediaUtil.announceTuner();
        else Bootstrap.mediaAnnounce();
    }
    // ---- resource / band switching ----
    static function setResource(r, bandGet) {
        PersistShim.schedule();
        var m = MediaUtil.m();
        Bootstrap.log("setResource " + r + " band " + bandGet);
        if (m.resource == 8 && r != 8) Bootstrap.host("media", "pause");
        m.resource = r;
        if (bandGet != undefined) {
            m.band = bandGet;
            if (MediaUtil.isFm(bandGet)) m.lastFmBand = bandGet;
            else if (MediaUtil.isAm(bandGet)) m.lastAmBand = bandGet;
            else if (MediaUtil.isSat(bandGet)) m.lastSatBand = bandGet;
            var mem = MediaUtil.mem(bandGet);
            if (mem.freq != undefined) m.freq = mem.freq;
            if (mem.chan != undefined) m.siriusChan = mem.chan;
        }
        MediaUtil.fire("CurrentTUBand", m.band);
        m._resAnnounced = r;
        MediaUtil.fire("ResourceUpdate", r);
        MediaUtil.announceCurrent();
        // Cluster sync : every source switch --
        // touchscreen, voice, or cluster directSource -- funnels
        // through setResource, so report it to JS here. Resource
        // codes: 0 AMFM (band decides AM/FM), 1 CD, 2 Sirius,
        // 8 AUX (auxSrc DeviceSrcId 1 USB 2 SD 3 BTStereo 4 LineIn
        // 5 AVLineIn, set by setAux before setResource). JS updates
        // the voice mirror + broadcasts to the gauge cluster so
        // now-playing swaps automatically, like a real car.
        Bootstrap.host("sourceState", String(r), String(m.band),
            m.auxSrc ? (m.auxSrc.DeviceSrcId + "|" + m.auxSrc.DeviceType) : "");
    }
    // Current AUX device is Bluetooth Stereo (DeviceSrcId 3,
    // MediaShim.BTStereo). The USB library queue/track stays in
    // state for the return to USB, but it is NOT the BT source:
    // announce/getters/transport must not present or play it as
    // Bluetooth .
    static function isBtAux() {
        var m = MediaUtil.m();
        return m.auxSrc && m.auxSrc.DeviceSrcId == 3;
    }
    // BT source name = real connected device from backend
    // (btMeta); nothing connected -> OEM stock "BT Stereo"
    // (Resource.Media.Browse.11, the Sources row default label),
    // never the fake phone name . "Bluetooth
    // Audio" here trimmed to "Bluetooth" in the 75px LED label
    // and, != "BT Stereo", wrongly lit the LED bank / moved the
    // orange light down the button (ASAuxRowControl OEM logic:
    // name == BT Stereo -> LED hidden, 100px label; device name
    // -> LED bank visible at OEM slot position).
    static function btSourceName() {
        var m = MediaUtil.m();
        return m.btDeviceName ? m.btDeviceName : "BT Stereo";
    }
    // AUX operation mode for the CURRENT device: BT has its own
    // (paused until a BT transport command; no host stream), so
    // the USB queue's opMode neither shows as BT playing nor is
    // clobbered by BT play/pause.
    static function auxOpMode() {
        var m = MediaUtil.m();
        return MediaUtil.isBtAux() ? (m.btOpMode || 3) : m.opMode;
    }
    static function setAux(srcId, devType, devName) {
        var m = MediaUtil.m();
        var wasAux = m.resource == 8;
        var prevId = m.auxSrc ? m.auxSrc.DeviceSrcId : 0;
        m.auxSrc = { DeviceSrcId: srcId, DeviceType: devType, DeviceName: devName };
        m.deviceName = devName;
        if (srcId == 3 && !m.btOpMode) m.btOpMode = 3; // BT: paused, no stream
        MediaUtil.setResource(8, undefined);
        // Bluetooth Audio / Line In have no host audio of their own:
        // pause the USB element, or switching USB->BT kept playing USB
        // under a BT label . USB/SD resume as before.
        if (srcId >= 3) Bootstrap.host("media", "pause");
        // Back to a device source while it was playing: un-pause the
        // host audio paused when we left AUX for radio/CD -- or when
        // we left USB/SD for BT/LineIn. wasAux alone missed the
        // USB->BT->USB case (resource stays 8), leaving USB silent
        // under a playing UI.
        else if ((!wasAux || prevId >= 3) && m.opMode == 2 && m.queue.length)
            Bootstrap.host("media", "resume");
        // Native source-switch event (MediaPlayer.AUXActiveSource) +
        // source-list highlight. Highlight is otherwise only set in
        // Media.LoadAppComplete, which does not re-run on a same-state
        // Media.MediaPlayer switch (USB->BT), so the BT row never
        // highlighted. SetButtonHighlight is Media.as's own method.
        MediaUtil.fire("AUXActiveSource", undefined);
        var mvc = Bootstrap.appClip && Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.viewClass;
        if (mvc && mvc.SetButtonHighlight) mvc.SetButtonHighlight(devType);
        Bootstrap.mediaAnnounce();
    }
    // Volume bar .
    // Root cause: Stage 1 called MediaConsoleObject.Volume
    // directly -- that is only the bottom-left console-tab bar,
    // which sits offscreen while Media is the primary app, and
    // its onscreen move (ACTransientMessage.CheckSpecialCaseObjects
    // -> MoveOnscreen) does not resolve against BezelButton's
    // MoveOnScreen in a case-sensitive FWS v10 movie. The bar
    // the user expects inside Entertainment is a different official
    // clip: Media.mcVolume, driven by MediaVolumeControl.
    // Official dispatch (decompiled Media/MediaConsoleObject):
    // the native MediaStates plugin fires "Volume" to every
    // registered view (SyncBaseControl.RegisterView). Both
    // listeners exist: Media.Volume -> appConsole.
    // DisplayTransientMessage(CreateVolumeString("VOL",vol),
    // MESSAGE_VOLUME_BAR=33, MEDIA_TYPE_SYSTEM, 3000) -> native
    // AppConsolePlugin -> AppConsole.DisplayMessageImmediate ->
    // Media.DisplayVolumeMessageImmediate -> volumeControl.Volume
    // (Media.mcVolume bar); and MediaConsoleObject.Volume ->
    // console-tab bar + ShowTransientConsoleObjectState for
    // non-Entertainment screens. Fire the one official event and
    // let both native listeners do their own presentation; the
    // native transient callback is implemented on the fake
    // AppConsolePlugin in Bootstrap.buildPlugins (it was a
    // generic stub, so Media.Volume's request went nowhere).
    // JS always sends level 0-30 (no 0-1 scaling).
    static function volumeOverlay(a) {
        var vol = Math.max(0, Math.min(30, Math.round(Number(a))));
        Bootstrap.S.volume = vol;
        Bootstrap.mediaFire("Volume", vol);
        Bootstrap.log("volume overlay " + vol +
            " (MediaStates Volume event)");
    }
    // ---- tuning ----
    static function tuneFreq(freq, preset) {
        var m = MediaUtil.m(), band = m.band;
        if (MediaUtil.isFm(band)) {
            freq = Math.round(freq * 10) / 10;
            if (freq < 87.9 || freq > 107.9) { MediaUtil.fire("DirectTune", 1); return false; }
        } else if (MediaUtil.isAm(band)) {
            freq = Math.round(freq / 10) * 10;
            if (freq < 530 || freq > 1700) { MediaUtil.fire("DirectTune", 1); return false; }
        } else return false;
        var mem = MediaUtil.mem(band);
        mem.freq = freq; m.freq = freq;
        mem.preset = preset ? preset : MediaUtil.matchPreset(band);
        MediaUtil.announceTuner();
        MediaUtil.fire("DirectTune", 2); // DIRECTTUNE_VALID
        MediaUtil.announceTuner(); // PS/RadioText refresh after keypad accept
        return true;
    }
    static function matchPreset(band) {
        var mem = MediaUtil.mem(band), bank = MediaUtil.presetBank(band), i;
        for (i = 0; i < 6; i++) {
            if (MediaUtil.isSat(band)) {
                if (bank[i] == mem.chan) return i + 1;
            } else if (Math.abs(bank[i] - mem.freq) < 0.01) return i + 1;
        }
        return 31; // NO_ACTIVE_PRESET
    }
    static function tuneChannel(chan, preset) {
        var m = MediaUtil.m();
        var band = MediaUtil.isSat(m.band) ? m.band : m.lastSatBand;
        var ch = MediaUtil.lookupChannel(Number(chan));
        if (!ch) {
            Bootstrap.log("DirectTune invalid channel " + chan);
            MediaUtil.fire("ErrorMsg", MediaUtil.errorMsg(true));
            MediaUtil.fire("ErrorMsg", MediaUtil.errorMsg(false));
            MediaUtil.announceTuner();
            return false;
        }
        var mem = MediaUtil.mem(band);
        mem.chan = ch.num; m.siriusChan = ch.num;
        mem.preset = preset ? preset : MediaUtil.matchPreset(band);
        m.sat.op = 2;
        if (m.resource != 2 || m.band != band) MediaUtil.setResource(2, band);
        else MediaUtil.announceTuner();
        return true;
    }
    static function selectPreset(n) {
        var m = MediaUtil.m(), band = m.band;
        n = Number(n);
        if (n < 1 || n > 6) return;
        var bank = MediaUtil.presetBank(band);
        if (MediaUtil.isSat(band)) MediaUtil.tuneChannel(bank[n - 1], n);
        else if (MediaUtil.isFm(band) || MediaUtil.isAm(band))
            MediaUtil.tuneFreq(bank[n - 1], n);
    }
    static function storePreset(n) {
        var m = MediaUtil.m(), band = m.band;
        n = Number(n);
        if (n < 1 || n > 6) return;
        if (!(MediaUtil.isSat(band) || MediaUtil.isFm(band) ||
              MediaUtil.isAm(band))) return;
        var mem = MediaUtil.mem(band), bank = MediaUtil.presetBank(band);
        bank[n - 1] = MediaUtil.isSat(band) ? mem.chan : mem.freq;
        if (MediaUtil.isSat(band) && m.satPresetChans[band])
            m.satPresetChans[band][n - 1] = mem.chan;
        mem.preset = n;
        Bootstrap.log("StorePreset band=" + band + " slot=" + n +
            " value=" + bank[n - 1]);
        PersistShim.schedule();
        MediaUtil.announceTuner();
        MediaUtil.fire("StorePreset", n); // "Preset saved" transient
    }
    // seek/scan/step: dir +1/-1. Radio: next known station in band list
    // (wrapping); manual step: FM 0.2 / AM 10. Sirius: next channel in
    // lineup, honoring the selected category when one is set.
    static function seekStep(dir, manual) {
        var m = MediaUtil.m(), band = m.band, i;
        if (MediaUtil.isSat(band)) {
            var chans = [];
            for (i = 0; i < m.sirius.length; i++)
                if (m.sat.category == "All Channels" || m.sirius[i][2] == m.sat.category)
                    chans.push(m.sirius[i][0]);
            if (chans.length == 0) return;
            var cur = MediaUtil.mem(band).chan, next = null;
            if (dir > 0) {
                for (i = 0; i < chans.length; i++) if (chans[i] > cur) { next = chans[i]; break; }
                if (next == null) next = chans[0];
            } else {
                for (i = chans.length - 1; i >= 0; i--) if (chans[i] < cur) { next = chans[i]; break; }
                if (next == null) next = chans[chans.length - 1];
            }
            MediaUtil.tuneChannel(next, 0);
        } else if (MediaUtil.isFm(band) || MediaUtil.isAm(band)) {
            var mem = MediaUtil.mem(band);
            if (manual) {
                var step = MediaUtil.isFm(band) ? 0.2 : 10;
                var f = mem.freq + dir * step;
                if (MediaUtil.isFm(band)) { if (f > 107.9) f = 87.9; if (f < 87.9) f = 107.9; }
                else { if (f > 1700) f = 530; if (f < 530) f = 1700; }
                MediaUtil.tuneFreq(f, 0);
                return;
            }
            var list = MediaUtil.isFm(band) ? m.fm[band] : m.am[band];
            if (!list || list.length == 0) return;
            var freqs = [];
            for (i = 0; i < list.length; i++) freqs.push(list[i][0]);
            freqs.sort(function(a, b) { return a - b; });
            var nf = null;
            if (dir > 0) {
                for (i = 0; i < freqs.length; i++) if (freqs[i] > mem.freq + 0.01) { nf = freqs[i]; break; }
                if (nf == null) nf = freqs[0];
            } else {
                for (i = freqs.length - 1; i >= 0; i--) if (freqs[i] < mem.freq - 0.01) { nf = freqs[i]; break; }
                if (nf == null) nf = freqs[freqs.length - 1];
            }
            MediaUtil.tuneFreq(nf, 0);
        }
    }
    static function setSeekMode(mode) {
        var m = MediaUtil.m();
        mode = Number(mode);
        Bootstrap.log("SetRadioSeekMode " + mode + " band " + m.band);
        if (mode == 8 || mode == 9) {          // scan up/down: keep stepping
            m.seekMode = mode; m.scanTick = 0;
            MediaUtil.fire("RadioSeekMode2", mode);
            MediaUtil.seekStep(mode == 8 ? 1 : -1, false);
        } else if (mode == 2 || mode == 3 || mode == 10 || mode == 11 ||
                   mode == 15 || mode == 16) { // seek up/down: one hop
            m.seekMode = mode;
            MediaUtil.fire("RadioSeekMode2", mode);
            MediaUtil.seekStep((mode == 2 || mode == 10 || mode == 15) ? 1 : -1, false);
            m.seekMode = 1;
            MediaUtil.fire("RadioSeekMode2", 1);
        } else if (mode == 4 || mode == 5 || mode == 6 || mode == 7) {
            MediaUtil.seekStep((mode == 4 || mode == 6) ? 1 : -1, true);
            m.seekMode = 1;
            MediaUtil.fire("RadioSeekMode2", 1);
        } else if (mode == 12) {                // autostore (Autoset Presets)
            MediaUtil.autostore();
        } else {                                // seek off / other
            m.seekMode = 1;
            MediaUtil.fire("RadioSeekMode2", 1);
        }
    }
    // AMFMOptions Refresh -> SetRadioSeekMode(12): the options screen
    // shows its "Auto-preset search..." popup on RadioSeekMode2(12) and
    // hides it on seek-off. Sweep the band's strongest stations (the
    // station list head), storing them as presets 1-6, then settle on
    // preset 1. Result 1 = AUTOSTORE_INACTIVE (2 would show
    // "No stations found"). Previously this completed instantly with
    // no popup and no preset effect (button audit).
    static function autostore() {
        PersistShim.schedule();
        var m = MediaUtil.m();
        if (m.seekMode == 12) return;
        var band = MediaUtil.radioBand();
        var list = MediaUtil.isAm(band) ? m.am[band] : m.fm[band];
        if (!list || !list.length) {
            MediaUtil.fire("RadioSeekMode2", 12);
            MediaUtil.fire("RadioSeekModeResult", 2);
            m.seekMode = 1;
            MediaUtil.fire("RadioSeekMode2", 1);
            return;
        }
        m.seekMode = 12;
        Bootstrap.log("autostore band " + band + " sweeping " + Math.min(6, list.length) + " stations");
        MediaUtil.fire("RadioSeekMode2", 12);
        var i = 0;
        var step;
        step = function() {
            if (i < Math.min(6, list.length)) {
                MediaUtil.tuneFreq(list[i][0], 0);
                MediaUtil.storePreset(i + 1);
                i++;
                setTimeout(step, 550);
            } else {
                m.seekMode = 1;
                MediaUtil.tuneFreq(list[0][0], 1);
                MediaUtil.fire("RadioSeekModeResult", 1);
                MediaUtil.fire("RadioSeekMode2", 1);
                Bootstrap.log("autostore done, presets stored");
            }
        };
        step();
    }
    // ---- CD transport ----
    // User-initiated actions forward to the JS real-disc player via
    // host("cdTransport", action[, arg]) (app.js cdTransport handles
    // play/pause/stop/next/prev/track/seek/seekRel). Ticker-driven
    // advance (track end / intro scan) passes internal=true: the JS
    // audio element advances itself on 'ended' and reports cdState,
    // so forwarding would double-step a real disc.
    static function cdSetTrack(n, internal) {
        var m = MediaUtil.m();
        n = Number(n);
        if (n < 1) n = m.cdDisc.tracks.length;
        if (n > m.cdDisc.tracks.length) n = 1;
        m.cd.track = n; m.cd.time = 0; m.cd.op = 2;
        if (!internal) Bootstrap.host("cdTransport", "track", String(n));
        if (m.resource != 1) MediaUtil.setResource(1, undefined);
        else MediaUtil.announceCD();
    }
    static function cdSkip(dir, internal) {
        var m = MediaUtil.m();
        if (dir < 0 && m.cd.time > 3) {
            m.cd.time = 0; m.cd.op = 2;
            if (!internal) Bootstrap.host("cdTransport", "seek", "0");
            MediaUtil.announceCD(); return;
        }
        if (!internal) Bootstrap.host("cdTransport", dir > 0 ? "next" : "prev");
        if (m.cd.shuffle == 1 && dir > 0) {
            var n = m.cd.track;
            while (n == m.cd.track) n = 1 + Math.floor(Math.random() * m.cdDisc.tracks.length);
            MediaUtil.cdSetTrack(n, true);
            return;
        }
        MediaUtil.cdSetTrack(m.cd.track + dir, true);
    }
    static function cdSetOp(mode) {
        var m = MediaUtil.m();
        mode = Number(mode);
        if (mode == 2 || mode == 3 || mode == 1) {
            m.cd.op = mode;
            Bootstrap.host("cdTransport", mode == 2 ? "play" : mode == 3 ? "pause" : "stop");
        }
        else if (mode == 4 || mode == 5) {
            m.cd.time = Math.min(MediaUtil.cdTrack().duration, m.cd.time + 10); m.cd.op = 2;
            Bootstrap.host("cdTransport", "seekRel", "10");
        }
        else if (mode == 6 || mode == 7) {
            m.cd.time = Math.max(0, m.cd.time - 10); m.cd.op = 2;
            Bootstrap.host("cdTransport", "seekRel", "-10");
        }
        MediaUtil.announceCD();
    }
    // ---- 1s ticker: CD elapsed, scan stepping, song rotation ----
    static function tick() {
        var m = MediaUtil.m();
        if (!m || !m.tuner) return;
        if (m.resource == 1 && m.cd.op == 2) {
            m.cd.time += 1;
            var dur = MediaUtil.cdTrack().duration;
            if (m.cd.scan == 1 && m.cd.time >= 10) MediaUtil.cdSkip(1, true); // intro scan
            else if (m.cd.time >= dur) {
                if (m.cd.repeat == 1) { m.cd.time = 0; MediaUtil.announceCD(); }
                else MediaUtil.cdSkip(1, true);
            } else MediaUtil.fire("CDTrackPlaytime", Math.floor(m.cd.time));
        }
        if ((m.seekMode == 8 || m.seekMode == 9) && (m.resource == 0 || m.resource == 2)) {
            m.scanTick++;
            if (m.scanTick >= 5) { m.scanTick = 0; MediaUtil.seekStep(m.seekMode == 8 ? 1 : -1, false); }
        }
        var bucket = MediaUtil.songBucket();
        if (bucket != m.songBucket) {
            m.songBucket = bucket;
            if (m.resource == 2) {
                var song = MediaUtil.channelSong();
                MediaUtil.fire("SDARSArtistName", song[0]);
                MediaUtil.fire("SDARSSongTitle", song[1]);
            } else if (m.resource == 0) {
                var s2 = MediaUtil.stationSong();
                MediaUtil.fire("RadioText", MediaUtil.radioText());
                MediaUtil.fire("HDSongTitle", s2[1]);
                MediaUtil.fire("HDArtistName", s2[0]);
            }
        }
    }
    static function startTicker() {
        var m = MediaUtil.m();
        if (m.__ticker) return;
        m.__ticker = setInterval(function() { MediaUtil.tick(); }, 1000);
    }
}
