"""Optional isolated MLX runtime. Read one paragraph at a time over private pipes."""
import base64
import hashlib
import json
import os
import select
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path


_IRO_VOICE = "中性的な中音域。硬質で滑らか、輪郭のはっきりした声。"
_IRO_STYLE = "未来的なAIのシステム音声。感情を抑えて均一な速さで短く区切る。"
IRODORI = {
    "03A": (64, _IRO_VOICE, _IRO_STYLE + "音程の上下は最小限にし、平坦な電子案内のように読む。"),
    "03B": (64, _IRO_VOICE, _IRO_STYLE + "文の間を短くし、きびきびとテンポよく伝える。"),
    "F1": (42, "低めで芯のある落ち着いた成人女性の声。響きは深く、息漏れは少ない。", "冷静な秘書。淡々と丁寧に、語尾を静かに下げる。"),
    "F2": (53, "透明感のある、明るく澄んだ中高音の女性の声。", "駅の自動放送のように明瞭で端正。時刻だけ軽く強調する。"),
    "M1": (93, "低く深みのある大人の男性の声。バリトン。", "冷静な執事。抑揚を抑え、落ち着いて丁寧に伝える。"),
    "M2": (104, "穏やかで温かみのある中低音の男性の声。", "知的な秘書。自然な速度で明瞭に短く区切って案内する。"),
}


def _dictionary_key(path):
    from importlib.metadata import version

    # Only reuse the fast path for the supported CustomVoice checkpoint layout.
    cfg = json.loads((path / "config.json").read_bytes())
    if (cfg.get("model_type"), cfg.get("tts_model_size"), cfg.get("tts_model_type"),
            cfg.get("quantization", {}).get("bits"), version("mlx-audio")) != (
            "qwen3_tts", "1b7", "custom_voice", 4, "0.6.12"):
        return None
    key = hashlib.sha256(f'{version("transformers")}/{version("tokenizers")}'.encode())
    for name in ("config.json", "tokenizer_config.json", "vocab.json", "merges.txt",
                 "tokenizer.json", "added_tokens.json", "special_tokens_map.json"):
        file = path / name
        if file.is_file():
            key.update(name.encode())
            key.update(hashlib.sha256(file.read_bytes()).digest())
    return key.hexdigest().encode()


def _load_voice(path, dictionary):
    import mlx.core as mx
    from mlx_audio.utils import apply_quantization, load_weights
    from mlx_audio.tts.models.qwen3_tts import Model, ModelConfig
    from mlx_audio.tts.models.qwen3_tts.config import Qwen3TTSTokenizerConfig
    from mlx_audio.tts.models.qwen3_tts.speech_tokenizer import Qwen3TTSSpeechTokenizer
    from tokenizers import Tokenizer

    backend = Tokenizer.from_str(dictionary.decode())

    class Encoder:
        def encode(self, text):
            return backend.encode(text).ids

    config = json.loads((path / "config.json").read_bytes())
    model = Model(ModelConfig.from_dict(config))
    weights = model.sanitize(load_weights(path))
    apply_quantization(model, config, weights, getattr(model, "model_quant_predicate", None))
    model.load_weights(list(weights.items()), strict=True)
    del weights
    model.tokenizer = Encoder()

    # The preset voice never encodes reference audio. Load just the decoder.
    speech = path / "speech_tokenizer"
    cfg = json.loads((speech / "config.json").read_bytes())
    codec = Qwen3TTSSpeechTokenizer(Qwen3TTSTokenizerConfig(decoder_config=cfg["decoder_config"]))
    weights = codec.sanitize({k: v for k, v in load_weights(speech).items() if k.startswith("decoder.")})
    codec.load_weights(list(weights.items()), strict=True)
    model.load_speech_tokenizer(codec)
    model.load_generate_config(json.loads((path / "generation_config.json").read_bytes()))
    mx.eval(model.parameters())
    model.eval()
    codec.decoder = mx.compile(codec.decoder)
    return model


def load_voice(path, standard_load):
    # Create the dictionary before receiving any text. Never modify the checkpoint.
    cache = path.parent / "voice-tokenizer.cache"
    try:
        key = _dictionary_key(path)
    except Exception:
        key = None
    if key and cache.is_file():
        try:
            header, data = cache.read_bytes().split(b"\n", 1)
            if header == key + hashlib.sha256(data).hexdigest().encode():
                return _load_voice(path, data)
        except Exception:
            # Fall back to the upstream loader on corruption or incompatible weights.
            pass

    model = standard_load(str(path))
    if key and type(getattr(model, "tokenizer", None)).__name__ == "Qwen2Tokenizer":
        try:
            data = model.tokenizer.backend_tokenizer.to_str().encode()
            with tempfile.TemporaryDirectory(dir=path.parent) as folder:
                tmp = Path(folder) / cache.name
                tmp.write_bytes(key + hashlib.sha256(data).hexdigest().encode() + b"\n" + data)
                os.replace(tmp, cache)
        except Exception:
            # A read-only runtime must still be able to speak.
            pass
    return model


def _packed_projections(mx, nn, *parts):
    """Fuse projections sharing the same input, without requantizing the weights."""
    if not all(isinstance(p, nn.QuantizedLinear) and "bias" not in p and
               (p.mode, p.bits, p.group_size) == ("affine", 4, 64) for p in parts):
        raise ValueError("Unsupported predictor layout")
    weights, scales, biases = (
        mx.concatenate([p[name] for p in parts], axis=0) for name in ("weight", "scales", "biases")
    )
    mx.eval(weights, scales, biases)
    cuts = [sum(p.weight.shape[0] for p in parts[:i]) for i in range(1, len(parts))]
    current = outputs = None

    # Called only while tracing one MLX graph. Drop references to the trace
    # after the last projection. A different input always starts a new group.
    def project(x, index):
        nonlocal current, outputs
        if current is not x:
            y = mx.quantized_matmul(x, weights, scales, biases, transpose=True,
                                    group_size=64, bits=4, mode="affine")
            outputs = mx.split(y, cuts, axis=-1)
            current = x
        result = outputs[index]
        if index == len(parts) - 1:
            current = outputs = None
        return result

    return [lambda x, i=i: project(x, i) for i in range(len(parts))]


def _compile_predictor(original, mx, nn):
    """Compile the 15 fixed predictor steps, leaving sampling and the talker untouched."""
    from copy import copy

    # Keep the original intact for fallback. Share all but the packed weights.
    predictor = copy(original)
    predictor.model = copy(original.model)
    predictor.model.layers = [copy(layer) for layer in original.model.layers]
    for layer in predictor.model.layers:
        attn = layer.self_attn = copy(layer.self_attn)
        mlp = layer.mlp = copy(layer.mlp)
        attn.q_proj, attn.k_proj, attn.v_proj = _packed_projections(
            mx, nn, attn.q_proj, attn.k_proj, attn.v_proj)
        mlp.gate_proj, mlp.up_proj = _packed_projections(mx, nn, mlp.gate_proj, mlp.up_proj)

    class ShortCache:
        # The predictor starts over for each audio frame. Pass only the
        # occupied positions between steps instead of allocating 256 slots.
        def __init__(self, state):
            self.state = state
            self.offset = state[0].shape[2] if state else 0

        def update_and_fetch(self, key, value):
            if self.state:
                key = mx.concatenate([self.state[0], key], axis=2)
                value = mx.concatenate([self.state[1], value], axis=2)
            self.state = key, value
            return self.state

    def compile_step(index):
        def forward(x, state):
            layers = [ShortCache(s) for s in state] if state else [
                ShortCache(None) for _ in predictor.model.layers]
            logits, _, _ = predictor(x, cache=layers, generation_step=index)
            return logits, [layer.state for layer in layers]
        return mx.compile(forward)

    return [compile_step(i) for i in range(original.num_code_groups - 1)]


class _VoicePredictor:
    def __init__(self, original, steps):
        self.original = original
        self.steps = steps
        self.codec_embedding = original.codec_embedding
        self.make_cache = original.make_cache

    def __call__(self, x, cache, generation_step):
        if self.steps:
            state = [(c.keys, c.values) for c in cache] if generation_step else []
            try:
                logits, updated = self.steps[generation_step](x, state)
            except Exception:
                # The caller's cache has not been touched. Retry just this
                # step on the stock implementation and stay there.
                self.steps = None
            else:
                for c, (keys, values) in zip(cache, updated):
                    c.keys, c.values, c.offset = keys, values, keys.shape[2]
                return logits, cache, generation_step + 1
        return self.original(x, cache=cache, generation_step=generation_step)


def _enable_fast_decode(model):
    # The private predictor contract is specific to this offline MLX runtime.
    try:
        from importlib.metadata import version
        import mlx.core as mx
        import mlx.nn as nn

        if mx.__version__ != "0.33.0" or version("mlx-audio") != "0.6.12":
            return
        if (model.config.tts_model_type, model.config.tts_model_size) != ("custom_voice", "1b7"):
            return
        original = model.talker.code_predictor
        model.talker.code_predictor = _VoicePredictor(original, _compile_predictor(original, mx, nn))
    except Exception:
        # Optional acceleration must never prevent the model from starting.
        return


def _audio_filter(rate, lower):
    chain = f"atempo={rate}"
    if lower:
        # The reference shifts 48 kHz to 44.1 kHz. The worker streams 24 kHz.
        chain += ",asetrate=22050,aresample=24000,atempo=1.088435"
    return chain


def _generate(model, text, max_tokens, *, lower=False):
    return model.generate(
        text, voice="ono_anna", lang_code="japanese", temperature=0.65,
        instruct=("機械的で平坦な合成音声のように、一定のテンポで、抑揚を抑えて正確に読み上げてください。"
                  if lower else "落ち着いた穏やかな声で、信頼できる秘書のように、自然な間をとって丁寧に話してください。"),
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


def _render(model, request, emit, commands):
    import imageio_ffmpeg
    import mlx.core as mx
    import numpy as np

    # Keep pitch while changing speed. Read concurrently so neither pipe can fill.
    lower = request.get("lower", False)
    profile = request.get("profile")
    hz = 48000 if profile else 24000
    cmd = [imageio_ffmpeg.get_ffmpeg_exe(), "-v", "error", "-probesize", "32", "-analyzeduration", "0",
           "-f", "f32le", "-ar", str(hz), "-ac", "1", "-i", "pipe:0",
           "-af", _audio_filter(request["rate"], lower), "-ar", "24000", "-f", "s16le", "-flush_packets", "1", "pipe:1"]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE) as encoder:
        def forward():
            while data := encoder.stdout.read(4800):
                emit(b'{"pcm":"' + base64.b64encode(data) + b'"}\n')

        reader = threading.Thread(target=forward)
        reader.start()
        try:
            mx.random.seed(42)
            quiet = 0
            if profile:
                seed, voice, style = IRODORI[profile]
                chunks = model.generate(text=request["text"], seed=seed, voice_caption=voice,
                                        style_caption=style, num_steps=16 if request.get("fast", True) else 40)
            else:
                chunks = _generate(model, request["text"], 640, lower=lower)
            for chunk in chunks:
                # The server serializes requests. While decoding, only a
                # cancellation marker can be waiting on the command pipe.
                if select.select([commands], [], [], 0)[0]:
                    return False
                audio = np.asarray(chunk.audio).reshape(-1)
                if chunk.sample_rate != hz or not np.isfinite(audio).all():
                    raise ValueError("Unexpected speech output")
                if profile:
                    encoder.stdin.write(audio.astype("<f4").tobytes())
                    continue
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
    return True


def synthesize(model, request, output, commands, recent):
    # Short, deterministic replies only. Keep at most eight 10-second clips
    # in this worker's memory for five minutes, never in the dictionary file.
    now = time.monotonic()
    for key in list(recent):
        if now - recent[key][0] >= 300:
            del recent[key]
    lower = not request.get("profile") and (Path.cwd() / "low-flat-voice").is_file()
    request = dict(request, lower=lower)
    key = (hashlib.sha256(request["text"].encode()).digest(), request["rate"], lower,
           request.get("profile"), request.get("fast", True))
    if key in recent:
        for packet in recent[key][1]:
            if select.select([commands], [], [], 0)[0]:
                break
            output.write(packet)
    else:
        packets = []

        def send(packet):
            output.write(packet)
            if len(packets) <= 100:
                packets.append(packet)

        if _render(model, request, send, commands) and 0 < len(packets) <= 100:
            if len(recent) >= 8:
                del recent[next(iter(recent))]
            recent[key] = (time.monotonic(), packets)
    output.write(b'{"done":true}\n')


def main():
    # MLX and native dependencies may print diagnostics on stdout.
    with os.fdopen(os.dup(1), "wb", buffering=0) as output:
        os.dup2(2, 1)
        from mlx_audio.tts.utils import load_model
        iro = "--irodori" in sys.argv
        if iro:
            model = load_model(str(Path.cwd().parent / "irodori-v5-small-8bit"))
        elif "--prime" in sys.argv:
            # Resolve and validate ffmpeg in parallel with model loading.
            # imageio-ffmpeg memoizes the result for the first real request.
            from concurrent.futures import ThreadPoolExecutor
            import imageio_ffmpeg

            with ThreadPoolExecutor(max_workers=1) as pool:
                probe = pool.submit(imageio_ffmpeg.get_ffmpeg_exe)
                model = load_voice(Path.cwd() / "model", load_model)
                probe.result()
        else:
            model = load_voice(Path.cwd() / "model", load_model)
        if not iro:
            _enable_fast_decode(model)
        # Don't read ahead: select() must see cancellation sent during startup.
        with os.fdopen(os.dup(0), "rb", buffering=0) as commands:
            if "--prime" in sys.argv:
                try:
                    prime(model, commands)
                except Exception:
                    # An optional warmup must not disable normal speech.
                    pass
            recent = {}
            for line in commands:
                if line.strip():
                    synthesize(model, json.loads(line), output, commands, recent)


if __name__ == "__main__":
    main()
