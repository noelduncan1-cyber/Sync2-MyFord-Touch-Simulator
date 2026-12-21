// Climate fake backend (split out of Bootstrap: 32K class limit).
// Front buttons arrive via Frt_System_Button_Stat codes
// (Plugins.ClimatePluginConst DN_*); state goes back as
// Climate.* publishes that Climate/ClimateConsoleObject listen to.
class ClimateShim {
    static var lastPub = {};
    static function publish() {
        var c = Bootstrap.S.climate;
        // Ordered, change-only. SYSTEMMODE is power (0/1), not airflow
        // mode 1-4 (airflow lives in AIRTO*/CCBAR* below). Duplicate
        // temp channels (TEMPDRIVERSET/DISPUPDATETEMP*) dropped: both
        // temp pairs showing on Home was the glitch.
        var pairs = [
            ["Climate.FRONTPOWERSOFTBTNSTATE", c.power ? 1 : 0],
            ["Climate.SYSTEMMODE", c.power ? 1 : 0],
            ["Climate.FRONTLEFTTEMPSETPT", c.driverTempStr],
            ["Climate.FRONTRTTEMPSETPT", c.passTempStr],
            ["Climate.BLOWERSPEED", c.fan],
            ["Climate.FRONTREARBLOWERREQ", c.fan],
            ["Climate.BLOWERSPEEDMAX", 7],
            ["Climate.TEMPRANGESTART", 60],
            ["Climate.TEMPRANGEOFFSET", 30],
            ["Climate.FRONTAUTO", c.auto ? 1 : 0],
            ["Climate.FRONTAUTOBUTTONSTATE", c.auto ? 1 : 0],
            ["Climate.DISPUPDATEDEFROST", c.frontDefrost ? 1 : 0],
            ["Climate.DISPUPDATEMAXAC", c.maxAc ? 1 : 0],
            ["Climate.AUTOMODE", c.auto ? 1 : 0],
            ["Climate.ACSFTBUTTONSTATE", c.ac ? 1 : 0],
            ["Climate.DUALBUTTONSTATE", c.dual ? 1 : 0],
            ["Climate.FRONTDEFROSTSOFTBTNSTATE", c.frontDefrost ? 1 : 0],
            ["Climate.REARDEFROSTSOFTBTTNSTT", c.rearDefrost ? 1 : 0],
            ["Climate.MAXACSOFTBUTTONSTATE", c.maxAc ? 1 : 0],
            ["Climate.MAXDEFROSTSOFTBTTNSTT", c.maxDefrost ? 1 : 0],
            ["Climate.RECIRCSOFTBTTNSTATE", c.recirc ? 1 : 0],
            ["Climate.RECIRCMODE", c.recirc ? 1 : 0],
            ["Climate.HTDSTRWHLSFTBTTSTT", c.heatedWheel ? 1 : 0],
            ["Climate.DRVFRCONDSEATSFTBTNSTT", c.driverSeat],
            ["Climate.PASFRCONDSEATSFTBTNSTT", c.passSeat],
            ["Climate.AIRTOPANELMODE", c.mode == 1 ? 1 : 0],
            ["Climate.AIRTOFLOORMODE", c.mode == 3 ? 1 : 0],
            ["Climate.AIRTOSCREENMODE", c.mode == 4 ? 1 : 0],
            ["Climate.CCBARSFTBTNPNLSTATE", c.mode == 1 ? 1 : 0],
            ["Climate.CCBARSFTBTNPNFLRSTATE", c.mode == 2 ? 1 : 0],
            ["Climate.CCBARSFTBTNFLOORSTATE", c.mode == 3 ? 1 : 0],
            ["Climate.CCBARSFTBTNFLRWSSTATE", c.mode == 4 ? 1 : 0]
        ];
        for (var i = 0; i < pairs.length; i++) {
            var k = pairs[i][0], v = pairs[i][1];
            if (ClimateShim.lastPub[k] !== v) { ClimateShim.lastPub[k] = v; Bootstrap.publish(k, v); }
        }
        PersistShim.schedule(); Bootstrap.host("climateState", Bootstrap.enc({ driver: c.driverTemp, pass: c.passTemp, fan: c.fan, power: c.power ? 1 : 0 }));
    }
    static function press(code) {
        var c = Bootstrap.S.climate;
        Bootstrap.log("climate DN " + code);
        if (code == 1 || code == 2 || code == 3 || code == 4) c.mode = code;
        else if (code == 5) c.ac = !c.ac;
        else if (code == 6) c.dual = !c.dual;
        else if (code == 7) c.driverTemp = Math.min(90, c.driverTemp + 1);
        else if (code == 8) c.driverTemp = Math.max(60, c.driverTemp - 1);
        else if (code == 9) { c.passTemp = Math.min(90, c.passTemp + 1); c.dual = true; }
        else if (code == 10) { c.passTemp = Math.max(60, c.passTemp - 1); c.dual = true; }
        // Manual fan override leaves AUTO (otherwise ClimateConsoleObject
        // suppresses the fan-speed indicator overlay entirely).
        else if (code == 11) { c.fan = Math.min(7, c.fan + 1); c.auto = false; }
        else if (code == 12) { c.fan = Math.max(0, c.fan - 1); c.auto = false; }
        else if (code == 13) c.auto = !c.auto;
        else if (code == 14) { c.maxAc = !c.maxAc; if (c.maxAc) { c.ac = true; c.fan = 7; c.driverTemp = 60; } }
        else if (code == 15) c.recirc = !c.recirc;
        else if (code == 16) c.frontDefrost = !c.frontDefrost;
        else if (code == 17) c.rearDefrost = !c.rearDefrost;
        else if (code == 18) c.power = !c.power;
        else if (code == 22) { c.maxDefrost = !c.maxDefrost; c.frontDefrost = c.maxDefrost; }
        if (!c.dual) c.passTemp = c.driverTemp;
        c.driverTempStr = c.driverTemp + "°F";
        c.passTempStr = c.passTemp + "°F";
        ClimateShim.publish();
    }

}
