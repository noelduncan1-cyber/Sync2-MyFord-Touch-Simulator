// Navigation stack (split from Bootstrap: MTASC 32K class limit).
// StateManager model aligned to APIM-DISASSEMBLY.md (2026-12-18):
//  - A view/state is identified by its wide-string NAME only
//    (SMRequestView(name, 0); no state enum in StateManager.dll,
//    arg1 always 0 from the sole AppConsole caller).
//  - Native -> SWF grant is ChangeState(name + FromVR digit "0"/"1").
//  - InterruptType (STM0 driver -> AppConsole, logged/cached only):
//    1 Enable Transition, 2 Enable Interruption - return to previous
//    state, 3 Enable Interruption - Overlap Popup,
//    4 Disable Interuption [sic]. Which type the driver assigns per
//    request is UNRESOLVED (driver not extracted); interruptFor()
//    below is a labeled guess and affects logging/state only, never
//    the ChangeState string the SWF consumes.
//  - ClearStateHistory() verified called on entering HMI Suspend
//    (PM state 16). Clearing on Home is task-directed (Home is the
//    stack root; noteScreen ancestor-truncation already did this).
//  - SetCurrentState(name) is the SWF completion ack the driver
//    consumes to commit history; GetCurrentState returns the name.
class NavShim {
    static function sm() {
        if (!Bootstrap.S.sm)
            Bootstrap.S.sm = { current: "", interrupt: 1, fromVR: false,
                               power: 15 }; // 15 = Infotainment (verified)
        return Bootstrap.S.sm;
    }
    static function interruptFor(name, extra) {
        // GUESSED assignment (driver unresolved, see header).
        if (name == "Home") return 4;              // Disable Interuption
        if (name == "Back") return 2;              // return to previous
        if (name == "EmergencyAssist" || name == "DriverAssist")
            return 3;                              // Overlap Popup
        return 1;                                  // Enable Transition
    }
    static function interruptName(n) {
        if (n == 1) return "Enable Transition";
        if (n == 2) return "Enable Interruption - return to previous state";
        if (n == 3) return "Enable Interruption - Overlap Popup";
        if (n == 4) return "Disable Interuption";
        return "UNKNOWN Interuption!";
    }
    // SMRequestView equivalent: name must be a non-empty string
    // (native: NULL/empty -> SetLastError(87), return 0). Returns
    // 1 granted / 0 rejected, matching RequestStateChange BOOL.
    static function requestView(name, extra) {
        name = (name == undefined || name == null) ? "" : String(name);
        if (!name) {
            Bootstrap.log("StateMgr SMRequestView rejected: empty view name");
            return 0;
        }
        // the user: greyed Phone Settings 911 row must
        // never navigate (tap line played but glitch screen
        // still opened). Reject any EmergencyAssist grant
        // originating from Phone.PhoneSettings; legit path
        // enters from Menu.Help, crash uses EmergencyAssist.
        var cur911 = Bootstrap.S.currentScreen || "";
        if (cur911 == "Phone.PhoneSettings" &&
                (name.indexOf("EmergencyAssist") >= 0 ||
                 name.indexOf("911") >= 0)) {
            Bootstrap.log("StateMgr reject greyed Phone 911 -> " + name);
            Bootstrap.host("phone911GreyTap");
            return 0;
        }
        // the user: greyed Settings>System Install
        // Applications row must never navigate; real path is
        // Information>Apps (Info.SyncApps.InstallApps).
        if (cur911 == "Menu.Settings.SystemApp" &&
                (name.indexOf("InstallApps") >= 0 ||
                 name.indexOf("SyncApps") >= 0 ||
                 name.indexOf("Installation") >= 0)) {
            Bootstrap.log("StateMgr reject greyed Install Apps -> " + name);
            Bootstrap.host("installAppsGreyTap");
            return 0;
        }
        // the user: BT Options greyed rows must never
        // navigate (beep only, no TTS). Real targets
        // (decompiled MPOptions.as ShowMPSettings/
        // ShowDeviceInfo): Menu.Settings.MediaPlayerApp and
        // Media.MediaPlayer.MPOptions.MPDeviceInfo -- round 1
        // patterns missed MediaPlayerApp entirely.
        if (cur911 == "Media.MediaPlayer.MPOptions" &&
                MediaUtil.isBtAux() &&
                (name == "Menu.Settings.MediaPlayerApp" ||
                 name.indexOf("MPDeviceInfo") >= 0 ||
                 name.indexOf("MediaPlayerSettings") >= 0 ||
                 name.indexOf("DeviceInformation") >= 0 ||
                 name.indexOf("MPSettings") >= 0 ||
                 name.indexOf("DeviceInfo") >= 0)) {
            Bootstrap.log("StateMgr reject greyed BT option -> " + name);
            Bootstrap.host("btOptionsGreyTap");
            return 0;
        }
        // the user: valet lock. While ValetMode.Active,
        // only the PIN screen (and crash EmergencyAssist) may
        // be granted; everything else is rejected and the PIN
        // screen re-forced by UiFixShim.valetLockTick.
        if (GreyShim.valetActive() &&
                name.indexOf("EnableValetMode") < 0 &&
                name != "ValetModeEnabled" &&
                name != "EmergencyAssist") {
            Bootstrap.log("StateMgr reject valet-locked -> " + name);
            return 0;
        }
        var sm = NavShim.sm();
        sm.fromVR = !!(extra && extra.fromVR);
        sm.interrupt = NavShim.interruptFor(name, extra);
        var granted = (name == "Back") ? NavShim.resolveBack() : name;
        if (granted == "Home") NavShim.clearStateHistory("home");
        Bootstrap.log("StateMgr grant " + granted +
            " InterruptType=" + sm.interrupt + " (" +
            NavShim.interruptName(sm.interrupt) + ") FromVR=" +
            (sm.fromVR ? 1 : 0));
        // Screen-grant hook: repair childAppArray registration
        // for the granted screen / its depth-2 parent BEFORE
        // ChangeState drill-down (Menu.Help >
        // EmergencyAssistSettings, Phone.PhoneSettings >
        // PhoneRinger). Tick backstop in UiFixShim.greyLanguages
        // covers clips that don't exist yet at grant time.
        UiFixShim.repairChildApps(granted);
        // Capture per-grant: shared __grantState meant two grants
        // inside 30ms fired the second state twice, dropped the first.
        var g = granted, digit = sm.fromVR ? "1" : "0";
        setTimeout(function() {
            Bootstrap.fireListeners(Bootstrap.S.plugins["AppConsolePlugin"],
                "ChangeState", g + digit);
        }, 30);
        return 1;
    }
    // ClearStateHistory(): no args native (ioctl 1001). Verified on
    // HMI Suspend; also invoked on Home grant (see header).
    static function clearStateHistory(why) {
        Bootstrap.S.stateStack = [];
        Bootstrap.log("StateMgr ClearStateHistory (" + why + ")");
        return 1;
    }
    // SetCurrentState(name) ack: commit current view name.
    static function setCurrentState(name) {
        name = String(name || "");
        if (!name) return 0;
        var sm = NavShim.sm();
        sm.current = name;
        NavShim.noteScreen(name);
        return 1;
    }
    static function getCurrentState() { return NavShim.sm().current || ""; }
    // ---------- navigation stack (native StateManager "Back") ----------
    // AppConsole.onClickBack asks the native StateManager for state
    // "Back"; native pops its state stack and grants the previous
    // screen. Granting literal "Back" made AppConsole try to load
    // Apps/Back/Back.swf (404) and the JS fallback then dumped every
    // Back (Phonebook contact, View Message, Sirius/CD options...)
    // onto Media.MediaPlayer (USB). Maintain the real stack here:
    // every reported screen is pushed; Back pops to the previous
    // distinct screen. Parent-state fallback only when the stack is
    // empty (debug forceState straight into a sub-screen).
    // PM_* (verified, APIM-DISASSEMBLY §2): 15 Infotainment,
    // 16 HMI Suspend (+ClearStateHistory), PM_RequestState only 16.
    static function pmGet() { return NavShim.sm().power; }
    static function pmSet(v) {
        NavShim.sm().power = Number(v);
        if (Number(v) == 16) NavShim.clearStateHistory("suspend");
    }
    static function pmRequest(v) {
        Bootstrap.log("PM_RequestState " + v);
        if (Number(v) != 16) return 0;
        NavShim.pmSet(16); return 1;
    }
    static function pmTest() {
        var sm = NavShim.sm();
        sm.power = (sm.power + 1) % 22;
        if (sm.power == 16) NavShim.clearStateHistory("suspend");
        return sm.power;
    }
    static function noteScreen(s) {
        s = String(s || "");
        if (!s || s == "Back" || s == "undefined") return;
        Bootstrap.S.currentScreen = s;
        if (!Bootstrap.S.stateStack) Bootstrap.S.stateStack = [];
        var st = Bootstrap.S.stateStack;
        if (st.length && st[st.length - 1] == s) return;
        // revisiting an ancestor (left-menu jumps) truncates the stack
        for (var i = st.length - 2; i >= 0; i--)
            if (st[i] == s) { st.length = i + 1; return; }
        st.push(s);
        if (st.length > 40) st.splice(0, st.length - 40);
    }
    static function parentState(s) {
        var map = {};
        // the user (expert, 2026-12-18): Back from a contact / a viewed
        // message returns to the Phone keypad, not the list.
        map["Phone.Phonebook.ContactInfo"] = "Phone";
        map["Phone.TextMessaging.ViewMessage"] = "Phone";
        map["Phone.TextMessaging.MessageTo"] = "Phone.TextMessaging";
        map["Phone.PhoneSettings.PhoneRinger"] = "Phone.PhoneSettings";
        map["Phone.PhoneSettings.TextNotifications"] = "Phone.PhoneSettings";
        map["Phone.PhoneSettings.ManagePhonebook"] = "Phone.PhoneSettings";
        map["Phone.BluetoothSetup.BluetoothDevices"] = "Phone.PhoneSettings";
        map["Menu.Help.EmergencyAssistSettings"] = "Menu.Help";
        map["Menu.Display.WallpaperEditor"] = "Menu.Display";
        map["Media.MediaPlayer.MPOptions"] = "Media.MediaPlayer";
        map["Media.MediaPlayer.MPSongInfo"] = "Media.MediaPlayer";
        map["Media.Device"] = "Media.MediaPlayer";
        map["Media.SIRIUS.SIRIUSOptions"] = "Media.SIRIUS";
        map["Media.SIRIUS.SIRIUSSetAlerts"] = "Media.SIRIUS";
        map["Media.CD.CDOptions"] = "Media.CD";
        map["Media.CD.TrackInfo"] = "Media.CD";
        map["Media.AMFM.AMFMOptions"] = "Media.AMFM";
        if (map[s]) return map[s];
        var parts = String(s).split(".");
        if (parts.length >= 3) return parts.slice(0, parts.length - 1).join(".");
        if (parts.length == 2) return parts[0] == "Menu" ? "Menu" : "Home";
        return "Home";
    }
    static function resolveBack() {
        var cur = Bootstrap.S.currentScreen || "";
        var st = Bootstrap.S.stateStack || [];
        while (st.length && st[st.length - 1] == cur) st.pop();
        var target = st.length ? st[st.length - 1] : "";
        // Explicit detail-screen backs beat the stack: contact and
        // viewed-message Back go to the Phone keypad , and a
        // direct forceState into a sub-screen (WallpaperEditor) must
        // Back to its parent, not a stale stack entry (SoundSettings
        // pile-up audit 2026-12-18). GUI entry stack target equals
        // the mapped parent anyway.
        var mapped = NavShim.parentState(cur);
        if (cur == "Phone.Phonebook.ContactInfo" ||
            cur == "Phone.TextMessaging.ViewMessage" ||
            cur == "Menu.Display.WallpaperEditor" ||
            cur == "Phone.PhoneSettings.PhoneRinger" ||
            cur == "Phone.PhoneSettings.TextNotifications" ||
            cur == "Phone.PhoneSettings.ManagePhonebook" ||
            cur == "Menu.Help.EmergencyAssistSettings")
            target = mapped;
        // Stack target that is a descendant of current (stale) or the
        // bare primary app shell is not a real previous screen.
        else if (!target || target == "Media" || target == "Menu")
            target = NavShim.parentState(cur);
        Bootstrap.log("StateMgr Back from " + cur + " -> " + target +
            " (stack " + st.join(">") + ")");
        return target;
    }

}
