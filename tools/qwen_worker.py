"""Optional isolated MLX runtime. Read one paragraph at a time over private pipes."""
import base64
import json
import os
import select
import subprocess
import sys
import threading
from pathlib import Path


def _generate(model, text, max_tokens):
    return model.generate(
        text, voice="ono_anna", lang_code="japanese", temperature=0.65,
        instruct="落ち着いた穏やかな声で、信頼できる秘書のように、自然な間をとって丁寧に話してください。",
        max_tokens=max_tokens, stream=True, streaming_interval=0.48,
    )


def prime(model, commands):
    # Run at most one decoder batch while waiting for the first answer.
    # Never read from the pipe here, or emit audio/completion for this sample.
    if select.select([commands], [], [], 0)[0]:
        return
    for chunk in _generate(model, "はい。", 6):
        # Force lazy MLX evaluation before returning to the command loop.
        memoryview(chunk.audio)


def synthesize(model, request, output, commands):
    import imageio_ffmpeg
    import mlx.core as mx
    import numpy as np

    # Keep pitch while changing speed. Read concurrently so neither pipe can fill.
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-probesize", "32", "-analyzeduration", "0",
           "-f", "f32le", "-ar", "24000", "-ac", "1", "-i", "pipe:0",
           "-af", f"atempo={request['rate']}", "-f", "s16le", "-flush_packets", "1", "pipe:1"]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as encoder:
        def forward():
            while data := encoder.stdout.read(4800):
                output.write(b'{"pcm":"' + base64.b64encode(data) + b'"}\n')

        reader = threading.Thread(target=forward)
        reader.start()
        try:
            mx.random.seed(42)
            quiet = 0
            for chunk in _generate(model, request["text"], 640):
                # The server serializes requests. While decoding, only a
                # cancellation marker can be waiting on the command pipe.
                if select.select([commands], [], [], 0)[0]:
                    break
                audio = np.asarray(chunk.audio).reshape(-1)
                if chunk.sample_rate != 24000 or not np.isfinite(audio).all():
                    raise ValueError("Unexpected speech output")
                # Carry the silence counter across chunks, including at pause boundaries.
                frames = []
                for i in range(0, len(audio), 240):
                    frame = audio[i:i + 240]
                    quiet = quiet + 1 if np.mean(frame * frame) < 0.003 ** 2 else 0
                    if quiet <= 27:
                        frames.append(frame)
                if frames:
                    encoder.stdin.write(np.concatenate(frames).astype("<f4").tobytes())
                    encoder.stdin.flush()
        finally:
            encoder.stdin.close()
            reader.join()
        if encoder.wait():
            raise RuntimeError("Audio conversion failed")
    output.write(b'{"done":true}\n')


def main():
    # MLX and native dependencies may print diagnostics on stdout.
    with os.fdopen(os.dup(1), "wb", buffering=0) as output:
        os.dup2(2, 1)
        from mlx_audio.tts.utils import load_model
        model = load_model(str(Path.cwd() / "model"))
        # Don't read ahead: select() must see cancellation sent during startup.
        with os.fdopen(os.dup(0), "rb", buffering=0) as commands:
            if "--prime" in sys.argv:
                try:
                    prime(model, commands)
                except Exception:
                    # An optional warmup must not disable normal speech.
                    pass
            for line in commands:
                if line.strip():
                    synthesize(model, json.loads(line), output, commands)


if __name__ == "__main__":
    main()
