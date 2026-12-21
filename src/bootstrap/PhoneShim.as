// Paired-phone fake backend (phonebook/call history/SMS), split out of
// Bootstrap (32K class limit, same as VoiceShim/MediaUtil).
class PhoneShim {
    // Fake paired-phone data (555-01xx only). Shapes harvested from the
    // PhoneBook/PhoneHistory/TextMessaging SWFs (swf-dis) + decompiled
    // Phone.as/PhoneUtil.as/AppConsole Plugins.Phone.*:
    //  - PhonebookGetBatch(start,end) -> array of contact NAME strings
    //    (PhoneBookRow(name,quickDialNum)); status 2=DOWNLOADED.
    //  - PhonebookGetContact(i)/FindContactByNumber(n) -> Contact
    //    {name,index,phones:[{phoneNumber,locationType 1=mob 2=home 4=work}],
    //     email1,birthday,homeAddress,workAddress,photoURL,showPhoto}
    //    (+ __get__* accessors, which PhoneBook.swf calls explicitly).
    //  - PhoneGetCallListEntry(type,i) -> {Name,Num,Type,TimeOfConnect};
    //    type 65536=in 131072=out 262144=missed 458752=all.
    //  - Sms_RouterGetMessage_Data_Range(1,count) -> [{name,index,readstatus}]
    //    oldest..newest (UI iterates in reverse); index is 1-based.
    //  - PhoneGetCallerID/DialedNumber/ConnectedCall/RedialNumber -> {Num,Name}.
    // Paired Bluetooth devices (Bluetooth Devices - Phone screen):
    // My iPhone starred/favorite + connected (phone+media icons),
    // second paired phone not connected. Shapes from BluetoothSetup.swf
    // strings: isFavorite/isPrimary/isConnectedPhone/isConnectedMedia/
    // isPhone/isMedia/macAddress + __get__* accessors.
    static function devices() {
        var p = Bootstrap.S.phone;
        if (!p.devices) {
            p.devices = [
                { name: p.deviceName || "My iPhone", address: "00:11:22:33:44:55",
                  favorite: true, primary: true, connected: true },
                { name: "My iPhone SE", address: "00:11:22:33:44:66",
                  favorite: false, primary: false, connected: false }
            ];
            p.devIter = 0;
        }
        return p.devices;
    }
    static function deviceObj(d) {
        if (!d) return null;
        var conn = d.connected && Bootstrap.S.phone.connected;
        var o = { name: d.name, Name: d.name, DeviceName: d.name,
            address: d.address, Address: d.address, macAddress: d.address,
            BluetoothAddress: d.address, btAddress: d.address,
            isActive: conn, IsConnected: conn, Connected: conn,
            isConnectedPhone: conn, isConnectedMedia: conn,
            isPhone: true, isMedia: true, isMediaOnlyDevice: false,
            isFavorite: d.favorite, isPrimary: d.primary,
            // BluetoothSetup row/info contract (swf-dis): __get__type
            // compared to BT_PHONE_DEVICE, info screen reads
            // manufacturer/phoneName/supportedProfiles/phoneNumber/
            // softwareVersion/serialNumber via GetDeviceInformation.
            type: 1, manufacturer: "Apple", phoneName: d.name,
            supportedProfiles: "HFP, A2DP, PBAP, MAP",
            phoneNumber: "555-0100", softwareVersion: "17.0",
            serialNumber: d.address, hfpCount: 1,
            hasNext: false };
        var fields = ["name", "address", "isActive", "isConnectedPhone",
            "isConnectedMedia", "isPhone", "isMedia", "isFavorite", "isPrimary",
            "type", "manufacturer", "phoneName", "supportedProfiles",
            "phoneNumber", "softwareVersion", "serialNumber", "hfpCount"];
        for (var i = 0; i < fields.length; i++)
            (function(f) { o["__get__" + f] = function() { return o[f]; }; })(fields[i]);
        return o;
    }
    static function findDevice(key) {
        var ds = PhoneShim.devices();
        for (var i = 0; i < ds.length; i++)
            if (ds[i].address == key || ds[i].name == key) return ds[i];
        return ds[0];
    }
    // Per-BT-address local store (investigation §5, SyncMGRSvc
    // model): HFP connect loads the persisted book for THAT address
    // (DoLocalStore) and/or PBAP-downloads it; disconnect retains
    // the store; a different phone swaps stores; delete device
    // deletes its store. Status codes verified PhonePluginConst:
    // 0 NOPHONEBOOK, 1 DOWNLOADING, 2 DOWNLOADED, 3 EMPTY,
    // 4 DOWNLOAD_FAILED, 5 LOADED. Fixture data is the primary
    // phone's downloaded book; the second paired phone has no
    // downloaded book until download (empty, not a shared copy).
    static function emptyStore() {
        return { contacts: [], callHistory: [], messages: [],
                 smsQueued: 0, smsAlert: 1, canned: "",
                 status: 0, downloaded: false };
    }
    static function fixtureStore() {
        var st = PhoneShim.emptyStore();
        var raw = [
            ["Alex Rivera", "5550101", 1], ["Brooke Lane", "5550102", 1],
            ["Casey Morgan", "5550103", 2], ["Dana Whitfield", "5550104", 1],
            ["Emma Collins", "5550142", 1], ["Grace Nolan", "5550106", 4],
            ["Henry Brooks", "5550107", 1], ["Julia Park", "5550108", 1],
            ["Kevin Doyle", "5550109", 2], ["Laura Bennett", "5550110", 1],
            ["Marcus Reed", "5550123", 1], ["Mom", "5550111", 1],
            ["Dad", "5550112", 1], ["Home", "5550113", 2],
            ["Nina Alvarez", "5550124", 4],
            ["Olivia Grant", "5550125", 1], ["Peter Walsh", "5550114", 2],
            ["Rachel Kim", "5550115", 1], ["Sam Ortiz", "5550116", 1],
            ["Tina Harper", "5550117", 4], ["Victor Chen", "5550118", 1],
            ["Wendy Foster", "5550119", 2], ["Zach Miller", "5550120", 1],
            ["Alex Rivera", "5550101", 1]
        ];
        st.contacts = [];
        for (var i = 0; i < raw.length; i++) {
            var phones = [{ phoneNumber: raw[i][1], locationType: raw[i][2], locationIndex: 0 }];
            if (raw[i][0] == "Emma Collins")
                phones.push({ phoneNumber: "5550121", locationType: 2, locationIndex: 1 });
            if (raw[i][0] == "Marcus Reed")
                phones.push({ phoneNumber: "5550122", locationType: 4, locationIndex: 1 });
            st.contacts.push({ name: raw[i][0], phones: phones, email: "", photo: raw[i][3] || "" });
        }
        st.contacts.sortOn("name"); // phonebook buckets assume A-Z order
        // most recent first; Type: 65536 incoming, 131072 outgoing, 262144 missed
        st.callHistory = [
            { Type: 262144, Name: "Emma Collins", Num: "5550142", TimeOfConnect: "Today 11:48 AM" },
            { Type: 131072, Name: "Marcus Reed", Num: "5550123", TimeOfConnect: "Today 11:15 AM" },
            { Type: 65536, Name: "Rachel Kim", Num: "5550115", TimeOfConnect: "Today 10:02 AM" },
            { Type: 65536, Name: "Alex Rivera", Num: "5550101", TimeOfConnect: "Today 9:31 AM" },
            { Type: 262144, Name: "", Num: "5550199", TimeOfConnect: "Yesterday 8:14 PM" },
            { Type: 131072, Name: "Julia Park", Num: "5550108", TimeOfConnect: "Yesterday 6:47 PM" },
            { Type: 65536, Name: "Sam Ortiz", Num: "5550116", TimeOfConnect: "Yesterday 4:20 PM" },
            { Type: 262144, Name: "Brooke Lane", Num: "5550102", TimeOfConnect: "Yesterday 1:05 PM" },
            { Type: 131072, Name: "Emma Collins", Num: "5550142", TimeOfConnect: "Yesterday 12:38 PM" },
            { Type: 65536, Name: "Wendy Foster", Num: "5550119", TimeOfConnect: "Yesterday 10:11 AM" }
        ];
        // oldest first, 1-based index; newest two unread
        st.messages = [
            { name: "Alex Rivera", num: "5550101", time: "Yesterday 9:14 AM", read: true,
              body: "Morning! Are we still on for Saturday?" },
            { name: "Julia Park", num: "5550108", time: "Yesterday 3:42 PM", read: true,
              body: "Sent you the photos from the lake house." },
            { name: "Marcus Reed", num: "5550111", time: "Yesterday 7:03 PM", read: true,
              body: "Game starts at eight, don't be late this time." },
            { name: "Rachel Kim", num: "5550115", time: "Today 9:57 AM", read: true,
              body: "Thanks for calling earlier, that helped a lot." },
            { name: "Sam Ortiz", num: "5550116", time: "Today 11:20 AM", read: false,
              body: "Running about ten minutes behind, see you soon." },
            { name: "Emma Collins", num: "5550142", time: "Today 11:52 AM", read: false,
              body: "Tried calling, give me a ring when you get this!" }
        ];
        st.smsQueued = 2; // newest two unread (fixture above)
        st.smsAlert = 1; // SMS_ALERT_AUDIBLE_1
        st.status = 2; st.downloaded = true; // local store loaded
        return st;
    }
    static function ensureStores() {
        var p = Bootstrap.S.phone, ds = PhoneShim.devices();
        if (p.pbAutoDownload == undefined) p.pbAutoDownload = true;
        if (!p.stores) {
            p.stores = {};
            p.stores[ds[0].address] = PhoneShim.fixtureStore();
            for (var i = 1; i < ds.length; i++)
                p.stores[ds[i].address] = PhoneShim.emptyStore();
            var act = ds[0];
            for (var j = 0; j < ds.length; j++)
                if (ds[j].connected) act = ds[j];
            p.activeAddr = act.address;
            PhoneShim.aliasStore(act.address);
        }
        return p;
    }
    // Active view aliases the active store's arrays, so existing
    // callers (phoneData().contacts/messages/callHistory) keep
    // working and mutations land in that device's store.
    static function aliasStore(addr) {
        var p = Bootstrap.S.phone;
        if (p.activeAddr && p.stores && p.stores[p.activeAddr] &&
            p.contacts) {
            var old = p.stores[p.activeAddr];
            old.contacts = p.contacts; old.callHistory = p.callHistory;
            old.messages = p.messages; old.smsQueued = p.smsQueued;
            old.smsAlert = p.smsAlert; old.canned = p.canned;
        }
        if (!p.stores[addr]) p.stores[addr] = PhoneShim.emptyStore();
        var st = p.stores[addr];
        p.activeAddr = addr;
        p.contacts = st.contacts; p.callHistory = st.callHistory;
        p.messages = st.messages; p.smsQueued = st.smsQueued;
        p.smsAlert = st.smsAlert; p.canned = st.canned;
        p.pbStatus = st.status;
        Bootstrap.log("phonebook store active=" + addr +
            " contacts=" + st.contacts.length + " status=" + st.status);
        return st;
    }
    static function activeStore() {
        var p = PhoneShim.ensureStores();
        return p.stores[p.activeAddr];
    }
    static function setPbStatus(n) {
        var p = Bootstrap.S.phone, st = PhoneShim.activeStore();
        st.status = n; p.pbStatus = n;
        Bootstrap.log("OnPhonebookStatusChanged " + n +
            " addr=" + p.activeAddr);
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
            "OnPhonebookStatusChanged", n);
    }
    // Download lifecycle: local-store hit -> DOWNLOADED immediately;
    // auto-download off + no store -> stays NOPHONEBOOK/empty until
    // manual PhonebookDownload; otherwise DOWNLOADING -> DOWNLOADED
    // (or EMPTY for a book with no contacts).
    static function downloadPhonebook(manual) {
        var p = Bootstrap.S.phone, st = PhoneShim.activeStore();
        if (!p.connected) { PhoneShim.setPbStatus(0); return false; }
        if (st.downloaded) { PhoneShim.setPbStatus(2); return true; }
        if (!manual && !p.pbAutoDownload) {
            PhoneShim.setPbStatus(0); return false;
        }
        PhoneShim.setPbStatus(1);
        var addr = p.activeAddr;
        setTimeout(function() {
            if (Bootstrap.S.phone.activeAddr != addr ||
                !Bootstrap.S.phone.connected) return;
            var st2 = PhoneShim.activeStore();
            st2.downloaded = true;
            PhoneShim.setPbStatus(st2.contacts.length ? 2 : 3);
        }, 800);
        return true;
    }
    static function phoneData() {
        return PhoneShim.ensureStores();
    }
    static function smsUnreadCount() {
        var ms = Bootstrap.S.phone.messages, n = 0;
        if (ms) for (var i = 0; i < ms.length; i++) if (!ms[i].read) n++;
        return n;
    }
    static function digitsOnly(s) {
        var out = "", str = String(s == undefined ? "" : s);
        for (var i = 0; i < str.length; i++) {
            var ch = str.charAt(i);
            if (ch >= "0" && ch <= "9") out += ch;
        }
        return out;
    }
    static function contactObj(c, idx) {
        var o = { _name: c.name, name: c.name, _index: idx, index: idx,
                  _phones: c.phones, phones: c.phones,
                  _email1: c.email || "", email1: c.email || "",
                  _email2: "", email2: "", _email3: "", email3: "",
                  _birthday: "", birthday: "",
                  _homeAddress: "", homeAddress: "",
                  _workAddress: "", workAddress: "",
                  _photoURL: c.photo || "", photoURL: c.photo || "",
                  _showPhoto: !!c.photo, showPhoto: !!c.photo };
        o.__get__name = function() { return this._name; };
        o.__get__index = function() { return this._index; };
        o.__get__phones = function() { return this._phones; };
        o.__get__email1 = function() { return this._email1; };
        o.__get__email2 = function() { return this._email2; };
        o.__get__email3 = function() { return this._email3; };
        o.__get__birthday = function() { return this._birthday; };
        o.__get__homeAddress = function() { return this._homeAddress; };
        o.__get__workAddress = function() { return this._workAddress; };
        o.__get__photoURL = function() { return this._photoURL; };
        o.__get__showPhoto = function() { return this._showPhoto; };
        o.loadPhoto = function(loader, target) {
            return this._showPhoto ? loader.loadClip(this._photoURL, target) : false; };
        return o;
    }
    static function findContact(num) {
        var p = PhoneShim.phoneData(), want = PhoneShim.digitsOnly(num);
        if (!want) return null;
        for (var i = 0; i < p.contacts.length; i++) {
            var ph = p.contacts[i].phones;
            for (var j = 0; j < ph.length; j++) {
                var have = PhoneShim.digitsOnly(ph[j].phoneNumber);
                if (have == want || (want.length >= 7 &&
                    have.substr(have.length - want.length) == want) ||
                    (have.length >= 7 && want.substr(want.length - have.length) == have))
                    return PhoneShim.contactObj(p.contacts[i], i);
            }
        }
        return null;
    }
    static function callEntryObj(num) {
        var c = PhoneShim.findContact(num);
        var name = c ? c.name : "";
        if (!name && Bootstrap.S.phone.callName &&
            PhoneShim.digitsOnly(num) == PhoneShim.digitsOnly(Bootstrap.S.phone.callNumber))
            name = Bootstrap.S.phone.callName;
        if (PhoneShim.digitsOnly(num) == "911") name = "911"; // emergency call label
        return { Num: String(num == undefined ? "" : num), Name: name };
    }
    // HFP call state machine (PhonePluginConst): 0 NO_CALL,
    // 1 NOTCONNECTED_CALLINITIATED, 2 CALL_CONNECTED. Native event
    // order on outgoing call: OnPhoneCallStateChange(1) +
    // OnPhoneDialComplete(errorCode) — 0 = SUCCESS, nonzero shows
    // "<device> could not establish the phone call." (Phone.as) —
    // then OnPhoneCallStateChange(2) + OnPhoneCallConnected.
    // The old shim fired DialComplete(1) and no state change at all:
    // failure dialog on every call (incl. 911) and no active-call UI.
    static function fireCallState() {
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
            "OnPhoneCallStateChange", Bootstrap.S.phone.callState);
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
            "OnPhoneCallInfoUpdate", 0);
        // Native also fires OnDialButtonStateChange(DialButtonStates);
        // without it PhoneDialer's Privacy/Hold/Mute/Join row stays in
        // its initial disabled state and clicks never reach handlers.
        // Values: 0 available-disabled, 1 available-enabled,
        // 2 selected-disabled, 3 selected-enabled.
        var pp = Bootstrap.S.phone, inCall = pp.callState >= 2;
        var bs = {
            dial: inCall ? 0 : 1, end: inCall || pp.callState == 1 ? 1 : 0,
            privacy: inCall ? (pp.privacy ? 3 : 1) : 0,
            hold: inCall ? (pp.callState == 3 ? 3 : 1) : 0,
            mute: inCall ? (pp.mute ? 3 : 1) : 0,
            join: inCall ? (pp.conference ? 3 : 1) : 0 };
        bs._dial = bs.dial; bs._end = bs.end; bs._privacy = bs.privacy;
        bs._hold = bs.hold; bs._mute = bs.mute; bs._join = bs.join;
        // PhoneDialer handler calls stateObj.__get__privacy() etc.
        bs.__get__dial = function() { return this._dial; };
        bs.__get__end = function() { return this._end; };
        bs.__get__privacy = function() { return this._privacy; };
        bs.__get__hold = function() { return this._hold; };
        bs.__get__mute = function() { return this._mute; };
        bs.__get__join = function() { return this._join; };
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
            "OnDialButtonStateChange", Bootstrap.castItem("DialButtonStates", bs));
        var p = Bootstrap.S.phone;
        Bootstrap.host("phoneState", Bootstrap.enc({
            call: p.callState, number: p.callNumber,
            mute: p.mute ? 1 : 0, hold: p.callState == 3 ? 1 : 0,
            privacy: p.privacy ? 1 : 0, conference: p.conference ? 1 : 0 }));
    }
    // Host phone commands from cluster/JS (split out of
    // Bootstrap: 32K class limit). Mute/privacy absolute desired
    // state: b=="1"/"0" sets that state idempotently (privacy
    // toggles only if it differs); no b = legacy toggle. Gate
    // failure (no call) logs + fireCallState so the cluster
    // mirror reverts to actual SYNC state. Disconnect clears
    // call state and fires call state so mirrors reset.
    static function hostPhoneCmd(a, b) {
        var p = Bootstrap.S.phone;
        if (a == "disconnect") {
            p.connected = false; p.callState = 0; p.incoming = false;
            p.mute = false; p.privacy = false; p.conference = false;
            if (p.callTimer) { clearInterval(p.callTimer); p.callTimer = null; }
            Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
                "OnPhoneDisconnected", null);
            PhoneShim.fireCallState();
            return true;
        }
        if (a == "mute") {
            // Cluster Mute/Unmute: same plugin call native makes
            // (PluginShortcuts PHONE_MuteCall:
            // PhoneMuteAudio(!micMuted), gated callState >= 1).
            if (p.callState >= 1) {
                if (b == "1" || b == "0")
                    Bootstrap.S.plugins["PhonePlugin"].PhoneMuteAudio(b == "1");
                else
                    Bootstrap.S.plugins["PhonePlugin"].PhoneMuteAudio(!p.mute);
            } else {
                Bootstrap.log("phone mute gate fail callState=" +
                    p.callState + " b=" + b + " -- reverting mirror");
                PhoneShim.fireCallState();
            }
            return true;
        }
        if (a == "privacy") {
            // Native PHONE_Privacy: PhoneTogglePrivacyMode(),
            // gated callState >= 1.
            if (p.callState >= 1) {
                if (b == "1" || b == "0") {
                    if (p.privacy != (b == "1"))
                        Bootstrap.S.plugins["PhonePlugin"].PhoneTogglePrivacyMode();
                    else {
                        Bootstrap.log("phone privacy already " + b);
                        PhoneShim.fireCallState();
                    }
                } else
                    Bootstrap.S.plugins["PhonePlugin"].PhoneTogglePrivacyMode();
            } else {
                Bootstrap.log("phone privacy gate fail callState=" +
                    p.callState + " b=" + b + " -- reverting mirror");
                PhoneShim.fireCallState();
            }
            return true;
        }
        if (a == "hold") {
            // Native PHONE_HoldCall: PhoneSwitchCall().
            if (p.callState >= 2)
                Bootstrap.S.plugins["PhonePlugin"].PhoneSwitchCall();
            else {
                Bootstrap.log("phone hold gate fail callState=" +
                    p.callState + " -- reverting mirror");
                PhoneShim.fireCallState();
            }
            return true;
        }
        return false;
    }
    static function dial(a, b) {
        var p = Bootstrap.S.phone;
        // PhoneDial(name, number): EA passes ("E911Services","911"),
        // ICE/Nav pass (number,number); host passes (number).
        var num = String(b != undefined && b != "" ? b : a);
        var name = (b != undefined && b != "" && isNaN(Number(a))) ? String(a) : "";
        Bootstrap.log("PhoneDial " + name + " " + num);
        // SyncServices/TDI guard (investigation §2): no services
        // calling number or backend exists in firmware; never fake
        // an in-call UI for a TDI/services dial. Route to the
        // official Connection Error decoration instead.
        var lname = name.toLowerCase();
        // A normal voice/touchscreen dial (number only, or a contact
        // name) must NEVER be treated as a SYNC Services call just
        // because a services-connect attempt is/was in flight
        // . Only an
        // explicit services/TDI dial is guarded, and 911 is exempt:
        // EmergencyAssist dials PhoneDial("E911Services", "911"),
        // whose name contains "service" but is a real emergency call.
        var isE911 = PhoneShim.digitsOnly(num) == "911" ||
            lname == "e911services";
        if (!isE911 &&
            (lname.indexOf("service") >= 0 || lname.indexOf("tdi") >= 0)) {
            Bootstrap.log("PhoneDial BLOCKED services/TDI dial " +
                name + " " + num);
            UiFixShim.connectSyncServices();
            return false;
        }
        if ((p.callState == 1 || p.callState == 2) &&
            PhoneShim.digitsOnly(p.callNumber) == PhoneShim.digitsOnly(num))
            return true; // already dialing/connected: no duplicate events
        if (p.callTimer) { clearInterval(p.callTimer); p.callTimer = null; }
        p.callNumber = num; p.callName = name; p.incoming = false;
        p.mute = false; p.conference = false;
        p.callState = 1;
        // Outgoing call appends to the active device's history
        // store (PBAP/HFP would surface it on next sync; fixture
        // timestamps otherwise never age/append).
        var pd = PhoneShim.phoneData(), now = new Date();
        var hh = now.getHours(), ap = hh >= 12 ? "PM" : "AM";
        hh = hh % 12; if (hh == 0) hh = 12;
        var mm = now.getMinutes();
        pd.callHistory.unshift({ Type: 131072,
            Name: name || (PhoneShim.findContact(num) || {}).name || "",
            Num: PhoneShim.digitsOnly(num),
            TimeOfConnect: "Today " + hh + ":" +
                (mm < 10 ? "0" : "") + mm + " " + ap });
        PhoneShim.fireCallState();
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneDialComplete", 0);
        p.callTimer = setInterval(function() {
            clearInterval(Bootstrap.S.phone.callTimer);
            Bootstrap.S.phone.callTimer = null;
            if (Bootstrap.S.phone.callState != 1) return;
            Bootstrap.S.phone.callState = 2;
            PhoneShim.fireCallState();
            Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneCallConnected", 0);
            PhoneShim.fireCallState();
        }, 1600);
        return true;
    }
    static function hangup() {
        var p = Bootstrap.S.phone;
        if (p.callTimer) { clearInterval(p.callTimer); p.callTimer = null; }
        // HangupCompletion: 1 incoming, 2 outgoing, 3 connected
        var type = p.incoming ? 1 : (p.callState >= 2 ? 3 : 2);
        p.callState = 0; p.incoming = false; p.callName = "";
        // Clear the number too: the title-bar phone label reads
        // PhoneGetCallerID() and kept showing the last caller
        // ("Alex Rivera") on media screens instead of
        // "My iPhone Connected" after hangup.
        p.callNumber = "";
        p.mute = false; p.conference = false; p.privacy = false;
        PhoneShim.fireCallState();
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
            "OnPhoneHangupComplete", { _calltype: type });
        return true;
    }
    static function answer() {
        var p = Bootstrap.S.phone;
        // Only a ringing incoming call can be answered: a stray or
        // double Accept must not fabricate an active call.
        if (!p.incoming || p.callState != 1) return false;
        if (p.callTimer) { clearInterval(p.callTimer); p.callTimer = null; }
        p.incoming = false; p.callState = 2;
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneAnswerComplete", 0);
        PhoneShim.fireCallState();
        Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneCallConnected", 0);
        PhoneShim.fireCallState();
        return true;
    }
    static function msgAt(index) { // 1-based, as native SMS router indexes
        var ms = PhoneShim.phoneData().messages, i = Number(index) - 1;
        return (i >= 0 && i < ms.length) ? ms[i] : null;
    }
    static function build() {
        PhoneShim.phoneData();
        return Bootstrap.makePlugin("PhonePlugin", {
            PhoneIsConnected: function() { if (!Bootstrap.S.__pcLog) { Bootstrap.S.__pcLog = true; Bootstrap.log("PhoneIsConnected=" + Bootstrap.S.phone.connected); } return Bootstrap.S.phone.connected; },
            IsBluetoothEnabled: function() { return Bootstrap.S.phone.bt; },
            Is911AssistOn: function() { return Bootstrap.S.e911.mode != 0; },
            Is911AssistFunctional: function() { return true; },
            Is911AssistOnAndWorking: function() { return Bootstrap.S.e911.mode != 0; },
            Is911ConfiguredCorrectly: function() { return true; },
            Is911RcmOn: function() { return true; },
            Set911Assist: function(v) {
                Bootstrap.S.e911.mode = v ? 1 : 0;
                Bootstrap.log("Set911Assist=" + v);
                Bootstrap.host("e911Mode", String(Bootstrap.S.e911.mode));
                PersistShim.schedule(); return true; },
            GetRingerTone: function() {
                var v = Bootstrap.S.dm["PhoneSettings.Ringtone"];
                return (v == undefined) ? 1 : Number(v); },
            SetRingerTone: function(v) {
                Bootstrap.S.dm["PhoneSettings.Ringtone"] = Number(v);
                Bootstrap.log("SetRingerTone=" + v);
                Bootstrap.host("ringtone", String(v));
                PersistShim.schedule(); return true; },
            EnableBluetooth: function(v) { Bootstrap.S.phone.bt = !!v; PersistShim.schedule(); return true; }, // PhoneSettings checks retValue (2026-12-18 audit)
            PhoneGetCallStatus: function() { return Bootstrap.S.phone.callState; },
            // Held (3) and conference (8) calls are still connected;
            // count 0 there dropped PhoneDialer.SetButtons to NoCall.
            PhoneGetConnectedCallCount: function() {
                var p = Bootstrap.S.phone;
                return p.conference ? 2 : (p.callState >= 2 ? 1 : 0); },
            PhoneGetConnectedCall: function() {
                return PhoneShim.callEntryObj(Bootstrap.S.phone.callState == 0 ? "" : Bootstrap.S.phone.callNumber); },
            PhoneGetCallerID: function() {
                return PhoneShim.callEntryObj(Bootstrap.S.phone.callState == 0 ? "" : Bootstrap.S.phone.callNumber); },
            PhoneGetDialedNumber: function() { return PhoneShim.callEntryObj(Bootstrap.S.phone.callNumber); },
            PhoneGetRedialNumber: function() {
                var h = PhoneShim.phoneData().callHistory;
                for (var i = 0; i < h.length; i++)
                    if (h[i].Type == 131072) return { Num: h[i].Num, Name: h[i].Name };
                return null;
            },
            PhoneGetDeviceAddress: function() {
                PhoneShim.ensureStores();
                return Bootstrap.S.phone.activeAddr; },
            GetMyNumber: function() { return "5550100"; },
            PhoneGetSignalStrength: function() { return 4; },
            PhoneGetBatteryLevel: function() { return 4; },
            PhoneGetNetworkState: function() { return { service: 1, roaming: 0, carrier: "SYNC" }; },
            PhoneGetPhoneCaps: function() { // 1 = PHONECAP_SUPPORTED
                return { ATPBSupport: 1, SyncMLSupport: 1, PBAPSupport: 1,
                         CallerIDSupport: 1, CallsetupSupport: 1, InBandRingingSupport: 1,
                         SMSCmdSupport: 1, SMSReadSupport: 1, SMSReceiveNotify: 1,
                         SMSSendSupport: 1, ThreewayCallSupport: 1,
                         SMSOffsetMEIndex: 0, RingEventAgedoutPeriod: 10000 };
            },
            PhoneHasIncomingCall: function() { return !!Bootstrap.S.phone.incoming; },
            PhoneHasOutgoingCall: function() {
                return Bootstrap.S.phone.callState == 1 && !Bootstrap.S.phone.incoming; },
            PhoneGetDonotDisturb: function() { return Bootstrap.S.phone.dnd; },
            PhoneSetDonotDisturb: function(v) { Bootstrap.S.phone.dnd = !!v; PersistShim.schedule(); return true; }, // retValue gates highlight (2026-12-18 audit)
            PhoneGetPrivacyMode: function() { return Bootstrap.S.phone.privacy ? 1 : 0; },
            PhoneTogglePrivacyMode: function() {
                var p = Bootstrap.S.phone;
                p.privacy = !p.privacy;
                Bootstrap.log("PhoneTogglePrivacyMode privacy=" + p.privacy);
                PhoneShim.fireCallState();
                return p.privacy ? 1 : 0; },
            PhoneIsAudioActive: function() { return Bootstrap.S.phone.callState == 2; },
            PhoneGetActiveCallIndex: function() { return 0; },
            PhoneGetShowCallEndedPopUp: function() { return true; },
            GetActiveDeviceData: function() {
                var ds = PhoneShim.devices(), act = null;
                for (var i = 0; i < ds.length; i++) if (ds[i].connected) act = ds[i];
                var d = PhoneShim.deviceObj(act || ds[0]);
                if (!Bootstrap.S.__gdLog) { Bootstrap.S.__gdLog = true; Bootstrap.log("GetActiveDeviceData name=" + d.name + " isActive=" + d.isActive); }
                return d; },
            // ROOT CAUSE of empty BluetoothDevices list (button audit):
            // BluetoothSetup.initFillDeviceList() only calls
            // _plugin.PrepareDeviceData(); the list is filled in
            // OnPhoneDeviceDataPrepared(), which native fires async
            // when device data is ready, and only then does the SWF
            // walk GetFirstDeviceData/GetNextDeviceData (primary row
            // first, de-duped by address.equals()). The generic stub
            // returned 0 and never fired the event, so devices()
            // data existed but was never read.
            PrepareDeviceData: function() {
                Bootstrap.log("PrepareDeviceData -> OnPhoneDeviceDataPrepared");
                setTimeout(function() {
                    Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
                        "OnPhoneDeviceDataPrepared", null);
                }, 60);
                return true;
            },
            GetPrimaryDeviceData: function() {
                var ds = PhoneShim.devices();
                for (var i = 0; i < ds.length; i++) if (ds[i].primary) return PhoneShim.deviceObj(ds[i]);
                return PhoneShim.deviceObj(ds[0]); },
            GetFirstDeviceData: function() {
                Bootstrap.S.phone.devIter = 1;
                var o = PhoneShim.deviceObj(PhoneShim.devices()[0]);
                o.hasNext = PhoneShim.devices().length > 1; return o; },
            GetNextDeviceData: function() {
                var ds = PhoneShim.devices(), i = Bootstrap.S.phone.devIter || 0;
                if (i >= ds.length) return null;
                Bootstrap.S.phone.devIter = i + 1;
                var o = PhoneShim.deviceObj(ds[i]);
                o.hasNext = i + 1 < ds.length; return o; },
            GetDeviceInformation: function(key) { return PhoneShim.deviceObj(PhoneShim.findDevice(key)); },
            ConnectDevice: function(key) {
                // Swap to that BT address's local store, then
                // download lifecycle (auto-download setting gates).
                var d = PhoneShim.findDevice(key), ds = PhoneShim.devices();
                PhoneShim.ensureStores();
                for (var i = 0; i < ds.length; i++) ds[i].connected = (ds[i] == d);
                Bootstrap.S.phone.connected = true;
                Bootstrap.S.phone.deviceName = d.name;
                PhoneShim.aliasStore(d.address);
                Bootstrap.log("ConnectDevice " + d.name + " " + d.address);
                Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
                    "OnPhoneConnected", Bootstrap.phoneDevice());
                PhoneShim.downloadPhonebook(false);
                return true; },
            DisconnectDevice: function(key) {
                var d = PhoneShim.findDevice(key);
                d.connected = false;
                var wasActive = Bootstrap.S.phone.deviceName == d.name;
                if (wasActive) {
                    var dp2 = Bootstrap.S.phone;
                    dp2.connected = false;
                    dp2.callState = 0; dp2.incoming = false;
                    dp2.mute = false; dp2.privacy = false;
                    dp2.conference = false;
                    if (dp2.callTimer) {
                        clearInterval(dp2.callTimer);
                        dp2.callTimer = null;
                    }
                    // Store retained; status resets (native: book
                    // persists per address across disconnect).
                    PhoneShim.setPbStatus(0);
                }
                Bootstrap.log("DisconnectDevice " + d.name);
                Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"], "OnPhoneDisconnected", null);
                if (wasActive) PhoneShim.fireCallState();
                return true; },
            DeleteDevice: function(key) {
                var d = PhoneShim.findDevice(key), ds = PhoneShim.devices();
                PhoneShim.ensureStores();
                var wasActive = Bootstrap.S.phone.activeAddr == d.address;
                delete Bootstrap.S.phone.stores[d.address];
                for (var i = 0; i < ds.length; i++) if (ds[i] == d) ds.splice(i, 1);
                if (wasActive) {
                    Bootstrap.S.phone.connected = false;
                    Bootstrap.S.phone.contacts = null; // avoid re-saving deleted store
                    if (ds.length) PhoneShim.aliasStore(ds[0].address);
                    PhoneShim.setPbStatus(0);
                }
                Bootstrap.log("DeleteDevice " + d.name +
                    " store deleted remaining=" + ds.length);
                return true; },
            DeletePhone: function(key) { return Bootstrap.S.plugins["PhonePlugin"].DeleteDevice(key); },
            SetPrimaryDevice: function(key) {
                var d = PhoneShim.findDevice(key), ds = PhoneShim.devices();
                for (var i = 0; i < ds.length; i++) {
                    ds[i].primary = (ds[i] == d); ds[i].favorite = (ds[i] == d);
                }
                Bootstrap.log("SetPrimaryDevice/favorite " + d.name);
                return true; },
            IsMediaOnlyDevice: function() { return false; },
            IsValidPhoneNumber: function(n) { return PhoneShim.digitsOnly(n).length >= 3; },
            AreaCodeOfPhoneCall: function() { return ""; },
            FindContactByNumber: function(n) { return PhoneShim.findContact(n); },
            // ----- phonebook -----
            PhonebookGetStatus: function() {
                PhoneShim.ensureStores();
                return Bootstrap.S.phone.connected ?
                    Bootstrap.S.phone.pbStatus : 0; },
            PhonebookGetCount: function() {
                var st = PhoneShim.activeStore();
                return (Bootstrap.S.phone.connected && st.downloaded) ?
                    st.contacts.length : 0; },
            PhonebookGetBatch: function(start, end) {
                var cs = PhoneShim.phoneData().contacts, out = [];
                if (!Bootstrap.S.phone.connected) return out;
                for (var i = Math.max(0, Number(start)); i <= Math.min(cs.length - 1, Number(end)); i++)
                    out.push(cs[i].name);
                return out;
            },
            PhonebookGetContact: function(i) {
                var cs = PhoneShim.phoneData().contacts;
                return (Bootstrap.S.phone.connected && cs[Number(i)]) ?
                    PhoneShim.contactObj(cs[Number(i)], Number(i)) : null;
            },
            PhonebookGetIndexForLetter: function(letter) {
                // PhoneBook.swf Other tab passes '*': first contact whose
                // initial is not A-Z (disassembly 2026-12-18).
                var cs = PhoneShim.phoneData().contacts, L = String(letter).toUpperCase();
                for (var i = 0; i < cs.length; i++) {
                    var c0 = cs[i].name.charAt(0).toUpperCase();
                    if (L == "*" ? (c0 < "A" || c0 > "Z") : c0 == L) return i;
                }
                return -1;
            },
            PhonebookGetNextBucketStartIndex: function(letter) {
                var cs = PhoneShim.phoneData().contacts, L = String(letter).toUpperCase();
                var ends = { A: "F", G: "L", M: "S", T: "Z" }, end = ends[L];
                if (!end) return cs.length;
                for (var i = 0; i < cs.length; i++)
                    if (cs[i].name.charAt(0).toUpperCase() > end) return i;
                return cs.length;
            },
            PhonebookIsRangeAvailable: function(a, b) {
                // UpdatePhoneBookTabs: A-F/G-L/M-S/T-Z ranges, Other is
                // ('*','*') = any non-A-Z initial. Returning false dims
                // the Other tab natively (no Other contacts in fake book).
                var cs = PhoneShim.phoneData().contacts;
                if (!Bootstrap.S.phone.connected) return false;
                var lo = String(a).toUpperCase(), hi = String(b).toUpperCase();
                for (var i = 0; i < cs.length; i++) {
                    var L = cs[i].name.charAt(0).toUpperCase();
                    if (lo == "*" ? (L < "A" || L > "Z") : (L >= lo && L <= hi)) return true;
                }
                return false;
            },
            PhonebookGetAutoDownload: function() { return PhoneShim.phoneData().pbAutoDownload; },
            PhonebookSetAutoDownload: function(v) {
                PhoneShim.phoneData().pbAutoDownload = !!v;
                PersistShim.schedule(); },
            PhonebookDownload: function() {
                return PhoneShim.downloadPhonebook(true);
            },
            IsDeletePhoneBookInProgress: function() { return false; },
            // ----- call history -----
            PhoneGetCallHistoryEntryCount: function(type) {
                if (!Bootstrap.S.phone.connected) return 0;
                var h = PhoneShim.phoneData().callHistory, n = 0;
                for (var i = 0; i < h.length; i++) if (Number(type) == 458752 || h[i].Type == Number(type)) n++;
                return n;
            },
            PhoneGetCallListEntry: function(type, index) {
                var h = PhoneShim.phoneData().callHistory, seen = 0;
                for (var i = 0; i < h.length; i++) {
                    if (Number(type) != 458752 && h[i].Type != Number(type)) continue;
                    if (seen == Number(index))
                        return { Name: h[i].Name, Num: h[i].Num, Type: h[i].Type,
                                 TimeOfConnect: h[i].TimeOfConnect, QuickDialIndex: 0 };
                    seen++;
                }
                return { Name: "", Num: "", Type: Number(type), TimeOfConnect: "", QuickDialIndex: 0 };
            },
            PhoneDial: function(a, b) { return PhoneShim.dial(a, b); },
            PhoneHangUp: function() { return PhoneShim.hangup(); },
            PhoneAnswer: function() { return PhoneShim.answer(); },
            PhoneRedial: function() {
                var r = Bootstrap.S.plugins["PhonePlugin"].PhoneGetRedialNumber();
                if (r) Bootstrap.S.plugins["PhonePlugin"].PhoneDial(r.Num);
                return !!r;
            },
            PhoneSendDTMF: function(d) { Bootstrap.host("dtmf", String(d)); },
            // In-call bottom row (PhoneDialer handlers): Privacy/Hold/
            // Mute/Join were no-op stubs, so LEDs/state never changed.
            PhoneMuteAudio: function(v) {
                var p = Bootstrap.S.phone;
                p.mute = !!v;
                Bootstrap.log("PhoneMuteAudio mute=" + p.mute);
                PhoneShim.fireCallState();
                return true; },
            PhoneJoinCall: function() {
                var p = Bootstrap.S.phone;
                Bootstrap.log("PhoneJoinCall conference=" + p.conference);
                if (p.callState >= 2 && !p.conference) {
                    p.conference = true;
                    p.callState = 8; // HFP_CONFERENCECALL
                    Bootstrap.fireListeners(Bootstrap.S.plugins["PhonePlugin"],
                        "OnPhoneConferenceConnect", 0);
                    PhoneShim.fireCallState();
                }
                return true; },
            // Hold button (and Swap with two calls): 2 connected <->
            // 3 connected-on-hold; 6/7 swap active/held second call.
            PhoneSwitchCall: function() {
                var p = Bootstrap.S.phone;
                if (p.callState == 2) p.callState = 3;
                else if (p.callState == 3) p.callState = 2;
                else if (p.callState == 6) p.callState = 7;
                else if (p.callState == 7) p.callState = 6;
                Bootstrap.log("PhoneSwitchCall hold callState=" + p.callState);
                PhoneShim.fireCallState();
                return true; },
            PhoneSetAutoConnect: function(v) {},
            PhoneValetModeChange: function(v) {},
            CancelLinkLossReconnection: function() {},
            HmiPlayPrompt: function(id) { Bootstrap.host("prompt", String(id)); },
            Sms_PlaySystemPrompt: function(id) { Bootstrap.host("prompt", String(id)); },
            PlaySystemPrompt: function(id) { Bootstrap.host("prompt", String(id)); },
            GetPairedDeviceCount: function() { return PhoneShim.devices().length; },
            IsMyKeyOverrideEnabled: function() { return false; },
            // ----- SMS / text messaging -----
            Sms_IsActiveDeviceSupported: function() { return Bootstrap.S.phone.connected; },
            Sms_IsSMSSendDisabled: function() { return false; },
            Sms_IsVehicleInMotion: function() { return false; },
            Sms_GetNumberOfMessages: function() {
                return Bootstrap.S.phone.connected ? PhoneShim.phoneData().messages.length : 0;
            },
            Sms_RouterGetMessage_Data_Range: function(start, end) {
                var ms = PhoneShim.phoneData().messages, out = [];
                for (var i = Math.max(1, Number(start)); i <= Math.min(ms.length, Number(end)); i++)
                    out.push({ name: ms[i - 1].name, index: i, readstatus: ms[i - 1].read });
                return out;
            },
            Sms_GetMessageReadStatus_Range: function(start, end) {
                var ms = PhoneShim.phoneData().messages, out = [];
                for (var i = Math.max(1, Number(start)); i <= Math.min(ms.length, Number(end)); i++)
                    out.push({ index: i, readstatus: ms[i - 1].read });
                return out;
            },
            Sms_RouterGetMessage: function(index) { var m = PhoneShim.msgAt(index); return m ? m.body : ""; },
            Sms_RouterGetMessage_Name: function(index) { var m = PhoneShim.msgAt(index); return m ? m.name : ""; },
            Sms_RouterGetMessage_PhoneNumber: function(index) { var m = PhoneShim.msgAt(index); return m ? m.num : ""; },
            Sms_RouterGetMessage_Time: function(index) { var m = PhoneShim.msgAt(index); return m ? m.time : ""; },
            Sms_GetLatestUnreadMessage: function() {
                var ms = PhoneShim.phoneData().messages;
                for (var i = ms.length - 1; i >= 0; i--) if (!ms[i].read) return i + 1;
                return 0;
            },
            Sms_GetNumQueuedUnreadMessages: function() {
                var p = PhoneShim.phoneData();
                return Math.min(p.smsQueued, PhoneShim.smsUnreadCount());
            },
            Sms_UpdateNumQueuedMessages: function(n) { PhoneShim.phoneData().smsQueued = Number(n); },
            Sms_MarkMessageAsRead: function(index) {
                var m = PhoneShim.msgAt(index);
                if (m) m.read = true;
                return !!m;
            },
            Sms_DeleteMessage: function(index) {
                var p = PhoneShim.phoneData(), i = Number(index) - 1;
                if (i < 0 || i >= p.messages.length) return false;
                p.messages.splice(i, 1);
                return true;
            },
            Sms_DeleteAllMessages: function() { PhoneShim.phoneData().messages = []; return true; },
            Sms_ManualDownloadMessages: function() { return true; },
            Sms_GetMaxOutgoingMessageSize: function() { return 160; },
            Sms_SetCannedMessage: function(msg) { PhoneShim.phoneData().canned = String(msg); return true; },
            Sms_Get_Alert_Notification: function() { return PhoneShim.phoneData().smsAlert; },
            Sms_Set_Alert_Notification: function(v) { PhoneShim.phoneData().smsAlert = Number(v); Bootstrap.log("Sms_Set_Alert_Notification=" + v); PersistShim.schedule(); },
            Sms_IgnoreMessage: function() {},
            Sms_CancelTTSMessage: function() {},
            Sms_TTSNotificationAlert: function(sender, spell) {
                // APDB 89403_0001 "incoming text message from" + sender
                Bootstrap.host("tts", "Incoming text message from " + sender + ".");
            },
            Sms_TTSMessage: function(index) {
                var m = PhoneShim.msgAt(index);
                // APDB 89403_0001 + sender, then body (user content);
                // empty: FS6400_Messages_No_New_Msg_ini3_0001
                Bootstrap.host("tts", m ? ("Incoming text message from " + m.name + ". " + m.body)
                                        : "You have no new messages.");
            }
        });
    }
}
