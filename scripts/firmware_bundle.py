#!/usr/bin/env python3
"""Describe the complete firmware flash bundle produced by CI."""
import argparse
import hashlib
import json
import os
from pathlib import Path


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    parser.add_argument("target")
    args = parser.parse_args()
    names = ("stockbot-scanner-esp", "bootloader.bin", "partitions_8mb_ota.csv", "firmware.bin")
    files = {}
    for name in names:
        data = (args.directory / name).read_bytes()
        if not data:
            raise ValueError(f"Empty bundle file: {name}")
        files[name] = {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
    manifest = {
        "schemaVersion": 1,
        "repository": os.environ["GITHUB_REPOSITORY"],
        "runId": os.environ["GITHUB_RUN_ID"],
        "sourceSha": os.environ["FIRMWARE_SOURCE_SHA"],
        "buildSha": os.environ["GITHUB_SHA"],
        "target": args.target,
        "flashSize": "8mb",
        "espflashVersion": os.environ["ESPFLASH_VERSION"],
        "espIdfVersion": os.environ["ESP_IDF_VERSION"],
        "files": files,
    }
    (args.directory / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")


if __name__ == "__main__":
    main()
