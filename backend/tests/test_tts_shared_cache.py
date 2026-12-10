import hashlib
import os

from app.services import tts


def test_shared_cache_survives_in_memory_clear(tmp_path, monkeypatch):
    monkeypatch.setenv("TTS_CACHE_DIR", str(tmp_path))
    monkeypatch.delenv("TTS_SHARED_CACHE", raising=False)
    tts.clear_speech_cache()

    voice = tts.DEFAULT_VOICE
    text = "Got it, thank you."
    audio = b"RIFF\x00\x01\x02\x03pcm-bytes"

    tts.remember_speech(voice, text, audio)

    expected_digest = hashlib.sha256(f"{voice}\n{text}".encode("utf-8")).hexdigest()
    expected_file = tmp_path / f"{expected_digest}.wav"
    assert expected_file.read_bytes() == audio
    assert not (tmp_path / f"{expected_digest}.wav.tmp.{os.getpid()}").exists()

    # Simulate a second worker with an empty in-memory LRU cache.
    tts.clear_speech_cache(clear_memory_only=True)
    assert (voice, text) not in tts._speech_cache

    loaded = tts.cached_speech(voice, text)
    assert loaded == audio
    # Disk hit warms the in-memory LRU cache.
    assert tts._speech_cache.get((voice, text)) == audio


def test_non_cacheable_long_string_skips_memory_and_disk(tmp_path, monkeypatch):
    monkeypatch.setenv("TTS_CACHE_DIR", str(tmp_path))
    monkeypatch.delenv("TTS_SHARED_CACHE", raising=False)
    tts.clear_speech_cache()

    long_text = "x" * (tts.CACHEABLE_MAX_CHARS + 1)
    tts.remember_speech(tts.DEFAULT_VOICE, long_text, b"audio-bytes")

    assert list(tmp_path.iterdir()) == []
    assert tts.cached_speech(tts.DEFAULT_VOICE, long_text) is None


def test_disabled_shared_cache_skips_disk(tmp_path, monkeypatch):
    monkeypatch.setenv("TTS_CACHE_DIR", str(tmp_path))
    monkeypatch.setenv("TTS_SHARED_CACHE", "false")
    tts.clear_speech_cache()

    voice = tts.DEFAULT_VOICE
    text = "Okay, let's move on."
    audio = b"pcm-data"

    tts.remember_speech(voice, text, audio)
    assert list(tmp_path.iterdir()) == []
    assert tts.cached_speech(voice, text) == audio

    tts.clear_speech_cache()
    assert tts.cached_speech(voice, text) is None


def test_remember_speech_disk_error_is_best_effort(tmp_path, monkeypatch):
    monkeypatch.setenv("TTS_CACHE_DIR", str(tmp_path))
    monkeypatch.delenv("TTS_SHARED_CACHE", raising=False)
    tts.clear_speech_cache()

    def fail_replace(src, dst):
        raise OSError("disk full")

    monkeypatch.setattr(tts.os, "replace", fail_replace)

    voice = tts.DEFAULT_VOICE
    text = "Thank you."
    audio = b"pcm-data"

    tts.remember_speech(voice, text, audio)
    assert tts.cached_speech(voice, text) == audio
    assert list(tmp_path.glob("*.tmp.*")) == []
