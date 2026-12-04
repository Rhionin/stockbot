# Flash a StickS3 build from GitHub CI on Windows

You can flash a CI build without installing Python, Rust, Visual Studio, or ESP-IDF.
Use this helper from a checkout containing the bundle support. Use a successful
**Firmware Rust** run (or the main **CI** run when it builds firmware). Older
artifacts without `manifest.json` cannot be used by this helper.

For download access, install GitHub CLI once and sign in:

```powershell
winget install GitHub.cli
gh auth login
```

Find the run number in the URL of a successful Actions run. Use that ID:

```powershell
.\firmware\stockbot.ps1 FlashArtifact -RunId 123456789
```

The helper downloads only `firmware-rust-sticks3_u173` from that run, checks its
commit and run identity, then verifies its file sizes, SHA-256 hashes, and target.
It downloads pinned espflash if needed. Network and authentication errors stop the
command before flashing. Artifacts expire after seven days; select another
successful run or use a previously downloaded and extracted bundle:

```powershell
.\firmware\stockbot.ps1 FlashArtifact -BundlePath C:\firmware\sticks3
```

Hashes detect damaged or mixed files; they are not an independent signature. Only
use local bundles obtained from this repository's trusted CI. The manifest shows
both the source commit and build commit (a PR build may compile a merge commit).

Connect the StickS3. The command lists current COM ports and asks which one is the
device. Download mode may change COM3 to COM4. An explicit `-Port COM4` is accepted
only if it is currently present. If the device changes ports during transition,
enter download mode, inspect the new port list, and rerun the same command.

The command uses `--flash-size 8mb`, `--before usb-reset`, and the bootloader,
partition table and ELF from the same bundle. It performs no full-chip erase.

## Record a validation session

Recheck the COM port after flashing, then run:

```powershell
.\firmware\stockbot.ps1 Bench -BundlePath C:\firmware\sticks3 -Port COM3 -ReportDirectory C:\firmware\bench
```

Bench captures 15 seconds of serial output and guides the boot, offline reboot,
power cycle, queue drain, diagnostics, and factory-reset checks. Use a test pairing
for the factory-reset check. Each check requires an operator result: pass, fail,
or skipped. `results.md` records the commit, run, time, and starting port;
`serial.log` contains a bounded serial sample. Use `-CaptureSeconds 0` to skip
capture, or up to 60 for a longer sample. Capture errors do not count as a pass.

The log filter removes lines containing common credential or scan-field labels.
Do not enter setup credentials during capture; inspect logs before sharing them.
Results are physical observations and must not be inferred from build or flash
success. Save an initial report before any power disconnect, and keep the exact
bundle for reproducing a failed test.
