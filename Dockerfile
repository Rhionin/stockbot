# syntax=docker/dockerfile:1

ARG COMMIT_HASH=unknown
ARG COMMIT_TIME=
ARG COMMIT_SUBJECT_B64=
ARG BUILD_TIME=
ARG VERSION=dev

# Frontend build stage
FROM --platform=$BUILDPLATFORM node:26-alpine AS frontend
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
# The web build imports @stockbot/shared and the React Native shared UI in
# @stockbot/ui, which resolve to /src/shared and /src/ui next to this WORKDIR.
# Copy them before the production bundle.
COPY shared/ /src/shared/
COPY ui/ /src/ui/
COPY docs/release-notes/ /src/docs/release-notes/
COPY frontend/ ./
# Stamp the bundle with the build identity so the menu names the code the page
# is running, not whatever server answers later.
ARG COMMIT_HASH
ARG COMMIT_TIME
ARG COMMIT_SUBJECT_B64
ARG VERSION
RUN BUILD_COMMIT="${COMMIT_HASH}" BUILD_COMMIT_TIME="${COMMIT_TIME}" \
    BUILD_SUBJECT_B64="${COMMIT_SUBJECT_B64}" BUILD_VERSION="${VERSION}" \
    npm run build

# Litestream and a static busybox for the entrypoint script. The pinned
# version and checksums are read by deploy/entrypoint_test.sh too.
FROM --platform=$BUILDPLATFORM alpine:3.22 AS litestream
ARG TARGETARCH
ARG LITESTREAM_VERSION=0.3.13
ARG LITESTREAM_SHA256_AMD64=eb75a3de5cab03875cdae9f5f539e6aedadd66607003d9b1e7a9077948818ba0
ARG LITESTREAM_SHA256_ARM64=9585f5a508516bd66af2b2376bab4de256a5ef8e2b73ec760559e679628f2d59
RUN apk add --no-cache curl
RUN case "${TARGETARCH}" in \
      amd64) sum="${LITESTREAM_SHA256_AMD64}" ;; \
      arm64) sum="${LITESTREAM_SHA256_ARM64}" ;; \
      *) echo "no Litestream checksum for ${TARGETARCH}" >&2; exit 1 ;; \
    esac && \
    curl -fsSL -o /tmp/litestream.tar.gz "https://github.com/benbjohnson/litestream/releases/download/v${LITESTREAM_VERSION}/litestream-v${LITESTREAM_VERSION}-linux-${TARGETARCH}.tar.gz" && \
    echo "${sum}  /tmp/litestream.tar.gz" | sha256sum -c - && \
    tar -xzf /tmp/litestream.tar.gz -C /usr/local/bin litestream
FROM alpine:3.22 AS busybox
RUN apk add --no-cache busybox-static

# Go build stage
FROM --platform=$BUILDPLATFORM golang:1.27-alpine AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY . .
COPY --from=frontend /src/frontend/dist/ ./internal/webui/assets/
RUN mkdir -p /data /out /hubdata
RUN sh deploy/build-host-bundle.sh /out/host-bundle
# Redeclared so this stage inherits the global build-args. Docker exports
# those args into this shell, which expands ${COMMIT_*}, ${BUILD_TIME}, and
# ${VERSION}. $$COMMIT_HASH must not be used: $$ is the shell's PID, so the
# binary is stamped with 1COMMIT_HASH. The subject arrives base64-encoded so
# quotes and spaces never enter this line.
ARG COMMIT_HASH
ARG COMMIT_TIME
ARG COMMIT_SUBJECT_B64
ARG BUILD_TIME
ARG VERSION
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build \
    case "${COMMIT_HASH}" in *COMMIT_HASH*) echo "COMMIT_HASH was not substituted" >&2; exit 1 ;; esac; \
    case "${COMMIT_TIME}" in *COMMIT_TIME*) echo "COMMIT_TIME was not substituted" >&2; exit 1 ;; esac; \
    case "${BUILD_TIME}" in *BUILD_TIME*) echo "BUILD_TIME was not substituted" >&2; exit 1 ;; esac; \
    case "${VERSION}" in *VERSION*) echo "VERSION was not substituted" >&2; exit 1 ;; esac; \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath \
    -ldflags="-s -w -X github.com/Rhionin/stockbot/internal/buildinfo.Commit=${COMMIT_HASH} -X github.com/Rhionin/stockbot/internal/buildinfo.CommittedAt=${COMMIT_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.BuiltAt=${BUILD_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.Version=${VERSION} -X github.com/Rhionin/stockbot/internal/buildinfo.subjectStamp=${COMMIT_SUBJECT_B64}" \
    -o /out/stockbot-server ./cmd/server && \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath \
    -ldflags="-s -w -X github.com/Rhionin/stockbot/internal/buildinfo.Commit=${COMMIT_HASH} -X github.com/Rhionin/stockbot/internal/buildinfo.CommittedAt=${COMMIT_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.BuiltAt=${BUILD_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.Version=${VERSION} -X github.com/Rhionin/stockbot/internal/buildinfo.subjectStamp=${COMMIT_SUBJECT_B64}" \
    -o /out/stockbot-backup ./cmd/backup && \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath \
    -ldflags="-s -w -X github.com/Rhionin/stockbot/internal/buildinfo.Commit=${COMMIT_HASH}" \
    -o /out/stockbot-hub ./cmd/hub && \
    mkdir -p /out/host-bundle/bin && \
    CGO_ENABLED=0 GOOS=${TARGETOS} GOARCH=${TARGETARCH} \
    go build -trimpath \
    -ldflags="-s -w -X github.com/Rhionin/stockbot/internal/buildinfo.Commit=${COMMIT_HASH} -X github.com/Rhionin/stockbot/internal/buildinfo.CommittedAt=${COMMIT_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.BuiltAt=${BUILD_TIME} -X github.com/Rhionin/stockbot/internal/buildinfo.Version=${VERSION} -X github.com/Rhionin/stockbot/internal/buildinfo.subjectStamp=${COMMIT_SUBJECT_B64}" \
    -o /out/host-bundle/bin/stockbot-pantry-update ./cmd/pantry-update

# Runtime stage
FROM gcr.io/distroless/static-debian12:nonroot
ARG COMMIT_HASH
LABEL org.opencontainers.image.revision="${COMMIT_HASH}"
LABEL com.rhionin.stockbot.commit="${COMMIT_HASH}"
COPY --from=build /out/stockbot-server /usr/local/bin/stockbot-server
COPY --from=build /out/stockbot-backup /usr/local/bin/stockbot-backup
COPY --from=build /out/stockbot-hub /usr/local/bin/stockbot-hub
COPY --from=litestream /usr/local/bin/litestream /usr/local/bin/litestream
COPY --from=busybox /bin/busybox.static /bin/busybox
COPY deploy/entrypoint.sh /usr/local/bin/entrypoint.sh
COPY --from=build /out/host-bundle /usr/share/stockbot/host-bundle
COPY --from=build --chown=nonroot:nonroot /data /data
COPY --from=build --chown=nonroot:nonroot /hubdata /var/lib/stockbot-hub
ENV ADDR=":8080" DB_PATH="/data/pantry.db"
EXPOSE 8080
VOLUME ["/data"]
USER nonroot:nonroot
ENTRYPOINT ["/bin/busybox", "sh", "/usr/local/bin/entrypoint.sh"]