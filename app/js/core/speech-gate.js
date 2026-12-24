/* The browser's speech recognition sends the voice to the browser's maker (Google for Chrome). While this PC holds back
 * its own connections (Settings > Network), every caller gets a recognizer that explains itself and ends at once. */
"use strict";

{
  const Native = window.SpeechRecognition || window.webkitSpeechRecognition;
  class HeldRecognition {
    start() {
      const can = typeof WHISPER !== "undefined" && WHISPER.can && !WHISPER.ready && !WHISPER.prep?.running;
      setTimeout(() => {
        this.onerror?.({ error: "audio-capture" });   // the callers stop asking again on this one
        this.onend?.();
        toast(tr("通信を控えているため、ブラウザの音声認識は使えません。チャットでは、高精度の音声入力を準備すると PC の中で聞き取れます。"), "warn",
          can ? { label: tr("準備する"), run: whisperPrepare } : undefined);
      });
    }
    stop() {}
    abort() {}
  }
  if (Native) {
    const Gate = function () { return D.quiet_network ? new HeldRecognition() : new Native(); };
    for (const name of ["SpeechRecognition", "webkitSpeechRecognition"]) if (window[name]) window[name] = Gate;
  }
}
