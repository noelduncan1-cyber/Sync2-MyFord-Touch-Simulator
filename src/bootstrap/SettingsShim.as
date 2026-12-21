// SettingsPlugin Query/Request + Vehicle valet (split from Bootstrap:
// MTASC 32K class bytecode limit).
class SettingsShim {
    static function buildSettings(setP) {
    // SettingsPlugin Query/Request pairs: not in harvested proto,
    // so slider/toggle calls were undefined-method no-ops.
    // Request stores + publishes native handler notification +
    // forwards to JS to actually apply (units/language/volumes).
    var setPairs = [["LanguageState","Menu.Settings.LANGUAGESTATUS"],
        ["DistanceState","Menu.Settings.DISTANCESTATUS"],
        ["TemperatureState","Menu.Settings.TEMPERATURESTATUS"],
        ["SystemPromptVolume",null],["VoiceVolume",null],
        ["InteractionMode","Menu.Settings.INTERACTIONMODE"],
        ["ConfirmationPrompts","Menu.Settings.CONFIRMATIONPROMPTS"],
        ["MediaCandidatesLists","Menu.Settings.MEDIACANDIDATESLISTS"],
        ["PhoneCandidatesLists","Menu.Settings.PHONECANDIDATELISTS"],
        ["KeyboardState",null]];
    for (var spi = 0; spi < setPairs.length; spi++) {
        (function(base, notif) {
            setP["Query" + base] = function() {
                var v = Bootstrap.S.settings["SettingsPlugin.Request" + base];
                Bootstrap.log("Settings Query" + base + "=" + v);
                return (v == undefined) ? 0 : v;
            };
            setP["Request" + base] = function(v) {
                // the user: stay English; other languages greyed out.
                if (base == "LanguageState" && v != 0) {
                    Bootstrap.log("Settings LanguageState=" + v + " ignored (English only)");
                    return 1;
                }
                Bootstrap.S.settings["SettingsPlugin.Request" + base] = v;
                Bootstrap.log("Settings Request" + base + "=" + v);
                PersistShim.schedule();
                if (notif) Bootstrap.publish(notif, { data: v });
                if (base == "TemperatureState") {
                    Bootstrap.publish("View.TemperatureUnits", { data: v });
                    ClimateShim.publish();
                }
                Bootstrap.host("setting", base, String(v));
                return 1;
            };
        })(setPairs[spi][0], setPairs[spi][1]);
    }
    // Real VoiceControl.swf plugin names (disassembled):
    // Query/RequestVoiceControlInterMode, ...ConfirPrompt.
    setP.QueryVoiceControlInterMode = setP.QueryInteractionMode;
    setP.RequestVoiceControlInterMode = setP.RequestInteractionMode;
    setP.QueryVoiceControlConfirPrompt = setP.QueryConfirmationPrompts;
    setP.RequestVoiceControlConfirPrompt = setP.RequestConfirmationPrompts;
    setP.GetTouchPanelButtonBeep = function() {
        return Bootstrap.S.dm["ApplicationSettings.ButtonBeepEnabled"] ? 1 : 0; };
    setP.SetTouchPanelButtonBeep = function(v) {
        Bootstrap.S.dm["ApplicationSettings.ButtonBeepEnabled"] = v ? 1 : 0;
        Bootstrap.S.settings["SettingsPlugin.SetTouchPanelButtonBeep"] = v ? 1 : 0;
        Bootstrap.log("Settings TouchBeep=" + v);
        PersistShim.schedule();
        Bootstrap.publish("Menu.Settings.TOUCHPANELSTATUS", { data: v });
        Bootstrap.host("setting", "TouchBeep", String(v ? 1 : 0));
        return 1;
    };
    SettingsShim.buildDisplay(Bootstrap.S.plugins["DisplayPlugin"]);
    setP.MasterReset = function() {
        // the user: show resetting/reboot ~10s, do NOT actually reset.
        Bootstrap.log("MasterReset (fake reboot, state preserved)");
        Bootstrap.host("masterReset");
        setTimeout(function() {
            Bootstrap.publish("Menu.Settings.MASTERRESETCOMPLETE", { data: 1 });
        }, 10000);
        return 1;
    };
    }
    static function buildDisplay(disp) {
    // Display.swf plugin (strings): Get/SetAutoDim, Get/SetAutoDimOffset,
    // Get/SetBrightness, SetBacklight. CERF defaults: Auto Dim On,
    // Manual Offset 0 (08-menu-display).
    var d = Bootstrap.S.settings;
    if (d["DisplayPlugin.AutoDim"] == undefined) d["DisplayPlugin.AutoDim"] = 1;
    if (d["DisplayPlugin.AutoDimOffset"] == undefined) d["DisplayPlugin.AutoDimOffset"] = 0;
    if (d["DisplayPlugin.Brightness"] == undefined) d["DisplayPlugin.Brightness"] = 8;
    disp.GetAutoDim = function() { return d["DisplayPlugin.AutoDim"]; };
    disp.SetAutoDim = function(v) { d["DisplayPlugin.AutoDim"] = v;
        Bootstrap.log("Display AutoDim=" + v); PersistShim.schedule(); return 1; };
    disp.GetAutoDimOffset = function() { return d["DisplayPlugin.AutoDimOffset"]; };
    disp.SetAutoDimOffset = function(v) { d["DisplayPlugin.AutoDimOffset"] = v;
        Bootstrap.log("Display AutoDimOffset=" + v); PersistShim.schedule(); return 1; };
    disp.GetBrightness = function() { return d["DisplayPlugin.Brightness"]; };
    disp.SetBrightness = function(v) { d["DisplayPlugin.Brightness"] = v;
        Bootstrap.log("Display Brightness=" + v); PersistShim.schedule();
        // Mode Off -> SetBrightness(0) + View.BlackScreen; wake tap
        // restores >0. Tell JS so its coordinate tap-intercepts don't
        // fire through the black screen (wake tap opened Wallpaper).
        Bootstrap.host("displayOff", Number(v) == 0 ? "1" : "0");
        return 1; };
    disp.SetBacklight = disp.SetBrightness;
    if (d["DisplayPlugin.Mode"] == undefined) d["DisplayPlugin.Mode"] = 0;
    disp.GetMode = function() { return d["DisplayPlugin.Mode"]; };
    disp.SetMode = function(v) { d["DisplayPlugin.Mode"] = v;
        Bootstrap.log("Display Mode=" + v); PersistShim.schedule();
        Bootstrap.fireListeners(disp, "GetMode", v); return 1; };
    disp.SaveWallpaper = function(name) {
        if (Bootstrap.S.dm["InboundDiag.VehicleBrand"] == 1) name = "Default.png";
        Bootstrap.S.dm["Wallpaper.CurrentWallpaper"] = String(name);
        Bootstrap.log("SaveWallpaper " + name); PersistShim.schedule(); return 1; };
    // FileBrowserPlugin (WallpaperEditor.swf): EnumerateFiles ->
    // {fileCount,currentPath}, GetPathInfo(i) -> {filePath},
    // EnumerateSources -> {errorCode,fileCount} (FB_OK=0, decompiled
    // FBPluginConst). Wallpapers folder contents (extracted-fs):
    // Default.png + Logo.JPG (CERF list: Default Photo / Logo.JPG).
    // No removable device -> Add shows "No devices are connected".
    var fbFiles = ["Default.png", "Logo.JPG"];
    // Deleted photos stay deleted across reloads (persisted DM list).
    var fbVisible = function() {
        var del = String(Bootstrap.S.dm["Wallpaper.DeletedFiles"] || "").split(",");
        var out = [];
        for (var i = 0; i < fbFiles.length; i++) {
            var gone = false;
            for (var j = 0; j < del.length; j++) if (del[j] == fbFiles[i]) gone = true;
            if (Bootstrap.S.dm["InboundDiag.VehicleBrand"] == 1 &&
                fbFiles[i] == "Logo.JPG") gone = true;
            if (!gone) out.push(fbFiles[i]);
        }
        return out;
    };
    var FBPlugin = function() {
        this.EnumerateFiles = function(path, filter) {
            return { errorCode: 0, fileCount: fbVisible().length, currentPath: path }; };
        this.GetPathInfo = function(i) { return { errorCode: 0, filePath: fbVisible()[i] }; };
        this.EnumerateSources = function() { return { errorCode: 0, fileCount: 0 }; };
        this.FBDelete = function(name) {
            var base = String(name).split("/").pop().split("\\").pop();
            var cur = String(Bootstrap.S.dm["Wallpaper.DeletedFiles"] || "");
            var parts = cur.split(","), seen = false;
            for (var i = 0; i < parts.length; i++) if (parts[i] == base) seen = true;
            if (!seen)
                Bootstrap.S.dm["Wallpaper.DeletedFiles"] = cur ? cur + "," + base : base;
            Bootstrap.log("FBDelete " + name + " deleted=" +
                Bootstrap.S.dm["Wallpaper.DeletedFiles"]);
            PersistShim.schedule();
            return { errorCode: 0 };
        };
    };
    if (!_global.Plugins.FileBrowser) _global.Plugins.FileBrowser = {};
    _global.Plugins.FileBrowser.FileBrowserPlugin = FBPlugin;
    _global.Plugins.FileBrowser.FBPluginConst = { FB_OK: 0 };
    }
    static function buildVehicle(veh) {
    // Valet Mode PIN (EnableValetMode.swf implements PIN screens)
    veh.GetValetModePin = function() { return Bootstrap.S.dm["ValetMode.ValetPin"] || ""; };
    veh.SetValetModePin = function(pin) {
        Bootstrap.S.dm["ValetMode.ValetPin"] = String(pin);
        Bootstrap.log("Valet PIN set");
        // Only activation call in real flow .
        if (Number(pin) != 0) { if (!Bootstrap.S.__valetHostOn) veh.ActivateValetMode(); }
        else if (Bootstrap.S.__valetHostOn) veh.DeactivateValetMode();
        PersistShim.schedule(); return 1; };
    veh.SetEnableValetModePin = veh.SetValetModePin;
    veh.ActivateValetMode = function() {
        Bootstrap.log("ValetMode ACTIVATED (locked)");
        Bootstrap.S.dm["ValetMode.Active"] = 1;
        Bootstrap.publish("View.ValetModeEnabled", { data: 1 });
        Bootstrap.S.__valetHostOn = true;
        Bootstrap.host("valet", "on");
        PersistShim.schedule(); return 1; };
    veh.DeactivateValetMode = function() {
        Bootstrap.log("ValetMode DEACTIVATED (unlocked)");
        Bootstrap.S.dm["ValetMode.Active"] = 0;
        Bootstrap.S.dm["ValetMode.ValetPin"] = "0";
        Bootstrap.S.__valetHostOn = false;
        Bootstrap.S.__valetForced = 0;
        Bootstrap.publish("View.ValetModeEnabled", { data: 0 });
        Bootstrap.host("valet", "off"); PersistShim.schedule(); return 1; };
    veh.IsValetModeActive = function() { return GreyShim.valetActive(); };
    }
}
