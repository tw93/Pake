import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const SCRIPT_SOURCE = fs.readFileSync(
  path.join(process.cwd(), "src-tauri/src/inject/media_recorder_linux.js"),
  "utf8",
);

function loadWithSupportedTypes(supportedTypes) {
  const supported = new Set(supportedTypes);
  const calls = [];

  class MockMediaRecorder {
    constructor(stream, options) {
      this.stream = stream;
      this.options = options;
      calls.push({ stream, options });
    }

    static isTypeSupported(type) {
      return supported.has(type);
    }
  }

  const sandbox = {
    window: {
      MediaRecorder: MockMediaRecorder,
    },
  };
  vm.runInNewContext(SCRIPT_SOURCE, sandbox);

  return {
    MediaRecorder: sandbox.window.MediaRecorder,
    MockMediaRecorder,
    calls,
  };
}

describe("media_recorder_linux.js", () => {
  it("steers all non-WebM audio checks and constructors to WebM/Opus", () => {
    const { MediaRecorder, MockMediaRecorder, calls } = loadWithSupportedTypes([
      "audio/mp4",
      "audio/mp4;codecs=mp4a.40.2",
      "audio/x-m4a",
      "audio/ogg;codecs=vorbis",
      "audio/ogg;codecs=opus",
      "video/mp4",
      "video/quicktime",
      "audio/webm",
      "audio/webm;codecs=opus",
    ]);

    expect(MediaRecorder.isTypeSupported("audio/mp4")).toBe(false);
    expect(MediaRecorder.isTypeSupported("audio/mp4;codecs=mp4a.40.2")).toBe(
      false,
    );
    expect(MediaRecorder.isTypeSupported("audio/x-m4a")).toBe(false);
    expect(MediaRecorder.isTypeSupported("audio/ogg;codecs=vorbis")).toBe(
      false,
    );
    expect(MediaRecorder.isTypeSupported("audio/ogg;codecs=opus")).toBe(false);
    expect(MediaRecorder.isTypeSupported("audio/webm;codecs=opus")).toBe(true);
    expect(MediaRecorder.isTypeSupported("audio/webm")).toBe(true);
    // Video fallback is unavailable here, so video/mp4 stays untouched.
    expect(MediaRecorder.isTypeSupported("video/mp4")).toBe(true);

    const audioStream = { getVideoTracks: () => [] };
    const defaultInstance = new MediaRecorder(audioStream);
    expect(defaultInstance).toBeInstanceOf(MockMediaRecorder);
    expect(defaultInstance).toBeInstanceOf(MediaRecorder);
    expect(calls[0].options).toEqual({ mimeType: "audio/webm;codecs=opus" });

    new MediaRecorder(audioStream, {
      mimeType: "audio/mp4;codecs=mp4a.40.2",
      audioBitsPerSecond: 64000,
    });
    expect(calls[1].options).toEqual({
      mimeType: "audio/webm;codecs=opus",
      audioBitsPerSecond: 64000,
    });

    new MediaRecorder(audioStream, { mimeType: "audio/ogg;codecs=vorbis" });
    expect(calls[2].options).toEqual({ mimeType: "audio/webm;codecs=opus" });

    new MediaRecorder(audioStream, { mimeType: "audio/ogg;codecs=opus" });
    expect(calls[3].options).toEqual({ mimeType: "audio/webm;codecs=opus" });

    new MediaRecorder(audioStream, { mimeType: "audio/webm" });
    expect(calls[4].options).toEqual({ mimeType: "audio/webm" });

    const videoStream = { getVideoTracks: () => [{}] };
    new MediaRecorder(videoStream, { mimeType: "video/mp4" });
    expect(calls[5].options).toEqual({ mimeType: "video/mp4" });
  });

  it("steers video MP4 checks and constructors to WebM when supported", () => {
    const { MediaRecorder, calls } = loadWithSupportedTypes([
      "video/mp4",
      "video/quicktime",
      "audio/webm;codecs=opus",
      "video/webm;codecs=vp8,opus",
    ]);

    expect(MediaRecorder.isTypeSupported("video/mp4")).toBe(false);
    expect(MediaRecorder.isTypeSupported("video/quicktime")).toBe(false);
    expect(MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")).toBe(
      true,
    );

    const videoStream = { getVideoTracks: () => [{}] };
    new MediaRecorder(videoStream);
    expect(calls[0].options).toEqual({
      mimeType: "video/webm;codecs=vp8,opus",
    });

    new MediaRecorder(videoStream, { mimeType: "video/mp4" });
    expect(calls[1].options).toEqual({
      mimeType: "video/webm;codecs=vp8,opus",
    });
  });

  it("leaves MediaRecorder untouched when no WebM fallback is supported", () => {
    const { MediaRecorder, MockMediaRecorder } = loadWithSupportedTypes([
      "audio/mp4",
      "audio/ogg;codecs=vorbis",
      "video/mp4",
    ]);

    expect(MediaRecorder).toBe(MockMediaRecorder);
    expect(MediaRecorder.isTypeSupported("audio/mp4")).toBe(true);
    expect(MediaRecorder.isTypeSupported("audio/ogg;codecs=vorbis")).toBe(true);
  });
});
