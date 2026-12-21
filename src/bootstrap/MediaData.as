// Fake-but-realistic tuner/CD data for the SYNC 2 shim (our code).
// Band numbers are the plugin GET enum (AMFMConst.STATION_BANDS_NUM_GET):
// 1 FM1, 2 FM2, 3 FM AST, 4 AM, 5 AM AST, 6 FM3, 9 SAT1, 10 SAT2, 11 SAT3.
// Preset Frequency encoding (Common.MediaSharedObject):
//   FM: freqMHz = 76 + index * 0.05      AM: freqKHz = 153 + index
// Station entry: [freq, psName, ptyCode, [[artist, title], ...]]
//   ptyCode = RBDS PTY (PtyCodes Americas): 1 News 3 Sports 4 Talk 5 Rock
//   6 Classic Rock 7 Adult Hits 8 Soft Rock 9 Top 40 10 Country 11 Oldies
//   14 Jazz 15 Classical 16 R&B 22 Public
// Sirius entry: [chanNum, name, category, [[artist, title], ...]]
class MediaData {
    static function fmStations() {
        var out = []; out[1] = [ // FM1
                [101.1, "101.1 FOX", 6, [["Fleetwood Mac","Go Your Own Way"],["Eagles","Hotel California"],["Boston","More Than a Feeling"]]],
                [92.3, "92.3 KISS", 9, [["Dua Lipa","Levitating"],["The Weeknd","Blinding Lights"],["Olivia Rodrigo","good 4 u"]]],
                [95.5, "95.5 BULL", 10, [["Luke Combs","Forever After All"],["Morgan Wallen","Sand in My Boots"],["Lainey Wilson","Heart Like a Truck"]]],
                [98.7, "98.7 BRZE", 8, [["Ed Sheeran","Perfect"],["Adele","Easy on Me"],["John Legend","All of Me"]]],
                [104.3, "104.3 OLD", 11, [["ABBA","Dancing Queen"],["Bee Gees","Stayin' Alive"],["Earth, Wind & Fire","September"]]],
                [107.5, "107.5 HOT", 16, [["Beyonce","Break My Soul"],["SZA","Kill Bill"],["Usher","Yeah!"]]]];
        out[2] = [ // FM2
                [88.7, "88.7 PUB", 22, [["Morning Edition","Top stories this hour"],["Fresh Air","Interview of the day"],["All Things Considered","Evening report"]]],
                [90.9, "90.9 JAZZ", 14, [["Miles Davis","So What"],["John Coltrane","Naima"],["Billie Holiday","God Bless the Child"]]],
                [93.9, "93.9 RIVR", 7, [["Tom Petty","Free Fallin'"],["Sheryl Crow","All I Wanna Do"],["Coldplay","Yellow"]]],
                [99.5, "99.5 FAN", 3, [["The Fan Morning Show","Playoff race breakdown"],["Drive Time Sports","Trade deadline talk"],["Postgame Live","Callers react"]]],
                [102.7, "102.7 STAR", 9, [["Taylor Swift","Anti-Hero"],["Harry Styles","As It Was"],["Lizzo","About Damn Time"]]],
                [106.7, "106.7 LITE", 8, [["Celine Dion","My Heart Will Go On"],["Whitney Houston","I Will Always Love You"],["Elton John","Your Song"]]]];
        out[3] = [ // FM AST (autostore)
                [92.3, "92.3 KISS", 9, [["Dua Lipa","Levitating"],["The Weeknd","Blinding Lights"],["Olivia Rodrigo","good 4 u"]]],
                [95.5, "95.5 BULL", 10, [["Luke Combs","Forever After All"],["Morgan Wallen","Sand in My Boots"],["Lainey Wilson","Heart Like a Truck"]]],
                [98.7, "98.7 BRZE", 8, [["Ed Sheeran","Perfect"],["Adele","Easy on Me"],["John Legend","All of Me"]]],
                [101.1, "101.1 FOX", 6, [["Fleetwood Mac","Go Your Own Way"],["Eagles","Hotel California"],["Boston","More Than a Feeling"]]],
                [104.3, "104.3 OLD", 11, [["ABBA","Dancing Queen"],["Bee Gees","Stayin' Alive"],["Earth, Wind & Fire","September"]]],
                [107.5, "107.5 HOT", 16, [["Beyonce","Break My Soul"],["SZA","Kill Bill"],["Usher","Yeah!"]]]];
        out[6] = [ // FM3
                [89.1, "89.1 CLSC", 15, [["Beethoven","Symphony No. 9"],["Mozart","Eine kleine Nachtmusik"],["Bach","Brandenburg Concerto No. 3"]]],
                [94.7, "94.7 ALT", 5, [["Billie Eilish","bad guy"],["Imagine Dragons","Believer"],["Arctic Monkeys","Do I Wanna Know?"]]],
                [96.3, "96.3 ROCK", 5, [["Metallica","Enter Sandman"],["AC/DC","Back in Black"],["Guns N' Roses","Sweet Child O' Mine"]]],
                [100.3, "100.3 MIX", 7, [["Maroon 5","Memories"],["Pink","Just Give Me a Reason"],["Bruno Mars","Just the Way You Are"]]],
                [103.5, "103.5 CNTRY", 10, [["Carrie Underwood","Before He Cheats"],["Blake Shelton","God's Country"],["Dolly Parton","Jolene"]]],
                [105.9, "105.9 R&B", 16, [["Alicia Keys","Fallin'"],["Mary J. Blige","Family Affair"],["Boyz II Men","End of the Road"]]]];
        return out;
    }
    static function amStations() {
        var out = []; out[4] = [ // AM
                [590, "590 FAN", 3, [["The Fan Morning Show","Playoff race breakdown"],["Drive Time Sports","Trade deadline talk"],["Postgame Live","Callers react"]]],
                [760, "760 NEWS", 1, [["Newsradio 760","Traffic and weather together"],["Newsradio 760","Top local stories"],["Newsradio 760","Business report"]]],
                [950, "950 TALK", 4, [["The Morning Talk Show","Open lines"],["Midday Talk","Your calls"],["Evening Talk","News of the day"]]],
                [1130, "1130 GAME", 3, [["The Game","Pregame show"],["The Game","Halftime report"],["The Game","Postgame wrap"]]],
                [1270, "1270 OLD", 11, [["The Temptations","My Girl"],["Sam Cooke","Twistin' the Night Away"],["The Four Tops","I Can't Help Myself"]]],
                [1500, "1500 GOSP", 19, [["Kirk Franklin","Love Theory"],["CeCe Winans","Goodness of God"],["Donnie McClurkin","Stand"]]]];
        out[5] = [ // AM AST
                [590, "590 FAN", 3, [["The Fan Morning Show","Playoff race breakdown"],["Drive Time Sports","Trade deadline talk"],["Postgame Live","Callers react"]]],
                [760, "760 NEWS", 1, [["Newsradio 760","Traffic and weather together"],["Newsradio 760","Top local stories"],["Newsradio 760","Business report"]]],
                [950, "950 TALK", 4, [["The Morning Talk Show","Open lines"],["Midday Talk","Your calls"],["Evening Talk","News of the day"]]],
                [1130, "1130 GAME", 3, [["The Game","Pregame show"],["The Game","Halftime report"],["The Game","Postgame wrap"]]],
                [1270, "1270 OLD", 11, [["The Temptations","My Girl"],["Sam Cooke","Twistin' the Night Away"],["The Four Tops","I Can't Help Myself"]]],
                [1500, "1500 GOSP", 19, [["Kirk Franklin","Love Theory"],["CeCe Winans","Goodness of God"],["Donnie McClurkin","Stand"]]]];
        return out;
    }
    static function siriusChannels() {
        return [
            [2, "SiriusXM Hits 1", "Pop", [["Taylor Swift","Anti-Hero"],["Miley Cyrus","Flowers"],["Dua Lipa","Dance the Night"]]],
            [5, "'50s on 5", "Decades", [["Elvis Presley","Jailhouse Rock"],["Chuck Berry","Johnny B. Goode"],["The Platters","Only You"]]],
            [6, "'60s on 6", "Decades", [["The Beatles","I Want to Hold Your Hand"],["The Supremes","Stop! In the Name of Love"],["The Beach Boys","Good Vibrations"]]],
            [7, "'70s on 7", "Decades", [["ABBA","Dancing Queen"],["Bee Gees","Night Fever"],["Fleetwood Mac","Dreams"]]],
            [8, "'80s on 8", "Decades", [["Michael Jackson","Billie Jean"],["Madonna","Like a Prayer"],["Bon Jovi","Livin' on a Prayer"]]],
            [9, "'90s on 9", "Decades", [["Mariah Carey","Fantasy"],["Backstreet Boys","I Want It That Way"],["Alanis Morissette","Ironic"]]],
            [10, "Pop2K", "Pop", [["Britney Spears","Toxic"],["*NSYNC","Bye Bye Bye"],["Kelly Clarkson","Since U Been Gone"]]],
            [15, "The Pulse", "Pop", [["Ed Sheeran","Shape of You"],["Adele","Hello"],["Imagine Dragons","Radioactive"]]],
            [16, "The Blend", "Pop", [["John Legend","All of Me"],["Norah Jones","Come Away with Me"],["Jason Mraz","I'm Yours"]]],
            [18, "The Beatles Channel", "Rock", [["The Beatles","Hey Jude"],["The Beatles","Let It Be"],["Paul McCartney","Maybe I'm Amazed"]]],
            [25, "Classic Rewind", "Rock", [["Journey","Don't Stop Believin'"],["REO Speedwagon","Keep On Loving You"],["Styx","Come Sail Away"]]],
            [26, "Classic Vinyl", "Rock", [["Led Zeppelin","Stairway to Heaven"],["Pink Floyd","Wish You Were Here"],["The Rolling Stones","Gimme Shelter"]]],
            [27, "Deep Tracks", "Rock", [["The Who","Baba O'Riley"],["Neil Young","Heart of Gold"],["The Band","The Weight"]]],
            [34, "Lithium", "Rock", [["Nirvana","Smells Like Teen Spirit"],["Pearl Jam","Alive"],["Soundgarden","Black Hole Sun"]]],
            [36, "Alt Nation", "Rock", [["Billie Eilish","bad guy"],["The 1975","Somebody Else"],["Tame Impala","The Less I Know the Better"]]],
            [38, "Ozzy's Boneyard", "Rock", [["Black Sabbath","Paranoid"],["Ozzy Osbourne","Crazy Train"],["Judas Priest","Breaking the Law"]]],
            [39, "Hair Nation", "Rock", [["Def Leppard","Pour Some Sugar on Me"],["Poison","Every Rose Has Its Thorn"],["Motley Crue","Kickstart My Heart"]]],
            [40, "Liquid Metal", "Rock", [["Metallica","Master of Puppets"],["Slayer","Raining Blood"],["Pantera","Walk"]]],
            [44, "Hip-Hop Nation", "Hip-Hop", [["Drake","God's Plan"],["Kendrick Lamar","HUMBLE."],["Cardi B","Bodak Yellow"]]],
            [45, "Shade 45", "Hip-Hop", [["Eminem","Lose Yourself"],["50 Cent","In da Club"],["Dr. Dre","Still D.R.E."]]],
            [46, "Backspin", "Hip-Hop", [["Run-DMC","Walk This Way"],["LL Cool J","Mama Said Knock You Out"],["Salt-N-Pepa","Push It"]]],
            [47, "Heart & Soul", "R&B", [["Alicia Keys","No One"],["John Legend","Ordinary People"],["Mary J. Blige","Be Without You"]]],
            [48, "The Heat", "R&B", [["Beyonce","Crazy in Love"],["Usher","Yeah!"],["Rihanna","Umbrella"]]],
            [49, "Soul Town", "R&B", [["Marvin Gaye","What's Going On"],["Aretha Franklin","Respect"],["Stevie Wonder","Superstition"]]],
            [50, "The Groove", "R&B", [["Earth, Wind & Fire","Boogie Wonderland"],["Chic","Le Freak"],["Michael Jackson","Rock with You"]]],
            [53, "BPM", "Dance", [["Calvin Harris","Summer"],["David Guetta","Titanium"],["Avicii","Wake Me Up"]]],
            [56, "The Highway", "Country", [["Luke Combs","Beautiful Crazy"],["Morgan Wallen","Whiskey Glasses"],["Maren Morris","The Bones"]]],
            [57, "Y2Kountry", "Country", [["Shania Twain","Man! I Feel Like a Woman!"],["Tim McGraw","Live Like You Were Dying"],["Carrie Underwood","Jesus, Take the Wheel"]]],
            [58, "Prime Country", "Country", [["George Strait","Amarillo by Morning"],["Alan Jackson","Chattahoochee"],["Reba McEntire","Fancy"]]],
            [59, "Willie's Roadhouse", "Country", [["Willie Nelson","On the Road Again"],["Johnny Cash","Ring of Fire"],["Patsy Cline","Crazy"]]],
            [60, "Outlaw Country", "Country", [["Waylon Jennings","Luckenbach, Texas"],["Merle Haggard","Mama Tried"],["Chris Stapleton","Tennessee Whiskey"]]],
            [63, "The Message", "Christian", [["MercyMe","I Can Only Imagine"],["Chris Tomlin","How Great Is Our God"],["Lauren Daigle","You Say"]]],
            [66, "Watercolors", "Jazz", [["Kenny G","Songbird"],["George Benson","Breezin'"],["Boney James","Sweet Thing"]]],
            [67, "Real Jazz", "Jazz", [["Miles Davis","So What"],["John Coltrane","My Favorite Things"],["Duke Ellington","Take the 'A' Train"]]],
            [70, "B.B. King's Bluesville", "Blues", [["B.B. King","The Thrill Is Gone"],["Stevie Ray Vaughan","Pride and Joy"],["Muddy Waters","Hoochie Coochie Man"]]],
            [71, "Siriusly Sinatra", "Standards", [["Frank Sinatra","Fly Me to the Moon"],["Dean Martin","That's Amore"],["Tony Bennett","I Left My Heart in San Francisco"]]],
            [76, "Symphony Hall", "Classical", [["Beethoven","Symphony No. 5"],["Mozart","Eine kleine Nachtmusik"],["Tchaikovsky","1812 Overture"]]],
            [78, "Kids Place Live", "Kids & Family", [["Kids Place Live","The Absolutely Mindy Show"],["Kids Place Live","Story time"],["Kids Place Live","Sing-along favorites"]]],
            [81, "ESPN Radio", "Sports", [["ESPN Radio","SportsCenter AllNight"],["ESPN Radio","First Take"],["ESPN Radio","The Dan Le Batard Show"]]],
            [82, "Mad Dog Sports Radio", "Sports", [["Christopher Russo","Mad Dog Unleashed"],["Mad Dog Sports Radio","Morning Men"],["Mad Dog Sports Radio","Press Coverage"]]],
            [88, "SiriusXM NFL Radio", "Sports", [["NFL Radio","The Opening Drive"],["NFL Radio","Movin' the Chains"],["NFL Radio","Late Hits"]]],
            [95, "Comedy Central Radio", "Comedy", [["Comedy Central Radio","Stand-up spotlight"],["Comedy Central Radio","The Daily Show clips"],["Comedy Central Radio","Roast replays"]]],
            [97, "Jeff & Larry's Comedy Roundup", "Comedy", [["Jeff Foxworthy","You Might Be a Redneck"],["Larry the Cable Guy","Git-R-Done"],["Bill Engvall","Here's Your Sign"]]],
            [100, "Howard 100", "Talk & Entertainment", [["The Howard Stern Show","Live from the studio"],["The Howard Stern Show","Celebrity interview"],["The Howard Stern Show","Wrap Up Show"]]],
            [101, "Howard 101", "Talk & Entertainment", [["Howard 101","Stern Show replays"],["Howard 101","Specials"],["Howard 101","Best of the week"]]],
            [102, "Radio Andy", "Talk & Entertainment", [["Andy Cohen","Andy Cohen Live"],["Radio Andy","Reality Checked"],["Radio Andy","Deep & Shallow"]]],
            [114, "FOX News Channel", "News", [["FOX News","FOX & Friends"],["FOX News","The Five"],["FOX News","Hannity"]]],
            [115, "FOX Business", "News", [["FOX Business","Mornings with Maria"],["FOX Business","Varney & Co."],["FOX Business","Making Money"]]],
            [116, "CNN", "News", [["CNN","CNN News Central"],["CNN","The Lead"],["CNN","Anderson Cooper 360"]]],
            [117, "MSNBC", "News", [["MSNBC","Morning Joe"],["MSNBC","Deadline: White House"],["MSNBC","The Rachel Maddow Show"]]],
            [118, "BBC World Service", "News", [["BBC World Service","Newshour"],["BBC World Service","The World Today"],["BBC World Service","Outlook"]]],
            [122, "NPR Now", "News", [["NPR","Morning Edition"],["NPR","All Things Considered"],["NPR","Fresh Air"]]],
            [124, "POTUS", "Talk & Entertainment", [["POTUS","The Briefing"],["POTUS","Politics of the United States"],["POTUS","Press pool coverage"]]],
            [184, "SiriusXM Preview", "Preview", [["SiriusXM Preview","Channel guide and offers"],["SiriusXM Preview","Weather and emergency info"],["SiriusXM Preview","How to subscribe"]]]
        ];
    }
    // SAT preset banks: channel numbers per band (GET 9/10/11)
    static function satPresets() {
        var out = [];
        out[9] = [2, 8, 25, 36, 44, 56];
        out[10] = [6, 15, 34, 47, 58, 66];
        out[11] = [26, 39, 49, 60, 100, 114];
        return out;
    }
    static function noDisc() {
        // Resource.Media.CD.2 / CD.40 wording: "No disc" / "No disc in drive"
        return { artist: "", album: "No disc", genre: "", tracks: [] };
    }
    static function cdDisc() {
        return { artist: "ABBA", album: "ABBA Gold: Greatest Hits", genre: "Pop",
            tracks: [
                ["Dancing Queen", 231], ["Knowing Me, Knowing You", 242],
                ["Take a Chance on Me", 245], ["Mamma Mia", 213],
                ["Lay All Your Love on Me", 274], ["Super Trouper", 253],
                ["I Have a Dream", 284], ["The Winner Takes It All", 295],
                ["Money, Money, Money", 186], ["SOS", 202],
                ["Chiquitita", 326], ["Fernando", 254]] };
    }
    static function init(m) {
        if (m.tuner) return;
        m.fm = MediaData.fmStations();
        m.am = MediaData.amStations();
        m.sirius = MediaData.siriusChannels();
        m.satPresetChans = MediaData.satPresets();
        // Preserve a real disc announced before init (cdDisc hostEvent
        // racing plugin build): wiping it here left cdReal=false with
        // a disc present and no re-announce until JS noticed desync.
        if (!m.cdDisc) { m.cdDisc = MediaData.noDisc(); m.cdReal = false; m.cdArt = ""; }
        // per-band memory: current freq/chan + active preset (31 = none)
        m.tuner = [];
        m.tuner[1] = { freq: 101.1, preset: 1 }; m.tuner[2] = { freq: 93.9, preset: 3 };
        m.tuner[3] = { freq: 95.5, preset: 2 };   m.tuner[6] = { freq: 94.7, preset: 2 };
        m.tuner[4] = { freq: 760, preset: 2 };    m.tuner[5] = { freq: 950, preset: 3 };
        m.tuner[9] = { chan: 2, preset: 1 };      m.tuner[10] = { chan: 15, preset: 2 };
        m.tuner[11] = { chan: 26, preset: 1 };
        m.lastFmBand = 1; m.lastAmBand = 4; m.lastSatBand = 9;
        m.seekMode = 1;               // SETRADIOSEEK_SEEKOFF
        m.scanTick = 0;
        m.radio = { rbds: 2, hd: 1, tag: 1, ptySel: 0 }; // RBDS on, HD off, tag off
        m.sat = { op: 2, replay: 2, category: "All Channels", songSkip: 0,
                  esn: "012345678901", alertsOn: 1, alertList: [] };
        m.cd = { track: 1, op: 2, time: 0, repeat: 2, shuffle: 2, scan: 2,
                 compression: 1 };
        m.usbName = m.deviceName || "USB";
        m.songBucket = -1;
    }
}
