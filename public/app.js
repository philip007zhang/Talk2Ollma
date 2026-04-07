(function () {
  const chatBox = document.getElementById("chatBox");
  const startBtn = document.getElementById("startBtn");
  const stopBtn = document.getElementById("stopBtn");
  const stopReadBtn = document.getElementById("stopReadBtn");
  const clearBtn = document.getElementById("clearBtn");
  const microphoneSelect = document.getElementById("microphoneSelect");
  const refreshMicsBtn = document.getElementById("refreshMicsBtn");
  const languageSelect = document.getElementById("languageSelect");
  const statusText = document.getElementById("statusText");
  const volumeBar = document.getElementById("volumeBar");
  const volumeValue = document.getElementById("volumeValue");
  const volumeMeter = document.querySelector(".meter-track");

  let isListening = false;
  let activeMicStream = null;
  let audioContext = null;
  let analyserNode = null;
  let streamSource = null;
  let analyserData = null;
  let volumeAnimationId = null;
  let mediaRecorder = null;
  let recordingChunks = [];
  let recordingCount = 0;
  const recordingUrls = [];

  function setStatus(text) {
    statusText.textContent = `Status: ${text}`;
  }

  const voiceSelect = document.getElementById("voiceSelect");
  let speechVoices = [];

  function appendMessage(text, type) {
    const message = document.createElement("div");
    message.className = `message ${type}`;
    message.textContent = text;
    chatBox.appendChild(message);
    chatBox.scrollTop = chatBox.scrollHeight;
    return message;
  }

  function speakText(text) {
    if (!window.speechSynthesis) {
      console.log("speakText: speech synthesis not available");
      return;
    }

    const selectedVoiceName = voiceSelect.value;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.volume = 1.0;
    utterance.rate = 1.0;
    utterance.pitch = 1.0;

    if (selectedVoiceName && speechVoices.length > 0) {
      const voice = speechVoices.find((v) => v.voiceURI === selectedVoiceName || v.name === selectedVoiceName);
      if (voice) {
        utterance.voice = voice;
      }
    }

    try {
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      console.log("speakText: error", err.message);
    }
  }

  async function queryOllama(text) {
    setStatus("asking assistant...");

    try {
      console.log("queryOllama: sending text, length=", text.length);
      const response = await fetch("/api/ollama", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text })
      });

      console.log("queryOllama: response status=", response.status);
      const payload = await response.json();
      console.log("queryOllama: payload=", payload);
      if (!response.ok) {
        throw new Error(payload.message || "Assistant request failed");
      }

      return payload.answer || "";
    } catch (error) {
      console.log("queryOllama: error", error);
      throw error;
    }
  }

  function populateVoiceList() {
    if (!window.speechSynthesis) {
      voiceSelect.innerHTML = '<option value="">Speech synthesis unavailable</option>';
      voiceSelect.disabled = true;
      return;
    }

    speechVoices = window.speechSynthesis.getVoices().sort((a, b) => a.name.localeCompare(b.name));

    if (!speechVoices.length) {
      // Edge might not have voices ready yet, try again shortly
      voiceSelect.innerHTML = '<option value="">Loading voices...</option>';
      voiceSelect.disabled = true;
      setTimeout(() => populateVoiceList(), 500);
      return;
    }

    const options = speechVoices.map((voice) => {
      const option = document.createElement("option");
      option.value = voice.voiceURI || voice.name;
      option.textContent = `${voice.name} (${voice.lang})`;
      return option;
    });

    voiceSelect.innerHTML = "";
    options.forEach((option) => voiceSelect.appendChild(option));
    voiceSelect.disabled = false;

    // Set default voice to "Google UK English Female" if available
    const defaultVoice = speechVoices.find((voice) =>
      voice.name.includes("Google UK English Female") ||
      (voice.name.includes("Google") && voice.lang === "en-GB" && voice.name.includes("Female"))
    );
    if (defaultVoice) {
      voiceSelect.value = defaultVoice.voiceURI || defaultVoice.name;
    }
  }

  function appendRecording(blob) {
    const audioUrl = URL.createObjectURL(blob);
    recordingUrls.push(audioUrl);
    recordingCount += 1;
    // Recording display is intentionally hidden. Keep the URL so the blob can still be revoked later.
  }

  function setVolumeLevel(level) {
    const normalizedLevel = Math.max(0, Math.min(100, level));
    volumeBar.style.width = `${normalizedLevel}%`;
    volumeValue.textContent = `${Math.round(normalizedLevel)}%`;
    volumeMeter.setAttribute("aria-valuenow", String(Math.round(normalizedLevel)));
  }

  function stopVolumeMeter() {
    if (volumeAnimationId) {
      cancelAnimationFrame(volumeAnimationId);
      volumeAnimationId = null;
    }
    if (streamSource) {
      streamSource.disconnect();
      streamSource = null;
    }
    if (analyserNode) {
      analyserNode.disconnect();
      analyserNode = null;
    }
    if (audioContext) {
      audioContext.close();
      audioContext = null;
    }

    analyserData = null;
    setVolumeLevel(0);
  }

  function updateVolumeLevel() {
    if (!analyserNode || !analyserData) {
      return;
    }

    analyserNode.getByteTimeDomainData(analyserData);
    let squareSum = 0;
    for (let i = 0; i < analyserData.length; i += 1) {
      const normalized = (analyserData[i] - 128) / 128;
      squareSum += normalized * normalized;
    }

    const rms = Math.sqrt(squareSum / analyserData.length);
    const level = Math.min(100, rms * 260);
    setVolumeLevel(level);
    volumeAnimationId = requestAnimationFrame(updateVolumeLevel);
  }

  function startVolumeMeter(stream) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) {
      setVolumeLevel(0);
      return;
    }

    stopVolumeMeter();
    audioContext = new AudioContextClass();
    analyserNode = audioContext.createAnalyser();
    analyserNode.fftSize = 1024;
    analyserNode.smoothingTimeConstant = 0.8;
    analyserData = new Uint8Array(analyserNode.fftSize);
    streamSource = audioContext.createMediaStreamSource(stream);
    streamSource.connect(analyserNode);
    updateVolumeLevel();
  }

  function renderMicrophones(devices) {
    microphoneSelect.innerHTML = "";
    if (!devices.length) {
      const option = document.createElement("option");
      option.value = "";
      option.textContent = "No microphone found";
      microphoneSelect.appendChild(option);
      microphoneSelect.disabled = true;
      return;
    }

    devices.forEach((device, index) => {
      const option = document.createElement("option");
      option.value = device.deviceId;
      option.textContent = device.label || `Microphone ${index + 1}`;
      microphoneSelect.appendChild(option);
    });

    const hasBrowserDefault = devices.some((device) => device.deviceId === "default");
    if (hasBrowserDefault) {
      microphoneSelect.value = "default";
    } else {
      microphoneSelect.selectedIndex = 0;
    }

    microphoneSelect.disabled = false;
  }

  function stopActiveMicStream() {
    if (activeMicStream) {
      activeMicStream.getTracks().forEach((track) => track.stop());
      activeMicStream = null;
    }
    stopVolumeMeter();
  }

  function chooseRecorderMimeType() {
    const candidates = [
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus"
    ];

    for (let i = 0; i < candidates.length; i += 1) {
      if (window.MediaRecorder && MediaRecorder.isTypeSupported(candidates[i])) {
        return candidates[i];
      }
    }
    return "";
  }

  function startMicRecording(stream) {
    if (!window.MediaRecorder) {
      throw new Error("media-recorder-unavailable");
    }

    const mimeType = chooseRecorderMimeType();
    const options = mimeType ? { mimeType } : undefined;
    mediaRecorder = new MediaRecorder(stream, options);
    recordingChunks = [];

    mediaRecorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) {
        recordingChunks.push(event.data);
      }
    };
  }

  async function transcribeBlob(blob) {
    setStatus("transcribing...");
    try {
      console.log("transcribeBlob: sending audio blob, size=", blob.size);
      const response = await fetch("/api/transcribe", {
        method: "POST",
        headers: {
          "Content-Type": blob.type || "application/octet-stream",
          "X-Language": languageSelect.value
        },
        body: blob
      });

      console.log("transcribeBlob: response status=", response.status);
      const payload = await response.json();
      if (!response.ok) {
        console.log("transcribeBlob: error response", payload);
        throw new Error(payload.message || "Transcription failed");
      }

      const text = (payload.text || "").trim();
      console.log("transcribeBlob: text length=", text.length);
      if (!text) {
        appendMessage("No transcript detected in this recording.", "error");
        setStatus("no transcript returned");
        return;
      }

      appendMessage(text, "final");
      setStatus("transcription complete");

      try {
        const answer = await queryOllama(text);
        if (answer) {
          appendMessage(answer, "assistant");
          speakText(answer);
          setStatus("assistant answered");
        } else {
          appendMessage("Assistant returned no answer.", "error");
          setStatus("assistant returned empty response");
        }
      } catch (error) {
        console.log("transcribeBlob: Ollama error", error);
        appendMessage(`Assistant error: ${error.message}`, "error");
        setStatus("assistant failed");
      }
    } catch (error) {
      console.log("transcribeBlob: fetch error", error);
      appendMessage(`Transcription error: ${error.message}`, "error");
      setStatus("transcription failed");
    }
  }

  async function loadMicrophones() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
      microphoneSelect.innerHTML =
        '<option value="">Microphone list unavailable</option>';
      microphoneSelect.disabled = true;
      refreshMicsBtn.disabled = true;
      setStatus("microphone enumeration not supported");
      return;
    }

    try {
      console.log("loadMicrophones: enumerating devices");
      let devices = await navigator.mediaDevices.enumerateDevices();
      let microphones = devices.filter((device) => device.kind === "audioinput");
      console.log("loadMicrophones: found", microphones.length, "microphones");

      const hasLabels = microphones.some((device) => Boolean(device.label));
      if (!hasLabels) {
        console.log("loadMicrophones: requesting permission");
        const permissionStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        permissionStream.getTracks().forEach((track) => track.stop());
        devices = await navigator.mediaDevices.enumerateDevices();
        microphones = devices.filter((device) => device.kind === "audioinput");
        console.log("loadMicrophones: after permission, found", microphones.length, "microphones");
      }

      renderMicrophones(microphones);
      setStatus(`ready (${microphones.length} microphone${microphones.length === 1 ? "" : "s"} found)`);
    } catch (error) {
      console.log("loadMicrophones: error", error);
      renderMicrophones([]);
      appendMessage(`Microphone access error: ${error.message}`, "error");
      setStatus("microphone permission is required");
    }
  }

  async function startListening() {
    if (isListening) {
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      appendMessage("Audio capture is not supported in this browser.", "error");
      return;
    }

    const selectedId = microphoneSelect.value;
    const constraints = selectedId
      ? { audio: { deviceId: { exact: selectedId } } }
      : { audio: true };

    startBtn.disabled = true;
    setStatus("starting recording...");

    try {
      stopActiveMicStream();
      activeMicStream = await navigator.mediaDevices.getUserMedia(constraints);
      startVolumeMeter(activeMicStream);
      startMicRecording(activeMicStream);
      mediaRecorder.start();
      isListening = true;
      stopBtn.disabled = false;
      setStatus("recording... click Stop to transcribe");
    } catch (error) {
      stopActiveMicStream();
      isListening = false;
      startBtn.disabled = false;
      stopBtn.disabled = true;
      appendMessage(`Could not start recording: ${error.message}`, "error");
      setStatus("failed to start recording");
    }
  }

  function stopListening() {
    if (!isListening) {
      return;
    }

    isListening = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    setStatus("stopping recording...");

    if (!mediaRecorder || mediaRecorder.state === "inactive") {
      stopActiveMicStream();
      setStatus("idle");
      return;
    }

    mediaRecorder.onstop = async () => {
      const mimeType = mediaRecorder.mimeType || "audio/webm";
      const blob = new Blob(recordingChunks, { type: mimeType });
      // appendRecording(blob); // Commented out to hide voice recordings in chat
      stopActiveMicStream();
      await transcribeBlob(blob);
      mediaRecorder = null;
      recordingChunks = [];
    };

    mediaRecorder.stop();
  }

  startBtn.addEventListener("click", () => {
    startListening();
  });

  stopBtn.addEventListener("click", () => {
    stopListening();
  });

  stopReadBtn.addEventListener("click", () => {
    if (window.speechSynthesis) {
      window.speechSynthesis.cancel();
      setStatus("speech stopped");
    }
  });

  clearBtn.addEventListener("click", () => {
    chatBox.innerHTML = "";
    recordingUrls.forEach((url) => URL.revokeObjectURL(url));
    recordingUrls.length = 0;
    recordingCount = 0;
    setStatus("chat cleared");
  });

  microphoneSelect.addEventListener("change", () => {
    if (isListening) {
      stopListening();
    }
    const selectedOption = microphoneSelect.options[microphoneSelect.selectedIndex];
    const selectedName = (selectedOption && selectedOption.textContent) || "microphone";
    setStatus(`selected input: ${selectedName}`);
  });

  languageSelect.addEventListener("change", () => {
    setStatus(`language set to ${languageSelect.value}`);
  });

  refreshMicsBtn.addEventListener("click", () => {
    loadMicrophones();
  });

  window.addEventListener("beforeunload", () => {
    stopActiveMicStream();
    recordingUrls.forEach((url) => URL.revokeObjectURL(url));
  });

  populateVoiceList();
  if (window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = populateVoiceList;
  }

  loadMicrophones();
})();
