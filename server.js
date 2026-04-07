const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { spawn } = require("child_process");

const HOST = process.env.HOST || "0.0.0.0";
const PORT = process.env.PORT || 3000;
const PUBLIC_DIR = path.join(__dirname, "public");
const CERT_FILE = process.env.CERT_FILE || "/src/stt_poc/localhost+2.pem";
const KEY_FILE = process.env.KEY_FILE || "/src/stt_poc/localhost+2-key.pem";
const MAX_AUDIO_BYTES = 20 * 1024 * 1024;
const FFMPEG_BIN = process.env.FFMPEG_BIN || "ffmpeg";
const STT_BIN = process.env.STT_BIN || "python3";
const STT_MODEL = process.env.STT_MODEL || "base";
const STT_SCORER = process.env.STT_SCORER || ""; // Not used for fast-whisper
const OLLAMA_HOST = process.env.OLLAMA_HOST || "http://192.168.8.205:11434";
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "gpt-oss:20b";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function sendResponse(res, statusCode, contentType, body) {
  res.writeHead(statusCode, { "Content-Type": contentType });
  res.end(body);
}

function sendJson(res, statusCode, payload) {
  sendResponse(res, statusCode, "application/json; charset=utf-8", JSON.stringify(payload));
}

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      reject(error);
    });
    child.on("close", (code) => {
      if (code !== 0) {
        const err = new Error(stderr || `${command} failed with exit code ${code}`);
        err.code = code;
        err.stderr = stderr;
        reject(err);
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

async function safeUnlink(filePath) {
  try {
    await fs.promises.unlink(filePath);
  } catch (err) {
    if (err.code !== "ENOENT") {
      console.error(`Failed to delete temp file ${filePath}:`, err.message);
    }
  }
}

function parseJsonBody(req) {
  console.log("parseJsonBody: start");
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk.toString("utf8");
    });
    req.on("end", () => {
      console.log(`parseJsonBody: raw length=${raw.length}`);
      if (!raw) {
        resolve({});
        return;
      }

      try {
        const parsed = JSON.parse(raw);
        console.log("parseJsonBody: parsed", parsed);
        resolve(parsed);
      } catch (err) {
        console.log("parseJsonBody: JSON parse error", err.message);
        reject(err);
      }
    });
    req.on("error", (err) => {
      console.log("parseJsonBody: request error", err.message);
      reject(err);
    });
  });
}

function httpRequest(url, options = {}) {
  return new Promise((resolve, reject) => {
    const urlObj = new URL(url);
    const lib = urlObj.protocol === "https:" ? https : http;
    const requestOptions = {
      method: options.method || "GET",
      hostname: urlObj.hostname,
      port: urlObj.port || (urlObj.protocol === "https:" ? 443 : 80),
      path: `${urlObj.pathname}${urlObj.search}`,
      headers: options.headers || {}
    };

    console.log("httpRequest: sending", requestOptions.method, url);
    const req = lib.request(requestOptions, (res) => {
      let body = "";
      console.log("httpRequest: response status", res.statusCode, res.statusMessage);
      res.on("data", (chunk) => {
        body += chunk.toString("utf8");
      });
      res.on("end", () => {
        console.log("httpRequest: response body length", body.length);
        resolve({
          status: res.statusCode,
          statusText: res.statusMessage,
          headers: res.headers,
          body
        });
      });
    });

    req.on("error", (err) => {
      console.log("httpRequest: error", err.message);
      reject(err);
    });
    if (options.body) {
      console.log("httpRequest: body length", options.body.length);
      req.write(options.body);
    }
    req.end();
  });
}

function parseJsonSafe(body) {
  try {
    return JSON.parse(body || "{}");
  } catch (err) {
    return null;
  }
}

async function postJson(url, body) {
  return httpRequest(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
}

function cleanOllamaAnswer(text) {
  if (typeof text !== "string") {
    return "";
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(
      (line) => !/^(Thought|Thinking|Reasoning|Internal|Plan|Analysis)\b/i.test(line)
    );

  return lines.join(" ").replace(/\s+/g, " ").trim();
}

function extractTextFromResponse(value) {
  if (typeof value === "string") {
    return value.trim();
  }

  if (Array.isArray(value)) {
    return value
      .map((item) => extractTextFromResponse(item))
      .filter(Boolean)
      .join(" ");
  }

  if (value && typeof value === "object") {
    if (typeof value.content === "string" && value.content.trim()) {
      return value.content.trim();
    }

    if (typeof value.text === "string" && value.text.trim()) {
      return value.text.trim();
    }

    if (value.message) {
      return extractTextFromResponse(value.message);
    }

    if (value.messages) {
      return extractTextFromResponse(value.messages);
    }

    if (value.response) {
      return extractTextFromResponse(value.response);
    }

    if (value.output) {
      return extractTextFromResponse(value.output);
    }

    if (value.choices) {
      return extractTextFromResponse(value.choices);
    }

    return Object.values(value)
      .map((item) => extractTextFromResponse(item))
      .filter(Boolean)
      .join(" ");
  }

  return "";
}

function extractOllamaAnswer(result) {
  const answer = extractTextFromResponse(result);
  return cleanOllamaAnswer(answer);
}

async function tryOllamaGenerate(text) {
  console.log("tryOllamaGenerate: start");
  const prompt = `You are a helpful assistant. Respond concisely to the user's message. Do not reveal your chain of thought, reasoning steps, or internal thought process. Only return the final answer.\n\n${text}`;
  const requestBody = {
    model: OLLAMA_MODEL,
    prompt,
    max_tokens: 512,
    temperature: 0.7
  };

  const response = await postJson(`${OLLAMA_HOST}/api/generate`, requestBody);
  if (response.status < 200 || response.status >= 300) {
    console.log("tryOllamaGenerate: non-2xx status", response.status);
    throw new Error(`generate: ${response.status} ${response.statusText}`);
  }

  // Parse streaming response: each line is a JSON object
  const lines = response.body.split('\n').filter(line => line.trim());
  let fullContent = '';
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (typeof obj.response === 'string' && obj.response) {
        fullContent += obj.response;
      }
    } catch (e) {
      // Ignore invalid JSON lines silently
    }
  }

  console.log("tryOllamaGenerate: answer extracted, length=", fullContent.length);
  
  if (!fullContent.trim()) {
    throw new Error(`generate: no response content in stream`);
  }

  return cleanOllamaAnswer(fullContent);
}

async function tryOllamaChat(text) {
  console.log("tryOllamaChat: start");
  const requestBody = {
    model: OLLAMA_MODEL,
    messages: [
      {
        role: "system",
        content:
          "You are a helpful assistant. Do not reveal your chain of thought, reasoning steps, or internal thought process. Only return the final answer."
      },
      { role: "user", content: text }
    ],
    max_tokens: 512,
    temperature: 0.7
  };

  const response = await postJson(`${OLLAMA_HOST}/api/chat`, requestBody);
  if (response.status < 200 || response.status >= 300) {
    console.log("tryOllamaChat: non-2xx status", response.status);
    throw new Error(`chat: ${response.status} ${response.statusText}`);
  }

  // Parse streaming response: each line is a JSON object
  const lines = response.body.split('\n').filter(line => line.trim());
  let fullContent = '';
  for (const line of lines) {
    try {
      const obj = JSON.parse(line);
      if (obj.message && typeof obj.message.content === 'string') {
        fullContent += obj.message.content;
      }
    } catch (e) {
      // Ignore invalid JSON lines silently
    }
  }

  console.log("tryOllamaChat: answer extracted, length=", fullContent.length);
  if (!fullContent.trim()) {
    // Fallback: if no content from JSON, try to extract from plain text
    fullContent = extractTextFromResponse(response.body);
  }

  if (!fullContent.trim()) {
    throw new Error(`chat: no content in response`);
  }

  return cleanOllamaAnswer(fullContent);
}


async function callOllama(text) {
  console.log("callOllama: start", { textLength: text.length, model: OLLAMA_MODEL, host: OLLAMA_HOST });
  const attempts = [tryOllamaGenerate, tryOllamaChat];
  const errors = [];

  for (const attempt of attempts) {
    try {
      console.log("callOllama: trying", attempt.name);
      const answer = await attempt(text);
      console.log("callOllama: success", attempt.name);
      return answer;
    } catch (err) {
      errors.push(err.message);
      if (/not found/i.test(err.message) || /404/.test(err.message)) {
        continue;
      }
      if (/invalid JSON response/.test(err.message) || /no assistant answer/.test(err.message)) {
        continue;
      }
    }
  }

  throw new Error(`Ollama failed: ${errors.join(" | ")}`);
}

async function handleOllama(req, res) {
  console.log("handleOllama: start");
  try {
    const body = await parseJsonBody(req);
    const text = (body.text || "").trim();
    console.log("handleOllama: body", body);

    if (!text) {
      console.log("handleOllama: missing text");
      sendJson(res, 400, { error: "missing-text", message: "Request body must include text." });
      return;
    }

    const answer = await callOllama(text);
    console.log("handleOllama: answer length", answer.length);
    if (!answer) {
      sendJson(res, 500, { error: "empty-response", message: "Ollama returned an empty answer." });
      return;
    }

    sendJson(res, 200, { answer: String(answer).trim() });
  } catch (error) {
    console.error("Ollama request failed:", error.message);
    sendJson(res, 500, {
      error: "ollama-failed",
      message: error.message
    });
  }
}

async function handleTranscribe(req, res) {
  if (!STT_MODEL) {
    sendJson(res, 500, {
      error: "missing-model",
      message: "STT_MODEL is not set. Point it to a Whisper model name (e.g., 'base', 'small')."
    });
    return;
  }

  const chunks = [];
  let totalBytes = 0;

  req.on("data", (chunk) => {
    totalBytes += chunk.length;
    if (totalBytes > MAX_AUDIO_BYTES) {
      sendJson(res, 413, {
        error: "payload-too-large",
        message: "Audio payload exceeds 20MB limit."
      });
      req.destroy();
      return;
    }
    chunks.push(chunk);
  });

  req.on("end", async () => {
    if (!chunks.length) {
      sendJson(res, 400, { error: "empty-audio", message: "No audio payload received." });
      return;
    }

    const inputPath = path.join(os.tmpdir(), `voice-input-${Date.now()}.webm`);
    const wavPath = path.join(os.tmpdir(), `voice-input-${Date.now()}.wav`);

    try {
      await fs.promises.writeFile(inputPath, Buffer.concat(chunks));

      await runCommand(FFMPEG_BIN, [
        "-y",
        "-i",
        inputPath,
        "-ac",
        "1",
        "-ar",
        "16000",
        "-f",
        "wav",
        wavPath
      ]);

      const sttArgs = [wavPath, STT_MODEL];
      const result = await runCommand(STT_BIN, ["transcribe.py", ...sttArgs]);
      const transcript = result.stdout.trim();

      sendJson(res, 200, { text: transcript });
    } catch (error) {
      console.error("Transcription failed:", error.message);
      sendJson(res, 500, {
        error: "transcription-failed",
        message: error.message
      });
    } finally {
      await safeUnlink(inputPath);
      await safeUnlink(wavPath);
    }
  });
}

function serveStaticFile(reqPath, res) {
  const safePath = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    sendResponse(res, 403, "text/plain; charset=utf-8", "Forbidden");
    return;
  }

  fs.readFile(filePath, (err, data) => {
    if (err) {
      if (err.code === "ENOENT") {
        sendResponse(res, 404, "text/plain; charset=utf-8", "Not found");
        return;
      }
      sendResponse(res, 500, "text/plain; charset=utf-8", "Server error");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || "application/octet-stream";
    sendResponse(res, 200, contentType, data);
  });
}

const server = https.createServer(
  {
    cert: fs.readFileSync(CERT_FILE),
    key: fs.readFileSync(KEY_FILE)
  },
  (req, res) => {
  const url = new URL(req.url, `https://${req.headers.host}`);
  console.log("request: method=", req.method, "path=", url.pathname);

  if (req.method === "POST" && url.pathname === "/api/transcribe") {
    console.log("route: /api/transcribe");
    handleTranscribe(req, res);
    return;
  }

  if (req.method === "POST" && url.pathname === "/api/ollama") {
    console.log("route: /api/ollama");
    handleOllama(req, res);
    return;
  }

  if (url.pathname === "/") {
    serveStaticFile("index.html", res);
    return;
  }

  serveStaticFile(url.pathname, res);
});

server.listen(PORT, HOST, () => {
  console.log(`Voice chat app listening on ${HOST}:${PORT} (HTTPS)`);
  console.log(`Local: https://127.0.0.1:${PORT}`);
  console.log(`LAN: https://<your-machine-ip>:${PORT} (example: https://192.168.8.208:${PORT})`);
  console.log("Open in Chrome or Edge. Transcription is handled by local Whisper via fast-whisper.");
  console.log(`Using cert: ${CERT_FILE}`);
  console.log(`Using key: ${KEY_FILE}`);
  console.log(`STT model: ${STT_MODEL || "(not configured)"}`);
});
