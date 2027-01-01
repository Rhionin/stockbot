# Cloudflare DNS for stockbot.rhionin.com

OpenTofu config for the DNS records that point `stockbot.rhionin.com` at the
Pi (through the Cloudflare Tunnel) or at Fly.io. Cutover and rollback are one
reviewed change to `target`.

## What it manages

- `stockbot.rhionin.com`: a proxied CNAME. `target = "tunnel"` points it at
  `<tunnel_id>.cfargotunnel.com`; `target = "fly"` points it at
  `fly_hostname`, the app-specific host `fly certs add` gives (such as
  `<id>.stockbot-inventory.fly.dev`). There is no default: a `fly` run without
  it fails, so an apply cannot repoint the live record at a guessed host.
- `_acme-challenge.stockbot.rhionin.com`: a CNAME to the value
  `fly certs add stockbot.rhionin.com` prints. With the proxy on, Fly needs it
  to issue the certificate. An empty `acme_challenge_target` creates no record.
- `_fly-ownership.stockbot.rhionin.com`: the TXT record `fly certs add` asks
  for (content like `app-<id>`). An empty `fly_ownership_value` creates no
  record. Copy the content exactly as Cloudflare stores it, quotes included if
  the API shows them, or the plan shows a change.

Every record has `prevent_destroy`. A plan that would delete or replace one
fails instead, so clearing a variable cannot take a live record down. To
really remove one, delete the `lifecycle` block in a reviewed change first.

DNS records only. The R2 bucket, the WAF rate-limit rule and the
`pantry.rhionin.com` redirect stay as they are; moving them here is a
follow-up.

## No remote state

The `stockbot` record already exists, so each run imports it with an `import`
block (zone id from the zone lookup, record id from `stockbot_record_id`) and
then plans and applies. The challenge record is imported the same way once you
set `acme_challenge_record_id`, and the ownership record once you set
`fly_ownership_record_id`. With no state backend there are no extra
credentials to hold, and the config only ever manages these records, so losing
state costs nothing as long as both ids are set: the next run imports again.

## API token

Create a Cloudflare API token limited to the `rhionin.com` zone with exactly:

- Zone · DNS · Edit
- Zone · Zone · Read

Pass it as `CLOUDFLARE_API_TOKEN`. It cannot change zone settings, so the SSL
mode below is a manual step.

## Variables

| Variable | Default | Meaning |
| --- | --- | --- |
| `target` | none | `tunnel` or `fly`; anything else fails validation. |
| `tunnel_id` | none | Tunnel id (not secret). |
| `stockbot_record_id` | none | Id of the existing `stockbot` record (not secret). |
| `acme_challenge_target` | `""` | Value from `fly certs add`; empty creates no challenge record. |
| `acme_challenge_record_id` | `""` | Id of the existing challenge record; set once it exists. Needs `acme_challenge_target`. |
| `fly_hostname` | `""` | Host the live record points at for `target = "fly"`; required for `fly`. |
| `fly_ownership_value` | `""` | Content of the `_fly-ownership` TXT record; empty creates none. |
| `fly_ownership_record_id` | `""` | Id of the existing ownership record; set once it exists. Needs `fly_ownership_value`. |
| `zone_name` | `rhionin.com` | Zone to look up. |

## Cutover and rollback

1. Run `fly certs add stockbot.rhionin.com` and set `acme_challenge_target` to
   the CNAME value it prints. Apply with `target = "tunnel"` so the challenge
   record exists before the flip. Then record the challenge record's id (the
   dashboard, or `GET /zones/:id/dns_records?name=_acme-challenge.stockbot.rhionin.com`)
   and set `acme_challenge_record_id`, so later runs import it instead of
   trying to create it again.
2. Set the Cloudflare SSL/TLS mode to **Full (strict)** in the dashboard. Fly
   serves a valid certificate, so strict works once it is issued; the token
   cannot change this. Check the current mode first; if it is already Full
   (strict), nothing to do.
3. Cutover: change `target` to `fly` and apply. Only the `stockbot` record's
   content changes.
4. Rollback: change `target` back to `tunnel` and apply. Nothing else changes.

## Checks

`scripts/infra-check.sh` runs `tofu fmt -check`, `tofu validate` and
`tofu test` (a mocked Cloudflare provider, no credentials) for the module in
`modules/dns`. The import blocks sit in the root config because the mock
provider cannot import; `tofu validate` covers the root. CI's `infra` job runs
the script when a pull request touches the `infra` area of `scripts/ci_areas.py`
(and on every master push), with OpenTofu installed by
`scripts/install-ci-tool.sh` at a version pinned by checksum.

## Plan and apply in GitHub Actions

- **Pull requests** get no plan. A pull request runs its branch's own workflow
  file, so any branch could read a token handed to it. The `infra` job's
  `tofu test` and validate need no token.
- **Apply** is the `DNS apply` workflow (`infra-apply.yml`), started by hand
  from master with `target` = `tunnel` or `fly`. It always plans and shows the
  plan in the run summary; it applies that saved plan only when `apply` is
  ticked. Run it unticked first to review the change.
- It reads the secret `CLOUDFLARE_DNS_API_TOKEN` (as `CLOUDFLARE_API_TOKEN`,
  in the plan-and-apply step only) and these repo **variables** (not secrets):
  `CLOUDFLARE_TUNNEL_ID`, `CLOUDFLARE_STOCKBOT_RECORD_ID`,
  `CLOUDFLARE_FLY_HOSTNAME` (required for `target = fly`; the run stops before
  planning without it), and optionally `CLOUDFLARE_ACME_CHALLENGE_TARGET`,
  `CLOUDFLARE_ACME_CHALLENGE_RECORD_ID`, `CLOUDFLARE_FLY_OWNERSHIP_VALUE` and
  `CLOUDFLARE_FLY_OWNERSHIP_RECORD_ID`.
- To match the live zone, set each variable to what the record already holds
  (dashboard, or `GET /zones/:id/dns_records?name=<record name>`), then run the
  workflow unticked with `target = fly`: the plan should show no changes.
- `Fly and Cloudflare preflight` (`fly-cloudflare-preflight.yml`) checks that
  both tokens work before any of this.
