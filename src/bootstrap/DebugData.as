class DebugData {
    static var PAGES = null;
    static function pagesDef() {
        if (DebugData.PAGES) return DebugData.PAGES;
        var o = {}, rows = "main|Vehicle brand|cycle|brand;main|Splash|cycle|splash;main|Crash|page|vehicle;main|Scene player|page|scene;main|Samantha player|page|samantha;main|Misc|page|misc;media|Pick music folder|act|pickFolder;media|Pick music files|act|pickFiles;media|Index music (server dir)|act|serverLib;media|USB transport|multi|transport;media|CD transport|multi|cdtransport;media2|BT album art (lookup)|toggle|btArt;media2|BT cluster title/artist|toggle|btCluster;climate|Climate power / Auto|multi|climatepower;climate|Temp / fan|multi|climatetemp;climate|Defrost / recirc|multi|climatedefrost;vehicle|Crash actions|multi|crashQuick;vehicle|Impact|cycle|impact;vehicle|Speed change (mph)|input|deltaV;vehicle|Safety|multi|safety;vehicle|Lat / Long|latlon|latlon;vehicle2|Outside temp (F)|step|outsideTemp:1:0:120;vehicle2|Heading (deg)|step|heading:15:0:359;vehicle2|Day / night|cycle|dayNight;vehicle2|Door / reverse|multi|doorrev;vehicle3|Warning ID|input|warnId;vehicle3|Trigger warning|act|warnOn;vehicle3|Clear warning|act|warnOff;vehicle3|Restrictions|multi|restrict;dm|Notify name|input|notifyName;dm|Notify value|input|notifyVal;dm|DM key|input|dmKey;dm|DM value|input|dmVal;dm|Actions|multi|dmactions;voice|Talk|multi|talk;voice|Hey SYNC wake word|toggle|wake;voice|Last heard|display|lastHeard;voice|Type a command|input|voiceCmd;voice|Say it|act|sayCmd;voice2|Volume|multi|vol;voice2|Seek / source|multi|seeksrc;voice2|Pad|multi|pad;phone|Phone|multi|connect;phone|Incoming call|multi|incoming;phone|Phone name|input|phoneName;phone|Apply phone name|act|phoneNameApply;scene|SWF search|input|swfSearch;samantha|Prompt search|input|audioSearch;misc|Window|multi|display;misc|Boot chime + 99041|toggle|bootChime;misc|Departure animation|act|depart;misc|Restart|multi|restartgrp;misc|DataManager|page|dm;".split(";");
        for (var i = 0; i < rows.length; i++) {
            var f = rows[i].split("|");
            if (!o[f[0]]) o[f[0]] = [];
            o[f[0]].push([f[1], f[2], f[3]]);
        }
        return DebugData.PAGES = o;
    }
    static var MULTI = null;
    static function multiDef() {
        if (DebugData.MULTI) return DebugData.MULTI;
        var o = {}, rows = "transport|Prev|transport:prev;transport|Play|transport:play;transport|Pause|transport:pause;transport|Next|transport:next;cdtransport|Prev|cd:prev;cdtransport|Play|cd:play;cdtransport|Pause|cd:pause;cdtransport|Next|cd:next;cdtransport|Eject|cdEject;safety|Airbags {airbag}|toggle:airbag;safety|Seatbelts {seatbelt}|toggle:seatbelt;crashQuick|Simulate|crash;crashQuick|Cancel|crashCancel;crashQuick|Assist OFF|crashOff;crashQuick|No phone|crashNoPhone;pad|Left|wheel:left;pad|Up|wheel:up;pad|OK|wheel:ok;pad|Down|wheel:down;pad|Right|wheel:right;climatepower|Power|climate:18;climatepower|Auto|climate:13;climatepower|A/C|climate:5;climatepower|Dual|climate:6;climatetemp|Drv -|climate:8;climatetemp|Drv +|climate:7;climatetemp|Pass -|climate:10;climatetemp|Pass +|climate:9;climatetemp|Fan -|climate:12;climatetemp|Fan +|climate:11;climatedefrost|Front defrost|climate:16;climatedefrost|Rear defrost|climate:17;climatedefrost|Recirc|climate:15;talk|Push to talk|ptt;talk|Voice button|wheel:voice;vol|Vol -|wheel:vol-;vol|Mute|wheel:mute;vol|Vol +|wheel:vol+;seeksrc|Seek -|wheel:seek-;seeksrc|Seek +|wheel:seek+;seeksrc|Phone|wheel:phone;seeksrc|Source|wheel:source;display|Window size|windowCycle;display|Fullscreen|fullscreen;connect|Connect|phoneConnect;connect|Disconnect|phoneDisconnect;connect|Hang up|hangup;incoming|Generic|incoming;incoming|Caller 1|caller1;incoming|Caller 2|caller2;dmactions|Publish|notify;dmactions|Set DM|dmSet;dmactions|Clear log|clearLog;dmactions|Map|map;dmactions|Drive|drive;restartgrp|Restart SYNC|restart;restartgrp|Shutdown|shutdown;doorrev|Door|door;doorrev|Reverse|reverse;restrict|Restrictions|distract;restrict|Valet hints|valet;".split(";");
        for (var i = 0; i < rows.length; i++) {
            var f = rows[i].split("|");
            if (!o[f[0]]) o[f[0]] = [];
            o[f[0]].push([f[1], f[2]]);
        }
        return DebugData.MULTI = o;
    }
    // Vehicle state (vehicle2) + warnings/restrictions (vehicle3) live
    // under Misc More, not Crash ; Restart is a Misc row.
    static var NEXT = { misc:"vehicle2", vehicle2:"vehicle3", voice:"voice2", media:"media2" };
    static var PARENT = { vehicle:"main",
        vehicle2:"misc", vehicle3:"vehicle2", misc:"main", scene:"main", samantha:"main", dm:"misc", media:"main",
        voice:"main", voice2:"voice", phone:"main", climate:"main", media2:"media" };
    static function bgState(pg) {
        if (pg.indexOf("voice") == 0) return "Info";
        if (pg.indexOf("climate") == 0) return "Climate";
        if (pg.indexOf("phone") == 0) return "Phone";
        if (pg.indexOf("media") == 0) return "Media";
        return "Menu";
    }
}
