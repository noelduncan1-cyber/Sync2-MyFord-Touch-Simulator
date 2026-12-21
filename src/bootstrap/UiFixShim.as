// UI textfield/corner fixes (split out of Bootstrap: 32K limit).
class UiFixShim {
    // Same Ruffle textfield family as the Clock fix below: wordWrap
    // fields whose laid-out width collapsed to ~1 char render only the
    // first letter(s) (Add Device "S/e" for "Search for SYNC", Info
    // Services stray "R"/truncated lines). Walk a bounded subtree and
    // restore a sane width on long-text fields that are far narrower
    // than their text; log each field once as evidence.
    // Stuck highlight: SyncButton pressed frame survives screen
    // change (Phone Ringer row stayed highlighted after Back).
    // Reset any button in PRESSED frame with mouse up to its
    // confirmed final state (AVAILABLE if that is also PRESSED).
    static function resetStuckButtons(mc, depth, visited) {
        if (!mc || depth > 8) return;
        for (var vi = 0; vi < visited.length; vi++) if (visited[vi] == mc) return;
        visited.push(mc);
        var vc = mc.viewClass;
        if (vc && vc.displayBtnMC && !vc.isMouseDown && !vc.isToggle) {
            var cur = "";
            try { cur = vc.currentState; } catch (e) {}
            if (cur == "PRESSED" || cur == "PRESSEDSELECTED") {
                var fin = "AVAILABLE";
                try { if (vc.confirmedFinalState &&
                    vc.confirmedFinalState != "PRESSED") fin = vc.confirmedFinalState; } catch (e2) {}
                try { vc.displayBtnMC.gotoAndStop(fin); } catch (e3) {}
            }
        }
        for (var k in mc) {
            var c = mc[k];
            if (c instanceof MovieClip) UiFixShim.resetStuckButtons(c, depth + 1, visited);
        }
    }
    static function watchVoiceDm() {
        // VoiceControl toggles write DM directly (no plugin
        // Request observed for Interaction/Confirmation);
        // forward DM changes to JS + keep Query* in sync.
        if (!Bootstrap.S.__vcDm) Bootstrap.S.__vcDm = {};
        var vcKeys = [["Profile.VoiceRecognitionInteractionMode","InteractionMode"],
            ["Profile.VoiceRecognitionConfirmationPrompts","ConfirmationPrompts"],
            ["ApplicationSettings.MediaCandidateLists","MediaCandidatesLists"],
            ["ApplicationSettings.PhoneCandidateLists","PhoneCandidatesLists"]];
        for (var vci = 0; vci < vcKeys.length; vci++) {
            var vcVal = Bootstrap.S.dm[vcKeys[vci][0]];
            if (vcVal != undefined && vcVal != Bootstrap.S.__vcDm[vcKeys[vci][1]]) {
                var vcFirst = Bootstrap.S.__vcDm[vcKeys[vci][1]] == undefined;
                Bootstrap.S.__vcDm[vcKeys[vci][1]] = vcVal;
                Bootstrap.S.settings["SettingsPlugin.Request" + vcKeys[vci][1]] = vcVal ? 1 : 0;
                if (!vcFirst) {
                    Bootstrap.log("VoiceControl DM " + vcKeys[vci][1] + "=" + vcVal);
                    Bootstrap.host("setting", vcKeys[vci][1], String(vcVal ? 1 : 0));
                }
            }
        }
    }
    static function setEntOff(off) {
        // OFFICIAL ONLY . Built-in screen: MediaSmartCorner.swf
        // compButtonPower (bgButton + iconButton power glyph),
        // shown by MediaSmartCorner.ShowPowerButton(true) when
        // RAC_ACTIVATION_STATUS_UNAVAILABLE / ACM DTC; tapping it
        // is btnPower -> SetAudioPower -> ON_OFF RADIO_ON.
        // CERF cerf-reference/01-home.jpg: bottom-left quadrant
        // shows exactly that power button, tab label reads
        // "Entertainment" (MediaConsoleObject.SetSourceSecondaryInfo
        // forces ENTERTAINMENT_LABEL Resource.Media.ConsoleObject.146
        // on Home; "Entertainment Off" .141 is non-Home secondary
        // info). No drawn OFF box, no invented label.
        Bootstrap.S.entOff = off;
        var mco = Bootstrap.appClip && Bootstrap.appClip.MediaConsoleObject;
        var tab = mco && mco.compMediaConsoleTabView;
        if (tab) {
            if (tab.compSource) {
                tab.compSource._visible = true;
                tab.compSource._y = 13;
                var et = tab.compSource.txtSourceSecondaryInfo;
                if (et) { et._visible = true; et._x = 3; et._y = 0; et._width = 218; et.wordWrap = false;
                    // Only the OFF state owns this label. Writing
                    // "Entertainment Off" on entOn (off=false) too
                    // clobbered the debug tab's song title on every
                    // Menu viewSet, and DebugShim's __npText cache
                    // then suppressed the rewrite . On
                    // entOn non-Home, leave the field to its owner
                    // (native MediaConsoleObject / DebugShim tick)
                    // and invalidate the debug cache so it reapplies.
                    if (off) et.text = (Bootstrap.S.currentScreen == "Home") ? "Entertainment" : "Entertainment Off";
                    else if (Bootstrap.S.currentScreen == "Home") et.text = "Entertainment";
                    et.__npText = null; et.__npSrc = null; }
            }
            if (tab.compSource_2Icon) tab.compSource_2Icon._visible = false;
            // CERF Home off-state shows no source/power icon in tab.
            if (tab.iconAudioOff) tab.iconAudioOff._visible = false;
            if (tab.mcUSBIcon) tab.mcUSBIcon._visible = !off;
        }
        var home = Bootstrap.appClip && Bootstrap.appClip.Home;
        var med = home && home.MediaSmartCorner;
        if (med) {
            // ShowPowerButton hides every mcScreens entry; mirror
            // that with the official clips only, snapshot/restore.
            var screens = ["mcDeviceMetaScreen","mcDeviceNoMetaScreen",
                "mcRadioScreen","mcHDRadioScreen","mcCDScreen",
                "mcSatRadioScreen","mcPresetPanel"];
            if (off) {
                if (!Bootstrap.S.__entOffApplied) {
                    Bootstrap.S.__entScreens = {};
                    for (var i = 0; i < screens.length; i++)
                        if (med[screens[i]])
                            Bootstrap.S.__entScreens[screens[i]] = med[screens[i]]._visible;
                }
                for (var j = 0; j < screens.length; j++)
                    if (med[screens[j]]) med[screens[j]]._visible = false;
                if (med.compButtonPower) {
                    med.compButtonPower._visible = true;
                    // RAC_ACTIVATION_STATUS_UNAVAILABLE (CERF bright):
                    // ShowPowerButton(true)+btnPower.enabled=true.
                    // Init disables btnPower (DarkenMeBy -178); enabling
                    // real SyncButton restores color. No alpha hack.
                    if (med.viewClass && med.viewClass.btnPower)
                        med.viewClass.btnPower.enabled = true;
                }
                Bootstrap.S.__entOffApplied = true;
            } else {
                if (med.compButtonPower) med.compButtonPower._visible = false;
                if (med.viewClass && med.viewClass.btnPower)
                    med.viewClass.btnPower.enabled = false; // READY state
                if (Bootstrap.S.__entOffApplied && Bootstrap.S.__entScreens) {
                    var any = false;
                    for (var k = 0; k < screens.length; k++) {
                        if (!med[screens[k]]) continue;
                        med[screens[k]]._visible = !!Bootstrap.S.__entScreens[screens[k]];
                        if (med[screens[k]]._visible) any = true;
                    }
                    if (!any && med.mcDeviceNoMetaScreen)
                        med.mcDeviceNoMetaScreen._visible = true;
                }
                Bootstrap.S.__entOffApplied = false;
            }
            // Remove any drawn box from the old unofficial build
            // if a stale clip somehow exists in-session.
            if (med.compPower) med.compPower.removeMovieClip();
        }
        Bootstrap.log("entOff=" + off + " official compButtonPower=" +
            (med && med.compButtonPower ? med.compButtonPower._visible : "missing"));
    }
    // Render-state probe: mask/blend/cache/filters/scrollRect/cxform
    // for a clip (visible+topmost+correct bounds but not rendered).
    static function renderState(mc) {
        if (!mc) return "null";
        var s = mc._name + "[vis=" + mc._visible + " a=" + mc._alpha +
            " d=" + mc.getDepth() + " x=" + Math.round(mc._x) +
            " y=" + Math.round(mc._y) + " sc=" + mc._xscale + "/" +
            mc._yscale + " rot=" + mc._rotation;
        try { s += " blend=" + mc.blendMode; } catch (e) {}
        try { s += " cache=" + mc.cacheAsBitmap; } catch (e) {}
        try { s += " filters=" + (mc.filters ? mc.filters.length : mc.filters); } catch (e) {}
        try { s += " scrollRect=" + mc.scrollRect; } catch (e) {}
        try {
            var ct = mc.transform.colorTransform;
            s += " cx[ra=" + ct.ra + " rb=" + ct.rb + " ga=" + ct.ga +
                " gb=" + ct.gb + " ba=" + ct.ba + " bb=" + ct.bb +
                " aa=" + ct.aa + " ab=" + ct.ab + "]";
        } catch (e) { s += " cxErr=" + e; }
        try { s += " mask=" + (mc.getMask ? mc.getMask() : "noGetMask"); }
        catch (e) { s += " maskErr=" + e; }
        try { s += " _mask=" + mc._mask; } catch (e) {}
        return s + "]";
    }
    static function depthList(mc, label) {
        if (!mc || !mc.getInstanceAtDepth) return;
        var s = "depthList " + label + " " + mc + ":";
        var ranges = [[-16400, -16000], [-100, 6000]];
        for (var r = 0; r < ranges.length; r++)
            for (var d = ranges[r][0]; d <= ranges[r][1]; d++) {
                var inst = mc.getInstanceAtDepth(d);
                if (inst) s += " " + d + ":" + inst._name +
                    (inst._visible ? "" : "(hid)") +
                    "(a=" + inst._alpha + ")";
            }
        Bootstrap.log(s);
    }
    static function probePopups() {
        var a = Bootstrap.appClip;
        if (!a) return;
        var targets = [
            [a.Media && a.Media.compNoDisc, "Media.compNoDisc"],
            [a.compNoDisc, "AppConsole.compNoDisc"],
            [a.Phone && a.Phone.QuickDial &&
                a.Phone.QuickDial.pdA28A_16, "QD.pdA28A_16"],
            [a.Dialog, "AppConsole.Dialog"],
            [a.Media && a.Media.MediaPlayer &&
                a.Media.MediaPlayer.compRepeatPopup, "RepeatPopup(working)"],
            [a.Media && a.Media.compEjectingDisc, "compEjectingDisc"],
            [a.Media && a.Media.compReadingDisc, "compReadingDisc"]
        ];
        for (var i = 0; i < targets.length; i++) {
            var mc = targets[i][0];
            if (!mc) { Bootstrap.log("probe " + targets[i][1] + " MISSING"); continue; }
            var chain = "", c = mc;
            while (c && c != _root) {
                chain += UiFixShim.renderState(c) + " <- ";
                c = c._parent;
            }
            Bootstrap.log("probe " + targets[i][1] + " " + mc + " " + chain + "_root");
            var kids = ["bgSquareRoundCorner", "iconPopup", "txtPopup",
                "invBtnBG", "invisibleButton", "compTypeA1"];
            for (var k = 0; k < kids.length; k++)
                if (mc[kids[k]])
                    Bootstrap.log("probeKid " + targets[i][1] + "." +
                        kids[k] + " " + UiFixShim.renderState(mc[kids[k]]));
            if (mc.compTypeA1 && mc.compTypeA1.bgDialog)
                Bootstrap.log("probeKid " + targets[i][1] +
                    ".compTypeA1.bgDialog " +
                    UiFixShim.renderState(mc.compTypeA1.bgDialog));
            if (mc.compTypeA1 && mc.compTypeA1.txtDialog1)
                Bootstrap.log("probeKid " + targets[i][1] +
                    ".compTypeA1.txtDialog1 " +
                    UiFixShim.renderState(mc.compTypeA1.txtDialog1) +
                    " txt=" + mc.compTypeA1.txtDialog1.text);
        }
        UiFixShim.depthList(_root, "root");
        UiFixShim.depthList(a, "appConsoleClip");
        if (a.Media) UiFixShim.depthList(a.Media, "Media");
        if (a.Phone) UiFixShim.depthList(a.Phone, "Phone");
        if (a.Phone && a.Phone.QuickDial)
            UiFixShim.depthList(a.Phone.QuickDial, "QuickDial");
    }
    // CD no-disc: SINGLE native path. Media row handler ->
    // CDMagazineSlots()==0 -> Media.NoDiscPopup() (official
    // Media.compNoDisc). We no longer overwrite row handlers every
    // tick, and cdPopup host event no longer fires EJECTNODISC
    // (physical-eject path, AppConsole.compNoDisc). Native
    // NoDiscPopup swapDepths+visible+3s renders as-is in Ruffle
    // (2026-12-18: earlier "invisible" shots missed the 3s window;
    // headless element screenshots take ~3s). This watcher only
    // forwards the negative chime once per show.
    static function wireCdNoDisc(scr) {
        var a = Bootstrap.appClip;
        if (!a) return;
        var pops = [];
        if (a.Media && a.Media.compNoDisc)
            pops.push([a.Media.compNoDisc, "Media.compNoDisc"]);
        if (a.compNoDisc) pops.push([a.compNoDisc, "AppConsole.compNoDisc"]);
        for (var i = 0; i < pops.length; i++) {
            var nd = pops[i][0];
            if (nd._visible && !nd.__popupRaised) {
                nd.__popupRaised = true;
                Bootstrap.log("cdNoDisc visible " + pops[i][1] +
                    " txt=" + (nd.txtPopup && nd.txtPopup.text));
                Bootstrap.host("cdNoDisc");
            } else if (!nd._visible) nd.__popupRaised = false;
        }
        // QuickDial A1 dialog (pdA28A_16): chime once per show,
        // same negative jingle as CD no-disc .
        var qd = a.Phone && a.Phone.QuickDial &&
            a.Phone.QuickDial.pdA28A_16;
        if (qd) {
            if (qd._visible && !qd.__popupRaised) {
                qd.__popupRaised = true;
                Bootstrap.log("qdDialog visible (chime)");
                Bootstrap.host("qdChime");
            } else if (!qd._visible) qd.__popupRaised = false;
        }
        // "No playable media" A1 message box . Official boxes:
        // Media.NoPlayableMediaDialog / AUXDeviceDetectedSt(2)
        // "There are no playable media files on <device>." and
        // MediaPlayer.showA1Dialog "No playable media found in
        // <device>" -- both SyncDialog A1 on the app clip's Dialog
        // (compTypeA1.txtDialog1, decompiled SyncDialogBase).
        // Watch both clips, chime once per show via host.
        var nfClips = [];
        if (a.Media && a.Media.Dialog) nfClips.push(a.Media.Dialog);
        if (a.Media && a.Media.MediaPlayer && a.Media.MediaPlayer.Dialog)
            nfClips.push(a.Media.MediaPlayer.Dialog);
        for (var nfi = 0; nfi < nfClips.length; nfi++) {
            var nf = nfClips[nfi];
            var nfTxt = nf.compTypeA1 && nf.compTypeA1.txtDialog1 &&
                        nf.compTypeA1.txtDialog1.text;
            var nfUp = nf._visible && nf.compTypeA1 &&
                       nf.compTypeA1._visible && nfTxt &&
                       String(nfTxt).toLowerCase().indexOf("no playable media") >= 0;
            if (nfUp && !nf.__noFilesRaised) {
                nf.__noFilesRaised = true;
                Bootstrap.log("noFiles dialog visible (chime) txt=" + nfTxt);
                Bootstrap.host("noFilesChime");
            } else if (!nfUp) nf.__noFilesRaised = false;
        }
        UiFixShim.watchSyncServices(scr);
    }
    // SyncServices decoration (investigation §2): no TDI calling
    // number/backend in firmware, service dead. Connect tap runs the
    // official failure path only: "Connecting to SYNC Services..."
    // (Resource.Info.SyncServices.38) -> Connection Error dialog
    // (.30/.31), both official SyncDialog art via
    // AppConsole.DisplayTimeoutDialog. Never dial. (CERF config has
    // no Services pack/row; this wires the screen if it is reached
    // via debug forceState, and PhoneShim.dial guards any TDI dial.)
    static function svcText(key, fallback) {
        try {
            var r = Bootstrap.dmGet(key);
            if (r && r.m_result)
                return String(r.m_result).split("\\n").join("\n");
        } catch (e) {}
        return fallback;
    }
    static function svcDialog(text, ms) {
        var vc = Bootstrap.appClip && Bootstrap.appClip.viewClass;
        if (vc && vc.DisplayTimeoutDialog) {
            vc.DisplayTimeoutDialog(text, ms, 1); // APPTYPE_TOPLEFT
            Bootstrap.log("syncServices dialog: " + text);
        } else Bootstrap.log("syncServices DisplayTimeoutDialog missing");
    }
    static function connectSyncServices() {
        // Never put the services Connection Error box over a phone
        // call .
        if (Bootstrap.S.phone && Bootstrap.S.phone.callState >= 1) {
            Bootstrap.log("syncServices connect suppressed: call active");
            return;
        }
        if (Bootstrap.S.__svcConnecting) return;
        Bootstrap.S.__svcConnecting = true;
        UiFixShim.svcDialog(UiFixShim.svcText(
            "Resource.Info.SyncServices.38",
            "Connecting to SYNC Services..."), 2000);
        setTimeout(function() {
            Bootstrap.S.__svcConnecting = false;
            // Call started during the connect attempt: the error
            // box must not land over it.
            if (Bootstrap.S.phone &&
                Bootstrap.S.phone.callState >= 1) {
                Bootstrap.log("syncServices error suppressed: call active");
                return;
            }
            UiFixShim.svcDialog(UiFixShim.svcText(
                "Resource.Info.SyncServices.30", "Connection Error") +
                "\n" + UiFixShim.svcText(
                "Resource.Info.SyncServices.31",
                "Unable to connect.\nPlease try again later."), 4000);
        }, 2100);
    }
    static function hostPopup(kind) {
        if (kind == "qdDialog") {
            // Duplicate deleted: native QuickDial shows its own
            // official A1 (shows on QuickDial entry, 3s timeout).
            Bootstrap.log("qdDialog duplicate suppressed (native)");
            return;
        }
        // cdPopup: SINGLE native Media.NoDiscPopup() path;
        // EJECTNODISC reserved for physical eject (LoadEject).
        var nd = Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.compNoDisc;
        var mVc = Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.viewClass;
        if (nd && nd._visible)
            Bootstrap.log("cdPopup: native NoDiscPopup already up");
        else if (mVc && mVc.NoDiscPopup) {
            mVc.NoDiscPopup();
            Bootstrap.log("cdPopup: Media.NoDiscPopup() official");
        } else Bootstrap.log("cdPopup: Media.NoDiscPopup missing");
    }
    static function watchSyncServices(scr) {
        // Only wire the Connect button while the SyncServices
        // screen is actually up. The clip exists in the loaded
        // Info app off-screen; wiring it everywhere let a stray
        // release fire the services error over other screens
        // (incl. the phone dialer during a voice call).
        if (scr != "Info.SyncServices") return;
        var info = Bootstrap.appClip && Bootstrap.appClip.Info;
        var svc = info && info.SyncServices;
        if (!svc) return;
        var parents = [svc.mcRouteInactive, svc.mcRouteActive];
        for (var i = 0; i < parents.length; i++) {
            var btn = parents[i] && parents[i].compBtnConnectToServices;
            if (btn && !btn.__svcWired) {
                btn.__svcWired = true;
                btn.onRelease = function() {
                    if (Bootstrap.S.currentScreen != "Info.SyncServices")
                        return;
                    Bootstrap.host("beep");
                    UiFixShim.connectSyncServices();
                };
                if (btn.bgBtn) btn.bgBtn.onRelease = btn.onRelease;
                Bootstrap.log("syncServices connect wired");
            }
        }
    }
    // Stuck highlight investigation (2026-12-18): PhoneSettings
    // Phone Ringer / Text Message row stays grey after Back.
    // Root cause is native: PhoneSettings_Row uses
    // SyncButtonRadio (RadioButtonGroupName, disassembled
    // PhoneSettings.swf); tapped row is SELECTED (meta
    // isSelected=true, btnType=RADIO) and the app reasserts it
    // on every announce. Scrim/frame/onReleaseOutside resets
    // are overwritten within 1s. This is radio selection, not
    // a stuck PRESSED state; no safe targeted fix without
    // fighting native behavior. PRESSED-stuck absent on
    // Settings>System>Back, Menu category jumps, Home paths.
    // Phone console title: native TruncateLabel cuts
    // "My iPhone Connected" to "My iPhone C..." when
    // 911+battery+signal icons show. Restore full label and
    // shrink font to fit left of the icons (Home autofit style).
    static function fixPhoneTitle() {
        // the user: shrunk phone title looks fake. Native
        // size only; native TruncateLabel behavior stands.
        var a = Bootstrap.appClip;
        var tab = a.PhoneConsoleObject && a.PhoneConsoleObject.compPhoneConsoleTabView;
        if (!tab || !tab.txtButtonLabel) return;
        var tf = tab.txtButtonLabel;
        if (tf.__titleFixed && tf.__origSize) {
            var fmt = tf.getTextFormat();
            fmt.size = tf.__origSize;
            tf.setTextFormat(fmt);
            tf.__titleFixed = false;
        }
    }
    // Full visual props of a clip, for park/unpark restore.
    // Native drill-down parks parent clips (visible/alpha/scale/
    // position), so visible-only snapshots restore a parked clip.
    static function clipProps(mc) {
        return { v: mc._visible, x: mc._x, y: mc._y, a: mc._alpha,
                 xs: mc._xscale, ys: mc._yscale };
    }
    static function restoreClipProps(mc, p) {
        if (!mc || !p) return;
        if (typeof p == "boolean") { mc._visible = p; return; }
        if (p.x != undefined) mc._x = p.x;
        if (p.y != undefined) mc._y = p.y;
        if (p.a != undefined) mc._alpha = p.a;
        if (p.xs != undefined) mc._xscale = p.xs;
        if (p.ys != undefined) mc._yscale = p.ys;
        mc._visible = p.v == undefined ? true : p.v;
    }
    // Fully unpark a chosen child clip: visible, opaque, native
    // scale, and back on-screen if native parked it off-stage.
    // A legitimate native offset (on-screen) is preserved.
    static function unparkClip(mc) {
        if (!mc) return;
        mc._visible = true;
        mc._alpha = 100;
        mc._xscale = 100; mc._yscale = 100;
        if (mc._x < -100 || mc._x > 800) mc._x = 0;
        if (mc._y < -100 || mc._y > 480) mc._y = 0;
    }
    static function parkClip(mc) {
        if (mc) mc._visible = false;
    }
    // Generalized childAppArray repair (was PhoneSettings-only).
    // SyncBaseViewOD setters reject childAppArray after
    // _initialized, so a depth-2 parent whose registration was
    // rejected can never drill into its children (PhoneRinger,
    // Menu.Help > EmergencyAssistSettings / 911 Assist). Repair
    // writes the registration fields directly, ONLY when the
    // array is empty/missing -- a parent whose native
    // registration worked is left untouched (audit-logged once).
    // Children verified against firmware inventory
    // (public/data/swfs.json + states.json, Ford): child SWF
    // basename == ChildAppOptions name, folder = vc.appPath
    // (SyncLoader tries appPath+Name.swf, then
    // appPath+Name/Name.swf -- flat PhoneSettings children and
    // folder-nested Menu.Help children both resolve).
    // Audit of other depth-2 parents: Menu.ClockSettings,
    // Phone.BluetoothSetup/PhoneDialer/PhoneHistory/Phonebook/
    // QuickDial, Info.Calendar/Notifications/SyncServices and
    // Media.AVLineIn/Browse have no child-app SWFs/states, so
    // they are not in the table. Demo SWFs (SoundDemo/
    // RevelDemo) and icon SWFs are excluded.
    static function childAppTable() {
        var t = {};
        t["Phone.PhoneSettings"] = ["TextNotifications", "PhoneRinger", "DUNSettings", "ManagePhonebook", "InternetConnection"];
        t["Menu.Help"] = ["EmergencyAssistSettings", "ListOfCommands", "Compass3d", "DriverRestrictions", "SoftwareLicenses", "SystemInformation"];
        t["Menu.Settings"] = ["SystemApp", "VoiceControl", "WirelessInternet", "MediaPlayerApp", "NavigationApp"];
        t["Menu.Display"] = ["WallpaperEditor"];
        t["Menu.Vehicle"] = ["AmbientLighting", "AutoPark", "ChargePortLightRing", "DriverAssistSettings", "EditDoorKeypad", "ElectronicStabilityControl", "EnableValetMode", "MultiContourSeats", "MyKey", "VehicleHealthReport"];
        t["Menu.SoundSettings"] = ["SoundBalanceFade"];
        t["Phone.TextMessaging"] = ["MessageInfo", "PresetMessages", "ViewMessage", "MessageTo"];
        t["Media.MediaPlayer"] = ["MPOptions", "MPSongInfo", "MPAccountInfo", "MPVideoInfo", "MPVideoOptions"];
        t["Media.AMFM"] = ["AMFMOptions"];
        t["Media.CD"] = ["CDOptions", "TrackInfo"];
        t["Media.SIRIUS"] = ["SIRIUSOptions", "SIRIUSSetAlerts", "SIRIUSSubscriptionInfo", "ChangePin"];
        t["Info.SyncApps"] = ["InstallApps"];
        t["Info.SiriusTravelLink"] = ["SubscriptionInfo"];
        return t;
    }
    static function clipForState(scr) {
        var clip = Bootstrap.appClip;
        if (!clip || !scr) return null;
        var parts = String(scr).split(".");
        for (var i = 0; i < parts.length; i++) {
            clip = clip[parts[i]];
            if (!clip) return null;
        }
        return clip;
    }
    static function repairOneChildApp(scr, names) {
        if (!scr || !names || !names.length) return;
        var clip = UiFixShim.clipForState(scr);
        var vc = clip && clip.viewClass;
        if (!vc || vc.__childrenFixed) return;
        var arr = vc._childAppArray;
        Bootstrap.log(scr + " childAppArray audit n=" +
            (arr ? arr.length : arr) + " appState=" + vc._appState +
            " depth=" + vc._appDepth + "/" + vc._childAppDepth +
            " appPath=" + vc.appPath);
        if (arr && arr.length) { vc.__childrenFixed = true; return; }
        try {
            var ca = [];
            for (var i = 0; i < names.length; i++) {
                var o = new _global.ChildAppOptions(names[i]);
                o.folder = vc.appPath; ca.push(o);
            }
            vc._appState = scr;
            vc._appDepth = scr.split(".").length;
            vc._childAppDepth = vc._appDepth + 1;
            vc._childAppArray = ca;
            vc.__childrenFixed = true;
            Bootstrap.log(scr + " childAppArray repaired n=" + ca.length);
        } catch (e) {
            Bootstrap.log(scr + " children repair err " + e);
        }
    }
    // Repair scr itself (if a depth-2 parent) and its parent /
    // depth-2 ancestor (granting Menu.Help.EmergencyAssistSettings
    // must repair Menu.Help before ChangeState drill-down).
    // Called on screen grant (NavShim.requestView) and every
    // tick as backstop (greyLanguages).
    static function repairChildApps(scr) {
        if (!scr) return;
        var table = UiFixShim.childAppTable();
        UiFixShim.repairOneChildApp(scr, table[scr]);
        var parts = String(scr).split(".");
        if (parts.length > 2) {
            var parent = parts.slice(0, parts.length - 1).join(".");
            UiFixShim.repairOneChildApp(parent, table[parent]);
        }
        if (parts.length > 3) {
            var anc = parts.slice(0, 2).join(".");
            UiFixShim.repairOneChildApp(anc, table[anc]);
        }
    }
    // Persisted PhoneSettings clip props, captured while the
    // parent list is showing unparked. Tone-exit restore uses
    // these, not the hide-time snapshot (taken after native
    // drill-down may already have parked the clips).
    static function snapshotPsProps(ps) {
        if (!ps) return;
        if (!Bootstrap.S.__psProps) Bootstrap.S.__psProps = {};
        for (var k in ps) {
            if (k == "OfficialToneChild" || k == "_parent" ||
                k == "viewClass" || k == "PhoneRinger" ||
                k == "TextNotifications") continue;
            var c = ps[k];
            if (c && typeof c._visible == "boolean" && c._visible &&
                    c._alpha > 0 && c._x >= -100 && c._x <= 800 &&
                    c._y >= -100 && c._y <= 480)
                Bootstrap.S.__psProps[k] = UiFixShim.clipProps(c);
        }
    }
    static function fixPhoneSettingsChildren(scr) {
        // Official PhoneRinger/TextNotifications child SWFs never
        // loaded: SyncBaseViewOD setters reject childAppArray
        // after _initialized. Repair registration fields directly
        // with firmware child list; no redrawn picker.
        var ps = Bootstrap.appClip && Bootstrap.appClip.Phone &&
            Bootstrap.appClip.Phone.PhoneSettings;
        var vc = ps && ps.viewClass;
        // the user debug: raw PhoneRinger.swf shows real options;
        // state forcing hides them (parent list stays). Load
        // official child SWF directly, hide parent list.
        var toneName = "";
        if (scr == "Phone.PhoneSettings.PhoneRinger") toneName = "PhoneRinger";
        else if (scr == "Phone.PhoneSettings.TextNotifications") toneName = "TextNotifications";
        // New PhoneSettings instance (reload / brand switch):
        // tone state from the old instance must not suppress
        // loading or restore stale snapshots on the new one.
        if (Bootstrap.S.__tonePs != ps) {
            if (Bootstrap.S.__toneLoaded ||
                    (Bootstrap.S.__toneHidden &&
                     Bootstrap.S.__tonePs != undefined))
                Bootstrap.log("PhoneSettings instance changed -- " +
                    "clearing __toneLoaded/__toneHidden");
            Bootstrap.S.__tonePs = ps;
            Bootstrap.S.__toneLoaded = "";
            Bootstrap.S.__toneHidden = {};
            Bootstrap.S.__toneLoading = "";
            Bootstrap.S.__toneRehideLogged = false;
            Bootstrap.S.__psProps = {};
        }
        if (ps && vc && toneName) {
            // Layering . Two defects in the Stage 1 version:
            // 1. It hid only ps.scSettings. The tone SWF has a
            //    transparent background, so every other direct
            //    PhoneSettings child (list container, labels,
            //    scrollbar, native child clip) stayed visible and
            //    hit-testable under/around it -- the overlay the user
            //    saw. Native drill-down hides ALL of the parent
            //    app's visual elements (SyncBaseViewOD
            //    hideThisAppsVisualElements over thisAppMCArray);
            //    mirror that: snapshot + hide every direct child
            //    except the tone child, re-asserted each tick
            //    (native re-announce re-shows the list), restored
            //    verbatim on exit.
            // 2. It created the tone clip at fixed depth 500 and
            //    swapDepths(500). createEmptyMovieClip at an
            //    occupied depth REPLACES the clip there, so a
            //    native PhoneSettings clip at depth 500 was
            //    destroyed for the session -- after a ringtone
            //    visit the Settings list (incl. the 911 Assist
            //    row) was gone/dead. Use getNextHighestDepth()
            //    like SyncBaseViewOD.queueApp does, never a
            //    fixed depth.
            var tc = ps.OfficialToneChild;
            // Prefer the native child (ps.PhoneRinger created by
            // SyncBaseViewOD drill-down): hide-all used to hide it
            // every tick and substitute an unverified duplicate
            // loadMovie -- failed load = parent hidden + blank
            // page . Native present
            // with a viewClass: show it, skip the duplicate.
            var nativeTone = ps[toneName];
            var useNative = !!(nativeTone && nativeTone.viewClass);
            if (!Bootstrap.S.__toneHidden) Bootstrap.S.__toneHidden = {};
            // Capture persisted props from any still-unparked
            // parent clips before hiding (direct forceState into
            // a tone screen may skip the parent-screen capture).
            UiFixShim.snapshotPsProps(ps);
            var hid = Bootstrap.S.__toneHidden, rehid = false;
            for (var hk in ps) {
                if (hk == "OfficialToneChild" || hk == "_parent" ||
                    hk == "viewClass" || hk == toneName) continue;
                var hc = ps[hk];
                if (!hc || typeof hc._visible != "boolean") continue;
                if (hid[hk] == undefined)
                    hid[hk] = UiFixShim.clipProps(hc);
                if (hc._visible) { hc._visible = false; rehid = true; }
            }
            if (rehid && Bootstrap.S.__toneLoaded == toneName &&
                !Bootstrap.S.__toneRehideLogged) {
                Bootstrap.S.__toneRehideLogged = true;
                Bootstrap.log("tone child: native re-showed " +
                    "PhoneSettings children under " + toneName +
                    " -- re-hidden");
            }
            if (useNative) {
                // Fully unpark chosen clip every tick: native
                // drill-down / previous exit may have left it
                // hidden, transparent, scaled or off-stage.
                UiFixShim.unparkClip(nativeTone);
                UiFixShim.parkClip(ps[toneName == "PhoneRinger" ?
                    "TextNotifications" : "PhoneRinger"]);
                if (tc) tc._visible = false;
                if (Bootstrap.S.__toneLoaded != toneName) {
                    Bootstrap.S.__toneLoaded = toneName;
                    Bootstrap.log("native tone child used " + toneName +
                        " depth=" + nativeTone.getDepth());
                }
            } else if (Bootstrap.S.__toneLoaded != toneName || !tc) {
                // Fallback duplicate load, verified: MovieClipLoader
                // with SyncLoader's two attempts (appPath+Name.swf,
                // then appPath+Name/Name.swf); __toneLoaded set only
                // on success so a failed load retries next tick
                // instead of leaving a blank page all visit.
                Bootstrap.S.__toneRehideLogged = false;
                if (!tc) tc = ps.createEmptyMovieClip(
                    "OfficialToneChild", ps.getNextHighestDepth());
                tc._x = 0; tc._y = 0;
                tc._visible = true;
                if (!Bootstrap.S.__toneLoading) {
                    Bootstrap.S.__toneLoading = toneName;
                    var mcl = new MovieClipLoader();
                    var lis = {};
                    lis.onLoadInit = function(t) {
                        Bootstrap.S.__toneLoading = "";
                        Bootstrap.S.__toneLoaded = toneName;
                        Bootstrap.log("official tone child loaded " +
                            toneName);
                    };
                    lis.onLoadError = function(t, err) {
                        Bootstrap.log("tone load err " + toneName +
                            " " + err + " -- trying folder path");
                        var mcl2 = new MovieClipLoader();
                        var lis2 = {};
                        lis2.onLoadInit = lis.onLoadInit;
                        lis2.onLoadError = function(t2, err2) {
                            Bootstrap.S.__toneLoading = "";
                            Bootstrap.log("tone load err2 " +
                                toneName + " " + err2);
                        };
                        mcl2.addListener(lis2);
                        mcl2.loadClip(vc.appPath + toneName + "/" +
                            toneName + ".swf", tc);
                    };
                    mcl.addListener(lis);
                    mcl.loadClip(vc.appPath + toneName + ".swf", tc);
                }
                var kids = "";
                for (var tk in ps) {
                    var tcc = ps[tk];
                    if (tcc && typeof tcc._visible == "boolean" &&
                        tcc.getDepth)
                        kids += tk + "(d" + tcc.getDepth() + ",vis=" +
                            tcc._visible + ",x=" + Math.round(tcc._x) +
                            ",y=" + Math.round(tcc._y) + ") ";
                }
                Bootstrap.log("official tone child loaded " + toneName +
                    " depth=" + tc.getDepth() + " psChildren: " + kids);
            }
            if (tc && !useNative) {
                UiFixShim.unparkClip(tc);
                UiFixShim.parkClip(ps[toneName == "PhoneRinger" ?
                    "TextNotifications" : "PhoneRinger"]);
            }
        }
        // Left rail split (exact screens, every tick):
        // - Tone screens (Phone.PhoneSettings.PhoneRinger /
        //   .TextNotifications): mcLeftMenu HIDDEN, never raised
        //   -- the tone picker is full-screen, rail over it was
        //   the overlay. Native re-announce may re-show it, so
        //   re-hide each tick; do NOT swapDepths here.
        // - Exact Phone.PhoneSettings: show + raise above ps.
        //   Phone.LoadAppComplete re-raises ps on every announce
        //   and does not call ShowMenu(true) for PhoneSettings,
        //   burying mcLeftMenu under the full-screen settings
        //   clip -- Settings tap dead, 911 row unreachable
        //   . Mirror ShowMenu(true): visible + raised.
        // - Any other screen after a tone visit: restore rail
        //   visibility once (exit), no raise -- native owns
        //   layering there.
        var ph2 = Bootstrap.appClip && Bootstrap.appClip.Phone;
        var rail = ph2 && ph2.mcLeftMenu;
        if (rail && toneName) {
            if (rail._visible) rail._visible = false;
            Bootstrap.S.__railHiddenByTone = true;
        } else if (rail && scr == "Phone.PhoneSettings") {
            if (!rail._visible) rail._visible = true;
            if (ps && rail.getDepth() < ps.getDepth())
                rail.swapDepths(ph2.getNextHighestDepth());
            Bootstrap.S.__railHiddenByTone = false;
        } else if (rail && Bootstrap.S.__railHiddenByTone) {
            rail._visible = true;
            Bootstrap.S.__railHiddenByTone = false;
            Bootstrap.log("mcLeftMenu restored on tone exit scr=" + scr);
        }
        var hidKeys = 0;
        if (Bootstrap.S.__toneHidden)
            for (var hk2 in Bootstrap.S.__toneHidden) hidKeys++;
        if (ps && !toneName &&
                   (Bootstrap.S.__toneLoaded || ps.OfficialToneChild ||
                    hidKeys)) {
            Bootstrap.S.__toneLoaded = "";
            Bootstrap.S.__toneLoading = "";
            Bootstrap.S.__toneRehideLogged = false;
            if (ps.OfficialToneChild) {
                // Destroy duplicate vc so its listeners don't leak
                // per visit.
                try {
                    if (ps.OfficialToneChild.viewClass &&
                        ps.OfficialToneChild.viewClass.destroy)
                        ps.OfficialToneChild.viewClass.destroy();
                } catch (e) {}
                ps.OfficialToneChild.unloadMovie();
                ps.OfficialToneChild.removeMovieClip();
            }
            // Restore the parent list fully (x/y/alpha/scale/
            // visible). Persisted props (captured while the list
            // was showing unparked) win: the hide-time snapshot
            // was taken up to 1s after the grant, AFTER native
            // drill-down parked thisAppMCArray, so its values
            // for list clips are parked -- restoring them
            // verbatim killed the Settings list incl. the 911
            // Assist row. Fallback snapshot gets sanity guards
            // (parked alpha/scale never restored as-is).
            var hid2 = Bootstrap.S.__toneHidden || {};
            var pprops = Bootstrap.S.__psProps || {};
            for (var rk in hid2) {
                if (!ps[rk] || typeof ps[rk]._visible != "boolean")
                    continue;
                if (pprops[rk])
                    UiFixShim.restoreClipProps(ps[rk], pprops[rk]);
                else {
                    UiFixShim.restoreClipProps(ps[rk], hid2[rk]);
                    if (ps[rk]._visible) {
                        if (ps[rk]._alpha == 0) ps[rk]._alpha = 100;
                        if (ps[rk]._xscale == 0) ps[rk]._xscale = 100;
                        if (ps[rk]._yscale == 0) ps[rk]._yscale = 100;
                    }
                }
            }
            if (ps.scSettings) ps.scSettings._visible = true;
            var mcArr = vc && vc.thisAppMCArray;
            if (mcArr)
                for (var mi = 0; mi < mcArr.length; mi++) {
                    var mclip = mcArr[mi];
                    if (!mclip ||
                            typeof mclip._visible != "boolean")
                        continue;
                    if (pprops[mclip._name])
                        UiFixShim.restoreClipProps(mclip,
                            pprops[mclip._name]);
                    else {
                        mclip._visible = true;
                        if (mclip._alpha == 0) mclip._alpha = 100;
                        if (mclip._xscale == 0) mclip._xscale = 100;
                        if (mclip._yscale == 0) mclip._yscale = 100;
                    }
                }
            // Hide/park BOTH tone children on exit (restore above
            // may have unparked the non-chosen one via hid2).
            UiFixShim.parkClip(ps.PhoneRinger);
            UiFixShim.parkClip(ps.TextNotifications);
            Bootstrap.S.__toneHidden = {};
            Bootstrap.log("official tone child unloaded, " +
                "PhoneSettings children restored");
        }
        // Exact parent screen: tone children must never overlay
        // the list, even before any tone visit / after native
        // re-announce re-shows them.
        if (ps && scr == "Phone.PhoneSettings") {
            UiFixShim.parkClip(ps.PhoneRinger);
            UiFixShim.parkClip(ps.TextNotifications);
            // Persisted props while list is showing unparked;
            // tone-exit restore source of truth.
            UiFixShim.snapshotPsProps(ps);
        }
        // Leaving PhoneSettings entirely clears tone state
        // (exit restore above already ran when state existed).
        if (scr.indexOf("Phone.PhoneSettings") != 0 && !toneName) {
            Bootstrap.S.__toneLoaded = "";
            Bootstrap.S.__toneHidden = {};
            Bootstrap.S.__toneLoading = "";
        }
        // thisAppMCArray repair: native drill-down parks these
        // clips; empty array = parent list never hidden (overlay)
        // and never unparked. Populate with the list clips when
        // on the settings screen itself (they're visible then),
        // persisting each clip's props at populate time.
        if (vc && scr == "Phone.PhoneSettings" &&
            (!vc.thisAppMCArray || !vc.thisAppMCArray.length)) {
            var mc = [];
            for (var mk in ps) {
                if (mk == "OfficialToneChild" || mk == "_parent" ||
                    mk == "viewClass" || mk == "PhoneRinger" ||
                    mk == "TextNotifications") continue;
                var mcc = ps[mk];
                if (mcc && typeof mcc._visible == "boolean" &&
                    mcc._visible && mcc.getDepth) {
                    mc.push(mcc);
                    if (!Bootstrap.S.__psProps)
                        Bootstrap.S.__psProps = {};
                    Bootstrap.S.__psProps[mk] =
                        UiFixShim.clipProps(mcc);
                }
            }
            if (mc.length) {
                vc.thisAppMCArray = mc;
                Bootstrap.log("PhoneSettings thisAppMCArray repaired n=" +
                    mc.length + " props persisted");
            }
        }
        // Generalized childAppArray repair (PhoneSettings,
        // Menu.Help, audited depth-2 parents); tick backstop --
        // grant-time call is in NavShim.requestView.
        UiFixShim.repairChildApps(scr);
    }
    // Phone Settings 911 Assist row helpers (greying below;
    // ringtone stays, Settings>Help>911 Assist stays).
    static function clipHas911Text(mc, depth, visited) {
        if (!mc || depth > 6) return false;
        for (var vi = 0; vi < visited.length; vi++)
            if (visited[vi] == mc) return false;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" &&
                    c.text.indexOf("911 Assist") >= 0) return true;
            if (c instanceof MovieClip &&
                    UiFixShim.clipHas911Text(c, depth + 1, visited))
                return true;
        }
        return false;
    }
    static function rowIs911(row) {
        if (!row) return false;
        for (var k in row) {
            var v = row[k];
            if (typeof v == "string" &&
                    (v.indexOf("911 Assist") >= 0 ||
                     v.indexOf("EmergencyAssist") >= 0 ||
                     v.indexOf("911Assist") >= 0)) return true;
        }
        if (row.row_mc)
            return UiFixShim.clipHas911Text(row.row_mc, 0, []);
        return false;
    }
    static function rowLabel(row) {
        var s = "";
        for (var k in row) {
            var v = row[k];
            if (typeof v == "string" && v.length && v.length < 60)
                s += k + "='" + v + "' ";
        }
        return s;
    }
    // the user 2026-12-21 (revised): removal didn't take, so GREY
    // the 911 Assist row in Phone Settings instead (Ford does
    // grey disabled buttons: SyncButton.enabled=false ->
    // animateEnabled darkens label/icon + disabled outline,
    // SyncThemeButtonArt.disabledColor). Tap still answers:
    // AS reports the row bounds to JS, JS intercepts the tap
    // (blocks navigation), plays the negative jingle and
    // Samantha redirects to Settings>Help. Settings>Help>911
    // Assist itself untouched; ringtone row untouched.
    static function grey911Clip(mc, depth, visited) {
        if (!mc || depth > 8) return;
        for (var vi = 0; vi < visited.length; vi++)
            if (visited[vi] == mc) return;
        visited.push(mc);
        // Native SyncButton grey where the button object is
        // reachable: animateEnabled(false) is Ford's own
        // darken-label/icon + disabled-outline path. Keep the
        // hit area enabled so the tap still registers.
        try {
            if (mc.animateEnabled && mc.displayBtnMC) {
                mc.animateEnabled(false);
                if (mc.hitBtnMC) mc.hitBtnMC.enabled = true;
            }
        } catch (e) {}
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string") {
                try { c._alpha = 35; } catch (e2) {}
            }
            if (c instanceof MovieClip)
                UiFixShim.grey911Clip(c, depth + 1, visited);
            else if (c.animateEnabled && c.displayBtnMC) {
                try {
                    c.animateEnabled(false);
                    if (c.hitBtnMC) c.hitBtnMC.enabled = true;
                } catch (e3) {}
            }
        }
    }
    static function report911Bounds(mc) {
        if (!mc) return;
        try {
            var pt = { x: 0, y: 0 };
            mc.localToGlobal(pt);
            var key = Math.round(pt.x) + "," + Math.round(pt.y) +
                "," + Math.round(mc._width) + "," +
                Math.round(mc._height);
            if (Bootstrap.S.__ps911Bounds != key) {
                Bootstrap.S.__ps911Bounds = key;
                Bootstrap.host("phone911Row", key);
                Bootstrap.log("PhoneSettings 911 row greyed, " +
                    "bounds " + key);
            }
        } catch (e) {}
    }
    static function find911RowClip(mc, depth, visited) {
        if (!mc || depth > 8) return null;
        for (var vi = 0; vi < visited.length; vi++)
            if (visited[vi] == mc) return null;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" &&
                    c.text.indexOf("911 Assist") >= 0) {
                // Climb to the row clip: highest ancestor that
                // still looks like one list row.
                var row = mc;
                while (row._parent && row._parent._height > 20 &&
                        row._parent._height <= 90 &&
                        row._parent._width >= row._width)
                    row = row._parent;
                return row;
            }
            if (c instanceof MovieClip) {
                var hit = UiFixShim.find911RowClip(c, depth + 1,
                    visited);
                if (hit) return hit;
            }
        }
        return null;
    }
    static function bounds911Sane(mc) {
        if (!mc) return false;
        try {
            var pt = { x: 0, y: 0 };
            mc.localToGlobal(pt);
            return pt.x >= 0 && pt.x < 800 && pt.y >= 0 &&
                pt.y < 480 && mc._width >= 100 &&
                mc._width <= 800 && mc._height >= 15 &&
                mc._height <= 120;
        } catch (e) { return false; }
    }
    static function greyPhone911Row(scr) {
        if (scr != "Phone.PhoneSettings") return;
        var ps = Bootstrap.appClip && Bootstrap.appClip.Phone &&
            Bootstrap.appClip.Phone.PhoneSettings;
        if (!ps) return;
        var vc = ps.viewClass;
        var rowClip = null;
        // Data rows first (row object + row_mc).
        var holders = [vc, ps.compSyncList, ps.scSettings,
            ps.scSettings && ps.scSettings.compSyncList, ps];
        for (var hi = 0; hi < holders.length && !rowClip; hi++) {
            var h = holders[hi];
            if (!h) continue;
            var arrays = [];
            if (h.rows && h.rows.length != undefined)
                arrays.push(h.rows);
            if (h.dataSource && h.dataSource.rows)
                arrays.push(h.dataSource.rows);
            for (var hk in h) {
                if (hk == "_parent") continue;
                var hv = h[hk];
                if (!hv || typeof hv != "object") continue;
                if (hv.dataSource && hv.dataSource.rows)
                    arrays.push(hv.dataSource.rows);
                else if (hv.rows && hv.rows.length != undefined &&
                        hk != "thisAppMCArray" &&
                        hk != "childAppArray")
                    arrays.push(hv.rows);
            }
            for (var ai = 0; ai < arrays.length && !rowClip; ai++) {
                var arr = arrays[ai];
                if (!Bootstrap.S.__ps911Logged && arr.length) {
                    Bootstrap.S.__ps911Logged = true;
                    var dump = "PhoneSettings rows n=" +
                        arr.length + ": ";
                    for (var ri = 0; ri < arr.length; ri++)
                        dump += "[" + ri + " " +
                            UiFixShim.rowLabel(arr[ri]) + "] ";
                    Bootstrap.log(dump);
                }
                for (var rj = 0; rj < arr.length; rj++) {
                    if (UiFixShim.rowIs911(arr[rj])) {
                        var row = arr[rj];
                        try {
                            if (row.selectedState)
                                row.selectedState = "AVAILABLE";
                            if (row.updateButtonState)
                                row.updateButtonState();
                        } catch (e) {}
                        UiFixShim.grey911Clip(row, 0, []);
                        rowClip = row.row_mc || null;
                        break;
                    }
                }
            }
        }
        // the user round 2: row not greyed live, tap
        // navigated despite Samantha line. Data row_mc can be
        // an offscreen template (grey/bounds landed nowhere
        // visible), so ALWAYS also find+grey the visible
        // clip-tree row and prefer its bounds when sane.
        // Real shape (headless dump 2026-12-21):
        // ps.scSettings.mcSettingsTable.sync_row_NN, label at
        // compRow.txtSettingName.text, nav on compRow.onRelease.
        var table911 = ps.scSettings &&
            ps.scSettings.mcSettingsTable;
        if (table911) {
            for (var tk in table911) {
                var trow = table911[tk];
                if (!trow || !trow.compRow ||
                        !trow.compRow.txtSettingName) continue;
                var ttxt = String(
                    trow.compRow.txtSettingName.text || "");
                if (ttxt.indexOf("911 Assist") < 0) continue;
                rowClip = trow;
                if (!trow.compRow.__ps911Blocked) {
                    trow.compRow.__ps911Blocked = true;
                    trow.compRow.onRelease = function() {
                        Bootstrap.host("phone911GreyTap");
                    };
                    trow.compRow.onPress = function() {};
                    trow.compRow.onReleaseOutside = function() {};
                    Bootstrap.log("PhoneSettings 911 row " +
                        "onRelease blocked (" + tk + ")");
                }
                break;
            }
        }
        var visClip = rowClip ||
            UiFixShim.find911RowClip(ps, 0, []);
        if (visClip && visClip != rowClip) {
            visClip._visible = true;
            UiFixShim.grey911Clip(visClip, 0, []);
            if (visClip._alpha > 45) visClip._alpha = 45;
        }
        if (visClip && UiFixShim.bounds911Sane(visClip))
            rowClip = visClip;
        else if (rowClip && !UiFixShim.bounds911Sane(rowClip) &&
                visClip)
            rowClip = visClip;
        if (!rowClip) {
            if (!Bootstrap.S.__ps911MissLogged) {
                Bootstrap.S.__ps911MissLogged = true;
                Bootstrap.log("PhoneSettings 911 row not found " +
                    "for greying");
            }
            return;
        }
        rowClip._visible = true;
        UiFixShim.grey911Clip(rowClip, 0, []);
        // Belt: whole-row dim like greyLanguages (alpha 35
        // there; 55 here so the row art still reads as a row).
        if (rowClip._alpha > 45) rowClip._alpha = 45;
        UiFixShim.report911Bounds(rowClip);
    }
    static function greyLanguages(scr) {
        UiFixShim.fixPhoneTitle();
        // the user ground truth: highlight only while finger/tap.
        // PhoneSettings_Row persists SELECTED in selectedState;
        // reset at source like SettingsScreen52 callbacks.
        if (!Bootstrap.S.__psRowPatched && _global.PhoneSettings_Row) {
            Bootstrap.S.__psRowPatched = true;
            var proto = _global.PhoneSettings_Row.prototype;
            var orig = proto.getEventFromList;
            proto.getEventFromList = function(eventName, props) {
                if (eventName == "selected" &&
                        UiFixShim.rowIs911(this)) {
                    // Greyed 911 row: no navigation, JS beeps
                    // and Samantha redirects to Settings>Help.
                    Bootstrap.host("phone911GreyTap");
                    this.selectedState = "AVAILABLE";
                    try { this.updateButtonState(); } catch (e) {}
                    return;
                }
                orig.call(this, eventName, props);
                if (eventName == "selected") {
                    this.selectedState = "AVAILABLE";
                    this.updateButtonState();
                }
            };
            Bootstrap.log("PhoneSettings_Row selectedState reset installed");
        }
        UiFixShim.fixPhoneSettingsChildren(scr);
        // the user: 911 Assist row greyed in Phone Settings (only
        // there; Settings>Help>911 Assist untouched), tap
        // beeps + Samantha redirects (JS bounds intercept).
        try { UiFixShim.greyPhone911Row(scr); }
        catch (e911) { Bootstrap.log("greyPhone911Row err " + e911); }
        try { GreyShim.greyInstallAppsRow(scr); }
        catch (eia) { Bootstrap.log("greyInstallAppsRow err " + eia); }
        try { GreyShim.greyBtOptionsRows(scr); }
        catch (ebt) { Bootstrap.log("greyBtOptionsRows err " + ebt); }
        try { GreyShim.valetLockTick(scr); }
        catch (evl) { Bootstrap.log("valetLockTick err " + evl); }
        // Tick backstop for generalized childAppArray repair
        // (grant-time call in NavShim.requestView may run before
        // the parent clip/viewClass exists).
        UiFixShim.repairChildApps(scr);
        if (scr.indexOf("WallpaperEditor") < 0) Bootstrap.S.__wallScr = "";
        if (scr.indexOf("Phone.Phonebook") == 0 && Bootstrap.appClip.Phone) {
            var pb = Bootstrap.appClip.Phone.Phonebook || Bootstrap.appClip.Phone;
            var comps = ["compAtoF","compGtoL","compMtoS","compTtoZ","compOther","btnSaveAsQD","compQuickDial"];
            for (var ci = 0; ci < comps.length; ci++) {
                var comp = (pb.scContacts && pb.scContacts.mcPhBookBtnbar && pb.scContacts.mcPhBookBtnbar[comps[ci]]) ||
                    (pb.scContacts && pb.scContacts[comps[ci]]) ||
                    (pb.scContactInfo && pb.scContactInfo[comps[ci]]) || pb[comps[ci]];
                if (!comp) continue;
                UiFixShim.fixCompText(comp, 0, 130);
                // Other tab: PhoneBook.swf disables it via
                // PhonebookIsRangeAvailable('*','*') when no non-A-Z
                // contacts, but Ruffle doesn't dim the label. Grey it
                // like the language buttons; restore if an Other
                // contact appears (addcontact).
                if (comps[ci] == "compOther") {
                    var cs = PhoneShim.phoneData().contacts, hasOther = false;
                    for (var oi = 0; oi < cs.length; oi++) {
                        var c0 = cs[oi].name.charAt(0).toUpperCase();
                        if (c0 < "A" || c0 > "Z") hasOther = true;
                    }
                    comp._alpha = hasOther ? 100 : 35;
                }
            }
        }
        if (scr.indexOf("Info") == 0 && Bootstrap.appClip.Info) {
            UiFixShim.fixInfoText();
        }
        if (scr.indexOf("WallpaperEditor") >= 0 && Bootstrap.appClip.Menu)
            UiFixShim.fixWallpaper(scr);
        // the user: stay English, grey out other languages.
        if (scr == "Menu.Settings.SystemApp" && Bootstrap.appClip.Menu) {
            var lang = Bootstrap.appClip.Menu.Settings.SystemApp
                .compSyncList.compTable.compLang;
            if (lang) {
                if (lang.btnLeft && lang.btnLeft.txtLabel)
                    lang.btnLeft.txtLabel.text = "English (US)";
                var grey = [lang.btnCenter0, lang.btnRight];
                var names = ["Espa\u00F1ol", "Fran\u00E7ais"];
                for (var gi = 0; gi < 2; gi++) {
                    if (!grey[gi]) continue;
                    grey[gi]._alpha = 35;
                    grey[gi].enabled = false;
                    grey[gi].onRelease = null;
                    grey[gi].onPress = null;
                    if (grey[gi].txtLabel) grey[gi].txtLabel.text = names[gi];
                }
            }
        }
    }
    // Info Services (CERF has no Services row; host shows it with a
    // connected phone): mcRouteInactive lines render collapsed in
    // Ruffle ("R" for the Turn-by-Turn line) despite _width=385.
    // Direct paths only (tree walk finds nothing in Ruffle):
    // wordWrap off + reassign text forces relayout, once per field.
    // Where Am I? wraps "Where Am / I?" in CERF
    // (10-information.jpg) inside its 152px button; restore wrap.
    static function fixInfoText() {
        var info = Bootstrap.appClip.Info;
        var ri = info.SyncServices && info.SyncServices.mcRouteInactive;
        if (ri) {
            var names = ["txtHeading1","txtHeading2","txtTrafficReport",
                "txtTBT","txtPersonalized","txtLabelSyncmyride"];
            for (var i = 0; i < names.length; i++) {
                var f = ri[names[i]];
                if (!f || f.__infoFixed) continue;
                f.__infoFixed = true;
                f.wordWrap = false; f.multiline = false; f.autoSize = "none";
                if (f._width < 425) f._width = 425;
                var t = f.text; f.text = ""; f.text = t;
                Bootstrap.log("fixInfo " + names[i] + " w=" + f._width +
                    " textWidth=" + f.textWidth + " '" + t.substr(0, 40) + "'");
            }
        }
        var wai = info.compWhereAmI && info.compWhereAmI.txtLabel;
        if (wai && !wai.__infoFixed) {
            wai.__infoFixed = true;
            wai.wordWrap = true; wai.multiline = true; wai.autoSize = "none";
            wai._width = 108; wai._height = 52; wai._y = 2;
            var wt = wai.text; wai.text = ""; wai.text = wt;
            Bootstrap.log("fixInfo WhereAmI wrap w=" + wai._width +
                " textWidth=" + wai.textWidth);
        }
        var svc = info.compSyncServices && info.compSyncServices.txtLabel;
        if (svc && svc._width > 120) svc._width = 110;
        // Alerts empty list: CERF dims View/Delete/Delete All.
        var notif = info.Notifications;
        if (notif) {
            var btns = ["compView", "compDelete", "compDeleteAll"];
            for (var bi = 0; bi < btns.length; bi++) {
                var bc = notif[btns[bi]];
                if (bc && bc.txtLabel) bc.txtLabel._alpha = 40;
                if (bc) bc.enabled = false;
            }
        }
    }
    // Wallpaper Editor: CERF initial Save is dim/disabled until a
    // photo is selected (18-display-wallpaper-editor.jpg vs 18c
    // Logo selected Save bright). Native _testRowIfDefault_
    // enableSaveAs exists but txtSaveAs never dims in Ruffle.
    static function fixWallpaper(scr) {
        var we = Bootstrap.appClip.Menu.Display.WallpaperEditor;
        var main = we && we.mcMain;
        if (!main || !main.txtSaveAs) return;
        if (Bootstrap.S.__wallScr != scr) {
            Bootstrap.S.__wallScr = scr;
            Bootstrap.S.__wallDim = true;
            Bootstrap.S.__wallLogged = false;
        }
        var sel = false, states = "";
        var list = main.mcListContainer;
        if (list) for (var k in list) {
            var row = list[k];
            if (!row || !row._visible || row._x < -100) continue;
            var vc = row.viewClass;
            var st = "";
            try { st = vc ? vc.currentState : ""; } catch (e) {}
            var rb = row.rowButton;
            states += k + ":vc=" + st + ",rbfr=" +
                (rb ? rb._currentframe + "/" + rb._totalframes : "-") + " ";
            if (st == "SELECTED" || st == "PRESSEDSELECTED") sel = true;
        }
        if (!Bootstrap.S.__wallLogged) {
            Bootstrap.S.__wallLogged = true;
            Bootstrap.log("wallpaper rows " + states +
                "btnSaveAs fr=" + main.btnSaveAs._currentframe +
                " enabled=" + main.btnSaveAs.enabled);
        }
        // Native enables btnSaveAs on selection (enabled=false at
        // entry verified); only the label dim is missing in Ruffle.
        if (sel || main.btnSaveAs.enabled) Bootstrap.S.__wallDim = false;
        main.txtSaveAs._alpha = Bootstrap.S.__wallDim ? 35 : 100;
    }
    static function fixCompText(mc, depth, w) {
        if (!mc || depth > 6) return;
        for (var ck in mc) {
            if (ck == "_parent" || ck == "viewClass") continue;
            var cf = mc[ck];
            if (!cf || typeof cf != "object") continue;
            if (typeof cf.text == "string" && cf.text.length > 1) {
                cf.wordWrap = false; cf.multiline = false; cf.autoSize = "none";
                if (cf._width < w) cf._width = w;
                var ct = cf.text; cf.text = ""; cf.text = ct;
            } else UiFixShim.fixCompText(cf, depth + 1, w);
        }
    }
    static function fixSiriusAlert(scr) {
        if (scr.indexOf("SIRIUS") >= 0 && Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.SIRIUS &&
            Bootstrap.appClip.Media.SIRIUS.compTagAlert) {
            var ot = Bootstrap.appClip.Media.SIRIUS.compReplayWidget && Bootstrap.appClip.Media.SIRIUS.compReplayWidget.txtOffsetTimeFromLive;
            if (ot && !ot.__fixed) { ot.__fixed = true;
                ot.wordWrap = false; ot.multiline = false;
                ot.autoSize = "none"; if (ot._width < 70) ot._width = 70;
                var ott = ot.text; ot.text = ""; ot.text = ott;
            }
            // ALERT button: native btnTagAlert.onRelease ->
            // SetTagAlert -> RequestStateChange(SetAlerts) never
            // fires in Ruffle (no beep on tap); wire directly.
            var ta = Bootstrap.appClip.Media.SIRIUS.compTagAlert;
            ta.onRelease = function() {
                Bootstrap.host("beep");
                VoiceShim.forceState("Media.SIRIUS.SIRIUSSetAlerts");
            };
            if (ta.bgButtonTagAlert) ta.bgButtonTagAlert.onRelease = ta.onRelease;
            var at = Bootstrap.appClip.Media.SIRIUS.compTagAlert.txtAlert;
            if (at && at.text == "ALERT" && !at.__fixed) { at.__fixed = true;
                at.wordWrap = false; at.multiline = false;
                at.autoSize = "none"; at._width = 80;
                var att = at.text; at.text = ""; at.text = att;
            }
        }
    }
    static function dumpAll() {
        var a = Bootstrap.appClip;
        UiFixShim.dumpClips(a.MediaConsoleObject, 0, "MCO");
        UiFixShim.dumpClips(a.Home, 0, "Home");
        UiFixShim.dumpClips(a.Phone, 0, "Phone");
        UiFixShim.dumpClips(a.Info, 0, "Info");
        UiFixShim.dumpClips(a.Menu, 0, "Menu");
        UiFixShim.dumpClips(a.Climate, 0, "Climate");
        UiFixShim.dumpClips(a.Media, 0, "Media");
        UiFixShim.dumpClips(a.PhoneConsoleObject, 0, "PCO");
        UiFixShim.dumpClips(a.InfoConsoleObject, 0, "ICO");
        Bootstrap.log("console paths PCO=" + (a.PhoneConsoleObject != undefined) +
            " Phone.PCO=" + (a.Phone && a.Phone.PhoneConsoleObject != undefined) +
            " mcConsole=" + (a.mcConsoleObjects != undefined) +
            " ICO=" + (a.InfoConsoleObject != undefined) +
            " MCO=" + (a.MediaConsoleObject != undefined));
        if (a.mcConsoleObjects) UiFixShim.dumpClips(a.mcConsoleObjects, 0, "Consoles");
    }
    static function dumpClips(mc, depth, path) {
        if (!mc || depth > 7) return;
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (c instanceof MovieClip) {
                Bootstrap.log("dump " + path + "/" + k + " vis=" + c._visible +
                    " x=" + Math.round(c._x) + " y=" + Math.round(c._y) +
                    " w=" + Math.round(c._width) + " h=" + Math.round(c._height) +
                    " fr=" + c._currentframe + "/" + c._totalframes +
                    " alpha=" + c._alpha);
                UiFixShim.dumpClips(c, depth + 1, path + "/" + k);
            } else if (c && typeof c.text == "string" && c.text.length) {
                Bootstrap.log("dumpTF " + path + "/" + k + " text='" +
                    c.text.substr(0, 40) + "' x=" + Math.round(c._x) +
                    " y=" + Math.round(c._y) + " w=" + Math.round(c._width));
            }
        }
    }
    static function debugClips(mc, depth, path) {
        if (!mc || depth > 6) return;
        for (var k in mc) {
            var c = mc[k];
            if (c instanceof MovieClip) {
                if (k.indexOf("Phone") >= 0 || k.indexOf("Ringer") >= 0 ||
                    k.indexOf("Text") >= 0 || k.indexOf("Emergency") >= 0 ||
                    k.indexOf("Help") >= 0 || k.indexOf("Settings") >= 0)
                    Bootstrap.log("clip " + path + "/" + k + " vis=" + c._visible +
                        " x=" + c._x + " y=" + c._y + " w=" + c._width + " h=" + c._height +
                        " frame=" + c._currentframe + "/" + c._totalframes);
                UiFixShim.debugClips(c, depth + 1, path + "/" + k);
            }
        }
    }
    // Long song title shrink : the Home-entry
    // fixTextFields pass missed track changes while already on
    // Home (next / resume after the safety line), so the new long
    // title stayed full-size and cut off. Re-run autofit-only for
    // a few ticks after the current-track signature changes (SWF
    // text can land a tick after the queue moves).
    static function homeAutofitTick() {
        var ct = Bootstrap.curTrack();
        var sig = ct ? (ct.title + "|" + ct.artist) : "";
        if (sig != Bootstrap.S.__autofitSig) {
            Bootstrap.S.__autofitSig = sig;
            Bootstrap.S.__autofitTicks = 3;
        }
        if (Bootstrap.S.__autofitTicks > 0) {
            Bootstrap.S.__autofitTicks--;
            if (Bootstrap.appClip.Home)
                UiFixShim.fixTextFields(Bootstrap.appClip.Home, 0, [], 300, true, true);
            if (Bootstrap.appClip.MediaConsoleObject)
                UiFixShim.fixTextFields(Bootstrap.appClip.MediaConsoleObject, 0, [], 300, true, true);
        }
    }
    // Home climate corner temp wrap : after a
    // while / on temp change the bottom-right temps render "7"
    // over "1" instead of "71°". Same Ruffle textfield family as
    // the Clock fix: authored ClimateSmartCorner.swf fields are
    // wordWrap=false, multiline=true, txtLeftTemp/txtRightTemp
    // 125px/38pt, txtLeftTempCentered/txtRightTempCentered
    // 150px/50pt (DefineEditText bounds), so a one-char-wide
    // relayout is Ruffle, not Ford. Every tick: force
    // wordWrap/multiline off + autoSize none, restore authored
    // width if it shrank, and reassign htmlText when the temp
    // text changed or layout collapsed (textWidth ~1 char) to
    // force relayout. ClimateConsoleObject tab temps (56px/20pt
    // authored) get the same guard. Metrics logged once/field.
    static function fixClimateTemps() {
        // Repro (headless 2026-12-21): temp changed while NOT on
        // Home wraps on return, persistent, same-value re-set does
        // not heal. So also force relayout on every Home entry.
        var scr = Bootstrap.S.currentScreen || "";
        var enteredHome = scr == "Home" && Bootstrap.S.__climScr != "Home";
        Bootstrap.S.__climScr = scr;
        var home = Bootstrap.appClip && Bootstrap.appClip.Home;
        var sc = home && home.ClimateSmartCorner;
        var cco = Bootstrap.appClip && Bootstrap.appClip.ClimateConsoleObject;
        var tab = cco && cco.compClimateTabView;
        var fields = [
            [sc && sc.txtLeftTemp, 125, "txtLeftTemp"],
            [sc && sc.txtRightTemp, 125, "txtRightTemp"],
            [sc && sc.txtLeftTempCentered, 150, "txtLeftTempCentered"],
            [sc && sc.txtRightTempCentered, 150, "txtRightTempCentered"],
            [tab && tab.txtDriverDynamicTemp, 56, "txtDriverDynamicTemp"],
            [tab && tab.txtPassengerDynamicTemp, 56, "txtPassengerDynamicTemp"]
        ];
        for (var i = 0; i < fields.length; i++) {
            var f = fields[i][0], authored = fields[i][1], name = fields[i][2];
            if (!f || typeof f.text != "string") continue;
            if (!f.__climLogged) {
                f.__climLogged = true;
                Bootstrap.log("climTemp " + name + " text='" + f.text +
                    "' _width=" + f._width + " _height=" + f._height +
                    " textWidth=" + f.textWidth + " wordWrap=" + f.wordWrap +
                    " multiline=" + f.multiline + " autoSize=" + f.autoSize +
                    " _xscale=" + f._xscale);
            }
            var collapsed = f.text.length > 1 && f.textWidth > 0 &&
                f.textWidth < authored / 4;
            var changed = f.__climText != f.text;
            f.wordWrap = false;
            f.multiline = false;
            f.autoSize = "none";
            if (f._width < authored * 0.9) f._width = authored;
            if (changed || collapsed || enteredHome) {
                f.__climText = f.text;
                var ht = f.htmlText;
                f.htmlText = "";
                f.htmlText = ht;
                if (collapsed) Bootstrap.log("climTemp relayout " + name +
                    " text='" + f.text + "' textWidth=" + f.textWidth +
                    " _width=" + f._width);
            }
        }
    }
    static function fixTextFields(mc, depth, visited, width, autofit, autofitOnly) {
        if (!mc || depth > 14) return;
        for (var vi = 0; vi < visited.length; vi++) if (visited[vi] == mc) return;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" && c.textWidth != undefined && c._width != undefined) {
                if (!autofitOnly && c.text.indexOf("Audio") >= 0 &&
                    c.text.indexOf("Volume") >= 0 && !c.__volShrunk) {
                    // the user: just make "Audio Volume" a little smaller.
                    c.__volShrunk = true;
                    var vf = c.getTextFormat();
                    if (vf && vf.size) { vf.size = Math.max(10, vf.size - 4); c.setTextFormat(vf); }
                }
                if (!autofitOnly && c.text == "Where Am I?") {
                    // CERF wraps "Where Am / I?" in the button.
                    c.wordWrap = true;
                    c.multiline = true;
                    c.autoSize = "none";
                    c._width = 108;
                }
                if (!autofitOnly && (c.text == "Quick Dial" || c.text == "Other" ||
                    c.text == "A-F" || c.text == "G-L" ||
                    c.text == "M-S" || c.text == "T-Z")) {
                    // Phonebook alpha tabs + ContactInfo Quick Dial
                    // wrap vertically in Ruffle (A / O. / Quic.).
                    c.wordWrap = false; c.multiline = false;
                    c.autoSize = "none";
                    if (c._width < 120) c._width = 120;
                    var qt = c.text; c.text = ""; c.text = qt;
                }
                if (c.text.length > 3) {
                    var key = k + ":" + c.text;
                    if (!Bootstrap.S.__tfLogged) Bootstrap.S.__tfLogged = {};
                    if (!autofitOnly && !Bootstrap.S.__tfLogged[key]) {
                        Bootstrap.S.__tfLogged[key] = true;
                        Bootstrap.log("fixTF " + k + " text='" + c.text.substr(0, 48) +
                            "' _width=" + c._width + " textWidth=" + c.textWidth +
                            " wordWrap=" + c.wordWrap + " autoSize=" + c.autoSize +
                            " multiline=" + c.multiline);
                    }
                    if (!autofitOnly && c._width < 90 && c.textWidth > c._width) {
                        c.autoSize = "none";
                        c._width = width;
                    }
                    // Collapsed layout: field is wide (482) but
                    // textWidth is one char (14) and it renders
                    // "S/e" for "Search for SYNC". Same cure as the
                    // Clock labels: wordWrap off + reassign text to
                    // force Ruffle to relayout.
                    // Home long-title auto-fit . Re-runs on track
                    // change while already on Home (Bootstrap tick
                    // signature), not only on Home entry. Native
                    // size is remembered and restored before
                    // measuring, so a short title after a long one
                    // returns to full size instead of staying shrunk
                    // (the old shrink was one-way and entry-only).
                    if (autofit && c.text.indexOf("\n") < 0 && c._width > 200) {
                        var fmt = c.getTextFormat();
                        if (fmt && fmt.size) {
                            if (!c.__autofitOrig) c.__autofitOrig = fmt.size;
                            if (fmt.size != c.__autofitOrig) {
                                fmt.size = c.__autofitOrig;
                                c.setTextFormat(fmt);
                                fmt = c.getTextFormat();
                            }
                            if (c.textWidth > c._width) {
                                var ns = Math.max(10, Math.floor(
                                    c.__autofitOrig * c._width / c.textWidth));
                                if (ns < c.__autofitOrig) {
                                    fmt.size = ns;
                                    c.setTextFormat(fmt);
                                    Bootstrap.log("autofit " + k + " '" +
                                        c.text.substr(0, 40) + "' size " +
                                        c.__autofitOrig + "->" + ns);
                                }
                            }
                        }
                    }
                    if (!autofitOnly && c.wordWrap &&
                        c.text.indexOf("\n") < 0 &&
                        c.textWidth < c._width / 4) {
                        c.wordWrap = false;
                        c.multiline = false;
                        c.autoSize = "none";
                        var t = c.text; c.text = ""; c.text = t;
                    }
                }
            } else {
                UiFixShim.fixTextFields(c, depth + 1, visited, width, autofit, autofitOnly);
            }
        }
    }

    // Home top-right corner: "Information" normally; during a 911
    // call it must read "911 Assist" and tap through to the emergency
    // screen, reverting when the call ends (crashActive tracks
    // View.CrashModeNotification / crashIcon). The corner label lives
    // in the AppConsole status-bar clip; find it by its text.
    static function probeText(mc, depth, visited, path) {
        if (!mc || depth > 6) return;
        for (var vi = 0; vi < visited.length; vi++) if (visited[vi] == mc) return;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" && c.text.length > 2)
                Bootstrap.log("probeText " + path + "." + k + "='" + c.text.substr(0, 40) + "'");
            else UiFixShim.probeText(c, depth + 1, visited, path + "." + k);
        }
    }
    static function applyCorner(mc, depth, visited, path) {
        if (!mc || depth > 7) return;
        for (var vi = 0; vi < visited.length; vi++) if (visited[vi] == mc) return;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            if (depth == 0 && (k == "Media" || k == "Phone" || k == "Info" ||
                k == "Menu" || k == "Climate" || k == "EmergencyAssist")) continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" && c.textWidth != undefined &&
                (c.text == "Information" || c.text == "911 Assist")) {
                Bootstrap.S.__cornerField = c;
                Bootstrap.S.__cornerParent = mc;
                if (!Bootstrap.S.__cornerLogged) {
                    Bootstrap.S.__cornerLogged = true;
                    Bootstrap.log("corner label at " + path + "." + k +
                        " parentOnRelease=" + (mc.onRelease != undefined) +
                        " grandparentOnRelease=" + (mc._parent && mc._parent.onRelease != undefined));
                }
                var want = Bootstrap.S.crashActive ? "911 Assist" : "Information";
                if (c.text != want) c.text = want;
                if (Bootstrap.S.crashActive) {
                    if (!Bootstrap.S.__cornerSwapped) {
                        Bootstrap.S.__cornerSwapped = true;
                        Bootstrap.S.__cornerClip = mc;
                        Bootstrap.S.__cornerOrig = mc.onRelease;
                        mc.onRelease = function() {
                            Bootstrap.host("beep");
                            VoiceShim.forceState("EmergencyAssist");
                        };
                    }
                } else if (Bootstrap.S.__cornerSwapped && Bootstrap.S.__cornerClip == mc) {
                    Bootstrap.S.__cornerSwapped = false;
                    mc.onRelease = Bootstrap.S.__cornerOrig;
                }
            } else if (depth < 7) {
                UiFixShim.applyCorner(c, depth + 1, visited, path + "." + k);
            }
        }
    }

}
