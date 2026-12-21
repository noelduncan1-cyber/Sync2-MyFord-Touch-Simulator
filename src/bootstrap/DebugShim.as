// Native AS2 debug app : separate 800x480 SYNC2
// scene, NO HTML overlay, NO side tab bar/rail, NO cell bars.
// Real Settings.swf rows stretched full width as native buttons;
// categories page through sub-pages (Back / More rows). Inputs are
// AS2 text fields inside the native row (lat/long, phone name,
// voice command, prompt/notify/DM/audio/SWF search). Actions and
// values go to JS as syncHost('debugCmd', ...) and are forwarded
// to the clean SYNC window; this scene never drives it directly.
// Corners decoration: Phone / Information / Entertainment Off /
// Climate, working clock, Home + Settings pushed bezel.
class DebugShim {
    static var enabled = false;
    static var screen = null;
    static var page = "main";
    static var latField = null;
    static var lonField = null;
    static var rows = [];
    static var rowBtns = [];
    static var hits = [];
    static var multiHits = [];
    static var navHits = [];
    static var inputFields = {};
    static var inputHits = [];
    static var voiceFocused = false;
    static var keyListener = null;
    static var tickN = 0;
    static var lastWant = "";
    static var vals = {
        lat: "41.8781", lon: "-87.6298", deltaV: "35",
        impact: "101123a", airbag: "1", seatbelt: "1",
        outsideTemp: "72", heading: "45", dayNight: "0",
        phoneName: "My iPhone", voiceCmd: "", promptId: "101039",
        warnId: "", audioSearch: "", swfSearch: "", stateName: "Home",
        notifyName: "MessageCenter.Alerts.582", notifyVal: "b:1",
        dmKey: "ApplicationSettings.ButtonBeepEnabled", dmVal: "n:1",
        wake: "1", bootChime: "1", btArt: "0", btCluster: "0", brand: "Ford", splash: "ford", lastHeard: "(nothing yet)",
        nowPlaying: "", nowPlayingSrc: ""
    };
    static var IMPACTS = [["101123a","frontal"],["101124a","side"],
        ["101125a","rear"],["101127a","rollover"],["101134","multiple"]];
    // item: [label, kind, arg] kind page|act|input|cycle|toggle|step
    // Companion design : boot to Settings categories
    // Crash / Misc / Scene player / Samantha player. Corners
    // navigate: Phone=yellow phone debug, Information=green
    // steering wheel/voice, Entertainment=red media debug.
    // Climate corner -> blue climate debug, Home decoration, Settings gear
    // returns to Settings main (black). 5 content rows + nav row
    // (Back | More > split tap).
    static function enable() {
        if (DebugShim.enabled) { DebugShim.ensure(); return; }
        DebugShim.enabled = true;
        // Enter in the Type-a-command field sends it , same as tapping Say it. Gated on that field
        // actually having focus so Enter elsewhere in debug (other
        // inputs, no focus) never fires a stale command.
        if (!DebugShim.keyListener) {
            DebugShim.keyListener = { onKeyDown: function() {
                DebugShim.enterKey();
            } };
            Key.addListener(DebugShim.keyListener);
        }
        setInterval(function() { DebugShim.tick(); }, 700);
        DebugShim.ensure();
    }
    static function setVals(s) {
        var pairs = String(s).split("&");
        for (var i = 0; i < pairs.length; i++) {
            var kv = pairs[i].split("=");
            if (kv.length > 1) DebugShim.vals[kv[0]] = unescape(kv.slice(1).join("="));
        }
        if (DebugShim.rows.length) DebugShim.showPage(DebugShim.page);
    }
    static function sendSet(k) {
        Bootstrap.host("debugCmd", "set:" + k + "=" + escape(String(DebugShim.vals[k])));
    }
    static function findScreen(mc, depth) {
        if (!mc || depth > 7) return null;
        if (mc.compSystem && mc.compVoiceControl && mc.compPhone) return mc;
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (c instanceof MovieClip) {
                var hit = DebugShim.findScreen(c, depth + 1);
                if (hit) return hit;
            }
        }
        return null;
    }
    static function ensure() {
        if (!DebugShim.enabled || !Bootstrap.appClip) return;
        // Perf: cached screen is valid between scene reloads; the
        // recursive findScreen walk only runs when we have none
        // (tick force-revalidates every ~7s).
        if (DebugShim.screen && DebugShim.rows.length) return;
        var scr = DebugShim.findScreen(Bootstrap.appClip.Menu, 0);
        if (!scr) return;
        if (scr == DebugShim.screen && DebugShim.rows.length) return;
        DebugShim.apply(scr);
    }
    static function apply(scr) {
        DebugShim.screen = scr;
        DebugShim.rows = []; DebugShim.rowBtns = [];
        var vc = scr._parent ? scr._parent.viewClass : null;
        var s52 = vc ? vc._screen52 : null;
        var names = ["compSystem","compVoiceControl","compMediPlayer",
                     "compPhone","compWireInternet","compNavigation"];
        var btns = ["_btnSystem","_btnVoiceControl","_btnMediPlayer",
                    "_btnPhone","_btnWireInternet","_btnNavigation"];
        for (var i = 0; i < names.length; i++) {
            var row = scr[names[i]];
            if (!row) continue;
            row._visible = true;
            row._x = 85; row._y = 86 + i * 54;
            row._xscale = 100; row._yscale = 100; // native size, no distortion
            if (row.iconRight) row.iconRight._visible = false;
            if (row.textLabel) { row.textLabel.wordWrap = false; row.textLabel._width = 360; }
            DebugShim.rows.push(row);
            DebugShim.rowBtns.push(s52 ? s52[btns[i]] : null);
        }
        // Stub native pullDataFromPlugin in the debug scene only:
        // it re-pulls Settings plugin data and re-lays the rows out
        // at native positions, drifting them off the debug grid
        // (and overwriting debug labels). Debug rows are ours;
        // values come from DebugShim.vals, never the plugin. Safe
        // here because this SWF instance is the debug scene -- the
        // clean SYNC window is a separate instance and keeps the
        // real method. Original kept for evidence/restore.
        var pullHosts = [vc, s52, scr];
        for (var pi = 0; pi < pullHosts.length; pi++) {
            var ph = pullHosts[pi];
            if (ph && typeof ph.pullDataFromPlugin == "function" &&
                    !ph.__dbgPullStubbed) {
                ph.__dbgPullStubbed = true;
                ph.__dbgPullOrig = ph.pullDataFromPlugin;
                ph.pullDataFromPlugin = function() {};
                Bootstrap.log("debugScene pullDataFromPlugin stubbed host" + pi);
            }
        }
        DebugShim.blockers();
        DebugShim.makeHits();
        DebugShim.makeMultiHits();
        DebugShim.makeNavHits();
        DebugShim.makeInputHits();
        DebugDrop.make();
        DebugShim.showPage("main");
        DebugShim.front();
    }
    static function makeHits() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgHits) return;
        var c = a.createEmptyMovieClip("dbgHits", 19001);
        for (var i = 0; i < 6; i++) {
            var h = c.createEmptyMovieClip("hit" + i, i);
            h._x = 85; h._y = 86 + i * 54;
            h.beginFill(0x000000, 0);
            h.moveTo(0, 0); h.lineTo(630, 0); h.lineTo(630, 48);
            h.lineTo(0, 48); h.lineTo(0, 0); h.endFill();
            h.useHandCursor = false;
            DebugShim.hits.push(h);
        }
    }
    static function makeMultiHits() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgMultiHits) return;
        var c = a.createEmptyMovieClip("dbgMultiHits", 19002);
        for (var i = 0; i < 30; i++) {
            var h = c.createEmptyMovieClip("mh" + i, i);
            h.beginFill(0x000000, 0);
            h.moveTo(0, 0); h.lineTo(100, 0); h.lineTo(100, 48);
            h.lineTo(0, 48); h.lineTo(0, 0); h.endFill();
            h._visible = false; h.useHandCursor = false;
            DebugShim.multiHits.push(h);
        }
    }
    static function navFn(target) {
        return function() {
            Bootstrap.host("beep");
            DebugShim.showPage(target);
        };
    }
    // Explicit Back / More hit zones. The old single-row handler
    // split at _xmouse>400, but the "More >" label sits at ~285-355,
    // so tapping the word itself triggered Back .
    static function makeNavHits() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgNavHits) return;
        var c = a.createEmptyMovieClip("dbgNavHits", 19003);
        for (var i = 0; i < 2; i++) {
            var h = c.createEmptyMovieClip("nav" + i, i);
            h.beginFill(0x000000, 0);
            h.moveTo(0, 0); h.lineTo(100, 0); h.lineTo(100, 48);
            h.lineTo(0, 48); h.lineTo(0, 0); h.endFill();
            h._visible = false; h.useHandCursor = false;
            DebugShim.navHits.push(h);
        }
    }
    static function inputChangedFn(key) {
        return function() {
            if (key == "deltaV" && Number(this.text) > 100) this.text = "100";
            DebugShim.vals[key] = this.text;
            DebugShim.sendSet(key);
            if (DebugList.kind) { DebugList.offset = 0; DebugList.refresh(); }
        };
    }
    static function enterKey() {
        if (Key.getCode() != 13 || !DebugShim.voiceFocused) return;
        var tf = DebugShim.inputFields.voiceCmd;
        if (!tf) return;
        // Single-line field: strip any CR/LF Enter may have added.
        var txt = String(tf.text).split("\r").join("").split("\n").join("");
        if (tf.text != txt) tf.text = txt;
        DebugShim.vals.voiceCmd = txt;
        DebugShim.sendSet("voiceCmd");
        Bootstrap.host("beep");
        Bootstrap.host("debugCmd", "sayCmd");
    }
    static function focusFn(tf) {
        return function() {
            Selection.setFocus(tf);
            Selection.setSelection(tf.text.length, tf.text.length);
        };
    }
    // Focus zones directly over input fields: the native row button
    // eats field clicks and never gives the text field focus, so
    // typing went nowhere .
    static function makeInputHits() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgInputHits) return;
        var c = a.createEmptyMovieClip("dbgInputHits", 19004);
        for (var i = 0; i < 12; i++) {
            var h = c.createEmptyMovieClip("ih" + i, i);
            h.beginFill(0x000000, 0);
            h.moveTo(0, 0); h.lineTo(100, 0); h.lineTo(100, 48);
            h.lineTo(0, 48); h.lineTo(0, 0); h.endFill();
            h._visible = false; h.useHandCursor = false;
            DebugShim.inputHits.push(h);
        }
    }
    static function valueText(item) {
        var kind = item[1], arg = item[2];
        if (kind == "input" || kind == "display") return String(DebugShim.vals[arg]);
        if (kind == "toggle") return DebugShim.vals[arg] == "1" ? "On" : "Off";
        if (kind == "step") return String(DebugShim.vals[arg.split(":")[0]]);
        if (kind == "cycle" && arg == "impact") {
            for (var i = 0; i < DebugShim.IMPACTS.length; i++)
                if (DebugShim.IMPACTS[i][0] == DebugShim.vals.impact) return DebugShim.IMPACTS[i][1] + "   v";
            return String(DebugShim.vals.impact);
        }
        if (kind == "cycle" && arg == "dayNight")
            return DebugShim.vals.dayNight == "1" ? "Night" : "Day";
        if (kind == "cycle" && arg == "brand") return DebugShim.vals.brand + "   v";
        if (kind == "cycle" && arg == "splash") {
            var names = { ford:"Ford", raptor:"Raptor", lincoln:"Lincoln", mercury:"Mercury", none:"None" };
            return (names[DebugShim.vals.splash] || DebugShim.vals.splash) + "   v";
        }
        return "";
    }
    static function itemFn(item) {
        return function() { DebugShim.tap(item); };
    }
    static function tap(item) {
        var kind = item[1], arg = item[2];
        Bootstrap.host("beep");
        if (kind == "page") { DebugShim.showPage(arg); return; }
        if (kind == "nav") {
            var nx = DebugData.NEXT[arg];
            if (nx && Bootstrap.appClip._xmouse > 260) DebugShim.showPage(nx);
            else DebugShim.showPage(DebugData.PARENT[arg] || "main");
            return;
        }
        if (kind == "act") { Bootstrap.host("debugCmd", arg); return; }
        if (kind == "latlon") {
            // Row button clip eats the click; focus the field tapped.
            var tf = Bootstrap.appClip._xmouse > 520 ? DebugShim.lonField : DebugShim.latField;
            if (tf) Selection.setFocus(tf);
            return;
        }
        if (kind == "input") {
            // Native row button eats the click (same as lat/long):
            // focus the text field explicitly so typing lands.
            var tf3 = DebugShim.inputFields[arg];
            if (tf3) {
                Selection.setFocus(tf3);
                Selection.setSelection(tf3.text.length, tf3.text.length);
            }
            return;
        }
        if (kind == "multi" || kind == "display") return;
        if (kind == "toggle") {
            DebugShim.vals[arg] = DebugShim.vals[arg] == "1" ? "0" : "1";
            DebugShim.sendSet(arg); DebugShim.showPage(DebugShim.page); return;
        }
        if (kind == "step") {
            var p = arg.split(":");
            var v = Number(DebugShim.vals[p[0]]) + Number(p[1]);
            if (v > Number(p[3])) v = Number(p[2]);
            DebugShim.vals[p[0]] = String(v);
            DebugShim.sendSet(p[0]); DebugShim.showPage(DebugShim.page); return;
        }
        if (kind == "cycle" && (arg == "brand" || arg == "splash" || arg == "impact")) {
            DebugDrop.toggle(arg); return;
        }
        if (kind == "cycle" && arg == "dayNight") {
            DebugShim.vals.dayNight = DebugShim.vals.dayNight == "1" ? "0" : "1";
            DebugShim.sendSet("dayNight"); DebugShim.showPage(DebugShim.page); return;
        }
    }

    static function showPage(pg) {
        DebugShim.page = pg;
        if (pg != "voice") DebugShim.voiceFocused = false;
        DebugDrop.close();
        var items = DebugData.pagesDef()[pg].slice();
        var isList = pg == "scene" || pg == "samantha";
        if (isList) {
            while (items.length < 5) items.push(null);
            items.push(["Back", "nav", pg]);
            DebugList.show(pg);
        } else {
            DebugList.hide();
            if (pg != "main")
                items.push([DebugData.NEXT[pg] ? "Back                    More >" : "Back", "nav", pg]);
        }
        BackgroundUtil.visible = true;
        BackgroundUtil.snap(DebugData.bgState(pg));
        for (var i = 0; i < DebugShim.rows.length; i++) {
            var row = DebugShim.rows[i];
            var item = items[i];
            row._visible = item != undefined;
            // Pin every row, hidden ones too: tick drift check
            // covers all rows and must terminate after showPage.
            row._x = 85; row._y = 86 + i * 54;
            row._xscale = 100; row._yscale = 100;
            if (!item) { if (DebugShim.hits[i]) DebugShim.hits[i]._visible = false; continue; }
            // Native row size on every page (uniform 100%): non-uniform
            // scaling smooshed icons and blew up main-page text.
            row._x = 85; row._y = 86 + i * 54;
            row._xscale = 100; row._yscale = 100;
            var v0 = DebugShim.valueText(item);
            if (row.textLabel) {
                row.textLabel.wordWrap = false;
                row.textLabel._width = item[1] == "multi" ? 138 :
                    (item[1] == "latlon" ? 150 :
                    ((v0 != "" || item[1] == "input") ? 335 : 560));
                if (row.textLabel.text != item[0]) row.textLabel.text = item[0];
            }
            DebugIcons.setIcon(row, item, pg);
            DebugIcons.renderMulti(row, item);
            var btn = DebugShim.rowBtns[i];
            var fn = DebugShim.itemFn(item);
            if (btn) btn.callback = fn;
            else if (row.btnBg) row.btnBg.onRelease = fn;
            var hit = DebugShim.hits[i];
            if (hit) {
                hit._visible = true;
                hit._width = item[1] == "multi" ? 195 :
                    ((v0 != "" || item[1] == "input") ? 390 : 630);
                hit.onPress = fn;
            }
            row.enabled = true;
            if (row.btnBg) row.btnBg.enabled = true;
            row.onPress = (item[1] == "multi" || item[1] == "input" || item[1] == "latlon") ? undefined : fn;
            // value / input field inside native row, right side
            if (!row.dbgVal) {
                row.createTextField("dbgVal", 900, 400, 8, 215, 34);
                var tf = row.dbgVal;
                tf.border = true; tf.background = true;
                tf.borderColor = 0x666666; tf.backgroundColor = 0x101010;
                tf.textColor = 0xFFFFFF;
                var fmt = new TextFormat();
                fmt.font = "HelveticaNeueLT Std"; fmt.size = 20; fmt.color = 0xFFFFFF;
                tf.setNewTextFormat(fmt);
            }
            if (!row.dbgVal2) {
                row.createTextField("dbgVal2", 901, 452, 8, 163, 34);
                var tf2 = row.dbgVal2;
                tf2.border = true; tf2.background = true;
                tf2.borderColor = 0x666666; tf2.backgroundColor = 0x101010;
                tf2.textColor = 0xFFFFFF;
                var fmt2 = new TextFormat();
                fmt2.font = "HelveticaNeueLT Std"; fmt2.size = 18; fmt2.color = 0xFFFFFF;
                tf2.setNewTextFormat(fmt2);
                row.createTextField("dbgLab1", 902, 172, 13, 42, 26);
                row.createTextField("dbgLab2", 903, 402, 13, 48, 26);
                var lf = new TextFormat();
                lf.font = "HelveticaNeueLT Std"; lf.size = 16; lf.color = 0xFFFFFF;
                row.dbgLab1.setNewTextFormat(lf); row.dbgLab2.setNewTextFormat(lf);
                row.dbgLab1.text = "Lat"; row.dbgLab2.text = "Long";
                row.dbgLab1.selectable = false; row.dbgLab2.selectable = false;
            }
            var isLL = item[1] == "latlon";
            if (isLL) { DebugShim.latField = row.dbgVal; DebugShim.lonField = row.dbgVal2; }
            if (item[1] == "input") DebugShim.inputFields[item[2]] = row.dbgVal;
            row.dbgVal2._visible = isLL;
            row.dbgLab1._visible = isLL;
            row.dbgLab2._visible = isLL;
            row.dbgVal._x = isLL ? 216 : 400;
            row.dbgVal._width = isLL ? 180 : 215;
            var v = isLL ? String(DebugShim.vals.lat) : v0;
            var vfmt = new TextFormat();
            vfmt.font = "HelveticaNeueLT Std"; vfmt.color = 0xFFFFFF;
            vfmt.size = v.length > 32 ? 11 : (v.length > 24 ? 13 : (v.length > 17 ? 15 : 18));
            if (row.__dbgValSize != vfmt.size) {
                row.__dbgValSize = vfmt.size;
                row.dbgVal.setNewTextFormat(vfmt);
                row.dbgVal.setTextFormat(vfmt);
            }
            row.dbgVal._visible = v != "" || item[1] == "input" || isLL;
            row.dbgVal.type = (item[1] == "input" || isLL) ? "input" : "dynamic";
            row.dbgVal.restrict = (item[1] == "input" && item[2] == "deltaV") ? "0-9" : null;
            row.dbgVal.maxChars = (item[1] == "input" && item[2] == "deltaV") ? 3 : null;
            row.dbgVal.selectable = item[1] == "input" || isLL;
            if (row.dbgVal.text != v) row.dbgVal.text = v;
            if (isLL) {
                row.dbgVal.onChanged = function() {
                    DebugShim.vals.lat = this.text;
                    DebugShim.sendSet("lat");
                };
                row.dbgVal2.type = "input"; row.dbgVal2.selectable = true;
                if (row.dbgVal2.text != String(DebugShim.vals.lon))
                    row.dbgVal2.text = String(DebugShim.vals.lon);
                row.dbgVal2.onChanged = function() {
                    DebugShim.vals.lon = this.text;
                    DebugShim.sendSet("lon");
                };
            } else if (item[1] == "input") {
                // Factory bind: AS2 loop var capture sent every DM-page
                // input as dmVal (last key) before this.
                row.dbgVal.onChanged = DebugShim.inputChangedFn(item[2]);
                row.dbgVal2.onChanged = null;
            } else { row.dbgVal.onChanged = null; row.dbgVal2.onChanged = null; }
            // Rows/fields are reused across pages: only the current
            // voiceCmd field may arm Enter-to-send. Re-sync the flag
            // from actual focus so a drift re-pin re-render while
            // typing doesn't disarm it.
            if (item[1] == "input" && item[2] == "voiceCmd") {
                row.dbgVal.onSetFocus = function() { DebugShim.voiceFocused = true; };
                row.dbgVal.onKillFocus = function() { DebugShim.voiceFocused = false; };
                if (Selection.getFocus() == String(row.dbgVal))
                    DebugShim.voiceFocused = true;
            } else {
                row.dbgVal.onSetFocus = null;
                row.dbgVal.onKillFocus = null;
            }
        }
        // Position explicit Back/More zones over the nav row.
        var navIdx = -1;
        for (var n2 = 0; n2 < items.length; n2++)
            if (items[n2] && items[n2][1] == "nav") navIdx = n2;
        for (var n3 = 0; n3 < DebugShim.navHits.length; n3++) {
            var nh = DebugShim.navHits[n3];
            if (navIdx < 0) { nh._visible = false; continue; }
            var npg = items[navIdx][2];
            var nnx = DebugData.NEXT[npg];
            nh._y = 86 + navIdx * 54; nh._height = 48;
            if (n3 == 0) {
                nh._visible = true; nh._x = 85;
                nh._width = nnx ? 175 : 630;
                nh.onPress = DebugShim.navFn(DebugData.PARENT[npg] || "main");
            } else {
                nh._visible = nnx != undefined; nh._x = 260; nh._width = 455;
                if (nnx) nh.onPress = DebugShim.navFn(nnx);
            }
        }
        var ih = 0;
        for (var i3 = 0; i3 < items.length; i3++) {
            var it3 = items[i3];
            if (!it3) continue;
            var row3 = DebugShim.rows[i3];
            if (it3[1] == "input" && ih < DebugShim.inputHits.length) {
                var h3 = DebugShim.inputHits[ih++];
                h3._visible = true; h3._x = 485; h3._y = 86 + i3 * 54;
                h3._width = 215; h3._height = 48;
                h3.onPress = DebugShim.focusFn(row3.dbgVal);
            } else if (it3[1] == "latlon") {
                if (ih < DebugShim.inputHits.length) {
                    var h4 = DebugShim.inputHits[ih++];
                    h4._visible = true; h4._x = 301; h4._y = 86 + i3 * 54;
                    h4._width = 180; h4._height = 48;
                    h4.onPress = DebugShim.focusFn(row3.dbgVal);
                }
                if (ih < DebugShim.inputHits.length) {
                    var h5 = DebugShim.inputHits[ih++];
                    h5._visible = true; h5._x = 537; h5._y = 86 + i3 * 54;
                    h5._width = 163; h5._height = 48;
                    h5.onPress = DebugShim.focusFn(row3.dbgVal2);
                }
            }
        }
        for (; ih < DebugShim.inputHits.length; ih++)
            DebugShim.inputHits[ih]._visible = false;
        var mh = 0;
        for (var r2 = 0; r2 < items.length; r2++) {
            var it2 = items[r2];
            if (!it2 || it2[1] != "multi") continue;
            var subs = DebugData.multiDef()[it2[2]];
            var w2 = (625 - 200) / subs.length;
            for (var s2 = 0; s2 < subs.length && mh < DebugShim.multiHits.length; s2++) {
                var h2 = DebugShim.multiHits[mh++];
                h2._visible = true;
                h2._x = 85 + 200 + s2 * w2; h2._y = 86 + r2 * 54;
                h2._width = w2; h2._height = 48;
                h2.onPress = DebugIcons.multiFn(subs[s2][1]);
            }
        }
        for (; mh < DebugShim.multiHits.length; mh++)
            DebugShim.multiHits[mh]._visible = false;
        DebugShim.front();
    }
    // Native clips load above our fixed 19000-20001 overlay
    // depths (corners/rows ate debug taps, dropdown behind rows,
    // the user): keep every debug overlay above all
    // native appClip children, in hit order. No-op when already
    // front so depths don't churn every tick.
    static function front() {
        var a = Bootstrap.appClip;
        if (!a) return;
        var names = ["dbgList","dbgHits","dbgMultiHits","dbgNavHits",
                     "dbgInputHits","dbgDrop","dbgBlock","dbgEntGuard"];
        var maxOther = -1;
        for (var k in a) {
            var c = a[k];
            if (!(c instanceof MovieClip)) continue;
            var ours = false;
            for (var i = 0; i < names.length; i++)
                if (k == names[i]) ours = true;
            if (!ours && c.getDepth() > maxOther) maxOther = c.getDepth();
        }
        var prev = maxOther, ok = true;
        for (var j = 0; j < names.length; j++) {
            var o = a[names[j]];
            if (!o) continue;
            if (o.getDepth() <= prev) { ok = false; break; }
            prev = o.getDepth();
        }
        if (ok) return;
        for (var m = 0; m < names.length; m++)
            if (a[names[m]])
                a[names[m]].swapDepths(a.getNextHighestDepth());
        Bootstrap.log("debug overlays front maxNative=" + maxOther +
            " block=" + (a.dbgBlock ? a.dbgBlock.getDepth() : -1));
    }
    static function cornerFn(pg) {
        return function() {
            Bootstrap.host("beep");
            if (pg) DebugShim.showPage(pg);
        };
    }
    static function blockers() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgBlock) return;
        var b = a.createEmptyMovieClip("dbgBlock", 20000);
        // [x,y,w,h,page] page null = decoration, does nothing
        var zones = [
            [0, 0, 334, 48, "phone"],        // Phone -> yellow phone debug
            [334, 0, 132, 48, null],          // clock decoration
            [466, 0, 334, 48, "voice"],       // Information -> green wheel/voice
            [0, 432, 337, 48, "media"],       // Entertainment Off -> red media
            [337, 412, 63, 68, null],         // Home does nothing
            [400, 412, 66, 68, "main"],       // Settings gear -> Settings main
            [466, 432, 334, 48, "climate"]    // Climate -> blue climate debug
        ];
        for (var i = 0; i < zones.length; i++) {
            var r = zones[i];
            var c = b.createEmptyMovieClip("blk" + i, i);
            c.beginFill(0x000000, 0);
            c.moveTo(r[0], r[1]); c.lineTo(r[0] + r[2], r[1]);
            c.lineTo(r[0] + r[2], r[1] + r[3]); c.lineTo(r[0], r[1] + r[3]);
            c.lineTo(r[0], r[1]); c.endFill();
            c.onPress = DebugShim.cornerFn(r[4]);
            c.useHandCursor = false;
        }
    }
    // Frame guard: native tab writes literal "null" into the
    // corner between 700ms ticks (valet flicker, the user).
    static function entCornerText() {
        var np = DebugShim.vals.nowPlaying;
        return (np && np != "null" && np != "undefined") ? np :
            (Bootstrap.S.entOff ? "Entertainment Off" : "Entertainment");
    }
    static function tick() {
        if (!DebugShim.enabled) return;
        DebugShim.front();
        DebugShim.tickN++;
        // Perf: full revalidate (recursive screen search + rail hide)
        // every ~7s, not every 700ms tick. Between revalidations the
        // tick is change-only: no text writes, no gotoAndStop, no
        // visibility writes unless the category actually changed.
        var reval = (DebugShim.tickN % 10 == 0) || !DebugShim.screen;
        if (reval) {
            if (DebugShim.screen && DebugShim.rows.length
                    && !DebugShim.findScreen(Bootstrap.appClip.Menu, 0))
                DebugShim.screen = null;
            DebugShim.ensure();
        }
        // Re-pin settings rows every tick: native Settings layout
        // (pullDataFromPlugin / re-announce) drifts rows off the
        // debug grid between page shows. Any drift -> full
        // showPage(page) re-pin + relabel, once per tick.
        for (var di = 0; di < DebugShim.rows.length; di++) {
            var drow = DebugShim.rows[di];
            if (drow && (drow._x != 85 || drow._y != 86 + di * 54)) {
                DebugShim.showPage(DebugShim.page);
                break;
            }
        }
        var a = Bootstrap.appClip;
        if (!a) return;
        var want = DebugData.bgState(DebugShim.page);
        var changed = want != DebugShim.lastWant;
        if (changed || reval) {
            var rail = ["compLeftClock","compLeftDisplay","compLeftSound",
                        "compLeftVehicle","compLeftSettings","compLeftHelp"];
            if (a.Menu) for (var i = 0; i < rail.length; i++)
                if (a.Menu[rail[i]] && a.Menu[rail[i]]._visible)
                    a.Menu[rail[i]]._visible = false;
        }
        // Corners: Phone only, no cell bars (write only when wrong)
        var pco = a.PhoneConsoleObject;
        var tab = pco && pco.compPhoneConsoleTabView;
        if (tab) {
            if (tab.txtButtonLabel && tab.txtButtonLabel.text != "Phone") {
                tab.txtButtonLabel.wordWrap = false;
                tab.txtButtonLabel.text = "Phone";
            }
            if (tab.txtInfoField && tab.txtInfoField.text != "")
                tab.txtInfoField.text = "";
            if (tab.icons) {
                if (tab.icons.radiosignals && tab.icons.radiosignals._visible)
                    tab.icons.radiosignals._visible = false;
                if (tab.icons.iconRoaming && tab.icons.iconRoaming._visible)
                    tab.icons.iconRoaming._visible = false;
            }
        }
        if (Bootstrap.S.entOff && (changed || reval)) UiFixShim.setEntOff(true);
        if (!a.dbgEntGuard)
            a.createEmptyMovieClip("dbgEntGuard", 20001).onEnterFrame =
                function() {
                    var t = Bootstrap.appClip.MediaConsoleObject.
                        compMediaConsoleTabView.compSource.
                        txtSourceSecondaryInfo;
                    if (t.text != DebugShim.entCornerText())
                        t.text = DebugShim.entCornerText();
                };
        var ctab = a.ClimateConsoleObject && a.ClimateConsoleObject.compClimateTabView;
        if (ctab && ctab.txtClimateOff && ctab.txtClimateOff.text != "Climate")
            ctab.txtClimateOff.text = "Climate";
        var mtab = a.MediaConsoleObject && a.MediaConsoleObject.compMediaConsoleTabView;
        var etf = mtab && mtab.compSource && mtab.compSource.txtSourceSecondaryInfo;
        if (etf) {
            // Entertainment tab = MediaConsoleObject tab exactly
            // as SYNC2 shows it from a non-Entertainment tab
            // (decompiled MediaConsoleObject): compSource visible,
            // txtSourceSecondaryInfo is ONE line at the field's
            // native size (SetSourceSecondaryInfoText assigns text
            // only; the field truncates, nothing shrinks), the
            // device icon from UpdateDeviceIcon shows at the tab's
            // right, and compInfo/compTrackProgress/mcVolume are
            // hidden (clearView). The label itself is title-only
            // (or PS/frequency for radio) -- see app.js
            // clusterState handler. Fallback matches
            // SetSourceSecondaryInfo: "Entertainment" on Home,
            // "Entertainment Off" off-Home when audio is off.
            var wantEnt = DebugShim.entCornerText();
            var wantSrc = (wantEnt != "Entertainment" &&
                wantEnt != "Entertainment Off") ?
                DebugShim.vals.nowPlayingSrc : "";
            // Compare the field's ACTUAL text, not only our cache:
            // UiFixShim.setEntOff / native MediaConsoleObject also
            // write this field, and a cache-only check left their
            // "Entertainment Off" stuck over the song title
            // . Any external write now self-heals
            // on the next 700ms tick.
            if (etf.text != wantEnt || etf.__npText != wantEnt ||
                    etf.__npSrc != wantSrc) {
                etf.__npText = wantEnt;
                etf.__npSrc = wantSrc;
                if (mtab.compSource) mtab.compSource._visible = true;
                if (mtab.compSource_2Icon)
                    mtab.compSource_2Icon._visible = false;
                if (mtab.compInfo) mtab.compInfo._visible = false;
                if (mtab.compTrackProgress)
                    mtab.compTrackProgress._visible = false;
                if (mtab.mcVolume) mtab.mcVolume._visible = false;
                etf._visible = true;
                etf.wordWrap = false;
                if (!etf.__origSize) {
                    var of = etf.getTextFormat();
                    if (of && of.size) etf.__origSize = of.size;
                }
                etf.text = wantEnt;
                // Restore native size (a prior build shrank long
                // titles); never shrink -- native field truncates.
                if (etf.__origSize) {
                    var fmt = etf.getTextFormat();
                    if (fmt.size != etf.__origSize) {
                        fmt.size = etf.__origSize;
                        etf.setTextFormat(fmt);
                    }
                }
                // UpdateDeviceIcon equivalents, official clips only.
                var icons = { usb: "mcUSBIcon", sd: "mcSDCard",
                    cd: "mcCDIcon", sirius: "iconSirius",
                    am: "mcAmFmIcon", fm: "mcAmFmIcon",
                    bt: "mcBloothtoothIcon", linein: "mcLineInIcon" };
                for (var ik in icons)
                    if (mtab[icons[ik]])
                        mtab[icons[ik]]._visible =
                            icons[ik] == icons[wantSrc];
                if (mtab.iconAudioOff) mtab.iconAudioOff._visible = false;
            }
        }
        if (BackgroundUtil.state != want) { BackgroundUtil.visible = true; BackgroundUtil.snap(want); }
        if (!changed && !reval) return;
        DebugShim.lastWant = want;
        // Real SYNC bezel: active category tab is gone, Settings
        // gear pressed only on Settings (Menu) pages.
        var bz = a.mcBezel;
        if (bz) {
            if (bz.bgTabTL) bz.bgTabTL._visible = want != "Phone";
            if (bz.bgTabTR) bz.bgTabTR._visible = want != "Info";
            if (bz.bgTabBL) bz.bgTabBL._visible = want != "Media";
            if (bz.bgTabBR) bz.bgTabBR._visible = want != "Climate";
            var ih = bz.bgDownBezel && bz.bgDownBezel.iconHome;
            if (ih && ih.btnSettingsLarge) ih.btnSettingsLarge.gotoAndStop(want == "Menu" ? 2 : 1);
            if (ih && ih.btnHomeLarge) ih.btnHomeLarge.gotoAndStop(1);
        }
        if (a.PhoneConsoleObject) a.PhoneConsoleObject._visible = want != "Phone";
        if (a.InfoConsoleObject) a.InfoConsoleObject._visible = want != "Info";
        if (a.MediaConsoleObject) a.MediaConsoleObject._visible = want != "Media";
        if (a.ClimateConsoleObject) a.ClimateConsoleObject._visible = want != "Climate";
    }
}
