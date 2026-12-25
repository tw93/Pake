// Fallback for WebKitGTK MediaRecorder when gst-plugins-rs (isobmff/fmp4) is
// not installed. Without isofmp4mux, WebKitGTK rewrites non-WebM containers
// (including audio/ogg) to audio/mp4 and falls back to a broken mp4mux preset
// that emits zero bytes. Steer pages strictly to WebM instead.
(function () {
  const NativeMediaRecorder = window.MediaRecorder;
  if (typeof NativeMediaRecorder !== "function") {
    return;
  }

  const nativeIsTypeSupported =
    typeof NativeMediaRecorder.isTypeSupported === "function"
      ? (type) => NativeMediaRecorder.isTypeSupported(type)
      : () => false;

  const AUDIO_FALLBACKS = ["audio/webm;codecs=opus", "audio/webm"];
  const VIDEO_FALLBACKS = [
    "video/webm;codecs=vp8,opus",
    "video/webm;codecs=vp9,opus",
    "video/webm",
  ];

  const preferredAudioMime = AUDIO_FALLBACKS.find((mime) =>
    nativeIsTypeSupported(mime),
  );
  const preferredVideoMime = VIDEO_FALLBACKS.find((mime) =>
    nativeIsTypeSupported(mime),
  );

  if (!preferredAudioMime && !preferredVideoMime) {
    return;
  }

  const NON_WEBM_AUDIO_RE = /^\s*audio\/(?!webm\b)/i;
  const NON_WEBM_VIDEO_RE = /^\s*video\/(?!webm\b)/i;

  function streamHasVideo(stream) {
    return (
      Boolean(stream) &&
      typeof stream.getVideoTracks === "function" &&
      stream.getVideoTracks().length > 0
    );
  }

  function patchedIsTypeSupported(type) {
    const mime = typeof type === "string" ? type : "";
    if (preferredAudioMime && NON_WEBM_AUDIO_RE.test(mime)) {
      return false;
    }
    if (preferredVideoMime && NON_WEBM_VIDEO_RE.test(mime)) {
      return false;
    }
    return nativeIsTypeSupported(type);
  }

  const PatchedMediaRecorder = new Proxy(NativeMediaRecorder, {
    get(target, prop, receiver) {
      if (prop === "isTypeSupported") {
        return patchedIsTypeSupported;
      }
      return Reflect.get(target, prop, receiver);
    },
    construct(target, argArray, newTarget) {
      const [stream, rawOptions] = argArray;
      const options =
        rawOptions && typeof rawOptions === "object" ? { ...rawOptions } : {};
      const requestedMime =
        typeof options.mimeType === "string" ? options.mimeType : "";

      let replacementMime = "";
      if (!requestedMime.trim()) {
        replacementMime = streamHasVideo(stream)
          ? preferredVideoMime || ""
          : preferredAudioMime || "";
      } else if (preferredAudioMime && NON_WEBM_AUDIO_RE.test(requestedMime)) {
        replacementMime = preferredAudioMime;
      } else if (preferredVideoMime && NON_WEBM_VIDEO_RE.test(requestedMime)) {
        replacementMime = preferredVideoMime;
      }

      const nextArgs = replacementMime
        ? [
            stream,
            { ...options, mimeType: replacementMime },
            ...argArray.slice(2),
          ]
        : argArray;

      return Reflect.construct(
        target,
        nextArgs,
        newTarget === PatchedMediaRecorder ? target : newTarget,
      );
    },
  });

  window.MediaRecorder = PatchedMediaRecorder;
})();
