{
  description = "smartboard-fleet-management dev shell (Playwright on NixOS)";

  # Pinned to the same nixpkgs rev as the host system so playwright-driver (and its
  # browsers store path) match. The npm `playwright` / `@playwright/test` versions in
  # package.json must equal `playwright-driver.version` from this pin.
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/6774f7bc253789b113a4f39285dc0fa100abeacc";

  outputs =
    { nixpkgs, ... }:
    let
      forAllSystems = nixpkgs.lib.genAttrs [
        "x86_64-linux"
        "aarch64-linux"
      ];
    in
    {
      devShells = forAllSystems (
        system:
        let
          pkgs = nixpkgs.legacyPackages.${system};
        in
        {
          default = pkgs.mkShellNoCC {
            packages = [
              pkgs.playwright-driver.browsers
              pkgs.go # etap-agent (agent/)
              pkgs.nfpm # .deb packaging for the agent
            ];

            env = {
              PLAYWRIGHT_BROWSERS_PATH = "${pkgs.playwright-driver.browsers}";
              PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";
              PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";
              PLAYWRIGHT_VERSION = pkgs.playwright-driver.version;
            };

            shellHook = ''
              pw_pkg=node_modules/playwright-core/package.json
              if [ -f "$pw_pkg" ]; then
                pw_npm=$(sed -n 's/^[[:space:]]*"version":[[:space:]]*"\([^"]*\)".*/\1/p' "$pw_pkg" | head -n1)
                if [ "$pw_npm" != "$PLAYWRIGHT_VERSION" ]; then
                  echo "WARNING: npm playwright-core is $pw_npm but nix playwright-driver is $PLAYWRIGHT_VERSION" >&2
                  echo "  fix: bun add -D --exact playwright@$PLAYWRIGHT_VERSION @playwright/test@$PLAYWRIGHT_VERSION" >&2
                fi
              fi
            '';
          };
        }
      );
    };
}
