// Media plugin construction (states + commands), split out of
// Bootstrap because MTASC caps a class at 32K of bytecode.
class MediaShim {
    // Direct source switch for hostEvent('source', id) -- gauge
    // cluster . Calls
    // the exact MediaCommands the touchscreen ultimately calls
    // (decompiled Media Control.MediaControl.SendCommands).
    static function directSource(id) {
        var cmd = Bootstrap.S.plugins["MediaCommands"];
        if (id == "am") cmd.SelectAMFMBand(1);       // Media.as numAM=1
        else if (id == "fm") cmd.SelectAMFMBand(2);  // Media.as numFM=2
        else if (id == "sirius") cmd.SAT();
        else if (id == "cd") cmd.CD(); // no disc -> cdNoDisc, no switch
        else if (id == "usb") cmd.USB();
        else if (id == "bt") {
            // Direct switch bypasses Media.as RequestChangeMediaSource
            // checks; re-apply its BT gate here: no connected phone,
            // no BT source (touchscreen shows No-BT-found instead).
            if (!Bootstrap.S.phone.connected || !Bootstrap.S.phone.bt)
                Bootstrap.log("source: BT selected, no connected phone; not switching");
            else cmd.BTStereo();
        }
        else if (id == "sd") cmd.SD();
        else if (id == "linein") cmd.LineIn();
        else Bootstrap.log("source: unknown id " + id);
    }
    // CD track-list browse items (CDBrowse/TrackInfo GetMPInfo/GetCDTOCData)
    static function cdTrackList() {
        var m = Bootstrap.S.media, out = [];
        for (var i = 0; i < m.cdDisc.tracks.length; i++) {
            var t = m.cdDisc.tracks[i];
            out.push(Bootstrap.castItem("MPInfoItem", {
                Id: i + 1, ItemName: t[0], ItemSort: i + 1,
                TrackNumber: i + 1, TrackName: t[0], Title: t[0], Name: t[0],
                Artist: m.cdDisc.artist, ArtistName: m.cdDisc.artist,
                AlbumName: m.cdDisc.album,
                GenreName: m.cdDisc.genre, Duration: t[1], TotalPlayTime: t[1],
                TrackPlaytime: t[1], Playable: true, Count: 0,
                FolderNumber: 1, FolderName: "" }));
        }
        return out;
    }
    static function siriusCategories() {
        var m = Bootstrap.S.media, seen = {}, out = ["All Channels"];
        for (var i = 0; i < m.sirius.length; i++) {
            var cat = m.sirius[i][2];
            if (!seen[cat]) { seen[cat] = true; out.push(cat); }
        }
        return out;
    }
    // Channel-guide category rows (CurrentCatList response): objects,
    // not strings -- guide row reads name + channel-count fields.
    static function siriusCategoryItems() {
        var m = Bootstrap.S.media, cats = MediaShim.siriusCategories(), out = [];
        for (var i = 0; i < cats.length; i++) {
            var n = 0;
            for (var j = 0; j < m.sirius.length; j++)
                if (cats[i] == "All Channels" || m.sirius[j][2] == cats[i]) n++;
            out.push(Bootstrap.castItem("CategoryInfoItem", {
                CategoryNumber: i, CategoryName: cats[i], LongCategoryName: cats[i],
                CatName: cats[i], Name: cats[i], ChannelsInCategory: n,
                CategoryItemsInList: n, ChannelCount: n, Count: n }));
        }
        return out;
    }
    // Channel-guide items (SIRIUSChannelGuide ChannelInfo READ response):
    // header slots then one item per channel in the selected category.
    static function channelGuideList() {
        var m = Bootstrap.S.media, items = [], cats = MediaShim.siriusCategories();
        for (var i = 0; i < m.sirius.length; i++) {
            var c = m.sirius[i];
            if (m.sat.category != "All Channels" && c[2] != m.sat.category) continue;
            var song = MediaUtil.pickSong(c[3], c[0] + m.sat.songSkip);
            var catNum = 0;
            for (var j = 0; j < cats.length; j++) if (cats[j] == c[2]) catNum = j;
            items.push(Bootstrap.castItem("ChannelInfoItem", {
                ChannelNumber: c[0], ChannelName: c[1], ChannelNameLong: c[1],
                CategoryNumber: catNum, CategoryName: c[2], LongCategoryName: c[2],
                ArtistName: song[0], SongTitle: song[1], Title: song[1],
                Locked: 2, Skipped: 0 }));
        }
        return [1, items.length, 1, items.length, m.sat.category].concat(items);
    }
    static function build() {
        var m = Bootstrap.S.media;
        MediaData.init(m);          // tuner/CD/Sirius fake state (MediaData.as)
        MediaUtil.startTicker();    // CD elapsed / scan / song rotation
        var states = Bootstrap.makePlugin("MediaStates", {
            ResourceUpdate: function() { return m.resource; }, // 0 AMFM 1 CD 2 Sirius 8 APIM/AUX
            // IndexStatus is load-bearing: MPOptions.SetSmartSkins reads
            // Number(CurrentAUXSrc()[0].IndexStatus) and disables the
            // Update Media Index Start button unless it is 2/3/4
            // (error/unknown/ready). Missing field -> NaN -> Start dead.
            CurrentAUXSrc: function() {
                var o = { DeviceSrcId: m.auxSrc.DeviceSrcId, DeviceType: m.auxSrc.DeviceType,
                          DeviceName: m.auxSrc.DeviceName, IndexStatus: m.indexState };
                return [Bootstrap.castItem("AUXSourceListItem", o)]; },
            AUXSourceList: function() { return [
                Bootstrap.castItem("AUXSourceListItem", { DeviceSrcId: 1, DeviceType: "USB1", DeviceName: m.usbName || "USB", IndexStatus: m.indexState }),
                Bootstrap.castItem("AUXSourceListItem", { DeviceSrcId: 2, DeviceType: "SD1", DeviceName: "SD Card", IndexStatus: m.indexState }),
                Bootstrap.castItem("AUXSourceListItem", { DeviceSrcId: 3, DeviceType: "BTStereo1", DeviceName: MediaUtil.btSourceName(), IndexStatus: m.indexState }),
                Bootstrap.castItem("AUXSourceListItem", { DeviceSrcId: 4, DeviceType: "LineIn", DeviceName: "Line In", IndexStatus: m.indexState })]; },
            USBConnected: function() { return true; },
            SDConnected: function() { return true; },
            BTConnected: function() { return Bootstrap.S.phone.connected; },
            GetBTMediaDeviceCount: function() { return Bootstrap.S.phone.connected ? 1 : 0; },
            GetBTMediaDeviceNameByIndex: function(i) { return MediaUtil.btSourceName(); },
            GetIndexOfBTMediaConnectedDevice: function() { return 0; },
            BTConfigStatus: function() { return [Bootstrap.castItem("BTDeviceConfig", { AVRCPSupported: true, IndexSupported: true, DeviceType: "BTStereo1", ShowInfoField: true, NextPrevious: true, PlayPause: true })]; }, // OEM ShowAVRCPSuppBT flags: title/artist + transport ; GetPosition/BrowseSupported stay off (no BT position/browse)
            AUXIndexState: function(id) { return m.indexState; },
            // BT media availability is the connected phone, not the
            // USB library (Media.as BT branch checks this before
            // SendCommands BTStereo; empty USB must not block BT,
            // and a full USB must not make a disconnected BT play).
            AUXDeviceMediaAvailable: function(id) {
                return String(id).indexOf("BTStereo") == 0
                    ? Bootstrap.S.phone.connected : m.tracks.length > 0; },
            AUXBrowseSourceID: function() { return m.auxSrc ? m.auxSrc.DeviceSrcId : 1; },
            IsAudioActive: function() { return MediaUtil.auxOpMode() == 2; },
            ACMDTCStatus: function() { return 0; },
            RACActivationStatus: function() { return 0; },
            VideoRestrictionState: function() { return 0; },
            ErrorMsg: function() { return MediaUtil.errorMsg(false); },
            MediaGrammerNotification: function() { return m.tracks.length ? 3 : 0; },
            // BT getters mirror Bootstrap.mediaAnnounce: object 12
            // (AVRCP_SUPP_BT), no USB metadata/track counts/art.
            AUXMediaObject: function() { return MediaUtil.isBtAux() ? 12 : (Bootstrap.curTrack() ? 1 : 13); },
            AUXOperationMode: function() { return MediaUtil.auxOpMode(); },
            AUXTitleName: function() { var t = Bootstrap.curTrack(); return MediaUtil.isBtAux() ? (m.btTitle || "") : (t ? t.title : ""); },
            AUXArtistName: function() { var t = Bootstrap.curTrack(); return MediaUtil.isBtAux() ? (m.btArtist || "") : (t ? t.artist : ""); },
            AUXAlbumName: function() { var t = Bootstrap.curTrack(); return MediaUtil.isBtAux() ? (m.btAlbum || "") : (t ? t.album : ""); },
            AUXGenreName: function() { var t = Bootstrap.curTrack(); return !MediaUtil.isBtAux() && t ? t.genre : ""; },
            AUXComposerName: function() { return ""; },
            AUXAuthorName: function() { return ""; },
            AUXNarratorName: function() { return ""; },
            AUXChapterName: function() { return ""; },
            AUXEpisodeName: function() { return ""; },
            AUXPodcastName: function() { return ""; },
            AUXFileName: function() { var t = Bootstrap.curTrack(); return !MediaUtil.isBtAux() && t ? t.file : ""; },
            AUXFolderName: function() { var t = Bootstrap.curTrack(); return !MediaUtil.isBtAux() && t ? t.folder : ""; },
            AUXPlaylistName: function() { return ""; },
            AUXActiveTrackNum1: function() { return !MediaUtil.isBtAux() && m.queue.length ? m.qpos + 1 : 0; },
            AUXNumberOfTracks: function() { return MediaUtil.isBtAux() ? 0 : m.queue.length; },
            AUXTotalPlaytime: function() { var t = Bootstrap.curTrack(); return MediaUtil.isBtAux() ? (m.btDuration || 0) : (t ? t.duration : 0); },
            AUXTrackPlaytime: function() { return MediaUtil.isBtAux() ? 0 : Math.floor(m.time); },
            TrackPlaytime: function() { return MediaUtil.isBtAux() ? 0 : Math.floor(m.time); },
            AUXRepeat: function() { return m.repeat; },
            AUXShuffle: function() { return m.shuffle; },
            AUXSpeed: function() { return 2; },
            // Getter gated like the event: USB/SD only, never
            // USB art served while CD/tuner/BT/LineIn is active.
            GetAlbumArt: function() { return MediaUtil.currentArt(); },
            GetListBatch: function(start, count) {
                var items = Bootstrap.browseList(), out = [];
                for (var i = start; i < Math.min(items.length, start + count); i++) out.push(items[i]);
                return out;
            },
            // AM/FM tuner (MediaData/MediaUtil; RBDS on=2, HD off=1)
            CurrentTUBand: function() { return m.band; },
            GetCurrentFreq: function() { var b = MediaUtil.radioBand(); return MediaUtil.fmtFreq(b, MediaUtil.mem(b).freq); },
            GetNumFrequencyDigits: function() { return 1; },
            CurrentPSName: function() { return MediaUtil.radioStation().ps; },
            CurrentStationName: function() { return MediaUtil.radioStation().ps; },
            CurrentSSName: function() { return ""; },
            CurrentPTYCode: function() { return MediaUtil.radioStation().pty; },
            CurrentPICode: function() { return 0; },
            CurrentStatFlags: function() { return 0; },
            SelectedPTYCodes: function() { return m.radio.ptySel; },
            GetPtyEnabledForAmericasHmi: function() { return true; },
            HDMode: function() { return m.radio.hd; }, RBDSMode: function() { return m.radio.rbds; },
            TagMode: function() { return m.radio.tag; },
            AFMode: function() { return 2; }, NEWSMode: function() { return 2; },
            TAMode: function() { return 3; }, REG: function() { return 1; },
            HDChanStatus: function() { return m.radio.hd == 2 ? 2 : 3; },
            NumofHDMulticastChans: function() { return m.radio.hd == 2 ? 1 : 0; },
            CurrentSLIndex: function() { return 0; },
            GetCurrentHDMulticast: function() { return 0; },
            RadioSeekMode2: function() { return m.seekMode; },
            RadioSeekMode: function() { return m.seekMode; },
            CurrentPreset2: function() { return MediaUtil.curPreset(); },
            GetTUPresetInfo: function() { return MediaUtil.presetInfo(); },
            RadioText: function() { return MediaUtil.radioText(); },
            HDSongTitle: function() { return MediaUtil.stationSong()[1]; },
            HDArtistName: function() { return MediaUtil.stationSong()[0]; },
            // CD (CD-Text disc, MediaData.cdDisc)
            CDCoding: function() { return 6; },
            CD_ActiveTrackNum1: function() { return m.cd.track; },
            CDNumberOfTracks: function() { return m.cdDisc.tracks.length; },
            CDMagazineSlots: function() {
                // Pure getter (investigation §1): 1 only with a real
                // disc; 0 -> native Media.NoDiscPopup(). No chime
                // side effect here (getter is polled); chime forwards
                // once per popup show in UiFixShim.wireCdNoDisc.
                return m.cdReal ? 1 : 0;
            },
            CDRepeat: function() { return m.cd.repeat; },
            CDShuffle: function() { return m.cd.shuffle; },
            CDIntroScan: function() { return m.cd.scan; },
            CDCompression: function() { return m.cd.compression; },
            CDCompressionSt: function() { return m.cd.compression; },
            CDError: function() { return 1; },
            CDDBStatus: function() { return 1; },
            CDFunctionStatus: function() { return 3; },
            CDTotalPlayTime: function() { return MediaUtil.cdTrack().duration; },
            CDTrackPlaytime: function() { return Math.floor(m.cd.time); },
            CDOperationMode: function() { return m.cd.op; },
            TrackName: function() { return MediaUtil.cdTrack().title; },
            AlbumName: function() { return m.cdDisc.album; },
            ArtistName: function() { return m.cdDisc.artist; },
            CDArtistName: function() { return m.cdDisc.artist; },
            GenreName: function() { return m.cdDisc.genre; },
            FileName: function() { return ""; }, FolderName: function() { return ""; },
            // SiriusXM (lineup/presets in MediaData)
            CurrentChanNum: function() { return MediaUtil.curChannel().num; },
            GetCurrentChanNum: function() { return MediaUtil.curChannel().num; },
            ChannelName: function() { return MediaUtil.curChannel().name; },
            CatName: function() { return MediaUtil.curChannel().cat; },
            SDARSArtistName: function() { return MediaUtil.channelSong()[0]; },
            SDARSSongTitle: function() { return MediaUtil.channelSong()[1]; },
            ESN: function() { return m.sat.esn; },
            GetChannelArt: function() { return ""; },
            Channel_Lock: function() { return 2; },
            ValidSDARSPin: function() { return true; },
            SRReplay: function() { return m.sat.replay; },
            // SIRIUSOptions.DisplayCurrSettings reads pluginStates.AlertStatus()
            // (1=enable, 2=disable); missing getter -> stub 0 -> OFF always
            // shown selected and the OFF toggle looked dead.
            AlertStatus: function() { return m.sat.alertsOn; },
            OperationMode: function() { return m.resource == 1 ? m.cd.op : m.sat.op; },
            StartEvents: function() {
                this.__eventsOn = true;
                Bootstrap.mediaAnnounce(); // AUX metadata + ResourceUpdate (unchanged)
                if (m.resource != 8) MediaUtil.announceCurrent();
                // Sync JS mirror/cluster with the actual (possibly
                // restored) source; setResource is not re-run on
                // boot, so a restored BT source otherwise left the
                // cluster showing USB.
                Bootstrap.host("sourceState", String(m.resource), String(m.band),
                    m.auxSrc ? (m.auxSrc.DeviceSrcId + "|" + m.auxSrc.DeviceType) : "");
            }
        });
        var commands = Bootstrap.makePlugin("MediaCommands", {
            AUXSetOperationMode: function(mode) {
                
                if (MediaUtil.isBtAux()) {
                    // BT transport toggles BT state only; it must
                    // never resume/seek the USB element. FF/FR have
                    // no BT position in this backend: no-op.
                    if (mode == 1 || mode == 2 || mode == 3) m.btOpMode = mode;
                    // Touchscreen BT play/pause: real AMS command.
                    if (mode == 2) Bootstrap.host("bt", "play");
                    else if (mode == 3 || mode == 1) Bootstrap.host("bt", "pause");
                    Bootstrap.mediaAnnounce();
                    return;
                }
                if (mode == 2) { // play
                    if (m.queue.length == 0 && m.tracks.length) {
                        var q = []; for (var i = 0; i < m.tracks.length; i++) q.push(i);
                        Bootstrap.mediaPlayQueue(q, 0); return;
                    }
                    m.opMode = 2; Bootstrap.host("media", "resume");
                } else if (mode == 3) { m.opMode = 3; Bootstrap.host("media", "pause"); }
                else if (mode == 1) { m.opMode = 1; Bootstrap.host("media", "stop"); }
                else if (mode == 4 || mode == 5) { Bootstrap.host("media", "seekRel", "10"); }
                else if (mode == 6 || mode == 7) { Bootstrap.host("media", "seekRel", "-10"); }
                Bootstrap.mediaAnnounce();
            },
            AUXSkipTrack: function(dir, extra) {
                
                if (MediaUtil.isBtAux()) { // AMS skip, never USB
                    if (extra == undefined)
                        Bootstrap.host("bt", dir == 2 ? "prev" : "next");
                    return;
                }
                if (extra != undefined) { // set-track form
                    var idx = Number(dir);
                    if (idx >= 0 && idx < m.queue.length) { m.qpos = idx; m.opMode = 2; Bootstrap.host("media", "play", String(Bootstrap.curTrack().index)); Bootstrap.mediaAnnounce(); }
                    return;
                }
                Bootstrap.mediaNext(dir == 2 ? -1 : 1, false);
            },
            AUXSetTrackTime: function(sec) { if (MediaUtil.isBtAux()) return; m.time = Number(sec); Bootstrap.host("media", "seek", String(sec)); },
            AUXSetRepeat: function(v) { m.repeat = v; Bootstrap.mediaFire("AUXRepeat", v); },
            AUXSetShuffle: function(v) {
                m.shuffle = v;
                if (v == 3 && m.queue.length > 1) { // shuffle all: reshuffle queue keeping current first
                    var cur = m.queue[m.qpos], rest = [];
                    for (var i = 0; i < m.queue.length; i++) if (i != m.qpos) rest.push(m.queue[i]);
                    for (var j = rest.length - 1; j > 0; j--) {
                        var k = Math.floor(Math.random() * (j + 1)), tmp = rest[j]; rest[j] = rest[k]; rest[k] = tmp;
                    }
                    m.queue = [cur].concat(rest); m.qpos = 0;
                    MediaUtil.refreshQueueKeys();
                }
                Bootstrap.mediaFire("AUXShuffle", v); Bootstrap.mediaAnnounce();
            },
            AUXSetSpeed: function(v) { Bootstrap.host("media", "rate", String(v)); },
            AUXNowPlaying: function() { Bootstrap.mediaAnnounce(); },
            GetCategories: function(srcId) {
                
                if (MediaUtil.isBtAux()) {
                    // No BT library in this backend; do not present
                    // the USB categories as Bluetooth browse.
                    Bootstrap.S.media.browseStack = [{ items: [],
                        title: MediaUtil.btSourceName(), parentId: 0, viewType: 0 }];
                    Bootstrap.setBrowse([], MediaUtil.btSourceName(), false, 0, 0);
                    return;
                }
                var cats = [["Artists", "artist"], ["Albums", "album"], ["Genres", "genre"],
                            ["Folders", "folder"], ["Tracks", "track"]];
                var items = [];
                for (var i = 0; i < cats.length; i++)
                    items.push({ Id: 100 + i, Name: cats[i][0], Playable: false,
                                 Count: cats[i][1] == "track" ? m.tracks.length : Bootstrap.uniqVals(cats[i][1]).length,
                                 __field: cats[i][1] });
                Bootstrap.S.media.browseStack = [{ items: items, title: m.usbName || "USB",
                                                   parentId: 0, viewType: 0 }];
                Bootstrap.setBrowse(items, m.usbName || "USB", false, 0, 0);
            },
            GetItems: function(srcId, itemId) {
                
                if (MediaUtil.isBtAux()) { Bootstrap.setBrowse([]); return; }
                var cur = Bootstrap.browseList(), sel = null;
                for (var i = 0; i < cur.length; i++) if (cur[i].Id == itemId) sel = cur[i];
                if (!sel) { Bootstrap.setBrowse([]); return; }
                var items = [];
                // __value rows (a specific artist/album/...) drill to
                // their tracks; check before __field or they re-list
                // the category values forever.
                if (sel.__value != undefined) {
                    var idxs = Bootstrap.tracksWhere(sel.__field, sel.__value);
                    for (var n = 0; n < idxs.length; n++)
                        items.push({ Id: 100000 + idxs[n], Name: m.tracks[idxs[n]].title, Playable: true, Count: 0, __track: idxs[n], __queue: idxs });
                } else if (sel.__field && sel.__field != "track") {
                    var vals = Bootstrap.uniqVals(sel.__field);
                    for (var j = 0; j < vals.length; j++)
                        items.push({ Id: 1000 + j, Name: vals[j], Playable: false,
                                     Count: Bootstrap.tracksWhere(sel.__field, vals[j]).length,
                                     __field: sel.__field, __value: vals[j] });
                } else if (sel.__field == "track") {
                    for (var k = 0; k < m.tracks.length; k++)
                        items.push({ Id: 100000 + k, Name: m.tracks[k].title, Playable: true, Count: 0, __track: k });
                }
                // ViewType SORT_ALPHA (2) for value/track lists so the
                // alpha-jump panel shows; categories use SORT_NONE (0).
                Bootstrap.S.media.browseStack.push({ items: items, title: sel.Name,
                                                     parentId: itemId, viewType: 2 });
                Bootstrap.setBrowse(items, sel.Name, true, itemId, 2);
            },
            GetParentList: function(parentId) {
                if (Bootstrap.S.media.browseStack.length > 1) Bootstrap.S.media.browseStack.pop();
                var top = Bootstrap.S.media.browseStack[Bootstrap.S.media.browseStack.length - 1];
                Bootstrap.setBrowse(top ? top.items : [], top ? top.title : "USB",
                    Bootstrap.S.media.browseStack.length > 1,
                    top ? top.parentId : 0, top ? top.viewType : 0);
            },
            // Alpha-jump: Device.sortFor expects the list index to jump
            // to (or -1); stub 0 always jumped to the top.
            AUXSortBy: function(letter) {
                var cur = Bootstrap.browseList(), L = String(letter).toUpperCase();
                for (var i = 0; i < cur.length; i++)
                    if (String(cur[i].Name).toUpperCase() >= L) return i;
                return -1;
            },
            PlayCurrentItem: function(itemId) {
                
                if (MediaUtil.isBtAux()) return; // USB item, not BT media
                var cur = Bootstrap.browseList(), sel = null;
                for (var i = 0; i < cur.length; i++) if (cur[i].Id == itemId) sel = cur[i];
                if (sel && sel.__track != undefined) {
                    var q = sel.__queue ? sel.__queue : null;
                    if (!q) { q = []; for (var j = 0; j < m.tracks.length; j++) q.push(j); }
                    var pos = 0;
                    for (var k = 0; k < q.length; k++) if (q[k] == sel.__track) pos = k;
                    Bootstrap.mediaPlayQueue(q, pos);
                }
            },
            AUXSortBy: function(letter) { Bootstrap.log("AUXSortBy " + letter); },
            AUXBrowseFocusState: function(v) {},
            AUXFocusState: function(v) {},
            AUXSetIndexDevice: function(id) {},
            // MPOptions Start sends AUXSetMediaIndex(START_MEDIA_INDEX=1).
            // Index states: 0 in-progress, 1 complete, 2 error,
            // 3 unknown, 4 ready. The host now does the REAL rescan
            // (announces indexing, re-reads the music folder, sends
            // the new library preserving the current track) and
            // replies hostEvent mediaIndexDone -> Bootstrap cycles
            // 1 -> 4. Fallback timer only if the host never replies,
            // so Start can never stay disabled forever.
            AUXSetMediaIndex: function(v) {
                
                if (Number(v) != 1 || m.indexState == 0) return;
                MediaUtil.mediaIndexStart();
                Bootstrap.host("mediaIndex", "start");
                var gen = (m._indexGen = (m._indexGen || 0) + 1);
                setTimeout(function() {
                    if (Bootstrap.S.media._indexGen == gen &&
                        Bootstrap.S.media.indexState == 0) {
                        Bootstrap.log("media index: host timeout, completing");
                        MediaUtil.mediaIndexDone();
                    }
                }, 600000); // hung-host safety only; box stays till done
            },
            StartUpdateMediaIndex: function(v) { this.AUXSetMediaIndex(1); },
            UpdateMediaIndex: function() { this.AUXSetMediaIndex(1); },
            USB: function(id) { MediaUtil.setAux(1, "USB1", m.usbName || "USB"); },
            SD: function(id) { MediaUtil.setAux(2, "SD1", "SD Card"); },
            BTStereo: function(id) { MediaUtil.setAux(3, "BTStereo1", MediaUtil.btSourceName()); },
            WiFi: function(id) {}, LineIn: function() { MediaUtil.setAux(4, "LineIn", "Line In"); },
            AudioVideoIn: function() { MediaUtil.setAux(5, "AVLineIn", "A/V In"); },
            Radio_AMFM: function() {
                MediaUtil.setResource(0, (MediaUtil.isFm(m.band) || MediaUtil.isAm(m.band)) ? m.band : m.lastFmBand);
            },
            CD: function() {
                if (!m.cdReal) { Bootstrap.host("cdNoDisc"); return; }
                m.cd.op = 2; MediaUtil.setResource(1, undefined);
            },
            SAT: function() { m.sat.op = 2; MediaUtil.setResource(2, MediaUtil.isSat(m.band) ? m.band : m.lastSatBand); },
            DAB: function() { MediaUtil.setResource(2, 7); },
            SetCurrTUBand: function(setBand) {
                var get = MediaUtil.getBand(setBand);
                MediaUtil.setResource(get >= 7 ? 2 : 0, get);
            },
            SDARS_SetCurrTUBand: function(setBand) {
                var get = MediaUtil.getBand(setBand);
                MediaUtil.setResource(2, MediaUtil.isSat(get) ? get : m.lastSatBand);
            },
            ON_OFF: function(v) {
                // Power-on resumes USB only on a USB/SD source,
                // never under Bluetooth Audio.
                if (v && m.resource == 8 && !MediaUtil.isBtAux()) Bootstrap.host("media", "powerOn");
                else if (!v) Bootstrap.host("media", "powerOff");
            },
            ToggleAMFMBand: function() {
                MediaUtil.setResource(0, MediaUtil.isAm(m.band) ? m.lastFmBand : m.lastAmBand);
            },
            SelectAMFMBand: function(b) { // Media.as: numAM=1, numFM=2
                MediaUtil.setResource(0, Number(b) == 1 ? m.lastAmBand : m.lastFmBand);
            },
            // AM/FM tuning + presets
            DirectTune: function(f) {
                if (MediaUtil.isSat(m.band) || m.resource == 2) MediaUtil.tuneChannel(Number(f), 0);
                else MediaUtil.tuneFreq(Number(f), 0);
            },
            SetCurrentStat: function(op, freq, pi, hd) { // AMFM direct-tune enter
                Bootstrap.log("SetCurrentStat " + op + "," + freq + "," + pi + "," + hd);
                if (Number(op) == 1) MediaUtil.tuneFreq(Number(freq), 0);
            },
            SetCurrentPreset2: function(n) { MediaUtil.selectPreset(n); },
            StorePreset: function(n) { MediaUtil.storePreset(n); },
            SetRadioSeekMode: function(mode) { MediaUtil.setSeekMode(mode); },
            GetTUPresetInfo: function(a, b, c) { Bootstrap.mediaFire("GetTUPresetInfo", MediaUtil.presetInfo()); },
            GetTagInfo: function(v) { Bootstrap.mediaFire("GetTagInfo", MediaUtil.radioText()); },
            SetRBDSMode: function(v) { m.radio.rbds = Number(v); Bootstrap.mediaFire("RBDSMode", m.radio.rbds); MediaUtil.announceTuner(); },
            SetHDMode: function(v) {
                m.radio.hd = Number(v);
                Bootstrap.mediaFire("HDMode", m.radio.hd);
                Bootstrap.mediaFire("HDChanStatus", m.radio.hd == 2 ? 2 : 3);
                Bootstrap.mediaFire("NumofHDMulticastChans", m.radio.hd == 2 ? 1 : 0);
                MediaUtil.announceTuner();
            },
            SetTagMode: function(v) { m.radio.tag = Number(v); Bootstrap.mediaFire("TagMode", m.radio.tag); },
            SetAFMode: function(v) { Bootstrap.mediaFire("AFMode", Number(v)); },
            SetNEWSMode: function(v) { Bootstrap.mediaFire("NEWSMode", Number(v)); },
            SetREG: function(v) { Bootstrap.mediaFire("REG", Number(v)); },
            SetTAMode: function(v) { Bootstrap.mediaFire("TAMode", Number(v)); },
            SetTUServiceLink: function(v) {},
            SelectPTYCodes: function(v) { m.radio.ptySel = Number(v); },
            Autostore: function() { MediaUtil.setSeekMode(12); },
            // station-list browse (FM/AMStationList.swf)
            FreezeStationList: function(v) { Bootstrap.log("FreezeStationList " + v); },
            StationListScan: function(v) { MediaUtil.setSeekMode(8); },
            GetStationList: function(type, a, b) {
                Bootstrap.log("GetStationList " + type + "," + a + "," + b);
                var band = MediaUtil.radioBand();
                var list = MediaUtil.isFm(band) ? m.fm[band] : m.am[band];
                var out = [];
                if (list) for (var i = 0; i < list.length; i++)
                    out.push({ Frequency: MediaUtil.freqIndex(band, list[i][0]),
                               StationName: list[i][1], PSName: list[i][1],
                               PTYCode: list[i][2], Index: i + 1 });
                Bootstrap.mediaFire("GetStationList", out);
            },
            SetCurrentSLStation: function(idx, b) {
                Bootstrap.log("SetCurrentSLStation " + idx + "," + b);
                var band = MediaUtil.radioBand();
                var list = MediaUtil.isFm(band) ? m.fm[band] : m.am[band];
                var i = Number(idx) - 1;
                if (list && list[i]) MediaUtil.tuneFreq(list[i][0], 0);
            },
            // CD transport (dispatch by active resource for console keys)
            SetOperationMode: function(mode) {
                if (m.resource == 1) MediaUtil.cdSetOp(mode);
                else if (m.resource == 2) Bootstrap.S.plugins["MediaCommands"].SDARS_SetOperationMode(mode);
                else Bootstrap.S.plugins["MediaCommands"].AUXSetOperationMode(mode);
            },
            SkipTrack: function(dir) {
                var d = dir == 2 ? -1 : 1;
                if (m.resource == 1) MediaUtil.cdSkip(d);
                else if (m.resource == 2) MediaUtil.seekStep(d, false);
                else if (m.resource == 0) MediaUtil.seekStep(d, false);
                else Bootstrap.mediaNext(d, false);
            },
            SetTrack: function(a, b, c) {
                Bootstrap.log("SetTrack " + a + "," + b + "," + c);
                var n = Number(a);
                if (!(n >= 1 && n <= m.cdDisc.tracks.length)) n = Number(b);
                if (n >= 1 && n <= m.cdDisc.tracks.length) MediaUtil.cdSetTrack(n);
            },
            // On-screen CD transport must reach the JS real-disc player:
            // forward every user action via host("cdTransport", action).
            CDSetRepeat: function(v) { m.cd.repeat = Number(v); Bootstrap.mediaFire("CDRepeat", m.cd.repeat);
                Bootstrap.host("cdTransport", "repeat", String(m.cd.repeat)); },
            CDSetShuffle: function(v) { m.cd.shuffle = Number(v); Bootstrap.mediaFire("CDShuffle", m.cd.shuffle);
                Bootstrap.host("cdTransport", "shuffle", String(m.cd.shuffle)); },
            CDSetIntroScan: function(v) { m.cd.scan = Number(v); Bootstrap.mediaFire("CDIntroScan", m.cd.scan);
                Bootstrap.host("cdTransport", "scan", String(m.cd.scan)); },
            CDSetTrackTime: function(v) { m.cd.time = Number(v);
                Bootstrap.host("cdTransport", "seek", String(m.cd.time));
                Bootstrap.mediaFire("CDTrackPlaytime", m.cd.time); },
            CDSetCompression: function(v) { m.cd.compression = Number(v); Bootstrap.mediaFire("CDCompressionSt", m.cd.compression); },
            PlayFirstTrackinFolder: function(a, b) { MediaUtil.cdSetTrack(1); },
            GetCDTOCData: function(a, b, c) {
                Bootstrap.log("GetCDTOCData " + a + "," + b + "," + c);
                var toc = MediaShim.cdTrackList();
                Bootstrap.mediaFire("GetCDTOCData", [0, 0, toc.length].concat(toc));
            },
            GetMPInfo: function(a, b, c, d, e, f, g) {
                Bootstrap.log("GetMPInfo " + a + "," + b + "," + c + "," + d + "," + e + "," + f + "," + g);
                // CDBrowse.rowConstructor: [folderNumber, ?, count,
                // ...MPInfoItem] (items start at index 3, count at 2;
                // bare item array rendered placeholder rows).
                var items = MediaShim.cdTrackList();
                Bootstrap.mediaFire("GetMPInfo", [0, 0, items.length].concat(items));
            },
            GetFolderName: function(a, b, c, d) { Bootstrap.mediaFire("GetFolderName", ""); },
            // SiriusXM
            SDARS_SetCurrentPreset2: function(n) { MediaUtil.selectPreset(n); },
            SDARS_StorePreset: function(n) { MediaUtil.storePreset(n); },
            SDARS_SetRadioSeekMode: function(mode) { MediaUtil.setSeekMode(mode); },
            SDARS_SkipTrack: function(dir) {
                m.sat.songSkip += dir == 2 ? -1 : 1;
                m.sat.op = 2;
                MediaUtil.announceTuner();
            },
            SDARS_SetOperationMode: function(mode) {
                mode = Number(mode);
                if (mode == 4 || mode == 5) m.sat.songSkip++;
                else if (mode == 6 || mode == 7) m.sat.songSkip--;
                m.sat.op = mode == 3 ? 3 : 2;
                Bootstrap.mediaFire("OperationMode", mode);
                MediaUtil.announceTuner();
            },
            SR_Replay: function(v) {
                m.sat.replay = Number(v);
                Bootstrap.mediaFire("SRReplay", m.sat.replay);
                if (m.sat.replay == 1) Bootstrap.mediaFire("BufferStatus", [100, 0, 0, 0, 0]);
            },
            SetCategory: function(cat) {
                
                var name = String(cat);
                var cats = MediaShim.siriusCategories();
                if (!isNaN(Number(cat)) && cats[Number(cat)]) name = cats[Number(cat)];
                m.sat.category = name;
                var band = MediaUtil.isSat(m.band) ? m.band : m.lastSatBand;
                Bootstrap.S.dm["Media.SiriusOptions.CurrSetCategory" + (band - 8)] = name;
                Bootstrap.mediaFire("CurrentCatList", MediaShim.siriusCategoryItems());
            },
            CurrentCatList: function(a, b) {
                Bootstrap.log("CurrentCatList " + a + "," + b);
                Bootstrap.mediaFire("CurrentCatList", MediaShim.siriusCategoryItems());
            },
            ChannelInfo: function(req, a, b, c, d) {
                Bootstrap.log("ChannelInfo " + req + "," + a + "," + b + "," + c + "," + d);
                if (Number(req) == 1) Bootstrap.mediaFire("ChannelInfo", MediaShim.channelGuideList());
            },
            SetAlert: function(type, a, b, c) {
                Bootstrap.log("SetAlert " + type + "," + a + "," + b + "," + c);
                var song = MediaUtil.channelSong();
                m.sat.alertList.push({ type: Number(type), artist: song[0], title: song[1] });
                Bootstrap.mediaFire("SetAlert", Number(type) == 3 ? 5 : 4);
            },
            AlertStatus: function(v) {
                m.sat.alertsOn = Number(v);
                PersistShim.schedule();
                Bootstrap.mediaFire("AlertStatus", m.sat.alertsOn);
            },
            GetESN: function(v) { Bootstrap.mediaFire("ESN", m.sat.esn); },
            InfoRefresh: function(v) { MediaUtil.announceTuner(); },
            FactoryReset: function(v) { Bootstrap.log("FactoryReset " + v); MediaUtil.announceTuner(); },
            SDARS_SendPin: function(pin) { Bootstrap.log("SDARS_SendPin"); MediaUtil.announceTuner(); },
            SDARS_SendNewPin: function(pin) { Bootstrap.log("SDARS_SendNewPin"); },
            LoadEject: function() { Bootstrap.publish("AppConsole.EJECTNODISC", true); }
        });
        return { states: states, commands: commands };
    }

}
