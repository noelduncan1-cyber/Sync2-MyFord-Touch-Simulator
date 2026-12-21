# Firmware

This app runs Ford's real SYNC 2 screens, so you need to bring the
firmware yourself. It isn't bundled here.

## What you need

**`EA5T-14D544-BA`** — SYNC Gen2 **V3.10**, CCPU **16180**,
the final SYNC 2 release.

That's the Ford update package for your car — get it from Ford's
SYNC update download for your VIN, or use the update files you
already have. This project doesn't link to or mirror Ford firmware.

## How to install it

Open the app and **drag the firmware into the setup window**.
Any of these work:

- the Ford update `.zip`
- the raw `EA5T-14D544-BA.sec` file
- a `.zip` of the extracted firmware
- the extracted firmware folder

Setup extracts and installs it automatically. That's the whole job —
no manual unpacking, no folder renaming.

Already have an extracted folder? You can also name it
`extracted-fs`, put it beside the exe, and the app will find it.

## Other versions

`EA5T-14D544-BA` is the version this was built and tested against.
3.8 (`EA5T-14D544-AD`) has the same layout and may mostly work.
2.11 and older (the original look) aren't supported — the backend
expects the 3.10 screens.
