"""Count only isolated bench receipts. Never emit scan IDs or contents."""
import pathlib
import sqlite3
import sys

db = pathlib.Path(sys.argv[1]).resolve(strict=True)
with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as connection:
    print(connection.execute("SELECT COUNT(*) FROM device_scan_receipts").fetchone()[0])
