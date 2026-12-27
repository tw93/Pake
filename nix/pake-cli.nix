# The Pake CLI, wrapped with the Rust toolchain and libraries its builds need.
{
  lib,
  stdenv,
  fetchPnpmDeps,
  pnpmConfigHook,
  pnpm_10,
  nodejs_24,
  makeWrapper,
  autoPatchelfHook,
  pkg-config,
  cargo,
  rustc,
  curl,
  wget,
  file,
  gnutar,
  nix,
  pake-run,
  webkitgtk_4_1,
  gtk3,
  libsoup_3,
  openssl,
  librsvg,
  libayatana-appindicator,
  xz,
  bzip2,
}:

stdenv.mkDerivation (finalAttrs: {
  pname = "pake-cli";
  inherit (lib.importJSON ../package.json) version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../LICENSE
      ../LICENSE-EXCEPTION
      ../bin
      ../dist/cli.js
      ../package.json
      ../pnpm-lock.yaml
      ../rollup.config.js
      ../src-tauri
      ../tsconfig.json
    ];
  };

  # Refresh whenever pnpm-lock.yaml changes: set it to lib.fakeHash, run
  # `nix build`, and copy the hash from the error.
  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src;
    pnpm = pnpm_10;
    fetcherVersion = 5;
    hash = "sha256-8nQL8xGpBHHfHb59GhxwJxyexfXmdvBAy1QlwU37Wg0=";
  };

  nativeBuildInputs = [
    nodejs_24
    pnpm_10
    pnpmConfigHook
    makeWrapper
    autoPatchelfHook
    pkg-config
  ];

  buildInputs = [
    # Linked by the packaged apps
    webkitgtk_4_1
    gtk3
    libsoup_3
    openssl
    librsvg
    libayatana-appindicator
    # Needed by the prebuilt @tauri-apps/cli binding
    xz
    bzip2
    stdenv.cc.cc.lib
  ];
  autoPatchelfIgnoreMissingDeps = [ "libc.musl-*" ];

  env.CI = "true";

  buildPhase = ''
    runHook preBuild
    pnpm run cli:build
    pnpm prune --prod --ignore-scripts
    runHook postBuild
  '';

  # Builds run outside Nix, so the wrapper keeps the PKG_CONFIG_PATH that the
  # pkg-config hook collected from buildInputs. It offers npm rather than pnpm,
  # which would try to download the exact version pinned in package.json.
  installPhase = ''
    runHook preInstall
    mkdir -p $out/lib/pake $out/bin
    cp -r package.json LICENSE LICENSE-EXCEPTION dist src-tauri node_modules $out/lib/pake/
    makeWrapper ${lib.getExe nodejs_24} $out/bin/pake \
      --add-flags $out/lib/pake/dist/cli.js \
      --prefix PATH : ${
        lib.makeBinPath [
          nodejs_24
          cargo
          rustc
          stdenv.cc
          pkg-config
          curl
          wget
          file
          gnutar
        ]
      } \
      --prefix PKG_CONFIG_PATH : "$PKG_CONFIG_PATH" \
      --run 'export CARGO_HOME="''${XDG_CACHE_HOME:-$HOME/.cache}/pake/cargo"' \
      --run 'export CARGO_TARGET_DIR="''${XDG_CACHE_HOME:-$HOME/.cache}/pake/target"' \
      --run 'mkdir -p "$CARGO_HOME" "$CARGO_TARGET_DIR"' \
      --suffix PATH : ${lib.makeBinPath [ nix ]} \
      --set PAKE_NIX_RUNTIME ${pake-run} \
      --set NO_UPDATE_NOTIFIER 1
    runHook postInstall
  '';

  meta = {
    description = "Turn any webpage into a lightweight desktop app with one command";
    homepage = "https://github.com/tw93/Pake";
    license = lib.licenses.gpl3Plus;
    platforms = [
      "x86_64-linux"
      "aarch64-linux"
    ];
    mainProgram = "pake";
  };
})
