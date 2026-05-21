/* German Flashcards — study logic, swipe gestures, speech. */

const STORE_KEY = "germanFlashcardsProgress.v1";

// progress[id] = { status: 'new'|'unknown'|'learning'|'mastered', remaining: n }
let progress = loadProgress();

let currentSet = null;   // category name, or "__ALL__"
let queue = [];          // ordered list of card ids to study
let activeCard = null;   // current card object
let lastShownId = null;

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}
function saveProgress() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(progress)); } catch {}
}
function stateOf(id) {
  return progress[id] || { status: "new", remaining: 0 };
}

/* ---------- Speech ---------- */
function speak(text, lang) {
  if (!("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang;
    u.rate = 0.95;
    // Prefer a matching-language voice if available.
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find(v => v.lang && v.lang.toLowerCase().startsWith(lang.slice(0, 2)));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
  } catch {}
}
// Strip the leading article so the English prompt reads naturally.
function speakEnglish(card) {
  const text = card.en.replace(/\s*\(.*?\)\s*/g, "").trim();
  speak(text, "en-US");
}
function speakGerman(card) {
  speak(card.de, "de-DE");
}

/* ---------- Set / queue building ---------- */
function cardsInSet(setName) {
  if (setName === "__ALL__") return DECK;
  return DECK.filter(c => c.category === setName);
}

// Priority: unknown (rejected) first, then new, then learning. Mastered excluded.
function buildQueue(setName) {
  const cards = cardsInSet(setName);
  const prio = { unknown: 0, new: 1, learning: 2 };
  const pending = cards
    .map(c => ({ c, st: stateOf(c.id) }))
    .filter(x => x.st.status !== "mastered")
    .sort((a, b) => prio[a.st.status] - prio[b.st.status]);
  return pending.map(x => x.c.id);
}

function setStats(setName) {
  const cards = cardsInSet(setName);
  let mastered = 0, learning = 0, unknown = 0;
  cards.forEach(c => {
    const s = stateOf(c.id).status;
    if (s === "mastered") mastered++;
    else if (s === "learning") learning++;
    else if (s === "unknown") unknown++;
  });
  return { total: cards.length, mastered, learning, unknown };
}

/* ---------- Rendering ---------- */
const el = id => document.getElementById(id);

function showScreen(name) {
  ["home", "study", "done"].forEach(s => el(s).classList.toggle("hidden", s !== name));
}

function renderHome() {
  const grid = el("categoryGrid");
  grid.innerHTML = "";

  const allBtn = makeTile("All 500 words", setStats("__ALL__"), "__ALL__");
  grid.appendChild(allBtn);

  CATEGORIES.forEach(cat => {
    grid.appendChild(makeTile(cat.name, setStats(cat.name), cat.name));
  });

  const g = setStats("__ALL__");
  el("stats").textContent = `${g.mastered}/${g.total} mastered`;
}

function makeTile(label, st, setName) {
  const tile = document.createElement("button");
  tile.className = "cat-tile";
  const pct = st.total ? Math.round((st.mastered / st.total) * 100) : 0;
  tile.innerHTML = `
    <div class="ct-name">${label}</div>
    <div class="ct-bar"><div class="ct-fill" style="width:${pct}%"></div></div>
    <div class="ct-meta">${st.mastered}/${st.total} mastered${st.unknown ? ` &middot; ${st.unknown} to review` : ""}</div>`;
  tile.addEventListener("click", () => startSet(setName));
  return tile;
}

function startSet(setName) {
  currentSet = setName;
  queue = buildQueue(setName);
  lastShownId = null;
  el("setName").textContent = setName === "__ALL__" ? "All 500 words" : setName;
  if (queue.length === 0) { showDone(); return; }
  showScreen("study");
  nextCard();
}

function nextCard() {
  if (queue.length === 0) { showDone(); return; }

  // Avoid showing the same card twice in a row when alternatives exist.
  let idx = 0;
  if (queue.length > 1 && queue[0] === lastShownId) idx = 1;
  const id = queue.splice(idx, 1)[0];

  activeCard = DECK.find(c => c.id === id);
  lastShownId = id;
  renderCard(activeCard);
}

function renderCard(card) {
  el("cardTag").textContent = currentSet === "__ALL__" ? card.category : "";
  el("translation").textContent = card.de;
  el("english").textContent = card.en;
  resetCardTransform();
  updateProgressLine();
  // Auto-read the English word.
  speakEnglish(card);
}

function updateProgressLine() {
  const st = setStats(currentSet);
  const remaining = st.total - st.mastered;
  el("progressLine").textContent = `${st.mastered} mastered · ${remaining} left in this set`;
}

/* ---------- Grading ---------- */
function grade(known) {
  if (!activeCard) return;
  const id = activeCard.id;
  const st = { ...stateOf(id) };

  if (known) {
    if (st.status === "learning") {
      st.remaining -= 1;
      if (st.remaining <= 0) st.status = "mastered";
    } else {
      // First correct recall: still show it two more times.
      st.status = "learning";
      st.remaining = 2;
    }
  } else {
    // Rejected: keep showing actively until known.
    st.status = "unknown";
    st.remaining = 0;
  }

  progress[id] = st;
  saveProgress();

  // Re-queue unless mastered.
  if (st.status !== "mastered") {
    if (st.status === "unknown") {
      // Bring it back soon, but not immediately.
      const pos = Math.min(2, queue.length);
      queue.splice(pos, 0, id);
    } else {
      // Learning: push toward the back so other cards interleave.
      queue.push(id);
    }
  }

  updateProgressLine();
  nextCard();
}

function showDone() {
  const st = setStats(currentSet);
  el("doneText").textContent =
    `You mastered all ${st.total} words in this set. Nice work!`;
  showScreen("done");
  renderHome();
}

/* ---------- Swipe handling ---------- */
const card = el("card");
let dragging = false, startX = 0, startY = 0, dx = 0, dy = 0;

function resetCardTransform() {
  card.style.transition = "transform .25s ease, opacity .25s ease";
  card.style.transform = "translate(0,0) rotate(0deg)";
  card.style.opacity = "1";
  el("hintLeft").style.opacity = "0";
  el("hintRight").style.opacity = "0";
}

function onDown(e) {
  dragging = true;
  const p = point(e);
  startX = p.x; startY = p.y; dx = 0; dy = 0;
  card.style.transition = "none";
}
function onMove(e) {
  if (!dragging) return;
  const p = point(e);
  dx = p.x - startX;
  dy = p.y - startY;
  const rot = dx / 18;
  card.style.transform = `translate(${dx}px, ${dy}px) rotate(${rot}deg)`;
  el("hintRight").style.opacity = dx > 40 ? Math.min(1, (dx - 40) / 80) : 0;
  el("hintLeft").style.opacity = dx < -40 ? Math.min(1, (-dx - 40) / 80) : 0;
}
function onUp() {
  if (!dragging) return;
  dragging = false;
  const threshold = 110;
  if (dx > threshold) flyOut(true);
  else if (dx < -threshold) flyOut(false);
  else resetCardTransform();
}

function flyOut(known) {
  const toX = known ? window.innerWidth : -window.innerWidth;
  card.style.transition = "transform .3s ease, opacity .3s ease";
  card.style.transform = `translate(${toX}px, ${dy}px) rotate(${known ? 24 : -24}deg)`;
  card.style.opacity = "0";
  setTimeout(() => grade(known), 220);
}

function point(e) {
  if (e.touches && e.touches[0]) return { x: e.touches[0].clientX, y: e.touches[0].clientY };
  if (e.changedTouches && e.changedTouches[0]) return { x: e.changedTouches[0].clientX, y: e.changedTouches[0].clientY };
  return { x: e.clientX, y: e.clientY };
}

card.addEventListener("mousedown", onDown);
window.addEventListener("mousemove", onMove);
window.addEventListener("mouseup", onUp);
card.addEventListener("touchstart", onDown, { passive: true });
card.addEventListener("touchmove", onMove, { passive: true });
card.addEventListener("touchend", onUp);

/* ---------- Buttons / keyboard ---------- */
el("dontKnowBtn").addEventListener("click", () => flyOut(false));
el("knowBtn").addEventListener("click", () => flyOut(true));
el("replayBtn").addEventListener("click", () => activeCard && speakEnglish(activeCard));
el("speakDe").addEventListener("click", e => { e.stopPropagation(); activeCard && speakGerman(activeCard); });
el("backBtn").addEventListener("click", () => { showScreen("home"); renderHome(); });
el("doneBack").addEventListener("click", () => { showScreen("home"); renderHome(); });

el("resetAll").addEventListener("click", () => {
  if (confirm("Reset all progress for every set?")) {
    progress = {};
    saveProgress();
    renderHome();
  }
});

document.addEventListener("keydown", e => {
  if (el("study").classList.contains("hidden")) return;
  if (e.key === "ArrowLeft") flyOut(false);
  else if (e.key === "ArrowRight") flyOut(true);
  else if (e.key === " ") { e.preventDefault(); activeCard && speakEnglish(activeCard); }
});

// Some browsers load voices asynchronously.
if ("speechSynthesis" in window) {
  window.speechSynthesis.onvoiceschanged = () => {};
}

/* ---------- Boot ---------- */
renderHome();
showScreen("home");
