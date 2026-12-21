// Greyed-row redirects + valet lock (split from UiFixShim:
// MTASC 32K class limit, 2026-12-21).
class GreyShim {
    // the user: same treatment for Settings>System>
    // Install Applications: grey it, tap beeps + Samantha
    // redirects to Information>Apps (the real install path,
    // Info.SyncApps.InstallApps). Info path untouched.
    static function findTextRowClip(mc, depth, visited, label) {
        if (!mc || depth > 9) return null;
        for (var vi = 0; vi < visited.length; vi++)
            if (visited[vi] == mc) return null;
        visited.push(mc);
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string" &&
                    c.text.indexOf(label) >= 0) {
                var row = mc;
                while (row._parent && row._parent._height > 20 &&
                        row._parent._height <= 90 &&
                        row._parent._width >= row._width)
                    row = row._parent;
                return row;
            }
            if (c instanceof MovieClip) {
                var hit = GreyShim.findTextRowClip(c, depth + 1,
                    visited, label);
                if (hit) return hit;
            }
        }
        return null;
    }
    static function greyInstallAppsRow(scr) {
        if (scr != "Menu.Settings.SystemApp") return;
        var sa = Bootstrap.appClip && Bootstrap.appClip.Menu &&
            Bootstrap.appClip.Menu.Settings &&
            Bootstrap.appClip.Menu.Settings.SystemApp;
        if (!sa) return;
        sa._visible = true;
        if (sa.compSyncList) {
            sa.compSyncList._visible = true;
            if (sa.compSyncList._x < -1000) sa.compSyncList._x = 165;
            if (sa.compSyncList._y < -1000) sa.compSyncList._y = 57;
        }
        // SystemApp.swf strings: compInstAppl row,
        // _btnInstallApps, callbackInstall ->
        // Info.SyncApps.InstallApps. Block at callback too.
        var vc = sa.viewClass;
        if (vc && vc.callbackInstall && !vc.__iaCbBlocked) {
            vc.__iaCbBlocked = true;
            vc.callbackInstall = function() {
                Bootstrap.host("installAppsGreyTap");
            };
            Bootstrap.log("SystemApp callbackInstall blocked");
        }
        var rowClip = null;
        var table0 = sa.compSyncList && sa.compSyncList.compTable;
        if (table0 && table0.compInstAppl)
            rowClip = table0.compInstAppl;
        else if (sa.compInstAppl) rowClip = sa.compInstAppl;
        else if (vc && vc.compInstAppl) rowClip = vc.compInstAppl;
        if (!rowClip)
            rowClip = GreyShim.findTextRowClip(sa, 0, [],
                "Install Applications");
        if (!rowClip) {
            if (!Bootstrap.S.__iaFirstSeen)
                Bootstrap.S.__iaFirstSeen = getTimer();
            if (!Bootstrap.S.__iaMissLogged &&
                    getTimer() - Bootstrap.S.__iaFirstSeen > 5000) {
                Bootstrap.S.__iaMissLogged = true;
            }
            return;
        }
        // Block release handlers anywhere on the row clip too.
        if (!rowClip.__iaBlocked) {
            rowClip.__iaBlocked = true;
            if (rowClip.onRelease) rowClip.onRelease = function() {
                Bootstrap.host("installAppsGreyTap");
            };
        }
        rowClip._visible = true;
        UiFixShim.grey911Clip(rowClip, 0, []);
        if (rowClip._alpha > 45) rowClip._alpha = 45;
        try {
            var pt = { x: 0, y: 0 };
            rowClip.localToGlobal(pt);
            var key = Math.round(pt.x) + "," + Math.round(pt.y) +
                "," + Math.round(rowClip._width) + "," +
                Math.round(rowClip._height);
            if (Bootstrap.S.__iaBounds != key) {
                Bootstrap.S.__iaBounds = key;
                Bootstrap.host("installAppsRow", key);
            }
        } catch (e) {}
    }
    // the user: BT audio Options (MPOptions while BT
    // source): Media Player Settings + Device Information
    // greyed, tap = beep only, no TTS (JS bounds intercept +
    // NavShim reject). USB options untouched (un-greyed).
    static function ungreyClip(mc, depth, visited) {
        if (!mc || depth > 8) return;
        for (var vi = 0; vi < visited.length; vi++)
            if (visited[vi] == mc) return;
        visited.push(mc);
        try { if (mc.animateEnabled && mc.displayBtnMC)
            mc.animateEnabled(true); } catch (e) {}
        for (var k in mc) {
            if (k == "_parent" || k == "viewClass") continue;
            var c = mc[k];
            if (!c || typeof c != "object") continue;
            if (typeof c.text == "string") {
                try { c._alpha = 100; } catch (e2) {}
            }
            if (c instanceof MovieClip)
                GreyShim.ungreyClip(c, depth + 1, visited);
        }
    }
    static function greyBtOptionsRows(scr) {
        if (scr != "Media.MediaPlayer.MPOptions") return;
        // Real shape (decompiled MPOptions.as): clip
        // mcListContainer.compMPSettings/compDeviceInfo
        // (bgButtonSettings + txtLabel), viewClass
        // btnMPSettings/btnDeviceInfo SyncButtons whose
        // onRelease -> Menu.Settings.MediaPlayerApp /
        // Media.MediaPlayer.MPOptions.MPDeviceInfo.
        // Round 1 searched by label text (for..in tree walk)
        // and never found the rows live  -- direct paths only, label
        // search kept as last fallback.
        var mp = Bootstrap.appClip && Bootstrap.appClip.Media &&
            Bootstrap.appClip.Media.MediaPlayer;
        var root = (mp && mp.MPOptions) || null;
        var list = root && root.mcListContainer;
        var vc = root && root.viewClass;
        var labels = ["Media Player Settings",
                      "Device Information"];
        var rows = [list && list.compMPSettings,
                    list && list.compDeviceInfo];
        var btns = [vc && vc.btnMPSettings,
                    vc && vc.btnDeviceInfo];
        var bt = MediaUtil.isBtAux();
        var diag = "bt=" + (bt ? 1 : 0) + " root=" +
            (root ? 1 : 0) + " list=" + (list ? 1 : 0) +
            " vc=" + (vc ? 1 : 0) + " rows=" +
            (rows[0] ? 1 : 0) + (rows[1] ? 1 : 0) +
            " btns=" + (btns[0] ? 1 : 0) + (btns[1] ? 1 : 0);
        if (Bootstrap.S.__btOptDiag != diag) {
            Bootstrap.S.__btOptDiag = diag;
            Bootstrap.host("btOptionsDiag", diag);
        }
        for (var i = 0; i < labels.length; i++) {
            var row = rows[i];
            if (!row && root)
                row = GreyShim.findTextRowClip(root, 0, [],
                    labels[i]);
            var btn = btns[i];
            if (!bt) {
                if (row) {
                    GreyShim.ungreyClip(row, 0, []);
                    if (row._alpha < 100) row._alpha = 100;
                    if (row.txtLabel) row.txtLabel._alpha = 100;
                }
                if (btn && btn.__btOptOrig) {
                    btn.onRelease = btn.__btOptOrig;
                    btn.__btOptOrig = null;
                    try { btn.animateEnabled(true); }
                    catch (e0) {}
                    if (btn.hitBtnMC) btn.hitBtnMC.enabled = true;
                }
                continue;
            }
            if (!row && !btn) continue;
            // Block at the SyncButton: replace onRelease
            // (original saved for USB restore). Hit clip
            // stays enabled so the tap registers + beeps.
            if (btn && !btn.__btOptOrig) {
                btn.__btOptOrig = btn.onRelease;
                btn.onRelease = function() {
                    Bootstrap.host("btOptionsGreyTap");
                };
            }
            if (btn) {
                try { btn.animateEnabled(false); } catch (e1) {}
                if (btn.hitBtnMC) btn.hitBtnMC.enabled = true;
            }
            if (!row) continue;
            UiFixShim.grey911Clip(row, 0, []);
            if (row._alpha > 45) row._alpha = 45;
            if (row.txtLabel && row.txtLabel._alpha > 35)
                row.txtLabel._alpha = 35;
            try {
                var pt = { x: 0, y: 0 };
                row.localToGlobal(pt);
                var key = labels[i] + "|" + Math.round(pt.x) +
                    "," + Math.round(pt.y) + "," +
                    Math.round(row._width) + "," +
                    Math.round(row._height);
                var slot = "__btOptBounds" + i;
                if (Bootstrap.S[slot] != key) {
                    Bootstrap.S[slot] = key;
                    Bootstrap.host("btOptionsRow", key);
                    Bootstrap.log("BT options row greyed " + key);
                }
            } catch (e) {}
        }
    }
    // the user: authentic valet lock. While
    // ValetMode.Active, entertainment off (JS) and the PIN
    // screen (Menu.Vehicle.EnableValetMode.ValetModeEnabled,
    // ACConst.strValetModeActive) is forced until the correct
    // PIN deactivates it. NavShim rejects other grants;
    // this tick re-forces the PIN screen if anything (boot
    // restore, back, corner tap) lands elsewhere. Crash
    // EmergencyAssist stays reachable (authentic alert path).
    // Native: active iff ValetPin != 0 (real flow never
    // calls ActivateValetMode; the user escape 2026-12-21).
    static function valetActive() {
        // Debug companion shares persisted state: restored
        // ValetPin must not lock debug scene .
        if (DebugShim.enabled) return false;
        // > 0, not != 0: unset ValetPin is Number(undefined)=NaN,
        // and NaN != 0 locked fresh-state Home into valet/PIN
        // with black center (Mercury screenshot, the user).
        return Number(Bootstrap.S.dm["ValetMode.ValetPin"]) > 0 ||
            Number(Bootstrap.S.dm["ValetMode.Active"]) == 1;
    }
    static function valetLockTick(scr) {
        var active = GreyShim.valetActive();
        if (!active) {
            Bootstrap.S.__valetForced = 0;
            if (Bootstrap.S.__valetHostOn) {
                Bootstrap.S.__valetHostOn = false;
                Bootstrap.host("valet", "off");
            }
            return;
        }
        if (!Bootstrap.S.__valetHostOn) {
            Bootstrap.S.__valetHostOn = true;
            Bootstrap.host("valet", "on");
        }
        if (scr.indexOf("EnableValetMode") >= 0 ||
                scr == "ValetModeEnabled" ||
                scr == "EmergencyAssist") return;
        var now = getTimer();
        if (now - (Bootstrap.S.__valetForced || 0) < 900) return;
        Bootstrap.S.__valetForced = now;
        Bootstrap.log("valet lock: forcing PIN screen from " + scr);
        VoiceShim.forceState(
            "Menu.Vehicle.EnableValetMode.ValetModeEnabled");
    }
}
