// Durable state snapshot/restore .
// Flat dotted keys over the existing enc bridge; JS persists to userData file.
class PersistShim {
    static var timer = 0;
    static var restoring = false;
    static function b(v) { return v ? 1 : 0; }
    static function schedule() {
        if (PersistShim.restoring || PersistShim.timer) return;
        PersistShim.timer = setTimeout(function() {
            PersistShim.timer = 0; PersistShim.snapshot();
        }, 300);
    }
    static function snapshot() {
        var S = Bootstrap.S, o = {}, c = S.climate, m = S.media, p = S.phone;
        var cf = ["driverTemp","passTemp","fan","power","auto","ac","dual","recirc",
            "frontDefrost","rearDefrost","maxAc","maxDefrost","heatedWheel","driverSeat","passSeat","mode"];
        for (var i = 0; i < cf.length; i++)
            o["climate." + cf[i]] = (typeof c[cf[i]] == "boolean") ? PersistShim.b(c[cf[i]]) : c[cf[i]];
        o["media.resource"] = m.resource; o["media.band"] = m.band;
        o["media.freq"] = m.freq; o["media.siriusChan"] = m.siriusChan;
        o["media.lastFmBand"] = m.lastFmBand; o["media.lastAmBand"] = m.lastAmBand;
        o["media.lastSatBand"] = m.lastSatBand; o["media.repeat"] = m.repeat;
        o["media.shuffle"] = m.shuffle; o["media.seekMode"] = m.seekMode;
        if (m.auxSrc) { o["media.auxId"] = m.auxSrc.DeviceSrcId; o["media.auxType"] = m.auxSrc.DeviceType; }
        var bands = [1,2,3,6,4,5,9,10,11];
        for (var bi = 0; bi < bands.length; bi++) {
            var band = bands[bi], mem = m.tuner[band];
            if (mem) {
                if (mem.freq != undefined) o["media.tuner." + band + ".freq"] = mem.freq;
                if (mem.chan != undefined) o["media.tuner." + band + ".chan"] = mem.chan;
                o["media.tuner." + band + ".preset"] = mem.preset;
            }
            // Preset bank state (freq or channel per slot). Was
            // list[pi].chan/.freq on presetList objects that have
            // neither field -> persisted "undefined,..." and restore
            // mutated a throwaway list, so presets never survived.
            o["media.preset." + band] =
                MediaUtil.presetBank(band).join(",");
        }
        if (m.radio) for (var rk in m.radio) o["media.radio." + rk] = (typeof m.radio[rk] == "boolean") ? PersistShim.b(m.radio[rk]) : m.radio[rk];
        if (m.sat) {
            o["media.sat.category"] = m.sat.category;
            o["media.sat.alertsOn"] = m.sat.alertsOn; // 1=ENABLE 2=DISABLE, not boolean (2026-12-18)
            o["media.sat.replay"] = PersistShim.b(m.sat.replay);
        }
        if (m.cd) {
            o["media.cd.track"] = m.cd.track; o["media.cd.repeat"] = m.cd.repeat;
            o["media.cd.shuffle"] = m.cd.shuffle; o["media.cd.compression"] = m.cd.compression;
        }
        o["phone.connected"] = PersistShim.b(p.connected);
        o["phone.bt"] = PersistShim.b(p.bt); o["phone.dnd"] = PersistShim.b(p.dnd);
        o["phone.deviceName"] = p.deviceName; o["phone.pbAutoDownload"] = PersistShim.b(p.pbAutoDownload);
        var devs = PhoneShim.devices();
        for (var di = 0; di < devs.length; di++) {
            o["phone.dev." + di + ".favorite"] = PersistShim.b(devs[di].favorite);
            o["phone.dev." + di + ".primary"] = PersistShim.b(devs[di].primary);
            o["phone.dev." + di + ".connected"] = PersistShim.b(devs[di].connected);
        }
        o["e911.mode"] = S.e911.mode;
        // Sound EQ levels (signed -7..7): JS persists eqState too, but
        // AS soundEq reset to 0 on reload so bars disagreed with audio.
        if (S.soundEq) for (var eqk in S.soundEq) o["eq." + eqk] = S.soundEq[eqk];
        o["vehicle.ambientColor"] = S.vehicle.ambientColor;
        o["vehicle.ambientIntensity"] = S.vehicle.ambientIntensity;
        for (var sk in S.settings) o["settings." + sk] = S.settings[sk];
        for (var dk in S.dm) {
            if (dk.indexOf("ApplicationSettings.") == 0 || dk.indexOf("PhoneSettings.") == 0 ||
                dk.indexOf("Media.SiriusOptions.") == 0 || dk.indexOf("Wallpaper.") == 0 ||
                dk.indexOf("ValetMode.") == 0) {
                var dv = S.dm[dk];
                if (typeof dv != "object" && typeof dv != "function")
                    o["dm." + dk] = (typeof dv == "boolean") ? PersistShim.b(dv) : dv;
            }
        }
        Bootstrap.host("asState", Bootstrap.enc(o));
    }
    static function restore(o) {
        if (!o) return;
        PersistShim.restoring = true;
        var S = Bootstrap.S, c = S.climate, m = S.media, p = S.phone, k, v;
        for (k in o) {
            v = o[k];
            if (k.indexOf("climate.") == 0) c[k.substr(8)] = v;
            else if (k.indexOf("settings.") == 0) S.settings[k.substr(9)] = v;
            else if (k.indexOf("dm.") == 0) S.dm[k.substr(3)] = v;
        }
        c.driverTempStr = c.driverTemp + "°F"; c.passTempStr = c.passTemp + "°F";
        if (o["media.resource"] != undefined) m.resource = Number(o["media.resource"]);
        if (o["media.band"] != undefined) m.band = Number(o["media.band"]);
        if (o["media.freq"] != undefined) m.freq = Number(o["media.freq"]);
        if (o["media.siriusChan"] != undefined) m.siriusChan = Number(o["media.siriusChan"]);
        if (o["media.lastFmBand"] != undefined) m.lastFmBand = Number(o["media.lastFmBand"]);
        if (o["media.lastAmBand"] != undefined) m.lastAmBand = Number(o["media.lastAmBand"]);
        if (o["media.lastSatBand"] != undefined) m.lastSatBand = Number(o["media.lastSatBand"]);
        if (o["media.repeat"] != undefined) m.repeat = Number(o["media.repeat"]);
        if (o["media.shuffle"] != undefined) m.shuffle = Number(o["media.shuffle"]);
        if (o["media.seekMode"] != undefined) m.seekMode = Number(o["media.seekMode"]);
        if (o["media.auxId"] != undefined && m.auxSrc) {
            m.auxSrc.DeviceSrcId = Number(o["media.auxId"]);
            m.auxSrc.DeviceType = o["media.auxType"];
            // DeviceName is not persisted; restore it from the id
            // (init default "USB" made a restored BT source report
            // CurrentAUXSrc name USB in MediaPlayer/console).
            m.auxSrc.DeviceName = m.auxSrc.DeviceSrcId == 3 ? p.deviceName
                : m.auxSrc.DeviceSrcId == 2 ? "SD Card"
                : m.auxSrc.DeviceSrcId == 4 ? "Line In"
                : m.auxSrc.DeviceSrcId == 5 ? "A/V In" : (m.usbName || "USB");
            m.deviceName = m.auxSrc.DeviceName;
        }
        var bands = [1,2,3,6,4,5,9,10,11];
        for (var bi = 0; bi < bands.length; bi++) {
            var band = bands[bi];
            if (!m.tuner[band]) m.tuner[band] = {};
            var tf = o["media.tuner." + band + ".freq"], tc = o["media.tuner." + band + ".chan"];
            if (tf != undefined) m.tuner[band].freq = Number(tf);
            if (tc != undefined) m.tuner[band].chan = Number(tc);
            if (o["media.tuner." + band + ".preset"] != undefined)
                m.tuner[band].preset = Number(o["media.tuner." + band + ".preset"]);
            var pv = o["media.preset." + band];
            if (pv) {
                var vals = String(pv).split(","),
                    bank = MediaUtil.presetBank(band);
                for (var pi = 0; pi < vals.length && pi < 6; pi++) {
                    var pvNum = Number(vals[pi]);
                    if (!isNaN(pvNum) && pvNum > 0) bank[pi] = pvNum;
                }
                if (MediaUtil.isSat(band) && m.satPresetChans[band])
                    for (var pj = 0; pj < 6; pj++)
                        m.satPresetChans[band][pj] = bank[pj];
            }
        }
        if (m.radio) for (k in m.radio)
            if (o["media.radio." + k] != undefined) m.radio[k] = o["media.radio." + k];
        if (m.sat) {
            if (o["media.sat.category"] != undefined) m.sat.category = o["media.sat.category"];
            if (o["media.sat.alertsOn"] != undefined) m.sat.alertsOn = Number(o["media.sat.alertsOn"]) == 2 ? 2 : 1;
            if (o["media.sat.replay"] != undefined) m.sat.replay = Number(o["media.sat.replay"]) == 1;
        }
        if (m.cd) {
            if (o["media.cd.track"] != undefined) m.cd.track = Number(o["media.cd.track"]);
            if (o["media.cd.repeat"] != undefined) m.cd.repeat = Number(o["media.cd.repeat"]);
            if (o["media.cd.shuffle"] != undefined) m.cd.shuffle = Number(o["media.cd.shuffle"]);
            if (o["media.cd.compression"] != undefined) m.cd.compression = Number(o["media.cd.compression"]);
        }
        if (o["phone.bt"] != undefined) p.bt = Number(o["phone.bt"]) == 1;
        if (o["phone.dnd"] != undefined) p.dnd = Number(o["phone.dnd"]) == 1;
        if (o["phone.deviceName"] != undefined) { p.deviceName = o["phone.deviceName"]; var _devs = PhoneShim.devices(); if (_devs.length) _devs[0].name = p.deviceName; if (m.auxSrc && m.auxSrc.DeviceSrcId == 3) { m.auxSrc.DeviceName = p.deviceName; m.deviceName = p.deviceName; } }
        if (o["phone.pbAutoDownload"] != undefined) p.pbAutoDownload = Number(o["phone.pbAutoDownload"]) == 1;
        var devs = PhoneShim.devices();
        for (var di = 0; di < devs.length; di++) {
            if (o["phone.dev." + di + ".favorite"] != undefined)
                devs[di].favorite = Number(o["phone.dev." + di + ".favorite"]) == 1;
            if (o["phone.dev." + di + ".primary"] != undefined)
                devs[di].primary = Number(o["phone.dev." + di + ".primary"]) == 1;
            if (o["phone.dev." + di + ".connected"] != undefined)
                devs[di].connected = Number(o["phone.dev." + di + ".connected"]) == 1;
        }
        if (o["e911.mode"] != undefined) S.e911.mode = Number(o["e911.mode"]);
        if (S.soundEq) for (var eqk2 in S.soundEq)
            if (o["eq." + eqk2] != undefined)
                S.soundEq[eqk2] = Math.max(-7, Math.min(7, Number(o["eq." + eqk2])));
        if (o["vehicle.ambientColor"] != undefined) S.vehicle.ambientColor = Number(o["vehicle.ambientColor"]);
        if (o["vehicle.ambientIntensity"] != undefined) S.vehicle.ambientIntensity = Number(o["vehicle.ambientIntensity"]);
        m._resAnnounced = undefined;
        // Re-apply saved wallpaper on Home after reload.
        var wp = S.dm["Wallpaper.CurrentWallpaper"];
        if (S.dm["InboundDiag.VehicleBrand"] == 1) {
            wp = "Default.png"; S.dm["Wallpaper.CurrentWallpaper"] = wp;
        }
        if (wp) {
            Bootstrap.log("restore wallpaper " + wp);
            setTimeout(function() {
                Bootstrap.publish("View.WallpaperChanged", { data: wp });
            }, 1500);
        }
        Bootstrap.climatePublish();
        // AS is EQ authority: push restored levels to JS audio so a
        // legacy JS-only eqState can't disagree with the bars.
        if (S.soundEq) Bootstrap.host("eq", Bootstrap.enc(S.soundEq));
        MediaUtil.announceCurrent();
        PersistShim.restoring = false;
        Bootstrap.log("state restored");
    }
}
