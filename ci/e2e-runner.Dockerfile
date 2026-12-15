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
FROM mcr.microsoft.com/playwright:v1.66.0-noble@sha256:34fd38488e4367bb217f88795119f8f07eb2822ee8684d7f24d3430945319bbe

RUN apt-get update \
    && apt-get install -y --no-install-recommends poppler-utils \
    && rm -rf /var/lib/apt/lists/*
