# Weekly restore drill

`.github/workflows/restore-drill.yml` proves every Sunday (11:23 UTC) that Fly production's data can be restored. CJ chose this design on 2026-12-26 (#1210, option A: test the live copy).

## What it checks

1. It restores the live Litestream replica (`s3://pantry-pi-backups/litestream/pantry`) onto the GitHub runner. That's the same copy a Fly machine restores from when it boots with an empty volume.
2. `stockbot-backup drill` then checks that restored copy against the newest nightly backup in `nightly/`:
   - SQLite `integrity_check` is `ok`.
   - Every table the nightly manifest lists exists.
   - The restored copy is on the same migration as the nightly backup, or a later one.
   - It holds at least half the nightly backup's rows. The replica is newer, so a much smaller copy means data was lost.
3. The newest nightly encrypted backup is under 26 hours old, and its size and sha256 match its manifest. The drill hashes the ciphertext and never decrypts it, so the age private key stays on CJ's computer.

The run prints one line of counts and object names to the job summary, never row contents. It uploads nothing, and it deletes the restored copy at the end. A failure arrives as GitHub's usual failed-workflow email.

## Setup (CJ)

Create a Cloudflare R2 API token with **Object Read only** permission, scoped to the `pantry-pi-backups` bucket. Then save these three repository secrets under Settings → Secrets and variables → Actions:

| Secret | Value |
| --- | --- |
| `DRILL_R2_ACCOUNT_ID` | The Cloudflare account id that owns the bucket |
| `DRILL_R2_ACCESS_KEY_ID` | The token's access key id |
| `DRILL_R2_SECRET_ACCESS_KEY` | The token's secret access key |

Run it once by hand from the Actions tab (Restore drill → Run workflow). Until the nightly backup is turned on (the Fly secret `BACKUP_AGE_RECIPIENT`), the drill fails with "there is no nightly backup". That failure is correct.

## Running the check yourself

```bash
go run ./cmd/backup drill --db restored.db --secrets r2.env
```

`r2.env` holds `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET`, and must be readable only by its owner.
