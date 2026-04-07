# Voice Chat App

A real-time voice chat application that records audio, transcribes it using Whisper, passes it to an LLM (Ollama), and reads the response aloud using browser-based text-to-speech.

## Features

- **Speech-to-Text (STT)**: Uses `faster-whisper` on the backend for fast, local transcription
- **Text-to-Speech (TTS)**: Browser-based Web Speech API for reading assistant responses
- **LLM Integration**: Uses Ollama to generate conversational responses
- **Real-time Interaction**: Record → Transcribe → Ask LLM → Speak response

## Requirements

- Node.js 18+
- `ffmpeg` available in PATH
- Python 3.8+ with `faster-whisper` package
- Ollama running locally with a model loaded (default: `gpt-oss:20b`)
- Modern browser with Web Speech API support (Chrome - recommended, Edge, Firefox)

## Installation

### 1. Install faster-whisper

```bash
pip3 install faster-whisper
```

### 2. Install dependencies

```bash
npm install
```

### 3. Start Ollama service

Make sure Ollama is running on your local network:

```bash
ollama serve
```

Pull the required model (e.g., `gpt-oss:20b`):

```bash
ollama pull gpt-oss:20b
```

## Configuration

Run the app with environment variables to customize behavior:

```bash
npm start
```

Optional environment variables:

- `HOST` (default: `0.0.0.0`) — Server host
- `PORT` (default: `3000`) — Server port
- `CERT_FILE` (default: `./localhost+2.pem`) — Path to HTTPS certificate
- `KEY_FILE` (default: `./localhost+2-key.pem`) — Path to HTTPS key
- `STT_BIN` (default: `python3`) — Python interpreter for Whisper
- `STT_MODEL` (default: `medium`) — Whisper model size (`tiny`, `base`, `small`, `medium`, `large`)
- `OLLAMA_HOST` (default: `http://127.0.0.1:11434`) — Ollama server URL
- `OLLAMA_MODEL` (default: `gpt-oss:20b`) — Model name in Ollama

Example:

```bash
OLLAMA_HOST=http://192.168.8.205:11434 \
OLLAMA_MODEL=gpt-oss:20b \
STT_MODEL=medium \
npm start
```

## Usage

1. Navigate to `https://localhost:3000` in a modern browser.
2. Grant microphone permissions when prompted.
3. Select your microphone from the dropdown.
4. Select a text-to-speech voice (default: Google UK English Female).
5. Click **Start Listening** to begin recording.
6. Speak your question or command.
7. Click **Stop** to finish recording.
8. The app will:
   - Transcribe your audio using Whisper
   - Send the transcript to Ollama
   - Display the assistant's response in chat
   - Read the response aloud using the selected voice
9. Click **Stop Reading** to interrupt audio playback.

## Browser Compatibility

- **Chrome** — Full support
- **Edge** — Full support (may require a brief moment for speech voices to load)
- **Firefox** — Full support
- **Safari** — Limited support (HTTPS required, some TTS voices may be unavailable)

## Troubleshooting

### Voices not loading in Edge

Edge may take a moment to load system voices. The app will retry automatically after 500ms if voices aren't available immediately.

### Ollama connection errors

Ensure Ollama is running and accessible:

```bash
curl http://localhost:11434
```

Or check the browser console (F12) for detailed error messages.

### Transcription not working

Verify `faster-whisper` is installed and the model is available:

```bash
python3 -c "from faster_whisper import WhisperModel; m = WhisperModel('medium'); print('OK')"
```

## Debug Mode

Monitor server logs to see transcription and Ollama request details:

```bash
npm start
```

Browser console logs (F12) show client-side transcription and TTS events.
