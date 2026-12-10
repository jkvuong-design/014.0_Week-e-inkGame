const MAX_ROUNDS = 7;
const MIN_PLAYERS = 2; // Host counts as 1 player; at least 2 total required
const HINT_AT_ELAPSED_SEC = 25;
const ROUND_DURATION_SEC_FIRST = 45;
const ROUND_DURATION_SEC = 35;
const MAX_GUESS_CENTS = 1100; // $11.00 cap

// 1st option: .10, .20, .30, .40, .50, .60, .70, .80, .90 (plus .00)
// 2nd option: .05, .15, .25, .35, .45, .55, .65, .75, .85, .95
// 3rd option: .09, .19, .29, .39, .49, .59, .69, .79, .89, .99
const ALLOWED_CENTS_ENDINGS = [
  0, 5, 9,
  10, 15, 19,
  20, 25, 29,
  30, 35, 39,
  40, 45, 49,
  50, 55, 59,
  60, 65, 69,
  70, 75, 79,
  80, 85, 89,
  90, 95, 99
];

const IS_HOST = new URLSearchParams(window.location.search).get("host") === "1";

const FALLBACK_GROCERY_ITEMS = [
  { name: "APPLES", price: "$2.99", category: "Fruit", color: "Red", matches: ["apple", "apples"] },
  { name: "BANANAS", price: "$0.79", category: "Fruit", color: "Yellow", matches: ["banana", "bananas"] },
  { name: "MILK", price: "$4.59", category: "Dairy", color: "White", matches: ["milk"] },
  { name: "BREAD", price: "$3.29", category: "Bakery", color: "Golden Brown", matches: ["bread", "loaf"] },
  { name: "CARROTS", price: "$1.79", category: "Vegetable", color: "Orange", matches: ["carrot", "carrots"] },
  { name: "ORANGES", price: "$2.29", category: "Fruit", color: "Orange", matches: ["orange", "oranges"] },
  { name: "EGGS", price: "$3.99", category: "Dairy", color: "Brown", matches: ["egg", "eggs", "carton"] }
];

let groceryItems = [...FALLBACK_GROCERY_ITEMS];
let usedItemIndices = new Set();
let roundItems = {};

const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const relayUrl = `${wsProtocol}//${window.location.host}`;
const relaySocket = new WebSocket(relayUrl);
const bridgeSocket = IS_HOST ? new WebSocket("ws://localhost:8080") : null;

const statusEl = document.getElementById("status");
const playerCountPillEl = document.getElementById("playerCountPill");
const playerCountTextEl = document.getElementById("playerCountText");
const roundNumEl = document.getElementById("roundNum");
const maxRoundsLabelEl = document.getElementById("maxRoundsLabel");
const timerPillEl = document.getElementById("timerPill");
const secondsLeftEl = document.getElementById("secondsLeft");
const hintBannerEl = document.getElementById("hintBanner");
const hintTextEl = document.getElementById("hintText");
const centerRevealEl = document.getElementById("centerReveal");
const centerItemNameEl = document.getElementById("centerItemName");
const playerNameEl = document.getElementById("playerName");
const guessInputEl = document.getElementById("guessInput");
const guessBtnEl = document.getElementById("guessBtn");
const restartBtnEl = document.getElementById("restartBtn");
const feedbackEl = document.getElementById("feedback");
const historyListEl = document.getElementById("historyList");
const summaryBoxEl = document.getElementById("summaryBox");
const summaryTextEl = document.getElementById("summaryText");
const snapPreviewEl = document.getElementById("snapPreview");
const instructionModalEl = document.getElementById("instructionModal");
const okRulesBtnEl = document.getElementById("okRulesBtn");
const playerControlsEl = playerNameEl
  ? playerNameEl.closest(".row, .controls, .guess-row") || playerNameEl.parentElement
  : null;

// External camera elements
const cameraSelectEl = document.getElementById("cameraSelect");
const startCameraBtnEl = document.getElementById("startCameraBtn");
const stopCameraBtnEl = document.getElementById("stopCameraBtn");
const cameraStatusEl = document.getElementById("cameraStatus");
const zoomFeedVideoEl = document.getElementById("zoomFeedVideo");
const zoomFeedPlaceholderEl = document.getElementById("zoomFeedPlaceholder");

if (maxRoundsLabelEl) {
  maxRoundsLabelEl.textContent = String(MAX_ROUNDS);
}

function getRoundDurationSec(rNum) {
  return Number(rNum) === 1 ? ROUND_DURATION_SEC_FIRST : ROUND_DURATION_SEC;
}

let roundNumber = 0;
let elapsedSec = 0;
let remainingSec = ROUND_DURATION_SEC_FIRST;
let hintVisible = false;
let revealVisible = false;
let revealLabel = "Grocery Item";
let revealWord = "APPLES";
let feedbackText = "Press OK on the rules to begin. Need at least 2 players (host counts as 1).";
let historyEntries = [];
let tickInterval = null;
let nextRoundTimeout = null;
let roundClosed = false;
let gameOver = false;
let solvedCount = 0;
let rulesConfirmed = false;
let connectedPlayers = 1;
let roundStarted = false;
let roundWon = false;
let syncedDollarHint = "";

let activeCameraStream = null;
let selectedCameraDeviceId = "";

// Builds hint like "$7.5X" from "$7.59" (dollars + tens-of-cents digit + X)
function getDollarHintForItem(item) {
  const raw = String((item && item.price) || "");
  const match = raw.match(/(\d+)(?:\.(\d)(\d)?)?/);
  if (!match) return "$0.0X";
  const dollars = parseInt(match[1], 10);
  const wholeDollars = Number.isNaN(dollars) ? 0 : dollars;
  const dimeDigit = match[2] || "0";
  return `$${wholeDollars}.${dimeDigit}X`;
}

function setCameraStatus(text) {
  if (cameraStatusEl) {
    cameraStatusEl.textContent = text;
  }
}

function setCameraButtons({ streaming = false, disabled = false } = {}) {
  if (startCameraBtnEl) {
    startCameraBtnEl.disabled = disabled || streaming;
  }
  if (stopCameraBtnEl) {
    stopCameraBtnEl.disabled = disabled || !streaming;
  }
}

function showVideoFeed(stream) {
  activeCameraStream = stream;
  if (zoomFeedVideoEl) {
    zoomFeedVideoEl.srcObject = stream;
    zoomFeedVideoEl.classList.add("active");
    zoomFeedVideoEl.play().catch(() => {});
  }
  if (zoomFeedPlaceholderEl) {
    zoomFeedPlaceholderEl.classList.add("hidden");
  }
  setCameraButtons({ streaming: true });
}

function stopExternalCamera(statusMsg = "Camera stopped") {
  if (activeCameraStream) {
    for (const track of activeCameraStream.getTracks()) {
      track.stop();
    }
    activeCameraStream = null;
  }
  if (zoomFeedVideoEl) {
    zoomFeedVideoEl.classList.remove("active");
    zoomFeedVideoEl.srcObject = null;
  }
  if (zoomFeedPlaceholderEl) {
    zoomFeedPlaceholderEl.classList.remove("hidden");
  }
  setCameraButtons({ streaming: false });
  setCameraStatus(statusMsg);
}

function isLikelyBuiltInCamera(label) {
  return /(integrated|built-?in|facetime|internal|hd camera)/i.test(label || "");
}

async function refreshCameraList(preferExternal = false) {
  if (!cameraSelectEl) return;

  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    setCameraStatus("Camera API unsupported in this browser");
    setCameraButtons({ streaming: false, disabled: true });
    return;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const videoInputs = devices.filter((d) => d.kind === "videoinput");
    const previousSelection = selectedCameraDeviceId || cameraSelectEl.value;

    cameraSelectEl.innerHTML = "";

    if (videoInputs.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "No cameras found";
      cameraSelectEl.appendChild(opt);
      selectedCameraDeviceId = "";
      setCameraStatus("No camera detected");
      return;
    }

    let externalCandidateId = "";
    videoInputs.forEach((device, idx) => {
      const opt = document.createElement("option");
      opt.value = device.deviceId || "";
      opt.textContent = device.label || `Camera ${idx + 1}`;
      cameraSelectEl.appendChild(opt);

      if (!externalCandidateId && device.label && !isLikelyBuiltInCamera(device.label)) {
        externalCandidateId = device.deviceId || "";
      }
    });

    const hasPrevious = videoInputs.some((d) => d.deviceId === previousSelection);
    if (hasPrevious) {
      selectedCameraDeviceId = previousSelection;
    } else if (preferExternal && externalCandidateId) {
      selectedCameraDeviceId = externalCandidateId;
    } else {
      selectedCameraDeviceId = videoInputs[0].deviceId || "";
    }

    cameraSelectEl.value = selectedCameraDeviceId;

    const chosenDevice = videoInputs.find((d) => d.deviceId === selectedCameraDeviceId);
    if (!activeCameraStream && chosenDevice?.label) {
      setCameraStatus(`Ready: ${chosenDevice.label}`);
    }
  } catch (_err) {
    setCameraStatus("Could not list cameras");
  }
}

async function startExternalCamera() {
  if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setCameraStatus("Camera requires HTTPS or localhost");
    return;
  }

  setCameraButtons({ streaming: false, disabled: true });
  setCameraStatus("Requesting camera access...");

  if (activeCameraStream) {
    for (const track of activeCameraStream.getTracks()) {
      track.stop();
    }
    activeCameraStream = null;
  }

  const chosenId = cameraSelectEl ? cameraSelectEl.value : selectedCameraDeviceId;
  const videoConstraint = chosenId
    ? { deviceId: { exact: chosenId }, width: { ideal: 1280 }, height: { ideal: 720 } }
    : { width: { ideal: 1280 }, height: { ideal: 720 } };

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraint,
      audio: false
    });

    const activeTrack = stream.getVideoTracks()[0];
    const settings = activeTrack ? activeTrack.getSettings() : {};
    if (settings.deviceId) {
      selectedCameraDeviceId = settings.deviceId;
    }

    showVideoFeed(stream);
    await refreshCameraList(false);
    if (cameraSelectEl && selectedCameraDeviceId) {
      cameraSelectEl.value = selectedCameraDeviceId;
    }

    const label =
      (activeTrack && activeTrack.label) ||
      (cameraSelectEl && cameraSelectEl.selectedOptions[0]?.textContent) ||
      "External Camera";
    setCameraStatus(`Live: ${label}`);
  } catch (err) {
    if (zoomFeedVideoEl) {
      zoomFeedVideoEl.classList.remove("active");
      zoomFeedVideoEl.srcObject = null;
    }
    if (zoomFeedPlaceholderEl) {
      zoomFeedPlaceholderEl.classList.remove("hidden");
    }
    setCameraButtons({ streaming: false, disabled: false });

    if (err && err.name === "NotAllowedError") {
      setCameraStatus("Camera permission denied");
    } else if (err && (err.name === "NotFoundError" || err.name === "OverconstrainedError")) {
      setCameraStatus("Selected camera unavailable");
      await refreshCameraList(true);
    } else {
      setCameraStatus(`Camera error: ${err?.message || "unable to start"}`);
    }
  }
}

async function loadGroceryItems() {
  try {
    const res = await fetch("./grocery-items.json", { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (Array.isArray(data) && data.length > 0) {
      groceryItems = data;
    }
  } catch (_err) {
    // Keep FALLBACK_GROCERY_ITEMS if fetch fails
  }
}

function hasEnoughPlayers() {
  return connectedPlayers >= MIN_PLAYERS;
}

function clearTimers() {
  if (tickInterval) {
    clearInterval(tickInterval);
    tickInterval = null;
  }
  if (nextRoundTimeout) {
    clearTimeout(nextRoundTimeout);
    nextRoundTimeout = null;
  }
}

function sendRelay(payload) {
  if (relaySocket.readyState === WebSocket.OPEN) {
    relaySocket.send(JSON.stringify(payload));
  }
}

// Odd rounds (1, 3, 5, 7) = DARK (black background, white text)
// Even rounds (2, 4, 6) = LIGHT (white background, black text)
function getRoundPolarityMode(rNum) {
  return Number(rNum) % 2 === 0 ? "LIGHT" : "DARK";
}

function sendEInkRoundUpdate(rNum, categoryText) {
  if (!IS_HOST || !bridgeSocket) return false;
  const cleanCategory = String(categoryText || "").trim();
  if (!cleanCategory) return false;

  const mode = getRoundPolarityMode(rNum);
  const payload = `FLASH_WHITE|MODE:${mode}|${cleanCategory}\n`;

  if (bridgeSocket.readyState === WebSocket.OPEN) {
    bridgeSocket.send(payload);
    return true;
  }

  return false;
}

function sendEInkWinUpdate(rNum) {
  if (!IS_HOST || !bridgeSocket) return false;
  const mode = getRoundPolarityMode(rNum);
  const payload = `FLASH_WHITE|MODE:${mode}|yay!\n`;

  if (bridgeSocket.readyState === WebSocket.OPEN) {
    bridgeSocket.send(payload);
    return true;
  }

  return false;
}

function pickRandomUnusedItem() {
  if (usedItemIndices.size >= groceryItems.length) {
    usedItemIndices.clear();
  }

  const candidates = [];
  for (let i = 0; i < groceryItems.length; i += 1) {
    if (!usedItemIndices.has(i)) {
      candidates.push(i);
    }
  }

  const chosenIndex = candidates[Math.floor(Math.random() * candidates.length)];
  usedItemIndices.add(chosenIndex);
  return groceryItems[chosenIndex];
}

function getItemForRound(rNum) {
  const key = Math.max(1, Number(rNum) || 1);
  if (!roundItems[key]) {
    roundItems[key] = pickRandomUnusedItem();
  }
  return roundItems[key];
}

function updateRoundBackground(rNum) {
  const activeRound = Math.min(Math.max(Number(rNum) || 1, 1), MAX_ROUNDS);
  document.body.dataset.round = String(activeRound);
}

function snapCentsToPriceEnding(rawCents) {
  const clamped = Math.min(Math.max(0, Number(rawCents) || 0), MAX_GUESS_CENTS);
  const dollars = Math.floor(clamped / 100);
  const rem = clamped % 100;

  let bestEnding = ALLOWED_CENTS_ENDINGS[0];
  let bestDiff = Math.abs(rem - bestEnding);

  for (const ending of ALLOWED_CENTS_ENDINGS) {
    const diff = Math.abs(rem - ending);
    if (diff < bestDiff || (diff === bestDiff && ending > bestEnding)) {
      bestDiff = diff;
      bestEnding = ending;
    }
  }

  return Math.min(dollars * 100 + bestEnding, MAX_GUESS_CENTS);
}

function formatCentsAsPrice(cents) {
  return "$" + (cents / 100).toFixed(2);
}

// Numbers-only input helper: strips any non-digit characters so only digits remain
function sanitizeDigitsOnly(rawValue) {
  return String(rawValue || "").replace(/[^0-9]/g, "");
}

// Interprets digits-only input into cents:
// - 1 digit (e.g. "4", "6"): whole dollars so typing "6" means $6.00
// - 2+ digits (e.g. "450", "456", "890", "29"): treated as cents
function extractTypingCents(rawValue) {
  const digits = sanitizeDigitsOnly(rawValue);
  if (!digits) return null;

  if (digits.length === 1) {
    return Number(digits) * 100;
  }

  return Number(digits);
}

function normalizePriceGuess(rawValue) {
  const digits = sanitizeDigitsOnly(rawValue);
  const parsedCents = extractTypingCents(digits);
  if (parsedCents === null) return "";
  return formatCentsAsPrice(snapCentsToPriceEnding(parsedCents));
}

function updateSnapPreview() {
  if (!snapPreviewEl || !guessInputEl) return;
  const digits = sanitizeDigitsOnly(guessInputEl.value);
  if (!digits) {
    snapPreviewEl.textContent = "";
    return;
  }

  const cents = extractTypingCents(digits);
  if (cents === null) {
    snapPreviewEl.textContent = "";
    return;
  }

  const snapped = formatCentsAsPrice(snapCentsToPriceEnding(cents));
  if (cents > MAX_GUESS_CENTS) {
    snapPreviewEl.textContent = `Over $11.00 max — will clamp & snap to ${snapped} on blur or submit`;
    return;
  }

  snapPreviewEl.textContent = `Cent snap preview: ${snapped} (snaps on blur or submit)`;
}

function handlePriceInput() {
  if (!guessInputEl) return;
  const digitsOnly = sanitizeDigitsOnly(guessInputEl.value);
  if (guessInputEl.value !== digitsOnly) {
    guessInputEl.value = digitsOnly;
  }
  updateSnapPreview();
}

function handlePriceBlur() {
  if (!guessInputEl) return;
  const digitsOnly = sanitizeDigitsOnly(guessInputEl.value);
  const cents = extractTypingCents(digitsOnly);
  if (cents === null) {
    guessInputEl.value = "";
    updateSnapPreview();
    return;
  }
  guessInputEl.value = normalizePriceGuess(digitsOnly);
  updateSnapPreview();
}

function syncModalAndPill() {
  if (instructionModalEl) {
    instructionModalEl.classList.toggle("hidden", rulesConfirmed);
  }
  if (playerControlsEl) {
    playerControlsEl.classList.toggle("inputs-locked", !rulesConfirmed);
  }
  if (playerNameEl) {
    playerNameEl.disabled = !rulesConfirmed;
  }
  if (playerCountPillEl) {
    playerCountPillEl.classList.toggle("hidden", !rulesConfirmed);
  }
  if (playerCountTextEl) {
    const label =
      connectedPlayers === 1
        ? "1 player connected (need 2+)"
        : `${connectedPlayers} players connected`;
    playerCountTextEl.textContent = label;
  }
}

function renderState() {
  syncModalAndPill();

  const displayRound = Math.max(1, roundNumber);
  if (roundNumEl) roundNumEl.textContent = String(displayRound);
  updateRoundBackground(displayRound);
  if (secondsLeftEl) secondsLeftEl.textContent = String(remainingSec);
  if (timerPillEl) {
    timerPillEl.classList.toggle(
      "urgent",
      roundStarted && !roundClosed && !gameOver && remainingSec <= 5
    );
  }

  const item = getItemForRound(displayRound);
  const activeDollarHint = IS_HOST
    ? getDollarHintForItem(item)
    : syncedDollarHint || getDollarHintForItem(item);
  if (hintTextEl) hintTextEl.textContent = activeDollarHint;
  if (hintBannerEl) hintBannerEl.classList.toggle("visible", hintVisible);

  if (centerRevealEl) {
    const labelEl = centerRevealEl.querySelector(".label");
    if (labelEl) labelEl.textContent = revealLabel;
    if (centerItemNameEl) centerItemNameEl.textContent = revealWord;
    centerRevealEl.classList.toggle("visible", revealVisible);
  }

  const canGuess =
    rulesConfirmed &&
    roundStarted &&
    hasEnoughPlayers() &&
    !roundClosed &&
    !gameOver &&
    relaySocket.readyState === WebSocket.OPEN;
  if (guessInputEl) guessInputEl.disabled = !canGuess;
  if (guessBtnEl) guessBtnEl.disabled = !canGuess;

  const showRestart = gameOver && IS_HOST;
  if (restartBtnEl) restartBtnEl.classList.toggle("hidden", !showRestart);

  if (summaryTextEl) {
    summaryTextEl.textContent = `You solved ${solvedCount} out of ${MAX_ROUNDS} rounds.`;
  }
  if (summaryBoxEl) summaryBoxEl.classList.toggle("visible", gameOver);

  if (feedbackEl) feedbackEl.textContent = feedbackText;

  if (historyListEl) {
    historyListEl.innerHTML = "";
    for (const entry of historyEntries) {
      const li = document.createElement("li");
      if (entry.className) li.className = entry.className;
      li.textContent = entry.text;
      historyListEl.appendChild(li);
    }
  }
}

function broadcastState() {
  if (!IS_HOST) return;
  const activeItem = getItemForRound(Math.max(1, roundNumber));
  sendRelay({
    type: "state_sync",
    state: {
      roundNumber,
      remainingSec,
      hintVisible,
      revealVisible,
      revealLabel,
      revealWord,
      roundClosed,
      roundStarted,
      roundWon,
      gameOver,
      solvedCount,
      feedbackText,
      historyEntries,
      activeDollarHint: getDollarHintForItem(activeItem)
    }
  });
}

function applyRemoteState(s) {
  roundNumber = s.roundNumber;
  remainingSec = s.remainingSec;
  hintVisible = s.hintVisible;
  revealVisible = s.revealVisible;
  revealLabel = s.revealLabel;
  revealWord = s.revealWord;
  roundClosed = s.roundClosed;
  roundStarted = Boolean(s.roundStarted);
  roundWon = Boolean(s.roundWon);
  gameOver = s.gameOver;
  solvedCount = s.solvedCount;
  feedbackText = s.feedbackText;
  historyEntries = Array.isArray(s.historyEntries) ? s.historyEntries : [];
  const activeItem = getItemForRound(Math.max(1, roundNumber));
  syncedDollarHint = s.activeDollarHint || getDollarHintForItem(activeItem);
  renderState();
}

function startRoundClock(item) {
  if (!IS_HOST || roundStarted || roundClosed || gameOver) return;
  const durationSec = getRoundDurationSec(roundNumber);
  roundStarted = true;
  roundWon = false;
  elapsedSec = 0;
  remainingSec = durationSec;
  const dollarHint = getDollarHintForItem(item);
  feedbackText = `Round ${roundNumber}: Hint at 25s, next round at ${durationSec}s.`;

  sendEInkRoundUpdate(roundNumber, item.category);
  renderState();
  broadcastState();

  if (rulesConfirmed && guessInputEl && !guessInputEl.disabled) {
    guessInputEl.focus();
  }

  tickInterval = setInterval(() => {
    if (!roundStarted || roundClosed || gameOver) return;

    elapsedSec += 1;
    remainingSec = Math.max(0, durationSec - elapsedSec);

    if (elapsedSec === HINT_AT_ELAPSED_SEC && !hintVisible) {
      hintVisible = true;
      feedbackText = `Round ${roundNumber}: Hint unlocked — ${dollarHint}! Next round at ${durationSec}s.`;
    }

    if (elapsedSec >= durationSec) {
      handleRoundTimeout(item);
      return;
    }

    renderState();
    broadcastState();
  }, 1000);
}

function tryBeginActiveRound() {
  if (!IS_HOST || gameOver) return;

  if (!rulesConfirmed) {
    feedbackText = "Press OK on the instructions to continue.";
    renderState();
    return;
  }

  if (!hasEnoughPlayers()) {
    clearTimers();
    roundStarted = false;
    feedbackText = `Waiting for at least ${MIN_PLAYERS} players to join (${connectedPlayers}/${MIN_PLAYERS} connected). Host counts as 1.`;
    renderState();
    broadcastState();
    return;
  }

  const activeRound = Math.max(1, roundNumber || 1);
  if (!roundStarted && !roundClosed) {
    roundNumber = activeRound;
    startRoundClock(getItemForRound(roundNumber));
  }
}

function finishGame() {
  if (!IS_HOST) return;
  clearTimers();
  gameOver = true;
  roundClosed = true;
  roundStarted = false;
  remainingSec = 0;
  feedbackText = `${MAX_ROUNDS} rounds complete! Host can click 'Play Again (${MAX_ROUNDS} Rounds)' to start a new game.`;
  renderState();
  broadcastState();
}

function startRound(rNum) {
  if (!IS_HOST) return;
  clearTimers();

  if (rNum > MAX_ROUNDS) {
    finishGame();
    return;
  }

  if (rNum === 1 && usedItemIndices.size === 0) {
    roundItems = {};
  }

  roundNumber = rNum;
  elapsedSec = 0;
  remainingSec = getRoundDurationSec(roundNumber);
  roundClosed = false;
  roundStarted = false;
  roundWon = false;
  gameOver = false;
  hintVisible = false;
  revealVisible = false;
  historyEntries = [];

  const item = getItemForRound(roundNumber);

  if (guessInputEl) {
    guessInputEl.value = "";
  }
  updateSnapPreview();

  if (!rulesConfirmed) {
    feedbackText = `Round ${roundNumber} ready — press OK on the rules to start the clock.`;
    renderState();
    broadcastState();
    return;
  }

  if (!hasEnoughPlayers()) {
    feedbackText = `Waiting for at least ${MIN_PLAYERS} players (${connectedPlayers}/${MIN_PLAYERS} connected) before Round ${roundNumber} starts.`;
    renderState();
    broadcastState();
    return;
  }

  startRoundClock(item);
}

function handleRoundTimeout(item) {
  if (!IS_HOST) return;
  const durationSec = getRoundDurationSec(roundNumber);
  clearTimers();
  roundClosed = true;
  roundStarted = false;
  remainingSec = 0;

  revealLabel = "Time's Up — Item Revealed";
  revealWord = item.name;
  revealVisible = true;
  historyEntries.unshift({
    text: `Time up (${durationSec}s) — Answer was ${item.name} (${item.price}).`,
    className: "timeout"
  });

  if (roundNumber >= MAX_ROUNDS) {
    feedbackText = `Time's up! Item was ${item.name} (${item.price}). Finishing ${MAX_ROUNDS} rounds...`;
    renderState();
    broadcastState();
    nextRoundTimeout = setTimeout(finishGame, 1800);
  } else {
    feedbackText = `Time's up! Item was ${item.name} (${item.price}). Moving to Round ${roundNumber + 1}...`;
    renderState();
    broadcastState();
    nextRoundTimeout = setTimeout(() => {
      startRound(roundNumber + 1);
    }, 1800);
  }
}

function evaluateGuess(who, rawGuess) {
  if (!IS_HOST || !roundStarted || roundClosed || gameOver || !hasEnoughPlayers()) return;

  const digitsOnly = sanitizeDigitsOnly(rawGuess);
  if (!digitsOnly) return;

  const cleanGuess = normalizePriceGuess(digitsOnly);
  const cleanWho = String(who || "Anonymous").trim() || "Anonymous";
  const normalized = cleanGuess.toLowerCase();
  const item = getItemForRound(roundNumber);
  const isMatch = normalized === String(item.price || "").trim().toLowerCase();

  if (isMatch) {
    clearTimers();
    roundClosed = true;
    roundStarted = false;
    roundWon = true;
    solvedCount += 1;

    revealLabel = `Guessed by ${cleanWho}`;
    revealWord = item.name;
    revealVisible = true;

    historyEntries.unshift({
      text: `${cleanWho} guessed "${cleanGuess}" — MATCH!`,
      className: "win"
    });

    sendEInkWinUpdate(roundNumber);

    if (roundNumber >= MAX_ROUNDS) {
      feedbackText = `${cleanWho} guessed ${cleanGuess} (${item.name})! Finishing ${MAX_ROUNDS} rounds...`;
      renderState();
      broadcastState();
      nextRoundTimeout = setTimeout(finishGame, 2200);
    } else {
      feedbackText = `${cleanWho} guessed ${cleanGuess} (${item.name})! Next round starts in 3s...`;
      renderState();
      broadcastState();
      nextRoundTimeout = setTimeout(() => {
        startRound(roundNumber + 1);
      }, 3000);
    }
  } else {
    const durationSec = getRoundDurationSec(roundNumber);
    const dollarHint = getDollarHintForItem(item);
    const hintNote = hintVisible ? ` Hint: ${dollarHint}.` : " Hint at 25s.";
    historyEntries.unshift({
      text: `${cleanWho} guessed "${cleanGuess}" — keep trying`,
      className: ""
    });
    feedbackText = `Round ${roundNumber}: Not "${cleanGuess}".${hintNote} Next round at ${durationSec}s.`;
    renderState();
    broadcastState();
  }
}

function submitGuessFromUi() {
  if (!guessInputEl) return;
  const digitsOnly = sanitizeDigitsOnly(guessInputEl.value);
  if (!digitsOnly || !rulesConfirmed || !roundStarted || !hasEnoughPlayers() || roundClosed || gameOver) {
    return;
  }

  const normalizedGuess = normalizePriceGuess(digitsOnly);
  const who = (playerNameEl && playerNameEl.value.trim()) || "Anonymous";

  if (IS_HOST) {
    evaluateGuess(who, normalizedGuess);
  } else {
    sendRelay({ type: "player_guess", name: who, guess: normalizedGuess });
  }

  guessInputEl.value = "";
  updateSnapPreview();
  guessInputEl.focus();
}

function resetGame() {
  if (!IS_HOST) return;
  solvedCount = 0;
  usedItemIndices.clear();
  roundItems = {};
  startRound(1);
}

if (okRulesBtnEl) {
  okRulesBtnEl.addEventListener("click", () => {
    rulesConfirmed = true;
    if (IS_HOST) {
      tryBeginActiveRound();
    } else {
      renderState();
    }
    if (playerNameEl) {
      playerNameEl.focus();
    } else if (guessInputEl && !guessInputEl.disabled) {
      guessInputEl.focus();
    }
  });
}

if (cameraSelectEl) {
  cameraSelectEl.addEventListener("change", () => {
    selectedCameraDeviceId = cameraSelectEl.value;
    if (activeCameraStream) {
      startExternalCamera();
    } else {
      const chosenLabel = cameraSelectEl.selectedOptions[0]?.textContent || "Camera";
      setCameraStatus(`Ready: ${chosenLabel}`);
    }
  });
}

if (startCameraBtnEl) {
  startCameraBtnEl.addEventListener("click", startExternalCamera);
}

if (stopCameraBtnEl) {
  stopCameraBtnEl.addEventListener("click", () => {
    stopExternalCamera("Camera stopped");
  });
}

if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
  navigator.mediaDevices.addEventListener("devicechange", () => {
    refreshCameraList(true);
  });
}

window.addEventListener("beforeunload", () => {
  stopExternalCamera("Camera stopped");
});

relaySocket.addEventListener("open", () => {
  if (statusEl) {
    statusEl.textContent = IS_HOST
      ? "Relay: Connected (Host Mode — ?host=1)"
      : "Relay: Connected (Player Mode)";
  }
  renderState();

  if (IS_HOST && roundNumber === 0) {
    roundNumber = 1;
    tryBeginActiveRound();
  }
});

relaySocket.addEventListener("close", () => {
  if (statusEl) {
    statusEl.textContent = "Relay: Disconnected";
  }
  renderState();
});

relaySocket.addEventListener("message", (event) => {
  let msg = null;
  try {
    msg = JSON.parse(event.data);
  } catch (_err) {
    return;
  }

  if (msg.type === "player_count" && typeof msg.count === "number") {
    connectedPlayers = msg.count;
    if (IS_HOST) {
      tryBeginActiveRound();
      broadcastState();
    } else {
      renderState();
    }
  } else if (IS_HOST && msg.type === "player_guess") {
    evaluateGuess(msg.name, msg.guess);
  } else if (!IS_HOST && msg.type === "state_sync" && msg.state) {
    applyRemoteState(msg.state);
  }
});

if (IS_HOST && bridgeSocket) {
  bridgeSocket.addEventListener("open", () => {
    renderState();
    broadcastState();
  });

  bridgeSocket.addEventListener("error", () => {
    renderState();
  });
}

if (guessInputEl) {
  guessInputEl.addEventListener("input", handlePriceInput);
  guessInputEl.addEventListener("paste", () => {
    setTimeout(handlePriceInput, 0);
  });
  guessInputEl.addEventListener("blur", handlePriceBlur);
  guessInputEl.addEventListener("keydown", (event) => {
    if (event.key === "Enter") submitGuessFromUi();
  });
}

if (guessBtnEl) {
  guessBtnEl.addEventListener("click", submitGuessFromUi);
}

if (restartBtnEl) {
  restartBtnEl.addEventListener("click", resetGame);
}

async function initGame() {
  await loadGroceryItems();
  await refreshCameraList(true);
  renderState();
}

initGame();