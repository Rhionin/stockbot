# Google Play store listing (English, default)

## App name (30 max)

Stockbot: Pantry Inventory

## Short description (80 max)

Scan groceries in and out, see what's running low, and build your shopping list.

## Full description (4000 max)

Stockbot keeps track of what's in your pantry, fridge and freezer, so you know what you have before you shop.

SCAN IT IN, SCAN IT OUT
Point your phone's camera at a barcode when you bring something home, and again when you use it up. Stockbot looks up the product name in a public product database and keeps the count for you. You can also use a USB barcode scanner or a small Wi-Fi scanner in the kitchen, and scans land in a queue you review from your phone.

SEE WHAT YOU HAVE
- Inventory shows every item and how many you have, with expiry dates where you add them.
- Group similar products, like every brand of peanut butter, and track them together.
- History shows what came in and what was used, with charts of how your stock changes over time.

KNOW WHAT TO BUY
- Set how much of each item you like to keep on hand, or let Stockbot suggest an amount from how fast you use it.
- Restock shows what's below target.
- The shopping list fills itself from what's running low.
- If you shop at Kroger, you can connect your Kroger account and send the list to your Kroger cart. This is optional.

SHARE WITH YOUR HOUSEHOLD
- Invite the people you live with. Everyone sees the same inventory and list.
- Get a notification when someone scans, so nothing is stocked twice.
- Belong to more than one household and switch between them.

YOUR DATA
- Your inventory is not sold or used for ads.
- Export your household's data at any time.
- Delete your account from inside the app.

Stockbot is an independent app and is not affiliated with or endorsed by Kroger.

## Category

House & Home (suggested)

## Contact and links

- Privacy policy: https://stockbot.rhionin.com/privacy
- Account deletion: https://github.com/Rhionin/stockbot/blob/master/docs/account-deletion.md

## Graphics

| Play field | File | Size |
| --- | --- | --- |
| App icon | [icon-512.png](icon-512.png) | 512×512 |
| Feature graphic | [feature-graphic-1024x500.png](feature-graphic-1024x500.png) | 1024×500 |
| Phone screenshots, in order | [screenshots/](screenshots/) | 1080×1920 each |

The icon is `android-shell/assets/icon.png` flattened onto its own teal, because Play rounds the corners itself.

## Regenerating the screenshots

The screenshots come from the real app with a demo household. `frontend/e2e/store-listing-screenshots.spec.ts` seeds it and captures each screen; it is skipped unless `STORE_LISTING_DIR` is set. Build the server first (`go build -o bin/stockbot-server ./cmd/server`), then from `frontend/`:

```bash
STORE_LISTING_DIR=../docs/store-listing/screenshots npx playwright test store-listing-screenshots --trace off
```

Set `CHROMIUM_PATH` if Playwright's own browser is not installed.
