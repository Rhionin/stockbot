# Browser-test runner for the Frontend e2e and America/Denver CI jobs.
#
# The base image already carries Chromium and its system libraries and fonts,
# so CI runners never download OS packages from a live mirror (the #859 release
# failed on exactly that download). Poppler is the one extra package: the print
# ruler e2e shells out to pdftoppm. It is installed here, once, at image build.
#
# The Playwright tag must equal @playwright/test in frontend/package-lock.json
# and the digest must match what ci.yml pins; scripts/validate_e2e_image.py
# fails CI on any drift. Bump procedure: docs/ci-e2e-image.md.
FROM mcr.microsoft.com/playwright:v1.65.2-noble@sha256:d25b33f3d4d72b7cdc149823ebe8ced8df5d9cd2ceb543cfc92e1bfac071d2e5

RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils \
    && rm -rf /var/lib/apt/lists/*
