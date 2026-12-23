# Open Food Facts sign-in: can a browser page write to Open Food Facts directly?

Issue #1150. Decides between design **F** (the device writes straight to Open Food Facts) and **D** (Stockbot's server passes each contribution through).

Probe: [`scripts/spikes/off-cors-probe.mjs`](../../scripts/spikes/off-cors-probe.mjs), run on 2026-12-23 with system Chromium via Playwright, from a page served at `http://127.0.0.1:<port>`. Staging only (`https://world.openfoodfacts.net`), test barcode `2000000992817`, `fetch` without `credentials: 'include'`, every call limited to 20 s. Re-run: `cd frontend && CHROMIUM_PATH=/usr/bin/chromium timeout 300 node ../scripts/spikes/off-cors-probe.mjs`.

## Verdict

**F is viable (proven on staging, 2026-12-23).** With a real staging account, a page on another origin wrote a product edit and two photos straight to Open Food Facts, read every response, and read the product back with the name and both 1200×900 images credited to that account. See [Proof with a real staging account](#proof-with-a-real-staging-account). The first run's result follows.

**First run: not proven either way; CORS is not the obstacle, the test login is.** Open Food Facts staging answers cross-origin requests with `Access-Control-Allow-Origin: *` and lets the page read every response (status and body), including on the write endpoints. But staging rejected the documented public test login (`off` / `off`) on every write, so no write or photo upload ever landed and the read-back was empty. F is **likely viable on CORS grounds** and must be re-checked with a login that works before it is relied on.

## Results

| # | Call | Page sent it | Page could read response | Status / body | ACAO / ACAM / ACAH | Write landed |
|---|------|--------------|--------------------------|---------------|--------------------|--------------|
| 1 | `POST /cgi/product_jqm2.pl` multipart, basic auth | yes | yes | 403, HTML "Error" page (curl shows "Incorrect user name or password") | `*` / `HEAD, GET, PATCH, POST, PUT, OPTIONS` / `DNT,User-Agent,X-User-Agent,X-Requested-With,If-Modified-Since,Cache-Control,Content-Type,Range,If-None-Match,Authorization` | no |
| 1b | same, no basic auth | yes | yes | 403, same | same | no |
| 2 | `POST /cgi/product_image_upload.pl` multipart + JPEG, basic auth | yes | yes | 403, HTML "Error" page | same | no |
| 2b | same, no basic auth | yes | yes | 403, same | same | no |
| 3a | `PATCH /api/v3/product/<code>` JSON, basic auth | yes | yes | 403 `invalid_user_id_and_password` (JSON) | same | no |
| 3b | `POST /api/v3/product/<code>` JSON, basic auth | yes | yes | 403 `invalid_user_id_and_password` (JSON) | same | no |
| 4 | `GET /api/v2/product/<code>.json`, with and without basic auth | yes | yes | 404 `product not found` | same | n/a (nothing to read back) |

Notes:
- **Preflight.** Playwright does not report CORS preflights, so the `preflight` flag in the script's output is always false. Raw `curl -X OPTIONS` with an `Origin` header returned `204` with `Access-Control-Allow-Origin: *`, the methods above and `Access-Control-Allow-Headers` including `Content-Type` and `Authorization`, for `product_jqm2.pl`, `product_image_upload.pl`, `/api/v3/product/<code>` and `/api/v2/product/<code>.json`, both with and without basic auth. Basic auth does not block the preflight. Chromium sent the `Authorization` header (rows 1, 2, 3, 4 with basic auth) and the responses were readable, so that header is accepted cross-origin.
- **Basic-auth layer.** Rows 1/1b and 2/2b behave the same with and without it, so it is not what breaks a cross-origin call. Staging answered the write calls without HTTP basic auth too (a 403 from the application, not a 401 challenge).
- **Why 403.** The same calls from `curl` give the same 403 with the same message, so the failure is the credentials, not the browser or CORS. `off` / `off` was not accepted on staging on this date.
- **Fields.** No field name differed from the issue's list; none could be confirmed against a successful write.
- The v3 image upload endpoint was not tried; only the v3 product write (rows 3a/3b) was.
- Not tested: whether a real account's login would also be accepted cross-origin (it is the same code path as `off`/`off`, since the 403 comes from the application after CORS headers are added), and whether production (`world.openfoodfacts.org`) sends the same CORS headers. The CORS config looks like a shared nginx rule, but that is not verified.

## Production headers

Issue #1161. Script: [`scripts/spikes/off-prod-headers.mjs`](../../scripts/spikes/off-prod-headers.mjs), run on 2026-12-23 against `https://world.openfoodfacts.org` only. Read-only: OPTIONS and GET, never a write, no account, every call limited to 20 s. Origin sent: `http://127.0.0.1:5173` (the browser row used the probe page's own `http://127.0.0.1:<port>`). Re-run: `cd frontend && CHROMIUM_PATH=/usr/bin/chromium node ../scripts/spikes/off-prod-headers.mjs`.

ACAM is `HEAD, GET, PATCH, POST, PUT, OPTIONS` and ACAH is `DNT,User-Agent,X-User-Agent,X-Requested-With,If-Modified-Since,Cache-Control,Content-Type,Range,If-None-Match,Authorization` on every row; no `Access-Control-Allow-Credentials` was sent.

| # | Call | Status | ACAO | Page could read response |
|---|------|--------|------|--------------------------|
| 1 | `OPTIONS /cgi/product_jqm2.pl` (request POST, header content-type) | 204 | `*` | n/a (preflight) |
| 2 | `OPTIONS /cgi/product_image_upload.pl` (same) | 204 | `*` | n/a (preflight) |
| 3 | `OPTIONS /api/v3/product/3017620422003` (same) | 204 | `*` | n/a (preflight) |
| 4 | `GET /api/v2/product/3017620422003.json?fields=code` with Origin | 200 | `*` | n/a (curl-style fetch) |
| 5 | same GET from a Chromium page on a local origin | 200 | `*` | yes, body `{"code":"3017620422003","product":{"code":"3017620422003"},"status":1,...}` |

**Verdict: same as staging.** Production allows cross-site POST preflights with `Content-Type` and `Authorization` and lets a local-origin page read responses. Whether a real write lands on production was not tested (it would need an account and a write).

## Proof with a real staging account

Run by the manual workflow `.github/workflows/off-signin-probe.yml` (runs 51465119035 and 51465546256, 2026-12-23), with a throwaway staging account from the `OFF_STAGING_USER` and `OFF_STAGING_PASS` repository secrets. Same probe, same local origin, staging only.

| # | Call | Page could read response | Result |
|---|------|--------------------------|--------|
| 1 | `POST /cgi/product_jqm2.pl`, with and without basic auth | yes | 200 `{"status":1,"status_verbose":"fields saved"}` |
| 2 | `POST /cgi/product_image_upload.pl`, 1×1 JPEG (first run) | yes | 200 but refused: "The picture is too small." An image-size check, not sign-in or CORS. |
| 2 | `POST /cgi/product_image_upload.pl`, 1200×900 JPEG drawn in the page (second run), with and without basic auth | yes | 200 `"status":"status ok"`, image ids 1 and 2 |
| 3a | `PATCH /api/v3/product/<code>` with `product.product_name` | yes | 200 `success_with_warnings`: `product_name` is an "unrecognized field" in v3, which uses another shape for names. Use the v2 form endpoints, or check v3's field names before relying on it. |
| 3b | `POST /api/v3/product/<code>` | yes | 405 `invalid_api_method`: v3 writes are `PATCH` only |
| 4 | `GET /api/v2/product/<code>.json` | yes | `product_name` "Stockbot CORS probe" and images 1 and 2 (full size 1200×900), `uploader` = the staging account |

Every response carried `Access-Control-Allow-Origin: *`. Staging's extra basic-auth layer made no difference.

**For the F build:** use `product_jqm2.pl` for fields and `product_image_upload.pl` for photos, as `multipart/form-data` with `user_id` and `password` in the form, never cookies (`credentials: 'include'` is not needed). Photos must be real-sized: the 1×1 image was refused. Production sends the same CORS headers (above). A real production write was deliberately not tested.

Re-run: Actions → "Open Food Facts sign-in probe" → Run workflow. It writes to staging only, under a made-up `200…` barcode.

## Docs used

- Open Food Facts API introduction: https://openfoodfacts.github.io/openfoodfacts-server/api/
- Product write and image upload tutorial: https://openfoodfacts.github.io/openfoodfacts-server/api/tutorial-off-api/
- Staging environment and test login: https://openfoodfacts.github.io/openfoodfacts-server/api/#test-environment
