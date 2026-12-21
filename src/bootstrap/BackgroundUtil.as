// AppConsoleBackground — official implementation (Desktop.exe, see
// BACKGROUND-OFFICIAL.md). No procedural gradient: four pre-rendered
// 800x240 RGB565 bitmaps (Themes/Yellow|Green|Red|Blue.bmp), drawn
// opaque into the top half (Phone, Info/Nav) or bottom half
// (Media, Climate), black elsewhere. Home/Menu/VUI/system = black.
// SnapToState = instant. MoveToState = old slides out toward its
// edge 12 frames x 20px, then new slides in 12 x 20px, never both.
// Pacing: Desktop.exe loop has NO timer/sleep — clear+draw+
// eglSwapBuffers per frame (BACKGROUND-OFFICIAL.md), i.e. one step
// per display refresh. 800x480 panel refresh is not stated in the
// firmware (unverified); 60Hz assumed => 24 frames = 400ms, which
// matches the SWF design transition time (SyncTweener.TIME_DEFAULT
// and ACConst.BEZEL_BTN_ANIMATION_TIME, both 0.4s). Was 33ms/tick
// tick-counted = ~800ms nominal, measured ~998ms Move->Snap headless
// (~2.5x too slow). CERF refs are stills only — no timing evidence.
// PNGs in assets/backgrounds/ are lossless RGB565->RGB conversions
// of the firmware BMPs (Ford + Lincoln sets).
class BackgroundUtil {
    static var state = "Home";
    static var visible = false;
    static var iv;
    static var clips = null; // {yellow,green,red,blue} preloaded clips
    static var brand = null;

    static function spec(st) {
        var primary = String(st).split(".")[0];
        if (primary == "Phone")   return { name: "yellow", top: true };
        if (primary == "Nav" || primary == "Info") return { name: "green", top: true };
        if (primary == "Media")   return { name: "red", top: false };
        if (primary == "Climate") return { name: "blue", top: false };
        return null; // Home, Menu, VUI, system: black (official default)
    }
    static function clip() {
        return Bootstrap.appClip ? Bootstrap.appClip.mcGradient : null;
    }
    static function ensureClips(mc) {
        var lincoln = String(_root.syncRoot).indexOf("Lincoln") >= 0;
        var brand = lincoln ? "lincoln" : "ford";
        if (BackgroundUtil.clips && BackgroundUtil.brand == brand
                && BackgroundUtil.clips.yellow._parent == mc) return;
        BackgroundUtil.brand = brand;
        BackgroundUtil.clips = {};
        var names = ["yellow", "green", "red", "blue"];
        for (var i = 0; i < names.length; i++) {
            // Container + inner loader clip: loadMovie resets the
            // LOADED clip's _visible to true when the PNG lands
            // (Ruffle/AS2), so loading straight into the toggled clip
            // unhid blue (depth 4, at 0,0) over Settings>Display
            // whenever the PNGs arrived after the last SnapToState
            // (Menu substate changes never re-snap). Toggling the
            // container instead cannot be undone by the inner load;
            // if this color is current, it appears when loaded.
            var c = mc.createEmptyMovieClip("bg_" + names[i], 1 + i);
            c._visible = false;
            var img = c.createEmptyMovieClip("img", 1);
            img.loadMovie("assets/backgrounds/" + brand + "-" + names[i] + ".png");
            BackgroundUtil.clips[names[i]] = c;
        }
    }
    static function hideAll() {
        if (!BackgroundUtil.clips) return;
        for (var k in BackgroundUtil.clips) BackgroundUtil.clips[k]._visible = false;
    }
    static function place(sp, dy) {
        // dy = slide offset toward edge (0 = rest)
        BackgroundUtil.hideAll();
        if (!sp) return;
        var c = BackgroundUtil.clips[sp.name];
        c._x = 0;
        c._y = sp.top ? (0 - dy) : (240 + dy);
        c._visible = true;
    }
    static function snap(st) {
        // Official: same-state snap/move is a no-op (Desktop.exe indices
        // already hold the Move target). AppConsole calls
        // SnapToState(primaryNew) from AppTransitionComplete right after
        // MoveToState(primaryNew); that must NOT cut the slide short.
        if (BackgroundUtil.iv && BackgroundUtil.state == String(st)) {
            Bootstrap.log("AppConsoleBackground SnapToState " + st + " same-state no-op (slide running)");
            return;
        }
        if (BackgroundUtil.iv) { clearInterval(BackgroundUtil.iv); BackgroundUtil.iv = null; }
        BackgroundUtil.state = String(st);
        var mc = BackgroundUtil.clip();
        Bootstrap.log("AppConsoleBackground SnapToState " + st + " clip=" + (mc ? "ok" : "MISSING"));
        if (!mc) return;
        mc.clear();
        BackgroundUtil.ensureClips(mc);
        BackgroundUtil.place(BackgroundUtil.spec(st), 0);
        mc._visible = BackgroundUtil.visible;
    }
    static function move(st) {
        var mc = BackgroundUtil.clip();
        if (!mc || BackgroundUtil.state == String(st)) { BackgroundUtil.snap(st); return; }
        if (BackgroundUtil.iv) { clearInterval(BackgroundUtil.iv); BackgroundUtil.iv = null; }
        Bootstrap.log("AppConsoleBackground MoveToState " + BackgroundUtil.state + " -> " + st);
        mc.clear();
        BackgroundUtil.ensureClips(mc);
        mc._visible = BackgroundUtil.visible;
        var oldSp = BackgroundUtil.spec(BackgroundUtil.state);
        var newSp = BackgroundUtil.spec(st);
        BackgroundUtil.state = String(st);
        var t0 = getTimer();
        // Phase 1 frames 1-12: old out. Phase 2 frames 13-24: new in.
        // Frame 24 is the rest position (official last swap), so finish
        // there instead of holding an extra tick before snapping.
        // Position is derived from elapsed time, not tick count: the
        // native surface steps at display refresh independent of Flash,
        // but this clip lives in a 15fps SWF and Ruffle quantizes AS2
        // timers to frames (measured: 17ms interval still took >1.4s
        // for 24 ticks headless, slide cut by Snap). Time-based frame
        // keeps the official 24-step/400ms trajectory at whatever
        // rate ticks actually render (~6 visible steps at 15fps).
        BackgroundUtil.iv = setInterval(function() {
            var frame = Math.floor((getTimer() - t0) * 60 / 1000) + 1;
            if (frame <= 12) {
                if (oldSp) BackgroundUtil.place(oldSp, frame * 20);
                else BackgroundUtil.hideAll();
            } else if (frame < 24) {
                if (newSp) BackgroundUtil.place(newSp, (24 - frame) * 20);
                else BackgroundUtil.hideAll();
            } else {
                Bootstrap.log("AppConsoleBackground MoveToState done frames=24 elapsedMs=" + (getTimer() - t0));
                clearInterval(BackgroundUtil.iv); BackgroundUtil.iv = null;
                BackgroundUtil.snap(st);
            }
        }, 17);
    }
    static function show(v) {
        BackgroundUtil.visible = !!v;
        var mc = BackgroundUtil.clip();
        if (mc) {
            if (v) BackgroundUtil.snap(BackgroundUtil.state);
            mc._visible = BackgroundUtil.visible;
        }
    }
}
