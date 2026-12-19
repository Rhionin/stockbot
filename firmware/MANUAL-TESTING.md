# Scanner manual test plan (StickS3)

For someone who has never seen this scanner. Allow about 45 minutes.

The scanner is a small stick with a screen and a barcode reader. You scan a product, it tells the
Stockbot app, and the app keeps count of what is on the shelf. Your job is to check that it does
what each step says, and to write down anything that differs, even if it seems minor.

## Before you start

Get these from your manager:

- [ ] The charged scanner and its USB-C cable and charger
- [ ] A phone or computer signed in to the Stockbot app
- [ ] The Wi-Fi name and password
- [ ] The app's web address (you need it in test 9)
- [ ] Permission to switch off the Wi-Fi router for a few minutes (tests 7 and 8). Everyone on that
      network loses internet while it is off.
- [ ] Four different products with barcodes. One should be the baking powder.

### Know the parts

| Part | What it does |
|---|---|
| **Scan button** (front, below the screen) | Hold to scan when the stick is not plugged in |
| **Mode button** (a side button) | Press to switch between stock out and stock in |
| **Power button** (the other side button) | Click once to turn on. Double-click to turn off |

If you are unsure which is which, ask, or see the
[maker's diagram](https://docs.m5stack.com/en/core/StickS3). Do not hold the power button down: that
puts the stick in a programming mode. If it happens, click it once to restart.

**Never hold the mode button for more than a second** until test 9. After 5 seconds it offers to
change the Wi-Fi, and after 10 seconds it offers to erase everything.

### Reading the screen

The screen has three lines: a coloured heading (**STOCK OUT** or **STOCK IN**), a middle message,
and a bottom line. The usual resting screen is:

> STOCK OUT / Ready to scan / Queues for review

"Queues for review" means a scan waits in the app until a person approves it.

### Keeping the real stock count safe

Your test scans appear in the app under **Scan Queue**. Press **Remove** on each one when a test
tells you to. **Do not press Confirm**: that changes the real stock count.

## The tests

For each test, mark **Pass** or **Fail**. If it fails, note what you saw and the time.

### 1. Plug in and listen

1. Plug the stick into the charger.
2. Expect **CHARGING / Charging nn% / Hands-free ready** for about 2 seconds, then **Ready to
   scan**.
3. Leave it alone for 2 minutes and listen.

**Pass if:** the screen settles on Ready to scan, and there is no buzzing, hissing, clicking or
repeating sound while it sits idle.

- [ ] Pass  [ ] Fail. Notes:

### 2. Scan while plugged in

1. Keep it plugged in and still. Do not press anything.
2. Hold the baking powder barcode in front of the reader.
3. Listen for a beep and read the screen.
4. In the app, open **Scan Queue**.

**Pass if:** you hear a beep, the screen shows the product name and "Queued -1", and one new entry
for baking powder is in the queue. Remove it.

- [ ] Pass  [ ] Fail. Notes:

### 3. The screen goes back by itself

1. Scan product 1 and count seconds.
2. **Pass if** the result stays about 10 seconds, then Ready to scan returns.
3. Scan product 2. About 5 seconds later, scan product 3.
4. **Pass if** product 3's result replaces product 2's and stays a full 10 seconds.
5. Remove the three entries.

- [ ] Pass  [ ] Fail. Notes:

### 4. Stock in and stock out

1. Click the mode button once. If the screen was dim, the first click only wakes it.
2. Expect a two-note chime and **STOCK IN**.
3. Scan product 1. In the app, the new entry should be a stock **in**.
4. Click the mode button again. Expect a chime and **STOCK OUT**.
5. Click it to **STOCK IN** once more, then leave the stick alone for 6 minutes. You can do test 6's
   walking while you wait, as long as you do not scan or press anything.
6. **Pass if** it went back to **STOCK OUT** on its own.
7. Remove the entry.

- [ ] Pass  [ ] Fail. Notes:

### 5. Scan on battery

1. Unplug the stick. A short reminder to put it back on the dock may appear.
2. Point it at product 1 **without** pressing anything. It should not scan.
3. Hold the scan button and point at product 1.
4. **Pass if** it scans only while the button is held, and the entry reaches the app. Remove it.

This one has failed before, so note exactly what happens.

- [ ] Pass  [ ] Fail. Notes:

### 6. Scan where it will be used

1. Take the stick to the shelf or room where it will normally be.
2. Scan product 1 there (hold the scan button, or plug it in at that spot).
3. **Pass if** the product name appears within about 5 seconds. "Saved offline" means the Wi-Fi did
   not reach: note the location.
4. Remove the entry.

- [ ] Pass  [ ] Fail. Notes:

### 7. Wi-Fi outage

1. Plug the stick in. Switch the Wi-Fi router **off** and wait 30 seconds.
2. Scan products 1, 2 and 3, a few seconds apart. Write down the order.
3. Expect **Saved offline** each time (it may take a few seconds), with **1**, **2**, then **3
   waiting to send**.
4. Wait 15 seconds. Expect **Ready to scan** with **3 waiting to send** underneath.
5. Switch the router **on**. Within a few minutes expect **Saved scans sent**, then Ready to scan.
6. **Pass if** the app shows all three, once each, in the order you scanned. Remove them.

- [ ] Pass  [ ] Fail. Notes:

### 8. Switched off with scans waiting

1. Router **off** again, wait 30 seconds. Stick plugged in.
2. Scan products 1, 2 and 3. Expect **3 waiting to send**.
3. Unplug the stick, then double-click the power button. The screen must go dark.
4. Wait 30 seconds. Click the power button once.
5. **Pass so far if** it shows **3 waiting to send**.
6. Plug it in and switch the router on. Wait up to 5 minutes for the bottom line to return to
   **Queues for review**. There is no "Saved scans sent" message after a restart.
7. **Pass if** the app shows all three, once each. Remove them.

- [ ] Pass  [ ] Fail. Notes:

### 9. Erase and set up again (do this last)

Check you have the Wi-Fi password and the app's web address before you start.

1. Router **off**, wait 30 seconds. Scan products 1 and 2, so that **2 waiting to send** shows.
   These must never reach the app.
2. Hold the mode button. At 5 seconds the screen offers to update Wi-Fi: **keep holding**. At 10
   seconds it says **LET GO TO ERASE**. Let go.
3. Expect **READY TO SET UP** and a network name starting `Scanner-Setup-`.
4. Switch the router on.
5. In the app: menu, **Devices**, **Connect a scanner**. Leave this open. The code in it expires, so
   get a new one if the app says so.
6. On your phone, join the `Scanner-Setup-` network. On the page that opens (**Set up your
   scanner**), enter the Wi-Fi name and password. Check **Server address** matches the app's web
   address. Press **Save and connect**.
7. Expect **CONNECT HOUSEHOLD / Scan the pairing barcode to connect**.
8. Hold the scan button and point at the barcode in the app. If it is too small to read, print it
   with **Print setup & wall sheet**.
9. Expect **CONNECTED** with the household name, then Ready to scan. Check the bottom line says
   **Queues for review**. If it says **Updates stock now**, change the scanner's setting under
   **Devices** before scanning anything else.
10. Scan the baking powder.

**Pass if** the new scan reaches the app and the two from step 1 never do. Remove the entry.

- [ ] Pass  [ ] Fail. Notes:

## Finish

- [ ] Router is on.
- [ ] No test entries are left in Scan Queue.
- [ ] Stick is plugged in and shows Ready to scan.
- [ ] Send your manager this sheet. Include the time of every failure, and any odd sound, restart or
      blank screen. Leave the stick powered: it keeps a log that a developer can read.
