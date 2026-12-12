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
    btn.textContent = cat;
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
  return list;
}

// ===== 문제 출제 =====
function nextCase() {
  const list = candidateCases();
  stopTimer();
  stopMic();

  if (list.length === 0) {
    $("case-card").classList.add("hidden");
    $("empty-message").classList.remove("hidden");
    return;
  }
  $("case-card").classList.remove("hidden");
  $("empty-message").classList.add("hidden");

  // 방금 본 문제는 가능하면 피해서 랜덤 선택
  let pool = list;
  if (currentCase && list.length > 1) pool = list.filter((c) => c.id !== currentCase.id);
  currentCase = pool[Math.floor(Math.random() * pool.length)];
  showCase(currentCase);
}

function showCase(c) {
  $("case-category").textContent = c.category;
  $("case-tag").textContent = c.tag || "";
  $("case-title").textContent = c.title;
  $("case-patient").textContent = c.patient;
  $("case-situation").textContent = c.situation;
  stepIndex = 0;
  checkedSoFar = 0;
  answersSoFar = [];
  showStep();
}

// 현재 질문(step)을 보여주고 답변 칸·타이머를 초기화
function showStep() {
  const c = currentCase;
  const step = c.steps[stepIndex];
  $("step-label").textContent = c.steps.length > 1 ? `질문 ${stepIndex + 1} / ${c.steps.length}` : "";
  $("case-question").textContent = step.question;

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

  const kw = $("keywords");
  kw.innerHTML = "";
  step.keywords.forEach((k, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<label><input type="checkbox" data-index="${i}"><span></span></label>`;
    li.querySelector("span").textContent = k;
    kw.appendChild(li);
  });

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

// 현재 질문의 체크 수·답변을 모아 두기
function collectStep() {
  checkedSoFar += $("keywords").querySelectorAll("input:checked").length;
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
    seconds: elapsed,
    limit: timeLimit(),
    checked: checkedSoFar,
    total: totalKeywords(currentCase),
    answer: answersSoFar.join("\n")
  });
  nextCase();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// ===== 기록 화면 =====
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
  $("mic-status").textContent = listening ? "듣는 중…" : $("mic-status").textContent.replace("듣는 중…", "");
}

// ===== 탭 전환 =====
function showView(view) {
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === view));
  $("view-practice").classList.toggle("hidden", view !== "practice");
  $("view-history").classList.toggle("hidden", view !== "history");
  if (view === "history") renderHistory();
}

// ===== 시작 =====
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => showView(t.dataset.view)));
$("start-btn").onclick = startAnswer;
$("reveal-btn").onclick = reveal;
$("next-btn").onclick = nextCase;
$("next-step-btn").onclick = nextStep;
$("mic-btn").onclick = toggleMic;
$("review-only").onchange = nextCase;
$("time-limit").onchange = () => { if (!answering) elapsed = 0; updateTimerDisplay(); };
document.querySelectorAll(".rate").forEach((b) => (b.onclick = () => rate(b.dataset.rating)));
$("clear-btn").onclick = () => {
  if (confirm("모든 연습 기록을 지울까요? 되돌릴 수 없어요.")) {
    localStorage.removeItem(STORAGE_KEY);
    renderHistory();
  }
};

setupMic();
renderChips();
nextCase();
