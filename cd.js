'use strict';
/* Real audio CD support for the SYNC 2 fake-backend host.
 *
 * Route chosen (see cd/README.md for the full comparison): rip-and-stream.
 * A PowerShell helper (source cd/cd-helper.ps1, embedded in this
 * file and materialised to the temp cache at runtime so it deploys
 * with the asar; Windows built-ins only, no admin) detects the disc from its Track##.cda stubs and reads raw CD-DA sectors
 * via IOCTL_CDROM_RAW_READ into a temp WAV whose header carries the exact
 * final size. server.js streams that growing file to the existing
 * <audio> element, so CD playback keeps the WebAudio EQ chain, volume and
 * prompt ducking that MCI cdaudio / WMP COM playback would bypass.
 * Ripped tracks are cached in the OS temp dir for the current disc only
 * (deleted when the disc changes) so replays/seeks are instant and the
 * next track can pre-rip while the current one plays.
 *
 * Env: SYNC_CD_DRIVE=E:  pin a drive letter
 *      SYNC_CD_HELPER=path exact cd-helper.ps1 (diagnosis override;
 *                          default: embedded helper, temp cache)
 *      SYNC_CD_CACHE=dir temp cache location (default os.tmpdir()/sync2-cd)
 *      SYNC_CD_NO_MB=1   never query MusicBrainz for track names
 *      SYNC_CD_FAKE=1    synthetic disc + generated WAVs (Linux dev/test)
 */
const fs = require('fs'), path = require('path'), os = require('os'),
      crypto = require('crypto'), https = require('https');
const { spawn } = require('child_process');

const SECTOR_BYTES = 2352, FRAMES_PER_SEC = 75;
const HELPER_DLL = 'sync-cd-helper-v2.dll'; // bump when helper C# changes

/* Embedded CD helper: the exact cd/cd-helper.ps1 source, base64.
 * The app materialises it into its temp cache at runtime
 * (cd-helper-<sha256:12>.ps1) and runs that, so CD fixes deploy
 * with the asar alone -- no external .ps1 beside the app to copy
 * or go stale. Hash-named: a changed helper is a new filename,
 * never a stale cache hit. Regenerate this block whenever
 * cd/cd-helper.ps1 changes (test/cd-detect.mjs asserts the embedded
 * bytes hash to HELPER_SOURCE_SHA256 and match the .ps1 in repo).
 * sha256=65c122d343ef9820f48e49818ba83f7596ffc42898a9cae21979ac0e01851d17 */
const HELPER_SOURCE_SHA256 = '65c122d343ef9820f48e49818ba83f7596ffc42898a9cae21979ac0e01851d17';
const HELPER_SOURCE_B64 =
  'IyBTWU5DIDIgaG9zdCAtIHJlYWwgYXVkaW8gQ0QgaGVscGVyIChXaW5kb3dzIGJ1aWx0LWlucyBv' +
  'bmx5LCBubyBhZG1pbikuCiMgU3Bhd25lZCBieSBzZXJ2ZXIuanMgKGNkLmpzKSBhczoKIyAgIHBv' +
  'd2Vyc2hlbGwuZXhlIC1Ob1Byb2ZpbGUgLU5vbkludGVyYWN0aXZlIC1FeGVjdXRpb25Qb2xpY3kg' +
  'QnlwYXNzIGAKIyAgICAgLUZpbGUgY2QtaGVscGVyLnBzMSAtTW9kZSBzdGF0dXN8cmlwfGVqZWN0' +
  'IFstRHJpdmUgRTpdIFsuLi5dCiMKIyBNb2RlczoKIyAgIHN0YXR1cyAgRW51bWVyYXRlIENELVJP' +
  'TSBkcml2ZXM7IGZvciBhbiBhdWRpbyBDRCBwYXJzZSB0aGUgVHJhY2sjIy5jZGEKIyAgICAgICAg' +
  'ICAgc3R1YnMgV2luZG93cyBzeW50aGVzaXNlcyAoNDQtYnl0ZSBSSUZGL0NEREE6IHRyYWNrIG51' +
  'bWJlciBhdAojICAgICAgICAgICAweDE2LCBzdGFydCBmcmFtZSBhdCAweDFDLCBsZW5ndGggaW4g' +
  'ZnJhbWVzIGF0IDB4MjA7IDc1CiMgICAgICAgICAgIGZyYW1lcy9zZWMsIHN0YXJ0IGZyYW1lIGlz' +
  'IGFic29sdXRlID0gTEJBICsgMTUwKSBhbmQgcmVhZCB0aGUKIyAgICAgICAgICAgcmF3IFRPQyB2' +
  'aWEgSU9DVExfQ0RST01fUkVBRF9UT0MuIEVtaXRzIGEgZGV0ZWN0aW9uIEpTT04KIyAgICAgICAg' +
  'ICAgbGluZSBGSVJTVCAoZHJpdmVzLy5jZGEgdHJhY2tzLCB0b2NQZW5kaW5nPTEgd2hlbiBhIFRP' +
  'QwojICAgICAgICAgICBwcm9iZSBmb2xsb3dzKSwgdGhlbiBhIHNlY29uZCBsaW5lIHdpdGggdGhl' +
  'IFRPQywgc28gdGhlCiMgICAgICAgICAgIHNsb3cgZmlyc3QgQyMgY29tcGlsZSBjYW4gbmV2ZXIg' +
  'Z2F0ZSBkaXNjIGRldGVjdGlvbiAtLQojICAgICAgICAgICBjZC5qcyBwYXJzZXMgdGhlIGxhc3Qg' +
  'dmFsaWQgbGluZSBhbmQga2VlcHMgdGhlIGRldGVjdGlvbgojICAgICAgICAgICBsaW5lIGlmIHRo' +
  'ZSBUT0Mgc3RhZ2UgaXMga2lsbGVkIGJ5IGl0cyB0aW1lb3V0LgojICAgICAgICAgICBBIHJlYWR5' +
  'IGRyaXZlIHdpdGggbm8gLmNkYSB0cmFja3MgaXMgVE9DLXByb2JlZCB0b286CiMgICAgICAgICAg' +
  'IGVuaGFuY2VkL21peGVkLW1vZGUgZGlzY3MgbW91bnQgdGhlaXIgZGF0YSBzZXNzaW9uIGluCiMg' +
  'ICAgICAgICAgIFdpbmRvd3MgYW5kIGhpZGUgdGhlIC5jZGEgc3R1YnMsIGJ1dCB0aGUgVE9DIHN0' +
  'aWxsIGxpc3RzCiMgICAgICAgICAgIHRoZSBhdWRpbyB0cmFja3MgKGNkLmpzIHN5bnRoZXNpc2Vz' +
  'IHRyYWNrcyBmcm9tIGl0OyBhCiMgICAgICAgICAgIGRhdGEtb25seSBUT0Mgc3RpbGwgbWVhbnMg' +
  'bm8gYXVkaW8gZGlzYykuCiMgICAgICAgICAgIE5PVEU6IG5vIEMjIGlzIGNvbXBpbGVkIHdoZW4g' +
  'bm8gZGlzYyBpcyByZWFkeSwgc28gdGhlCiMgICAgICAgICAgIGlkbGUgKGVtcHR5LWRyaXZlKSBw' +
  'b2xsIHN0YXlzIGNoZWFwLgojICAgcmlwICAgICBSZWFkIHJhdyBDRC1EQSBzZWN0b3JzIChJT0NU' +
  'TF9DRFJPTV9SQVdfUkVBRCwgVHJhY2tNb2RlPUNEREEsCiMgICAgICAgICAgIERpc2tPZmZzZXQg' +
  'PSBMQkEgKiAyMDQ4LCAyMzUyIGJ5dGVzL3NlY3RvciBvdXQpIGFuZCB3cml0ZSBhCiMgICAgICAg' +
  'ICAgIFdBViBmaWxlIHdob3NlIGhlYWRlciBhbHJlYWR5IGNhcnJpZXMgdGhlIGV4YWN0IGZpbmFs' +
  'IHNpemUsCiMgICAgICAgICAgIHNvIHRoZSBicm93c2VyIGNhbiBzdHJlYW0gdGhlIGdyb3dpbmcg' +
  'ZmlsZS4gUHJvZ3Jlc3MgbGluZXMKIyAgICAgICAgICAgIlBST0dSRVNTIDxzZWN0b3JzRG9uZT4g' +
  'PGVycm9yU2VjdG9ycz4iIG9uIHN0ZG91dCwgdGhlbgojICAgICAgICAgICAiRE9ORSA8c2VjdG9y' +
  'cz4gPGVycm9yU2VjdG9ycz4iLiBVbnJlYWRhYmxlIHNlY3RvcnMgYXJlCiMgICAgICAgICAgIHJl' +
  'dHJpZWQgc2luZ2x5LCB0aGVuIHplcm8tZmlsbGVkIChzaWxlbmNlKSBzbyBvbmUgc2NyYXRjaAoj' +
  'ICAgICAgICAgICBuZXZlciBraWxscyBhIHRyYWNrLgojICAgZWplY3QgICBNQ0kgInNldCA8ZHJp' +
  'dmU+IGRvb3Igb3BlbiIgKHdpbm1tOyBzdGlsbCBzaGlwcyB3aXRoIFdpbjExKS4KIwojIFRoZSBD' +
  'IyBiZWxvdyBpcyBjb21waWxlZCBhdCBydW50aW1lIHdpdGggQWRkLVR5cGUgKGluLWJveCAuTkVU' +
  'CiMgRnJhbWV3b3JrIGNvbXBpbGVyLCB1c2VyLWxldmVsLCBub3RoaW5nIGluc3RhbGxlZCkuIFdo' +
  'ZW4gLURsbCBwb2ludHMKIyBhdCBhIHdyaXRhYmxlIHBhdGggdGhlIGNvbXBpbGVkIGFzc2VtYmx5' +
  'IGlzIGNhY2hlZCB0aGVyZSBhbmQgcmV1c2VkLAojIHdoaWNoIGtlZXBzIHJpcCBzdGFydC11cCBm' +
  'YXN0IGFmdGVyIHRoZSBmaXJzdCBkaXNjLiBCdW1wIHRoZSBkbGwKIyBmaWxlbmFtZSBpbiBjZC5q' +
  'cyAoSEVMUEVSX0RMTCkgd2hlbmV2ZXIgdGhlIEMjIGNoYW5nZXMuCnBhcmFtKAogIFtzdHJpbmdd' +
  'JE1vZGUgPSAnc3RhdHVzJywKICBbc3RyaW5nXSREcml2ZSA9ICcnLAogIFtsb25nXSRTdGFydExi' +
  'YSA9IDAsCiAgW2xvbmddJFNlY3RvcnMgPSAwLAogIFtzdHJpbmddJE91dCA9ICcnLAogIFtzdHJp' +
  'bmddJERsbCA9ICcnLAogIFtpbnRdJFByb2JlTm90UmVhZHkgPSAwCikKJEVycm9yQWN0aW9uUHJl' +
  'ZmVyZW5jZSA9ICdTdG9wJwoKJHNjcmlwdDpTeW5jQ2RTb3VyY2UgPSBAJwp1c2luZyBTeXN0ZW07' +
  'CnVzaW5nIFN5c3RlbS5JTzsKdXNpbmcgU3lzdGVtLlJ1bnRpbWUuSW50ZXJvcFNlcnZpY2VzOwp1' +
  'c2luZyBTeXN0ZW0uVGhyZWFkaW5nOwoKcHVibGljIHN0YXRpYyBjbGFzcyBTeW5jQ2QKewogICAg' +
  'W0RsbEltcG9ydCgia2VybmVsMzIuZGxsIiwgU2V0TGFzdEVycm9yID0gdHJ1ZSwgQ2hhclNldCA9' +
  'IENoYXJTZXQuVW5pY29kZSldCiAgICBzdGF0aWMgZXh0ZXJuIEludFB0ciBDcmVhdGVGaWxlKHN0' +
  'cmluZyBuYW1lLCB1aW50IGFjY2VzcywgdWludCBzaGFyZSwKICAgICAgICBJbnRQdHIgc2VjLCB1' +
  'aW50IGRpc3AsIHVpbnQgZmxhZ3MsIEludFB0ciB0bXBsKTsKICAgIFtEbGxJbXBvcnQoImtlcm5l' +
  'bDMyLmRsbCIsIFNldExhc3RFcnJvciA9IHRydWUpXQogICAgc3RhdGljIGV4dGVybiBib29sIERl' +
  'dmljZUlvQ29udHJvbChJbnRQdHIgaCwgdWludCBjb2RlLCBieXRlW10gaW5CdWYsCiAgICAgICAg' +
  'dWludCBpblNpemUsIGJ5dGVbXSBvdXRCdWYsIHVpbnQgb3V0U2l6ZSwgb3V0IHVpbnQgcmV0dXJu' +
  'ZWQsCiAgICAgICAgSW50UHRyIG92ZXJsYXBwZWQpOwogICAgW0RsbEltcG9ydCgia2VybmVsMzIu' +
  'ZGxsIiwgU2V0TGFzdEVycm9yID0gdHJ1ZSldCiAgICBzdGF0aWMgZXh0ZXJuIGJvb2wgQ2xvc2VI' +
  'YW5kbGUoSW50UHRyIGgpOwogICAgW0RsbEltcG9ydCgid2lubW0uZGxsIiwgQ2hhclNldCA9IENo' +
  'YXJTZXQuVW5pY29kZSldCiAgICBzdGF0aWMgZXh0ZXJuIHVpbnQgbWNpU2VuZFN0cmluZyhzdHJp' +
  'bmcgY21kLCBJbnRQdHIgcmV0LCB1aW50IGxlbiwgSW50UHRyIGNiKTsKCiAgICBjb25zdCB1aW50' +
  'IElPQ1RMX0NEUk9NX1JFQURfVE9DID0gMHgwMDAyNDAwMHU7CiAgICBjb25zdCB1aW50IElPQ1RM' +
  'X0NEUk9NX1JFQURfVE9DX0VYID0gMHgwMDAyNDA1NHU7CiAgICBjb25zdCB1aW50IElPQ1RMX0NE' +
  'Uk9NX1JBV19SRUFEID0gMHgwMDAyNDAzRXU7CiAgICBjb25zdCBpbnQgU0VDVE9SX0JZVEVTID0g' +
  'MjM1MjsgICAgICAgICAgLy8gNDQxMDAgSHogKiAyIGNoICogMiBCIC8gNzUgZnBzCiAgICBjb25z' +
  'dCBpbnQgQ0hVTktfU0VDVE9SUyA9IDI2OyAgICAgICAgICAgLy8gMjYqMjM1MiA9IDYxMTUyIEIs' +
  'IHVuZGVyIDY0IEtCCgogICAgc3RhdGljIEludFB0ciBPcGVuRHJpdmUoc3RyaW5nIGRyaXZlKQog' +
  'ICAgewogICAgICAgIC8vIGRyaXZlIGlzIGxpa2UgIkU6IjsgZGV2aWNlIHBhdGggaXMgXFwuXEU6' +
  'CiAgICAgICAgSW50UHRyIGggPSBDcmVhdGVGaWxlKCJcXFxcLlxcIiArIGRyaXZlLCAweDgwMDAw' +
  'MDAwdSwgMHgwMDAwMDAwM3UsCiAgICAgICAgICAgIEludFB0ci5aZXJvLCAzdSwgMHUsIEludFB0' +
  'ci5aZXJvKTsKICAgICAgICBpZiAoaCA9PSBuZXcgSW50UHRyKC0xKSkKICAgICAgICAgICAgdGhy' +
  'b3cgbmV3IEV4Y2VwdGlvbigiQ3JlYXRlRmlsZSAiICsgZHJpdmUgKyAiIGZhaWxlZCwgV2luMzIg' +
  'ZXJyb3IgIgogICAgICAgICAgICAgICAgKyBNYXJzaGFsLkdldExhc3RXaW4zMkVycm9yKCkpOwog' +
  'ICAgICAgIHJldHVybiBoOwogICAgfQoKICAgIC8vIFJhdyBDRFJPTV9UT0M6IExlbmd0aFsyXSwg' +
  'Rmlyc3RUcmFjaywgTGFzdFRyYWNrLCB0aGVuIDgtYnl0ZQogICAgLy8gVFJBQ0tfREFUQSBlbnRy' +
  'aWVzIChSZXNlcnZlZCwgQ29udHJvbC9BZHIsIFRyYWNrTnVtYmVyLCBSZXNlcnZlZDEsCiAgICAv' +
  'LyBBZGRyZXNzWzRdKS4gUmV0dXJuZWQgdmVyYmF0aW07IGNkLmpzIGludGVycHJldHMgKyBjcm9z' +
  'cy1jaGVja3MgaXQKICAgIC8vIGFnYWluc3QgdGhlIC5jZGEgc3R1YnMgYmVmb3JlIHRydXN0aW5n' +
  'IGFueSBvZiBpdC4KICAgIHB1YmxpYyBzdGF0aWMgYnl0ZVtdIFJlYWRUb2Moc3RyaW5nIGRyaXZl' +
  'KQogICAgewogICAgICAgIC8vIFJFQURfVE9DX0VYIGZvcm1hdCBUT0MsIE1zZj0xLCBTZXNzaW9u' +
  'VHJhY2s9MTogcmV0dXJucyBUT0MKICAgICAgICAvLyBmb3IgQUxMIHNlc3Npb25zIChlbmhhbmNl' +
  'ZCBDRCBhdWRpbyBzZXNzaW9uIGluY2x1ZGVkKS4KICAgICAgICAvLyBPYnNvbGV0ZSBSRUFEX1RP' +
  'QyBpcyBmYWxsYmFjayBvbmx5LiBSZXR1cm5zIG1ldGhvZCBpbgogICAgICAgIC8vIExhc3RUb2NN' +
  'ZXRob2Qgc28gY2QuanMgZGlhZ25vc3RpY3Mgc2hvdyB3aGljaCBwYXRoIHdvcmtlZC4KICAgICAg' +
  'ICBJbnRQdHIgaCA9IE9wZW5Ecml2ZShkcml2ZSk7CiAgICAgICAgdHJ5CiAgICAgICAgewogICAg' +
  'ICAgICAgICBieXRlW10gYnVmID0gbmV3IGJ5dGVbODA0XTsgICAgIC8vIDQgKyAxMDAgKiA4CiAg' +
  'ICAgICAgICAgIHVpbnQgcmV0OwogICAgICAgICAgICBieXRlW10gaW5CdWYgPSBuZXcgYnl0ZVtd' +
  'IHsgMHg4MCwgMSwgMCwgMCB9OwogICAgICAgICAgICBpZiAoRGV2aWNlSW9Db250cm9sKGgsIElP' +
  'Q1RMX0NEUk9NX1JFQURfVE9DX0VYLCBpbkJ1ZiwgNCwgYnVmLAogICAgICAgICAgICAgICAgICAg' +
  'ICh1aW50KWJ1Zi5MZW5ndGgsIG91dCByZXQsIEludFB0ci5aZXJvKSAmJiByZXQgPj0gNCkKICAg' +
  'ICAgICAgICAgewogICAgICAgICAgICAgICAgTGFzdFRvY01ldGhvZCA9ICJSRUFEX1RPQ19FWCI7' +
  'CiAgICAgICAgICAgICAgICBieXRlW10gdG9jID0gbmV3IGJ5dGVbcmV0XTsKICAgICAgICAgICAg' +
  'ICAgIEFycmF5LkNvcHkoYnVmLCB0b2MsIChpbnQpcmV0KTsKICAgICAgICAgICAgICAgIHJldHVy' +
  'biB0b2M7CiAgICAgICAgICAgIH0KICAgICAgICAgICAgaW50IGV4RXJyID0gTWFyc2hhbC5HZXRM' +
  'YXN0V2luMzJFcnJvcigpOwogICAgICAgICAgICBpZiAoIURldmljZUlvQ29udHJvbChoLCBJT0NU' +
  'TF9DRFJPTV9SRUFEX1RPQywgbnVsbCwgMCwgYnVmLAogICAgICAgICAgICAgICAgICAgICh1aW50' +
  'KWJ1Zi5MZW5ndGgsIG91dCByZXQsIEludFB0ci5aZXJvKSkKICAgICAgICAgICAgICAgIHRocm93' +
  'IG5ldyBFeGNlcHRpb24oIlJFQURfVE9DX0VYIGZhaWxlZCBXaW4zMiAiICsgZXhFcnIgKwogICAg' +
  'ICAgICAgICAgICAgICAgICI7IElPQ1RMX0NEUk9NX1JFQURfVE9DIGZhaWxlZCwgV2luMzIgZXJy' +
  'b3IgIgogICAgICAgICAgICAgICAgICAgICsgTWFyc2hhbC5HZXRMYXN0V2luMzJFcnJvcigpKTsK' +
  'ICAgICAgICAgICAgaWYgKHJldCA8IDQpIHRocm93IG5ldyBFeGNlcHRpb24oIlRPQyB0b28gc2hv' +
  'cnQ6ICIgKyByZXQpOwogICAgICAgICAgICBMYXN0VG9jTWV0aG9kID0gIlJFQURfVE9DKGZhbGxi' +
  'YWNrLEVYIGVyciAiICsgZXhFcnIgKyAiKSI7CiAgICAgICAgICAgIGJ5dGVbXSB0b2MyID0gbmV3' +
  'IGJ5dGVbcmV0XTsKICAgICAgICAgICAgQXJyYXkuQ29weShidWYsIHRvYzIsIChpbnQpcmV0KTsK' +
  'ICAgICAgICAgICAgcmV0dXJuIHRvYzI7CiAgICAgICAgfQogICAgICAgIGZpbmFsbHkgeyBDbG9z' +
  'ZUhhbmRsZShoKTsgfQogICAgfQogICAgcHVibGljIHN0YXRpYyBzdHJpbmcgTGFzdFRvY01ldGhv' +
  'ZCA9ICIiOwoKICAgIHN0YXRpYyBib29sIFJhd1JlYWQoSW50UHRyIGgsIGxvbmcgbGJhLCBpbnQg' +
  'c2VjdG9ycywgYnl0ZVtdIGJ1ZikKICAgIHsKICAgICAgICAvLyBSQVdfUkVBRF9JTkZPIHsgTEFS' +
  'R0VfSU5URUdFUiBEaXNrT2Zmc2V0OyBVTE9ORyBTZWN0b3JDb3VudDsKICAgICAgICAvLyAgICAg' +
  'ICAgICAgICAgICAgVFJBQ0tfTU9ERV9UWVBFIFRyYWNrTW9kZTsgfSAgKDE2IGJ5dGVzIHcvIHBh' +
  'ZGRpbmcpCiAgICAgICAgLy8gRGlza09mZnNldCBpcyBMQkEgKiAyMDQ4IGV2ZW4gdGhvdWdoIHNl' +
  'Y3RvcnMgcmV0dXJuIDIzNTIgYnl0ZXMuCiAgICAgICAgYnl0ZVtdIGluQnVmID0gbmV3IGJ5dGVb' +
  'MTZdOwogICAgICAgIEJpdENvbnZlcnRlci5HZXRCeXRlcyhsYmEgKiAyMDQ4TCkuQ29weVRvKGlu' +
  'QnVmLCAwKTsKICAgICAgICBCaXRDb252ZXJ0ZXIuR2V0Qnl0ZXMoKHVpbnQpc2VjdG9ycykuQ29w' +
  'eVRvKGluQnVmLCA4KTsKICAgICAgICBCaXRDb252ZXJ0ZXIuR2V0Qnl0ZXMoMikuQ29weVRvKGlu' +
  'QnVmLCAxMik7ICAgLy8gQ0REQQogICAgICAgIHVpbnQgcmV0OwogICAgICAgIGJvb2wgb2sgPSBE' +
  'ZXZpY2VJb0NvbnRyb2woaCwgSU9DVExfQ0RST01fUkFXX1JFQUQsIGluQnVmLCAxNiwgYnVmLAog' +
  'ICAgICAgICAgICAodWludCkoc2VjdG9ycyAqIFNFQ1RPUl9CWVRFUyksIG91dCByZXQsIEludFB0' +
  'ci5aZXJvKTsKICAgICAgICByZXR1cm4gb2sgJiYgcmV0ID09ICh1aW50KShzZWN0b3JzICogU0VD' +
  'VE9SX0JZVEVTKTsKICAgIH0KCiAgICBzdGF0aWMgdm9pZCBXcml0ZVdhdkhlYWRlcihTdHJlYW0g' +
  'cywgbG9uZyBkYXRhQnl0ZXMpCiAgICB7CiAgICAgICAgQmluYXJ5V3JpdGVyIHcgPSBuZXcgQmlu' +
  'YXJ5V3JpdGVyKHMpOwogICAgICAgIHcuV3JpdGUobmV3IGNoYXJbXSB7ICdSJywgJ0knLCAnRics' +
  'ICdGJyB9KTsKICAgICAgICB3LldyaXRlKCh1aW50KSgzNiArIGRhdGFCeXRlcykpOwogICAgICAg' +
  'IHcuV3JpdGUobmV3IGNoYXJbXSB7ICdXJywgJ0EnLCAnVicsICdFJyB9KTsKICAgICAgICB3Lldy' +
  'aXRlKG5ldyBjaGFyW10geyAnZicsICdtJywgJ3QnLCAnICcgfSk7CiAgICAgICAgdy5Xcml0ZSgo' +
  'dWludCkxNik7ICAgICAgICAgICAgICAgICAgLy8gZm10IGNodW5rIHNpemUKICAgICAgICB3Lldy' +
  'aXRlKCh1c2hvcnQpMSk7ICAgICAgICAgICAgICAgICAvLyBQQ00KICAgICAgICB3LldyaXRlKCh1' +
  'c2hvcnQpMik7ICAgICAgICAgICAgICAgICAvLyBzdGVyZW8KICAgICAgICB3LldyaXRlKCh1aW50' +
  'KTQ0MTAwKTsKICAgICAgICB3LldyaXRlKCh1aW50KTE3NjQwMCk7ICAgICAgICAgICAgICAvLyBi' +
  'eXRlIHJhdGUKICAgICAgICB3LldyaXRlKCh1c2hvcnQpNCk7ICAgICAgICAgICAgICAgICAvLyBi' +
  'bG9jayBhbGlnbgogICAgICAgIHcuV3JpdGUoKHVzaG9ydCkxNik7ICAgICAgICAgICAgICAgIC8v' +
  'IGJpdHMvc2FtcGxlCiAgICAgICAgdy5Xcml0ZShuZXcgY2hhcltdIHsgJ2QnLCAnYScsICd0Jywg' +
  'J2EnIH0pOwogICAgICAgIHcuV3JpdGUoKHVpbnQpZGF0YUJ5dGVzKTsKICAgICAgICB3LkZsdXNo' +
  'KCk7CiAgICB9CgogICAgLy8gUmV0dXJucyAiPHNlY3RvcnNXcml0dGVuPiA8ZXJyb3JTZWN0b3Jz' +
  'PiIuCiAgICBwdWJsaWMgc3RhdGljIHN0cmluZyBSaXAoc3RyaW5nIGRyaXZlLCBsb25nIHN0YXJ0' +
  'TGJhLCBsb25nIHNlY3RvckNvdW50LAogICAgICAgIHN0cmluZyBvdXRQYXRoKQogICAgewogICAg' +
  'ICAgIEludFB0ciBoID0gT3BlbkRyaXZlKGRyaXZlKTsKICAgICAgICBsb25nIGVycm9ycyA9IDA7' +
  'CiAgICAgICAgdHJ5CiAgICAgICAgewogICAgICAgICAgICB1c2luZyAoRmlsZVN0cmVhbSBmcyA9' +
  'IG5ldyBGaWxlU3RyZWFtKG91dFBhdGgsIEZpbGVNb2RlLkNyZWF0ZSwKICAgICAgICAgICAgICAg' +
  'ICAgICAgICBGaWxlQWNjZXNzLldyaXRlLCBGaWxlU2hhcmUuUmVhZCkpCiAgICAgICAgICAgIHsK' +
  'ICAgICAgICAgICAgICAgIFdyaXRlV2F2SGVhZGVyKGZzLCBzZWN0b3JDb3VudCAqIFNFQ1RPUl9C' +
  'WVRFUyk7CiAgICAgICAgICAgICAgICBieXRlW10gYnVmID0gbmV3IGJ5dGVbQ0hVTktfU0VDVE9S' +
  'UyAqIFNFQ1RPUl9CWVRFU107CiAgICAgICAgICAgICAgICBieXRlW10gb25lID0gbmV3IGJ5dGVb' +
  'U0VDVE9SX0JZVEVTXTsKICAgICAgICAgICAgICAgIGxvbmcgZG9uZSA9IDA7CiAgICAgICAgICAg' +
  'ICAgICBpbnQgc2luY2VQcm9ncmVzcyA9IDA7CiAgICAgICAgICAgICAgICB3aGlsZSAoZG9uZSA8' +
  'IHNlY3RvckNvdW50KQogICAgICAgICAgICAgICAgewogICAgICAgICAgICAgICAgICAgIGludCBu' +
  'ID0gKGludClNYXRoLk1pbigobG9uZylDSFVOS19TRUNUT1JTLAogICAgICAgICAgICAgICAgICAg' +
  'ICAgICBzZWN0b3JDb3VudCAtIGRvbmUpOwogICAgICAgICAgICAgICAgICAgIGlmIChSYXdSZWFk' +
  'KGgsIHN0YXJ0TGJhICsgZG9uZSwgbiwgYnVmKSkKICAgICAgICAgICAgICAgICAgICB7CiAgICAg' +
  'ICAgICAgICAgICAgICAgICAgIGZzLldyaXRlKGJ1ZiwgMCwgbiAqIFNFQ1RPUl9CWVRFUyk7CiAg' +
  'ICAgICAgICAgICAgICAgICAgfQogICAgICAgICAgICAgICAgICAgIGVsc2UKICAgICAgICAgICAg' +
  'ICAgICAgICB7CiAgICAgICAgICAgICAgICAgICAgICAgIC8vIENodW5rIGZhaWxlZCAoc2NyYXRj' +
  'aCAvIG1hcmdpbmFsIHNlY3Rvcik6IGZhbGwKICAgICAgICAgICAgICAgICAgICAgICAgLy8gYmFj' +
  'ayB0byBzaW5nbGUgc2VjdG9ycywgcmV0cnkgb25jZSwgemVyby1maWxsCiAgICAgICAgICAgICAg' +
  'ICAgICAgICAgIC8vIHdoYXQgc3RpbGwgd2lsbCBub3QgcmVhZC4KICAgICAgICAgICAgICAgICAg' +
  'ICAgICAgZm9yIChpbnQgaSA9IDA7IGkgPCBuOyBpKyspCiAgICAgICAgICAgICAgICAgICAgICAg' +
  'IHsKICAgICAgICAgICAgICAgICAgICAgICAgICAgIGlmIChSYXdSZWFkKGgsIHN0YXJ0TGJhICsg' +
  'ZG9uZSArIGksIDEsIG9uZSkpCiAgICAgICAgICAgICAgICAgICAgICAgICAgICB7CiAgICAgICAg' +
  'ICAgICAgICAgICAgICAgICAgICAgICAgZnMuV3JpdGUob25lLCAwLCBTRUNUT1JfQllURVMpOwog' +
  'ICAgICAgICAgICAgICAgICAgICAgICAgICAgfQogICAgICAgICAgICAgICAgICAgICAgICAgICAg' +
  'ZWxzZQogICAgICAgICAgICAgICAgICAgICAgICAgICAgewogICAgICAgICAgICAgICAgICAgICAg' +
  'ICAgICAgICAgIFRocmVhZC5TbGVlcCg2MCk7CiAgICAgICAgICAgICAgICAgICAgICAgICAgICAg' +
  'ICAgaWYgKFJhd1JlYWQoaCwgc3RhcnRMYmEgKyBkb25lICsgaSwgMSwgb25lKSkKICAgICAgICAg' +
  'ICAgICAgICAgICAgICAgICAgICAgICB7CiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg' +
  'ICAgIGZzLldyaXRlKG9uZSwgMCwgU0VDVE9SX0JZVEVTKTsKICAgICAgICAgICAgICAgICAgICAg' +
  'ICAgICAgICAgICB9CiAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgZWxzZQogICAgICAg' +
  'ICAgICAgICAgICAgICAgICAgICAgICAgIHsKICAgICAgICAgICAgICAgICAgICAgICAgICAgICAg' +
  'ICAgICAgQXJyYXkuQ2xlYXIob25lLCAwLCBTRUNUT1JfQllURVMpOwogICAgICAgICAgICAgICAg' +
  'ICAgICAgICAgICAgICAgICAgICBmcy5Xcml0ZShvbmUsIDAsIFNFQ1RPUl9CWVRFUyk7CiAgICAg' +
  'ICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgIGVycm9ycysrOwogICAgICAgICAgICAgICAg' +
  'ICAgICAgICAgICAgICAgIH0KICAgICAgICAgICAgICAgICAgICAgICAgICAgIH0KICAgICAgICAg' +
  'ICAgICAgICAgICAgICAgfQogICAgICAgICAgICAgICAgICAgIH0KICAgICAgICAgICAgICAgICAg' +
  'ICBkb25lICs9IG47CiAgICAgICAgICAgICAgICAgICAgZnMuRmx1c2goKTsgICAvLyB0byB0aGUg' +
  'T1Mgc28gdGhlIHNlcnZlciBjYW4gdGFpbC1zdHJlYW0KICAgICAgICAgICAgICAgICAgICBpZiAo' +
  'KytzaW5jZVByb2dyZXNzID49IDEwIHx8IGRvbmUgPj0gc2VjdG9yQ291bnQpCiAgICAgICAgICAg' +
  'ICAgICAgICAgewogICAgICAgICAgICAgICAgICAgICAgICBzaW5jZVByb2dyZXNzID0gMDsKICAg' +
  'ICAgICAgICAgICAgICAgICAgICAgQ29uc29sZS5Xcml0ZUxpbmUoIlBST0dSRVNTICIgKyBkb25l' +
  'ICsgIiAiICsgZXJyb3JzKTsKICAgICAgICAgICAgICAgICAgICAgICAgQ29uc29sZS5PdXQuRmx1' +
  'c2goKTsKICAgICAgICAgICAgICAgICAgICB9CiAgICAgICAgICAgICAgICB9CiAgICAgICAgICAg' +
  'ICAgICBmcy5GbHVzaCgpOwogICAgICAgICAgICB9CiAgICAgICAgfQogICAgICAgIGZpbmFsbHkg' +
  'eyBDbG9zZUhhbmRsZShoKTsgfQogICAgICAgIHJldHVybiBzZWN0b3JDb3VudCArICIgIiArIGVy' +
  'cm9yczsKICAgIH0KCiAgICBwdWJsaWMgc3RhdGljIHN0cmluZyBFamVjdChzdHJpbmcgZHJpdmUp' +
  'CiAgICB7CiAgICAgICAgdWludCByYyA9IG1jaVNlbmRTdHJpbmcoIm9wZW4gIiArIGRyaXZlICsg' +
  'IiB0eXBlIGNkYXVkaW8gYWxpYXMgc3luY0NkIiwKICAgICAgICAgICAgSW50UHRyLlplcm8sIDAs' +
  'IEludFB0ci5aZXJvKTsKICAgICAgICBpZiAocmMgIT0gMCkgcmV0dXJuICJvcGVuIGZhaWxlZCBy' +
  'Yz0iICsgcmM7CiAgICAgICAgcmMgPSBtY2lTZW5kU3RyaW5nKCJzZXQgc3luY0NkIGRvb3Igb3Bl' +
  'biIsIEludFB0ci5aZXJvLCAwLCBJbnRQdHIuWmVybyk7CiAgICAgICAgbWNpU2VuZFN0cmluZygi' +
  'Y2xvc2Ugc3luY0NkIiwgSW50UHRyLlplcm8sIDAsIEludFB0ci5aZXJvKTsKICAgICAgICByZXR1' +
  'cm4gcmMgPT0gMCA/ICJvayIgOiAiZG9vciBvcGVuIGZhaWxlZCByYz0iICsgcmM7CiAgICB9Cn0K' +
  'J0AKCmZ1bmN0aW9uIExvYWQtU3luY0NkIHsKICBpZiAoJ1N5bmNDZCcgLWFzIFt0eXBlXSkgeyBy' +
  'ZXR1cm4gfQogIGlmICgkRGxsIC1hbmQgKFRlc3QtUGF0aCAtTGl0ZXJhbFBhdGggJERsbCkpIHsK' +
  'ICAgIHRyeSB7IEFkZC1UeXBlIC1QYXRoICREbGw7IGlmICgnU3luY0NkJyAtYXMgW3R5cGVdKSB7' +
  'IHJldHVybiB9IH0gY2F0Y2ggeyB9CiAgfQogIGlmICgkRGxsKSB7CiAgICAjIENvbXBpbGUgT05D' +
  'RSB0byBhIHBlci1wcm9jZXNzIHRlbXAgRExMLCBsb2FkIHRoYXQsIHRoZW4gbW92ZSBpdAogICAg' +
  'IyBpbnRvIHRoZSBjYWNoZS4gKFdhczogY29tcGlsZSBpbi1tZW1vcnksIHRoZW4gY29tcGlsZSBB' +
  'R0FJTiB0bwogICAgIyB0aGUgY2FjaGUgcGF0aCAtLSBkb3VibGUgZmlyc3QtcnVuIGxhdGVuY3ks' +
  'IGFuZCBzdGF0dXMrcmlwCiAgICAjIHNwYXducyByYWNpbmcgdG8gd3JpdGUgdGhlIHNhbWUgRExM' +
  'IGNvdWxkIGNvcnJ1cHQgdGhlIGNhY2hlLikKICAgICMgQW55IGZhaWx1cmUgaGVyZSBmYWxscyB0' +
  'aHJvdWdoIHRvIHRoZSBpbi1tZW1vcnkgY29tcGlsZS4KICAgIHRyeSB7CiAgICAgICRkaXIgPSBT' +
  'cGxpdC1QYXRoIC1QYXJlbnQgJERsbAogICAgICBpZiAoJGRpciAtYW5kIC1ub3QgKFRlc3QtUGF0' +
  'aCAtTGl0ZXJhbFBhdGggJGRpcikpIHsKICAgICAgICBOZXctSXRlbSAtSXRlbVR5cGUgRGlyZWN0' +
  'b3J5IC1QYXRoICRkaXIgLUZvcmNlIHwgT3V0LU51bGwKICAgICAgfQogICAgICAkdG1wRGxsID0g' +
  'IiREbGwuJFBJRC50bXAuZGxsIgogICAgICBBZGQtVHlwZSAtVHlwZURlZmluaXRpb24gJHNjcmlw' +
  'dDpTeW5jQ2RTb3VyY2UgLUxhbmd1YWdlIENTaGFycCBgCiAgICAgICAgLU91dHB1dEFzc2VtYmx5' +
  'ICR0bXBEbGwKICAgICAgaWYgKC1ub3QgKCdTeW5jQ2QnIC1hcyBbdHlwZV0pKSB7CiAgICAgICAg' +
  'IyBNb3ZlIGludG8gdGhlIGNhY2hlIEJFRk9SRSBsb2FkaW5nIChhIGxvYWRlZCBhc3NlbWJseSBs' +
  'b2NrcwogICAgICAgICMgaXRzIGZpbGUpOyBpZiB0aGUgY2FjaGUgaXMgbG9ja2VkIGJ5IGEgY29u' +
  'Y3VycmVudCBzcGF3biwKICAgICAgICAjIGxvYWQgdGhlIHRlbXAgY29weSBpbnN0ZWFkIC0tIGNh' +
  'Y2hlIHN0YXlzIHZhbGlkIGVpdGhlciB3YXkuCiAgICAgICAgdHJ5IHsKICAgICAgICAgIE1vdmUt' +
  'SXRlbSAtTGl0ZXJhbFBhdGggJHRtcERsbCAtRGVzdGluYXRpb24gJERsbCAtRm9yY2UKICAgICAg' +
  'ICAgIEFkZC1UeXBlIC1QYXRoICREbGwKICAgICAgICB9IGNhdGNoIHsKICAgICAgICAgIHRyeSB7' +
  'IEFkZC1UeXBlIC1QYXRoICR0bXBEbGwgfSBjYXRjaCB7IH0KICAgICAgICB9CiAgICAgIH0KICAg' +
  'ICAgaWYgKCdTeW5jQ2QnIC1hcyBbdHlwZV0pIHsgcmV0dXJuIH0KICAgIH0gY2F0Y2ggeyB9CiAg' +
  'fQogIEFkZC1UeXBlIC1UeXBlRGVmaW5pdGlvbiAkc2NyaXB0OlN5bmNDZFNvdXJjZSAtTGFuZ3Vh' +
  'Z2UgQ1NoYXJwCn0KCmZ1bmN0aW9uIEdldC1DZERyaXZlcyB7CiAgJG1lZGlhID0gQHt9CiAgaWYg' +
  'KCRQcm9iZU5vdFJlYWR5KSB7CiAgICB0cnkgewogICAgICBmb3JlYWNoICgkYyBpbiBAKEdldC1D' +
  'aW1JbnN0YW5jZSBXaW4zMl9DRFJPTURyaXZlIC1FcnJvckFjdGlvbiBTdG9wKSkgewogICAgICAg' +
  'IGlmICgkYy5Ecml2ZSkgeyAkbWVkaWFbJGMuRHJpdmVdID0gW2Jvb2xdJGMuTWVkaWFMb2FkZWQg' +
  'fQogICAgICB9CiAgICB9IGNhdGNoIHsgfQogIH0KICAkcmVzdWx0ID0gQCgpCiAgZm9yZWFjaCAo' +
  'JGQgaW4gW1N5c3RlbS5JTy5Ecml2ZUluZm9dOjpHZXREcml2ZXMoKSkgewogICAgaWYgKCRkLkRy' +
  'aXZlVHlwZSAtbmUgW1N5c3RlbS5JTy5Ecml2ZVR5cGVdOjpDRFJvbSkgeyBjb250aW51ZSB9CiAg' +
  'ICAkbGV0dGVyID0gJGQuTmFtZS5UcmltRW5kKCdcJykgICAgICAgICAgIyAiRToiCiAgICAkcmVh' +
  'ZHkgPSAkZmFsc2U7ICRsYWJlbCA9ICcnOyAkZm9ybWF0ID0gJyc7ICR0cmFja3MgPSBAKCk7ICRl' +
  'cnIgPSAnJwogICAgJHJvb3RGaWxlcyA9ICRudWxsOyAkY2RhRmlsZXMgPSAkbnVsbAogICAgdHJ5' +
  'IHsgJHJlYWR5ID0gJGQuSXNSZWFkeSB9IGNhdGNoIHsgJGVyciA9ICRfLkV4Y2VwdGlvbi5NZXNz' +
  'YWdlIH0KICAgIGlmICgkcmVhZHkpIHsKICAgICAgdHJ5IHsgJGxhYmVsID0gJGQuVm9sdW1lTGFi' +
  'ZWwgfSBjYXRjaCB7IH0KICAgICAgIyBDREZTICsgbGFiZWwgIkF1ZGlvIENEIiBmb3IgYSBwbGFp' +
  'biBhdWRpbyBDRDsgVURGL0lTTzk2NjAKICAgICAgIyB3aXRoIGEgdm9sdW1lIGxhYmVsID0gZGF0' +
  'YS9lbmhhbmNlZCBzZXNzaW9uIG1vdW50ZWQuIFN1cmZhY2VkCiAgICAgICMgaW4gL2FwaS9jZC9z' +
  'dGF0dXMgc28gYSBuby1kaXNjIHJlcG9ydCBzaG93cyB3aGF0IFdpbmRvd3Mgc2F3LgogICAgICB0' +
  'cnkgeyAkZm9ybWF0ID0gJGQuRHJpdmVGb3JtYXQgfSBjYXRjaCB7IH0KICAgICAgdHJ5IHsKICAg' +
  'ICAgICAkcm9vdEZpbGVzID0gQChHZXQtQ2hpbGRJdGVtIC1MaXRlcmFsUGF0aCAkZC5Sb290RGly' +
  'ZWN0b3J5LkZ1bGxOYW1lIGAKICAgICAgICAgIC1Gb3JjZSAtRXJyb3JBY3Rpb24gU3RvcCkuQ291' +
  'bnQKICAgICAgICAkZmlsZXMgPSBAKEdldC1DaGlsZEl0ZW0gLUxpdGVyYWxQYXRoICRkLlJvb3RE' +
  'aXJlY3RvcnkuRnVsbE5hbWUgYAogICAgICAgICAgLUZpbHRlciAnVHJhY2sqLmNkYScgLUZpbGUg' +
  'LUZvcmNlIC1FcnJvckFjdGlvbiBTdG9wIHwgU29ydC1PYmplY3QgTmFtZSkKICAgICAgICAkY2Rh' +
  'RmlsZXMgPSAkZmlsZXMuQ291bnQKICAgICAgICBmb3JlYWNoICgkZiBpbiAkZmlsZXMpIHsKICAg' +
  'ICAgICAgICRiID0gW1N5c3RlbS5JTy5GaWxlXTo6UmVhZEFsbEJ5dGVzKCRmLkZ1bGxOYW1lKQog' +
  'ICAgICAgICAgaWYgKCRiLkxlbmd0aCAtZ2UgNDQgLWFuZAogICAgICAgICAgICAgIFtTeXN0ZW0u' +
  'VGV4dC5FbmNvZGluZ106OkFTQ0lJLkdldFN0cmluZygkYiwgOCwgNCkgLWVxICdDRERBJykgewog' +
  'ICAgICAgICAgICAkdHJhY2tzICs9IFtwc2N1c3RvbW9iamVjdF1AewogICAgICAgICAgICAgIG4g' +
  'ICAgICAgICAgPSBbaW50XVtCaXRDb252ZXJ0ZXJdOjpUb1VJbnQxNigkYiwgMHgxNikKICAgICAg' +
  'ICAgICAgICBzdGFydEZyYW1lID0gW2xvbmddW0JpdENvbnZlcnRlcl06OlRvVUludDMyKCRiLCAw' +
  'eDFDKQogICAgICAgICAgICAgIGZyYW1lcyAgICAgPSBbbG9uZ11bQml0Q29udmVydGVyXTo6VG9V' +
  'SW50MzIoJGIsIDB4MjApCiAgICAgICAgICAgICAgc2VyaWFsICAgICA9IFtsb25nXVtCaXRDb252' +
  'ZXJ0ZXJdOjpUb1VJbnQzMigkYiwgMHgxOCkKICAgICAgICAgICAgfQogICAgICAgICAgfQogICAg' +
  'ICAgIH0KICAgICAgfSBjYXRjaCB7ICRlcnIgPSAkXy5FeGNlcHRpb24uTWVzc2FnZSB9CiAgICB9' +
  'CiAgICAkcmVzdWx0ICs9IFtwc2N1c3RvbW9iamVjdF1AewogICAgICBsZXR0ZXIgPSAkbGV0dGVy' +
  'OyByZWFkeSA9IFtib29sXSRyZWFkeTsgbGFiZWwgPSAkbGFiZWwKICAgICAgZm9ybWF0ID0gJGZv' +
  'cm1hdDsgdHJhY2tzID0gQCgkdHJhY2tzKTsgZXJyb3IgPSAkZXJyCiAgICAgIHJvb3RGaWxlcyA9' +
  'ICRyb290RmlsZXM7IGNkYUZpbGVzID0gJGNkYUZpbGVzCiAgICAgIG1lZGlhTG9hZGVkID0gJChp' +
  'ZiAoJG1lZGlhLkNvbnRhaW5zS2V5KCRsZXR0ZXIpKSB7ICRtZWRpYVskbGV0dGVyXSB9IGVsc2Ug' +
  'eyAkbnVsbCB9KQogICAgfQogIH0KICByZXR1cm4gQCgkcmVzdWx0KQp9Cgp0cnkgewogIGlmICgk' +
  'TW9kZSAtZXEgJ3N0YXR1cycpIHsKICAgICRkcml2ZXMgPSBAKEdldC1DZERyaXZlcykKICAgICRk' +
  'aXNjRHJpdmUgPSAkbnVsbAogICAgZm9yZWFjaCAoJGQgaW4gJGRyaXZlcykgewogICAgICBpZiAo' +
  'JERyaXZlIC1hbmQgJGQubGV0dGVyIC1uZSAkRHJpdmUpIHsgY29udGludWUgfQogICAgICBpZiAo' +
  'JGQudHJhY2tzLkNvdW50IC1ndCAwKSB7ICRkaXNjRHJpdmUgPSAkZDsgYnJlYWsgfQogICAgfQog' +
  'ICAgIyBUT0MgcHJvYmUgdGFyZ2V0czogdGhlIC5jZGEgZGlzYyBkcml2ZSAobGVhZC1vdXQgY3Jv' +
  'c3MtY2hlY2spLAogICAgIyBlbHNlIGV2ZXJ5IHJlYWR5IGRyaXZlIHdpdGggbm8gLmNkYSB0cmFj' +
  'a3MgKGVuaGFuY2VkL21peGVkLW1vZGUKICAgICMgYXVkaW8gaGlkZGVuIGJlaGluZCBhIG1vdW50' +
  'ZWQgZGF0YSBzZXNzaW9uOyBjZC5qcyBkZWNpZGVzIGZyb20KICAgICMgdGhlIFRPQyB3aGV0aGVy' +
  'IGF1ZGlvIHRyYWNrcyBleGlzdCkuIEVtcHR5L25vdC1yZWFkeSBkcml2ZXMgYXJlCiAgICAjIG5l' +
  'dmVyIHByb2JlZCwgc28gdGhlIGlkbGUgcG9sbCBjb21waWxlcyBubyBDIy4KICAgICRwcm9iZSA9' +
  'IEAoKQogICAgaWYgKCRkaXNjRHJpdmUpIHsgJHByb2JlID0gQCgkZGlzY0RyaXZlKSB9CiAgICBl' +
  'bHNlIHsKICAgICAgZm9yZWFjaCAoJGQgaW4gJGRyaXZlcykgewogICAgICAgIGlmICgkRHJpdmUg' +
  'LWFuZCAkZC5sZXR0ZXIgLW5lICREcml2ZSkgeyBjb250aW51ZSB9CiAgICAgICAgaWYgKCRkLnJl' +
  'YWR5IC1vciAkUHJvYmVOb3RSZWFkeSkgeyAkcHJvYmUgKz0gJGQgfQogICAgICB9CiAgICB9CiAg' +
  'ICAkZGlzY0xldHRlciA9ICRudWxsCiAgICBpZiAoJGRpc2NEcml2ZSkgeyAkZGlzY0xldHRlciA9' +
  'ICRkaXNjRHJpdmUubGV0dGVyIH0KICAgICMgRGV0ZWN0aW9uIGxpbmUgZmlyc3Q6IGlmIHRoZSBD' +
  'IyBjb21waWxlIC8gVE9DIElPQ1RMIGJlbG93IGhhbmdzCiAgICAjIGFuZCBjZC5qcyBraWxscyB1' +
  'cyBhdCBpdHMgdGltZW91dCwgdGhpcyBsaW5lIGFscmVhZHkgc3RhbmRzLgogICAgIyBOT1RFOiBu' +
  'ZXZlciBuYW1lIHRoaXMgJG91dCAtLSBwYXJhbSBbc3RyaW5nXSRPdXQgaXMgdGhlIHNhbWUKICAg' +
  'ICMgdmFyaWFibGUgKFBvd2VyU2hlbGwgbmFtZXMgYXJlIGNhc2UtaW5zZW5zaXRpdmUpIGFuZCB3' +
  'b3VsZCBjb2VyY2UKICAgICMgdGhlIG9iamVjdCB0byBhICdAey4uLn0nIHN0cmluZywgYnJlYWtp' +
  'bmcgdGhlIEpTT04gbGluZS4KICAgICRzdGF0dXNPdXQgPSBbcHNjdXN0b21vYmplY3RdQHsKICAg' +
  'ICAgZHJpdmVzID0gQCgkZHJpdmVzKQogICAgICBkaXNjRHJpdmUgPSAkZGlzY0xldHRlcjsgdG9j' +
  'RHJpdmUgPSAkbnVsbAogICAgICB0b2MgPSAkbnVsbDsgdG9jRXJyb3IgPSAnJzsgdG9jTWV0aG9k' +
  'ID0gJycKICAgICAgdG9jUGVuZGluZyA9IFtib29sXSgkcHJvYmUuQ291bnQgLWd0IDApCiAgICAg' +
  'IGVycm9yID0gJycKICAgIH0KICAgIENvbnZlcnRUby1Kc29uIC1JbnB1dE9iamVjdCAkc3RhdHVz' +
  'T3V0IC1EZXB0aCA2IC1Db21wcmVzcwogICAgW0NvbnNvbGVdOjpPdXQuRmx1c2goKQogICAgJGRl' +
  'dGVjdGlvbkVtaXR0ZWQgPSAkdHJ1ZQogICAgaWYgKCRwcm9iZS5Db3VudCAtZ3QgMCkgewogICAg' +
  'ICAkdG9jID0gJG51bGw7ICR0b2NFcnJvciA9ICcnOyAkdG9jTGV0dGVyID0gJG51bGw7ICR0b2NN' +
  'ZXRob2QgPSAnJwogICAgICBmb3JlYWNoICgkcGQgaW4gJHByb2JlKSB7CiAgICAgICAgdHJ5IHsK' +
  'ICAgICAgICAgIExvYWQtU3luY0NkCiAgICAgICAgICAkcmF3ID0gW1N5bmNDZF06OlJlYWRUb2Mo' +
  'JHBkLmxldHRlcikKICAgICAgICAgICRlbnRyaWVzID0gQCgpCiAgICAgICAgICBmb3IgKCRpID0g' +
  'NDsgJGkgKyA4IC1sZSAkcmF3Lkxlbmd0aDsgJGkgKz0gOCkgewogICAgICAgICAgICAkZW50cmll' +
  'cyArPSBbcHNjdXN0b21vYmplY3RdQHsKICAgICAgICAgICAgICBjb250cm9sID0gW2ludF0oJHJh' +
  'd1skaSArIDFdIC1iYW5kIDB4MEYpCiAgICAgICAgICAgICAgYWRyICAgICA9IFtpbnRdKCgkcmF3' +
  'WyRpICsgMV0gLWJhbmQgMHhGMCkgLyAxNikKICAgICAgICAgICAgICB0cmFjayAgID0gW2ludF0k' +
  'cmF3WyRpICsgMl0KICAgICAgICAgICAgICBhZGRyICAgID0gQChbaW50XSRyYXdbJGkgKyA0XSwg' +
  'W2ludF0kcmF3WyRpICsgNV0sCiAgICAgICAgICAgICAgICAgICAgICAgICAgW2ludF0kcmF3WyRp' +
  'ICsgNl0sIFtpbnRdJHJhd1skaSArIDddKQogICAgICAgICAgICB9CiAgICAgICAgICB9CiAgICAg' +
  'ICAgICAkdG9jID0gW3BzY3VzdG9tb2JqZWN0XUB7CiAgICAgICAgICAgIGZpcnN0ID0gW2ludF0k' +
  'cmF3WzJdOyBsYXN0ID0gW2ludF0kcmF3WzNdOyBlbnRyaWVzID0gQCgkZW50cmllcykKICAgICAg' +
  'ICAgIH0KICAgICAgICAgICR0b2NMZXR0ZXIgPSAkcGQubGV0dGVyOyAkdG9jTWV0aG9kID0gW1N5' +
  'bmNDZF06Okxhc3RUb2NNZXRob2QKICAgICAgICAgICMgLmNkYSBkaXNjOiB0aGlzIFRPQyBpcyB0' +
  'aGUgY3Jvc3MtY2hlY2ssIGRvbmUuIE5vLS5jZGEKICAgICAgICAgICMgcHJvYmU6IHN0b3AgYXQg' +
  'dGhlIGZpcnN0IFRPQyB3aXRoIGFuIGF1ZGlvIGVudHJ5CiAgICAgICAgICAjICh0cmFjayAxLTk5' +
  'LCBjb250cm9sIGRhdGEgYml0IGNsZWFyKTsgYSBkYXRhLW9ubHkgVE9DCiAgICAgICAgICAjIG1l' +
  'YW5zIGtlZXAgbG9va2luZyBhdCBvdGhlciByZWFkeSBkcml2ZXMsIGlmIGFueS4KICAgICAgICAg' +
  'IGlmICgkZGlzY0RyaXZlKSB7IGJyZWFrIH0KICAgICAgICAgICRoYXNBdWRpbyA9ICRmYWxzZQog' +
  'ICAgICAgICAgZm9yZWFjaCAoJGUgaW4gJGVudHJpZXMpIHsKICAgICAgICAgICAgaWYgKCRlLnRy' +
  'YWNrIC1nZSAxIC1hbmQgJGUudHJhY2sgLWxlIDk5IC1hbmQKICAgICAgICAgICAgICAgIC1ub3Qg' +
  'KCRlLmNvbnRyb2wgLWJhbmQgNCkpIHsgJGhhc0F1ZGlvID0gJHRydWU7IGJyZWFrIH0KICAgICAg' +
  'ICAgIH0KICAgICAgICAgIGlmICgkaGFzQXVkaW8pIHsgYnJlYWsgfQogICAgICAgIH0gY2F0Y2gg' +
  'eyAkdG9jRXJyb3IgPSAkXy5FeGNlcHRpb24uTWVzc2FnZSB9CiAgICAgIH0KICAgICAgIyBOT1RF' +
  'OiBuZXZlciBuYW1lIHRoaXMgJG91dCAtLSBwYXJhbSBbc3RyaW5nXSRPdXQgaXMgdGhlIHNhbWUK' +
  'ICAgICMgdmFyaWFibGUgKFBvd2VyU2hlbGwgbmFtZXMgYXJlIGNhc2UtaW5zZW5zaXRpdmUpIGFu' +
  'ZCB3b3VsZCBjb2VyY2UKICAgICMgdGhlIG9iamVjdCB0byBhICdAey4uLn0nIHN0cmluZywgYnJl' +
  'YWtpbmcgdGhlIEpTT04gbGluZS4KICAgICRzdGF0dXNPdXQgPSBbcHNjdXN0b21vYmplY3RdQHsK' +
  'ICAgICAgICBkcml2ZXMgPSBAKCRkcml2ZXMpCiAgICAgICAgZGlzY0RyaXZlID0gJGRpc2NMZXR0' +
  'ZXI7IHRvY0RyaXZlID0gJHRvY0xldHRlcgogICAgICAgIHRvYyA9ICR0b2M7IHRvY0Vycm9yID0g' +
  'JHRvY0Vycm9yOyB0b2NNZXRob2QgPSAkdG9jTWV0aG9kCiAgICAgICAgdG9jUGVuZGluZyA9ICRm' +
  'YWxzZQogICAgICAgIGVycm9yID0gJycKICAgICAgfQogICAgICBDb252ZXJ0VG8tSnNvbiAtSW5w' +
  'dXRPYmplY3QgJHN0YXR1c091dCAtRGVwdGggNiAtQ29tcHJlc3MKICAgIH0KICB9CiAgZWxzZWlm' +
  'ICgkTW9kZSAtZXEgJ3JpcCcpIHsKICAgIGlmICgkRHJpdmUgLW5vdG1hdGNoICdeW0EtWmEtel06' +
  'JCcpIHsgdGhyb3cgImJhZCBkcml2ZSAnJERyaXZlJyIgfQogICAgaWYgKCRTZWN0b3JzIC1sZSAw' +
  'KSB7IHRocm93ICJiYWQgc2VjdG9yIGNvdW50ICRTZWN0b3JzIiB9CiAgICBpZiAoLW5vdCAkT3V0' +
  'KSB7IHRocm93ICdtaXNzaW5nIC1PdXQnIH0KICAgIExvYWQtU3luY0NkCiAgICAkciA9IFtTeW5j' +
  'Q2RdOjpSaXAoJERyaXZlLCAkU3RhcnRMYmEsICRTZWN0b3JzLCAkT3V0KQogICAgV3JpdGUtT3V0' +
  'cHV0ICJET05FICRyIgogIH0KICBlbHNlaWYgKCRNb2RlIC1lcSAnZWplY3QnKSB7CiAgICBpZiAo' +
  'JERyaXZlIC1ub3RtYXRjaCAnXltBLVphLXpdOiQnKSB7IHRocm93ICJiYWQgZHJpdmUgJyREcml2' +
  'ZSciIH0KICAgIExvYWQtU3luY0NkCiAgICAkciA9IFtTeW5jQ2RdOjpFamVjdCgkRHJpdmUpCiAg' +
  'ICBDb252ZXJ0VG8tSnNvbiAtSW5wdXRPYmplY3QgKFtwc2N1c3RvbW9iamVjdF1AeyBlamVjdCA9' +
  'ICRyIH0pIC1Db21wcmVzcwogIH0KICBlbHNlIHsgdGhyb3cgInVua25vd24gbW9kZSAnJE1vZGUn' +
  'IiB9Cn0gY2F0Y2ggewogIGlmICgkTW9kZSAtZXEgJ3N0YXR1cycgLWFuZCAkZGV0ZWN0aW9uRW1p' +
  'dHRlZCkgewogICAgIyBEZXRlY3Rpb24gbGluZSBhbHJlYWR5IHN0YW5kczsgYSBUT0Mtc3RhZ2Ug' +
  'ZmFpbHVyZSBtdXN0IG5vdAogICAgIyBzdXBlcnNlZGUgaXQgd2l0aCBhbiBlcnJvciBsaW5lIGNk' +
  'LmpzIHdvdWxkIHBhcnNlIGluc3RlYWQuCiAgfQogIGVsc2VpZiAoJE1vZGUgLWVxICdzdGF0dXMn' +
  'KSB7CiAgICBDb252ZXJ0VG8tSnNvbiAtSW5wdXRPYmplY3QgKFtwc2N1c3RvbW9iamVjdF1Aewog' +
  'ICAgICBkcml2ZXMgPSBAKCk7IGRpc2NEcml2ZSA9ICRudWxsOyB0b2NEcml2ZSA9ICRudWxsCiAg' +
  'ICAgIHRvYyA9ICRudWxsOyB0b2NFcnJvciA9ICcnOyB0b2NNZXRob2QgPSAnJzsgdG9jUGVuZGlu' +
  'ZyA9ICRmYWxzZQogICAgICBlcnJvciA9ICRfLkV4Y2VwdGlvbi5NZXNzYWdlCiAgICB9KSAtRGVw' +
  'dGggNCAtQ29tcHJlc3MKICB9IGVsc2UgewogICAgV3JpdGUtT3V0cHV0ICJFUlJPUiAkKCRfLkV4' +
  'Y2VwdGlvbi5NZXNzYWdlKSIKICAgIGV4aXQgMQogIH0KfQo=';
function embeddedHelperSource() {
  return Buffer.from(HELPER_SOURCE_B64, 'base64');
}
// Write the embedded helper into dir (temp cache) if absent or
// different; returns the path. Pure fs, unit-tested.
function materializeHelper(dir) {
  const name = 'cd-helper-' + HELPER_SOURCE_SHA256.slice(0, 12) + '.ps1';
  const dest = path.join(dir, name);
  try {
    const cur = fs.readFileSync(dest);
    if (crypto.createHash('sha256').update(cur).digest('hex') ===
        HELPER_SOURCE_SHA256) return dest;
  } catch (e) { /* absent: write below */ }
  fs.mkdirSync(dir, { recursive: true });
  const tmp = dest + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, embeddedHelperSource());
  try { fs.renameSync(tmp, dest); }
  catch (e) { try { fs.unlinkSync(tmp); } catch (_) {}
              if (!fs.existsSync(dest)) throw e; }
  return dest;
}

/* ---------- pure helpers (unit-tested in test/cd-unit.mjs) ---------- */

// 44-byte RIFF/CDDA stub Windows synthesises per audio track.
// startFrame is absolute (LBA + 150); frames = length in sectors.
function parseCda(buf) {
  if (!buf || buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' ||
      buf.toString('ascii', 8, 12) !== 'CDDA') return null;
  return { n: buf.readUInt16LE(0x16), serial: buf.readUInt32LE(0x18),
           startFrame: buf.readUInt32LE(0x1c), frames: buf.readUInt32LE(0x20) };
}

function wavHeader(dataBytes) {
  const b = Buffer.alloc(44);
  b.write('RIFF', 0); b.writeUInt32LE(36 + dataBytes, 4); b.write('WAVE', 8);
  b.write('fmt ', 12); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20);
  b.writeUInt16LE(2, 22); b.writeUInt32LE(44100, 24);
  b.writeUInt32LE(176400, 28); b.writeUInt16LE(4, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(dataBytes, 40);
  return b;
}

// MusicBrainz disc ID: SHA-1 over uppercase-hex TOC (first, last, then 100
// 8-hex frame offsets; slot 0 = lead-out, slots 1..99 = track starts,
// absolute frames = LBA + 150), base64 with +/= mapped to ._- .
// Worked example from the MB wiki is asserted in test/cd-unit.mjs.
function discId(tracks, leadoutFrame) {
  const first = tracks[0].n, last = tracks[tracks.length - 1].n;
  const fo = new Array(100).fill(0);
  fo[0] = leadoutFrame;
  for (const t of tracks) if (t.n >= 1 && t.n <= 99) fo[t.n] = t.startFrame;
  const hex = n => n.toString(16).toUpperCase();
  const s = hex(first).padStart(2, '0') + hex(last).padStart(2, '0') +
            fo.map(v => hex(v).padStart(8, '0')).join('');
  return crypto.createHash('sha1').update(s, 'ascii').digest('base64')
    .replace(/\+/g, '.').replace(/\//g, '_').replace(/=/g, '-');
}

// Helper status output: one JSON object per line. The helper emits a
// detection line (drives + .cda tracks, toc:null) BEFORE compiling its
// C# / reading the TOC, then a second line with the TOC filled in, so
// a slow first compile (or a TOC IOCTL that hangs on a marginal disc)
// can never discard a disc the .cda stubs already proved is present.
// Parse the LAST line that is valid JSON with a drives array; ignore
// BOM / PowerShell warning or CLIXML noise lines around it. Returns
// null when no usable line arrived (spawn failure, kill before the
// first line, non-JSON output) -- callers must treat that as "check
// failed", never as "no disc".
function parseHelperStatus(out) {
  let found = null;
  for (const line of String(out || '').split(/\r?\n/)) {
    const s = line.replace(/^\uFEFF/, '').trim();
    if (!s.startsWith('{')) continue;
    try {
      const obj = JSON.parse(s);
      if (obj && Array.isArray(obj.drives)) found = obj;
    } catch (e) { /* noise line; keep scanning */ }
  }
  return found;
}

// Synthesise audio tracks from a raw TOC when Windows mounted a data
// session and hid the Track##.cda stubs (enhanced / mixed-mode discs:
// ready drive, files visible, zero .cda). Entries are the helper's
// raw TRACK_DATA decode {control,adr,track,addr[4]}; control bit 2
// (value 4) marks a data track. Address is MSF, normally in addr[1..3]
// (addr[0] reserved); addr[0..2] is tried second, mirroring tocLeadout.
// A reading is only trusted when track starts are >=150 frames (the
// 2-second pregap), strictly increasing, and the 0xAA lead-out is past
// the last audio start. Track length = next entry start - this start
// (a following data track bounds the last audio track at its start
// minus the 11400-frame session gap, as in tocLeadout).
// Returns [] for data-only TOCs.
function tracksFromToc(toc) { return tracksFromTocDiag(toc).tracks; }
function tracksFromTocDiag(toc) {
  if (!toc || !Array.isArray(toc.entries))
    return { tracks: [], reason: 'no TOC entries' };
  if (!toc.entries.length)
    return { tracks: [], reason: 'TOC has 0 entries' };
  const msf = (a, off) => ((a[off] * 60) + a[off + 1]) * 75 + a[off + 2];
  for (const off of [1, 0]) {
    const entries = toc.entries
      .filter(e => e && Array.isArray(e.addr) && e.addr.length >= off + 3)
      .map(e => ({ track: e.track, control: e.control || 0,
                   startFrame: msf(e.addr, off) }))
      .sort((a, b) => a.startFrame - b.startFrame);
    const lead = entries.find(e => e.track === 0xAA);
    const audio = entries.filter(e => e.track >= 1 && e.track <= 99 &&
                                      !(e.control & 4));
    if (!lead || !audio.length) continue;
    if (audio[0].startFrame < 150) continue;
    if (lead.startFrame <= audio[audio.length - 1].startFrame) continue;
    let ok = true;
    const tracks = audio.map((e, i) => {
      const next = entries.find(x => x.startFrame > e.startFrame);
      let end = next ? next.startFrame : lead.startFrame;
      // Enhanced disc: data session starts after a 11400-frame gap;
      // that gap is not part of the last audio track.
      if (next && next.track !== 0xAA && (next.control & 4) &&
          next.startFrame - 11400 > e.startFrame)
        end = next.startFrame - 11400;
      if (!(end > e.startFrame)) ok = false;
      return { n: e.track, startFrame: e.startFrame,
               frames: end - e.startFrame, serial: 0 };
    });
    if (ok && tracks.every(t => t.frames > 0))
      return { tracks: tracks.sort((a, b) => a.n - b.n), reason: '' };
  }
  const audio = toc.entries.filter(e => e.track >= 1 && e.track <= 99 &&
                                        !(e.control & 4));
  const data = toc.entries.filter(e => e.track >= 1 && e.track <= 99 &&
                                       (e.control & 4));
  const lead = toc.entries.some(e => e.track === 0xAA);
  return { tracks: [], reason: 'TOC rejected: entries=' +
    toc.entries.length + ' audio=' + audio.length + ' data=' +
    data.length + ' leadout=' + (lead ? 'yes' : 'NO') +
    ' first=' + toc.first + ' last=' + toc.last +
    ' tracks=[' + toc.entries.map(e => e.track + '/c' + e.control +
      '@' + (e.addr || []).join('.')).join(' ') + ']' };
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- CD manager ---------- */

function createCd(opts) {
  opts = opts || {};
  const log = opts.log || (() => {});
  const FAKE = process.env.SYNC_CD_FAKE === '1';
  const supported = process.platform === 'win32' || FAKE;
  const CACHE = process.env.SYNC_CD_CACHE || path.join(os.tmpdir(), 'sync2-cd');
  // Helper resolution: embedded source materialised into the temp
  // cache (see HELPER_SOURCE_B64 above) -- deploys with the asar,
  // nothing external to copy. SYNC_CD_HELPER still pins an exact
  // script for diagnosis. Only if the temp write fails do we fall
  // back to a legacy external resources/cd/cd-helper.ps1.
  let HELPER = process.env.SYNC_CD_HELPER || null;
  let helperEmbedded = !HELPER;
  if (!HELPER) {
    const intended = path.join(CACHE, 'cd-helper-' +
      HELPER_SOURCE_SHA256.slice(0, 12) + '.ps1');
    if (supported && !FAKE) {
      try { HELPER = materializeHelper(CACHE); }
      catch (e) {
        log('CD embedded helper write failed (' + e.message +
            '); falling back to external helper if present');
        const ext = [process.resourcesPath &&
                       path.join(process.resourcesPath, 'cd'),
                     path.join(opts.appDir || __dirname, 'cd'),
                     path.join(opts.appDir || __dirname, '..', 'cd')]
          .filter(Boolean)
          .map(d => path.join(d, 'cd-helper.ps1'))
          .find(f => fs.existsSync(f));
        HELPER = ext || intended;
        helperEmbedded = !ext;
      }
    } else HELPER = intended;   // fake/dev: path only, never run
  }
  const DLL = path.join(CACHE, HELPER_DLL);

  let disc = null;          // {key,discId,drive,leadout,tocUsed,tracks[],artist,album,art,mbid,metaSource}
  let drives = [], lastError = '', checkedAt = 0, checking = null;
  let lastDiag = null, lastDiagText = '', lastNotReadyProbe = 0;
  const DIAG_LOG = path.join(CACHE, 'cd-diag.log');
  function diagText() {
    if (!lastDiag) return 'CD diag: no check yet';
    const d = lastDiag;
    const drv = (d.drives || []).map(x => x.letter + ' ' +
      (x.ready ? 'ready' : 'NOT-ready') +
      (x.mediaLoaded === true ? ' mediaLoaded' :
       x.mediaLoaded === false ? ' mediaNOTloaded' : '') +
      (x.format ? ' ' + x.format : '') +
      (x.label ? ' "' + x.label + '"' : '') +
      ' cda=' + ((x.tracks || []).length) +
      (x.cdaFiles !== undefined ? '/' + x.cdaFiles + 'files' : '') +
      (x.rootFiles !== undefined ? ' root=' + x.rootFiles : '') +
      (x.error ? ' [' + x.error + ']' : '')).join('; ');
    return 'CD diag: present=' + !!disc +
      ' drives=[' + (drv || 'none reported') + ']' +
      ' discDrive=' + (d.discDrive || '-') +
      ' tocDrive=' + (d.tocDrive || '-') +
      ' toc=' + (d.toc ? ('first' + d.toc.first + ' last' + d.toc.last +
        ' entries' + ((d.toc.entries || []).length)) : 'none') +
      (d.tocMethod ? ' via ' + d.tocMethod : '') +
      (d.tocPending ? ' tocPending' : '') +
      (d.tocReason ? ' ' + d.tocReason : '') +
      (d.tocError ? ' tocError=' + d.tocError : '') +
      (d.error ? ' error=' + d.error : '') +
      ' helper=' + HELPER + (fs.existsSync(HELPER) ? '' : ' MISSING') +
      ' diagLog=' + DIAG_LOG;
  }
  function recordDiag(raw) {
    lastDiag = raw;
    const txt = diagText();
    if (txt === lastDiagText) return;
    lastDiagText = txt;
    log(txt);
    try {
      fs.mkdirSync(CACHE, { recursive: true });
      fs.appendFileSync(DIAG_LOG,
        new Date().toISOString() + ' ' + txt + '\n' +
        '  raw=' + JSON.stringify(raw).slice(0, 4000) + '\n');
    } catch (e) { /* diag log is best-effort */ }
  }
  // mode mirrors the SYNC CD options (CDRepeat/CDShuffle/CDIntroScan in
  // AS: 1=on, 2=off; repeat here is 'off'|'one'|'all'). Defaults preserve
  // the pre-mode behaviour: wrap at disc end, sequential next. The AS/JS
  // player owns scan timing (10 s intro) and end-of-track detection; the
  // server owns the "which track next" decision via transport 'ended' /
  // 'next' so repeat-one and shuffle actually reach the real disc once
  // AS forwards its settings (syncHost('cd','mode',...) -> app.js ->
  // POST /api/cd/transport {action:'mode',repeat,shuffle,scan}).
  let session = { track: 1, playing: false, position: 0,
                  mode: { repeat: 'all', shuffle: false, scan: false } };
  function resetSession(track) {
    session = { track: track || 1, playing: false, position: 0,
                mode: session.mode };  // options persist across discs
  }
  function sessionCopy() {
    return Object.assign({}, session, { mode: Object.assign({}, session.mode) });
  }
  const rips = new Map();   // "key/track" -> rip record
  let activeRip = null;     // the one rip using the drive right now
  let fakeEjected = false;
  const mbTried = new Set();

  function powershellExe() {
    const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
                        'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return fs.existsSync(p) ? p : 'powershell.exe';
  }
  function runHelper(args, timeoutMs) {
    return new Promise((resolve, reject) => {
      const p = spawn(powershellExe(),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
         '-File', HELPER].concat(args),
        { windowsHide: true });
      let out = '', err = '', timedOut = false;
      const killer = setTimeout(() => { timedOut = true;
        try { p.kill(); } catch (e) {} }, timeoutMs || 20000);
      p.stdout.on('data', d => out += d);
      p.stderr.on('data', d => err += d);
      p.on('error', e => { clearTimeout(killer); reject(e); });
      // Partial stdout survives a timeout kill: status emits its
      // detection line before the slow TOC/compile stage.
      p.on('close', code => { clearTimeout(killer);
        resolve({ code, timedOut, out: out.trim(), err: err.trim() }); });
    });
  }

  /* ----- disc detection ----- */

  function fakeDisc() {
    if (fakeEjected) return { drives: [{ letter: 'F:', ready: false, label: '', tracks: [] }],
                              discDrive: null, toc: null, tocError: '', error: '' };
    const secs = [18, 22, 15]; let start = 150;
    const tracks = secs.map((s, i) => {
      const t = { n: i + 1, startFrame: start, frames: s * FRAMES_PER_SEC, serial: 0 };
      start += t.frames; return t;
    });
    return { drives: [{ letter: 'F:', ready: true, label: 'FAKECD', tracks }],
             discDrive: 'F:', toc: null, tocError: '', error: '' };
  }

  // TOC addresses come back raw; only trust the TOC lead-out when an MSF
  // interpretation of every audio entry exactly matches the .cda starts.
  // (Enhanced/multisession discs: lead-out for the disc ID is the data
  // track start minus the 11400-frame session gap, per MB wiki.)
  function tocLeadout(toc, tracks) {
    if (!toc || !Array.isArray(toc.entries)) return null;
    const msf = (a, off) => ((a[off] * 60) + a[off + 1]) * 75 + a[off + 2];
    for (const off of [1, 0]) {
      const byTrack = {};
      for (const e of toc.entries) byTrack[e.track] = e;
      const audioOk = tracks.every(t => byTrack[t.n] &&
        msf(byTrack[t.n].addr, off) === t.startFrame);
      if (!audioOk) continue;
      const lead = byTrack[0xAA];
      if (!lead) return null;
      let leadout = msf(lead.addr, off);
      const data = toc.entries.find(e => (e.control & 4) && e.track !== 0xAA);
      if (data) {
        const adj = msf(data.addr, off) - 11400;
        const audioEnd = tracks[tracks.length - 1].startFrame +
                         tracks[tracks.length - 1].frames;
        if (adj > audioEnd) leadout = adj;
      }
      return leadout;
    }
    return null;
  }

  function adoptDisc(raw) {
    raw = raw || {};
    // A failed check (helper error / timeout / unparseable output,
    // funnelled here as raw.error with no disc) is NOT a confirmed
    // removal: keep the last known disc and surface the error, so one
    // slow spin-up or AV-scanned compile cannot flip a playing disc
    // to "no disc". Only a successful status with no audio tracks
    // clears the disc.
    if (raw.error && !raw.discDrive) {
      recordDiag(raw);
      lastError = raw.error;
      if (raw.drives && raw.drives.length) drives = raw.drives;
      log('CD status check failed (keeping last known disc state): ' +
          raw.error);
      return;
    }
    drives = raw.drives || [];
    lastError = raw.error || '';
    // discDrive = drive with .cda tracks; tocDrive = ready drive the
    // helper TOC-probed because it had none (enhanced/mixed-mode).
    const drive = drives.find(d => d.letter === raw.discDrive) ||
                  drives.find(d => d.letter === raw.tocDrive);
    let source = 'cda';
    let rawTracks = (drive && drive.tracks) || [];
    if (!rawTracks.length && raw.toc) {
      const td = tracksFromTocDiag(raw.toc);
      rawTracks = td.tracks;
      raw.tocReason = td.reason;
      if (rawTracks.length) source = 'toc';
    } else if (!rawTracks.length && !raw.toc && raw.tocError) {
      raw.tocReason = 'TOC probe failed (see tocError)';
    } else if (!rawTracks.length && !raw.toc && !raw.tocPending) {
      raw.tocReason = drives.length && drives.every(d => !d.ready)
        ? 'no ready drive, TOC not probed this check'
        : 'no TOC returned';
    }
    recordDiag(raw);
    if (!rawTracks.length && raw.tocPending && !raw.toc) {
      recordDiag(raw);
      // Detection line only; TOC probe never reported. Unknown, not
      // a removal -- keep the last known disc.
      lastError = lastError || 'CD TOC probe did not report';
      return;
    }
    if (!drive || !rawTracks.length) {
      if (disc) { log('CD removed (' + disc.drive + ')'); onDiscGone(); }
      disc = null; return;
    }
    const tracks = rawTracks.slice().sort((a, b) => a.n - b.n)
      .filter(t => t.frames > 0 && t.startFrame >= 150);
    if (!tracks.length) {
      raw.tocReason = 'all ' + rawTracks.length +
        ' tracks filtered (frames>0,start>=150): ' +
        rawTracks.map(t => t.n + '@' + t.startFrame + '+' + t.frames).join(' ');
      recordDiag(raw);
      if (disc) { log('CD removed (' + disc.drive + ')'); onDiscGone(); }
      disc = null; return;
    }
    const cdaLeadout = tracks[tracks.length - 1].startFrame +
                       tracks[tracks.length - 1].frames;
    const tocLead = tocLeadout(raw.toc, tracks);
    const leadout = tocLead || cdaLeadout;
    const id = discId(tracks, leadout);
    const key = crypto.createHash('sha1')
      .update(tracks.map(t => t.startFrame + ':' + t.frames).join(',') +
              '|' + leadout).digest('hex').slice(0, 16);
    if (disc && disc.key === key) {
      disc.drive = drive.letter;
      if (source === 'cda') disc.source = 'cda';
      return;
    }
    log('audio CD detected in ' + drive.letter + ': ' + tracks.length +
        ' tracks via ' + source + ', lead-out frame ' + leadout +
        (tocLead ? ' (TOC)' : ' (.cda)') + ', discId ' + id);
    if (raw.tocError) log('CD TOC read failed: ' + raw.tocError);
    else if (raw.toc && !tocLead && source === 'cda')
      log('CD TOC did not match .cda starts; ignoring TOC. raw=' +
          JSON.stringify(raw.toc).slice(0, 400));
    disc = { key, discId: id, drive: drive.letter, leadout, source,
             tocUsed: !!tocLead || source === 'toc', toc: raw.toc || null,
             tracks: tracks.map(t => ({ n: t.n, startFrame: t.startFrame,
               frames: t.frames, durationSec: Math.round(t.frames / 75),
               title: 'Track ' + t.n, artist: '' })),
             artist: FAKE ? 'SYNC CD Test' : 'Unknown Artist',
             album: FAKE ? 'Fake Disc (SYNC_CD_FAKE)' : 'Audio CD',
             art: '', mbid: '', metaSource: FAKE ? 'fake' : 'none' };
    resetSession(tracks[0].n);
    pruneCache();
    loadCachedMeta();
    lookupMusicBrainz();   // async; names appear in later status polls
  }

  function onDiscGone() {
    resetSession(1);
    if (activeRip) killRip(activeRip);
  }

  async function refresh(force) {
    if (!supported) { checkedAt = Date.now(); return; }
    if (checking) return checking;
    checking = (async () => {
      try {
        let raw;
        if (FAKE) raw = fakeDisc();
        else {
          const args = ['-Mode', 'status', '-Dll', DLL];
          // Enhanced disc in a drive Windows reports NOT ready would
          // never be TOC-probed (probe was ready-only). Probe
          // not-ready drives on forced refresh and at most every
          // 20 s while no disc is known, so an empty drive is not
          // spun up on every 3 s poll.
          if (!disc && (force || Date.now() - lastNotReadyProbe > 20000)) {
            args.push('-ProbeNotReady', '1');
            lastNotReadyProbe = Date.now();
          }
          const pin = process.env.SYNC_CD_DRIVE;
          if (pin && /^[A-Za-z]:$/.test(pin)) args.push('-Drive', pin.toUpperCase());
          const r = await runHelper(args, 20000);
          raw = parseHelperStatus(r.out);
          if (!raw) {
            // No usable JSON: spawn/policy/AV failure, or killed
            // before the detection line. Report the exact helper
            // path + exit + stderr; adoptDisc keeps the last disc.
            raw = { drives: [], discDrive: null, toc: null,
              error: 'cd-helper failed (' + HELPER + '): ' +
                (r.timedOut ? 'timed out after 20s' :
                 'exit ' + r.code) +
                ((r.err || r.out) ?
                  ' - ' + (r.err || r.out).slice(0, 300) : '') };
          } else if (r.timedOut && !raw.toc && !raw.error) {
            // Detection line arrived; TOC/compile stage hung and was
            // killed. With .cda tracks the disc stands. With no
            // tracks but a TOC probe pending (ready data/enhanced
            // disc) the result is unknown, so the error makes
            // adoptDisc keep the last known disc. With neither, the
            // no-disc result was already final before the hang.
            if (raw.discDrive || raw.tocPending)
              raw.error = 'cd-helper TOC stage timed out after 20s ' +
                '(detection result kept; TOC lead-out may lag)';
            else log('cd-helper timed out after final no-disc line');
          } else if (r.code !== 0 && !raw.error && !raw.discDrive &&
                     !raw.tocDrive) {
            raw.error = 'cd-helper exit ' + r.code + ' ' +
              (r.err || r.out).slice(0, 300);
          }
        }
        adoptDisc(raw);
      } catch (e) {
        // Spawn throw etc.: check failed, disc state unknown -- keep
        // the last known disc rather than reporting "no disc".
        lastError = 'cd-helper spawn failed (' + HELPER + '): ' +
          String(e && e.message || e);
        log('CD status failed: ' + lastError);
      } finally { checkedAt = Date.now(); }
    })();
    // Clear after assignment: in fake mode the IIFE above completes
    // synchronously, so clearing inside it would be overwritten here.
    checking.then(() => { checking = null; }, () => { checking = null; });
    return checking;
  }

  async function status(force) {
    // Cheap when no disc (helper skips C# compile); with a disc present
    // poll less often so status checks don't fight the rip for the drive.
    const ttl = disc ? 10000 : 4000;
    if (force || Date.now() - checkedAt > ttl) await refresh(force);
    return snapshot();
  }

  function ripState(n) {
    if (!disc) return { state: 'none', pct: 0 };
    const rec = rips.get(disc.key + '/' + n);
    if (rec) return { state: rec.state,
      pct: rec.expectedBytes ? Math.min(100, Math.floor(
        100 * rec.bytesWritten / rec.expectedBytes)) : 0,
      errors: rec.errors || 0 };
    const final = trackPath(n, false);
    if (fs.existsSync(final)) return { state: 'done', pct: 100, errors: 0 };
    return { state: 'none', pct: 0, errors: 0 };
  }

  function snapshot() {
    return {
      ok: true, supported, platform: process.platform, fake: FAKE,
      present: !!disc, drive: disc ? disc.drive :
        (drives.find(d => d.ready) || drives[0] || {}).letter || null,
      // Diagnostics for a "no disc" report: which helper script was
      // run, whether it exists, every CD-ROM logical drive Windows
      // reported (letter/ready/format/label/.cda count/per-drive
      // error), and any SYNC_CD_DRIVE pin. Empty drives[] with a
      // physical drive present = no drive letter assigned.
      helper: HELPER, helperExists: fs.existsSync(HELPER),
      helperEmbedded, helperSha256: HELPER_SOURCE_SHA256,
      pinnedDrive: process.env.SYNC_CD_DRIVE || null,
      drives: drives.map(d => ({ letter: d.letter, ready: d.ready,
                                 label: d.label || '', format: d.format || '',
                                 audioTracks: (d.tracks || []).length,
                                 cdaFiles: d.cdaFiles, rootFiles: d.rootFiles,
                                 mediaLoaded: d.mediaLoaded,
                                 error: d.error || '' })),
      discKey: disc ? disc.key : null, discId: disc ? disc.discId : null,
      discSource: disc ? (disc.source || 'cda') : null,
      leadoutFrame: disc ? disc.leadout : null, tocUsed: disc ? disc.tocUsed : false,
      artist: disc ? disc.artist : '', album: disc ? disc.album : '',
      art: disc ? disc.art : '', mbid: disc ? disc.mbid : '',
      metaSource: disc ? disc.metaSource : 'none',
      // No server-side cap: every track on the disc is listed (the >12
      // browse cap is the AS shim's fake 12-track disc, not here).
      trackCount: disc ? disc.tracks.length : 0,
      totalDurationSec: disc ? disc.tracks.reduce(
        (a, t) => a + t.durationSec, 0) : 0,
      tracks: disc ? disc.tracks.map(t => Object.assign({}, t,
        { artist: t.artist || disc.artist, album: disc.album,
          url: '/api/cd/track/' + t.n + '.wav', rip: ripState(t.n) })) : [],
      session: sessionCopy(),
      diag: lastDiag ? { discDrive: lastDiag.discDrive || null,
        tocDrive: lastDiag.tocDrive || null,
        tocMethod: lastDiag.tocMethod || '',
        tocError: lastDiag.tocError || '',
        tocReason: lastDiag.tocReason || '',
        tocPending: !!lastDiag.tocPending,
        toc: lastDiag.toc || null } : null,
      diagText: diagText(), diagLog: DIAG_LOG,
      tocError: lastDiag ? (lastDiag.tocError || '') : '',
      error: lastError, checkedAt,
    };
  }

  /* ----- MusicBrainz names (optional, offline-safe) ----- */

  function mbGet(url) {
    return new Promise((resolve, reject) => {
      const req = https.get(url, { headers: {
        'User-Agent': 'SYNC2-Host/0.1 (local Ford SYNC 2 fake-backend)',
        Accept: 'application/json' } }, res => {
        let body = '';
        res.on('data', d => body += d);
        res.on('end', () => {
          if (res.statusCode === 404) return resolve(null);
          if (res.statusCode !== 200)
            return reject(new Error('MusicBrainz HTTP ' + res.statusCode));
          try { resolve(JSON.parse(body)); }
          catch (e) { reject(e); }
        });
      });
      req.setTimeout(7000, () => req.destroy(new Error('MusicBrainz timeout')));
      req.on('error', reject);
    });
  }
  const credit = ac => (ac || []).map(c =>
    (c.name || (c.artist && c.artist.name) || '') + (c.joinphrase || '')).join('');

  async function lookupMusicBrainz() {
    if (!disc || FAKE || process.env.SYNC_CD_NO_MB === '1') return;
    if (mbTried.has(disc.key)) return;
    mbTried.add(disc.key);
    const key = disc.key, inc = 'fmt=json&inc=artist-credits+recordings';
    try {
      let data = await mbGet('https://musicbrainz.org/ws/2/discid/' +
                             disc.discId + '?' + inc);
      if (!data || !data.releases || !data.releases.length) {
        // Fuzzy TOC lookup (handles pregap/lead-out variants).
        const toc = [disc.tracks[0].n, disc.tracks[disc.tracks.length - 1].n,
                     disc.leadout].concat(disc.tracks.map(t => t.startFrame))
                     .join('+');
        data = await mbGet('https://musicbrainz.org/ws/2/discid/-?toc=' +
                           toc + '&' + inc);
      }
      const rel = data && data.releases && data.releases[0];
      if (!rel || !disc || disc.key !== key) {
        if (!rel && disc && disc.key === key)
          log('MusicBrainz: no match for disc ' + disc.discId +
              ' (keeping Track N names)');
        return;
      }
      // Pick the medium that IS this disc: multi-disc releases list
      // several media and the first is not necessarily ours. Prefer a
      // medium whose disc list contains our disc ID, then one whose
      // track count matches, then the first with tracks.
      const mediaList = (rel.media || []).filter(m => (m.tracks || []).length);
      const media = mediaList.find(m => (m.discs || []).some(
                      d => d.id === disc.discId)) ||
                    mediaList.find(m => m.tracks.length === disc.tracks.length) ||
                    mediaList[0] || {};
      disc.album = rel.title || disc.album;
      disc.artist = credit(rel['artist-credit']) || disc.artist;
      disc.mbid = rel.id || '';
      disc.art = disc.mbid ?
        'https://coverartarchive.org/release/' + disc.mbid + '/front-250' : '';
      disc.metaSource = 'musicbrainz';
      // Only adopt per-track titles when counts line up; map by MB
      // position (1-based within the medium) when present so a stray
      // ordering difference can't shift every title by one.
      const mbTracks = media.tracks || [];
      if (mbTracks.length === disc.tracks.length) {
        mbTracks.forEach((mt, i) => {
          const pos = Number(mt.position);
          const t = disc.tracks[(pos >= 1 && pos <= disc.tracks.length)
                                ? pos - 1 : i];
          if (!t) return;
          t.title = mt.title || (mt.recording && mt.recording.title) || t.title;
          t.artist = credit(mt['artist-credit']) ||
                     credit(mt.recording && mt.recording['artist-credit']) || '';
        });
      } else if (mbTracks.length) {
        log('MusicBrainz: medium has ' + mbTracks.length + ' tracks vs ' +
            disc.tracks.length + ' on disc; keeping Track N titles, ' +
            'album/artist still adopted');
      }
      // Cover Art Archive 404s when a release has no front cover; don't
      // hand the UI a broken art URL (it would replace the SYNC default
      // art with a broken image). CAA redirects (307) only when art
      // exists, so a status check is enough; failure keeps the URL.
      if (disc.art) {
        const artOk = await new Promise(resolve => {
          const req = https.get(disc.art, { headers: {
            'User-Agent': 'SYNC2-Host/0.1 (local Ford SYNC 2 fake-backend)' } },
            res => { res.resume(); resolve(res.statusCode !== 404); });
          req.setTimeout(5000, () => { req.destroy(); resolve(true); });
          req.on('error', () => resolve(true));
        });
        if (!disc || disc.key !== key) return;
        if (!artOk) disc.art = '';
      }
      log('MusicBrainz: ' + disc.artist + ' - ' + disc.album +
          ' (' + disc.tracks.length + ' tracks)');
      saveCachedMeta();
    } catch (e) {
      log('MusicBrainz lookup failed (offline?): ' + e.message +
          ' - keeping Track N names');
    }
  }
  function metaPath() { return path.join(CACHE, disc.key, 'meta.json'); }
  function saveCachedMeta() {
    try {
      fs.mkdirSync(path.dirname(metaPath()), { recursive: true });
      fs.writeFileSync(metaPath(), JSON.stringify({
        artist: disc.artist, album: disc.album, art: disc.art,
        mbid: disc.mbid, metaSource: disc.metaSource,
        titles: disc.tracks.map(t => [t.title, t.artist]) }));
    } catch (e) {}
  }
  function loadCachedMeta() {
    try {
      const m = JSON.parse(fs.readFileSync(metaPath(), 'utf8'));
      if (m.metaSource !== 'musicbrainz') return;
      disc.artist = m.artist; disc.album = m.album; disc.art = m.art || '';
      disc.mbid = m.mbid || ''; disc.metaSource = 'musicbrainz';
      (m.titles || []).forEach((pair, i) => {
        if (disc.tracks[i]) { disc.tracks[i].title = pair[0];
                              disc.tracks[i].artist = pair[1]; }
      });
      mbTried.add(disc.key);
      log('CD names from cache: ' + disc.artist + ' - ' + disc.album);
    } catch (e) {}
  }

  /* ----- ripping / cache ----- */

  function trackPath(n, part) {
    return path.join(CACHE, disc.key,
      'track-' + String(n).padStart(2, '0') + '.wav' + (part ? '.part' : ''));
  }
  function pruneCache() {
    try {
      fs.mkdirSync(CACHE, { recursive: true });
      for (const name of fs.readdirSync(CACHE)) {
        const p = path.join(CACHE, name);
        if (name === HELPER_DLL) continue;
        if (/^cd-helper-[0-9a-f]{12}\.ps1$/.test(name)) continue;
        if (disc && name === disc.key) continue;
        if (fs.statSync(p).isDirectory())
          fs.rmSync(p, { recursive: true, force: true });
      }
    } catch (e) { log('CD cache prune failed: ' + e.message); }
  }

  function killRip(rec) {
    if (!rec || rec.state !== 'ripping') return;
    rec.killed = true;
    if (rec.proc) { try { rec.proc.kill(); } catch (e) {} }
    const wasFake = !!(rec.timer || rec.stream);
    if (rec.timer) { clearInterval(rec.timer); rec.timer = null; }
    if (rec.stream) { try { rec.stream.end(); } catch (e) {} rec.stream = null; }
    // Real rips finish via the proc close event; fake rips finish here.
    if (wasFake) finishRip(rec, false, 'pre-empted');
  }

  // priority=true: user asked for this track now - pre-empt a pre-rip.
  // priority=false: background pre-rip - only when the drive is idle.
  function ensureRip(n, priority) {
    const t = disc && disc.tracks.find(x => x.n === n);
    if (!t) return null;
    const key = disc.key + '/' + n;
    let rec = rips.get(key);
    if (rec && (rec.state === 'done' || rec.state === 'ripping')) {
      if (rec.state === 'ripping' && activeRip !== rec && priority &&
          activeRip && activeRip.state === 'ripping') {
        // queued behind another rip; promote by pre-empting it
        const old = activeRip; activeRip = rec; rec.state = 'ripping';
        killRip(old); startRip(rec);
      }
      return rec;
    }
    const final = trackPath(n, false);
    const expectedBytes = 44 + t.frames * SECTOR_BYTES;
    if (fs.existsSync(final) && fs.statSync(final).size === expectedBytes) {
      rec = { key, track: n, state: 'done', final, part: trackPath(n, true),
              expectedBytes, bytesWritten: expectedBytes, errors: 0 };
      rips.set(key, rec); return rec;
    }
    rec = { key, track: n, state: 'queued', final, part: trackPath(n, true),
            expectedBytes, bytesWritten: 0, errors: 0, killed: false };
    rips.set(key, rec);
    if (!activeRip || activeRip.state !== 'ripping') startRip(rec);
    else if (priority) { const old = activeRip; activeRip = rec;
      rec.state = 'ripping'; killRip(old); startRip(rec); }
    return rec;
  }

  function startRip(rec) {
    const t = disc && disc.tracks.find(x => x.n === rec.track);
    if (!t) { rec.state = 'error'; rips.delete(rec.key); return; }
    rec.state = 'ripping'; rec.killed = false; rec.bytesWritten = 0;
    activeRip = rec;
    try { fs.mkdirSync(path.dirname(rec.part), { recursive: true }); }
    catch (e) {}
    try { fs.unlinkSync(rec.part); } catch (e) {}
    log('CD rip track ' + rec.track + ' (' + t.durationSec + 's) from ' +
        disc.drive + ' LBA ' + (t.startFrame - 150));
    if (FAKE) return startFakeRip(rec, t);
    const p = spawn(powershellExe(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
       '-File', HELPER, '-Mode', 'rip', '-Drive', disc.drive,
       '-StartLba', String(t.startFrame - 150), '-Sectors', String(t.frames),
       '-Out', rec.part, '-Dll', DLL],
      { windowsHide: true });
    rec.proc = p;
    let tail = '';
    p.stdout.on('data', d => {
      tail += d;
      const lines = tail.split(/\r?\n/); tail = lines.pop();
      for (const line of lines) {
        const m = /^PROGRESS (\d+) (\d+)/.exec(line);
        if (m) { rec.bytesWritten = 44 + Number(m[1]) * SECTOR_BYTES;
                 rec.errors = Number(m[2]); }
        else if (line.trim()) log('cd-helper: ' + line.trim());
      }
    });
    p.stderr.on('data', d => log('cd-helper stderr: ' + String(d).trim().slice(0, 300)));
    p.on('error', e => finishRip(rec, false, String(e.message || e)));
    p.on('close', code => {
      const size = fs.existsSync(rec.part) ? fs.statSync(rec.part).size : 0;
      if (rec.killed) return finishRip(rec, false, 'pre-empted');
      if (code === 0 && size === rec.expectedBytes) finishRip(rec, true);
      else finishRip(rec, false,
        'helper exit ' + code + ', wrote ' + size + '/' + rec.expectedBytes);
    });
  }

  function startFakeRip(rec, t) {
    // Synthetic disc for Linux dev: sine tone, written ~8x realtime so the
    // growing-file streaming path is exercised exactly like a real rip.
    const dataBytes = t.frames * SECTOR_BYTES;
    rec.stream = fs.createWriteStream(rec.part);
    rec.stream.write(wavHeader(dataBytes));
    rec.bytesWritten = 44;
    const freq = 330 + rec.track * 110;
    let sample = 0;
    const totalSamples = dataBytes / 4;
    rec.timer = setInterval(() => {
      if (!rec.stream || rec.killed) { clearInterval(rec.timer); return; }
      const chunkSamples = 44100 / 2;               // 0.5 s per 62.5 ms tick
      const buf = Buffer.alloc(chunkSamples * 4);
      for (let i = 0; i < chunkSamples && sample < totalSamples; i++, sample++) {
        const v = Math.round(9000 * Math.sin(2 * Math.PI * freq * sample / 44100));
        buf.writeInt16LE(v, i * 4); buf.writeInt16LE(v, i * 4 + 2);
      }
      rec.stream.write(buf);
      rec.bytesWritten += buf.length;
      if (sample >= totalSamples) {
        clearInterval(rec.timer); rec.timer = null;
        rec.stream.end(() => finishRip(rec, !rec.killed,
                                       rec.killed ? 'pre-empted' : ''));
      }
    }, 62);
  }

  function finishRip(rec, ok, why) {
    if (activeRip === rec) activeRip = null;
    rec.proc = null;
    if (ok) {
      try { fs.renameSync(rec.part, rec.final); } catch (e) {
        rec.state = 'error'; log('CD rip rename failed: ' + e.message); return;
      }
      rec.state = 'done'; rec.bytesWritten = rec.expectedBytes;
      log('CD rip track ' + rec.track + ' done' +
          (rec.errors ? ' (' + rec.errors + ' unreadable sectors zero-filled)' : ''));
      // Pre-rip the next track while this one plays (drive is idle now).
      // Skipped under shuffle: the next track is a random pick the
      // player hasn't made yet, so a sequential pre-rip just spins the
      // drive for a track that probably won't play.
      if (disc && session.playing && session.track === rec.track &&
          disc.tracks.length > 1 && !session.mode.shuffle &&
          session.mode.repeat !== 'one') {
        const idx = disc.tracks.findIndex(x => x.n === rec.track);
        ensureRip(disc.tracks[(idx + 1) % disc.tracks.length].n, false);
      }
      startQueuedRip();
    } else {
      rec.state = rec.killed ? 'none' : 'error';
      if (rec.killed) rips.delete(rec.key);
      try { fs.unlinkSync(rec.part); } catch (e) {}
      if (!rec.killed) log('CD rip track ' + rec.track + ' FAILED: ' + why);
      startQueuedRip();
    }
  }
  function startQueuedRip() {
    if (activeRip && activeRip.state === 'ripping') return;
    for (const r of rips.values())
      if (r.state === 'queued') { startRip(r); break; }
  }

  /* ----- HTTP ----- */

  function sendJson(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json',
                          'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  async function streamTrack(req, res, n, query) {
    await status(false);
    const t = disc && disc.tracks.find(x => x.n === n);
    if (!t) return sendJson(res, 404, { error: 'no such CD track (disc present: ' +
                                        !!disc + ')' });
    // app.js tags track URLs with ?disc=<discKey>; if the disc was
    // swapped since, refuse rather than silently playing track N of a
    // different album under the old disc's titles.
    const wantDisc = query && query.get('disc');
    if (wantDisc && wantDisc !== disc.key)
      return sendJson(res, 409, { error: 'disc changed (url disc ' +
        wantDisc + ', current ' + disc.key + ')', discKey: disc.key });
    if (req.method === 'HEAD') {
      // Metadata probe only: no rip started, session untouched.
      res.writeHead(200, { 'Content-Type': 'audio/wav',
        'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
        'Content-Length': 44 + t.frames * SECTOR_BYTES });
      return res.end();
    }
    session.track = n; session.playing = true; session.position = 0;
    const rec = ensureRip(n, true);
    const total = rec.expectedBytes;
    let start = 0, end = total - 1, ranged = false;
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m && (m[1] || m[2])) {
      ranged = true;
      if (m[1]) { start = parseInt(m[1], 10);
                  if (m[2]) end = Math.min(parseInt(m[2], 10), total - 1); }
      else { start = Math.max(0, total - parseInt(m[2], 10)); }
      if (start > end || start >= total) {
        res.writeHead(416, { 'Content-Range': 'bytes */' + total });
        return res.end();
      }
    }
    const headers = { 'Content-Type': 'audio/wav', 'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1, 'Cache-Control': 'no-store' };
    if (ranged) headers['Content-Range'] =
      'bytes ' + start + '-' + end + '/' + total;
    res.writeHead(ranged ? 206 : 200, headers);

    // Tail-follow the growing .part file; total length is known up front
    // from the TOC, so the element sees a normal finite WAV throughout.
    let offset = start, closed = false;
    res.on('close', () => closed = true);
    while (offset <= end && !closed) {
      const file = rec.state === 'done' ? rec.final : rec.part;
      let size = 0;
      try { size = fs.statSync(file).size; } catch (e) {}
      if (size > offset) {
        const want = Math.min(size, end + 1) - offset;
        const buf = await readSlice(file, offset, Math.min(want, 262144));
        if (!buf.length) { await sleep(60); continue; }
        offset += buf.length;
        if (!res.write(buf)) await new Promise(r => res.once('drain', r));
      } else if (rec.state === 'done' || rec.state === 'error' ||
                 rec.state === 'none') {
        // Rip ended short (disc yanked / error): pad silence so the
        // element finishes the track cleanly instead of hanging.
        const pad = Math.min(end + 1 - offset, 262144);
        if (pad <= 0) break;
        log('CD stream padding ' + pad + ' bytes (rip state ' + rec.state + ')');
        offset += pad;
        if (!res.write(Buffer.alloc(pad)))
          await new Promise(r => res.once('drain', r));
      } else {
        await sleep(90);   // rip still catching up
      }
    }
    if (!closed) res.end();
  }
  function readSlice(file, offset, length) {
    return new Promise(resolve => {
      const chunks = [];
      const s = fs.createReadStream(file, { start: offset,
                                            end: offset + length - 1 });
      s.on('data', c => chunks.push(c));
      s.on('end', () => resolve(Buffer.concat(chunks)));
      s.on('error', () => resolve(Buffer.alloc(0)));
    });
  }

  // AS CD option enums: CDRepeat/CDShuffle/CDIntroScan are 1=on, 2=off
  // in the shim (repeat==1 is repeat-track in its ticker). Accept those
  // numbers as well as explicit strings/booleans from JS. Repeat 3 is
  // taken as repeat-all (unverified against a real unit; string form
  // from JS is unambiguous and preferred).
  function applyMode(body) {
    const m = session.mode;
    if (body.repeat !== undefined) {
      const r = body.repeat;
      if (r === 'off' || r === 'one' || r === 'all') m.repeat = r;
      else if (Number(r) === 1) m.repeat = 'one';
      else if (Number(r) === 2) m.repeat = 'off';
      else if (Number(r) === 3) m.repeat = 'all';
      else return 'bad repeat ' + r;
    }
    for (const k of ['shuffle', 'scan']) {
      if (body[k] !== undefined) {
        const v = body[k];
        if (typeof v === 'boolean') m[k] = v;
        else if (Number(v) === 1) m[k] = true;
        else if (Number(v) === 2 || Number(v) === 0) m[k] = false;
        else return 'bad ' + k + ' ' + v;
      }
    }
    log('CD mode: repeat=' + m.repeat + ' shuffle=' + m.shuffle +
        ' scan=' + m.scan);
    return '';
  }
  function shufflePick() {
    if (disc.tracks.length < 2) return session.track;
    let n = session.track;
    while (n === session.track)
      n = disc.tracks[Math.floor(Math.random() * disc.tracks.length)].n;
    return n;
  }

  async function transport(body) {
    await status(false);
    if (!disc) return { code: 409, obj: { error: 'no audio CD present',
                                           session: sessionCopy() } };
    if (body.discKey && body.discKey !== disc.key)
      return { code: 409, obj: { error: 'disc changed (body discKey ' +
        body.discKey + ', current ' + disc.key + ')',
        discKey: disc.key, session: sessionCopy() } };
    const action = String(body.action || '');
    const idx = disc.tracks.findIndex(x => x.n === session.track);
    const pick = i => disc.tracks[(i + disc.tracks.length) %
                                   disc.tracks.length].n;
    let stopped = false;
    // A mode payload may ride along with any action, or stand alone.
    if (action === 'mode' || body.repeat !== undefined ||
        body.shuffle !== undefined || body.scan !== undefined) {
      const bad = applyMode(body);
      if (bad) return { code: 400, obj: { error: bad } };
    }
    if (action === 'mode') {
      // options only; playback untouched
    } else if (action === 'play' || action === 'track' || action === 'prerip') {
      const n = Number(body.track) || session.track;
      if (!disc.tracks.some(x => x.n === n))
        return { code: 404, obj: { error: 'no track ' + n } };
      ensureRip(n, action !== 'prerip');
      if (action !== 'prerip') {
        session.track = n; session.playing = true;
        session.position = Number(body.position) || 0;
      }
    } else if (action === 'next' || action === 'prev') {
      // Manual next honours shuffle (like AS cdSkip); prev stays
      // sequential (JS already maps prev>3s to restart-current).
      const n = (action === 'next' && session.mode.shuffle)
        ? shufflePick() : pick(idx + (action === 'next' ? 1 : -1));
      ensureRip(n, true);
      session.track = n; session.playing = body.playing !== false;
      session.position = 0;
    } else if (action === 'ended') {
      // Player reports the element finished the current track (or the
      // intro-scan timer fired: same advance, repeat-one ignored so
      // scan keeps moving). Response track = what to play next;
      // stopped=true means repeat-off at disc end: play nothing.
      const scanAdvance = body.scan === true;
      if (session.mode.repeat === 'one' && !scanAdvance) {
        ensureRip(session.track, true);
        session.playing = true; session.position = 0;
      } else if (session.mode.shuffle) {
        const n = shufflePick();
        ensureRip(n, true);
        session.track = n; session.playing = true; session.position = 0;
      } else if (idx >= disc.tracks.length - 1 &&
                 session.mode.repeat === 'off' && !scanAdvance) {
        session.playing = false; session.position = 0; stopped = true;
      } else {
        const n = pick(idx + 1);
        ensureRip(n, true);
        session.track = n; session.playing = true; session.position = 0;
      }
    } else if (action === 'pause') {
      session.playing = false;
      if (body.position !== undefined) session.position = Number(body.position) || 0;
    } else if (action === 'stop') {
      session.playing = false; session.position = 0;
    } else {
      return { code: 400, obj: { error: 'unknown action ' + action } };
    }
    const t = disc.tracks.find(x => x.n === session.track);
    return { code: 200, obj: { ok: true, stopped,
      session: sessionCopy(),
      track: t ? Object.assign({}, t, { artist: t.artist || disc.artist,
        album: disc.album, url: '/api/cd/track/' + t.n + '.wav',
        rip: ripState(t.n) }) : null } };
  }

  async function eject() {
    if (activeRip) killRip(activeRip);
    if (FAKE) { fakeEjected = true; disc = null; checkedAt = 0; resetSession(1);
      return { ok: true, eject: 'fake disc ejected (status?refresh=1 reinserts)' }; }
    const drive = (disc && disc.drive) ||
                  (drives.find(d => d.ready) || drives[0] || {}).letter;
    if (!drive) return { ok: false, error: 'no CD drive found' };
    const r = await runHelper(['-Mode', 'eject', '-Drive', drive, '-Dll', DLL],
                              15000);
    disc = null; checkedAt = 0;
    resetSession(1);
    return { ok: r.code === 0, drive, detail: r.out || r.err };
  }

  async function handle(req, res, url, query) {
    try {
      if (url === '/api/cd' || url === '/api/cd/status') {
        if (FAKE && query && query.get('refresh') === '1') fakeEjected = false;
        return sendJson(res, 200, await status(query && query.get('refresh') === '1'));
      }
      const tm = /^\/api\/cd\/track\/(\d+)(?:\.wav)?$/.exec(url);
      if (tm && (req.method === 'GET' || req.method === 'HEAD'))
        return streamTrack(req, res, Number(tm[1]), query);
      if ((url === '/api/cd/transport' || url === '/api/cd/eject') &&
          req.method === 'POST') {
        const chunks = []; let size = 0;
        req.on('data', c => { size += c.length; if (size < 16384) chunks.push(c); });
        req.on('end', async () => {
          let body = {};
          try { body = JSON.parse(Buffer.concat(chunks).toString() || '{}'); }
          catch (e) {}
          if (url === '/api/cd/eject') return sendJson(res, 200, await eject());
          const r = await transport(body);
          sendJson(res, r.code, r.obj);
        });
        return;
      }
      return sendJson(res, 404, { error: 'unknown CD endpoint ' + url });
    } catch (e) {
      log('CD endpoint error: ' + (e && e.stack || e));
      if (!res.headersSent) sendJson(res, 500, { error: String(e.message || e) });
      else try { res.end(); } catch (_) {}
    }
  }

  return { handle, status, snapshot,
           _disc: () => disc, _session: () => session,
           _adoptDisc: adoptDisc };   // test hook (mock helper output)
}

module.exports = { createCd, discId, parseCda, wavHeader,
                   parseHelperStatus, tracksFromToc, tracksFromTocDiag,
                   embeddedHelperSource, materializeHelper,
                   HELPER_SOURCE_SHA256 };
