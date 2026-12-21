// SYNC 2 fake-backend bootstrap/shim SWF (our code, MTASC-compiled AS2).
// Defines fake Plugins.* objects BEFORE loading the real AppConsole.swf,
// exactly where WinCE native code injected them. JS host owns files/audio;
// bridge is ExternalInterface (original SWFs use neither EI nor fscommand).
import flash.external.ExternalInterface;

class Bootstrap {
    static var S;            // all shim state
    static var appClip;      // clip AppConsole.swf loads into
    static var debugClip;    // clip for force-load-any-SWF
    static var rootMc;

    // ---------- JS bridge ----------
    static function host(kind, a, b, c) {
        // synchronous JS call; returns JS return value (string/number/bool)
        try { return ExternalInterface.call("syncHost", kind, a, b, c); }
        catch (e) { return undefined; }
    }
    static function log(msg) { Bootstrap.host("log", String(msg)); }
    static function enc(v) {
        if (v == undefined) return "u:";
        if (typeof v == "boolean") return "b:" + (v ? "1" : "0");
        if (typeof v == "number") return "n:" + v;
        if (typeof v == "object") return "o:" + Bootstrap.objToStr(v);
        return "s:" + v;
    }
    static function dec(s) {
        if (s == undefined) return undefined;
        s = String(s);
        var t = s.substr(0, 2), rest = s.substr(2);
        if (t == "b:") return rest == "1";
        if (t == "n:") return Number(rest);
        if (t == "u:") return undefined;
        if (t == "o:") return Bootstrap.strToObj(rest);
        return rest;
    }
    static function objToStr(o) {
        var parts = [];
        for (var k in o) {
            var v = o[k];
            if (typeof v != "function" && typeof v != "object") parts.push(k + "=" + v);
        }
        return parts.join("&");
    }
    static function strToObj(s) {
        var o = {};
        if (!s) return o;
        var pairs = s.split("&");
        for (var i = 0; i < pairs.length; i++) {
            var eqi = pairs[i].indexOf("=");
            if (eqi > 0) {
                var v = pairs[i].substr(eqi + 1);
                o[pairs[i].substr(0, eqi)] = isNaN(Number(v)) || v == "" ? v : Number(v);
            }
        }
        return o;
    }

    // ---------- generic plugin stub ----------
    static function defaultFor(name) {
        var n = name;
        if (n.indexOf("Is") == 0 || n.indexOf("Has") == 0 || n.indexOf("Can") == 0 ||
            n.indexOf("is") == 0 || n.indexOf("has") == 0) return false;
        if (n.indexOf("Count") >= 0 || n.indexOf("count") >= 0) return 0;
        if (n.indexOf("Name") >= 0 || n.indexOf("String") >= 0 || n.indexOf("Text") >= 0 ||
            n.indexOf("Title") >= 0 || n.indexOf("Number") >= 0 && n.indexOf("Phone") >= 0) return "";
        if (n.indexOf("List") >= 0 || n.indexOf("Array") >= 0) return [];
        return 0;
    }
    static function makeProto() {
        var proto = {};
        var names = MethodNames.list;
        for (var i = 0; i < names.length; i++) {
            var nm = names[i];
            if (nm == "toString" || nm == "valueOf" || nm == "constructor" ||
                nm == "addListener" || nm == "removeListener" || nm == "StartEvents" ||
                nm == "StopEvents" || nm == "GetInstance" || nm == "getInstance") continue;
            proto[nm] = Bootstrap.makeStub(nm);
        }
        return proto;
    }
    static function makeStub(nm) {
        return function() {
            // Sound settings EQ (plugin owner varies): real values, forwarded to JS WebAudio EQ.
            // Encoding sourced from SoundSettings.swf / SoundBalanceFade.swf
            // disassembly 2026-12-18: Common.SoundUtil.toHex7to7/fromHex7to7
            // map signed -7..7 <-> NUMERIC 0..14 via StrictEquals (not hex
            // strings — a string "7" failed strict equality, GetStates fell
            // back to 0, fromHex7to7(0)=-7, so bars sat wrong and + sent -6).
            // GetBass/GetMidRange/GetTreble return numeric value+7.
            // GetBalance/GetFade are read RAW as signed -7..7 by both
            // SoundSettings.pullDataFromPlugin and SoundBalanceFade init
            // (align index = level+7), so they return the signed value.
            // Set*_Rq takes numeric value+7 for all five. Echo is an
            // AppConsole notification Menu.Sound.GET* with raw numeric
            // value+7 payload (handlers run fromHex7to7(eventInfo)).
            var eqs = Bootstrap.S.soundEq;
            if (nm == "GetBass") return eqs.bass + 7;
            if (nm == "GetMidRange") return eqs.mid + 7;
            if (nm == "GetTreble") return eqs.treble + 7;
            if (nm == "GetBalance") return eqs.balance;
            if (nm == "GetFade") return eqs.fade;
            if (nm == "SetBass" || nm == "SetMidRange" || nm == "SetTreble" || nm == "SetBalance" || nm == "SetFade" ||
                nm == "SetBass_Rq" || nm == "SetMidRange_Rq" || nm == "SetTreble_Rq" || nm == "SetBalance_Rq" || nm == "SetFade_Rq") {
                // Plugin surface is Set*_Rq(encoded). Bare Set* is the
                // SWF-internal message name; treat it the same encoded
                // way so a stray call can't store an out-of-range level.
                var enc = Number(arguments[0]);
                if (isNaN(enc) || enc < 0 || enc > 14) return 0;
                var v = enc - 7;
                nm = nm.split("_Rq")[0];
                if (nm == "SetBass") eqs.bass = v;
                else if (nm == "SetMidRange") eqs.mid = v;
                else if (nm == "SetTreble") eqs.treble = v;
                else if (nm == "SetBalance") eqs.balance = v;
                else eqs.fade = v;
                Bootstrap.host("eq", Bootstrap.enc(eqs));
                PersistShim.schedule();
                var ev = nm.substr(3).toUpperCase();
                Bootstrap.publish("Menu.Sound.GET" + ev, v + 7);
                return 1;
            }
            if (nm == "InstallFile" || nm == "BeginInstallationProcess" ||
                nm == "StartInstallation" ||
                nm == "FindInstallerDirectiveFiles" ||
                nm == "FindInstDirctiveFiles") {
                // No fake update : harmless searching
                // behavior, exactly like no installation media present.
                Bootstrap.host("installUpdate", nm); return 0;
            }
            // Display/Sound/Voice settings bag: setters persist, getters answer
            var bag = Bootstrap.S.settings, pk = this.__pluginName + ".";
            if ((nm.indexOf("Set") == 0 || nm.indexOf("Request") == 0) &&
                typeof arguments[0] != "object" && arguments[0] != undefined) {
                bag[pk + nm] = (typeof arguments[0] == "boolean") ? (arguments[0] ? 1 : 0) : arguments[0];
                PersistShim.schedule(); return 1;
            }
            if (nm.indexOf("Get") == 0 || nm.indexOf("Query") == 0) {
                var base = nm.substr(nm.indexOf("Get") == 0 ? 3 : 5);
                var cands = [pk + "Set" + base, pk + "Request" + base, pk + nm];
                for (var ci = 0; ci < cands.length; ci++)
                    if (bag[cands[ci]] != undefined) return bag[cands[ci]];
            }
            // log only first time per plugin+method to avoid flooding JS
            var key = this.__pluginName + "." + nm;
            if (!Bootstrap.S.seen[key]) { Bootstrap.S.seen[key] = true; Bootstrap.log("stub " + key + "(" + arguments.length + " args)"); }
            return Bootstrap.defaultFor(nm);
        };
    }
    static function makePlugin(name, overrides) {
        var o = {};
        o.__proto__ = Bootstrap.S.proto;
        o.__pluginName = name;
        o.__listeners = [];
        o.addListener = function(v) {
            for (var i = 0; i < this.__listeners.length; i++) if (this.__listeners[i] == v) return;
            this.__listeners.push(v);
        };
        o.removeListener = function(v) {
            for (var i = 0; i < this.__listeners.length; i++)
                if (this.__listeners[i] == v) { this.__listeners.splice(i, 1); return; }
        };
        o.StartEvents = function() { this.__eventsOn = true; };
        o.StopEvents = function() { this.__eventsOn = false; };
        if (overrides) for (var k in overrides) o[k] = overrides[k];
        Bootstrap.S.plugins[name] = o;
        return o;
    }
    static function fireListeners(plugin, method, arg) {
        if (!plugin) return;
        var ls = plugin.__listeners;
        for (var i = 0; i < ls.length; i++) {
            var v = ls[i];
            if (v && typeof v[method] == "function") {
                try { v[method](arg); } catch (e) { Bootstrap.log("listener err " + method + ": " + e); }
            }
        }
    }
    static function castItem(clsName, obj) {
        // AS2 cast syntax ClassName(obj) returns obj only if it is an instance;
        // native plugin objects are. Tag ours with the class prototype.
        var P = _global.Plugins;
        var cls = P && P.Media ? P.Media[clsName] : null;
        if (!cls && P && P.Phone) cls = P.Phone[clsName];
        if (cls && cls.prototype) obj.__proto__ = cls.prototype;
        return obj;
    }
    static function singleton(name, overrides) {
        var inst = Bootstrap.makePlugin(name, overrides);
        // AS2 `new ctor()` ignores a returned object; share via prototype instead
        var ctor = function() {};
        ctor.prototype = inst;
        ctor.GetInstance = function() { return inst; };
        ctor.getInstance = function() { return inst; };
        // also expose instance methods on ctor for static-style calls
        return ctor;
    }
    static function ctorReturning(name, overrides) {
        var inst = Bootstrap.makePlugin(name, overrides);
        // AS2 `new ctor()` ignores a returned object; share via prototype instead
        var ctor = function() {};
        ctor.prototype = inst;
        ctor.GetInstance = function() { return inst; };
        ctor.getInstance = function() { return inst; };
        return ctor;
    }

    // ---------- SingletonGateway ----------
    static function publish(name, payload) {
        // Emergency-state exit hygiene: JS simulateCrash 'off' (status
        // 2) and 'nophone' (status 4) return after the complaint line
        // WITHOUT dmSet EmergencyAssistInProcess=0 / crashIcon 0, and
        // cancelCrash then early-returns (!crashActive), leaving the
        // AS bezel/corner stuck in 911 mode. Clear AS-side on terminal
        // EA statuses: 2/4 after the complaint prompt, 9/16/17 sooner.
        if (name == "E911Assist.CRASHEVENTSTATUS") {
            var st = Number(payload);
            if (st == 2 || st == 4 || st == 9 || st == 16 || st == 17) {
                var delay = (st == 2 || st == 4) ? 12000 : 3500;
                
                setTimeout(function() {
                    Bootstrap.S.dm["E911Assist.EmergencyAssistInProcess"] = 0;
                    Bootstrap.setCrashBezel(false);
                    Bootstrap.publish("View.CrashModeNotification", { data: false });
                }, delay);
            }
        }
        var hs = Bootstrap.S.handlers[name];
        Bootstrap.host("notify", name, Bootstrap.enc(payload));
        if (!hs) return;
        var copy = hs.slice();
        for (var i = 0; i < copy.length; i++) {
            try { copy[i](payload); } catch (e) { Bootstrap.log("handler err " + name + ": " + e); }
        }
    }

    // ---------- DataManager ----------
    static function dmResult(res, code) {
        var o = { m_result: res, m_code: code };
        o.isOK = function() { return this.m_code == 1; };
        o.getResult = function() { return this.m_result; };
        o.getCode = function() { return this.m_code; };
        o.setResult = function(r) { this.m_result = r; };
        o.setCode = function(c) { this.m_code = c; };
        o.codeToString = function() { return this.m_code == 1 ? "OK" : "NotFound"; };
        o.toString = function() { return "[code=" + this.m_code + ", result=" + this.m_result + "]"; };
        return o;
    }
    static function dmGet(key) {
        // QuickDial slot 1 (Voice Mail) must survive CleanQuickDialList
        // on device disconnect/delete; serve it for any device suffix.
        if (String(key).indexOf("Phone.Voice Mail.") == 0)
            return Bootstrap.dmResult("Voice Mail.5550100.1", 1);
        if (Bootstrap.S.dm[key] != undefined) return Bootstrap.dmResult(Bootstrap.S.dm[key], 1);
        if (Bootstrap.S.resources[key] != undefined) return Bootstrap.dmResult(Bootstrap.S.resources[key], 1);
        return Bootstrap.dmResult(undefined, 2); // NotFound -> AS2 uses its English default
    }
    static function dmSet(key, val) {
        Bootstrap.S.dm[key] = val;
        Bootstrap.host("dmSet", key, Bootstrap.enc(val)); PersistShim.schedule();
        return Bootstrap.dmResult(val, 1);
    }
    // ---------- Media ----------
    static function mediaState() { return Bootstrap.S.media; }
    static function curTrack() {
        var m = Bootstrap.S.media;
        if (m.queue.length == 0) return null;
        return m.tracks[m.queue[m.qpos]];
    }
    static function mediaFire(name, val) {
        Bootstrap.fireListeners(Bootstrap.S.plugins["MediaStates"], name, val);
    }
    static function mediaAnnounce() {
        var m = Bootstrap.S.media, t = Bootstrap.curTrack();
        // Only announce ResourceUpdate on an actual resource CHANGE.
        // Sub-screens (Browse/Device, MPOptions, MPSongInfo, SIRIUSOptions)
        // call MediaStates.StartEvents() on load; re-firing ResourceUpdate
        // made PluginShortcuts treat it as a new source and bounce straight
        // back to the player (button audit 2026-12-17).
        if (m._resAnnounced != m.resource) {
            m._resAnnounced = m.resource;
            Bootstrap.mediaFire("ResourceUpdate", m.resource);
        }
        // Bluetooth Stereo is its own AUX device (auxSrc 3): the
        // USB queue is not its metadata. Announcing the USB track
        // + AUXMediaObject SONG (1) here is what made every BT
        // selection render the USB player under a BT highlight
        // (MediaPlayer.DisplaySettings' BT branch only runs on
        // load; this announce overwrote it). Official BT object
        // is AVRCP_SUPP_BT (12, MPConst) -> ShowAVRCPSuppBT
        // (mcBTStereo + device name); no BT title/artist exists
        // in this backend, so announce none -- never USB's.
        var bt = MediaUtil.isBtAux();
        // BT metadata is the real AMS title/artist from the iPhone
        // (host btMeta); object stays AVRCP_SUPP_BT (12). Never USB.
        var title = bt ? (m.btTitle || "") : (t ? t.title : ""),
            artist = bt ? (m.btArtist || "") : (t ? t.artist : ""),
            album = bt ? (m.btAlbum || "") : (t ? t.album : "");
        Bootstrap.mediaFire("AUXTitleName", title); Bootstrap.mediaFire("AUXArtistName", artist);
        Bootstrap.mediaFire("AUXAlbumName", album); Bootstrap.mediaFire("AUXGenreName", !bt && t ? t.genre : "");
        Bootstrap.mediaFire("AUXComposerName", ""); Bootstrap.mediaFire("AUXFileName", !bt && t ? t.file : "");
        Bootstrap.mediaFire("AUXFolderName", !bt && t ? t.folder : ""); Bootstrap.mediaFire("AUXPlaylistName", "");
        Bootstrap.mediaFire("AUXActiveTrackNum1", !bt && m.queue.length ? m.qpos + 1 : 0);
        Bootstrap.mediaFire("AUXNumberOfTracks", bt ? 0 : m.queue.length);
        Bootstrap.mediaFire("AUXTotalPlaytime", bt ? (m.btDuration || 0) : (t ? t.duration : 0));
        Bootstrap.mediaFire("AUXOperationMode", MediaUtil.auxOpMode());
        Bootstrap.mediaFire("AUXMediaObject", bt ? 12 : (t ? 1 : 13));
        Bootstrap.mediaFire("AUXRepeat", m.repeat); Bootstrap.mediaFire("AUXShuffle", m.shuffle);
        // Native fires GetAlbumArt(url) as a listener EVENT on track
        // change only (see fireAlbumArt: firing on every announce
        // stacked albArt clips and MPSongInfo snapshotted track 1).
        // Art is USB/SD-only (MediaUtil.currentArt): this
        // announce also runs on CD/tuner (StartEvents, library
        // load, index done), where it must CLEAR art, not
        // re-fire the USB track's.
        MediaUtil.fireAlbumArt(MediaUtil.currentArt());
        Bootstrap.host("mediaState", Bootstrap.enc({ title: title, artist: artist, album: album,
            pos: !bt && m.queue.length ? m.qpos + 1 : 0,
            total: bt ? 0 : m.queue.length, op: MediaUtil.auxOpMode() }));
    }
    static function mediaPlayQueue(queue, qpos) {
        var m = Bootstrap.S.media;
        // Explicit library play (voice play song/tracklist) is USB
        // playback: if BT is the current source, switch the source
        // to USB first instead of playing USB audio under BT.
        // BT-source transport never reaches here (guarded in
        // MediaShim.AUXSetOperationMode/AUXSkipTrack).
        if (MediaUtil.isBtAux())
            MediaUtil.setAux(1, "USB1", m.usbName || "USB");
        m.queue = queue; m.qpos = qpos; m.opMode = 2; m.time = 0;
        MediaUtil.refreshQueueKeys();
        var t = Bootstrap.curTrack();
        if (t) Bootstrap.host("media", "play", String(t.index), "restart");
        Bootstrap.mediaAnnounce();
    }
    static function mediaNext(dir, auto) {
        var m = Bootstrap.S.media;
        // Next/prev/ended while BT is current must not advance or
        // play the USB queue (BT config claims no NextPrevious).
        if (MediaUtil.isBtAux()) return;
        if (m.queue.length == 0) return;
        // USB previous: standard threshold -- past 3s into the track
        // the first Previous restarts it; at/under 3s (incl. a second
        // press right after a restart) it goes to the previous track.
        if (dir < 0 && !auto && m.time > 3) {
            m.opMode = 2; m.time = 0;
            var rt = Bootstrap.curTrack();
            if (rt) Bootstrap.host("media", "play", String(rt.index), "restart");
            Bootstrap.mediaAnnounce();
            return;
        }
        if (auto && m.repeat == 1) { /* repeat one: replay */ }
        else {
            m.qpos += dir;
            if (m.qpos >= m.queue.length) {
                if (m.repeat == 3 || !auto) m.qpos = 0;
                else { m.qpos = m.queue.length - 1; m.opMode = 1; Bootstrap.host("media", "stop"); Bootstrap.mediaAnnounce(); return; }
            }
            if (m.qpos < 0) m.qpos = m.queue.length - 1;
        }
        m.opMode = 2; m.time = 0;
        var t = Bootstrap.curTrack();
        if (t) Bootstrap.host("media", "play", String(t.index),
                              (auto && m.repeat == 1) ? "restart" : "");
        Bootstrap.mediaAnnounce();
    }
    // browse tree: categories -> artists/albums/genres/folders/tracks; items carry Id
    static function browseList() { return Bootstrap.S.media.browseItems; }
    static function setBrowse(items, title, isChild, parentId, viewType) {
        // While indexing, do NOT deliver browse list data:
        // Device.receive() disposes the indexing A2 and the
        // refreshed "Select Media" list renders behind/over
        // the box . mediaIndexDone rebuilds
        // categories (Browse up) or clears the stack (not up),
        // so dropping this delivery loses nothing.
        if (Bootstrap.S.media && Bootstrap.S.media._indexingActive) {
            Bootstrap.log("setBrowse deferred: indexing active");
            return;
        }
        for (var i = 0; i < items.length; i++) Bootstrap.castItem("ItemInfo", items[i]);
        Bootstrap.S.media.browseItems = items;
        // Device.AUXList(rawLocation) must precede AUXListBatch: it sets
        // location (IsChild/ParentItemId/ListSize/ViewType), aligns the
        // list window and enables row selection. Firing only the batch
        // rendered the categories but every row (and Browse All Sources,
        // under the unaligned list) was dead (button audit 2026-12-17).
        var header = Bootstrap.castItem("ItemHeader", {
            BrowseSourceID: 1, IsChild: !!isChild,
            ParentItemId: parentId || 0, DirectoryPath: "",
            TitleText: title || Bootstrap.S.media.deviceName || "USB",
            ViewType: viewType || 0, ListSize: items.length });
        // Native browse is async: Device.rowSelected calls GetItems and
        // THEN ShowLoadingDialog, expecting AUXListBatch/receive to
        // dispose it. Firing synchronously disposed the dialog before
        // it was shown, leaving "Loading..." stuck over the list.
        setTimeout(function() {
            // Re-check at delivery time: a setBrowse queued just
            // before indexing started would otherwise land
            // mid-index and Device.receive() would dispose the
            // indexing A2. mediaIndexDone rebuilds/clears.
            if (Bootstrap.S.media && Bootstrap.S.media._indexingActive) {
                Bootstrap.log("setBrowse delivery dropped: indexing active");
                return;
            }
            Bootstrap.mediaFire("AUXList", [header]);
            Bootstrap.mediaFire("AUXListBatch", undefined);
        }, 150);
    }
    static function uniqVals(field) {
        var seen = {}, out = [], ts = Bootstrap.S.media.tracks;
        for (var i = 0; i < ts.length; i++) {
            var v = ts[i][field] || ("Unknown " + field);
            if (!seen[v]) { seen[v] = true; out.push(v); }
        }
        out.sort();
        return out;
    }
    static function tracksWhere(field, val) {
        var out = [], ts = Bootstrap.S.media.tracks;
        for (var i = 0; i < ts.length; i++)
            if ((ts[i][field] || ("Unknown " + field)) == val) out.push(i);
        return out;
    }
    static function buildMedia() { return MediaShim.build(); }

    // ---------- Climate (ClimateShim.as) ----------
    static function climatePublish() { ClimateShim.publish(); }
    static function climatePress(code) { ClimateShim.press(code); }

    // ---------- Phone / E911 ----------
    static function phoneDevice() {
        // Native device objects expose AS2 getter methods: compiled SWFs
        // call obj.__get__isActive() / __get__name() / __get__address()
        // explicitly (verified in PhoneSmartCorner.swf bytecode), NOT
        // plain properties. Without them isActive read as undefined and
        // the Home phone corner never showed "<name> Connected".
        var d = { DeviceName: Bootstrap.S.phone.deviceName, Name: Bootstrap.S.phone.deviceName,
                 name: Bootstrap.S.phone.deviceName, isActive: Bootstrap.S.phone.connected,
                 BluetoothAddress: "00:11:22:33:44:55", Address: "00:11:22:33:44:55",
                 address: "00:11:22:33:44:55", btAddress: "00:11:22:33:44:55",
                 IsConnected: Bootstrap.S.phone.connected, Connected: Bootstrap.S.phone.connected,
                 SignalStrength: 4, BatteryLevel: 80, signalStrength: 4, batteryLevel: 80,
                 manufacturer: "Apple", type: 1, hfpCount: 1 };
        d.__get__name = function() { return this.name; };
        d.__get__isActive = function() { return this.isActive; };
        d.__get__address = function() { return this.address; };
        d.__get__manufacturer = function() { return this.manufacturer; };
        d.__get__type = function() { return this.type; };
        d.__get__hfpCount = function() { return this.hfpCount; };
        return d;
    }
    static function buildPhone() { return PhoneShim.build(); }

    // ---------- build Plugins namespace ----------
    static function buildPlugins() {
        var P = {};
        _global.Plugins = P;
        Bootstrap.S.proto = Bootstrap.makeProto();

        // DMResult (AppConsole redefines identically; ours covers pre-boot calls)
        var DMResult = function(res, code) { var o = Bootstrap.dmResult(res, code); for (var k in o) this[k] = o[k]; };
        P.DMResult = DMResult;

        P.DataManager = {
            getValue: function(k) { return Bootstrap.dmGet(k); },
            setValue: function(k, v) { return Bootstrap.dmSet(k, v); },
            deleteValue: function(k) { delete Bootstrap.S.dm[k]; return Bootstrap.dmResult(1, 1); },
            createGenericNamespace: function(ns) { return Bootstrap.dmResult(1, 1); },
            deleteGenericNamespace: function(ns) { return Bootstrap.dmResult(1, 1); },
            logLine: function(msg) { Bootstrap.log("DM: " + msg); }
        };
        P.Player = {
            transition: function(mode, values) { FadeUtil.doTransition(values); },
            trace: function(msg) { Bootstrap.log("trace: " + msg); },
            animationStart: function() {}, animationStop: function() {},
            setVRSelectionPopupActive: function(v) { Bootstrap.host("vrPopup", v ? "1" : "0"); },
            setWCISVisibility: function(v) { Bootstrap.host("wcis", v ? "1" : "0"); }
        };
        VoiceShim.installPlayer(P.Player);
        P.NLS = {
            getLocaleInfo: function(loc, type) {
                // Win32 LOCALE_* ids (Plugins.NLSConst), en-US answers
                if (type == 1) return "0409";          // ILANGUAGE
                if (type == 14) return ".";            // SDECIMAL
                if (type == 15) return ",";            // STHOUSAND
                if (type == 16 || type == 24) return "3;0";
                if (type == 17) return "2";            // IDIGITS
                if (type == 20) return "$";            // SCURRENCY
                if (type == 29) return "/";            // SDATE
                if (type == 30) return ":";            // STIME
                if (type == 31) return "M/d/yyyy";
                if (type == 32) return "dddd, MMMM dd, yyyy";
                if (type == 34) return "0";            // ILDATE: MDY
                if (type == 4108) return "6";          // IFIRSTDAYOFWEEK: en-US Sunday (0=Mon..6=Sun); Calendar.isStartSunday checks ==6, weekDaysName starts at ABBR_WEEKDAY[6]=Sun. Default "0" made calendar start Monday vs CERF Sun-first.
                if (type == 40) return "AM";
                if (type == 41) return "PM";
                if (type >= 42 && type <= 48) return ["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"][type-42];
                if (type >= 49 && type <= 55) return ["Mon","Tue","Wed","Thu","Fri","Sat","Sun"][type-49];
                if (type >= 56 && type <= 67) return ["January","February","March","April","May","June","July","August","September","October","November","December"][type-56];
                if (type >= 68 && type <= 79) return ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"][type-68];
                return "0";
            },
            getDateFormat: function(loc, flags, sysTime, fmt) { return ShimUtil.formatDate(fmt); },
            getTimeFormat: function(loc, flags, sysTime, fmt) { return ShimUtil.formatDate(fmt); }
        };
        // SingletonGateway
        var gw = Bootstrap.makePlugin("SingletonGateway", {
            RegisterNotificationHandlers: function(arr) {
                if (!arr) return;
                for (var i = 0; i < arr.length; i++) {
                    var name = arr[i][0], fn = arr[i][1];
                    if (!Bootstrap.S.handlers[name]) Bootstrap.S.handlers[name] = [];
                    var dup = false;
                    for (var j = 0; j < Bootstrap.S.handlers[name].length; j++)
                        if (Bootstrap.S.handlers[name][j] == fn) dup = true;
                    if (!dup) Bootstrap.S.handlers[name].push(fn);
                }
            },
            UnregisterNotificationHandlers: function(arr) {
                if (!arr) return;
                for (var i = 0; i < arr.length; i++) {
                    var hs = Bootstrap.S.handlers[arr[i][0]];
                    if (hs) for (var j = hs.length - 1; j >= 0; j--) if (hs[j] == arr[i][1]) hs.splice(j, 1);
                }
            },
            SendNotification: function(name, data) {
                Bootstrap.host("asNotify", name, Bootstrap.enc(data));
                // AS2->AS2 View.* events travel the same bus
                var hs = Bootstrap.S.handlers[name];
                if (hs) { var copy = hs.slice(); for (var i = 0; i < copy.length; i++) { try { copy[i](data); } catch (e) {} } }
                // EmergencyAssist.InformCMNToInfoStatusBar sends this
                // itself; JS only ever sends crashIcon 0 (clear). Track
                // it here so the emergency bezel applies on a real crash.
                if (name == "View.CrashModeNotification")
                    Bootstrap.setCrashBezel(!!(data && data.data));
            }
        });
        P.SingletonGateway = { GetInstance: function() { return gw; }, getInstance: function() { return gw; } };

        // AppConsolePlugin
        var acp = Bootstrap.makePlugin("AppConsolePlugin", {
            Beep: function() { Bootstrap.host("beep"); },
            MessageCenter_Chime: function(id) { Bootstrap.host("chime", String(id)); },
            GetReleaseInformation: function() { return "SYNC2\tfake-backend\tfalse"; },
            IsModuleProvisioningComplete: function() { return true; },
            VR_ListItemSelected: function(i) { Bootstrap.host("vrListSelect", String(i)); },
            PM_GetState: function() { return NavShim.pmGet(); },
            PM_SimulateState: function(v) { NavShim.pmSet(v); },
            PM_RequestState: function(v) { return NavShim.pmRequest(v); },
            PM_TestEvents: function() { return NavShim.pmTest(); },
            PM_SetPowerRequirement: function() { return 1; },
            PM_ReleasePowerRequirement: function() { return 1; },
            GetCurrentRegion: function() { return "US"; },
            IsUSBConnected: function() { return true; },
            IsBluetoothConnected: function() { return Bootstrap.S.phone.connected; },
            IsBTAudioConnected: function() { return Bootstrap.S.phone.connected; },
            IsSDCardConnected: function() { return false; }, // non-nav: no map SD
            BroadcastStateEvents: function(v) {
            },
            RequestStateChange: function(state, extra) {
                return NavShim.requestView(state, extra);
            },
            GetCurrentState: function() { return NavShim.getCurrentState(); },
            SetCurrentState: function(s) { return NavShim.setCurrentState(s); },
            ReportHMICurrentState: function(s) { NavShim.setCurrentState(s); Bootstrap.host("viewSet", String(s)); },
            ReportHMICanceledState: function(s) { Bootstrap.log("ReportHMICanceledState " + s); },
            // Native transient arbitration lives in MediaUtil
            // (Bootstrap class is at MTASC 32K bytecode limit):
            // forwards all content to AppConsole.
            // DisplayMessageImmediate, expires finite durations.
            DisplayTransientMessage: function(content, messageID, mediaSourceType, duration) {
                return MediaUtil.displayTransient(content, messageID, duration);
            },
            CancelTransientMessage: function(id) {
                MediaUtil.cancelTransient(id);
            },
            ResumeFlashRendering: function() {},
            WelcomeAnimationComplete: function() {}
        });
        VoiceShim.installAppConsole(acp);
        P.AppConsolePlugin = { GetInstance: function() { return acp; }, getInstance: function() { return acp; } };

        var media = Bootstrap.buildMedia();
        P.Media = P.Media || {};
        P.Media.Commands = Bootstrap.ctorReturning("MediaCommands", null);
        // ctorReturning made a second instance; rebind to the real ones:
        Bootstrap.S.plugins["MediaCommands"] = media.commands; Bootstrap.S.plugins["MediaStates"] = media.states;
        P.Media.Commands = function() {}; P.Media.Commands.prototype = media.commands;
        P.Media.States = function() {}; P.Media.States.prototype = media.states;

        var phone = Bootstrap.buildPhone();
        P.PhonePlugin = { getInstance: function() { return phone; }, GetInstance: function() { return phone; } };

        var climate = Bootstrap.makePlugin("ClimatePlugin", {
            // Front buttons (temp +/-, AUTO, A/C, MAX, defrost, recirc,
            // DUAL, fan, modes, power) all arrive via
            // Frt_System_Button_Stat (ClimateControl_CGEA_1_2) — this
            // was missing, so every climate button hit the generic stub
            // and temp/indicators never changed.
            Frt_System_Button_Stat: function(code) { Bootstrap.climatePress(Number(code)); },
            // ConditionSt carries seat heat/cool requests (codes 1-4),
            // NOT the front-button codes.
            ConditionSt_ButtonStat: function(code) {
                var c = Bootstrap.S.climate, n = Number(code);
                if (n == 1) c.driverSeat = (c.driverSeat + 1) % 4;
                else if (n == 2) c.driverSeat = (c.driverSeat + 3) % 4;
                else if (n == 3) c.passSeat = (c.passSeat + 1) % 4;
                else if (n == 4) c.passSeat = (c.passSeat + 3) % 4;
                
                Bootstrap.climatePublish();
            },
            HtdStrWhl_SftBtt_State: function(code) { Bootstrap.S.climate.heatedWheel = !Bootstrap.S.climate.heatedWheel; Bootstrap.climatePublish(); },
            Rear_Man_ATC_Button_Status: function(code) {  },
            GetLastDrvrTemperatureValues: function() { return Bootstrap.S.climate.driverTempStr; },
            GetLastPassgrTemperatureValues: function() { return Bootstrap.S.climate.passTempStr; },
            GetLastDrvrTemperatureValuesCGEA13: function() { return Bootstrap.S.climate.driverTempStr; },
            GetLastPassgrTemperatureValuesCGEA13: function() { return Bootstrap.S.climate.passTempStr; },
            GetLastRearLeftTemperatureValues: function() { return Bootstrap.S.climate.driverTempStr; },
            // 7 = VEH_Running_2 (engine running); 1 read as engine-off
            // and disabled seat/AC/recirc enablement in Climate.
            PwPck_D_Stat: function() { return 7; },
            GetClimateUserdata: function() { return ShimUtil.climateUserdata(Bootstrap.S.climate); }
        });
        // Climate SWF does an AS2 cast: Plugins.ClimatePlugin(plugin)
        // (ClimateControl_CGEA_1_2). A plain {GetInstance} object is
        // not callable / not a class, so the cast yielded null and
        // every GUI climate button silently no-opped (2026-12-18
        // audit: beep + pressFunc, never climate DN). Provide a real
        // ctor whose prototype is in the instance's proto chain
        // (above the generic stub proto) so the cast returns it.
        var climateCtor = function() {};
        var climateProto = {};
        climateProto.__proto__ = Bootstrap.S.proto;
        climateCtor.prototype = climateProto;
        climate.__proto__ = climateProto;
        climateCtor.GetInstance = function() { return climate; };
        climateCtor.getInstance = function() { return climate; };
        P.ClimatePlugin = climateCtor;

        var e911 = Bootstrap.makePlugin("E911Assist", {
            E911Ready: function() { return true; },
            E911AssistMode: function() { return Bootstrap.S.e911.mode; },
            // Mirror PhoneShim.Set911Assist: EmergencyAssistSettings
            // toggles via the E911 plugin, not PhonePlugin; without
            // this the generic Set* stub only stored a settings-bag
            // value and mode/host/persist never updated.
            SetE911AssistMode: function(v) {
                Bootstrap.S.e911.mode = v ? 1 : 0;
                Bootstrap.log("SetE911AssistMode=" + v);
                Bootstrap.host("e911Mode", String(Bootstrap.S.e911.mode));
                PersistShim.schedule(); return true; },
            E911CancelCall: function() {
                Bootstrap.log("E911CancelCall (in-app Cancel)");
                // Clear AS emergency state even if JS cancelCrash
                // ignores it (off/nophone modes set crashActive=false).
                Bootstrap.S.dm["E911Assist.EmergencyAssistInProcess"] = 0;
                Bootstrap.setCrashBezel(false);
                Bootstrap.host("e911Cancel");
            },
            EAssistCancelConfirmation: function() {},
            IsE911ConfiguredCorrectly: function() { return true; },
            IsMyKeyOverrideEnabled: function() { return false; },
            EmergencyNumber: function() { return "911"; },
            Latitude: function() { return Bootstrap.S.vehicle.lat; },
            Longitude: function() { return Bootstrap.S.vehicle.lon; },
            Altitude: function() { return 200; },
            E911IgnitionType: function() { return 1; },
            PhoneAudioTransferred: function() { return false; }
        });
        P.E911Assist = { GetInstance: function() { return e911; }, getInstance: function() { return e911; } };

        var nav = Bootstrap.makePlugin("NavPlugin", {
            mapDataExists: function() { return false; }, // non-nav unit
            mapDataVersionOK: function() { return false; },
            checkSDCardSecurity: function() { return false; },
            // NavApplet.isNavOKToRun(true) also requires this; generic stub
            // returned 0, so Nav ctor quitNavApplet() instead of loading,
            // leaving Nav.SDNavRunning=0 and the Home Nav corner dead.
            waitForNavDatabases: function() { return true; },
            navIsQuitting: function() { return false; },
            displayMap: function() { Bootstrap.log("displayMap ignored (non-nav)"); },
            exitNavigation: function() {},
            startNavigation: function() { Bootstrap.log("startNavigation ignored (non-nav)"); },
            getFavoriteCount: function() { return 0; },
            getPreviousPointCount: function() { return 0; },
            getWayPointListSize: function() { return 0; },
            getTrafficIncident: function() { return null; },
            toShortStateName: function(s) { return s; },
            vcaSetUtteranceID: function(id) { Bootstrap.host("vrUtterance", String(id)); }
        });
        P.NavPlugin = { GetInstance: function() { return nav; }, getInstance: function() { return nav; } };

        // generic singletons / constructors for everything else harvested
        var singles = ["ActiveParkAssistPlugin", "PDCPlugin", "RearViewCam",
            "BezelDiagnosticsPlugin", "GenericPlugin", "CppmPlugin",
            "TBASetupPlugin", "TBAOpPlugin", "ProvisioningPlugin"];
        for (var i = 0; i < singles.length; i++) P[singles[i]] = Bootstrap.singleton(singles[i], null);
        P.AlertManager = P.AlertManager || {};
        P.AlertManager.AlertManagerPlugin = Bootstrap.singleton("AlertManagerPlugin", {
            EnumerateAlerts: function() { return []; }
        });
        P.MenuApp = P.MenuApp || {};
        var menuSingles = ["MenuPlugin", "SettingsPlugin", "VehiclePlugin", "DisplayPlugin", "SoundPlugin",
            "ClockSettingsPlugin", "WifiPlugin"];
        for (var j = 0; j < menuSingles.length; j++) P.MenuApp[menuSingles[j]] = Bootstrap.singleton(menuSingles[j], null);
        // vehicle plugin specifics
        var clockP = Bootstrap.S.plugins["ClockSettingsPlugin"];
        clockP.GetSyncLocalTime = function() { var d = new Date(); return d.getFullYear() + ":" + (d.getMonth()+1) + ":" + d.getHours() + ":" + d.getMinutes(); };
        var setP = Bootstrap.S.plugins["SettingsPlugin"];
        SettingsShim.buildSettings(setP);
        var veh = Bootstrap.S.plugins["VehiclePlugin"];
        veh.isAmbientLightingProvisioned = function() { return false; }; // the user: remove ambient lighting (CERF Vehicle = Valet only)
        veh.isVehicleHealthReportProvisioned = function() { return false; };
        veh.isESCModeProvisioned = function() { return true; };
        veh.GetAmbientLightColor = function() { return Bootstrap.S.vehicle.ambientColor; };
        veh.SetAmbientLightColor = function(c) { Bootstrap.S.vehicle.ambientColor = c; Bootstrap.host("ambient", String(c)); PersistShim.schedule(); };
        veh.GetAmbientLightIntensity = function() { return Bootstrap.S.vehicle.ambientIntensity; };
        veh.SetAmbientLightIntensity = function(v) { Bootstrap.S.vehicle.ambientIntensity = v; PersistShim.schedule(); };
        SettingsShim.buildVehicle(veh);
        P.MenuApp.VHR = Bootstrap.ctorReturning("VHR", null);
        P.TDI = P.TDI || {};
        P.TDI.TDIPlugin = Bootstrap.singleton("TDIPlugin", { repeatAudio: function() { Bootstrap.host("prompt", "102001"); } });
        P.Info = P.Info || {};
        P.Info.Installation = Bootstrap.ctorReturning("Installation", null);
        P.InputMethodsPlugin = Bootstrap.ctorReturning("InputMethodsPlugin", null);
        P.NativeApplet = function(name) {
            var o = Bootstrap.makePlugin("NativeApplet:" + name, {
                Show: function(v) {}, Hide: function() {}, Start: function() {}, Stop: function() {}
            });
            return o;
        };
        // NB: ctorReturning, not return-object: AS2 `new ctor()` ignores a
        // returned object, so the old stub's Show/Hide never even ran.
        P.AppConsoleBackground = Bootstrap.ctorReturning("AppConsoleBackground", {
            Show: function(v) { BackgroundUtil.show(v); },
            Hide: function() { BackgroundUtil.show(false); },
            SnapToState: function(state) { BackgroundUtil.snap(state); },
            MoveToState: function(state) { BackgroundUtil.move(state); }
        });
        P.TestObject = function(tag) { return Bootstrap.makePlugin("TestObject", null); };
        P.SingletonGatewayTest = Bootstrap.ctorReturning("SingletonGatewayTest", null);
        P.SingletonGatewayTestObj = Bootstrap.ctorReturning("SingletonGatewayTestObj", null);
        P.SyncTestHookPlugin = {
            InTestMode: function() { return true; }, // gives us SyncViewSet; only adds logging calls
            SyncViewSet: function(screen) { NavShim.noteScreen(screen); Bootstrap.host("viewSet", String(screen)); },
            SyncObjectInstanceCreated: function() {},
            SyncButtonStateChanged: function() {},
            SyncIndicatorRangeSet: function() {},
            SyncIndicatorCurrentValueSet: function() {},
            SyncScrollbarPositionSet: function() {}
        };
        P.OutsideAirTempInfo = function() {
            var o = { temperature: Bootstrap.S.vehicle.outsideTemp, Temperature: Bootstrap.S.vehicle.outsideTemp };
            return o;
        };
    }

    // ---------- host -> AS events ----------
    static function onHostEvent(kind, a, b, c) {
        if (kind == "restoreState") PersistShim.restore(Bootstrap.strToObj(String(a).substr(2)));
        else if (kind == "snapshotState") PersistShim.snapshot();
        else if (kind == "notify") Bootstrap.publish(a, Bootstrap.dec(b));
        else if (kind == "dmSet") {
            Bootstrap.S.dm[a] = Bootstrap.dec(b);
            if (a == "E911Assist.EmergencyAssistInProcess" && Number(Bootstrap.S.dm[a]) == 0)
                Bootstrap.setCrashBezel(false);
        }
        else if (kind == "forceState") VoiceShim.forceState(a, b);
        else if (kind == "entOff" || kind == "entOn") UiFixShim.setEntOff(kind == "entOff");
        else if (kind == "cdPopup" || kind == "qdDialog")
            UiFixShim.hostPopup(kind);
        else if (kind == "debugScene") DebugShim.enable();
        else if (kind == "debugVals") DebugShim.setVals(a);
        else if (kind == "debugNowPlaying") {
            DebugShim.vals.nowPlaying = a || "";
            DebugShim.vals.nowPlayingSrc = b || "";
        }
        else if (kind == "debugList") DebugList.setList(a, b);
        else if (kind == "debugClips") {
            if (Bootstrap.appClip) UiFixShim.dumpAll();
        }
        else if (kind == "popupProbe") UiFixShim.probePopups();
        else if (kind == "forceSwf") {
            Bootstrap.debugClip._visible = true;
            Bootstrap.debugClip.loadMovie(a);
        } else if (kind == "hideDebugSwf") {
            Bootstrap.debugClip.unloadMovie(); Bootstrap.debugClip._visible = false;
        } else if (kind == "library") {
            MediaUtil.libraryLoaded(a, b, c);
        } else if (kind == "mediaCue") {
            MediaUtil.mediaCue(Number(a), Number(b));
        } else if (kind == "mediaIndexStart") {
            MediaUtil.mediaIndexStart();
        } else if (kind == "mediaIndexDone") {
            MediaUtil.mediaIndexDone();
        } else if (kind == "mediaAnnounce") { Bootstrap.mediaAnnounce();
        } else if (kind == "mediaTime") {
            // USB element position is not BT position: keep it for
            // the return to USB, never announce it as BT elapsed.
            Bootstrap.S.media.time = Number(a);
            var t = Bootstrap.curTrack();
            if (t && !t.duration && Number(b) > 0) t.duration = Math.floor(Number(b));
            if (!MediaUtil.isBtAux()) {
                Bootstrap.mediaFire("AUXTrackPlaytime", Math.floor(Bootstrap.S.media.time));
                Bootstrap.mediaFire("TrackPlaytime", Math.floor(Bootstrap.S.media.time));
            }
        } else if (kind == "btMeta") {
            // Real AMS metadata from JS bt poll: a=title b=artist
            // c="album|durationSec|playing01". Store + re-announce
            // only while BT is current (getters serve it then).
            var mm = Bootstrap.S.media;
            mm.btTitle = (a && a != "null" && a != "undefined") ? a : ""; mm.btArtist = (b && b != "null" && b != "undefined") ? b : "";
            var bp = String(c || "").split("|");
            mm.btAlbum = bp[0] || ""; mm.btDuration = Number(bp[1]) || 0;
            // bp[4] = lookup album-art URL, only sent when the
            // Entertainment debug BT album art toggle is ON
            // (default off = stock SYNC 2, no BT art).
            mm.btArt = bp[4] || "";
            mm.btOpMode = bp[2] == "1" ? 2 : 3;
            // bp[3] = real paired BT device name ("" = none ->
            // stock "BT Stereo" via btSourceName).
            var bdn = bp[3] || "";
            if (bdn == "null" || bdn == "undefined") bdn = "";
            if (mm.btDeviceName != bdn) {
                mm.btDeviceName = bdn;
                if (MediaUtil.isBtAux() && mm.auxSrc) {
                    mm.auxSrc.DeviceName = MediaUtil.btSourceName();
                    mm.deviceName = mm.auxSrc.DeviceName;
                }
            }
            if (MediaUtil.isBtAux()) Bootstrap.mediaAnnounce();
        } else if (kind == "mediaEnded") {
            Bootstrap.mediaNext(1, true);
        } else if (kind == "mediaPlay") { // debug panel / steering transport
            var cmd = Bootstrap.S.plugins["MediaCommands"];
            var res = Bootstrap.S.media.resource;
            if (a == "play" || a == "pause") {
                var op = a == "play" ? 2 : 3;
                if (res == 1) MediaUtil.cdSetOp(op);
                else if (res == 2) cmd.SDARS_SetOperationMode(op);
                else if (res == 8) cmd.AUXSetOperationMode(op);
            }
            else if (a == "next" || a == "prev") {
                var dir = a == "next" ? 1 : -1;
                if (res == 1) MediaUtil.cdSkip(dir);
                else if (res == 0 || res == 2) MediaUtil.seekStep(dir, false);
                else if (MediaUtil.isBtAux()) Bootstrap.host("bt", a);
                else Bootstrap.mediaNext(dir, false);
            }
            else if (a == "track") {
                // Fresh shuffle mix after the chosen track when
                // shuffle-all is on (identity queue otherwise).
                var built2 = MediaUtil.buildQueueFor(Number(b));
                Bootstrap.mediaPlayQueue(built2[0], built2[1]);
            }
            else if (a == "queue") {
                // Voice play artist/album/genre: queue = those tracks only
                var parts = String(b).split(","), qq = [];
                for (var qi2 = 0; qi2 < parts.length; qi2++)
                    if (parts[qi2] != "") qq.push(Number(parts[qi2]));
                if (qq.length) Bootstrap.mediaPlayQueue(qq, 0);
            }
        } else if (kind == "phone") {
            // No transient-message workaround: OnPhoneConnected handlers
            // set the real main/corner labels from GetActiveDeviceData().
            if (a == "connect") { Bootstrap.S.phone.connected = true; Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneConnected", Bootstrap.phoneDevice()); }
            else if (a == "disconnect") PhoneShim.hostPhoneCmd(a, b);
            else if (a == "incoming") {
                Bootstrap.S.phone.callNumber = b || "555-0100"; Bootstrap.S.phone.callState = 1;
                Bootstrap.S.phone.incoming = true; Bootstrap.S.phone.callName = "";
                Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneRing", Bootstrap.S.phone.callNumber);
            } else if (a == "answer") {
                // Cluster Accept . Same plugin call the native
                // Phone SWF makes in callAcceptHandler
                // (decompiled Phone.as: this._plugin.PhoneAnswer()):
                // PhoneShim.answer sets callState=2, fires
                // OnPhoneAnswerComplete (hides incoming dialog) +
                // OnPhoneCallConnected, and fireCallState reports
                // phoneState call=2 to JS, which declares the call
                // active and broadcasts it to the cluster.
                Bootstrap.S.plugins["PhonePlugin"].PhoneAnswer();
            } else if (a == "mute" || a == "privacy" || a == "hold") {
                PhoneShim.hostPhoneCmd(a, b);
            } else if (a == "hangup" || a == "callEnded") {
                // "Call Ended" little-box popup: Phone.OnPhoneHangupComplete
                // shows DisplayTimeoutOneButtonDialog("Call Ended",3000,
                // APPTYPE_TOPLEFT, OK) when connected + showCallEndedPopUp.
                Bootstrap.S.plugins["PhonePlugin"].PhoneHangUp();
            }
            else if (a == "dnd") { Bootstrap.S.phone.dnd = b == "1"; PersistShim.schedule(); }
            else if (a == "rename") {
                // Debug phone-name box: update every label source.
                Bootstrap.S.phone.deviceName = b;
                var devs = PhoneShim.devices();
                if (devs.length) devs[0].name = b;
                PersistShim.schedule();
                if (Bootstrap.S.phone.connected)
                    Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneConnected", Bootstrap.phoneDevice());
            }
            else if (a == "addcontact") {
                // Transient contact (call any made-up name): name|number
                var _parts = String(b || "").split("|");
                if (_parts.length >= 2) {
                    var _pd = PhoneShim.phoneData(), _found = false;
                    for (var _ci = 0; _ci < _pd.contacts.length; _ci++)
                        if (_pd.contacts[_ci].name == _parts[0]) _found = true;
                    if (!_found) {
                        _pd.contacts.push({ name: _parts[0], email: "", photo: "",
                            phones: [{ phoneNumber: _parts[1], locationType: 1, locationIndex: 0 }] });
                        _pd.contacts.sortOn("name");
                    }
                }
            }
            else if (a == "dial") Bootstrap.S.plugins["PhonePlugin"].PhoneDial(b || "555-0100");
            else if (a == "voicedial") {
                // Native VCA fires OnPhoneVoiceDialRequest(number) before
                // dialing; PhoneUtil stores it for console/dialer labels.
                Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
                    "OnPhoneVoiceDialRequest", b || "555-0100");
                Bootstrap.S.plugins["PhonePlugin"].PhoneDial(b || "555-0100");
            }
        } else if (kind == "callEnded") {
            Bootstrap.S.plugins["PhonePlugin"].PhoneHangUp();
        } else if (kind == "climate") {
            if (a == "press") Bootstrap.climatePress(Number(b));
            else if (a == "publish") Bootstrap.climatePublish();
            else if (a == "set") { var o = Bootstrap.strToObj(b);
                for (var k in o) Bootstrap.S.climate[k] = isNaN(Number(o[k])) ? o[k] : Number(o[k]);
                if (Bootstrap.S.climate.passTemp != Bootstrap.S.climate.driverTemp)
                    Bootstrap.S.climate.dual = true;
                Bootstrap.S.climate.driverTempStr = Bootstrap.S.climate.driverTemp + "°F";
                Bootstrap.S.climate.passTempStr = Bootstrap.S.climate.passTemp + "°F"; Bootstrap.climatePublish(); }
        } else if (kind == "e911") {
            if (a == "mode") Bootstrap.S.e911.mode = Number(b);
        } else if (kind == "vehicle") {
            var vo = Bootstrap.strToObj(b); for (var vk in vo) Bootstrap.S.vehicle[vk] = vo[vk];
            ShimUtil.publishVehicleState();
        } else if (kind == "vr") {
            // Voice session via AppConsole notifications (ACVoice): host
            // must send state THEN command — VRSETSTATEONLY alone only
            // stores the session, SETCOMMANDONLY triggers VR_SetState()
            // which shows/hides VoiceConsoleObject + VUI/WCIS popups.
            if (a == "state") Bootstrap.publish("AppConsole.VRSETSTATEONLY", Number(b));
            else if (a == "command") Bootstrap.publish("AppConsole.SETCOMMANDONLY", Number(b));
            else if (a == "ready") Bootstrap.publish("AppConsole.VRREADY", true);
            else if (a == "popup") Bootstrap.publish("AppConsole.VRDISPLAYPOPUP", Number(b));
            else if (a == "pagedown") Bootstrap.publish("AppConsole.VRPAGEDOWN", true);
            else if (a == "pageup") Bootstrap.publish("AppConsole.VRPAGEUP", true);
            else if (a == "dialogue") { Bootstrap.S.dm["VCA.CurrentDialogueName"] = b; Bootstrap.publish("AppConsole.VRDIALOGUPDATE", b); }
        } else if (kind == "crashIcon") {
            // View.CrashModeNotification payload is an Object {data:bool};
            // the host enc/dec bridge would turn false into the truthy
            // string "false", so publish the real object here. This is
            // what clears the 911 bezel icon (ACCrashHandler.ShowCrashIcon).
            Bootstrap.publish("View.CrashModeNotification", { data: a == "1" });
            Bootstrap.setCrashBezel(a == "1");
        } else if (kind == "cdDisc") {
            // Real audio CD from JS (cd.js): recs like "library"
            // (index/title/artist/album/genre/file/folder/duration/art),
            // meta o:present=..&artist=..&album=... Adopt real titles
            // in place of the fake ABBA disc; present=0 restores ABBA.
            var mm = Bootstrap.S.media, meta = Bootstrap.strToObj(String(b || "").substr(2));
            if (!mm.cd) mm.cd = { track: 1, op: 1, time: 0, repeat: 2,
                                  shuffle: 2, scan: 2, compression: 1 };
            if (Number(meta.present) == 1 && a) {
                var drecs = String(a).split("\x1e"), dtracks = [], dart = "";
                for (var di = 0; di < drecs.length; di++) {
                    if (!drecs[di]) continue;
                    var df = drecs[di].split("\x1f");
                    dtracks.push([df[1] || ("Track " + (di + 1)), Number(df[7]) || 0]);
                    if (df[8]) dart = df[8];
                }
                if (dtracks.length) {
                    mm.cdDisc = { artist: meta.artist || "", album: meta.album || "",
                                  genre: "", tracks: dtracks };
                    mm.cdArt = dart; mm.cdReal = true;
                    if (mm.cd.track > dtracks.length) mm.cd.track = 1;
                    Bootstrap.log("cdDisc: real disc " + mm.cdDisc.artist + " - " +
                        mm.cdDisc.album + " (" + dtracks.length + " tracks)");
                } else Bootstrap.log("cdDisc: present=1 but no track recs; keeping prior state");
            } else {
                // No disc: NO fake album. Empty disc + slots=0 makes
                // Media show its real "No disc..." popup (Media.as
                // NoDiscPopup) instead of switching to a fake CD.
                mm.cdDisc = MediaData.noDisc(); mm.cdArt = ""; mm.cdReal = false;
                mm.cd.track = 1; mm.cd.op = 1; mm.cd.time = 0;
                Bootstrap.log("cdDisc: no disc in drive");
            }
            if (mm.resource == 1) MediaUtil.announceCD();
        } else if (kind == "cdState") {
            // JS real-CD playback state o:track=&op=&time=&duration=&total=
            var cm = Bootstrap.S.media, co = Bootstrap.strToObj(String(a || "").substr(2));
            if (co.track) cm.cd.track = Math.max(1, Math.min(cm.cdDisc.tracks.length, Number(co.track)));
            if (co.op != undefined) cm.cd.op = Number(co.op);
            if (co.time != undefined) cm.cd.time = Number(co.time);
            if (cm.resource == 1) MediaUtil.announceCD();
        } else if (kind == "volume") {
            MediaUtil.volumeOverlay(a); // see MediaUtil (32K class cap)
        } else if (kind == "source") {
            // Direct audio-source switch (gauge cluster, the user
            // 2026-12-21: no fake touchscreen taps). Dispatches the
            // exact MediaCommands the real touchscreen ultimately
            // calls (decompiled Media Control.MediaControl
            // .SendCommands -> pluginCommands.USB/BTStereo/CD/SAT/
            // SD/LineIn/SelectAMFMBand). No screen navigation: the
            // ResourceUpdate announce updates console/corner in
            // place, like a cluster switch in a real car.
            MediaShim.directSource(a); // dispatch in MediaShim (32K cap)
        } else if (kind == "ping") {
            Bootstrap.host("pong", Bootstrap.S.currentScreen || "");
        }
    }

    // Emergency (911) bezel: ACCrashHandler.ShowCrashIcon puts iconE911
    // at x=315 (3-button nav layout: info/home/settings) or x=330
    // (2-button non-nav: home/settings), where it covers the large Home
    // button. the user wants 911/home/settings during a 911 call, so swap
    // the large 2-button pair for the small 3-button home/settings pair
    // (assets already in mcBezel) and put 911 in the info slot, copying
    // the large buttons' onRelease handlers onto the small ones.
    static function setCrashBezel(active) {
        Bootstrap.S.crashActive = !!active;
        Bootstrap.applyCrashBezel();
    }
    static function applyCrashBezel() {
        var bez = Bootstrap.appClip && Bootstrap.appClip.mcBezel;
        var down = bez && bez.bgDownBezel;
        if (!down || !down.iconHome) return;
        var home = down.iconHome;
        if (Bootstrap.S.crashActive) {
            // Button plate behind the 911 icon: iconInfo carries the
            // left small-button background in the 3-button layout; it
            // is hidden in non-nav, leaving the red 911 logo floating
            // over the bar with no button behind it. Show the plate,
            // hide the "i" glyph, keep 911 icon on top.
            if (down.iconInfo) {
                // Exact nav-unit layout (ACBezelButtons nav+climate):
                // iconInfo.infoBtn + iconHome.homeBtn + iconSettingsBtn
                // visible, large pair hidden. The info button plate
                // sits behind the 911 icon (ICON_X_3_BUTTONS=315).
                down.iconInfo._visible = true;
                if (down.iconInfo.infoBtn) down.iconInfo.infoBtn._visible = true;
            }
            if (home.btnHomeLarge.onRelease) home.homeBtn.onRelease = home.btnHomeLarge.onRelease;
            if (home.btnSettingsLarge.onRelease) down.iconSettingsBtn.onRelease = home.btnSettingsLarge.onRelease;
            home.btnHomeLarge._visible = false;
            home.btnSettingsLarge._visible = false;
            home.homeBtn._visible = true;
            down.iconSettingsBtn._visible = true;
            // Nav emergency bezel replaces the ENTIRE bottom bar:
            // hide bottom-left media corner (song title/CD icon) and
            // bottom-right climate corner (temps) + their tabs.
            if (Bootstrap.appClip.MediaConsoleObject)
                Bootstrap.appClip.MediaConsoleObject._visible = true;
            if (Bootstrap.appClip.ClimateConsoleObject)
                Bootstrap.appClip.ClimateConsoleObject._visible = true;
            if (bez.bgTabBL) bez.bgTabBL._visible = true;
            if (bez.bgTabBR) bez.bgTabBR._visible = true;
            down.iconE911._x = 315; // ICON_X_3_BUTTONS (nav layout)
            down.iconE911NoText._x = 315;
            down.iconE911.swapDepths(down.getNextHighestDepth());
            down.iconE911._visible = true;
            down.iconE911NoText._visible = false;
            if (!down.iconE911.onRelease)
                down.iconE911.onRelease = function() {
                    Bootstrap.host("beep");
                    VoiceShim.forceState("EmergencyAssist");
                };
        } else {
            home.homeBtn._visible = false;
            down.iconSettingsBtn._visible = false;
            if (down.iconInfo) down.iconInfo._visible = false;
            home.btnHomeLarge._visible = true;
            home.btnSettingsLarge._visible = true;
            // Hide the 911 icon ourselves on every exit path: relying
            // on ACCrashHandler left the 911 button in the bottom bar
            // after cancel/off/no-phone/normal end when EA/JS never
            // sent CrashModeNotification(false).
            down.iconE911._visible = false;
            down.iconE911NoText._visible = false;
            if (Bootstrap.appClip.MediaConsoleObject)
                Bootstrap.appClip.MediaConsoleObject._visible = true;
            if (Bootstrap.appClip.ClimateConsoleObject)
                Bootstrap.appClip.ClimateConsoleObject._visible = true;
            if (bez.bgTabBL) bez.bgTabBL._visible = true;
            if (bez.bgTabBR) bez.bgTabBR._visible = true;
        }
    }

    // Clock label garble workaround: Menu>Clock row/toggle labels
    // render first-letter-only in Ruffle (CERF: full labels). The
    // DefineEditText bounds in ClockSettings.swf are wide enough
    // (txtRow 273px, txtBtn 100px, wordWrap+multiline, 20px device
    // font) and SetText assigns full constants, so this is Ruffle
    // text layout: it wraps as if the field were ~1 char wide and
    // only the first line shows. Forcing wordWrap off + restoring
    // the authored width on those named fields is the shim fix;
    // widths are logged once so the evidence is in the console.
    static function fixClockText(mc, depth) {
        if (!mc || depth > 10) return;
        if (!Bootstrap.S.__clockVisited) Bootstrap.S.__clockVisited = [];
        var seen = Bootstrap.S.__clockVisited;
        for (var i = 0; i < seen.length; i++) if (seen[i] == mc) return;
        seen.push(mc);
        // for..in DOES enumerate placed children (compOffset etc.);
        // getInstanceAtDepth misses them in Ruffle. Skip _parent /
        // viewClass to avoid cycles.
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" && c._width != undefined &&
                (k == "txtRow" || k.indexOf("txtBtn") == 0)) {
                var key = k + ":" + c.text;
                if (!Bootstrap.S.__clockLogged) Bootstrap.S.__clockLogged = {};
                if (c.text.length > 1) {
                    c.wordWrap = false;
                    c.autoSize = "none";
                    c._width = (k == "txtRow") ? 273 : 110;
                }
            } else if (c instanceof MovieClip) {
                Bootstrap.fixClockText(c, depth + 1);
            }
        }
    }

    static function main(mc) {
        Bootstrap.rootMc = mc;
        Bootstrap.S = {
            dm: {}, resources: {}, handlers: {}, plugins: {}, seen: {}, settings: {},
            currentScreen: "",
            media: { tracks: [], queue: [], qpos: 0, opMode: 1, time: 0,
                     repeat: 2, shuffle: 2, deviceName: "USB", indexState: 4,
                     browseItems: [], browseStack: [], band: 1, freq: 101.1, siriusChan: 2, resource: 8,
                     auxSrc: { DeviceSrcId: 1, DeviceType: "USB1", DeviceName: "USB" },
                     presets: [6, 1,
                       {PresetNumber:1, Frequency:502, StationName:"SYNC FM"},
                       {PresetNumber:2, Frequency:482, StationName:""},
                       {PresetNumber:3, Frequency:462, StationName:""},
                       {PresetNumber:4, Frequency:442, StationName:""},
                       {PresetNumber:5, Frequency:422, StationName:""},
                       {PresetNumber:6, Frequency:402, StationName:""}] },
            climate: { driverTemp: 72, passTemp: 72, driverTempStr: "72°F", passTempStr: "72°F",
                       fan: 3, power: true, auto: true, ac: true, dual: false, recirc: false,
                       frontDefrost: false, rearDefrost: false, maxAc: false, maxDefrost: false,
                       heatedWheel: false, driverSeat: 0, passSeat: 0, mode: 1 },
            phone: { connected: true, bt: true, deviceName: "My iPhone",
                     callState: 0, callNumber: "", callName: "", incoming: false,
                     callTimer: null, dnd: false, privacy: false },
            e911: { mode: 1 }, soundEq: { bass: 0, mid: 0, treble: 0, balance: 0, fade: 0 },
            vehicle: { lat: 42.3314, lon: -83.0458, outsideTemp: 72, ambientColor: 1,
                       heading: 45, speed: 0, street: "", ambientIntensity: 3 }
        };
        // Native device objects: address is an object with equals();
        // BluetoothSetup de-dupes primary row via
        // addr.__get__address().equals(primary.__get__address()).
        // Our address is a plain string, so give String an equals.
        if (!String.prototype.equals)
            String.prototype.equals = function(o) { return String(this) == String(o); };
        ResourceData.fill(Bootstrap.S.resources);
        ShimUtil.seedDM();
        Bootstrap.S.dm["InboundDiag.VehicleBrand"]=_root.vehicleBrand!=undefined?Number(_root.vehicleBrand):(String(_root.syncRoot).indexOf("Lincoln")>=0?2:0);
        if(Bootstrap.S.dm["InboundDiag.VehicleBrand"]==1)Bootstrap.S.dm["Wallpaper.CurrentWallpaper"]="Default.png";
        // Settings defaults (CERF): English, MI, Fahrenheit, prompts on.
        // Query* previously defaulted 0 -> prompt/voice volume bars empty.
        var sd = Bootstrap.S.settings;
        sd["SettingsPlugin.RequestLanguageState"] = 0;
        sd["SettingsPlugin.RequestDistanceState"] = 1;
        sd["SettingsPlugin.RequestTemperatureState"] = 1;
        sd["SettingsPlugin.RequestSystemPromptVolume"] = 20;
        sd["SettingsPlugin.RequestVoiceVolume"] = 20;
        sd["SettingsPlugin.RequestInteractionMode"] = 0; // CERF: Novice selected
        sd["SettingsPlugin.RequestConfirmationPrompts"] = 0; // CERF: Off
        sd["SettingsPlugin.RequestMediaCandidatesLists"] = 0; // CERF: Off
        sd["SettingsPlugin.RequestPhoneCandidatesLists"] = 0; // CERF: Off
        sd["SettingsPlugin.SetTouchPanelButtonBeep"] = 1;
        WcisData.fill(Bootstrap.S.dm);   // real WCIS.db -> DM WCIS.<dialogue>.<n> for VUI.swf
        Bootstrap.buildPlugins();
        ExternalInterface.addCallback("hostEvent", null, onHostEvent);
        var syncRoot = _root.syncRoot;
        if (!syncRoot) syncRoot = "/fs/8inchSkins/Ford/Sync/";
        Bootstrap.log("bootstrap up, syncRoot=" + syncRoot + " resources=" + "loaded");
        Bootstrap.host("ready", syncRoot);
        Bootstrap.appClip = mc.createEmptyMovieClip("appConsoleClip", 10);
        Bootstrap.debugClip = mc.createEmptyMovieClip("Bootstrap.debugClip", 9000);
        Bootstrap.debugClip._visible = false;
        // In the car AppConsole.swf IS _root, so _root.getNextHighestDepth()
        // grows past every AppConsole child: WelcomeScreen.SetForeground(),
        // ACBezelButtons.SwapDepths(), BringClipToTop() etc. re-raise above
        // all child apps. Here _root is this bootstrap (next depth frozen
        // at 9001 by debugClip), while AppConsole children are created at
        // appClip.getNextHighestDepth() = 9002+, so the welcome/maintenance
        // screen stayed UNDER the bezel/console bars. Restore car semantics:
        // _root's next depth = AppConsole clip's next depth.
        var origNextDepth = MovieClip.prototype.getNextHighestDepth;
        Bootstrap.S.__origNextDepth = origNextDepth;
        MovieClip.prototype.getNextHighestDepth = function() {
            if (this == _root && Bootstrap.appClip)
                return origNextDepth.call(Bootstrap.appClip);
            return origNextDepth.call(this);
        };
        // AppConsole.swf _url must contain /Sync/ for rootPath derivation
        Bootstrap.appClip.loadMovie(syncRoot + "Apps/AppConsole/AppConsole.swf");
        // publish initial climate state shortly after boot so corners populate
        Bootstrap.S.__bootN = 0;
        Bootstrap.S.__bootIv = setInterval(function() {
            Bootstrap.S.__bootN++;
            if (Bootstrap.S.__bootN == 3) { Bootstrap.climatePublish(); ShimUtil.publishVehicleState(); }
            ShimUtil.navAppletTick(); // non-nav: no-op
            if (Bootstrap.S.currentScreen &&
                (Bootstrap.S.currentScreen.indexOf("ClockSettings") >= 0 ||
                 Bootstrap.S.currentScreen == "Menu")) {
                // Menu gear lands on plain "Menu" with Clock pane
                // showing; fix must run there too (2026-12-18 audit:
                // labels truncated via gear, full via clock tap).
                // target the Menu subtree only: walking all of
                // appConsoleClip is exponential and never reaches it
                // Direct path (instanceof MovieClip is unreliable for
                // placed clips in Ruffle, so generic recursion stalls):
                // Menu.ClockSettings.compOffset.mcListContainer.compRowN
                var lc2 = Bootstrap.appClip.Menu.ClockSettings.compOffset.mcListContainer;
                for (var rn = 1; rn <= 6; rn++) {
                    var row = lc2["compRow" + rn];
                    if (!row) continue;
                    var names = ["txtRow", "txtBtn1", "txtBtn2", "txtBtn3"];
                    for (var ni = 0; ni < names.length; ni++) {
                        var tf = row[names[ni]];
                        if (!tf || typeof tf.text != "string" || tf.text.length <= 1) continue;
                        var kkey = names[ni] + ":" + tf.text;
                        if (!Bootstrap.S.__clockLogged) Bootstrap.S.__clockLogged = {};
                        if (!Bootstrap.S.__clockLogged[kkey]) {
                            Bootstrap.S.__clockLogged[kkey] = true;

                        }
                        tf.wordWrap = false;
                        tf.autoSize = "none";
                        tf._width = (names[ni] == "txtRow") ? 273 : 110;
                    }
                }
            }
            // Emergency bezel: re-apply while crash mode is active
            // (AppConsole/EA may re-show the icon at the 2-button x).
            if (Bootstrap.S.crashActive) Bootstrap.applyCrashBezel();
            if (!Bootstrap.S.__ignitionSent && Bootstrap.S.currentScreen) {
                Bootstrap.S.__ignitionSent = true;
                Bootstrap.publish("View.IgnitionStatus", { data: 2 });
            }
            if (!Bootstrap.S.__appClipLogged && Bootstrap.appClip) {
                Bootstrap.S.__appClipLogged = true;

            }
            // Home top-right corner label: native InfoConsoleObject
            // keeps "Information" on Home even in crash mode (911
            // Assist compEmergencyAssist only shows off-Home). the user
            // wants 911 Assist on Home during a 911 call, reverting
            // after. Direct field path from InfoConsoleObject.as;
            // tap routing is native showInfo() via crashModeState.
            var ico = Bootstrap.appClip.InfoConsoleObject;
            var txtUp = ico && ico.compInfoConsoleTabView &&
                ico.compInfoConsoleTabView.compInfo &&
                ico.compInfoConsoleTabView.compInfo.compRouteInActive &&
                ico.compInfoConsoleTabView.compInfo.compRouteInActive.txtInfoUp;
            var bgTR = Bootstrap.appClip.mcBezel && Bootstrap.appClip.mcBezel.bgTabTR;
            if (bgTR && !bgTR.__crashHooked) {
                bgTR.__crashHooked = true;
                bgTR.__origRelease = bgTR.onRelease;
                bgTR.__origPress = bgTR.onPress;
                bgTR.onPress = function() {
                    if (!Bootstrap.S.crashActive && bgTR.__origPress) bgTR.__origPress();
                };
                bgTR.onRelease = function() {
                    if (Bootstrap.S.crashActive) {
                        Bootstrap.host("beep");
                        VoiceShim.forceState("EmergencyAssist");
                    } else if (bgTR.__origRelease) bgTR.__origRelease();
                };
            }
            if (ico) {
                ico.crashModeState = !!Bootstrap.S.crashActive;
                if (ico.viewClass) ico.viewClass.crashModeState = !!Bootstrap.S.crashActive;
            }
            if (txtUp) {
                var wantLbl = Bootstrap.S.crashActive ? "911 Assist" : "Information";
                if (txtUp.text != wantLbl) txtUp.text = wantLbl;
            }
            var scr = Bootstrap.S.currentScreen || "";
            // Touch-beep toggle writes DM directly (no plugin call
            // observed); forward changes to JS so beep() obeys it.
            var beepDm = Bootstrap.S.dm["ApplicationSettings.ButtonBeepEnabled"];
            if (beepDm != undefined && beepDm != Bootstrap.S.__beepDm) {
                Bootstrap.S.__beepDm = beepDm;
                Bootstrap.host("setting", "TouchBeep", String(beepDm ? 1 : 0));
            }
            UiFixShim.watchVoiceDm();
            // NOTE: resetStuckButtons tree-walk panics Ruffle
            // (unreachable) and breaks Phone left-menu navigation;
            // stuck-highlight fix must be targeted, not a full walk.
            // USB Options -> Back black screen guard: title-bar back
            // from MPOptions can land on an empty/unknown state with
            // no child app visible. Recover to the media player.
            if (scr != Bootstrap.S.__lastScreen) {
                if ((scr == "" || scr == "Media" || scr == "undefined") &&
                    String(Bootstrap.S.__lastScreen).indexOf("MPOptions") >= 0) {
                    Bootstrap.log("back-from-MPOptions black screen (" + scr + ") -> Media.MediaPlayer");
                    VoiceShim.forceState("Media.MediaPlayer");
                }
                Bootstrap.S.__lastScreen = scr;
            }
            if (Bootstrap.S.entOff) UiFixShim.setEntOff(true); // label: Home=Entertainment, else Entertainment Off (CERF)
            UiFixShim.wireCdNoDisc(scr);
            UiFixShim.fixSiriusAlert(scr);
            UiFixShim.greyLanguages(scr);
            // Home label truncation family (Do Not Disturb etc.)
            if (scr == "Home" && Bootstrap.S.__fixTextScr != scr) {
                Bootstrap.S.__fixTextScr = scr;
                if (Bootstrap.appClip.Home)
                    UiFixShim.fixTextFields(Bootstrap.appClip.Home, 0, [], 300, true);
                if (Bootstrap.appClip.MediaConsoleObject)
                    UiFixShim.fixTextFields(Bootstrap.appClip.MediaConsoleObject, 0, [], 300, true);
            }
            if (scr != "Home") Bootstrap.S.__fixTextScr = "";
            // Long-title shrink on track change while on Home:
            // UiFixShim.homeAutofitTick (Bootstrap 32K limit).
            if (scr == "Home") UiFixShim.homeAutofitTick();
            // Home climate corner temp wrap guard (7 over 1).
            UiFixShim.fixClimateTemps();
            // Album art opaque guard (BT art transparent).
            MediaUtil.fixAlbumArtAlpha();
            // Add Device / Info textfield truncation (see fixTextFields)
            if (scr.indexOf("AddDevice") >= 0 && Bootstrap.appClip.Phone)
                UiFixShim.fixTextFields(
                    Bootstrap.appClip.Phone.BluetoothSetup.scDiscoverable, 0, [], 460);
            // Info text fixes: UiFixShim.fixInfoText via greyLanguages
            // Album-art tap does NOT announce What's Playing .
            // interval kept alive for the ClockSettings textfield fix
        }, 1000);
    }
}
