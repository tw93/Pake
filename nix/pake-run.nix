# Runs an app built by pake-cli with the TLS, codec, pixbuf and GSettings
# modules that NixOS does not provide globally: `pake-run ./github-binary`.
{
  lib,
  stdenv,
  wrapGAppsHook3,
  webkitgtk_4_1,
  gtk3,
  libsoup_3,
  openssl,
  librsvg,
  libayatana-appindicator,
  glib-networking,
  gst_all_1,
}:

let
  # Kept in the closure, so a GC root on pake-run also protects the libraries
  # that the apps are linked against.
  libraries = [
    webkitgtk_4_1
    gtk3
    libsoup_3
    openssl
    librsvg
    libayatana-appindicator
    stdenv.cc.cc
    stdenv.cc.libc
  ];
in
stdenv.mkDerivation {
  name = "pake-run";
  dontUnpack = true;

  nativeBuildInputs = [ wrapGAppsHook3 ];
  buildInputs = [
    webkitgtk_4_1
    gtk3
    librsvg
    glib-networking
  ]
  ++ (with gst_all_1; [
    gstreamer
    gst-plugins-base
    gst-plugins-good
    gst-plugins-bad
    gst-libav
  ]);

  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin $out/share/pake-run
    printf '#!%s\nexec "$@"\n' ${stdenv.shell} > $out/bin/pake-run
    chmod +x $out/bin/pake-run
    echo ${toString (map lib.getLib libraries)} > $out/share/pake-run/libraries
    runHook postInstall
  '';

  # The tray library is loaded with dlopen.
  preFixup = ''
    gappsWrapperArgs+=(
      --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ libayatana-appindicator ]}
    )
  '';

  meta = {
    description = "Launcher for apps built with pake-cli";
    homepage = "https://github.com/tw93/Pake";
    license = lib.licenses.gpl3Plus;
    platforms = lib.platforms.linux;
    mainProgram = "pake-run";
  };
}
