// ===== 상태 =====
const STORAGE_KEY = "nurseInterview.records";
let selectedCategory = "전체";
let currentCase = null;
let timerId = null;
let elapsed = 0;
let answering = false;
let stepIndex = 0;      // 여러 질문이 있는 케이스에서 지금 몇 번째 질문인지
let checkedSoFar = 0;   // 앞 질문들에서 체크한 키워드 수
let answersSoFar = [];  // 앞 질문들에서 쓴 답변
let secondsSoFar = 0;   // 앞 질문들에서 쓴 답변 시간
let deck = [];          // 아직 안 나온 문제 목록 (다 돌면 다시 섞음)
let deckKey = "";       // 덱을 만든 필터 조건
let mock = null;        // 모의면접 진행 상태 { cases, index, results }
const MOCK_SIZE = 5;     // 모의면접 기본 문제 수 (화면에서 3/5/10 선택 가능)
const DAILY_GOAL = 5;    // 하루 연습 목표 문제 수

const $ = (id) => document.getElementById(id);

// 질문이 하나인 케이스도 steps 형태로 맞춰 둔다
CASES.forEach((c) => {
  if (!c.steps) c.steps = [{ question: c.question, answer: c.answer, keywords: c.keywords }];
});
const totalKeywords = (c) => c.steps.reduce((n, s) => n + s.keywords.length, 0);

// ===== 기록 저장 (브라우저 localStorage) =====
function loadRecords() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || [];
  } catch {
    return [];
  }
}

function saveRecord(record) {
  const records = loadRecords();
  records.push(record);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
}

// 케이스별 가장 최근 평가
function latestRatings() {
  const map = {};
  for (const r of loadRecords()) map[r.caseId] = r.rating;
  return map;
}

// ===== 분야 필터 =====
function renderChips() {
  const box = $("category-chips");
  box.innerHTML = "";
  ["전체", ...CATEGORIES].forEach((cat) => {
    const btn = document.createElement("button");
    btn.className = "chip" + (cat === selectedCategory ? " active" : "");
    const n = cat === "전체" ? CASES.length : CASES.filter((c) => c.category === cat).length;
    btn.textContent = cat;
    const count = document.createElement("span");
    count.className = "chip-count";
    count.textContent = n;
    btn.appendChild(count);
    btn.setAttribute("aria-pressed", cat === selectedCategory);
    btn.onclick = () => {
      selectedCategory = cat;
      renderChips();
      nextCase();
    };
    box.appendChild(btn);
  });
}

function candidateCases() {
  let list = CASES;
  if (selectedCategory !== "전체") list = list.filter((c) => c.category === selectedCategory);
  if ($("review-only").checked) {
    const ratings = latestRatings();
    list = list.filter((c) => ratings[c.id] === "again");
  }
  if ($("star-only").checked) {
    const stars = loadStars();
    list = list.filter((c) => stars.includes(c.id));
  }
  return list;
}

// 선택한 분야에서 몇 문제를 연습했는지 표시
function renderProgress() {
  const inCat = selectedCategory === "전체" ? CASES : CASES.filter((c) => c.category === selectedCategory);
  const ratings = latestRatings();
  const done = inCat.filter((c) => ratings[c.id]).length;
  const again = inCat.filter((c) => ratings[c.id] === "again").length;
  $("progress-text").textContent =
    `${selectedCategory} ${inCat.length}문제 중 ${done}문제 연습` + (again ? ` · 다시 볼 문제 ${again}개` : "");
  const { today, streak } = studyStats();
  // 하루 목표(DAILY_GOAL문제)를 채우면 ✅ 표시
  const goal = today >= DAILY_GOAL ? " ✅ 오늘 목표 달성!" : "";
  $("streak").textContent = `오늘 ${today}/${DAILY_GOAL}문제` + goal + (streak > 0 ? ` · 🔥 ${streak}일 연속` : "");
  $("streak").classList.toggle("done", today >= DAILY_GOAL);
}

// 날짜를 "2026-12-13" 같은 내 컴퓨터 기준 날짜 문자열로
function dayKey(date) {
  const d = new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// 오늘 푼 문제 수와 연속 학습일(오늘 안 했으면 어제까지 이어진 날 수)
function studyStats() {
  const days = new Set(loadRecords().map((r) => dayKey(r.date)));
  const todayKey = dayKey(Date.now());
  const today = loadRecords().filter((r) => dayKey(r.date) === todayKey).length;
  let streak = 0;
  const cursor = new Date();
  if (!days.has(todayKey)) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return { today, streak };
  $("progress-fill").style.width = inCat.length ? (done / inCat.length) * 100 + "%" : "0";
}

// ===== 문제 출제 =====
function nextCase() {
  if (mock) endMock();
  $("mock-result").classList.add("hidden");
  $("next-btn").classList.remove("hidden");
  const list = candidateCases();
  stopTimer();
  stopMic();
  renderProgress();

  if (list.length === 0) {
    $("case-card").classList.add("hidden");
    $("empty-message").classList.remove("hidden");
    return;
  }
  $("case-card").classList.remove("hidden");
  $("empty-message").classList.add("hidden");

  currentCase = drawFromDeck(list);
  showCase(currentCase);
}

// 조건에 맞는 문제를 섞어 한 바퀴 다 나올 때까지 겹치지 않게 출제
function drawFromDeck(list) {
  const key = selectedCategory + "|" + $("review-only").checked + "|" + $("star-only").checked + "|" + list.map((c) => c.id).join(",");
  if (key !== deckKey) {
    deckKey = key;
    deck = [];
  }
  if (deck.length === 0) {
    deck = shuffle(list.map((c) => c.id));
    // 새 바퀴의 첫 문제가 방금 본 문제와 같으면 뒤로 보냄
    if (currentCase && deck.length > 1 && deck[0] === currentCase.id) deck.push(deck.shift());
  }
  const id = deck.shift();
  return list.find((c) => c.id === id);
}

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function showCase(c) {
  $("case-category").textContent = c.category;
  $("case-tag").textContent = c.tag || "";
  $("case-title").textContent = c.title;
  $("case-patient").textContent = c.patient;
  $("case-situation").textContent = c.situation;
  updateStarButton();
  stepIndex = 0;
  checkedSoFar = 0;
  answersSoFar = [];
  secondsSoFar = 0;
  showStep();
}

// 현재 질문(step)을 보여주고 답변 칸·타이머를 초기화
function showStep() {
  const c = currentCase;
  const step = c.steps[stepIndex];
  $("step-label").textContent = c.steps.length > 1 ? `질문 ${stepIndex + 1} / ${c.steps.length}` : "";
  $("case-question").textContent = step.question;
  $("hint-box").classList.add("hidden");
  $("hint-btn").setAttribute("aria-expanded", "false");

  $("answer").value = "";
  $("answer").disabled = true;
  $("start-btn").disabled = false;
  $("start-btn").textContent = "답변 시작";
  $("mic-btn").disabled = true;
  $("reveal-btn").disabled = true;
  $("review").classList.add("hidden");
  answering = false;
  elapsed = 0;
  updateTimerDisplay();
}

// ===== 타이머 =====
function timeLimit() {
  return Number($("time-limit").value);
}

function formatTime(sec) {
  const s = Math.abs(sec);
  const m = String(Math.floor(s / 60)).padStart(2, "0");
  const r = String(s % 60).padStart(2, "0");
  return (sec < 0 ? "-" : "") + m + ":" + r;
}

function updateTimerDisplay() {
  const limit = timeLimit();
  const el = $("timer");
  el.classList.remove("warning", "over");
  if (limit === 0) {
    el.textContent = formatTime(elapsed); // 제한 없음: 경과 시간
    return;
  }
  const left = limit - elapsed;
  el.textContent = formatTime(left);
  if (left < 0) el.classList.add("over");
  else if (left <= 10) el.classList.add("warning");
}

function startAnswer() {
  answering = true;
  elapsed = 0;
  updateTimerDisplay();
  $("answer").disabled = false;
  $("answer").focus();
  $("start-btn").disabled = true;
  $("start-btn").textContent = "답변 중…";
  $("mic-btn").disabled = !SpeechRecognition;
  $("reveal-btn").disabled = false;
  timerId = setInterval(() => {
    elapsed++;
    updateTimerDisplay(); // 시간이 지나도 멈추지 않고 초과 시간을 빨간색으로 표시
  }, 1000);
}

function stopTimer() {
  clearInterval(timerId);
  timerId = null;
}

// ===== 모범답안 보기 & 자가 체크 =====
function reveal() {
  if (!answering) return;
  stopTimer();
  stopMic();
  answering = false;
  $("answer").disabled = true;
  $("mic-btn").disabled = true;
  $("reveal-btn").disabled = true;

  const step = currentCase.steps[stepIndex];
  const isLast = stepIndex === currentCase.steps.length - 1;

  const mine = $("answer").value.trim();
  $("my-answer").textContent = mine || "(입력한 답변이 없어요. 말로만 연습했다면 떠올린 내용과 비교해 보세요.)";
  $("my-answer").classList.toggle("empty", !mine);

  const kw = $("keywords");
  kw.innerHTML = "";
  let autoCount = 0;
  step.keywords.forEach((k, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<label><input type="checkbox" data-index="${i}"><span></span></label>`;
    li.querySelector("span").textContent = k;
    // 답변에 키워드의 핵심 단어가 모두 들어 있으면 미리 체크 (직접 확인·수정 가능)
    if (keywordInAnswer(k, mine)) {
      li.querySelector("input").checked = true;
      li.classList.add("auto");
      autoCount++;
    }
    kw.appendChild(li);
  });
  $("auto-hint").textContent = autoCount
    ? `답변에서 찾은 키워드 ${autoCount}개를 미리 체크했어요. 맞는지 확인하고 고쳐 주세요.`
    : "";

  // 모범답안: 문장이면 문단으로, 배열이면 순서 목록으로
  const box = $("model-answer");
  box.innerHTML = "";
  if (Array.isArray(step.answer)) {
    const ol = document.createElement("ol");
    step.answer.forEach((line) => {
      const li = document.createElement("li");
      li.textContent = line;
      ol.appendChild(li);
    });
    box.appendChild(ol);
  } else {
    box.textContent = step.answer;
  }

  // 꼬리질문과 스스로 평가는 마지막 질문에서만
  const fu = $("followups");
  fu.innerHTML = "";
  (currentCase.followUps || []).forEach((q) => {
    const li = document.createElement("li");
    li.textContent = q;
    fu.appendChild(li);
  });
  $("followup-section").classList.toggle("hidden", !isLast || fu.children.length === 0);
  $("rating-section").classList.toggle("hidden", !isLast);
  $("next-step-row").classList.toggle("hidden", isLast);

  $("review").classList.remove("hidden");
  $("review").scrollIntoView({ behavior: "smooth", block: "start" });
}

// 키워드를 단어로 나눠, 두 글자 이상인 단어가 모두 답변에 있으면 "찾음"
// 예) "혈당 측정" → 답변에 "혈당"과 "측정"이 모두 있으면 체크
function keywordInAnswer(keyword, answer) {
  if (!answer) return false;
  const text = answer.replace(/\s+/g, "");
  const words = keyword
    .replace(/\(.*?\)/g, " ") // 괄호 속 보충 설명은 제외
    .split(/[\s·,/]+/)
    .map((w) => w.replace(/[^가-힣A-Za-z0-9₂%~]/g, ""))
    .filter((w) => w.length >= 2);
  return words.length > 0 && words.every((w) => text.includes(w));
}

// 현재 질문의 체크 수·답변을 모아 두기
function collectStep() {
  checkedSoFar += $("keywords").querySelectorAll("input:checked").length;
  secondsSoFar += elapsed;
  const text = $("answer").value.trim();
  answersSoFar.push(currentCase.steps.length > 1 ? `[질문 ${stepIndex + 1}] ${text || "(답변 없음)"}` : text);
}

function nextStep() {
  collectStep();
  stepIndex++;
  showStep();
  $("case-card").scrollIntoView({ behavior: "smooth", block: "start" });
}

function rate(rating) {
  collectStep();
  saveRecord({
    caseId: currentCase.id,
    date: new Date().toISOString(),
    rating,
    seconds: secondsSoFar, // 여러 질문이면 모든 질문의 답변 시간 합
    limit: timeLimit() * currentCase.steps.length,
    checked: checkedSoFar,
    total: totalKeywords(currentCase),
    answer: answersSoFar.join("\n")
  });
  if (mock) {
    mock.results.push({ c: currentCase, rating, seconds: secondsSoFar, checked: checkedSoFar, total: totalKeywords(currentCase) });
    mock.index++;
    if (mock.index < mock.cases.length) showMockCase();
    else finishMock();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }
  nextCase();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ===== 기록 화면 =====
// ---------- 모의면접 모드 ----------
// 지금 고른 분야(와 "다시 볼 문제만")에서 겹치지 않게 최대 5문제를 뽑아 연달아 출제
function startMock() {
  const list = candidateCases();
  if (list.length === 0) return;
  mock = { cases: shuffle([...list]).slice(0, Number($("mock-size").value) || MOCK_SIZE), index: 0, results: [] };
  $("mock-result").classList.add("hidden");
  $("mock-btn").classList.add("hidden");
  $("mock-size").classList.add("hidden");
  $("mock-stop").classList.remove("hidden");
  $("next-btn").classList.add("hidden");
  $("empty-message").classList.add("hidden");
  showMockCase();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function showMockCase() {
  stopTimer();
  stopMic();
  renderProgress();
  currentCase = mock.cases[mock.index];
  $("mock-status").textContent = `모의면접 ${mock.index + 1} / ${mock.cases.length}`;
  $("case-card").classList.remove("hidden");
  showCase(currentCase);
}

// 모의면접 화면 상태를 원래대로 (기록은 이미 저장됨)
function endMock() {
  mock = null;
  stopTimer();
  stopMic();
  $("mock-status").textContent = "";
  $("mock-btn").classList.remove("hidden");
  $("mock-size").classList.remove("hidden");
  $("mock-stop").classList.add("hidden");
  $("next-btn").classList.remove("hidden");
}

// 다 풀면 결과 요약: 총 시간, 키워드 비율, 문제별 평가
function finishMock() {
  const results = mock.results;
  endMock();
  renderProgress();
  $("case-card").classList.add("hidden");
  $("next-btn").classList.add("hidden");
  const totalSec = results.reduce((n, r) => n + r.seconds, 0);
  const checked = results.reduce((n, r) => n + r.checked, 0);
  const total = results.reduce((n, r) => n + r.total, 0);
  const box = $("mock-result");
  box.innerHTML = "";
  const h = document.createElement("h2");
  h.textContent = "🎯 모의면접 결과";
  const sum = document.createElement("p");
  sum.className = "mock-summary";
  sum.textContent = `${results.length}문제 · 총 ${formatTime(totalSec)} · 핵심 키워드 ${checked}/${total}개 (${total ? Math.round((checked / total) * 100) : 0}%)`;
  const ul = document.createElement("ul");
  ul.className = "mock-list";
  results.forEach((r) => {
    const li = document.createElement("li");
    li.textContent = `${RATING_EMOJI[r.rating]} ${r.c.title} · ${formatTime(r.seconds)} · 키워드 ${r.checked}/${r.total}`;
    ul.appendChild(li);
  });
  const again = results.filter((r) => r.rating === "again").length;
  const tip = document.createElement("p");
  tip.className = "mock-tip";
  tip.textContent = again
    ? `🔁 다시 볼 문제 ${again}개는 "다시 볼 문제만"에서 복습할 수 있어요.`
    : "모든 문제를 잘 마쳤어요. 다른 분야로도 도전해 보세요!";
  const actions = document.createElement("div");
  actions.className = "mock-actions";
  const retry = document.createElement("button");
  retry.className = "btn primary";
  retry.textContent = "한 번 더 모의면접";
  retry.onclick = startMock;
  const close = document.createElement("button");
  close.className = "btn";
  close.textContent = "일반 연습으로";
  close.onclick = nextCase;
  actions.append(retry, close);
  box.append(h, sum, ul, tip, actions);
  box.classList.remove("hidden");
}

const RATING_LABEL = { good: "😊 잘했어요", ok: "🙂 보통", again: "🔁 다시 볼래요" };

function renderHistory() {
  const records = loadRecords();
  const byId = Object.fromEntries(CASES.map((c) => [c.id, c]));

  // 분야별 통계
  const body = $("stats-body");
  body.innerHTML = "";
  CATEGORIES.forEach((cat) => {
    const rs = records.filter((r) => byId[r.caseId]?.category === cat);
    const count = (k) => rs.filter((r) => r.rating === k).length;
    const tr = document.createElement("tr");
    tr.innerHTML = `<td></td><td>${rs.length}</td><td>${count("good")}</td><td>${count("ok")}</td><td>${count("again")}</td>`;
    tr.firstChild.textContent = cat;
    body.appendChild(tr);
  });

  // 최근 기록 (최신순 30개)
  const list = $("history-list");
  list.innerHTML = "";
  if (records.length === 0) {
    list.innerHTML = `<li class="empty">아직 연습 기록이 없어요.</li>`;
    return;
  }
  records.slice(-30).reverse().forEach((r) => {
    const c = byId[r.caseId];
    const li = document.createElement("li");
    const d = new Date(r.date);
    const when = `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
    const over = r.limit > 0 && r.seconds > r.limit ? " (시간 초과)" : "";
    li.innerHTML = `
      <div><strong></strong> · ${RATING_LABEL[r.rating] || ""}</div>
      <div class="meta">${when} · 답변 ${formatTime(r.seconds)}${over} · 키워드 ${r.checked}/${r.total}</div>
      <details><summary>내 답변 보기</summary><p></p></details>`;
    li.querySelector("strong").textContent = c ? `[${c.category}] ${c.title}` : r.caseId;
    li.querySelector("details p").textContent = r.answer || "(입력한 답변 없음)";
    list.appendChild(li);
  });
}

// ===== 말로 답하기 (브라우저 음성 인식) =====
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let listening = false;

function setupMic() {
  if (!SpeechRecognition) {
    $("mic-btn").title = "이 브라우저는 음성 인식을 지원하지 않아요. Chrome이나 Edge를 사용해 주세요.";
    return;
  }
  recognition = new SpeechRecognition();
  recognition.lang = "ko-KR";
  recognition.continuous = true;
  recognition.interimResults = true;

  let baseText = "";
  recognition.onstart = () => {
    baseText = $("answer").value;
    if (baseText && !baseText.endsWith(" ")) baseText += " ";
  };
  recognition.onresult = (event) => {
    let finalText = "";
    let interim = "";
    for (let i = 0; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) finalText += t;
      else interim += t;
    }
    $("answer").value = baseText + finalText + interim;
  };
  recognition.onerror = (event) => {
    if (event.error === "not-allowed" || event.error === "service-not-allowed") {
      $("mic-status").textContent = "마이크 권한이 필요해요. 주소창 왼쪽 아이콘에서 허용해 주세요.";
    } else if (event.error !== "no-speech" && event.error !== "aborted") {
      $("mic-status").textContent = "음성 인식 오류: " + event.error;
    }
  };
  recognition.onend = () => {
    // 말이 잠시 끊겨 자동 종료되면, 답변 중일 때는 다시 듣기
    if (listening && answering) {
      try { recognition.start(); } catch {}
      return;
    }
    listening = false;
    updateMicButton();
  };
}

function toggleMic() {
  if (!recognition) return;
  if (listening) {
    stopMic();
  } else {
    $("mic-status").textContent = "";
    listening = true;
    try { recognition.start(); } catch {}
    updateMicButton();
  }
}

function stopMic() {
  if (!recognition || !listening) return;
  listening = false;
  recognition.stop();
  updateMicButton();
}

function updateMicButton() {
  const btn = $("mic-btn");
  btn.classList.toggle("recording", listening);
  btn.textContent = listening ? "⏹ 말하기 멈추기" : "🎤 말로 답하기";
  // 듣는 중에 직접 타이핑하면 인식 결과가 덮어쓰므로, 듣는 동안은 읽기 전용
  $("answer").readOnly = listening;
  $("mic-status").textContent = listening ? "듣는 중…" : $("mic-status").textContent.replace("듣는 중…", "");
}

// ===== 문제 목록 화면 =====
const RATING_EMOJI = { good: "😊", ok: "🙂", again: "🔁" };

function renderList() {
  const ratings = latestRatings();
  const stars = loadStars();
  const box = $("case-list");
  box.innerHTML = "";
  // 검색어: 제목·태그·환자·상황·질문에서 찾기 (띄어쓰기 무시)
  const q = $("case-search").value.replace(/\s+/g, "").toLowerCase();
  const matches = (c) =>
    !q ||
    [c.title, c.tag, c.patient, c.situation, ...c.steps.map((s) => s.question)]
      .join(" ")
      .replace(/\s+/g, "")
      .toLowerCase()
      .includes(q);
  let shown = 0;
  CATEGORIES.forEach((cat) => {
    const cases = CASES.filter((c) => c.category === cat && matches(c));
    if (cases.length === 0) return;
    shown += cases.length;
    const card = document.createElement("div");
    card.className = "card";
    const h2 = document.createElement("h2");
    h2.textContent = `${cat} (${cases.length})`;
    // 분야별 진행: 연습한 문제 수 막대 + 🔁 개수 (검색 중이면 검색된 문제 기준)
    const done = cases.filter((c) => ratings[c.id]).length;
    const again = cases.filter((c) => ratings[c.id] === "again").length;
    const meta = document.createElement("span");
    meta.className = "list-meta";
    meta.textContent = `연습 ${done}/${cases.length}` + (again ? ` · 🔁 ${again}` : "");
    h2.appendChild(meta);
    card.appendChild(h2);
    const bar = document.createElement("div");
    bar.className = "list-bar";
    bar.innerHTML = "<div></div>";
    bar.firstChild.style.width = `${Math.round((done / cases.length) * 100)}%`;
    card.appendChild(bar);
    const ul = document.createElement("ul");
    ul.className = "case-list";
    cases.forEach((c) => {
      const li = document.createElement("li");
      const btn = document.createElement("button");
      btn.className = "case-item";
      btn.innerHTML = `<span class="status"></span><span class="name"></span><span class="tag"></span>`;
      btn.querySelector(".status").textContent = RATING_EMOJI[ratings[c.id]] || "·";
      btn.querySelector(".name").textContent = (stars.includes(c.id) ? "⭐ " : "") + c.title;
      btn.querySelector(".tag").textContent = c.tag || "";
      btn.onclick = () => practiceCase(c.id);
      li.appendChild(btn);
      ul.appendChild(li);
    });
    card.appendChild(ul);
    box.appendChild(card);
  });
  if (shown === 0) {
    const empty = document.createElement("div");
    empty.className = "card empty";
    empty.textContent = "검색 결과가 없어요. 다른 단어로 찾아보세요.";
    box.appendChild(empty);
  }
}

// 목록에서 고른 문제를 연습 화면에 띄우기
function practiceCase(id) {
  if (mock) endMock();
  $("mock-result").classList.add("hidden");
  stopTimer();
  stopMic();
  currentCase = CASES.find((c) => c.id === id);
  showView("practice");
  $("case-card").classList.remove("hidden");
  $("empty-message").classList.add("hidden");
  showCase(currentCase);
  window.scrollTo({ top: 0 });
}

// ===== 탭 전환 =====
function showView(view) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  $("view-practice").classList.toggle("hidden", view !== "practice");
  $("view-list").classList.toggle("hidden", view !== "list");
  $("view-history").classList.toggle("hidden", view !== "history");
  if (view === "list") renderList();
  if (view === "history") renderHistory();
  if (view === "practice") renderProgress();
}

// ===== 시작 =====
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => showView(t.dataset.view)));
$("start-btn").onclick = startAnswer;
$("reveal-btn").onclick = reveal;
$("next-btn").onclick = nextCase;
$("mock-btn").onclick = startMock;

// ---------- 다크 모드 ----------
// 버튼을 누를 때마다 밝은 화면 ↔ 어두운 화면, 선택은 이 브라우저에 저장
function updateThemeButton() {
  const dark = document.documentElement.classList.contains("dark");
  $("theme-btn").textContent = dark ? "☀️" : "🌙";
  $("theme-btn").setAttribute("aria-label", dark ? "밝은 화면으로 바꾸기" : "어두운 화면으로 바꾸기");
}
$("theme-btn").onclick = () => {
  const dark = document.documentElement.classList.toggle("dark");
  localStorage.setItem("nurseInterview.theme", dark ? "dark" : "light");
  updateThemeButton();
};
updateThemeButton();

// ---------- 글자 크기 ----------
// "가" 버튼을 누를 때마다 보통 → 크게 → 아주 크게 → 보통 (화면 전체가 rem 단위라 함께 커짐)
const FONT_SIZES = [
  { size: "100%", label: "보통" },
  { size: "112.5%", label: "크게" },
  { size: "125%", label: "아주 크게" }
];
let fontLevel = +localStorage.getItem("nurseInterview.fontSize") || 0;
if (!FONT_SIZES[fontLevel]) fontLevel = 0;
function applyFontSize() {
  const f = FONT_SIZES[fontLevel];
  document.documentElement.style.fontSize = f.size;
  $("font-btn").setAttribute("aria-label", `글자 크기: ${f.label} (누르면 바뀜)`);
  $("font-btn").title = `글자 크기: ${f.label}`;
  $("font-btn").dataset.level = fontLevel;
}
$("font-btn").onclick = () => {
  fontLevel = (fontLevel + 1) % FONT_SIZES.length;
  localStorage.setItem("nurseInterview.fontSize", fontLevel);
  applyFontSize();
};
applyFontSize();

$("mock-stop").onclick = nextCase;
$("next-step-btn").onclick = nextStep;
$("case-search").oninput = renderList;
$("mic-btn").onclick = toggleMic;
$("review-only").onchange = nextCase;
$("star-only").onchange = nextCase;
$("time-limit").onchange = () => { if (!answering) elapsed = 0; updateTimerDisplay(); };
document.querySelectorAll(".rate").forEach((b) => (b.onclick = () => rate(b.dataset.rating)));
// 답변 중 Ctrl+Enter(맥은 Cmd+Enter)로 모범답안 보기
document.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && answering) {
    e.preventDefault();
    reveal();
  }
});
// ---------- 복습 노트 저장 ----------
// 케이스별 가장 최근 평가가 🔁인 문제를 모아, 상황·질문·내 답변·모범답안·키워드를 글로 정리
function buildReviewNote() {
  const latest = {};
  for (const r of loadRecords()) latest[r.caseId] = r; // 뒤의 기록이 가장 최근
  const items = CASES.filter((c) => latest[c.id] && latest[c.id].rating === "again");
  if (items.length === 0) return null;
  const lines = [`간호 면접 복습 노트 (${dayKey(Date.now())}) · ${items.length}문제`, ""];
  items.forEach((c, n) => {
    const r = latest[c.id];
    lines.push(`■ ${n + 1}. [${c.category}] ${c.title}`);
    lines.push(`환자: ${c.patient}`);
    lines.push(`상황: ${c.situation}`);
    lines.push("");
    c.steps.forEach((s, i) => {
      lines.push(c.steps.length > 1 ? `Q${i + 1}. ${s.question}` : `Q. ${s.question}`);
      lines.push("모범답안:");
      if (Array.isArray(s.answer)) s.answer.forEach((a, k) => lines.push(`  ${k + 1}) ${a}`));
      else lines.push(`  ${s.answer}`);
      lines.push(`핵심 키워드: ${s.keywords.join(", ")}`);
      lines.push("");
    });
    lines.push("내 답변(" + r.date.slice(0, 10) + "):");
    lines.push(r.answer && r.answer.trim() ? r.answer : "(입력한 답변 없음)");
    if (c.followUps && c.followUps.length) lines.push("꼬리질문: " + c.followUps.join(" / "));
    lines.push("", "----------------------------------------", "");
  });
  return lines.join("\n");
}

$("note-btn").onclick = () => {
  const text = buildReviewNote();
  if (!text) {
    $("note-hint").textContent = "🔁 다시 볼 문제가 없어요. 연습할 때 '다시 볼래요'로 평가한 문제가 여기에 모여요.";
    return;
  }
  // 파일로 내려받기 (서버 없이 브라우저에서 바로 만듦)
  const blob = new Blob(["\ufeff" + text], { type: "text/plain;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `간호면접_복습노트_${dayKey(Date.now())}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $("note-hint").textContent = "복습 노트를 저장했어요. 다운로드 폴더를 확인해 보세요.";
};

$("clear-btn").onclick = () => {
  if (confirm("모든 연습 기록을 지울까요? 되돌릴 수 없어요.")) {
    localStorage.removeItem(STORAGE_KEY);
    renderHistory();
  }
};

setupMic();
renderChips();
nextCase();

// ---------- 맨 위로 버튼 ----------
// 화면을 600px 넘게 내리면 오른쪽 아래에 나타나고, 누르면 맨 위로 부드럽게 이동
window.addEventListener("scroll", () => {
  $("to-top").classList.toggle("hidden", window.scrollY < 600);
}, { passive: true });
$("to-top").onclick = () => window.scrollTo({ top: 0, behavior: "smooth" });

// ---------- 즐겨찾기 (⭐) ----------
// 다시 보고 싶은 케이스를 별표로 저장 (localStorage에 id 목록)
function starKey() { return "nurseInterview.stars"; }  // 함수로 둬서 파일 앞부분에서 불러도 안전
function loadStars() {
  try { return JSON.parse(localStorage.getItem(starKey())) || []; } catch { return []; }
}
function updateStarButton() {
  const on = !!currentCase && loadStars().includes(currentCase.id);
  $("star-btn").textContent = on ? "⭐" : "☆";
  $("star-btn").setAttribute("aria-pressed", on);
  $("star-btn").title = on ? "즐겨찾기 해제" : "즐겨찾기";
}
$("star-btn").onclick = () => {
  if (!currentCase) return;
  const stars = loadStars();
  const i = stars.indexOf(currentCase.id);
  if (i >= 0) stars.splice(i, 1); else stars.push(currentCase.id);
  localStorage.setItem(starKey(), JSON.stringify(stars));
  updateStarButton();
};

// ---------- 학습 기록 백업·불러오기 ----------
// 기록은 브라우저마다 따로 저장되므로, 파일로 옮겨 휴대폰↔PC에서 이어서 공부할 수 있게 함
$("backup-btn").onclick = () => {
  const data = { app: "nurseInterview", version: 1, exportedAt: new Date().toISOString(),
                 records: loadRecords(), stars: loadStars() };
  const blob = new Blob([JSON.stringify(data)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `간호면접_기록백업_${dayKey(Date.now())}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $("note-hint").textContent = `기록 ${data.records.length}건과 즐겨찾기 ${data.stars.length}개를 백업 파일로 저장했어요.`;
};

$("restore-btn").onclick = () => $("restore-file").click();
$("restore-file").onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = ""; // 같은 파일을 다시 골라도 동작하도록
  if (!file) return;
  $("note-hint").textContent = importBackup(await file.text());
};

// 백업 글(JSON)을 읽어 지금 기록에 합침. 같은 기록(시각·케이스가 같음)은 한 번만 넣음
function importBackup(text) {
  let data;
  try { data = JSON.parse(text); } catch { return "⚠️ 백업 파일을 읽을 수 없어요. 이 사이트에서 저장한 .json 파일인지 확인해 주세요."; }
  if (!data || data.app !== "nurseInterview" || !Array.isArray(data.records)) {
    return "⚠️ 이 사이트의 백업 파일이 아니에요.";
  }
  const ids = new Set(CASES.map((c) => c.id));
  const valid = data.records.filter((r) => r && ids.has(r.caseId) && typeof r.date === "string" && ["good", "ok", "again"].includes(r.rating));
  const records = loadRecords();
  const seen = new Set(records.map((r) => r.date + "|" + r.caseId));
  let added = 0;
  valid.forEach((r) => {
    const k = r.date + "|" + r.caseId;
    if (!seen.has(k)) { seen.add(k); records.push(r); added++; }
  });
  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)); // 시간순 유지(최근 평가 판단용)
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
  const stars = loadStars();
  let starAdded = 0;
  (Array.isArray(data.stars) ? data.stars : []).forEach((id) => {
    if (ids.has(id) && !stars.includes(id)) { stars.push(id); starAdded++; }
  });
  localStorage.setItem(starKey(), JSON.stringify(stars));
  renderHistory();
  renderProgress();
  return `✅ 기록 ${added}건과 즐겨찾기 ${starAdded}개를 불러왔어요. (이미 있던 기록은 건너뜀)`;
}

// ---------- 💡 답변 구조 힌트 ----------
// 모범답안을 보기 전에, 분야별로 "어떤 순서로 말하면 좋은지" 틀만 보여 줌 (정답 내용은 숨김)
const ANSWER_HINTS = {
  "임상실무": ["① 환자 안전 확보·즉시 할 일", "② 상태 사정(활력징후·증상)", "③ 처방·지침에 따른 중재", "④ 담당의·상급자 보고", "⑤ 재평가·기록, 재발 방지"],
  "환자·보호자": ["① 감정 공감·경청", "② 불만·요구의 원인 파악", "③ 이유 설명과 가능한 대안 제시", "④ 필요하면 담당의·관련 부서 연결, 보고", "⑤ 기록·이후 관계 회복"],
  "우선순위": ["① 기도·호흡·순환(ABC) 문제 먼저", "② 생명을 위협하는 급성 변화", "③ 통증·불편 같은 실제 문제", "④ 시간이 정해진 투약·처치", "⑤ 행정·문의는 마지막, 동료 도움 요청", "※ 순서마다 '왜'를 한 문장씩"],
};
// 임상사례는 질문 단계(진단 → 이유 → 중재)마다 힌트가 다름
const CASE_STEP_HINTS = [
  ["간호진단 형식: \"~와 관련된 ~\" (원인 + 문제)", "가장 생명과 직결된 문제를 먼저 고르기"],
  ["주관적 자료(환자가 한 말) + 객관적 자료(수치·관찰)", "자료가 왜 그 진단을 뒷받침하는지 연결"],
  ["관찰(사정) → 처치(처방에 따라) → 교육 순서", "각 중재의 목적을 짧게 덧붙이기", "악화 시 보고 기준 말하기"],
];
function currentHint() {
  const c = currentCase;
  if (!c) return [];
  if (c.category === "임상사례") return CASE_STEP_HINTS[stepIndex] || CASE_STEP_HINTS[CASE_STEP_HINTS.length - 1];
  return ANSWER_HINTS[c.category] || [];
}
$("hint-btn").onclick = () => {
  const box = $("hint-box");
  const open = box.classList.contains("hidden");
  if (open) {
    box.innerHTML = "";
    const ul = document.createElement("ul");
    currentHint().forEach((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      ul.appendChild(li);
    });
    box.appendChild(ul);
  }
  box.classList.toggle("hidden", !open);
  $("hint-btn").setAttribute("aria-expanded", String(open));
};

// ---------- 모의면접 문제 수 선택 (3/5/10, 마지막 선택 기억) ----------
(() => {
  const saved = localStorage.getItem("nurseInterview.mockSize");
  if (["3", "5", "10"].includes(saved)) $("mock-size").value = saved;
  $("mock-size").onchange = () => localStorage.setItem("nurseInterview.mockSize", $("mock-size").value);
})();
