# syntax=docker/dockerfile:1.4
# Pin the base image to match rust-toolchain.toml so Docker builds do not
# re-pull a moving tag or download a second toolchain on every cache miss.
FROM rust:1.95.0-bookworm AS base

# Verify Rust version
RUN rustc --version && cargo --version

# Install Rust dependencies
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    rm -f /var/lib/dpkg/lock-frontend /var/lib/dpkg/lock /var/cache/apt/archives/lock && \
    apt-get update && apt-get install -y --no-install-recommends \
    libdbus-1-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev \
    libwebkit2gtk-4.1-dev build-essential curl wget file libxdo-dev libssl-dev \
    libgtk-3-dev libayatana-appindicator3-dev librsvg2-dev \
    gnome-video-effects xdg-utils && \
    apt-get clean && rm -rf /var/lib/apt/lists/*

# Set PKG_CONFIG_PATH for GLib detection
ENV PKG_CONFIG_PATH=/usr/lib/pkgconfig:/usr/share/pkgconfig:/usr/lib/x86_64-linux-gnu/pkgconfig

# Share the system toolchain layer between compilation and the final image.
FROM base AS cargo-builder
# Pre-compile all third-party crates with the exact panic strategy and feature
# set the Linux CLI passes at runtime (CARGO_PROFILE_RELEASE_PANIC=abort and
# --features cli-build). That keeps the dependency layer cached across src-tauri
# edits and lets runtime `pake` builds reuse target/release/deps instead of
# recompiling 400+ crates from scratch.
COPY rust-toolchain.toml /pake/
COPY src-tauri/Cargo.toml src-tauri/Cargo.lock /pake/src-tauri/
RUN mkdir -p /pake/dist /pake/src-tauri/src && \
    printf '' > /pake/src-tauri/src/lib.rs && \
    printf 'fn main() {}\n' > /pake/src-tauri/src/main.rs && \
    printf 'fn main() {}\n' > /pake/src-tauri/build.rs
WORKDIR /pake/src-tauri
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    CARGO_PROFILE_RELEASE_PANIC=abort cargo build --release --features cli-build && \
    mkdir -p /cargo-cache/git && \
    cp -R /usr/local/cargo/registry /cargo-cache/ && \
    ([ -d "/usr/local/cargo/git" ] && cp -R /usr/local/cargo/git /cargo-cache/ || true) && \
    rm -rf src build.rs target/release/pake target/release/deps/pake-* target/release/deps/libapp_lib* target/release/build/pake-*

# Overlay the real crate sources over the precompiled dependency target dir.
# Runtime `pake` builds always compile `pake` itself with generated .pake/*.json
# while reusing every precompiled dependency in target/release/deps.
COPY src-tauri /pake/src-tauri
# Verify the content of /cargo-cache && clean unnecessary files
RUN ls -la /cargo-cache/registry && ls -la /cargo-cache/git && rm -rfd /cargo-cache/registry/src

# Main build stage
FROM node:22-bookworm AS node-runtime

FROM base AS builder
COPY --from=node-runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node-runtime /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/npm
RUN ln -s ../lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && \
    ln -s ../lib/node_modules/npm/bin/npx-cli.js /usr/local/bin/npx && \
    npm install -g pnpm@10.26.2

# Install Node dependencies before copying frequently changing app sources.
WORKDIR /pake
COPY package.json pnpm-lock.yaml ./
RUN --mount=type=cache,target=/root/.local/share/pnpm \
    pnpm install --frozen-lockfile

# Copy project files
COPY . /pake
WORKDIR /pake

# Copy Rust build artifacts
COPY --from=cargo-builder /pake/src-tauri /pake/src-tauri
COPY --from=cargo-builder /cargo-cache/git /usr/local/cargo/git
COPY --from=cargo-builder /cargo-cache/registry /usr/local/cargo/registry

# Install dependencies and build pake-cli
RUN pnpm run cli:build

# Set up the entrypoint
WORKDIR /output
ENTRYPOINT ["node", "/pake/dist/cli.js"]
