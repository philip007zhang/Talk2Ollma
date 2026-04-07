#!/usr/bin/env python3
import sys
from faster_whisper import WhisperModel

def transcribe_audio(audio_path, model_name="base"):
    model = WhisperModel(model_name, device="cpu", compute_type="int8")
    segments, info = model.transcribe(audio_path, beam_size=5)
    transcript = " ".join([segment.text for segment in segments])
    return transcript.strip()

if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python transcribe.py <audio_file> [model_name]", file=sys.stderr)
        sys.exit(1)

    audio_file = sys.argv[1]
    model_name = sys.argv[2] if len(sys.argv) > 2 else "base"

    try:
        transcript = transcribe_audio(audio_file, model_name)
        print(transcript)
    except Exception as e:
        print(f"Error: {e}", file=sys.stderr)
        sys.exit(1)