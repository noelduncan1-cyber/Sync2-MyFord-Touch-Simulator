class DebugIcons {
    static function iconFor(item, pg) {
        // Exact-match icons only; mismatched/generic/repeated icons removed.
        var label = item[0], arg = String(item[2]);
        // No icons in Misc/Crash submenus .
        if (pg == "misc" || pg == "dm" || pg == "vehicle" || pg == "vehicle2" ||
            pg == "vehicle3" || pg == "crashcfg") return "";
        if (arg == "brand" || arg == "splash") return "Menu/SystemApp.swf";
        if (label == "Crash" || label == "Simulate crash") return "Menu/Help/EmergencyAssistSettings.swf";
        if (label == "Scene player" || label == "Display") return "Menu/Display.swf";
        if (label == "Samantha player" || label == "Push to talk" || label == "Voice button") return "Menu/VoiceControl.swf";
        if (label.indexOf("Pick music") == 0 || label == "USB transport" || label == "Entertainment") return "Media/Media.swf";
        if (label == "CD transport") return "Media/CD.swf";
        if (label == "Connect phone" || label == "Disconnect phone" || label == "Phone") return "Phone/Phone.swf";
        if (label == "Incoming call" || label == "Alex Rivera is calling" || label == "Second caller") return "Phone/QuickDial.swf";
        if (label == "Climate controls") return "Climate/Climate.swf";
        if (label == "Information") return "Info/Info.swf";
        if (label == "Home") return "Home/Home.swf";
        if (label.indexOf("Valet") >= 0) return "Menu/ValetMode.swf";
        if (label.indexOf("warning") >= 0 || label.indexOf("Warning") >= 0) return "Info/Notifications.swf";
        if (label.indexOf("Heading") >= 0) return "Nav/Nav.swf";
        if (label.indexOf("map") >= 0) return "Nav/Map.swf";
        if (label == "Volume +" || label == "Volume -" || label == "Mute") return "Media/SoundSettings.swf";
        return "";
    }
    static function setIcon(row, item, pg) {
        var rel = DebugIcons.iconFor(item, pg);
        if (row.iconLeft) row.iconLeft._visible = false;
        if (!row.dbgIcon) {
            var c = row.createEmptyMovieClip("dbgIcon", 800);
            c._x = 6; c._y = 4; c.enabled = false;
            c.createEmptyMovieClip("img", 1);
        }
        row.dbgIcon._visible = rel != "";
        if (rel == "" || row.__dbgIconRel == rel) { row.__dbgIconRel = rel; return; }
        row.__dbgIconRel = rel;
        var root = _root.syncRoot || "/fs/8inchSkins/Ford/Sync/";
        var img = row.dbgIcon.img;
        img._xscale = 100; img._yscale = 100; // native icon aspect
        img.loadMovie(root + "Components/Icons/" + rel);
    }

    static function multiFn(act) {
        return function() {
            Bootstrap.host("beep");
            if (act.indexOf("toggle:") == 0) {
                var k = act.substr(7);
                DebugShim.vals[k] = DebugShim.vals[k] == "1" ? "0" : "1";
                DebugShim.sendSet(k); DebugShim.showPage(DebugShim.page);
            } else if (act.indexOf("page:") == 0) DebugShim.showPage(act.substr(5));
            else Bootstrap.host("debugCmd", act);
        };
    }
    static function renderMulti(row, item) {
        // Perf: reuse the built multi-button clip when the same multi
        // (and safety toggle labels) render again on this row.
        var key = item[1] == "multi"
            ? item[2] + "|" + DebugShim.vals.airbag + DebugShim.vals.seatbelt : "";
        if (row.dbgMulti && row.__dbgMultiKey == key) {
            row.dbgMulti._visible = key != "";
            return;
        }
        row.__dbgMultiKey = key;
        if (row.dbgMulti) row.dbgMulti.removeMovieClip();
        if (item[1] != "multi") return;
        var subs = DebugData.multiDef()[item[2]];
        var c = row.createEmptyMovieClip("dbgMulti", 950);
        var x0 = 200, w = (625 - x0) / subs.length;
        for (var i = 0; i < subs.length; i++) {
            var z = c.createEmptyMovieClip("z" + i, i);
            z._x = x0 + i * w; z._y = 4;
            z.beginFill(0x222222, 85);
            z.moveTo(2, 2); z.lineTo(w - 4, 2); z.lineTo(w - 4, 44); z.lineTo(2, 44); z.lineTo(2, 2);
            z.endFill();
            z.lineStyle(1, 0x777777, 100);
            z.moveTo(2, 2); z.lineTo(w - 4, 2); z.lineTo(w - 4, 44); z.lineTo(2, 44); z.lineTo(2, 2);
            z.createTextField("t", 1, 2, 10, w - 6, 26);
            z.t.text = subs[i][0].split("{airbag}").join(DebugShim.vals.airbag == "1" ? "On" : "Off")
                .split("{seatbelt}").join(DebugShim.vals.seatbelt == "1" ? "On" : "Off"); z.t.textColor = 0xFFFFFF; z.t.selectable = false;
            var fmt = new TextFormat(); fmt.font = "HelveticaNeueLT Std"; fmt.size = 17;
            fmt.color = 0xFFFFFF; fmt.align = "center";
            z.t.setTextFormat(fmt);
            z.t.enabled = false;
            var zh = z.createEmptyMovieClip("hit", 2);
            zh.beginFill(0x000000, 0);
            zh.moveTo(0, 0); zh.lineTo(w, 0); zh.lineTo(w, 48);
            zh.lineTo(0, 48); zh.lineTo(0, 0); zh.endFill();
            zh.onPress = DebugIcons.multiFn(subs[i][1]);
            z.onPress = DebugIcons.multiFn(subs[i][1]);
            z.useHandCursor = false;
        }
    }
}
