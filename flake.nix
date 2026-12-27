{
  description = "Turn any webpage into a lightweight desktop app with one command";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      inherit (nixpkgs) lib;
      forAllSystems =
        f: lib.genAttrs [ "x86_64-linux" "aarch64-linux" ] (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: rec {
        default = pake-cli;
        pake-cli = pkgs.callPackage ./nix/pake-cli.nix { inherit pake-run; };
        pake-run = pkgs.callPackage ./nix/pake-run.nix { };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt-tree);
    };
}
