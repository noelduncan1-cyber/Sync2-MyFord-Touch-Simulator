class ShimUtil {
    static function formatDate(fmt) {
        // Win32 date/time pattern (quoted literals), current local time
        if (!fmt) fmt = "M/d/yyyy";
        var d = new Date();
        var months = ["January","February","March","April","May","June","July","August","September","October","November","December"];
        var days = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
        var h = d.getHours(), h12 = h % 12; if (h12 == 0) h12 = 12;
        var pad2 = function(n) { return n < 10 ? "0" + n : "" + n; };
        var out = "", i = 0;
        while (i < fmt.length) {
            var ch = fmt.charAt(i);
            if (ch == "'") {
                var j = fmt.indexOf("'", i + 1);
                if (j == -1) { out += fmt.substr(i + 1); break; }
                out += fmt.substring(i + 1, j); i = j + 1; continue;
            }
            var rest = fmt.substr(i);
            if (rest.indexOf("yyyy") == 0) { out += d.getFullYear(); i += 4; }
            else if (rest.indexOf("MMMM") == 0) { out += months[d.getMonth()]; i += 4; }
            else if (rest.indexOf("dddd") == 0) { out += days[d.getDay()]; i += 4; }
            else if (rest.indexOf("MMM") == 0) { out += months[d.getMonth()].substr(0,3); i += 3; }
            else if (rest.indexOf("ddd") == 0) { out += days[d.getDay()].substr(0,3); i += 3; }
            else if (rest.indexOf("MM") == 0) { out += pad2(d.getMonth()+1); i += 2; }
            else if (rest.indexOf("dd") == 0) { out += pad2(d.getDate()); i += 2; }
            else if (rest.indexOf("HH") == 0) { out += pad2(h); i += 2; }
            else if (rest.indexOf("hh") == 0) { out += pad2(h12); i += 2; }
            else if (rest.indexOf("mm") == 0) { out += pad2(d.getMinutes()); i += 2; }
            else if (rest.indexOf("ss") == 0) { out += pad2(d.getSeconds()); i += 2; }
            else if (rest.indexOf("tt") == 0) { out += h < 12 ? "AM" : "PM"; i += 2; }
            else if (ch == "M") { out += (d.getMonth()+1); i++; }
            else if (ch == "d") { out += d.getDate(); i++; }
            else if (ch == "H") { out += h; i++; }
            else if (ch == "h") { out += h12; i++; }
            else if (ch == "m") { out += d.getMinutes(); i++; }
            else { out += ch; i++; }
        }
        return out;
    }


    static function climateUserdata(c) {
                
                var o = {
                    Front_Left_Temp_Setpt: c.driverTempStr, Front_Rt_Temp_Setpt: c.passTempStr,
                    TempDriverSet: c.driverTempStr, TempCoDriverSet: c.passTempStr,
                    LHS_Temp_Display: c.driverTempStr, RHS_Temp_Display: c.passTempStr,
                    Front_Power_Soft_Btn_State: c.power ? 1 : 0, Front_Power: c.power ? 1 : 0,
                    SystemMode: c.mode, BlowerSpeed: c.fan, Front_Blower_Speed: c.fan,
                    Front_Rear_Blower_Req: c.fan, BlowerSpeedMAX: 7,
                    AC_Sft_Button_State: c.ac ? 1 : 0, Dual_Button_State: c.dual ? 1 : 0,
                    Front_AUTO_Soft_Btn_Stt: c.auto ? 1 : 0, Front_AUTO: c.auto ? 1 : 0,
                    AutoMode: c.auto ? 1 : 0, MonoMode: c.dual ? 0 : 1,
                    Recirc_Soft_Button_State: c.recirc ? 1 : 0, RecircMode: c.recirc ? 1 : 0,
                    Front_Defrost_Soft_Btn_Stt: c.frontDefrost ? 1 : 0,
                    Rear_Defrost_Soft_Bttn_Stt: c.rearDefrost ? 1 : 0,
                    Max_AC_Soft_Button_State: c.maxAc ? 1 : 0, Max_Defrost: c.maxDefrost ? 1 : 0,
                    HtdStrWhl_SftBtt_Stt: c.heatedWheel ? 1 : 0, Heated_Steering_Wheel: c.heatedWheel ? 1 : 0,
                    DrvFrCondSeatSftBtnStt: c.driverSeat, PasFrCondSeatSftBtnStt: c.passSeat,
                    LHS_Heated_Seat: 0, LHS_Cooled_Seat: 0, RHS_Heated_Seat: 0, RHS_Cooled_Seat: 0,
                    TempRangeStart: 60, TempRangeOffset: 30,
                    CC_Bar_Sft_Btn_Pnl_State: c.mode == 1 ? 1 : 0,
                    CC_Bar_Sft_Btn_PnFlr_State: c.mode == 2 ? 1 : 0,
                    CC_Bar_Sft_Btn_Floor_State: c.mode == 3 ? 1 : 0,
                    CC_Bar_Sft_Btn_FlrWs_State: c.mode == 4 ? 1 : 0,
                    AirToPanelMode: c.mode == 1 ? 1 : 0, AirToFloorMode: c.mode == 3 ? 1 : 0,
                    AirToScreenMode: c.mode == 4 ? 1 : 0, DefrostMode: c.frontDefrost ? 1 : 0,
                    PwPck_D_Stat: 7 // VEH_Running_2, matches plugin getter
                };
                o.getLHS_SeatState = function() { return 0; };
                o.getRHS_SeatState = function() { return 0; };
                o.getSmartCornerData = function(type) {
                    return { front_power: o.Front_Power_Soft_Btn_State, drv_temp: o.Front_Left_Temp_Setpt,
                             pass_temp: o.Front_Rt_Temp_Setpt, htd_steering: o.HtdStrWhl_SftBtt_Stt,
                             drv_seat: 0, pass_seat: 0 };
                };
                o.getClimateConsoleData = function(type) {
                    return { front_power: o.Front_Power_Soft_Btn_State, drv_temp: o.Front_Left_Temp_Setpt,
                             pass_temp: o.Front_Rt_Temp_Setpt, blower: o.BlowerSpeed,
                             front_auto: o.Front_AUTO_Soft_Btn_Stt, drv_seat: 0, pass_seat: 0 };
                };
                return o;
                }
    static function seedDM() {
        var d = Bootstrap.S.dm;
        d["System.CurrentLanguage"] = "en-US";
        d["Provisioning.SkipProvisioning"] = 1;
        // CERF ground truth (10-information): no SYNC Services pack, so
        // Info startup app is Alerts (Info.GetStartupApp) and the left
        // menu is Alerts/Calendar/Apps/Where Am I? with no Services row.
        d["Provisioning.SYNCServicesPackInstalled"] = 0;
        // QuickDial slot 1 = Voice Mail (PhoneDataStore DM key
        // "Phone.Voice Mail.<device address>", value
        // "name.number.type" split on '.' by QuickDial.swf). Without
        // it the slot is empty and tapping it shows the "Store quick
        // dial entries..." dialog instead of dialing voicemail.
        d["Phone.Voice Mail.00:11:22:33:44:55"] = "Voice Mail.5550100.1";
        // NON-NAV unit :
        // SyncUtil.IsNavSystemInstalled() = NavAppEnabled==1 &&
        // NavUnlocked==1 && NavInstalled==1 (SyncUtil.as:817). With
        // NavInstalled/NavUnlocked 0 the Home top-right corner is
        // Information (big compass, no street), bottom bezel is
        // Home+Settings only (no i button, ACBezelButtons), and the
        // Nav app / GPS clock rows stay out. Phone + Entertainment
        // are unaffected (separate provisioning).
        d["Provisioning.NavInstalled"] = 0;
        d["ApplicationSettings.NavUnlocked"] = 0;
        d["InboundDiag.NavAppEnabled"] = 1;
        d["InboundDiag.ClimateConfig"] = 0;      // not 1/2 => climate enabled
        d["InboundDiag.ClimateControl"] = 0;     // CGEA 1.2 strategy
        d["InboundDiag.CGEAVersion"] = 0;
        d["InboundDiag.ClimateFrontZones"] = 0;  // dual
        d["InboundDiag.DriverLocation"] = 0;
        d["InboundDiag.HeatedSeatsType"] = 0; // the user config: no heated/cooled seats
        d["InboundDiag.HeatedSWheelAvailable"] = 0;
        d["InboundDiag.MyTempAvailable"] = 0;
        d["InboundDiag.RearClimateAvailable"] = 0;
        d["InboundDiag.SDARSAvailable"] = 1;
        d["InboundDiag.AudioPlayerConfig"] = 1; // CD row present
        d["InboundDiag.BEVAvailable"] = 0;
        d["InboundDiag.PHEVAvailable"] = 0;
        d["InboundDiag.HybridAvailable"] = 0;
        d["InboundDiag.ClockDisplay"] = 0; // 0 = show TIME (GetDefaultClockDisplay)
        d["ApplicationSettings.ButtonBeepEnabled"] = 1;
        d["ApplicationSettings.DayNightLevel"] = 0;
        d["ApplicationSettings.HomeScreen"] = 0;
        d["VehiclePower.CarMode"] = 2;
        d["E911Assist.EmergencyAssistRCMOn"] = 1;
        d["E911Assist.E911Enable"] = 1;
        d["E911Assist.Configured"] = 1;
        d["E911Assist.E911Functional"] = 1;
        d["E911Assist.ReminderSetting"] = 1;
        d["PhoneSettings.Bluetooth"] = 1;
        d["PhoneSettings.Ringtone.00:11:22:33:44:55"] = 4; // RINGER_1 official id
        d["PhoneSettings.LastRingtone.00:11:22:33:44:55"] = 4;
        d["Languages.Count"] = 3;
        d["Languages.0.MUIID"] = 1033;
        d["Languages.1.MUIID"] = 3082;
        d["Languages.2.MUIID"] = 1036;
        // (No override: pack stays 0 per CERF ground truth above.
        // SyncServices screen is decoration-only if forced; see
        // UiFixShim.connectSyncServices + PhoneShim dial guard.)
        d["E911Assist.EmergencyAssistInProcess"] = 0;
        d["VCA.CurrentDialogueName"] = "FS1000_MainMenu";
        d["VCA.CurrentUtteranceID"] = "";
        d["VCA.PTTControl"] = 1;
        d["Display.ForegroundView"] = "";
        d["Vehicle.OutsideAirTempF"] = 72;
        d["Vehicle.OutsideAirTempC"] = 22;
        d["InboundDiag.DateFormat"] = 0;
        d["InboundDiag.MessageCenterHMI"] = 1; // enables MessageCenter dialogs
        d["Nav.SDCardInserted"] = 0; // non-nav: no map SD card
        d["Nav.SDNavLoading"] = 0;
        d["Nav.SDNavRunning"] = 0;
        d["Nav.CurrentCountry"] = "USA"; // HomeConstants.IsNavLocationUSA
        d["Nav.Region"] = "NA";          // NavConst.REGION_NA
        // App registry lists (ACChildApps.LoadSyncAppsFromRegistry):
        // without these, the hard-coded fallback always loads Nav as
        // top-right corner/console. With them, Ford's own non-nav
        // swap (IsNavInstalled==false, index 2) loads InfoApps.1
        // (Info corner) + InfoApps.2 (InfoConsoleObject) instead --
        // that is how a real non-nav unit gets the Information
        // corner. System/Voice lists stay absent (fallback is fine).
        d["CornerApps.AppCount"] = 4;
        d["CornerApps.1"] = "Phone";
        d["CornerApps.2"] = "Nav";      // swapped to InfoApps.1 (non-nav)
        d["CornerApps.3"] = "Media";
        d["CornerApps.4"] = "Climate";
        d["ConsoleObjects.AppCount"] = 4;
        d["ConsoleObjects.1"] = "Phone.PhoneConsoleObject";
        d["ConsoleObjects.2"] = "Nav.NavConsoleObject"; // swapped to InfoApps.2
        d["ConsoleObjects.3"] = "Media.MediaConsoleObject";
        d["ConsoleObjects.4"] = "Climate.ClimateConsoleObject";
        d["InfoApps.1"] = "Info";
        d["InfoApps.2"] = "Info.InfoConsoleObject";
    }

    static function navAppletTick() {
        // NON-NAV unit: no TeleNav applet, never simulate
        // PLUGININITIALIZED / SDNavRunning. Kept as a no-op so the
        // boot interval call site stays valid if nav ever returns.
    }

    static function publishVehicleState() {
        var v = Bootstrap.S.vehicle;
        var dirs = ["N","NE","E","SE","S","SW","W","NW"];
        var idx = Math.round(v.heading / 45) % 8; if (idx < 0) idx += 8;
        // GPS tracking: fields split by ';', [4] is compass direction string
        Bootstrap.publish("GPS.GPSTRACKINGDATA",
            v.lat + ";" + v.lon + ";" + v.speed + ";" + v.heading + ";" + dirs[idx] + ";1");
        Bootstrap.publish("Nav.COMPASSDIRECTION", idx);
        Bootstrap.publish("Nav.GPSSTATUS", 0); // GPS_OK (compass heading still works)
        // NON-NAV: no current-street publish. The Information corner
        // shows the compass only (CERF 01-home); publishing
        // MAPUPDATEDRESPONSE / Nav.CurrentStreetName put
        // "South College St" under the compass and in the top bar.
        delete Bootstrap.S.dm["Nav.CurrentStreetName"];
        Bootstrap.publish("AppConsole.UPDATEOUTSIDETEMPERATURE",
            { Fahrenheit: v.outsideTemp, Celsius: Math.round((v.outsideTemp - 32) * 5 / 9) });
        Bootstrap.S.dm["Vehicle.OutsideAirTempF"] = v.outsideTemp;
        Bootstrap.S.dm["Vehicle.OutsideAirTempC"] = Math.round((v.outsideTemp - 32) * 5 / 9);
        Bootstrap.publish("View.OAT_State", { data: { state: 1 } });
        Bootstrap.publish("Menu.Settings.TEMPERATURESTATUS", 0); // 0 = Fahrenheit display
    }


}
