// only opens the option list -- no cycle, no reboot. Applying happens
// on select; brand select auto-selects its splash. Split from
// DebugShim for the MTASC 32K class bytecode limit.
class DebugDrop {
    static var clip = null;
    static var hits = [];
    static var kind = null;
    // happens on select. Brand select auto-selects its splash.
    static function make() {
        var a = Bootstrap.appClip;
        if (!a || a.dbgDrop) return;
        var c = a.createEmptyMovieClip("dbgDrop", 19005);
        c._visible = false;
        DebugDrop.clip = c;
        for (var i = 0; i < 5; i++) {
            var h = c.createEmptyMovieClip("dh" + i, 100 + i);
            h.beginFill(0x000000, 0);
            h.moveTo(0, 0); h.lineTo(215, 0); h.lineTo(215, 40);
            h.lineTo(0, 40); h.lineTo(0, 0); h.endFill();
            h._visible = false; h.useHandCursor = false;
            DebugDrop.hits.push(h);
        }
    }
    static function selectFn(kind, val) {
        return function() {
            Bootstrap.host("beep");
            DebugDrop.kind = null;
            if (DebugDrop.clip) DebugDrop.clip._visible = false;
            if (kind == "brand") {
                DebugShim.vals.brand = val;
                DebugShim.vals.splash = val == "Lincoln" ? "lincoln" : val == "Mercury" ? "mercury" : "ford";
                DebugShim.sendSet("brand"); DebugShim.sendSet("splash");
            } else if (kind == "impact") {
                DebugShim.vals.impact = val;
                DebugShim.sendSet("impact");
            } else {
                DebugShim.vals.splash = val;
                DebugShim.sendSet("splash");
            }
            DebugShim.showPage(DebugShim.page);
        };
    }
    static function toggle(kind) {
        if (DebugDrop.kind == kind) {
            DebugDrop.kind = null;
            if (DebugDrop.clip) DebugDrop.clip._visible = false;
            return;
        }
        DebugDrop.kind = kind;
        var opts = kind == "brand"
            ? [["Ford","Ford"],["Lincoln","Lincoln"],["Mercury","Mercury"]]
            : (kind == "impact"
                ? [["frontal","101123a"],["side","101124a"],["rear","101125a"],
                   ["rollover","101127a"],["multiple","101134"]]
                : [["Ford","ford"],["Raptor","raptor"],["Lincoln","lincoln"],["Mercury","mercury"],["None","none"]]);
        var cur = kind == "brand" ? DebugShim.vals.brand
            : (kind == "impact" ? DebugShim.vals.impact : DebugShim.vals.splash);
        var c = DebugDrop.clip;
        c.clear();
        c._x = 485; c._y = kind == "brand" ? 134 : 188;
        c.lineStyle(1, 0x888888, 100);
        c.beginFill(0x101010, 100);
        c.moveTo(0, 0); c.lineTo(215, 0);
        c.lineTo(215, opts.length * 40); c.lineTo(0, opts.length * 40);
        c.lineTo(0, 0); c.endFill();
        for (var i = 0; i < 5; i++) {
            var h = DebugDrop.hits[i];
            if (i < opts.length) {
                if (opts[i][1] == cur) {
                    c.beginFill(0x3a3a3a, 100);
                    c.moveTo(1, i * 40 + 1); c.lineTo(214, i * 40 + 1);
                    c.lineTo(214, i * 40 + 39); c.lineTo(1, i * 40 + 39);
                    c.lineTo(1, i * 40 + 1); c.endFill();
                }
                c.createTextField("dt" + i, 10 + i, 12, i * 40 + 8, 195, 26);
                var tf = c["dt" + i];
                var fmt = new TextFormat();
                fmt.font = "HelveticaNeueLT Std"; fmt.size = 18; fmt.color = 0xFFFFFF;
                tf.setNewTextFormat(fmt);
                tf.text = opts[i][0]; tf.selectable = false;
                h._visible = true; h._x = 0; h._y = i * 40;
                h.onPress = DebugDrop.selectFn(kind, opts[i][1]);
            } else {
                if (c["dt" + i]) c["dt" + i].text = "";
                h._visible = false;
            }
        }
        c._visible = true;
        DebugShim.front();
    }
    static function close() {
        DebugDrop.kind = null;
        if (DebugDrop.clip) DebugDrop.clip._visible = false;
    }
}
