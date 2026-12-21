// Compact native lists for Scene player / Samantha player:
// 36px rows, scrollbar (drag + arrows + wheel), State/Raw buttons
// per SWF row, speaker icon per prompt row.
class DebugList {
    static var data = { scene: [], samantha: [] };
    static var kind = "";
    static var offset = 0;
    static var clip = null;
    static var VIS = 7;
    static var cacheKey = "";
    static var cacheList = null;
    static function setList(k, s) {
        var lines = String(s).split("\n"), out = [];
        for (var i = 0; i < lines.length; i++) {
            if (!lines[i]) continue;
            var e = lines[i].split("\t");
            e.push(lines[i].toLowerCase()); // cached search haystack
            out.push(e);
        }
        DebugList.data[k] = out;
        Bootstrap.log("debugList " + k + " " + out.length);
        if (DebugList.kind == k) DebugList.refresh();
    }
    static function filtered() {
        // Perf: cached per kind+query; haystack precomputed in setList
        // (was join+lowercase of ~686 entries on every keystroke/scroll).
        var q = String(DebugList.kind == "scene" ?
            DebugShim.vals.swfSearch : DebugShim.vals.audioSearch).toLowerCase();
        var key = DebugList.kind + "|" + q + "|" + DebugList.data[DebugList.kind].length;
        if (DebugList.cacheList && DebugList.cacheKey == key)
            return DebugList.cacheList;
        var all = DebugList.data[DebugList.kind], out = [];
        for (var i = 0; i < all.length; i++)
            if (!q || all[i][all[i].length - 1].indexOf(q) >= 0) out.push(all[i]);
        DebugList.cacheKey = key; DebugList.cacheList = out;
        return out;
    }
    static function hide() {
        DebugList.kind = "";
        if (DebugList.clip) DebugList.clip._visible = false;
    }
    static function show(k) {
        DebugList.kind = k; DebugList.offset = 0;
        DebugList.ensure();
        DebugList.clip._visible = true;
        DebugList.refresh();
    }
    static function ensure() {
        var a = Bootstrap.appClip;
        if (!a || DebugList.clip) return;
        var c = a.createEmptyMovieClip("dbgList", 19000);
        c._x = 85; c._y = 140;
        DebugList.clip = c;
        for (var i = 0; i < DebugList.VIS; i++) DebugList.makeRow(c, i);
        // scrollbar: track + thumb + arrows
        var sb = c.createEmptyMovieClip("sb", 100);
        sb._x = 606;
        DebugList.rect(sb, 0, 0, 24, 210, 0x111111, 90, 0x555555);
        var up = sb.createEmptyMovieClip("up", 1);
        DebugList.rect(up, 0, 0, 24, 28, 0x333333, 95, 0x777777);
        DebugList.label(up, "^", 0, 2, 24, 16, "center");
        up.onPress = function() { DebugList.scroll(-DebugList.VIS); };
        var dn = sb.createEmptyMovieClip("dn", 2); dn._y = 182;
        DebugList.rect(dn, 0, 0, 24, 28, 0x333333, 95, 0x777777);
        DebugList.label(dn, "v", 0, 2, 24, 16, "center");
        dn.onPress = function() { DebugList.scroll(DebugList.VIS); };
        var th = sb.createEmptyMovieClip("thumb", 3);
        DebugList.rect(th, 2, 0, 20, 40, 0x888888, 95, 0xcccccc);
        th.onPress = function() {
            this.startDrag(false, 2, 28, 2, 182 - this._height);
            this.onMouseMove = function() { DebugList.thumbTo(this._y); };
        };
        th.onRelease = th.onReleaseOutside = function() {
            this.stopDrag(); this.onMouseMove = null;
        };
        Mouse.addListener({ onMouseWheel: function(d) {
            if (DebugList.kind) DebugList.scroll(d > 0 ? -3 : 3);
        }});
    }
    static function rect(c, x, y, w, h, fill, alpha, line) {
        c.beginFill(fill, alpha);
        c.lineStyle(1, line, 100);
        c.moveTo(x, y); c.lineTo(x + w, y); c.lineTo(x + w, y + h);
        c.lineTo(x, y + h); c.lineTo(x, y); c.endFill();
    }
    static function label(c, txt, x, y, w, size, align) {
        c.createTextField("t", 5, x, y, w, 24);
        c.t.text = txt; c.t.textColor = 0xFFFFFF; c.t.selectable = false; c.t.enabled = false; // label must not eat State/Raw clicks
        var f = new TextFormat();
        f.font = "HelveticaNeueLT Std"; f.size = size; f.color = 0xFFFFFF;
        f.align = align || "left";
        c.t.setTextFormat(f);
        return c.t;
    }
    static function btnFn(act) {
        return function() {
            Bootstrap.host("beep");
            Bootstrap.host("debugCmd", act);
        };
    }
    static function makeRow(c, i) {
        var r = c.createEmptyMovieClip("row" + i, i);
        r._y = i * 30;
        DebugList.rect(r, 0, 0, 602, 28, 0x1a1a1a, 92, 0x555555);
        var ic = r.createEmptyMovieClip("icon", 2);
        ic._x = 4; ic._y = 3; ic._xscale = 62; ic._yscale = 62;
        ic.createEmptyMovieClip("img", 1); ic.enabled = false;
        var root = _root.syncRoot || "/fs/8inchSkins/Ford/Sync/";
        ic.img.loadMovie(root + "Components/Icons/Media/SoundSettings.swf");
        DebugList.label(r, "", 38, 4, 380, 15, "left");
        for (var j = 0; j < 2; j++) {
            var b = r.createEmptyMovieClip("btn" + j, 10 + j);
            b._x = 424 + j * 88; b._y = 1;
            DebugList.rect(b, 0, 0, 82, 26, 0x333333, 95, 0x888888);
            DebugList.label(b, j ? "Raw" : "State", 0, 3, 82, 15, "center");
            b.useHandCursor = false;
            // Explicit hit zone: btn clip onPress never fired under
            // the row clip in Ruffle (State/Raw dead, the user audit).
            var bh = r.createEmptyMovieClip("bhit" + j, 20 + j);
            bh._x = 424 + j * 88; bh._y = 0;
            bh.beginFill(0x000000, 0);
            bh.moveTo(0, 0); bh.lineTo(82, 0); bh.lineTo(82, 28);
            bh.lineTo(0, 28); bh.lineTo(0, 0); bh.endFill();
            bh.useHandCursor = false;
        }
        r.useHandCursor = false;
    }
    static function scroll(d) {
        var n = DebugList.filtered().length;
        DebugList.offset = Math.max(0, Math.min(
            Math.max(0, n - DebugList.VIS), DebugList.offset + d));
        DebugList.refresh();
    }
    static function thumbTo(y) {
        var n = DebugList.filtered().length;
        var maxOff = Math.max(0, n - DebugList.VIS);
        var th = DebugList.clip.sb.thumb;
        var span = 154 - th._height;
        DebugList.offset = span > 0 ? Math.round((y - 28) / span * maxOff) : 0;
        DebugList.refresh(true);
    }
    static function refresh(keepThumb) {
        if (!DebugList.clip || !DebugList.kind) return;
        var list = DebugList.filtered();
        var maxOff = Math.max(0, list.length - DebugList.VIS);
        if (DebugList.offset > maxOff) DebugList.offset = maxOff;
        for (var i = 0; i < DebugList.VIS; i++) {
            var r = DebugList.clip["row" + i];
            var e = list[DebugList.offset + i];
            r._visible = e != undefined;
            if (!e) continue;
            if (DebugList.kind == "scene") {
                r.icon._visible = false;
                r.t._x = 10; r.t._width = 408;
                r.t.text = e[0];
                r.btn0._visible = e[1] != "";
                r.btn1._visible = true;
                r.btn0.onPress = DebugList.btnFn("forceState:" + e[1]);
                r.btn1.onPress = DebugList.btnFn("rawSwf:" + e[2]);
                r.bhit0._visible = e[1] != "";
                r.bhit1._visible = true;
                r.bhit0.onPress = DebugList.btnFn("forceState:" + e[1]);
                r.bhit1.onPress = DebugList.btnFn("rawSwf:" + e[2]);
                delete r.onPress; // null onPress made row swallow State/Raw clicks
            } else {
                r.icon._visible = true;
                r.t._x = 38; r.t._width = 556;
                r.t.text = e[0] + "  " + (e[1] || "");
                r.btn0._visible = false; r.btn1._visible = false;
                r.bhit0._visible = false; r.bhit1._visible = false;
                r.onPress = DebugList.btnFn("playPromptId:" + e[0]);
            }
        }
        var sb = DebugList.clip.sb;
        sb._visible = list.length > DebugList.VIS;
        var th = sb.thumb;
        var h = list.length ? Math.max(24, 154 * DebugList.VIS / list.length) : 154;
        th._height = h;
        if (!keepThumb)
            th._y = 28 + (maxOff ? DebugList.offset / maxOff * (154 - h) : 0);
    }
}
