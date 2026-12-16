(function () {
  const STORAGE_KEY = "cie_python_prep_v1";

  // ==================== State Management ====================
  function defaultState() {
    return {
      records: {},
      wrongBook: {},
      favorites: [],
      notes: {},
      examHistory: [],
      customQuestions: [],
      activityDates: [todayStr()]
    };
  }

  function todayStr() {
    const d = new Date();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return d.getFullYear() + "-" + m + "-" + day;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return Object.assign(defaultState(), parsed);
    } catch (e) {
      return defaultState();
    }
  }

  let state = loadState();
  let cloudQuestions = null;
  let cloudPapers = null;

  function saveState() {
    const today = todayStr();
    if (!state.activityDates.includes(today)) {
      state.activityDates.push(today);
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      showToast("儲存進度失敗，請檢查瀏覽器儲存空間");
    }
    if (window.CloudSync && window.CloudSync.getUser()) {
      window.CloudSync.scheduleSaveProgress(state);
    }
    updateGlobalBadges();
  }

  function getAllQuestions() {
    if (Array.isArray(cloudQuestions)) {
      return [...cloudQuestions, ...(state.customQuestions || [])];
    }
    return [
      ...(window.CIE_QUESTIONS_L1 || []),
      ...(window.CIE_QUESTIONS_L2 || []),
      ...(window.CIE_QUESTIONS_CODING || []),
      ...(window.CIE_REAL_L1 || []),
      ...(window.CIE_REAL_L2 || []),
      ...(state.customQuestions || [])
    ];
  }

  function getRealPapers() {
    if (Array.isArray(cloudPapers)) {
      return cloudPapers;
    }
    return window.CIE_REAL_PAPERS || [];
  }

  function getAllTopics(levelFilter) {
    const set = new Set();
    getAllQuestions().forEach((q) => {
      if (!levelFilter || levelFilter === "all" || String(q.level) === String(levelFilter)) {
        set.add(q.topic);
      }
    });
    return Array.from(set);
  }

  function computeStreak() {
    const dates = Array.from(new Set(state.activityDates || [])).sort().reverse();
    if (dates.length === 0) return 1;
    let streak = 0;
    const now = new Date();
    for (let i = 0; i < 365; i++) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const s =
        d.getFullYear() +
        "-" +
        String(d.getMonth() + 1).padStart(2, "0") +
        "-" +
        String(d.getDate()).padStart(2, "0");
      if (dates.includes(s)) {
        streak++;
      } else if (i === 0) {
        continue;
      } else {
        break;
      }
    }
    return Math.max(1, streak);
  }

  function computeGlobalStats() {
    const all = getAllQuestions();
    let attempted = 0;
    let correct = 0;
    let totalAttempts = 0;
    let totalCorrectAttempts = 0;
    all.forEach((q) => {
      const rec = state.records[q.id];
      if (rec && rec.attempts > 0) {
        attempted++;
        if (rec.lastCorrect) correct++;
        totalAttempts += rec.attempts;
        totalCorrectAttempts += rec.correctCount || 0;
      }
    });
    const accuracy = totalAttempts > 0 ? Math.round((totalCorrectAttempts / totalAttempts) * 100) : 0;
    const wrongCount = Object.keys(state.wrongBook || {}).length;
    const bestExam = (state.examHistory || []).reduce((mx, item) => Math.max(mx, item.score || 0), 0);
    return {
      total: all.length,
      attempted,
      correct,
      accuracy,
      wrongCount,
      bestExam
    };
  }

  function recordAttempt(q, isCorrect, userAnswer, userCode) {
    const prev = state.records[q.id] || { attempts: 0, correctCount: 0 };
    state.records[q.id] = {
      attempts: prev.attempts + 1,
      correctCount: prev.correctCount + (isCorrect ? 1 : 0),
      lastCorrect: !!isCorrect,
      lastAnswer: userAnswer,
      lastCode: userCode !== undefined ? userCode : prev.lastCode,
      updatedAt: Date.now()
    };
    if (!isCorrect) {
      const wb = state.wrongBook[q.id] || { wrongCount: 0 };
      state.wrongBook[q.id] = {
        wrongCount: wb.wrongCount + 1,
        lastWrongAt: Date.now()
      };
    }
    saveState();
  }

  // ==================== Helpers ====================
  function escapeHtml(str) {
    return window.PythonEngine.escapeHtml(str || "");
  }

  function formatInlineCode(text) {
    const safe = escapeHtml(text || "");
    const withImgs = safe.replace(/\[\[IMG:([^\]]+)\]\]/g, function (_, path) {
      const resolved = window.CloudSync ? window.CloudSync.resolveImageSrc(path) : path;
      return '<img class="exam-img" src="' + resolved + '" alt="試題附圖（點擊放大）" loading="lazy" />';
    });
    return withImgs.replace(/`([^`]+)`/g, '<code class="code-inline">$1</code>');
  }

  function extractExecutableSolution(solText) {
    if (!solText) return "";
    let s = String(solText).trim();
    // If multiple reference solutions ("参考程序1" ... "参考程序2"), take only the first one
    const idx2 = s.search(/参考程序\s*[2二][:：]/);
    if (idx2 > 0) s = s.slice(0, idx2).trim();
    // Strip leading "参考程序：" or "参考程序1：" header line
    s = s.replace(/^参考程序\s*[1一]?\s*[:：]\s*\n?/, "");
    // Strip trailing explanation/rubric if mixed in
    const idxRubric = s.search(/\n\s*(评分标准|评分细则|试题解析)[:：]/);
    if (idxRubric > 0) s = s.slice(0, idxRubric).trim();
    return s.trim();
  }

  function typeLabel(type, codingMode) {
    if (type === "single") return "單選題";
    if (type === "truefalse") return "判斷題";
    if (type === "coding") return codingMode === "turtle" ? "Turtle 繪圖題" : "編程實操題";
    return type;
  }

  function formatDuration(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return String(m).padStart(2, "0") + ":" + String(s).padStart(2, "0");
  }

  function shuffleArray(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i];
      a[i] = a[j];
      a[j] = tmp;
    }
    return a;
  }

  function showToast(msg) {
    const container = document.getElementById("toastContainer");
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = msg;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 2800);
  }

  function openModal(title, bodyHtml, footerButtons) {
    document.getElementById("modalTitle").textContent = title;
    document.getElementById("modalBody").innerHTML = bodyHtml;
    const footer = document.getElementById("modalFooter");
    footer.innerHTML = "";
    (footerButtons || [{ label: "確定", cls: "btn-primary", onClick: closeModal }]).forEach((b) => {
      const btn = document.createElement("button");
      btn.className = "btn " + (b.cls || "btn-outline");
      btn.textContent = b.label;
      btn.addEventListener("click", () => {
        if (b.onClick) b.onClick();
      });
      footer.appendChild(btn);
    });
    document.getElementById("modalBackdrop").classList.remove("hidden");
  }

  function closeModal() {
    document.getElementById("modalBackdrop").classList.add("hidden");
  }

  function enableTabIndent(textarea) {
    if (!textarea) return;
    textarea.addEventListener("keydown", function (e) {
      if (e.key === "Tab") {
        e.preventDefault();
        const start = this.selectionStart;
        const end = this.selectionEnd;
        this.value = this.value.substring(0, start) + "    " + this.value.substring(end);
        this.selectionStart = this.selectionEnd = start + 4;
      }
    });
  }

  function updateGlobalBadges() {
    const stats = computeGlobalStats();
    document.getElementById("navTotalQuestions").textContent = stats.total;
    const wrongBadge = document.getElementById("navWrongCount");
    wrongBadge.textContent = stats.wrongCount;
    wrongBadge.style.display = stats.wrongCount > 0 ? "inline-block" : "none";
    document.getElementById("streakDays").textContent = computeStreak();
    document.getElementById("topAccuracy").textContent = stats.accuracy + "%";
  }

  // ==================== App Navigation & View State ====================
  let currentView = "dashboard";

  const practiceState = {
    source: "all", // all | real | curated
    paperId: "all",
    level: "all",
    type: "all",
    topic: "all",
    scope: "all",
    instantFeedback: true,
    list: [],
    index: 0,
    sessionAnswers: {}, // qId -> { answer, submitted, isCorrect, judgeResult }
    codeDrafts: {} // qId -> string
  };

  let examSession = null; // active mock exam object
  let examTimerId = null;
  let examPapersTab = "1"; // "1" | "2"

  let wrongbookTab = "wrong"; // wrong | favorite | notes
  let wrongbookLevel = "all";
  let syllabusTab = "overview"; // overview | level2 | turtle | types

  const PLAYGROUND_PRESETS = [
    {
      name: "🐢 Turtle 彩色螺旋線",
      stdin: "",
      code:
        "import turtle\n\nt = turtle.Turtle()\nt.speed(0)\ncolors = ['red', 'orange', 'gold', 'green', 'blue', 'purple']\n\nfor i in range(60):\n    t.pencolor(colors[i % 6])\n    t.forward(i * 2.5)\n    t.left(61)\nt.hideturtle()"
    },
    {
      name: "⭐ Turtle 紅色五角星",
      stdin: "",
      code:
        "import turtle\n\nt = turtle.Turtle()\nt.speed(5)\nt.color('red', 'red')\nt.begin_fill()\nfor i in range(5):\n    t.forward(150)\n    t.right(144)\nt.end_fill()\nt.hideturtle()"
    },
    {
      name: "🎯 Turtle 三色同心圓",
      stdin: "",
      code:
        "import turtle\n\nt = turtle.Turtle()\nt.speed(0)\nfor r, c in [(90, 'blue'), (60, 'white'), (30, 'red')]:\n    t.penup()\n    t.goto(0, -r)\n    t.pendown()\n    t.color(c, c)\n    t.begin_fill()\n    t.circle(r)\n    t.end_fill()\nt.hideturtle()"
    },
    {
      name: "📐 九九乘法表",
      stdin: "",
      code:
        "for i in range(1, 10):\n    for j in range(1, i + 1):\n        print(str(j) + 'x' + str(i) + '=' + str(i * j), end='\\t')\n    print()"
    },
    {
      name: "🔢 100 以內質數篩選",
      stdin: "",
      code:
        "primes = []\nfor n in range(2, 101):\n    for i in range(2, n):\n        if n % i == 0:\n            break\n    else:\n        primes.append(n)\nprint('共找到', len(primes), '個質數：')\nprint(primes)"
    },
    {
      name: "📊 字典成績統計演示",
      stdin: "小明 92\n小華 85\n小美 98",
      code:
        "scores = {}\nfor i in range(3):\n    name, s = input().split()\n    scores[name] = int(s)\n\nfor k in scores:\n    print(k, '的成績是：', scores[k])\nprint('平均分：%.2f' % (sum(scores.values()) / len(scores)))"
    }
  ];

  const playgroundState = {
    code: PLAYGROUND_PRESETS[0].code,
    stdin: PLAYGROUND_PRESETS[0].stdin,
    output: "",
    isError: false
  };

  const VIEW_META = {
    dashboard: { title: "學習總覽", sub: "中國電子學會青少年軟件編程指導教師 · Python 1-2級備考儀表板" },
    practice: { title: "專項刷題", sub: "按級別、題型與考綱知識點精準訓練，附指導教師教學提示" },
    exam: { title: "全真模擬考", sub: "依中國電子學會官方分值與 60 分鐘限時組卷，交卷即出診斷報告" },
    playground: { title: "Python & Turtle 實驗室", sub: "免安裝瀏覽器即時執行 Python 3 程式碼與海龜繪圖，備課演示利器" },
    wrongbook: { title: "錯題本與收藏", sub: "集中攻克高頻錯題、管理收藏題目與個人備考筆記" },
    syllabus: { title: "考綱速查手冊", sub: "CIE Python 1-2 級官方考點對照、Turtle 指令表與資料型別比較" },
    manage: { title: "題庫與備份", sub: "匯出/還原學習進度、新增個人題目或批次匯入 JSON 題庫" }
  };

  function navigate(view) {
    if (examSession && !examSession.submitted && view !== "exam") {
      openModal(
        "模擬考正在進行中",
        "<p>您目前有一場進行中的模擬考（剩餘時間 <strong>" +
          formatDuration(examSession.remainingSec) +
          "</strong>）。切換頁面會暫停顯示考卷但計時仍會繼續，確定要離開考場嗎？</p>",
        [
          { label: "繼續答題", cls: "btn-outline", onClick: closeModal },
          {
            label: "確定切換",
            cls: "btn-primary",
            onClick: () => {
              closeModal();
              doNavigate(view);
            }
          }
        ]
      );
      return;
    }
    doNavigate(view);
  }

  function doNavigate(view) {
    currentView = view;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    const meta = VIEW_META[view] || VIEW_META.dashboard;
    document.getElementById("pageTitle").textContent = meta.title;
    document.getElementById("pageSubtitle").textContent = meta.sub;
    document.getElementById("sidebar").classList.remove("open");
    renderCurrentView();
  }

  function renderCurrentView() {
    const area = document.getElementById("contentArea");
    if (currentView === "dashboard") renderDashboard(area);
    else if (currentView === "practice") renderPractice(area);
    else if (currentView === "exam") renderExam(area);
    else if (currentView === "playground") renderPlayground(area);
    else if (currentView === "wrongbook") renderWrongbook(area);
    else if (currentView === "syllabus") renderSyllabus(area);
    else if (currentView === "manage") renderManage(area);
  }

  // ==================== View 1: Dashboard ====================
  function renderDashboard(area) {
    const stats = computeGlobalStats();
    const all = getAllQuestions();
    const topicsByLevel = { 1: {}, 2: {} };

    all.forEach((q) => {
      const lvl = q.level === 2 ? 2 : 1;
      if (!topicsByLevel[lvl][q.topic]) {
        topicsByLevel[lvl][q.topic] = { total: 0, done: 0, correct: 0 };
      }
      topicsByLevel[lvl][q.topic].total++;
      const rec = state.records[q.id];
      if (rec && rec.attempts > 0) {
        topicsByLevel[lvl][q.topic].done++;
        if (rec.lastCorrect) topicsByLevel[lvl][q.topic].correct++;
      }
    });

    function buildTopicBars(level) {
      const map = topicsByLevel[level];
      return Object.keys(map)
        .map((topic) => {
          const info = map[topic];
          const pct = info.total > 0 ? Math.round((info.correct / info.total) * 100) : 0;
          return (
            '<div class="topic-row" data-jump-level="' + level + '" data-jump-topic="' + escapeHtml(topic) + '">' +
            '<div class="topic-row-top">' +
            '<span><strong>' + escapeHtml(topic) + '</strong></span>' +
            '<span style="color:var(--text-muted)">掌握 ' + info.correct + '/' + info.total + ' (' + pct + '%)</span>' +
            '</div>' +
            '<div class="progress-track"><div class="progress-fill l' + level + '" style="width:' + pct + '%"></div></div>' +
            '</div>'
          );
        })
        .join("");
    }

    const recentExamsHtml =
      (state.examHistory || []).length === 0
        ? '<div class="empty-state" style="padding:24px 10px;"><p>尚未參加模擬考，快來測試一下目前的備考水平吧！</p></div>'
        : state.examHistory
            .slice(0, 5)
            .map((ex) => {
              const pass = ex.score >= 60;
              return (
                '<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:1px solid var(--border);font-size:13.5px;">' +
                '<div><strong>' + escapeHtml(ex.title) + '</strong><div style="font-size:12px;color:var(--text-muted)">' + escapeHtml(ex.date) + ' · 用時 ' + formatDuration(ex.durationSec) + '</div></div>' +
                '<div style="text-align:right"><span style="font-size:18px;font-weight:800;color:' + (pass ? "var(--success)" : "var(--danger)") + '">' + ex.score + '分</span><div><span class="tag ' + (pass ? "tag-l1" : "tag-teacher") + '">' + (ex.score >= 90 ? "優秀" : pass ? "合格" : "待加強") + '</span></div></div>' +
                '</div>'
              );
            })
            .join("");

    area.innerHTML =
      '<div class="stats-grid">' +
        '<div class="stat-card">' +
          '<div class="stat-label"><span>已刷題進度</span><span>📚</span></div>' +
          '<div class="stat-value">' + stats.attempted + '<span style="font-size:16px;font-weight:500;color:var(--text-muted)"> / ' + stats.total + '</span></div>' +
          '<div class="stat-sub">覆蓋 Python 1-2 級全考綱</div>' +
        '</div>' +
        '<div class="stat-card">' +
          '<div class="stat-label"><span>累計正確率</span><span>🎯</span></div>' +
          '<div class="stat-value" style="color:var(--primary)">' + stats.accuracy + '%</div>' +
          '<div class="stat-sub">已掌握 ' + stats.correct + ' 道題目</div>' +
        '</div>' +
        '<div class="stat-card">' +
          '<div class="stat-label"><span>錯題本待複習</span><span>📌</span></div>' +
          '<div class="stat-value" style="color:' + (stats.wrongCount > 0 ? "var(--amber)" : "var(--success)") + '">' + stats.wrongCount + '</div>' +
          '<div class="stat-sub">答錯自動收錄，重做可移出</div>' +
        '</div>' +
        '<div class="stat-card">' +
          '<div class="stat-label"><span>模擬考最高分</span><span>🏆</span></div>' +
          '<div class="stat-value" style="color:var(--l2-color)">' + (stats.bestExam || "--") + '</div>' +
          '<div class="stat-sub">官方標準 60 分及格 / 90 分優秀</div>' +
        '</div>' +
      '</div>' +

      '<div class="three-col" style="margin-bottom:22px;">' +
        '<button class="action-card" id="quickStartL1Exam">' +
          '<div class="action-card-title"><span>🟢 Python 1級全真模擬</span><span class="tag tag-l1">60分鐘</span></div>' +
          '<div class="action-card-desc">25單選 + 10判斷 + 2實操（含 Turtle），100% 貼合電子學會考卷結構</div>' +
        '</button>' +
        '<button class="action-card" id="quickStartL2Exam">' +
          '<div class="action-card-title"><span>🟣 Python 2級全真模擬</span><span class="tag tag-l2">60分鐘</span></div>' +
          '<div class="action-card-desc">25單選 + 10判斷 + 2實操（分支/循環/列表/字串/字典），自動 OJ 評分</div>' +
        '</button>' +
        '<button class="action-card" id="quickStartTeacherPractice">' +
          '<div class="action-card-title"><span>👩‍🏫 指導教師高頻易錯特訓</span><span class="tag tag-teacher">重點題</span></div>' +
          '<div class="action-card-desc">精選學生最常踩坑的語法與除錯題，附課堂講解話術與評分提醒</div>' +
        '</button>' +
      '</div>' +

      '<div class="two-col">' +
        '<div class="card">' +
          '<div class="card-header">' +
            '<div class="card-title">🗺️ 考綱知識點掌握圖譜</div>' +
            '<span style="font-size:12px;color:var(--text-muted)">點擊任意考點立即專項刷題</span>' +
          '</div>' +
          '<div style="margin-bottom:14px;">' +
            '<div style="font-size:13px;font-weight:700;color:var(--l1-color);margin-bottom:6px;">Python 1級考綱（基礎語法與 Turtle 繪圖）</div>' +
            buildTopicBars(1) +
          '</div>' +
          '<div>' +
            '<div style="font-size:13px;font-weight:700;color:var(--l2-color);margin-bottom:6px;">Python 2級考綱（六大資料型別與流程控制）</div>' +
            buildTopicBars(2) +
          '</div>' +
        '</div>' +

        '<div style="display:flex;flex-direction:column;gap:20px;">' +
          '<div class="card">' +
            '<div class="card-header">' +
              '<div class="card-title">📜 最近模擬考紀錄</div>' +
              '<button class="btn btn-sm btn-outline" id="goExamBtn">前往考場</button>' +
            '</div>' +
            recentExamsHtml +
          '</div>' +

          '<div class="card">' +
            '<div class="card-header">' +
              '<div class="card-title">💡 指導教師備考建議</div>' +
            '</div>' +
            '<ul style="padding-left:18px;font-size:13.5px;color:var(--text-secondary);display:flex;flex-direction:column;gap:8px;">' +
              '<li><strong>一級關鍵</strong>：重點練熟 <code class="code-inline">input()</code> 轉型、整除 <code class="code-inline">//</code> 與取餘 <code class="code-inline">%</code> 拆位，以及 <code class="code-inline">turtle</code> 畫圓起點 <code class="code-inline">(0, -r)</code> 與外角公式 <code class="code-inline">360/n</code>。</li>' +
              '<li><strong>二級關鍵</strong>：熟記六大資料型別可變性、<code class="code-inline">sort()</code> 回傳 <code class="code-inline">None</code>、空集合 <code class="code-inline">set()</code>、<code class="code-inline">if-elif</code> 順序與 <code class="code-inline">break/continue</code> 追蹤。</li>' +
              '<li><strong>實操搶分</strong>：利用本平臺的 <strong>OJ 自動評測</strong> 與 <strong>Turtle 畫布</strong>，每題務必親手寫過並測完邊界用例。</li>' +
            '</ul>' +
          '</div>' +
        '</div>' +
      '</div>';

    area.querySelectorAll("[data-jump-topic]").forEach((el) => {
      el.addEventListener("click", () => {
        practiceState.source = "all";
        practiceState.paperId = "all";
        practiceState.level = el.dataset.jumpLevel;
        practiceState.topic = el.dataset.jumpTopic;
        practiceState.type = "all";
        practiceState.scope = "all";
        rebuildPracticeList();
        doNavigate("practice");
      });
    });

    document.getElementById("quickStartL1Exam").addEventListener("click", () => {
      doNavigate("exam");
      startExam("level1");
    });
    document.getElementById("quickStartL2Exam").addEventListener("click", () => {
      doNavigate("exam");
      startExam("level2");
    });
    document.getElementById("quickStartTeacherPractice").addEventListener("click", () => {
      practiceState.source = "all";
      practiceState.paperId = "all";
      practiceState.level = "all";
      practiceState.type = "all";
      practiceState.topic = "all";
      practiceState.scope = "teacher";
      rebuildPracticeList();
      doNavigate("practice");
    });
    document.getElementById("goExamBtn").addEventListener("click", () => doNavigate("exam"));
  }

  // ==================== View 2: Practice Mode ====================
  function rebuildPracticeList(keepIds) {
    let all = getAllQuestions();
    if (keepIds && Array.isArray(keepIds)) {
      const idSet = new Set(keepIds);
      practiceState.list = all.filter((q) => idSet.has(q.id));
    } else {
      practiceState.list = all.filter((q) => {
        if (practiceState.source === "real" && !q.isRealExam) return false;
        if (practiceState.source === "curated" && q.isRealExam) return false;
        if (practiceState.paperId !== "all" && q.paperId !== practiceState.paperId) return false;
        if (practiceState.level !== "all" && String(q.level) !== String(practiceState.level)) return false;
        if (practiceState.type !== "all" && q.type !== practiceState.type) return false;
        if (practiceState.topic !== "all" && q.topic !== practiceState.topic) return false;
        if (practiceState.scope === "unanswered" && state.records[q.id] && state.records[q.id].attempts > 0) return false;
        if (practiceState.scope === "wrong" && !state.wrongBook[q.id]) return false;
        if (practiceState.scope === "favorite" && !state.favorites.includes(q.id)) return false;
        if (practiceState.scope === "teacher" && !q.isTeacherFocus) return false;
        return true;
      });
    }
    practiceState.index = 0;
  }

  function renderPractice(area) {
    if (practiceState.list.length === 0) {
      rebuildPracticeList();
    }

    const topics = getAllTopics(practiceState.level);
    const topicOptions =
      '<option value="all">全部知識點</option>' +
      topics
        .map((t) => '<option value="' + escapeHtml(t) + '"' + (practiceState.topic === t ? " selected" : "") + ">" + escapeHtml(t) + "</option>")
        .join("");

    const papersList = getRealPapers().filter((p) => practiceState.level === "all" || String(p.level) === String(practiceState.level));
    const paperOptions =
      '<option value="all">全部年份試卷</option>' +
      papersList
        .map((p) => '<option value="' + escapeHtml(p.paperId) + '"' + (practiceState.paperId === p.paperId ? " selected" : "") + ">" + escapeHtml(p.title) + " (" + p.total + "題)</option>")
        .join("");

    const filterHtml =
      '<div class="filter-bar">' +
        '<div class="filter-group"><label>題源</label><select class="filter-select" id="fSource">' +
          '<option value="all"' + (practiceState.source === "all" ? " selected" : "") + '>全部題庫</option>' +
          '<option value="real"' + (practiceState.source === "real" ? " selected" : "") + '>官方歷年真題</option>' +
          '<option value="curated"' + (practiceState.source === "curated" ? " selected" : "") + '>精選模擬題(含OJ/教師提示)</option>' +
        '</select></div>' +
        '<div class="filter-group"><label>級別</label><select class="filter-select" id="fLevel">' +
          '<option value="all"' + (practiceState.level === "all" ? " selected" : "") + '>全部 (1-2級)</option>' +
          '<option value="1"' + (practiceState.level === "1" ? " selected" : "") + '>Python 1級</option>' +
          '<option value="2"' + (practiceState.level === "2" ? " selected" : "") + '>Python 2級</option>' +
        '</select></div>' +
        '<div class="filter-group"><label>考卷</label><select class="filter-select" id="fPaper" style="max-width:210px;">' + paperOptions + '</select></div>' +
        '<div class="filter-group"><label>題型</label><select class="filter-select" id="fType">' +
          '<option value="all"' + (practiceState.type === "all" ? " selected" : "") + '>全部題型</option>' +
          '<option value="single"' + (practiceState.type === "single" ? " selected" : "") + '>單選題</option>' +
          '<option value="truefalse"' + (practiceState.type === "truefalse" ? " selected" : "") + '>判斷題</option>' +
          '<option value="coding"' + (practiceState.type === "coding" ? " selected" : "") + '>編程實操 / Turtle</option>' +
        '</select></div>' +
        '<div class="filter-group"><label>考點</label><select class="filter-select" id="fTopic">' + topicOptions + '</select></div>' +
        '<div class="filter-group"><label>範圍</label><select class="filter-select" id="fScope">' +
          '<option value="all"' + (practiceState.scope === "all" ? " selected" : "") + '>全部題目</option>' +
          '<option value="unanswered"' + (practiceState.scope === "unanswered" ? " selected" : "") + '>僅未做題</option>' +
          '<option value="teacher"' + (practiceState.scope === "teacher" ? " selected" : "") + '>教師高頻重點</option>' +
          '<option value="wrong"' + (practiceState.scope === "wrong" ? " selected" : "") + '>錯題本題目</option>' +
          '<option value="favorite"' + (practiceState.scope === "favorite" ? " selected" : "") + '>已收藏題目</option>' +
        '</select></div>' +
        '<button class="btn btn-sm btn-outline" id="shufflePracticeBtn">🔀 隨機打亂</button>' +
        '<span style="margin-left:auto;font-size:13px;color:var(--text-muted)">共 <strong>' + practiceState.list.length + '</strong> 題</span>' +
      '</div>';

    if (practiceState.list.length === 0) {
      area.innerHTML =
        filterHtml +
        '<div class="card empty-state">' +
          '<div class="empty-state-icon">🔍</div>' +
          '<h3>目前篩選條件下沒有符合的題目</h3>' +
          '<p style="margin:8px 0 16px;">試試切換為「全部題目」或調整其他條件。</p>' +
          '<button class="btn btn-primary" id="resetFilterBtn">重設篩選條件</button>' +
        '</div>';
      bindPracticeFilterEvents();
      document.getElementById("resetFilterBtn").addEventListener("click", () => {
        practiceState.source = "all";
        practiceState.paperId = "all";
        practiceState.level = "all";
        practiceState.type = "all";
        practiceState.topic = "all";
        practiceState.scope = "all";
        rebuildPracticeList();
        renderPractice(area);
      });
      return;
    }

    if (practiceState.index >= practiceState.list.length) practiceState.index = 0;
    const q = practiceState.list[practiceState.index];
    const sess = practiceState.sessionAnswers[q.id] || {};
    const isFav = state.favorites.includes(q.id);
    const inWrong = !!state.wrongBook[q.id];

    const questionBodyHtml =
      q.type === "coding"
        ? buildCodingPracticeHtml(q, sess, "practice")
        : buildObjectivePracticeHtml(q, sess, false);

    // Paginate palette when list > 50 for instant performance
    const PAGE_SIZE = 50;
    const palPage = Math.floor(practiceState.index / PAGE_SIZE);
    const totalPages = Math.max(1, Math.ceil(practiceState.list.length / PAGE_SIZE));
    const startIdx = palPage * PAGE_SIZE;
    const endIdx = Math.min(practiceState.list.length, startIdx + PAGE_SIZE);

    let paletteHtml = "";
    for (let idx = startIdx; idx < endIdx; idx++) {
      const item = practiceState.list[idx];
      const s = practiceState.sessionAnswers[item.id];
      const rec = state.records[item.id];
      let cls = "palette-item";
      if (idx === practiceState.index) cls += " current";
      else if (s && s.submitted) cls += s.isCorrect ? " correct" : " wrong";
      else if (rec && rec.attempts > 0) cls += rec.lastCorrect ? " correct" : " wrong";
      paletteHtml += '<button class="' + cls + '" data-pidx="' + idx + '">' + (idx + 1) + "</button>";
    }

    const pagerHtml =
      totalPages > 1
        ? '<div class="palette-pager">' +
            '<button class="btn btn-sm btn-outline" id="palPrevPage"' + (palPage === 0 ? " disabled" : "") + '>«</button>' +
            '<span>第 ' + (startIdx + 1) + '–' + endIdx + ' 題 (共 ' + practiceState.list.length + ')</span>' +
            '<button class="btn btn-sm btn-outline" id="palNextPage"' + (palPage >= totalPages - 1 ? " disabled" : "") + '>»</button>' +
          '</div>'
        : "";

    area.innerHTML =
      filterHtml +
      '<div class="practice-layout">' +
        '<div class="card">' +
          '<div class="question-meta">' +
            '<div class="question-tags">' +
              '<span style="font-weight:800;color:var(--primary)">第 ' + (practiceState.index + 1) + ' / ' + practiceState.list.length + ' 題</span>' +
              '<span class="tag tag-l' + q.level + '">Python ' + q.level + '級</span>' +
              '<span class="tag tag-type">' + typeLabel(q.type, q.codingMode) + '</span>' +
              '<span class="tag tag-topic">' + escapeHtml(q.topic) + '</span>' +
              (q.paperTitle ? '<span class="tag tag-real">📜 ' + escapeHtml(q.paperTitle) + '</span>' : '') +
              (q.difficulty ? '<span class="tag tag-diff">難度：' + escapeHtml(q.difficulty) + '</span>' : '') +
              (q.isTeacherFocus ? '<span class="tag tag-teacher">👩‍🏫 教師重點</span>' : '') +
              (inWrong ? '<span class="tag" style="background:var(--danger-soft);color:var(--danger)">在錯題本</span>' : '') +
            '</div>' +
            '<div style="display:flex;gap:8px;">' +
              '<button class="btn btn-sm btn-outline" id="favBtn">' + (isFav ? "★ 已收藏" : "☆ 收藏") + '</button>' +
              (sess.submitted ? '<button class="btn btn-sm btn-ghost" id="redoBtn">↺ 重做本題</button>' : '') +
            '</div>' +
          '</div>' +

          '<div class="question-stem">' + formatInlineCode(q.stem) + '</div>' +
          (q.code ? '<pre class="code-block"><code>' + window.PythonEngine.highlightPython(q.code) + '</code></pre>' : '') +
          questionBodyHtml +

          '<div class="note-box">' +
            '<div style="display:flex;justify-content:space-between;align-items:center;font-size:13px;font-weight:600;color:var(--text-secondary)">' +
              '<span>📝 個人備考筆記（自動儲存）</span>' +
              '<span style="font-size:12px;font-weight:400;color:var(--text-muted)">題目編號：' + escapeHtml(q.id) + '</span>' +
            '</div>' +
            '<textarea class="note-textarea" id="questionNoteInput" placeholder="可記下容易混淆的地方、或課堂講解給學生聽的比喻...">' + escapeHtml(state.notes[q.id] || "") + '</textarea>' +
          '</div>' +

          '<div style="display:flex;justify-content:space-between;align-items:center;margin-top:18px;padding-top:14px;border-top:1px solid var(--border);">' +
            '<button class="btn btn-outline" id="prevQBtn"' + (practiceState.index === 0 ? " disabled" : "") + '>← 上一題</button>' +
            '<span style="font-size:12px;color:var(--text-muted)">快捷鍵：A-D 作答 · ← → 切題</span>' +
            '<button class="btn btn-primary" id="nextQBtn"' + (practiceState.index === practiceState.list.length - 1 ? " disabled" : "") + '>下一題 →</button>' +
          '</div>' +
        '</div>' +

        '<div class="card palette-card">' +
          '<div class="card-header" style="margin-bottom:10px;">' +
            '<div class="card-title" style="font-size:14.5px;">🧭 題號導覽</div>' +
          '</div>' +
          pagerHtml +
          '<div class="palette-grid">' + paletteHtml + '</div>' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:var(--text-muted);">' +
            '<span>🟩 已掌握</span><span>🟥 曾答錯</span><span>⬜ 未作答</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    bindPracticeFilterEvents();
    bindPracticeCardEvents(q, area);
  }

  function buildObjectivePracticeHtml(q, sess, isExamMode) {
    const keys = q.type === "truefalse" ? ["對", "錯"] : ["A", "B", "C", "D"];
    const optionsHtml = q.options
      .map((opt, idx) => {
        let cls = "option-btn";
        if (isExamMode) {
          if (sess.answer === idx) cls += " selected";
        } else if (sess.submitted) {
          if (idx === q.answer) cls += " correct";
          else if (sess.answer === idx && idx !== q.answer) cls += " wrong";
        }
        const disabled = !isExamMode && sess.submitted ? " disabled" : "";
        return (
          '<button class="' + cls + '" data-opt-idx="' + idx + '"' + disabled + '>' +
          '<span class="option-key">' + keys[idx] + '</span>' +
          '<span class="option-text">' + formatInlineCode(opt) + '</span>' +
          '</button>'
        );
      })
      .join("");

    let explainHtml = "";
    if (!isExamMode && sess.submitted) {
      const ok = sess.answer === q.answer;
      explainHtml =
        '<div class="explanation-box ' + (ok ? "is-correct" : "is-wrong") + '">' +
          '<div class="explanation-title">' +
            (ok ? "✅ 回答正確！" : "❌ 回答錯誤，正確答案是：" + keys[q.answer]) +
          '</div>' +
          '<div style="font-size:14px;"><strong>解析：</strong>' + formatInlineCode(q.explanation) + '</div>' +
          (q.teacherTip
            ? '<div class="teacher-tip-box"><strong>👩‍🏫 指導教師教學提示：</strong>' + formatInlineCode(q.teacherTip) + '</div>'
            : '') +
        '</div>';
    }
    return '<div class="options-list">' + optionsHtml + '</div>' + explainHtml;
  }

  function buildCodingPracticeHtml(q, sess, mode) {
    const draft =
      (mode === "exam" && examSession && examSession.codeDrafts[q.id] !== undefined)
        ? examSession.codeDrafts[q.id]
        : (practiceState.codeDrafts[q.id] !== undefined
            ? practiceState.codeDrafts[q.id]
            : (state.records[q.id] && state.records[q.id].lastCode) || q.starterCode || "");

    const isTurtle = q.codingMode === "turtle";
    const hasOj = Array.isArray(q.testCases) && q.testCases.length > 0;
    const hasTurtleChecks = Array.isArray(q.turtleChecks) && q.turtleChecks.length > 0;
    const stdinDefault = q.sampleInput || "";
    const judgeBtnText = isTurtle
      ? (hasTurtleChecks ? "繪圖並檢查評分要點" : "運行繪圖並標記完成")
      : (hasOj ? "提交 OJ 自動評測" : "運行驗證並標記完成");

    return (
      ((q.inputDesc || q.outputDesc || q.sampleInput || q.sampleOutput)
        ? '<div style="background:var(--bg-subtle);border:1px solid var(--border);border-radius:10px;padding:12px 14px;font-size:13.5px;margin-bottom:14px;">' +
            (q.inputDesc ? '<div><strong>輸入說明：</strong>' + escapeHtml(q.inputDesc) + '</div>' : '') +
            (q.outputDesc ? '<div><strong>輸出說明：</strong>' + escapeHtml(q.outputDesc) + '</div>' : '') +
            (q.sampleInput || q.sampleOutput
              ? '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:8px;">' +
                  '<div><div style="font-size:12px;color:var(--text-muted)">範例輸入</div><pre style="background:#fff;border:1px solid var(--border);padding:6px 8px;border-radius:6px;font-size:12.5px;margin-top:3px;">' + escapeHtml(q.sampleInput || "(無)") + '</pre></div>' +
                  '<div><div style="font-size:12px;color:var(--text-muted)">範例輸出</div><pre style="background:#fff;border:1px solid var(--border);padding:6px 8px;border-radius:6px;font-size:12.5px;margin-top:3px;">' + escapeHtml(q.sampleOutput || "") + '</pre></div>' +
                '</div>'
              : '') +
          '</div>'
        : '') +

      '<div class="coding-workspace">' +
        '<div class="editor-shell">' +
          '<div class="editor-toolbar">' +
            '<span class="editor-title">🐍 Python 3 程式碼編輯器（支援 Tab 縮排）</span>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">' +
              '<button class="btn btn-sm btn-success" id="runCodeBtn">▶ 運行程式</button>' +
              (mode === "practice"
                ? '<button class="btn btn-sm btn-primary" id="judgeCodeBtn">✅ ' + judgeBtnText + '</button>'
                : '') +
              (mode === "practice"
                ? '<button class="btn btn-sm btn-amber" id="showSolutionBtn">💡 參考解答與評分標準</button>'
                : '') +
              '<button class="btn btn-sm btn-outline" style="background:transparent;color:#cbd5e1;border-color:#475569;" id="resetCodeBtn">↺ 重置</button>' +
            '</div>' +
          '</div>' +
          '<textarea class="code-editor" id="codingEditor" spellcheck="false">' + escapeHtml(draft) + '</textarea>' +
        '</div>' +

        (isTurtle
          ? '<div class="runner-grid">' +
              '<div class="io-panel">' +
                '<div class="io-header"><span>🐢 Turtle 即時繪圖畫布</span><span style="font-weight:400;font-size:11.5px;">420 × 300</span></div>' +
                '<div class="turtle-stage" id="turtleCanvasStage"><span style="color:var(--text-muted);font-size:13px;">點擊「▶ 運行程式」查看海龜繪圖結果</span></div>' +
              '</div>' +
              '<div class="io-panel">' +
                '<div class="io-header"><span>📟 控制台輸出 / 錯誤訊息</span></div>' +
                '<pre class="console-output" id="codingConsole">等待執行...</pre>' +
              '</div>' +
            '</div>'
          : '<div class="runner-grid">' +
              '<div class="io-panel">' +
                '<div class="io-header"><span>⌨️ 測試輸入 (stdin，每次 input() 佔一行)</span></div>' +
                '<textarea class="stdin-input" id="codingStdin" placeholder="在此輸入測試資料...">' + escapeHtml(stdinDefault) + '</textarea>' +
              '</div>' +
              '<div class="io-panel">' +
                '<div class="io-header"><span>📟 程式輸出結果 (stdout)</span></div>' +
                '<pre class="console-output" id="codingConsole">等待執行...</pre>' +
              '</div>' +
            '</div>') +

        '<div id="judgeResultContainer"></div>' +
        '<div id="solutionContainer" style="display:none;">' +
          '<div class="explanation-box">' +
            '<div class="explanation-title">💡 參考解答與指導教師評分標準</div>' +
            '<pre class="code-block"><code>' + window.PythonEngine.highlightPython(q.solution) + '</code></pre>' +
            '<div style="font-size:13.5px;margin-bottom:8px;"><strong>評分要點：</strong>' + formatInlineCode(q.rubric || "") + '</div>' +
            '<div style="font-size:13.5px;"><strong>解題思路：</strong>' + formatInlineCode(q.explanation || "") + '</div>' +
            (q.teacherTip ? '<div class="teacher-tip-box"><strong>👩‍🏫 指導教師教學提示：</strong>' + formatInlineCode(q.teacherTip) + '</div>' : '') +
            '<div style="margin-top:10px;"><button class="btn btn-sm btn-outline" id="fillSolutionBtn">📋 填入編輯器試跑</button></div>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function bindPracticeFilterEvents() {
    const fSource = document.getElementById("fSource");
    const fPaper = document.getElementById("fPaper");
    const fLevel = document.getElementById("fLevel");
    const fType = document.getElementById("fType");
    const fTopic = document.getElementById("fTopic");
    const fScope = document.getElementById("fScope");
    const shuffleBtn = document.getElementById("shufflePracticeBtn");
    const area = document.getElementById("contentArea");

    if (fSource) {
      fSource.addEventListener("change", () => {
        practiceState.source = fSource.value;
        if (practiceState.source === "curated") practiceState.paperId = "all";
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fPaper) {
      fPaper.addEventListener("change", () => {
        practiceState.paperId = fPaper.value;
        if (practiceState.paperId !== "all") practiceState.source = "all";
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fLevel) {
      fLevel.addEventListener("change", () => {
        practiceState.level = fLevel.value;
        practiceState.topic = "all";
        practiceState.paperId = "all";
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fType) {
      fType.addEventListener("change", () => {
        practiceState.type = fType.value;
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fTopic) {
      fTopic.addEventListener("change", () => {
        practiceState.topic = fTopic.value;
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fScope) {
      fScope.addEventListener("change", () => {
        practiceState.scope = fScope.value;
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (shuffleBtn) {
      shuffleBtn.addEventListener("click", () => {
        practiceState.list = shuffleArray(practiceState.list);
        practiceState.index = 0;
        showToast("已隨機打亂目前題組順序");
        renderPractice(area);
      });
    }
  }

  function bindPracticeCardEvents(q, area) {
    // Objective options
    area.querySelectorAll("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = Number(btn.dataset.optIdx);
        const isCorrect = chosen === q.answer;
        practiceState.sessionAnswers[q.id] = {
          answer: chosen,
          submitted: true,
          isCorrect: isCorrect
        };
        recordAttempt(q, isCorrect, chosen);
        renderPractice(area);
      });
    });

    // Coding editor bindings
    if (q.type === "coding") {
      bindCodingEvents(q, "practice");
    }

    // Bookmark
    const favBtn = document.getElementById("favBtn");
    if (favBtn) {
      favBtn.addEventListener("click", () => {
        const idx = state.favorites.indexOf(q.id);
        if (idx === -1) {
          state.favorites.push(q.id);
          showToast("已加入收藏夾");
        } else {
          state.favorites.splice(idx, 1);
          showToast("已取消收藏");
        }
        saveState();
        renderPractice(area);
      });
    }

    // Redo
    const redoBtn = document.getElementById("redoBtn");
    if (redoBtn) {
      redoBtn.addEventListener("click", () => {
        delete practiceState.sessionAnswers[q.id];
        renderPractice(area);
      });
    }

    // Notes autosave
    const noteEl = document.getElementById("questionNoteInput");
    if (noteEl) {
      noteEl.addEventListener("input", () => {
        const val = noteEl.value.trim();
        if (val) state.notes[q.id] = val;
        else delete state.notes[q.id];
        saveState();
      });
    }

    // Prev / Next
    document.getElementById("prevQBtn").addEventListener("click", () => {
      if (practiceState.index > 0) {
        practiceState.index--;
        renderPractice(area);
      }
    });
    document.getElementById("nextQBtn").addEventListener("click", () => {
      if (practiceState.index < practiceState.list.length - 1) {
        practiceState.index++;
        renderPractice(area);
      }
    });

    // Palette
    area.querySelectorAll("[data-pidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        practiceState.index = Number(btn.dataset.pidx);
        renderPractice(area);
      });
    });
    const palPrev = document.getElementById("palPrevPage");
    const palNext = document.getElementById("palNextPage");
    if (palPrev) {
      palPrev.addEventListener("click", () => {
        practiceState.index = Math.max(0, Math.floor(practiceState.index / 50 - 1) * 50);
        renderPractice(area);
      });
    }
    if (palNext) {
      palNext.addEventListener("click", () => {
        practiceState.index = Math.min(practiceState.list.length - 1, (Math.floor(practiceState.index / 50) + 1) * 50);
        renderPractice(area);
      });
    }
  }

  function evaluateTurtleChecks(code, checks) {
    const results = (checks || []).map((ck, i) => {
      const re = new RegExp(ck.pattern, "i");
      const pass = re.test(code);
      return { index: i + 1, label: ck.label, pass };
    });
    const passed = results.filter((r) => r.pass).length;
    return { total: results.length, passed, allPassed: passed === results.length && results.length > 0, results };
  }

  function bindCodingEvents(q, mode) {
    const editor = document.getElementById("codingEditor");
    const consoleEl = document.getElementById("codingConsole");
    const stdinEl = document.getElementById("codingStdin");
    const runBtn = document.getElementById("runCodeBtn");
    const judgeBtn = document.getElementById("judgeCodeBtn");
    const resetBtn = document.getElementById("resetCodeBtn");
    const showSolBtn = document.getElementById("showSolutionBtn");
    const fillSolBtn = document.getElementById("fillSolutionBtn");
    const judgeBox = document.getElementById("judgeResultContainer");

    enableTabIndent(editor);

    editor.addEventListener("input", () => {
      if (mode === "exam" && examSession) {
        examSession.codeDrafts[q.id] = editor.value;
      } else {
        practiceState.codeDrafts[q.id] = editor.value;
      }
    });

    resetBtn.addEventListener("click", () => {
      editor.value = q.starterCode || "";
      if (mode === "exam" && examSession) examSession.codeDrafts[q.id] = editor.value;
      else practiceState.codeDrafts[q.id] = editor.value;
      showToast("已重置為初始程式碼範本");
    });

    runBtn.addEventListener("click", async () => {
      runBtn.disabled = true;
      runBtn.textContent = "⏳ 執行中...";
      consoleEl.classList.remove("has-error");
      consoleEl.textContent = "正在執行 Python 程式...";
      const res = await window.PythonEngine.run({
        code: editor.value,
        stdin: stdinEl ? stdinEl.value : "",
        turtleTargetId: q.codingMode === "turtle" ? "turtleCanvasStage" : null,
        silentPrompt: false
      });
      if (res.ok) {
        consoleEl.textContent = res.output || (q.codingMode === "turtle" ? "✓ 繪圖執行完成！請檢視左側畫布。" : "(程式執行完成，無標準輸出)");
      } else {
        consoleEl.classList.add("has-error");
        consoleEl.textContent = (res.output ? res.output + "\n" : "") + res.error;
      }
      runBtn.disabled = false;
      runBtn.textContent = "▶ 運行程式";
    });

    if (judgeBtn) {
      judgeBtn.addEventListener("click", async () => {
        judgeBtn.disabled = true;
        judgeBox.innerHTML = '<div class="explanation-box">⏳ 正在自動評測所有測試案例...</div>';
        const code = editor.value;

        if (q.codingMode === "turtle" && Array.isArray(q.turtleChecks) && q.turtleChecks.length > 0) {
          const runRes = await window.PythonEngine.run({
            code: code,
            turtleTargetId: "turtleCanvasStage",
            silentPrompt: true
          });
          const checkRes = evaluateTurtleChecks(code, q.turtleChecks);
          const allOk = runRes.ok && checkRes.allPassed;
          consoleEl.classList.toggle("has-error", !runRes.ok);
          consoleEl.textContent = runRes.ok ? "✓ Turtle 繪圖程式無語法與執行錯誤！" : runRes.error;

          recordAttempt(q, allOk, null, code);
          practiceState.sessionAnswers[q.id] = { submitted: true, isCorrect: allOk };

          judgeBox.innerHTML =
            '<div class="explanation-box ' + (allOk ? "is-correct" : "is-wrong") + '">' +
              '<div class="explanation-title">' +
                (allOk
                  ? "🎉 評測通過！畫布執行正常且符合全部 " + checkRes.total + " 項核心要點"
                  : "⚠️ 通過 " + checkRes.passed + " / " + checkRes.total + " 項核心要點" + (!runRes.ok ? "（程式執行報錯）" : "")) +
              '</div>' +
              '<div class="test-results-list">' +
                checkRes.results
                  .map((r) => '<div class="test-case-row ' + (r.pass ? "pass" : "fail") + '"><span>' + (r.pass ? "✅" : "❌") + " " + escapeHtml(r.label) + '</span><span>' + (r.pass ? "符合" : "未檢測到") + '</span></div>')
                  .join("") +
              '</div>' +
            '</div>';
        } else if (Array.isArray(q.testCases) && q.testCases.length > 0) {
          const jRes = await window.PythonEngine.judge(code, q.testCases);
          recordAttempt(q, jRes.allPassed, null, code);
          practiceState.sessionAnswers[q.id] = { submitted: true, isCorrect: jRes.allPassed };

          judgeBox.innerHTML =
            '<div class="explanation-box ' + (jRes.allPassed ? "is-correct" : "is-wrong") + '">' +
              '<div class="explanation-title">' +
                (jRes.allPassed
                  ? "🎉 Accepted！全部 " + jRes.total + " 組測試案例通過！"
                  : "❌ 通過 " + jRes.passed + " / " + jRes.total + " 組測試案例，請檢查邏輯或輸出格式") +
              '</div>' +
              '<div class="test-results-list">' +
                jRes.results
                  .map(
                    (r) =>
                      '<div class="test-case-row ' + (r.pass ? "pass" : "fail") + '">' +
                        '<div style="flex:1">' +
                          '<strong>測試點 #' + r.index + '</strong> ' + (r.pass ? "✅ 通過" : "❌ 未通過") +
                          '<div style="font-size:12.5px;margin-top:4px;font-family:Consolas,monospace;">' +
                            '輸入：' + escapeHtml(r.input.replace(/\n/g, " ↵ ")) + ' ｜ 預期：' + escapeHtml(r.expected) + ' ｜ 實際：' + escapeHtml(r.actual) +
                          '</div>' +
                        '</div>' +
                      '</div>'
                  )
                  .join("") +
              '</div>' +
            '</div>';
        } else {
          // Real exam coding question: execute code in browser and show official rubric for self-verification
          const runRes = await window.PythonEngine.run({
            code: code,
            stdin: stdinEl ? stdinEl.value : "",
            turtleTargetId: q.codingMode === "turtle" ? "turtleCanvasStage" : null,
            silentPrompt: false
          });
          consoleEl.classList.toggle("has-error", !runRes.ok);
          consoleEl.textContent = runRes.ok
            ? (runRes.output || (q.codingMode === "turtle" ? "✓ Turtle 繪圖完成！請檢視左側畫布效果。" : "(執行成功，無輸出)"))
            : runRes.error;
          recordAttempt(q, runRes.ok, null, code);
          practiceState.sessionAnswers[q.id] = { submitted: true, isCorrect: runRes.ok };

          judgeBox.innerHTML =
            '<div class="explanation-box ' + (runRes.ok ? "is-correct" : "is-wrong") + '">' +
              '<div class="explanation-title">' +
                (runRes.ok ? "✅ 程式運行無誤！已記錄練習進度（建議點開「參考解答與評分標準」核對細則）" : "❌ 程式執行發生錯誤，請檢查語法後重試") +
              '</div>' +
            '</div>';
        }

        judgeBtn.disabled = false;
      });
    }

    if (showSolBtn) {
      showSolBtn.addEventListener("click", () => {
        const box = document.getElementById("solutionContainer");
        box.style.display = box.style.display === "none" ? "block" : "none";
      });
    }

    if (fillSolBtn) {
      fillSolBtn.addEventListener("click", () => {
        const cleanCode = extractExecutableSolution(q.solution);
        editor.value = cleanCode || q.solution;
        practiceState.codeDrafts[q.id] = editor.value;
        showToast("已將參考程序填入編輯器，可點擊「▶ 運行程式」體驗");
      });
    }
  }

  // ==================== View 3: Mock Exam Mode ====================
  const EXAM_PRESETS = {
    level1: {
      title: "Python 1級全真模擬考（標準卷）",
      desc: "嚴格模擬中國電子學會 Python 1級考卷：25 單選（50分）+ 10 判斷（20分）+ 2 編程/Turtle（30分），限時 60 分鐘。",
      levelTag: "Python 1級",
      tagCls: "tag-l1",
      durationSec: 60 * 60,
      singleCount: 25,
      singlePoints: 2,
      tfCount: 10,
      tfPoints: 2,
      codingCount: 2,
      codingPoints: 15,
      levelFilter: 1
    },
    level2: {
      title: "Python 2級全真模擬考（標準卷）",
      desc: "嚴格模擬中國電子學會 Python 2級考卷：25 單選（50分）+ 10 判斷（20分）+ 2 編程實操（30分），限時 60 分鐘。",
      levelTag: "Python 2級",
      tagCls: "tag-l2",
      durationSec: 60 * 60,
      singleCount: 25,
      singlePoints: 2,
      tfCount: 10,
      tfPoints: 2,
      codingCount: 2,
      codingPoints: 15,
      levelFilter: 2
    },
    mixed: {
      title: "指導教師 1-2 級綜合模擬卷",
      desc: "一、二級考點全面混合抽題：25 單選 + 10 判斷 + 2 編程實操（1題一級 + 1題二級），總分 100 分，限時 60 分鐘。",
      levelTag: "1-2級綜合",
      tagCls: "tag-teacher",
      durationSec: 60 * 60,
      singleCount: 25,
      singlePoints: 2,
      tfCount: 10,
      tfPoints: 2,
      codingCount: 2,
      codingPoints: 15,
      levelFilter: "mixed"
    },
    quick: {
      title: "20 分鐘快速模擬測驗",
      desc: "適合碎片時間練手：10 單選（50分）+ 5 判斷（20分）+ 1 編程（30分），總分 100 分，限時 20 分鐘。",
      levelTag: "快速測驗",
      tagCls: "tag-type",
      durationSec: 20 * 60,
      singleCount: 10,
      singlePoints: 5,
      tfCount: 5,
      tfPoints: 4,
      codingCount: 1,
      codingPoints: 30,
      levelFilter: "mixed"
    }
  };

  function startExam(presetKey) {
    const preset = EXAM_PRESETS[presetKey];
    if (!preset) return;
    const all = getAllQuestions().filter((q) => preset.levelFilter === "mixed" || q.level === preset.levelFilter);
    const singles = shuffleArray(all.filter((q) => q.type === "single")).slice(0, preset.singleCount);
    const tfs = shuffleArray(all.filter((q) => q.type === "truefalse")).slice(0, preset.tfCount);

    let codings;
    if (preset.levelFilter === "mixed" && preset.codingCount === 2) {
      const c1 = shuffleArray(all.filter((q) => q.type === "coding" && q.level === 1)).slice(0, 1);
      const c2 = shuffleArray(all.filter((q) => q.type === "coding" && q.level === 2)).slice(0, 1);
      codings = [...c1, ...c2];
    } else if (preset.levelFilter === 1 && preset.codingCount === 2) {
      // Ensure 1 math OJ + 1 turtle drawing just like real CIE Level 1 exam!
      const oj = shuffleArray(all.filter((q) => q.type === "coding" && q.codingMode === "oj")).slice(0, 1);
      const tu = shuffleArray(all.filter((q) => q.type === "coding" && q.codingMode === "turtle")).slice(0, 1);
      codings = [...oj, ...tu];
    } else {
      codings = shuffleArray(all.filter((q) => q.type === "coding")).slice(0, preset.codingCount);
    }

    const questions = [
      ...singles.map((q) => ({ q, points: preset.singlePoints })),
      ...tfs.map((q) => ({ q, points: preset.tfPoints })),
      ...codings.map((q) => ({ q, points: preset.codingPoints }))
    ];

    if (examTimerId) clearInterval(examTimerId);

    examSession = {
      presetKey,
      title: preset.title,
      totalDurationSec: preset.durationSec,
      remainingSec: preset.durationSec,
      questions,
      index: 0,
      answers: {}, // qId -> optionIndex
      codeDrafts: {}, // qId -> code string
      flagged: {},
      submitted: false,
      report: null
    };

    codings.forEach((c) => {
      examSession.codeDrafts[c.id] = c.starterCode || "";
    });

    examTimerId = setInterval(() => {
      if (!examSession || examSession.submitted) {
        clearInterval(examTimerId);
        return;
      }
      examSession.remainingSec--;
      const timerEl = document.getElementById("examTimerDisplay");
      if (timerEl) {
        timerEl.textContent = formatDuration(Math.max(0, examSession.remainingSec));
        timerEl.classList.toggle("urgent", examSession.remainingSec <= 300);
      }
      if (examSession.remainingSec <= 0) {
        clearInterval(examTimerId);
        showToast("考試時間到！系統已自動交卷並評分");
        submitExam();
      }
    }, 1000);

    renderCurrentView();
  }

  function startRealPaperExam(paperId) {
    const meta = getRealPapers().find((p) => p.paperId === paperId);
    if (!meta) return;
    const qs = getAllQuestions().filter((q) => q.paperId === paperId);
    if (qs.length === 0) return;

    const singles = qs.filter((q) => q.type === "single");
    const tfs = qs.filter((q) => q.type === "truefalse");
    const codings = qs.filter((q) => q.type === "coding");

    const objPoints = 2;
    const objTotalPts = (singles.length + tfs.length) * objPoints;
    const remainPts = Math.max(0, 100 - objTotalPts);
    const codingEach = codings.length > 0 ? Math.floor(remainPts / codings.length) : 0;
    const codingExtra = codings.length > 0 ? remainPts - codingEach * codings.length : 0;

    const questions = [
      ...singles.map((q) => ({ q, points: objPoints })),
      ...tfs.map((q) => ({ q, points: objPoints })),
      ...codings.map((q, idx) => ({ q, points: codingEach + (idx === codings.length - 1 ? codingExtra : 0) }))
    ];

    if (examTimerId) clearInterval(examTimerId);

    const durationSec = 60 * 60;
    examSession = {
      presetKey: paperId,
      title: "【歷年真題】" + meta.title,
      totalDurationSec: durationSec,
      remainingSec: durationSec,
      questions,
      index: 0,
      answers: {},
      codeDrafts: {},
      flagged: {},
      submitted: false,
      report: null
    };

    codings.forEach((c) => {
      examSession.codeDrafts[c.id] = c.starterCode || "";
    });

    examTimerId = setInterval(() => {
      if (!examSession || examSession.submitted) {
        clearInterval(examTimerId);
        return;
      }
      examSession.remainingSec--;
      const timerEl = document.getElementById("examTimerDisplay");
      if (timerEl) {
        timerEl.textContent = formatDuration(Math.max(0, examSession.remainingSec));
        timerEl.classList.toggle("urgent", examSession.remainingSec <= 300);
      }
      if (examSession.remainingSec <= 0) {
        clearInterval(examTimerId);
        showToast("考試時間到！系統已自動交卷並評分");
        submitExam();
      }
    }, 1000);

    renderCurrentView();
  }

  async function submitExam() {
    if (!examSession || examSession.submitted) return;
    if (examTimerId) clearInterval(examTimerId);

    // Show grading feedback
    const area = document.getElementById("contentArea");
    area.innerHTML =
      '<div class="card empty-state">' +
        '<div class="empty-state-icon">⚙️</div>' +
        '<h3>正在自動閱卷與運行編程題測試用例...</h3>' +
        '<p>請稍候片刻，系統正在為您生成考點診斷報告。</p>' +
      '</div>';

    let totalScore = 0;
    let maxScore = 0;
    let objCorrect = 0;
    let objTotal = 0;
    let codingScore = 0;
    let codingMax = 0;
    const topicBreakdown = {};
    const details = [];

    for (const item of examSession.questions) {
      const q = item.q;
      const pts = item.points;
      maxScore += pts;
      if (!topicBreakdown[q.topic]) topicBreakdown[q.topic] = { earned: 0, max: 0 };
      topicBreakdown[q.topic].max += pts;

      if (q.type === "coding") {
        codingMax += pts;
        const code = examSession.codeDrafts[q.id] || "";
        let earned = 0;
        let passedAll = false;
        let detailText = "";

    if (code.trim() === (q.starterCode || "").trim() || !code.trim()) {
          detailText = "未作答";
        } else if (q.codingMode === "turtle" && Array.isArray(q.turtleChecks) && q.turtleChecks.length > 0) {
          const checkRes = evaluateTurtleChecks(code, q.turtleChecks);
          earned = Math.round((checkRes.passed / Math.max(1, checkRes.total)) * pts);
          passedAll = checkRes.allPassed;
          detailText = "符合 " + checkRes.passed + "/" + checkRes.total + " 項繪圖要點";
        } else if (Array.isArray(q.testCases) && q.testCases.length > 0) {
          if (window.PythonEngine.isReady()) {
            const jRes = await window.PythonEngine.judge(code, q.testCases);
            earned = Math.round((jRes.passed / Math.max(1, jRes.total)) * pts);
            passedAll = jRes.allPassed;
            detailText = "通過 " + jRes.passed + "/" + jRes.total + " 組測試點";
          } else {
            detailText = "離線模式未執行自動評測（請對照參考解答自評）";
          }
        } else {
          // Real exam coding question without OJ test cases: syntax/runtime check + self-grade guidance
          if (window.PythonEngine.isReady()) {
            const runRes = await window.PythonEngine.run({ code: code, stdin: "1\n2\n3\n0", silentPrompt: true, timeoutMs: 3000 });
            if (runRes.ok) {
              earned = pts;
              passedAll = true;
              detailText = "程式可正常執行（暫計滿分，建議點開下方官方參考程序與評分標準覆核）";
            } else {
              earned = Math.round(pts * 0.4);
              passedAll = false;
              detailText = "已作答但測試輸入下執行報錯（請對照下方參考程序覆核）";
            }
          } else {
            earned = Math.round(pts * 0.5);
            detailText = "已提交程式碼（請對照下方官方參考程序與評分標準自評）";
          }
        }

        codingScore += earned;
        totalScore += earned;
        topicBreakdown[q.topic].earned += earned;
        recordAttempt(q, passedAll, null, code);
        details.push({ q, pts, earned, isCorrect: passedAll, detailText, userCode: code });
      } else {
        objTotal++;
        const ans = examSession.answers[q.id];
        const ok = ans === q.answer;
        if (ok) {
          objCorrect++;
          totalScore += pts;
          topicBreakdown[q.topic].earned += pts;
        }
        recordAttempt(q, ok, ans);
        details.push({ q, pts, earned: ok ? pts : 0, isCorrect: ok, userAnswer: ans });
      }
    }

    const durationSec = Math.max(1, examSession.totalDurationSec - examSession.remainingSec);
    examSession.submitted = true;
    examSession.report = {
      totalScore,
      maxScore,
      objCorrect,
      objTotal,
      codingScore,
      codingMax,
      durationSec,
      topicBreakdown,
      details
    };

    const now = new Date();
    const dateStr =
      todayStr() + " " + String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");

    state.examHistory.unshift({
      id: "EX-" + Date.now(),
      title: examSession.title,
      date: dateStr,
      score: totalScore,
      total: maxScore,
      durationSec,
      correctObj: objCorrect,
      totalObj: objTotal,
      codingScore
    });
    if (state.examHistory.length > 30) state.examHistory = state.examHistory.slice(0, 30);
    saveState();

    renderExam(area);
  }

  function renderExam(area) {
    // 1. Exam Lobby
    if (!examSession) {
      const cardsHtml = Object.keys(EXAM_PRESETS)
        .map((key) => {
          const p = EXAM_PRESETS[key];
          return (
            '<div class="card" style="display:flex;flex-direction:column;justify-content:space-between;gap:14px;">' +
              '<div>' +
                '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">' +
                  '<span class="tag ' + p.tagCls + '">' + p.levelTag + '</span>' +
                  '<span style="font-size:12.5px;color:var(--text-muted)">⏱️ ' + Math.round(p.durationSec / 60) + ' 分鐘 · 滿分 100 分</span>' +
                '</div>' +
                '<h3 style="font-size:16px;margin-bottom:8px;">' + escapeHtml(p.title) + '</h3>' +
                '<p style="font-size:13.5px;color:var(--text-secondary);">' + escapeHtml(p.desc) + '</p>' +
              '</div>' +
              '<button class="btn btn-primary" data-start-exam="' + key + '">開始模擬考試 →</button>' +
            '</div>'
          );
        })
        .join("");

      const historyHtml =
        state.examHistory.length === 0
          ? '<p style="color:var(--text-muted);font-size:13.5px;">尚無模擬考成績紀錄。</p>'
          : '<table class="ref-table"><thead><tr><th>試卷名稱</th><th>日期時間</th><th>客觀題</th><th>編程題</th><th>總分</th><th>狀態</th></tr></thead><tbody>' +
            state.examHistory
              .map((h) => {
                const pass = h.score >= 60;
                return (
                  '<tr>' +
                    '<td><strong>' + escapeHtml(h.title) + '</strong></td>' +
                    '<td>' + escapeHtml(h.date) + '</td>' +
                    '<td>' + h.correctObj + ' / ' + h.totalObj + '</td>' +
                    '<td>' + h.codingScore + ' 分</td>' +
                    '<td><strong style="color:' + (pass ? "var(--success)" : "var(--danger)") + '">' + h.score + ' / ' + h.total + '</strong></td>' +
                    '<td><span class="tag ' + (pass ? "tag-l1" : "tag-teacher") + '">' + (h.score >= 90 ? "優秀" : pass ? "合格" : "未及格") + '</span></td>' +
                  '</tr>'
                );
              })
              .join("") +
            '</tbody></table>';

      const allPapers = getRealPapers();
      const l1PapersCount = allPapers.filter((p) => p.level === 1).length;
      const l2PapersCount = allPapers.filter((p) => p.level === 2).length;
      const visiblePapers = allPapers.filter((p) => String(p.level) === String(examPapersTab));

      const realPapersHtml =
        '<div class="card" style="margin-bottom:22px;">' +
          '<div class="card-header" style="flex-wrap:wrap;">' +
            '<div class="card-title">📜 歷年官方真題整套模擬（共 ' + allPapers.length + ' 套｜2019–2025年9月）</div>' +
            '<div class="tabs-bar" style="margin-bottom:0;">' +
              '<button class="tab-btn' + (examPapersTab === "1" ? " active" : "") + '" data-eptab="1">🟢 Python 1級真題 (' + l1PapersCount + '套)</button>' +
              '<button class="tab-btn' + (examPapersTab === "2" ? " active" : "") + '" data-eptab="2">🟣 Python 2級真題 (' + l2PapersCount + '套)</button>' +
            '</div>' +
          '</div>' +
          '<div class="paper-grid">' +
            visiblePapers
              .map(
                (p) =>
                  '<div class="paper-card">' +
                    '<div>' +
                      '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                        '<span class="tag tag-l' + p.level + '">Python ' + p.level + '級</span>' +
                        '<span style="font-size:12px;color:var(--text-muted)">共 ' + p.total + ' 題</span>' +
                      '</div>' +
                      '<div style="font-weight:700;font-size:14.5px;margin-bottom:4px;">' + escapeHtml(p.title) + '</div>' +
                      '<div style="font-size:12.5px;color:var(--text-muted);">單選 ' + p.single + ' · 判斷 ' + p.truefalse + ' · 編程 ' + p.coding + '</div>' +
                    '</div>' +
                    '<div style="display:flex;gap:8px;margin-top:4px;">' +
                      '<button class="btn btn-sm btn-primary" style="flex:1;" data-start-real-exam="' + escapeHtml(p.paperId) + '">📝 60分模擬考</button>' +
                      '<button class="btn btn-sm btn-outline" data-practice-paper="' + escapeHtml(p.paperId) + '">🎯 整卷刷題</button>' +
                    '</div>' +
                  '</div>'
              )
              .join("") +
          '</div>' +
        '</div>';

      area.innerHTML =
        '<div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:22px;">' + cardsHtml + '</div>' +
        realPapersHtml +
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">📊 歷史模擬考成績單</div></div>' +
          '<div style="overflow-x:auto;">' + historyHtml + '</div>' +
        '</div>';

      area.querySelectorAll("[data-start-exam]").forEach((btn) => {
        btn.addEventListener("click", () => startExam(btn.dataset.startExam));
      });
      area.querySelectorAll("[data-eptab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          examPapersTab = btn.dataset.eptab;
          renderExam(area);
        });
      });
      area.querySelectorAll("[data-start-real-exam]").forEach((btn) => {
        btn.addEventListener("click", () => startRealPaperExam(btn.dataset.startRealExam));
      });
      area.querySelectorAll("[data-practice-paper]").forEach((btn) => {
        btn.addEventListener("click", () => {
          practiceState.source = "all";
          practiceState.paperId = btn.dataset.practicePaper;
          practiceState.level = "all";
          practiceState.type = "all";
          practiceState.topic = "all";
          practiceState.scope = "all";
          rebuildPracticeList();
          doNavigate("practice");
        });
      });
      return;
    }

    // 2. Exam Report View
    if (examSession.submitted && examSession.report) {
      const r = examSession.report;
      const pass = r.totalScore >= 60;
      const badge = r.totalScore >= 90 ? "🏆 優秀通過" : pass ? "✅ 成績合格" : "⚠️ 尚未及格（建議強化錯題）";

      const topicRows = Object.keys(r.topicBreakdown)
        .map((t) => {
          const tb = r.topicBreakdown[t];
          const pct = tb.max > 0 ? Math.round((tb.earned / tb.max) * 100) : 0;
          return (
            '<div style="margin-bottom:10px;">' +
              '<div class="topic-row-top"><span>' + escapeHtml(t) + '</span><span>' + tb.earned + ' / ' + tb.max + ' 分 (' + pct + '%)</span></div>' +
              '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>' +
            '</div>'
          );
        })
        .join("");

      const reviewHtml = r.details
        .map((d, idx) => {
          const q = d.q;
          const keys = q.type === "truefalse" ? ["對", "錯"] : ["A", "B", "C", "D"];
          return (
            '<div style="padding:14px 16px;border:1px solid ' + (d.isCorrect ? "#bbf7d0" : "#fecaca") + ';background:' + (d.isCorrect ? "#f0fdf4" : "#fef2f2") + ';border-radius:12px;margin-bottom:12px;">' +
              '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap;">' +
                '<div><strong>第 ' + (idx + 1) + ' 題</strong> · <span class="tag tag-type">' + typeLabel(q.type, q.codingMode) + '</span> <span class="tag tag-topic">' + escapeHtml(q.topic) + '</span></div>' +
                '<strong>' + (d.isCorrect ? "✅" : "❌") + ' 得分：' + d.earned + ' / ' + d.pts + '</strong>' +
              '</div>' +
              '<div style="font-size:14px;font-weight:600;margin-bottom:6px;white-space:pre-wrap;">' + formatInlineCode(q.stem) + '</div>' +
              (q.type === "coding"
                ? '<div style="font-size:13px;color:var(--text-secondary);">評測結果：' + escapeHtml(d.detailText) + '</div>' +
                  '<details style="margin-top:6px;"><summary style="cursor:pointer;font-size:13px;color:var(--primary);font-weight:600;">查看參考解答與評分點</summary><pre class="code-block"><code>' + window.PythonEngine.highlightPython(q.solution) + '</code></pre><div style="font-size:13px;">' + formatInlineCode(q.rubric || "") + '</div></details>'
                : '<div style="font-size:13px;">您的作答：<strong>' + (d.userAnswer !== undefined ? keys[d.userAnswer] + " (" + escapeHtml(q.options[d.userAnswer]) + ")" : "未作答") + '</strong> ｜ 正確答案：<strong>' + keys[q.answer] + " (" + escapeHtml(q.options[q.answer]) + ')</strong></div>' +
                  '<div style="font-size:13px;color:var(--text-secondary);margin-top:4px;">解析：' + formatInlineCode(q.explanation) + '</div>') +
            '</div>'
          );
        })
        .join("");

      area.innerHTML =
        '<div class="card" style="margin-bottom:20px;text-align:center;padding:28px;">' +
          '<div style="font-size:14px;color:var(--text-muted);margin-bottom:6px;">' + escapeHtml(examSession.title) + '</div>' +
          '<div style="font-size:52px;font-weight:900;color:' + (pass ? "var(--success)" : "var(--danger)") + ';line-height:1.1;">' + r.totalScore + '<span style="font-size:20px;color:var(--text-muted)"> / ' + r.maxScore + ' 分</span></div>' +
          '<div style="margin:12px 0 18px;"><span class="tag ' + (pass ? "tag-l1" : "tag-teacher") + '" style="font-size:14px;padding:6px 14px;">' + badge + '</span></div>' +
          '<div style="display:flex;justify-content:center;gap:24px;flex-wrap:wrap;font-size:14px;color:var(--text-secondary);margin-bottom:20px;">' +
            '<span>客觀題答對：<strong>' + r.objCorrect + ' / ' + r.objTotal + '</strong></span>' +
            '<span>編程題得分：<strong>' + r.codingScore + ' / ' + r.codingMax + '</strong></span>' +
            '<span>考試耗時：<strong>' + formatDuration(r.durationSec) + '</strong></span>' +
          '</div>' +
          '<div style="display:flex;justify-content:center;gap:12px;flex-wrap:wrap;">' +
            '<button class="btn btn-primary" id="backLobbyBtn">返回模擬考場</button>' +
            '<button class="btn btn-outline" id="gotoWrongBtn">前往錯題本複習</button>' +
          '</div>' +
        '</div>' +

        '<div class="card" style="margin-bottom:20px;">' +
          '<div class="card-header"><div class="card-title">📈 本次考點得分分析</div></div>' +
          topicRows +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div class="card-title">🔍 全卷試題解析複盤</div></div>' +
          reviewHtml +
        '</div>';

      document.getElementById("backLobbyBtn").addEventListener("click", () => {
        examSession = null;
        renderExam(area);
      });
      document.getElementById("gotoWrongBtn").addEventListener("click", () => {
        examSession = null;
        doNavigate("wrongbook");
      });
      return;
    }

    // 3. Active Exam Interface
    const currentItem = examSession.questions[examSession.index];
    const q = currentItem.q;
    const answeredCount = examSession.questions.filter((it) => {
      if (it.q.type === "coding") {
        const d = (examSession.codeDrafts[it.q.id] || "").trim();
        return d && d !== (it.q.starterCode || "").trim();
      }
      return examSession.answers[it.q.id] !== undefined;
    }).length;

    const bodyHtml =
      q.type === "coding"
        ? buildCodingPracticeHtml(q, {}, "exam")
        : buildObjectivePracticeHtml(q, { answer: examSession.answers[q.id] }, true);

    const paletteHtml = examSession.questions
      .map((it, idx) => {
        let cls = "palette-item";
        if (idx === examSession.index) cls += " current";
        else if (it.q.type === "coding") {
          const d = (examSession.codeDrafts[it.q.id] || "").trim();
          if (d && d !== (it.q.starterCode || "").trim()) cls += " answered";
        } else if (examSession.answers[it.q.id] !== undefined) {
          cls += " answered";
        }
        if (examSession.flagged[it.q.id]) cls += " flagged";
        return '<button class="' + cls + '" data-eidx="' + idx + '">' + (idx + 1) + "</button>";
      })
      .join("");

    area.innerHTML =
      '<div class="exam-bar">' +
        '<div>' +
          '<div style="font-weight:700;font-size:15px;">' + escapeHtml(examSession.title) + '</div>' +
          '<div style="font-size:12.5px;color:#94a3b8;">已完成 ' + answeredCount + ' / ' + examSession.questions.length + ' 題</div>' +
        '</div>' +
        '<div class="exam-timer' + (examSession.remainingSec <= 300 ? " urgent" : "") + '">⏱️ <span id="examTimerDisplay">' + formatDuration(examSession.remainingSec) + '</span></div>' +
        '<div style="display:flex;gap:10px;">' +
          '<button class="btn btn-sm btn-outline" style="background:transparent;color:#e2e8f0;border-color:#475569;" id="quitExamBtn">放棄本場</button>' +
          '<button class="btn btn-sm btn-amber" id="submitExamBtn">📤 交卷評分</button>' +
        '</div>' +
      '</div>' +

      '<div class="practice-layout">' +
        '<div class="card">' +
          '<div class="question-meta">' +
            '<div class="question-tags">' +
              '<span style="font-weight:800;color:var(--primary)">第 ' + (examSession.index + 1) + ' 題</span>' +
              '<span class="tag tag-type">' + typeLabel(q.type, q.codingMode) + '（' + currentItem.points + ' 分）</span>' +
              '<span class="tag tag-l' + q.level + '">Python ' + q.level + '級</span>' +
            '</div>' +
            '<button class="btn btn-sm btn-outline" id="flagExamQBtn">' + (examSession.flagged[q.id] ? "🚩 已標記複查" : "⚑ 標記不確定") + '</button>' +
          '</div>' +

          '<div class="question-stem">' + formatInlineCode(q.stem) + '</div>' +
          (q.code ? '<pre class="code-block"><code>' + window.PythonEngine.highlightPython(q.code) + '</code></pre>' : '') +
          bodyHtml +

          '<div style="display:flex;justify-content:space-between;margin-top:18px;padding-top:14px;border-top:1px solid var(--border);">' +
            '<button class="btn btn-outline" id="examPrevBtn"' + (examSession.index === 0 ? " disabled" : "") + '>← 上一題</button>' +
            '<button class="btn btn-primary" id="examNextBtn"' + (examSession.index === examSession.questions.length - 1 ? " disabled" : "") + '>下一題 →</button>' +
          '</div>' +
        '</div>' +

        '<div class="card palette-card">' +
          '<div class="card-header" style="margin-bottom:10px;"><div class="card-title" style="font-size:14.5px;">📋 答題卡</div></div>' +
          '<div class="palette-grid">' + paletteHtml + '</div>' +
          '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px;font-size:12px;color:var(--text-muted);">' +
            '<span>🟦 已作答</span><span>⬜ 未作答</span><span>🟠 標記複查</span>' +
          '</div>' +
        '</div>' +
      '</div>';

    // Exam events
    area.querySelectorAll("[data-opt-idx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        examSession.answers[q.id] = Number(btn.dataset.optIdx);
        renderExam(area);
      });
    });

    if (q.type === "coding") {
      bindCodingEvents(q, "exam");
    }

    document.getElementById("flagExamQBtn").addEventListener("click", () => {
      examSession.flagged[q.id] = !examSession.flagged[q.id];
      renderExam(area);
    });
    document.getElementById("examPrevBtn").addEventListener("click", () => {
      if (examSession.index > 0) {
        examSession.index--;
        renderExam(area);
      }
    });
    document.getElementById("examNextBtn").addEventListener("click", () => {
      if (examSession.index < examSession.questions.length - 1) {
        examSession.index++;
        renderExam(area);
      }
    });
    area.querySelectorAll("[data-eidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        examSession.index = Number(btn.dataset.eidx);
        renderExam(area);
      });
    });
    document.getElementById("quitExamBtn").addEventListener("click", () => {
      openModal("放棄本次模擬考", "<p>確定要放棄本次模擬考並返回考場大廳嗎？本場作答紀錄將不會計入成績。</p>", [
        { label: "繼續考試", cls: "btn-outline", onClick: closeModal },
        {
          label: "確認放棄",
          cls: "btn-danger",
          onClick: () => {
            closeModal();
            if (examTimerId) clearInterval(examTimerId);
            examSession = null;
            renderExam(area);
          }
        }
      ]);
    });
    document.getElementById("submitExamBtn").addEventListener("click", () => {
      const unanswered = examSession.questions.length - answeredCount;
      openModal(
        "確認交卷並評分",
        "<p>您已完成 <strong>" +
          answeredCount +
          " / " +
          examSession.questions.length +
          "</strong> 題" +
          (unanswered > 0 ? "（尚有 <strong>" + unanswered + "</strong> 題未作答）" : "（全部已作答！）") +
          "。確定要立即交卷嗎？</p>",
        [
          { label: "再檢查一下", cls: "btn-outline", onClick: closeModal },
          {
            label: "確認交卷",
            cls: "btn-primary",
            onClick: () => {
              closeModal();
              submitExam();
            }
          }
        ]
      );
    });
  }

  // ==================== View 4: Python & Turtle Playground ====================
  function renderPlayground(area) {
    const presetButtons = PLAYGROUND_PRESETS.map(
      (p, i) => '<button class="btn btn-sm btn-outline" data-preset="' + i + '">' + escapeHtml(p.name) + "</button>"
    ).join("");

    area.innerHTML =
      '<div class="card" style="margin-bottom:18px;">' +
        '<div style="font-size:13px;font-weight:700;color:var(--text-secondary);margin-bottom:10px;">✨ 教學與備考範本（點擊一鍵載入）</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;">' + presetButtons + '</div>' +
      '</div>' +

      '<div class="card">' +
        '<div class="coding-workspace" style="margin-top:0;">' +
          '<div class="editor-shell">' +
            '<div class="editor-toolbar">' +
              '<span class="editor-title">🐍 Python 3 + Turtle 互動實驗室</span>' +
              '<div style="display:flex;gap:8px;">' +
                '<button class="btn btn-sm btn-success" id="pgRunBtn">▶ 運行程式</button>' +
                '<button class="btn btn-sm btn-outline" style="background:transparent;color:#cbd5e1;border-color:#475569;" id="pgClearBtn">🧹 清空畫布與輸出</button>' +
                '<button class="btn btn-sm btn-outline" style="background:transparent;color:#cbd5e1;border-color:#475569;" id="pgRetryEngineBtn">🔄 重載引擎</button>' +
              '</div>' +
            '</div>' +
            '<textarea class="code-editor" id="pgEditor" style="min-height:260px;" spellcheck="false">' + escapeHtml(playgroundState.code) + '</textarea>' +
          '</div>' +

          '<div class="runner-grid">' +
            '<div class="io-panel">' +
              '<div class="io-header"><span>🐢 Turtle 繪圖畫布</span><span style="font-size:11.5px;font-weight:400;">匯入 turtle 時自動渲染</span></div>' +
              '<div class="turtle-stage" id="pgTurtleCanvas"><span style="color:var(--text-muted);font-size:13px;">執行含 turtle 的程式碼後將在此顯示繪圖動畫</span></div>' +
            '</div>' +
            '<div style="display:flex;flex-direction:column;gap:12px;">' +
              '<div class="io-panel">' +
                '<div class="io-header"><span>⌨️ 標準輸入 (stdin，每次 input() 一行)</span></div>' +
                '<textarea class="stdin-input" id="pgStdin" placeholder="若程式有 input()，可預先填寫測試輸入（留空則彈窗詢問）">' + escapeHtml(playgroundState.stdin) + '</textarea>' +
              '</div>' +
              '<div class="io-panel" style="flex:1;">' +
                '<div class="io-header"><span>📟 控制台輸出 (stdout)</span></div>' +
                '<pre class="console-output' + (playgroundState.isError ? " has-error" : "") + '" id="pgConsole">' + escapeHtml(playgroundState.output || "點擊「▶ 運行程式」開始執行...") + '</pre>' +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    const editor = document.getElementById("pgEditor");
    const stdinEl = document.getElementById("pgStdin");
    const consoleEl = document.getElementById("pgConsole");
    const runBtn = document.getElementById("pgRunBtn");

    enableTabIndent(editor);
    editor.addEventListener("input", () => (playgroundState.code = editor.value));
    stdinEl.addEventListener("input", () => (playgroundState.stdin = stdinEl.value));

    area.querySelectorAll("[data-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const p = PLAYGROUND_PRESETS[Number(btn.dataset.preset)];
        playgroundState.code = p.code;
        playgroundState.stdin = p.stdin;
        editor.value = p.code;
        stdinEl.value = p.stdin;
        showToast("已載入範本：" + p.name);
      });
    });

    runBtn.addEventListener("click", async () => {
      runBtn.disabled = true;
      runBtn.textContent = "⏳ 執行中...";
      consoleEl.classList.remove("has-error");
      consoleEl.textContent = "執行中...";
      const usesTurtle = /turtle/.test(editor.value);
      const res = await window.PythonEngine.run({
        code: editor.value,
        stdin: stdinEl.value,
        turtleTargetId: usesTurtle ? "pgTurtleCanvas" : null,
        silentPrompt: false
      });
      playgroundState.isError = !res.ok;
      if (res.ok) {
        playgroundState.output = res.output || (usesTurtle ? "✓ Turtle 繪圖完成！" : "(程式執行完成，無輸出)");
      } else {
        playgroundState.output = (res.output ? res.output + "\n" : "") + res.error;
      }
      consoleEl.classList.toggle("has-error", playgroundState.isError);
      consoleEl.textContent = playgroundState.output;
      runBtn.disabled = false;
      runBtn.textContent = "▶ 運行程式";
    });

    document.getElementById("pgClearBtn").addEventListener("click", () => {
      document.getElementById("pgTurtleCanvas").innerHTML = '<span style="color:var(--text-muted);font-size:13px;">畫布已清空</span>';
      playgroundState.output = "";
      playgroundState.isError = false;
      consoleEl.classList.remove("has-error");
      consoleEl.textContent = "已清空輸出。";
    });

    document.getElementById("pgRetryEngineBtn").addEventListener("click", async () => {
      showToast("正在重新連線載入 Python 引擎...");
      const ok = await window.PythonEngine.init();
      showToast(ok ? "Python 3 引擎載入成功！" : "仍無法連線至 CDN，請檢查網路設定");
    });
  }

  // ==================== View 5: Wrong Book & Favorites ====================
  function renderWrongbook(area) {
    const all = getAllQuestions();
    const wrongList = all.filter((q) => state.wrongBook[q.id]);
    const favList = all.filter((q) => state.favorites.includes(q.id));
    const noteList = all.filter((q) => state.notes[q.id]);

    let source = wrongbookTab === "wrong" ? wrongList : wrongbookTab === "favorite" ? favList : noteList;
    if (wrongbookLevel !== "all") {
      source = source.filter((q) => String(q.level) === String(wrongbookLevel));
    }

    const listHtml =
      source.length === 0
        ? '<div class="empty-state"><div class="empty-state-icon">✨</div><h3>這裡目前空空如也</h3><p style="margin-top:6px;">' +
          (wrongbookTab === "wrong" ? "太棒了！目前沒有待複習的錯題。" : wrongbookTab === "favorite" ? "刷題時點擊右上角「☆ 收藏」即可收錄重點題目。" : "在任意題目下方寫下心得筆記，將會整理在這裡。") +
          "</p></div>"
        : source
            .map((q) => {
              const wb = state.wrongBook[q.id];
              return (
                '<div class="card" style="margin-bottom:12px;padding:16px 18px;">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px;">' +
                    '<div class="question-tags">' +
                      '<span class="tag tag-l' + q.level + '">Python ' + q.level + '級</span>' +
                      '<span class="tag tag-type">' + typeLabel(q.type, q.codingMode) + '</span>' +
                      '<span class="tag tag-topic">' + escapeHtml(q.topic) + '</span>' +
                      (wb ? '<span class="tag" style="background:var(--danger-soft);color:var(--danger)">答錯 ' + wb.wrongCount + ' 次</span>' : '') +
                    '</div>' +
                    '<div style="display:flex;gap:8px;">' +
                      '<button class="btn btn-sm btn-primary" data-redo-one="' + escapeHtml(q.id) + '">立即重做</button>' +
                      (wrongbookTab === "wrong"
                        ? '<button class="btn btn-sm btn-outline" data-master-id="' + escapeHtml(q.id) + '">✓ 標記已掌握</button>'
                        : '') +
                    '</div>' +
                  '</div>' +
                  '<div style="font-size:14.5px;font-weight:600;margin-bottom:6px;white-space:pre-wrap;">' + formatInlineCode(q.stem) + '</div>' +
                  (state.notes[q.id]
                    ? '<div style="margin-top:8px;padding:8px 12px;background:var(--amber-soft);border-radius:8px;font-size:13px;color:#78350f;"><strong>📝 個人筆記：</strong>' + escapeHtml(state.notes[q.id]) + '</div>'
                    : '') +
                '</div>'
              );
            })
            .join("");

    area.innerHTML =
      '<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;margin-bottom:16px;">' +
        '<div class="tabs-bar" style="margin-bottom:0;">' +
          '<button class="tab-btn' + (wrongbookTab === "wrong" ? " active" : "") + '" data-wtab="wrong">📌 錯題本 (' + wrongList.length + ')</button>' +
          '<button class="tab-btn' + (wrongbookTab === "favorite" ? " active" : "") + '" data-wtab="favorite">★ 我的收藏 (' + favList.length + ')</button>' +
          '<button class="tab-btn' + (wrongbookTab === "notes" ? " active" : "") + '" data-wtab="notes">📝 備考筆記 (' + noteList.length + ')</button>' +
        '</div>' +
        '<div style="display:flex;gap:10px;align-items:center;">' +
          '<select class="filter-select" id="wbLevelFilter">' +
            '<option value="all"' + (wrongbookLevel === "all" ? " selected" : "") + '>全部級別</option>' +
            '<option value="1"' + (wrongbookLevel === "1" ? " selected" : "") + '>Python 1級</option>' +
            '<option value="2"' + (wrongbookLevel === "2" ? " selected" : "") + '>Python 2級</option>' +
          '</select>' +
          (source.length > 0 ? '<button class="btn btn-sm btn-primary" id="practiceAllFilteredBtn">🚀 全部開始重練 (' + source.length + '題)</button>' : '') +
        '</div>' +
      '</div>' +
      listHtml;

    area.querySelectorAll("[data-wtab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        wrongbookTab = btn.dataset.wtab;
        renderWrongbook(area);
      });
    });
    document.getElementById("wbLevelFilter").addEventListener("change", (e) => {
      wrongbookLevel = e.target.value;
      renderWrongbook(area);
    });
    const pAll = document.getElementById("practiceAllFilteredBtn");
    if (pAll) {
      pAll.addEventListener("click", () => {
        practiceState.level = "all";
        practiceState.type = "all";
        practiceState.topic = "all";
        practiceState.scope = "all";
        practiceState.sessionAnswers = {};
        rebuildPracticeList(source.map((q) => q.id));
        doNavigate("practice");
      });
    }
    area.querySelectorAll("[data-redo-one]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.redoOne;
        delete practiceState.sessionAnswers[qid];
        rebuildPracticeList([qid]);
        doNavigate("practice");
      });
    });
    area.querySelectorAll("[data-master-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        delete state.wrongBook[btn.dataset.masterId];
        saveState();
        showToast("已標記掌握並移出錯題本");
        renderWrongbook(area);
      });
    });
  }

  // ==================== View 6: Syllabus Cheat Sheet ====================
  function renderSyllabus(area) {
    const S = window.CIE_SYLLABUS_DATA;
    let body = "";

    if (syllabusTab === "overview") {
      body =
        '<div class="card" style="margin-bottom:18px;">' +
          '<div class="card-header"><div class="card-title">📋 ' + escapeHtml(S.overview.title) + '</div><span class="tag tag-type">' + S.overview.examTime + ' · ' + S.overview.totalScore + '</span></div>' +
          '<table class="ref-table"><thead><tr><th>題型</th><th>常規題量</th><th>分值佔比</th><th>核心考查方向</th></tr></thead><tbody>' +
            S.overview.structure.map((r) => '<tr><td><strong>' + r.part + '</strong></td><td>' + r.count + '</td><td>' + r.score + '</td><td>' + r.focus + '</td></tr>').join("") +
          '</tbody></table>' +
        '</div>' +
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">🟢 Python 1級核心考綱詳解</div></div>' +
          S.level1
            .map(
              (sec) =>
                '<div style="padding:12px 0;border-bottom:1px solid var(--border);">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                    '<strong style="color:var(--l1-color);">' + escapeHtml(sec.topic) + '</strong>' +
                    '<button class="btn btn-sm btn-outline" data-syl-level="1" data-syl-topic="' + escapeHtml(sec.topic) + '">練習本考點 →</button>' +
                  '</div>' +
                  '<ul style="padding-left:20px;font-size:13.5px;color:var(--text-secondary);">' +
                    sec.points.map((pt) => '<li style="margin-bottom:4px;">' + escapeHtml(pt) + '</li>').join("") +
                  '</ul>' +
                '</div>'
            )
            .join("") +
        '</div>';
    } else if (syllabusTab === "level2") {
      body =
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">🟣 Python 2級核心考綱詳解</div></div>' +
          S.level2
            .map(
              (sec) =>
                '<div style="padding:12px 0;border-bottom:1px solid var(--border);">' +
                  '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">' +
                    '<strong style="color:var(--l2-color);">' + escapeHtml(sec.topic) + '</strong>' +
                    '<button class="btn btn-sm btn-outline" data-syl-level="2" data-syl-topic="' + escapeHtml(sec.topic) + '">練習本考點 →</button>' +
                  '</div>' +
                  '<ul style="padding-left:20px;font-size:13.5px;color:var(--text-secondary);">' +
                    sec.points.map((pt) => '<li style="margin-bottom:4px;">' + escapeHtml(pt) + '</li>').join("") +
                  '</ul>' +
                '</div>'
            )
            .join("") +
        '</div>';
    } else if (syllabusTab === "turtle") {
      body =
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">🐢 Turtle 海龜繪圖高頻指令速查表</div></div>' +
          '<table class="ref-table"><thead><tr><th>指令與縮寫</th><th>功能說明</th></tr></thead><tbody>' +
            S.turtleCheatSheet.map((r) => '<tr><td><code class="code-inline">' + escapeHtml(r.cmd) + '</code></td><td>' + escapeHtml(r.desc) + '</td></tr>').join("") +
          '</tbody></table>' +
        '</div>';
    } else if (syllabusTab === "types") {
      body =
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">📦 Python 二級六大內建資料型別對照表</div></div>' +
          '<div style="overflow-x:auto;"><table class="ref-table"><thead><tr><th>資料型別</th><th>定義語法</th><th>可變性</th><th>有序/索引</th><th>元素重複</th><th>考點提醒</th></tr></thead><tbody>' +
            S.dataTypesCompare.map((r) => '<tr><td><strong>' + escapeHtml(r.type) + '</strong></td><td><code class="code-inline">' + escapeHtml(r.literal) + '</code></td><td>' + r.mutable + '</td><td>' + r.ordered + '</td><td>' + r.dup + '</td><td>' + r.note + '</td></tr>').join("") +
          '</tbody></table></div>' +
        '</div>';
    }

    area.innerHTML =
      '<div class="tabs-bar">' +
        '<button class="tab-btn' + (syllabusTab === "overview" ? " active" : "") + '" data-stab="overview">🟢 考制與一級考綱</button>' +
        '<button class="tab-btn' + (syllabusTab === "level2" ? " active" : "") + '" data-stab="level2">🟣 二級考綱詳解</button>' +
        '<button class="tab-btn' + (syllabusTab === "turtle" ? " active" : "") + '" data-stab="turtle">🐢 Turtle 指令速查</button>' +
        '<button class="tab-btn' + (syllabusTab === "types" ? " active" : "") + '" data-stab="types">📦 六大資料型別對照</button>' +
      '</div>' +
      body;

    area.querySelectorAll("[data-stab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        syllabusTab = btn.dataset.stab;
        renderSyllabus(area);
      });
    });
    area.querySelectorAll("[data-syl-topic]").forEach((btn) => {
      btn.addEventListener("click", () => {
        practiceState.level = btn.dataset.sylLevel;
        practiceState.topic = btn.dataset.sylTopic;
        practiceState.type = "all";
        practiceState.scope = "all";
        rebuildPracticeList();
        doNavigate("practice");
      });
    });
  }

  // ==================== View 7: Data & Custom Questions Management ====================
  function renderManage(area) {
    area.innerHTML =
      '<div class="two-col">' +
        '<div style="display:flex;flex-direction:column;gap:20px;">' +
          '<div class="card">' +
            '<div class="card-header"><div class="card-title">💾 學習進度備份與還原</div></div>' +
            '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:14px;">所有刷題紀錄、錯題本、收藏、筆記、模擬考成績與自訂題目皆儲存在本機瀏覽器。您可隨時匯出 JSON 檔案備份或跨電腦還原。</p>' +
            '<div style="display:flex;gap:10px;flex-wrap:wrap;">' +
              '<button class="btn btn-primary" id="exportBackupBtn">⬇️ 匯出完整備份 (.json)</button>' +
              '<label class="btn btn-outline" style="cursor:pointer;">⬆️ 匯入備份檔案<input type="file" id="importBackupInput" accept=".json" style="display:none;" /></label>' +
            '</div>' +
          '</div>' +

          '<div class="card">' +
            '<div class="card-header"><div class="card-title">📥 批次匯入自訂題庫 (JSON)</div></div>' +
            '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:10px;">若您手邊有歷年真題，可依 JSON 格式批次匯入至平臺（目前已收錄自訂題目：<strong>' + (state.customQuestions || []).length + '</strong> 題）。</p>' +
            '<textarea class="note-textarea" id="bulkJsonInput" style="min-height:120px;font-family:Consolas,monospace;font-size:12.5px;" placeholder=\'[{"level":1,"type":"single","topic":"變數與命名規則","stem":"題幹...","options":["A","B","C","D"],"answer":0,"explanation":"解析..."}]\'></textarea>' +
            '<div style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap;">' +
              '<button class="btn btn-sm btn-primary" id="importCustomQBtn">匯入 JSON 題目</button>' +
              '<button class="btn btn-sm btn-outline" id="fillSampleJsonBtn">填入格式範例</button>' +
            '</div>' +
          '</div>' +

          '<div class="card" style="border-color:#fecaca;">' +
            '<div class="card-header"><div class="card-title" style="color:var(--danger);">⚠️ 重置學習紀錄</div></div>' +
            '<p style="font-size:13.5px;color:var(--text-secondary);margin-bottom:12px;">清空所有刷題歷史、錯題本與模擬考成績（內建題庫不受影響）。</p>' +
            '<button class="btn btn-sm btn-danger" id="resetAllDataBtn">清空全部學習進度</button>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header"><div class="card-title">➕ 快速新增單道自訂題目</div></div>' +
          '<form id="addCustomQForm" style="display:flex;flex-direction:column;gap:12px;font-size:13.5px;">' +
            '<div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">' +
              '<div><label style="display:block;font-weight:600;margin-bottom:4px;">級別</label><select class="filter-select" id="cqLevel" style="width:100%"><option value="1">Python 1級</option><option value="2">Python 2級</option></select></div>' +
              '<div><label style="display:block;font-weight:600;margin-bottom:4px;">題型</label><select class="filter-select" id="cqType" style="width:100%"><option value="single">單選題</option><option value="truefalse">判斷題</option></select></div>' +
            '</div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">知識點標籤</label><input class="text-input" id="cqTopic" style="width:100%" value="自訂練習題" required /></div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">題幹內容</label><textarea class="note-textarea" id="cqStem" required placeholder="請輸入題目敘述..."></textarea></div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">程式碼片段（選填）</label><textarea class="note-textarea" id="cqCode" style="font-family:Consolas,monospace;" placeholder="若有程式碼可貼於此處..."></textarea></div>' +
            '<div id="cqOptionsWrap">' +
              '<label style="display:block;font-weight:600;margin-bottom:4px;">四個選項（單選題）</label>' +
              '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">' +
                '<input class="text-input" id="cqOpt0" placeholder="選項 A" />' +
                '<input class="text-input" id="cqOpt1" placeholder="選項 B" />' +
                '<input class="text-input" id="cqOpt2" placeholder="選項 C" />' +
                '<input class="text-input" id="cqOpt3" placeholder="選項 D" />' +
              '</div>' +
            '</div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">正確答案</label><select class="filter-select" id="cqAnswer" style="width:100%"><option value="0">A / 正確</option><option value="1">B / 錯誤</option><option value="2">C</option><option value="3">D</option></select></div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">答案解析</label><textarea class="note-textarea" id="cqExplain" placeholder="輸入解析說明..."></textarea></div>' +
            '<button type="submit" class="btn btn-primary">儲存題目至個人題庫</button>' +
          '</form>' +
        '</div>' +
      '</div>';

    document.getElementById("exportBackupBtn").addEventListener("click", () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "cie-python-prep-backup-" + todayStr() + ".json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("備份檔已匯出下載！");
    });

    document.getElementById("importBackupInput").addEventListener("change", (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(reader.result);
          if (!parsed || typeof parsed !== "object") throw new Error("格式錯誤");
          state = Object.assign(defaultState(), parsed);
          saveState();
          rebuildPracticeList();
          showToast("備份還原成功！");
          renderManage(area);
        } catch (err) {
          showToast("匯入失敗：檔案不是有效的備份 JSON");
        }
      };
      reader.readAsText(file);
    });

    document.getElementById("fillSampleJsonBtn").addEventListener("click", () => {
      document.getElementById("bulkJsonInput").value = JSON.stringify(
        [
          {
            level: 1,
            type: "single",
            topic: "運算子與表達式",
            stem: "執行 print(9 // 2) 的輸出結果是？",
            options: ["4.5", "4", "5", "1"],
            answer: 1,
            explanation: "// 為整數除法（取商），9 // 2 等於 4。",
            teacherTip: "與單斜線除法 9 / 2 = 4.5 對比記憶。"
          }
        ],
        null,
        2
      );
    });

    document.getElementById("importCustomQBtn").addEventListener("click", () => {
      try {
        const arr = JSON.parse(document.getElementById("bulkJsonInput").value);
        if (!Array.isArray(arr) || arr.length === 0) throw new Error("請輸入非空 JSON 陣列");
        let added = 0;
        arr.forEach((item) => {
          if (!item.stem || !Array.isArray(item.options)) return;
          state.customQuestions.push({
            id: item.id || "CUSTOM-" + Date.now() + "-" + Math.floor(Math.random() * 10000),
            level: Number(item.level) === 2 ? 2 : 1,
            type: item.type === "truefalse" ? "truefalse" : "single",
            topic: item.topic || "自訂匯入題",
            stem: String(item.stem),
            code: item.code || "",
            options: item.options,
            answer: Number(item.answer) || 0,
            explanation: item.explanation || "無解析",
            teacherTip: item.teacherTip || ""
          });
          added++;
        });
        saveState();
        rebuildPracticeList();
        showToast("成功匯入 " + added + " 道自訂題目！");
        renderManage(area);
      } catch (err) {
        showToast("JSON 格式解析失敗：" + err.message);
      }
    });

    const cqType = document.getElementById("cqType");
    const cqOptionsWrap = document.getElementById("cqOptionsWrap");
    cqType.addEventListener("change", () => {
      cqOptionsWrap.style.display = cqType.value === "truefalse" ? "none" : "block";
    });

    document.getElementById("addCustomQForm").addEventListener("submit", (e) => {
      e.preventDefault();
      const type = cqType.value;
      const options =
        type === "truefalse"
          ? ["正確", "錯誤"]
          : [
              document.getElementById("cqOpt0").value.trim() || "選項A",
              document.getElementById("cqOpt1").value.trim() || "選項B",
              document.getElementById("cqOpt2").value.trim() || "選項C",
              document.getElementById("cqOpt3").value.trim() || "選項D"
            ];
      const ans = Number(document.getElementById("cqAnswer").value);
      state.customQuestions.push({
        id: "CUSTOM-" + Date.now(),
        level: Number(document.getElementById("cqLevel").value),
        type: type,
        topic: document.getElementById("cqTopic").value.trim() || "自訂練習題",
        stem: document.getElementById("cqStem").value.trim(),
        code: document.getElementById("cqCode").value.trim(),
        options: options,
        answer: type === "truefalse" ? (ans > 1 ? 0 : ans) : ans,
        explanation: document.getElementById("cqExplain").value.trim() || "使用者自訂題目"
      });
      saveState();
      rebuildPracticeList();
      showToast("已成功新增自訂題目！");
      renderManage(area);
    });

    document.getElementById("resetAllDataBtn").addEventListener("click", () => {
      openModal("確認清空全部學習紀錄", "<p>此操作會刪除您的刷題歷史、錯題本、收藏、筆記與模擬考成績，建議先匯出備份。確定要繼續嗎？</p>", [
        { label: "取消", cls: "btn-outline", onClick: closeModal },
        {
          label: "確認清空",
          cls: "btn-danger",
          onClick: () => {
            closeModal();
            state = defaultState();
            practiceState.sessionAnswers = {};
            saveState();
            rebuildPracticeList();
            showToast("所有學習紀錄已清空");
            renderManage(area);
          }
        }
      ]);
    });
  }

  // ==================== Global Keyboard Shortcuts & Bootstrap ====================
  document.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (currentView !== "practice" || practiceState.list.length === 0) return;

    const q = practiceState.list[practiceState.index];
    const area = document.getElementById("contentArea");

    if (e.key === "ArrowLeft" && practiceState.index > 0) {
      practiceState.index--;
      renderPractice(area);
    } else if (e.key === "ArrowRight" && practiceState.index < practiceState.list.length - 1) {
      practiceState.index++;
      renderPractice(area);
    } else if (q.type !== "coding" && !(practiceState.sessionAnswers[q.id] && practiceState.sessionAnswers[q.id].submitted)) {
      const keyMap = { a: 0, b: 1, c: 2, d: 3, "1": 0, "2": 1, "3": 2, "4": 3 };
      const idx = keyMap[e.key.toLowerCase()];
      if (idx !== undefined && idx < q.options.length) {
        const isCorrect = idx === q.answer;
        practiceState.sessionAnswers[q.id] = { answer: idx, submitted: true, isCorrect };
        recordAttempt(q, isCorrect, idx);
        renderPractice(area);
      }
    }
  });

  function loadLocalQuestionScripts() {
    const files = [
      "js/questions-l1.js",
      "js/questions-l2.js",
      "js/questions-coding.js",
      "js/real-exams-meta.js",
      "js/real-exams-l1.js",
      "js/real-exams-l2.js"
    ];
    return Promise.all(
      files.map(
        (src) =>
          new Promise((resolve) => {
            const s = document.createElement("script");
            s.src = src;
            s.onload = () => resolve(true);
            s.onerror = () => resolve(false);
            document.head.appendChild(s);
          })
      )
    );
  }

  function updateCloudUi(status, msg) {
    const dot = document.getElementById("cloudDot");
    const txt = document.getElementById("cloudText");
    const logoutBtn = document.getElementById("cloudLogoutBtn");
    if (dot) {
      dot.className =
        "status-dot " + (status === "ready" ? "ready" : status === "loading" ? "loading" : status === "error" ? "offline" : "");
    }
    if (txt) txt.textContent = msg || "";
    if (logoutBtn) {
      logoutBtn.classList.toggle("hidden", !(window.CloudSync && window.CloudSync.getUser()));
    }
  }

  async function enterCloudApp() {
    const authGate = document.getElementById("authGate");
    if (authGate) authGate.classList.add("hidden");
    const area = document.getElementById("contentArea");
    area.innerHTML =
      '<div class="card empty-state"><div class="empty-state-icon">☁️</div><h3>正在從 Supabase 雲端載入 1,632 道題庫與個人學習進度...</h3><p style="margin-top:6px;">首次載入約需 1–2 秒，請稍候。</p></div>';

    try {
      const bank = await window.CloudSync.fetchQuestionBank();
      cloudPapers = bank.papers;
      cloudQuestions = bank.questions;

      const remoteState = await window.CloudSync.loadProgress();
      if (remoteState) {
        state = Object.assign(defaultState(), remoteState);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
      } else {
        // Brand new cloud account: push any existing local progress to cloud automatically
        window.CloudSync.scheduleSaveProgress(state);
      }

      updateGlobalBadges();
      rebuildPracticeList();
      renderCurrentView();
      showToast("雲端題庫載入完成（共 " + cloudQuestions.length + " 題）");
    } catch (err) {
      area.innerHTML =
        '<div class="card empty-state"><div class="empty-state-icon">⚠️</div><h3>雲端題庫載入失敗</h3><p style="margin:8px 0 14px;color:var(--danger);">' +
        escapeHtml(err && err.message ? err.message : String(err)) +
        '</p><p style="font-size:13px;">請確認您已在 Supabase 執行 <code>01_schema.sql</code> 並匯入題庫資料。</p></div>';
    }
  }

  function bindAuthGateEvents() {
    let authMode = "login"; // login | signup
    const tabLogin = document.getElementById("authTabLogin");
    const tabSignup = document.getElementById("authTabSignup");
    const submitBtn = document.getElementById("authSubmitBtn");
    const msgEl = document.getElementById("authMessage");
    const form = document.getElementById("authForm");
    const logoutBtn = document.getElementById("cloudLogoutBtn");

    function showAuthMsg(text, isSuccess) {
      msgEl.textContent = text;
      msgEl.classList.remove("hidden");
      msgEl.classList.toggle("success", !!isSuccess);
    }

    if (tabLogin && tabSignup) {
      tabLogin.addEventListener("click", () => {
        authMode = "login";
        tabLogin.classList.add("active");
        tabSignup.classList.remove("active");
        submitBtn.textContent = "登入並載入雲端題庫";
        msgEl.classList.add("hidden");
      });
      tabSignup.addEventListener("click", () => {
        authMode = "signup";
        tabSignup.classList.add("active");
        tabLogin.classList.remove("active");
        submitBtn.textContent = "註冊帳號";
        msgEl.classList.add("hidden");
      });
    }

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("authEmail").value.trim();
        const pwd = document.getElementById("authPassword").value;
        submitBtn.disabled = true;
        msgEl.classList.add("hidden");
        try {
          if (authMode === "login") {
            submitBtn.textContent = "登入中...";
            await window.CloudSync.signIn(email, pwd);
            await enterCloudApp();
          } else {
            submitBtn.textContent = "註冊中...";
            const res = await window.CloudSync.signUp(email, pwd);
            if (res && res.session) {
              await enterCloudApp();
            } else {
              showAuthMsg("註冊成功！請至信箱點擊驗證連結後再回來登入。", true);
            }
          }
        } catch (err) {
          showAuthMsg((err && err.message) || "驗證失敗，請檢查 Email 與密碼", false);
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = authMode === "login" ? "登入並載入雲端題庫" : "註冊帳號";
        }
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        await window.CloudSync.signOut();
        cloudQuestions = null;
        cloudPapers = null;
        practiceState.list = [];
        practiceState.sessionAnswers = {};
        const gate = document.getElementById("authGate");
        if (gate) gate.classList.remove("hidden");
        showToast("已登出雲端帳號");
      });
    }
  }

  async function bootstrap() {
    document.querySelectorAll(".nav-item").forEach((btn) => {
      btn.addEventListener("click", () => navigate(btn.dataset.view));
    });
    document.getElementById("openSidebarBtn").addEventListener("click", () => {
      document.getElementById("sidebar").classList.add("open");
    });
    document.getElementById("closeSidebarBtn").addEventListener("click", () => {
      document.getElementById("sidebar").classList.remove("open");
    });
    document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
    document.getElementById("modalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") closeModal();
    });

    // Click any exam image to view full-size in modal
    document.body.addEventListener("click", (e) => {
      const target = e.target;
      if (target && target.classList && target.classList.contains("exam-img")) {
        e.stopPropagation();
        openModal(
          "試題附圖原圖檢視",
          '<div style="text-align:center;"><img src="' + target.getAttribute("src") + '" alt="試題附圖" style="max-width:100%;max-height:65vh;border-radius:8px;border:1px solid var(--border);" /></div>',
          [{ label: "關閉", cls: "btn-primary", onClick: closeModal }]
        );
      }
    });

    bindAuthGateEvents();

    // Initialize Skulpt engine asynchronously
    window.PythonEngine.init((engineState, msg) => {
      const dot = document.getElementById("engineDot");
      const txt = document.getElementById("engineText");
      if (dot) dot.className = "status-dot " + engineState;
      if (txt) txt.textContent = msg;
    });

    // Cloud Mode (Supabase configured) vs Local Offline Mode
    if (window.CloudSync && window.CloudSync.isConfigured()) {
      const res = await window.CloudSync.init(updateCloudUi);
      if (res.user) {
        await enterCloudApp();
      } else {
        document.getElementById("authGate").classList.remove("hidden");
      }
    } else {
      updateCloudUi("local", "本地離線模式");
      await loadLocalQuestionScripts();
      updateGlobalBadges();
      rebuildPracticeList();
      renderCurrentView();
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
