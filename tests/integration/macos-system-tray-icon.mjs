// Run with: node --test tests/integration/macos-system-tray-icon.mjs
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import sharp from "sharp";

const exec = promisify(execFile);
const repo = fileURLToPath(new URL("../..", import.meta.url));

test(
  "macOS bundles a valid tray icon and rejects a corrupt one",
  { skip: process.platform !== "darwin" },
  async () => {
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), "pake-tray-test-"),
    );
    try {
      const page = path.join(directory, "index.html");
      const source = path.join(directory, "custom.png");
      const corrupt = path.join(directory, "corrupt.png");
      const png = await sharp({
        create: { width: 32, height: 32, channels: 4, background: "#ff00b4" },
      })
        .png()
        .toBuffer();
      await fs.writeFile(page, "<title>Tray icon test</title>");
      await fs.writeFile(source, png);
      // Keep the PNG signature and header, but omit the image data.
      await fs.writeFile(corrupt, png.subarray(0, 33));

      const build = (name, icon) =>
        exec(
          process.execPath,
          [
            path.join(repo, "dist/cli.js"),
            page,
            "--use-local-file",
            "--name",
            name,
            "--targets",
            "app",
            "--show-system-tray",
            "--start-to-tray",
            "--incognito",
            "--keep-binary",
            "--system-tray-icon",
            icon,
            "--icon",
            path.join(repo, "src-tauri/icons/icon.icns"),
          ],
          { cwd: directory, env: { ...process.env, CI: "true" } },
        );

      await build("TrayIconProbe", source);
      const resource = path.join(
        directory,
        "TrayIconProbe.app/Contents/Resources/png/pake-tray-icon/tray.png",
      );
      assert.ok((await fs.lstat(resource)).isFile());
      assert.deepEqual(await fs.readFile(resource), png);
      const cwd = path.join(directory, "empty");
      await fs.mkdir(cwd);
      await fs.symlink(
        "TrayIconProbe.app",
        path.join(directory, "TrayLink.app"),
      );
      for (const executable of [
        "TrayIconProbe.app/Contents/MacOS/pake-trayiconprobe",
        "TrayIconProbe-binary",
      ]) {
        // A healthy app keeps running until the probe's timeout stops it.
        await assert.rejects(
          exec(path.join(directory, executable), [], { cwd, timeout: 3_000 }),
          { killed: true, signal: "SIGTERM" },
        );
      }

      await assert.rejects(build("CorruptTrayIconProbe", corrupt), (error) => {
        const output = error.stdout + error.stderr;
        assert.match(output, /Invalid system tray icon/);
        assert.ok(output.includes(corrupt), output);
        return true;
      });
      await assert.rejects(
        fs.stat(path.join(directory, "CorruptTrayIconProbe.app")),
        { code: "ENOENT" },
      );
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  },
);
