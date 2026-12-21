# SYNC 2 host - real audio CD helper (Windows built-ins only, no admin).
# Spawned by server.js (cd.js) as:
#   powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass `
#     -File cd-helper.ps1 -Mode status|rip|eject [-Drive E:] [...]
#
# Modes:
#   status  Enumerate CD-ROM drives; for an audio CD parse the Track##.cda
#           stubs Windows synthesises (44-byte RIFF/CDDA: track number at
#           0x16, start frame at 0x1C, length in frames at 0x20; 75
#           frames/sec, start frame is absolute = LBA + 150) and read the
#           raw TOC via IOCTL_CDROM_READ_TOC. Emits a detection JSON
#           line FIRST (drives/.cda tracks, tocPending=1 when a TOC
#           probe follows), then a second line with the TOC, so the
#           slow first C# compile can never gate disc detection --
#           cd.js parses the last valid line and keeps the detection
#           line if the TOC stage is killed by its timeout.
#           A ready drive with no .cda tracks is TOC-probed too:
#           enhanced/mixed-mode discs mount their data session in
#           Windows and hide the .cda stubs, but the TOC still lists
#           the audio tracks (cd.js synthesises tracks from it; a
#           data-only TOC still means no audio disc).
#           NOTE: no C# is compiled when no disc is ready, so the
#           idle (empty-drive) poll stays cheap.
#   rip     Read raw CD-DA sectors (IOCTL_CDROM_RAW_READ, TrackMode=CDDA,
#           DiskOffset = LBA * 2048, 2352 bytes/sector out) and write a
#           WAV file whose header already carries the exact final size,
#           so the browser can stream the growing file. Progress lines
#           "PROGRESS <sectorsDone> <errorSectors>" on stdout, then
#           "DONE <sectors> <errorSectors>". Unreadable sectors are
#           retried singly, then zero-filled (silence) so one scratch
#           never kills a track.
#   eject   MCI "set <drive> door open" (winmm; still ships with Win11).
#
# The C# below is compiled at runtime with Add-Type (in-box .NET
# Framework compiler, user-level, nothing installed). When -Dll points
# at a writable path the compiled assembly is cached there and reused,
# which keeps rip start-up fast after the first disc. Bump the dll
# filename in cd.js (HELPER_DLL) whenever the C# changes.
param(
  [string]$Mode = 'status',
  [string]$Drive = '',
  [long]$StartLba = 0,
  [long]$Sectors = 0,
  [string]$Out = '',
  [string]$Dll = '',
  [int]$ProbeNotReady = 0
)
$ErrorActionPreference = 'Stop'

$script:SyncCdSource = @'
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

public static class SyncCd
{
    [DllImport("kernel32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    static extern IntPtr CreateFile(string name, uint access, uint share,
        IntPtr sec, uint disp, uint flags, IntPtr tmpl);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool DeviceIoControl(IntPtr h, uint code, byte[] inBuf,
        uint inSize, byte[] outBuf, uint outSize, out uint returned,
        IntPtr overlapped);
    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool CloseHandle(IntPtr h);
    [DllImport("winmm.dll", CharSet = CharSet.Unicode)]
    static extern uint mciSendString(string cmd, IntPtr ret, uint len, IntPtr cb);

    const uint IOCTL_CDROM_READ_TOC = 0x00024000u;
    const uint IOCTL_CDROM_READ_TOC_EX = 0x00024054u;
    const uint IOCTL_CDROM_RAW_READ = 0x0002403Eu;
    const int SECTOR_BYTES = 2352;          // 44100 Hz * 2 ch * 2 B / 75 fps
    const int CHUNK_SECTORS = 26;           // 26*2352 = 61152 B, under 64 KB

    static IntPtr OpenDrive(string drive)
    {
        // drive is like "E:"; device path is \\.\E:
        IntPtr h = CreateFile("\\\\.\\" + drive, 0x80000000u, 0x00000003u,
            IntPtr.Zero, 3u, 0u, IntPtr.Zero);
        if (h == new IntPtr(-1))
            throw new Exception("CreateFile " + drive + " failed, Win32 error "
                + Marshal.GetLastWin32Error());
        return h;
    }

    // Raw CDROM_TOC: Length[2], FirstTrack, LastTrack, then 8-byte
    // TRACK_DATA entries (Reserved, Control/Adr, TrackNumber, Reserved1,
    // Address[4]). Returned verbatim; cd.js interprets + cross-checks it
    // against the .cda stubs before trusting any of it.
    public static byte[] ReadToc(string drive)
    {
        // READ_TOC_EX format TOC, Msf=1, SessionTrack=1: returns TOC
        // for ALL sessions (enhanced CD audio session included).
        // Obsolete READ_TOC is fallback only. Returns method in
        // LastTocMethod so cd.js diagnostics show which path worked.
        IntPtr h = OpenDrive(drive);
        try
        {
            byte[] buf = new byte[804];     // 4 + 100 * 8
            uint ret;
            byte[] inBuf = new byte[] { 0x80, 1, 0, 0 };
            if (DeviceIoControl(h, IOCTL_CDROM_READ_TOC_EX, inBuf, 4, buf,
                    (uint)buf.Length, out ret, IntPtr.Zero) && ret >= 4)
            {
                LastTocMethod = "READ_TOC_EX";
                byte[] toc = new byte[ret];
                Array.Copy(buf, toc, (int)ret);
                return toc;
            }
            int exErr = Marshal.GetLastWin32Error();
            if (!DeviceIoControl(h, IOCTL_CDROM_READ_TOC, null, 0, buf,
                    (uint)buf.Length, out ret, IntPtr.Zero))
                throw new Exception("READ_TOC_EX failed Win32 " + exErr +
                    "; IOCTL_CDROM_READ_TOC failed, Win32 error "
                    + Marshal.GetLastWin32Error());
            if (ret < 4) throw new Exception("TOC too short: " + ret);
            LastTocMethod = "READ_TOC(fallback,EX err " + exErr + ")";
            byte[] toc2 = new byte[ret];
            Array.Copy(buf, toc2, (int)ret);
            return toc2;
        }
        finally { CloseHandle(h); }
    }
    public static string LastTocMethod = "";

    static bool RawRead(IntPtr h, long lba, int sectors, byte[] buf)
    {
        // RAW_READ_INFO { LARGE_INTEGER DiskOffset; ULONG SectorCount;
        //                 TRACK_MODE_TYPE TrackMode; }  (16 bytes w/ padding)
        // DiskOffset is LBA * 2048 even though sectors return 2352 bytes.
        byte[] inBuf = new byte[16];
        BitConverter.GetBytes(lba * 2048L).CopyTo(inBuf, 0);
        BitConverter.GetBytes((uint)sectors).CopyTo(inBuf, 8);
        BitConverter.GetBytes(2).CopyTo(inBuf, 12);   // CDDA
        uint ret;
        bool ok = DeviceIoControl(h, IOCTL_CDROM_RAW_READ, inBuf, 16, buf,
            (uint)(sectors * SECTOR_BYTES), out ret, IntPtr.Zero);
        return ok && ret == (uint)(sectors * SECTOR_BYTES);
    }

    static void WriteWavHeader(Stream s, long dataBytes)
    {
        BinaryWriter w = new BinaryWriter(s);
        w.Write(new char[] { 'R', 'I', 'F', 'F' });
        w.Write((uint)(36 + dataBytes));
        w.Write(new char[] { 'W', 'A', 'V', 'E' });
        w.Write(new char[] { 'f', 'm', 't', ' ' });
        w.Write((uint)16);                  // fmt chunk size
        w.Write((ushort)1);                 // PCM
        w.Write((ushort)2);                 // stereo
        w.Write((uint)44100);
        w.Write((uint)176400);              // byte rate
        w.Write((ushort)4);                 // block align
        w.Write((ushort)16);                // bits/sample
        w.Write(new char[] { 'd', 'a', 't', 'a' });
        w.Write((uint)dataBytes);
        w.Flush();
    }

    // Returns "<sectorsWritten> <errorSectors>".
    public static string Rip(string drive, long startLba, long sectorCount,
        string outPath)
    {
        IntPtr h = OpenDrive(drive);
        long errors = 0;
        try
        {
            using (FileStream fs = new FileStream(outPath, FileMode.Create,
                       FileAccess.Write, FileShare.Read))
            {
                WriteWavHeader(fs, sectorCount * SECTOR_BYTES);
                byte[] buf = new byte[CHUNK_SECTORS * SECTOR_BYTES];
                byte[] one = new byte[SECTOR_BYTES];
                long done = 0;
                int sinceProgress = 0;
                while (done < sectorCount)
                {
                    int n = (int)Math.Min((long)CHUNK_SECTORS,
                        sectorCount - done);
                    if (RawRead(h, startLba + done, n, buf))
                    {
                        fs.Write(buf, 0, n * SECTOR_BYTES);
                    }
                    else
                    {
                        // Chunk failed (scratch / marginal sector): fall
                        // back to single sectors, retry once, zero-fill
                        // what still will not read.
                        for (int i = 0; i < n; i++)
                        {
                            if (RawRead(h, startLba + done + i, 1, one))
                            {
                                fs.Write(one, 0, SECTOR_BYTES);
                            }
                            else
                            {
                                Thread.Sleep(60);
                                if (RawRead(h, startLba + done + i, 1, one))
                                {
                                    fs.Write(one, 0, SECTOR_BYTES);
                                }
                                else
                                {
                                    Array.Clear(one, 0, SECTOR_BYTES);
                                    fs.Write(one, 0, SECTOR_BYTES);
                                    errors++;
                                }
                            }
                        }
                    }
                    done += n;
                    fs.Flush();   // to the OS so the server can tail-stream
                    if (++sinceProgress >= 10 || done >= sectorCount)
                    {
                        sinceProgress = 0;
                        Console.WriteLine("PROGRESS " + done + " " + errors);
                        Console.Out.Flush();
                    }
                }
                fs.Flush();
            }
        }
        finally { CloseHandle(h); }
        return sectorCount + " " + errors;
    }

    public static string Eject(string drive)
    {
        uint rc = mciSendString("open " + drive + " type cdaudio alias syncCd",
            IntPtr.Zero, 0, IntPtr.Zero);
        if (rc != 0) return "open failed rc=" + rc;
        rc = mciSendString("set syncCd door open", IntPtr.Zero, 0, IntPtr.Zero);
        mciSendString("close syncCd", IntPtr.Zero, 0, IntPtr.Zero);
        return rc == 0 ? "ok" : "door open failed rc=" + rc;
    }
}
'@

function Load-SyncCd {
  if ('SyncCd' -as [type]) { return }
  if ($Dll -and (Test-Path -LiteralPath $Dll)) {
    try { Add-Type -Path $Dll; if ('SyncCd' -as [type]) { return } } catch { }
  }
  if ($Dll) {
    # Compile ONCE to a per-process temp DLL, load that, then move it
    # into the cache. (Was: compile in-memory, then compile AGAIN to
    # the cache path -- double first-run latency, and status+rip
    # spawns racing to write the same DLL could corrupt the cache.)
    # Any failure here falls through to the in-memory compile.
    try {
      $dir = Split-Path -Parent $Dll
      if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
      }
      $tmpDll = "$Dll.$PID.tmp.dll"
      Add-Type -TypeDefinition $script:SyncCdSource -Language CSharp `
        -OutputAssembly $tmpDll
      if (-not ('SyncCd' -as [type])) {
        # Move into the cache BEFORE loading (a loaded assembly locks
        # its file); if the cache is locked by a concurrent spawn,
        # load the temp copy instead -- cache stays valid either way.
        try {
          Move-Item -LiteralPath $tmpDll -Destination $Dll -Force
          Add-Type -Path $Dll
        } catch {
          try { Add-Type -Path $tmpDll } catch { }
        }
      }
      if ('SyncCd' -as [type]) { return }
    } catch { }
  }
  Add-Type -TypeDefinition $script:SyncCdSource -Language CSharp
}

function Get-CdDrives {
  $media = @{}
  if ($ProbeNotReady) {
    try {
      foreach ($c in @(Get-CimInstance Win32_CDROMDrive -ErrorAction Stop)) {
        if ($c.Drive) { $media[$c.Drive] = [bool]$c.MediaLoaded }
      }
    } catch { }
  }
  $result = @()
  foreach ($d in [System.IO.DriveInfo]::GetDrives()) {
    if ($d.DriveType -ne [System.IO.DriveType]::CDRom) { continue }
    $letter = $d.Name.TrimEnd('\')          # "E:"
    $ready = $false; $label = ''; $format = ''; $tracks = @(); $err = ''
    $rootFiles = $null; $cdaFiles = $null
    try { $ready = $d.IsReady } catch { $err = $_.Exception.Message }
    if ($ready) {
      try { $label = $d.VolumeLabel } catch { }
      # CDFS + label "Audio CD" for a plain audio CD; UDF/ISO9660
      # with a volume label = data/enhanced session mounted. Surfaced
      # in /api/cd/status so a no-disc report shows what Windows saw.
      try { $format = $d.DriveFormat } catch { }
      try {
        $rootFiles = @(Get-ChildItem -LiteralPath $d.RootDirectory.FullName `
          -Force -ErrorAction Stop).Count
        $files = @(Get-ChildItem -LiteralPath $d.RootDirectory.FullName `
          -Filter 'Track*.cda' -File -Force -ErrorAction Stop | Sort-Object Name)
        $cdaFiles = $files.Count
        foreach ($f in $files) {
          $b = [System.IO.File]::ReadAllBytes($f.FullName)
          if ($b.Length -ge 44 -and
              [System.Text.Encoding]::ASCII.GetString($b, 8, 4) -eq 'CDDA') {
            $tracks += [pscustomobject]@{
              n          = [int][BitConverter]::ToUInt16($b, 0x16)
              startFrame = [long][BitConverter]::ToUInt32($b, 0x1C)
              frames     = [long][BitConverter]::ToUInt32($b, 0x20)
              serial     = [long][BitConverter]::ToUInt32($b, 0x18)
            }
          }
        }
      } catch { $err = $_.Exception.Message }
    }
    $result += [pscustomobject]@{
      letter = $letter; ready = [bool]$ready; label = $label
      format = $format; tracks = @($tracks); error = $err
      rootFiles = $rootFiles; cdaFiles = $cdaFiles
      mediaLoaded = $(if ($media.ContainsKey($letter)) { $media[$letter] } else { $null })
    }
  }
  return @($result)
}

try {
  if ($Mode -eq 'status') {
    $drives = @(Get-CdDrives)
    $discDrive = $null
    foreach ($d in $drives) {
      if ($Drive -and $d.letter -ne $Drive) { continue }
      if ($d.tracks.Count -gt 0) { $discDrive = $d; break }
    }
    # TOC probe targets: the .cda disc drive (lead-out cross-check),
    # else every ready drive with no .cda tracks (enhanced/mixed-mode
    # audio hidden behind a mounted data session; cd.js decides from
    # the TOC whether audio tracks exist). Empty/not-ready drives are
    # never probed, so the idle poll compiles no C#.
    $probe = @()
    if ($discDrive) { $probe = @($discDrive) }
    else {
      foreach ($d in $drives) {
        if ($Drive -and $d.letter -ne $Drive) { continue }
        if ($d.ready -or $ProbeNotReady) { $probe += $d }
      }
    }
    $discLetter = $null
    if ($discDrive) { $discLetter = $discDrive.letter }
    # Detection line first: if the C# compile / TOC IOCTL below hangs
    # and cd.js kills us at its timeout, this line already stands.
    # NOTE: never name this $out -- param [string]$Out is the same
    # variable (PowerShell names are case-insensitive) and would coerce
    # the object to a '@{...}' string, breaking the JSON line.
    $statusOut = [pscustomobject]@{
      drives = @($drives)
      discDrive = $discLetter; tocDrive = $null
      toc = $null; tocError = ''; tocMethod = ''
      tocPending = [bool]($probe.Count -gt 0)
      error = ''
    }
    ConvertTo-Json -InputObject $statusOut -Depth 6 -Compress
    [Console]::Out.Flush()
    $detectionEmitted = $true
    if ($probe.Count -gt 0) {
      $toc = $null; $tocError = ''; $tocLetter = $null; $tocMethod = ''
      foreach ($pd in $probe) {
        try {
          Load-SyncCd
          $raw = [SyncCd]::ReadToc($pd.letter)
          $entries = @()
          for ($i = 4; $i + 8 -le $raw.Length; $i += 8) {
            $entries += [pscustomobject]@{
              control = [int]($raw[$i + 1] -band 0x0F)
              adr     = [int](($raw[$i + 1] -band 0xF0) / 16)
              track   = [int]$raw[$i + 2]
              addr    = @([int]$raw[$i + 4], [int]$raw[$i + 5],
                          [int]$raw[$i + 6], [int]$raw[$i + 7])
            }
          }
          $toc = [pscustomobject]@{
            first = [int]$raw[2]; last = [int]$raw[3]; entries = @($entries)
          }
          $tocLetter = $pd.letter; $tocMethod = [SyncCd]::LastTocMethod
          # .cda disc: this TOC is the cross-check, done. No-.cda
          # probe: stop at the first TOC with an audio entry
          # (track 1-99, control data bit clear); a data-only TOC
          # means keep looking at other ready drives, if any.
          if ($discDrive) { break }
          $hasAudio = $false
          foreach ($e in $entries) {
            if ($e.track -ge 1 -and $e.track -le 99 -and
                -not ($e.control -band 4)) { $hasAudio = $true; break }
          }
          if ($hasAudio) { break }
        } catch { $tocError = $_.Exception.Message }
      }
      # NOTE: never name this $out -- param [string]$Out is the same
    # variable (PowerShell names are case-insensitive) and would coerce
    # the object to a '@{...}' string, breaking the JSON line.
    $statusOut = [pscustomobject]@{
        drives = @($drives)
        discDrive = $discLetter; tocDrive = $tocLetter
        toc = $toc; tocError = $tocError; tocMethod = $tocMethod
        tocPending = $false
        error = ''
      }
      ConvertTo-Json -InputObject $statusOut -Depth 6 -Compress
    }
  }
  elseif ($Mode -eq 'rip') {
    if ($Drive -notmatch '^[A-Za-z]:$') { throw "bad drive '$Drive'" }
    if ($Sectors -le 0) { throw "bad sector count $Sectors" }
    if (-not $Out) { throw 'missing -Out' }
    Load-SyncCd
    $r = [SyncCd]::Rip($Drive, $StartLba, $Sectors, $Out)
    Write-Output "DONE $r"
  }
  elseif ($Mode -eq 'eject') {
    if ($Drive -notmatch '^[A-Za-z]:$') { throw "bad drive '$Drive'" }
    Load-SyncCd
    $r = [SyncCd]::Eject($Drive)
    ConvertTo-Json -InputObject ([pscustomobject]@{ eject = $r }) -Compress
  }
  else { throw "unknown mode '$Mode'" }
} catch {
  if ($Mode -eq 'status' -and $detectionEmitted) {
    # Detection line already stands; a TOC-stage failure must not
    # supersede it with an error line cd.js would parse instead.
  }
  elseif ($Mode -eq 'status') {
    ConvertTo-Json -InputObject ([pscustomobject]@{
      drives = @(); discDrive = $null; tocDrive = $null
      toc = $null; tocError = ''; tocMethod = ''; tocPending = $false
      error = $_.Exception.Message
    }) -Depth 4 -Compress
  } else {
    Write-Output "ERROR $($_.Exception.Message)"
    exit 1
  }
}
