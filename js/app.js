(function () {
  const STORAGE_KEY = "cie_python_prep_v1";
  const SESSION_KEY = "cie_python_active_session_v1";

  // ==================== State Management ====================
  function defaultState() {
    return {
      targetLevel: "1", // "1" | "2" | "all"
      autoNextOnCorrect: false,
      ebookTheme: "light", // light | sepia | dark
      ebookProgress: {}, // bookId -> { page, totalPages, updatedAt }
      records: {},
      wrongBook: {},
      favorites: [],
      notes: {},
      examHistory: [],
      customQuestions: [],
      activityDates: [todayStr()]
    };
  }

  function countTodayPracticed() {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const ts = startOfToday.getTime();
    let cnt = 0;
    Object.keys(state.records || {}).forEach((id) => {
      const r = state.records[id];
      if (r && r.updatedAt && r.updatedAt >= ts) cnt++;
    });
    return cnt;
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
      return '<img class="exam-img" src="' + escapeHtml(resolved) + '" alt="試題附圖（點擊放大）" loading="lazy" />';
    });
    return withImgs.replace(/`([^`]+)`/g, '<code class="code-inline">$1</code>');
  }

  function extractExecutableSolution(solText) {
    if (!solText) return "";
    let s = String(solText).trim();
    // If multiple reference solutions ("参考程序1"/"參考程序1" ... "2"), take only the first one
    const idx2 = s.search(/[参參]考程[序式]\s*[2二][:：]/);
    if (idx2 > 0) s = s.slice(0, idx2).trim();
    // Strip leading "参考程序：" / "參考程序1：" header line
    s = s.replace(/^[参參]考程[序式]\s*[1一]?\s*[:：]\s*\n?/, "");
    // Strip trailing explanation/rubric if mixed in
    const idxRubric = s.search(/\n\s*([评評]分[标標][准準]|[评評]分[细細][则則]|[试試][题題]解析)[:：]/);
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

  let autoNextTimer = null;
  let lastCardAnim = "";

  function clearAutoNext() {
    if (autoNextTimer) {
      clearTimeout(autoNextTimer);
      autoNextTimer = null;
    }
  }

  function attachSwipeNavigation(el, onPrev, onNext) {
    if (!el) return;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let ignore = false;

    el.addEventListener(
      "touchstart",
      (e) => {
        if (!e.touches || e.touches.length !== 1) {
          ignore = true;
          return;
        }
        const t = e.target;
        if (
          t &&
          t.closest &&
          t.closest("pre, code, textarea, input, select, .table-scroll, .turtle-stage, .editor-shell")
        ) {
          ignore = true;
          return;
        }
        ignore = false;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        startTime = Date.now();
      },
      { passive: true }
    );

    el.addEventListener(
      "touchend",
      (e) => {
        if (ignore || !e.changedTouches || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        const dt = Date.now() - startTime;
        if (dt < 650 && Math.abs(dx) >= 60 && Math.abs(dx) > Math.abs(dy) * 1.6) {
          if (dx < 0 && typeof onNext === "function") onNext();
          else if (dx > 0 && typeof onPrev === "function") onPrev();
        }
      },
      { passive: true }
    );
  }

  function scrollToQuestionTop() {
    requestAnimationFrame(() => {
      const card = document.getElementById("activeQuestionCard");
      if (card) {
        const topbar = document.querySelector(".topbar");
        const offset = (topbar ? topbar.offsetHeight : 60) + 12;
        const y = card.getBoundingClientRect().top + window.scrollY - offset;
        window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
      } else {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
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
    const mobileDot = document.getElementById("mobileWrongDot");
    if (mobileDot) {
      mobileDot.textContent = stats.wrongCount > 99 ? "99+" : String(stats.wrongCount);
      mobileDot.classList.toggle("hidden", stats.wrongCount === 0);
    }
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
    quickMode: "daily", // daily | chapter | single | truefalse | coding | real | custom
    roundLabel: "",
    showAdvancedFilters: false,
    initialized: false,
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

  const ebookState = {
    category: "all", // all | level1 | level2 | mindmaps | books
    query: "",
    activeBook: null,
    page: 1,
    totalPages: 0,
    zoom: 1.0
  };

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
    dashboard: { title: "今日學習", sub: "按部就班完成每日小目標，輕鬆拿下 Python 等級考試（1-2級）" },
    practice: { title: "開始刷題", sub: "小目標分組練習，每題均附即時解析與考點說明" },
    exam: { title: "真題模擬考", sub: "41 套歷年真題整卷考場 + 60 分鐘標準組卷，交卷即出診斷報告" },
    ebooks: { title: "線上電子書", sub: "37 冊 Python 1-2級教學課件、知識點思維導圖與入門教材，自動記住閱讀進度" },
    playground: { title: "Python & Turtle 實驗室", sub: "免安裝瀏覽器即時執行 Python 3 程式碼與海龜繪圖" },
    wrongbook: { title: "錯題與收藏", sub: "集中攻克高頻錯題、管理收藏題目與個人備考筆記" },
    syllabus: { title: "考綱速查手冊", sub: "Python 等級考試（1-2級）考點對照、Turtle 指令表與資料型別比較" },
    manage: { title: "題庫與備份", sub: "匯出/還原學習進度、新增個人題目或批次匯入 JSON 題庫" }
  };

  function startDailyRound(levelOpt, count) {
    const lvl = levelOpt || state.targetLevel || "1";
    const targetCount = count || 15;
    const pool = getAllQuestions().filter((q) => {
      if (lvl !== "all" && String(q.level) !== String(lvl)) return false;
      return q.type === "single" || q.type === "truefalse";
    });

    // Prioritize up to 3 wrong-book items for spaced review + unanswered items
    const wrongPool = shuffleArray(pool.filter((q) => state.wrongBook[q.id])).slice(0, 3);
    const usedIds = new Set(wrongPool.map((q) => q.id));
    const unanswered = shuffleArray(
      pool.filter((q) => !usedIds.has(q.id) && !(state.records[q.id] && state.records[q.id].attempts > 0))
    );
    const chosen = [...wrongPool, ...unanswered.slice(0, Math.max(0, targetCount - wrongPool.length))];

    if (chosen.length < targetCount) {
      const chosenIds = new Set(chosen.map((q) => q.id));
      const rest = shuffleArray(pool.filter((q) => !chosenIds.has(q.id)));
      chosen.push(...rest.slice(0, targetCount - chosen.length));
    }

    const lvlLabel = lvl === "1" ? "Python 1級" : lvl === "2" ? "Python 2級" : "Python 1-2級";
    practiceState.source = "all";
    practiceState.paperId = "all";
    practiceState.level = lvl;
    practiceState.type = "all";
    practiceState.topic = "all";
    practiceState.scope = "all";
    practiceState.quickMode = "daily";
    practiceState.roundLabel = "今日推薦 15 題 · " + lvlLabel;
    practiceState.showAdvancedFilters = false;
    practiceState.initialized = true;
    practiceState.sessionAnswers = {};
    practiceState.list = chosen;
    practiceState.index = 0;
  }

  function startChapterRound(level, topic, limit) {
    const batchSize = limit || 15;
    const pool = getAllQuestions().filter((q) => String(q.level) === String(level) && q.topic === topic);
    const unanswered = pool.filter((q) => !(state.records[q.id] && state.records[q.id].attempts > 0));
    const chosen = (unanswered.length > 0 ? unanswered : pool).slice(0, batchSize);

    practiceState.source = "all";
    practiceState.paperId = "all";
    practiceState.level = String(level);
    practiceState.type = "all";
    practiceState.topic = topic;
    practiceState.scope = "all";
    practiceState.quickMode = "chapter";
    practiceState.roundLabel = "第 " + level + " 級闖關 · " + topic + "（本輪 " + chosen.length + " 題）";
    practiceState.showAdvancedFilters = false;
    practiceState.initialized = true;
    practiceState.sessionAnswers = {};
    practiceState.list = chosen;
    practiceState.index = 0;
  }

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

  function persistSession() {
    try {
      const payload = {
        view: currentView,
        savedAt: Date.now(),
        practice: {
          initialized: !!practiceState.initialized,
          source: practiceState.source,
          paperId: practiceState.paperId,
          level: practiceState.level,
          type: practiceState.type,
          topic: practiceState.topic,
          scope: practiceState.scope,
          quickMode: practiceState.quickMode,
          roundLabel: practiceState.roundLabel,
          showAdvancedFilters: !!practiceState.showAdvancedFilters,
          index: practiceState.index,
          questionIds: (practiceState.list || []).map((q) => q.id),
          sessionAnswers: practiceState.sessionAnswers || {},
          codeDrafts: practiceState.codeDrafts || {}
        },
        exam:
          examSession && !examSession.submitted
            ? {
                presetKey: examSession.presetKey,
                title: examSession.title,
                totalDurationSec: examSession.totalDurationSec,
                remainingSec: examSession.remainingSec,
                savedAt: Date.now(),
                index: examSession.index,
                questionItems: (examSession.questions || []).map((it) => ({ id: it.q.id, points: it.points })),
                answers: examSession.answers || {},
                codeDrafts: examSession.codeDrafts || {},
                flagged: examSession.flagged || {}
              }
            : null
      };
      localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
    } catch (e) {}
  }

  function clearPersistedSession() {
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch (e) {}
  }

  function startExamCountdownTimer() {
    if (examTimerId) clearInterval(examTimerId);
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
      if (examSession.remainingSec % 5 === 0) {
        persistSession();
      }
      if (examSession.remainingSec <= 0) {
        clearInterval(examTimerId);
        showToast("考試時間到！系統已自動交卷並評分");
        submitExam();
      }
    }, 1000);
  }

  function restoreSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return false;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== "object") return false;

      const qMap = {};
      getAllQuestions().forEach((q) => {
        qMap[q.id] = q;
      });

      // Restore practice round & exact question index
      if (saved.practice && saved.practice.initialized && Array.isArray(saved.practice.questionIds)) {
        const restoredList = saved.practice.questionIds.map((id) => qMap[id]).filter(Boolean);
        if (restoredList.length > 0) {
          practiceState.initialized = true;
          practiceState.source = saved.practice.source || "all";
          practiceState.paperId = saved.practice.paperId || "all";
          practiceState.level = saved.practice.level || "all";
          practiceState.type = saved.practice.type || "all";
          practiceState.topic = saved.practice.topic || "all";
          practiceState.scope = saved.practice.scope || "all";
          practiceState.quickMode = saved.practice.quickMode || "daily";
          practiceState.roundLabel = saved.practice.roundLabel || "";
          practiceState.showAdvancedFilters = !!saved.practice.showAdvancedFilters;
          practiceState.list = restoredList;
          practiceState.index = Math.min(Math.max(0, Number(saved.practice.index) || 0), restoredList.length - 1);
          practiceState.sessionAnswers = saved.practice.sessionAnswers || {};
          practiceState.codeDrafts = saved.practice.codeDrafts || {};
        }
      }

      // Restore active unfinished mock exam
      if (saved.exam && Array.isArray(saved.exam.questionItems)) {
        const restoredItems = saved.exam.questionItems
          .map((it) => (qMap[it.id] ? { q: qMap[it.id], points: it.points } : null))
          .filter(Boolean);
        if (restoredItems.length > 0) {
          const elapsed = Math.max(0, Math.floor((Date.now() - (saved.exam.savedAt || Date.now())) / 1000));
          const rem = Math.max(10, (saved.exam.remainingSec || 60) - elapsed);
          examSession = {
            presetKey: saved.exam.presetKey,
            title: saved.exam.title,
            totalDurationSec: saved.exam.totalDurationSec || 3600,
            remainingSec: rem,
            questions: restoredItems,
            index: Math.min(Math.max(0, Number(saved.exam.index) || 0), restoredItems.length - 1),
            answers: saved.exam.answers || {},
            codeDrafts: saved.exam.codeDrafts || {},
            flagged: saved.exam.flagged || {},
            submitted: false,
            report: null
          };
          startExamCountdownTimer();
        }
      }

      // Restore view
      if (saved.view && VIEW_META[saved.view]) {
        currentView = saved.view;
        document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
          btn.classList.toggle("active", btn.dataset.view === currentView);
        });
        const meta = VIEW_META[currentView];
        document.getElementById("pageTitle").textContent = meta.title;
        document.getElementById("pageSubtitle").textContent = meta.sub;
      }
      return true;
    } catch (e) {
      return false;
    }
  }

  function mergeLocalAndRemoteState(localSt, remoteSt) {
    const merged = Object.assign(defaultState(), remoteSt);
    // Preserve local UI prefs
    if (localSt.targetLevel) merged.targetLevel = localSt.targetLevel;
    if (typeof localSt.autoNextOnCorrect === "boolean") merged.autoNextOnCorrect = localSt.autoNextOnCorrect;
    if (localSt.ebookTheme) merged.ebookTheme = localSt.ebookTheme;
    merged.ebookProgress = Object.assign({}, remoteSt.ebookProgress || {}, localSt.ebookProgress || {});

    // Merge records by newest updatedAt so answers made right before refresh are never lost
    const rec = Object.assign({}, remoteSt.records || {});
    Object.keys(localSt.records || {}).forEach((id) => {
      const lr = localSt.records[id];
      const rr = rec[id];
      if (!rr || (lr && (lr.updatedAt || 0) > (rr.updatedAt || 0))) {
        rec[id] = lr;
      }
    });
    merged.records = rec;

    // Merge wrongBook (union keeping latest wrongCount)
    const wb = Object.assign({}, remoteSt.wrongBook || {});
    Object.keys(localSt.wrongBook || {}).forEach((id) => {
      const lw = localSt.wrongBook[id];
      const rw = wb[id];
      if (!rw || (lw && (lw.lastWrongAt || 0) > (rw.lastWrongAt || 0))) {
        wb[id] = lw;
      }
    });
    merged.wrongBook = wb;

    // Union favorites & activityDates
    merged.favorites = Array.from(new Set([...(remoteSt.favorites || []), ...(localSt.favorites || [])]));
    merged.activityDates = Array.from(new Set([...(remoteSt.activityDates || []), ...(localSt.activityDates || [])]));
    merged.notes = Object.assign({}, remoteSt.notes || {}, localSt.notes || {});
    return merged;
  }

  let ebookResizeHandler = null;

  function cleanupEbookReader() {
    document.body.classList.remove("ebook-reading-mobile");
    if (ebookResizeHandler) {
      window.removeEventListener("resize", ebookResizeHandler);
      ebookResizeHandler = null;
    }
    if (window.EbookReader) {
      window.EbookReader.destroy();
    }
  }

  function doNavigate(view) {
    clearAutoNext();
    if (currentView === "ebooks" && view !== "ebooks") {
      cleanupEbookReader();
      ebookState.activeBook = null;
    }
    currentView = view;
    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.view === view);
    });
    const meta = VIEW_META[view] || VIEW_META.dashboard;
    document.getElementById("pageTitle").textContent = meta.title;
    document.getElementById("pageSubtitle").textContent = meta.sub;
    document.getElementById("sidebar").classList.remove("open");
    const sbBackdrop = document.getElementById("sidebarBackdrop");
    if (sbBackdrop) sbBackdrop.classList.add("hidden");
    persistSession();
    renderCurrentView();
  }

  function renderCurrentView() {
    const area = document.getElementById("contentArea");
    if (currentView === "dashboard") renderDashboard(area);
    else if (currentView === "practice") renderPractice(area);
    else if (currentView === "exam") renderExam(area);
    else if (currentView === "ebooks") renderEbooks(area);
    else if (currentView === "playground") renderPlayground(area);
    else if (currentView === "wrongbook") renderWrongbook(area);
    else if (currentView === "syllabus") renderSyllabus(area);
    else if (currentView === "manage") renderManage(area);
  }

  // ==================== View 1: Guided Dashboard ====================
  function renderDashboard(area) {
    const stats = computeGlobalStats();
    const all = getAllQuestions();
    const target = state.targetLevel || "1";
    const todayDone = countTodayPracticed();
    const dailyGoal = 15;
    const dailyPct = Math.min(100, Math.round((todayDone / dailyGoal) * 100));

    const chapterOrder = {
      1: ["開發環境與IDLE", "變數與命名規則", "輸入輸出與型別轉換", "運算子與表達式", "Turtle海龜繪圖"],
      2: ["列表與元組", "字串進階操作", "字典集合與range", "分支結構", "循環與流程控制"]
    };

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

    function buildChapterCards(level) {
      const map = topicsByLevel[level];
      const ordered = chapterOrder[level].filter((t) => map[t]);
      Object.keys(map).forEach((t) => {
        if (!ordered.includes(t)) ordered.push(t);
      });
      return ordered
        .map((topic, idx) => {
          const info = map[topic];
          const pct = info.total > 0 ? Math.round((info.correct / info.total) * 100) : 0;
          let statusBadge = '<span class="tag tag-topic">未開始</span>';
          if (pct >= 80) statusBadge = '<span class="tag tag-l1">已通關 ✓</span>';
          else if (info.done > 0) statusBadge = '<span class="tag tag-type">進行中</span>';
          return (
            '<button class="chapter-card" data-chapter-level="' + level + '" data-chapter-topic="' + escapeHtml(topic) + '">' +
              '<div class="chapter-top">' +
                '<span class="chapter-title">第 ' + (idx + 1) + ' 關 · ' + escapeHtml(topic) + '</span>' +
                statusBadge +
              '</div>' +
              '<div class="progress-track"><div class="progress-fill l' + level + '" style="width:' + pct + '%"></div></div>' +
              '<div class="chapter-meta">' +
                '<span>已掌握 ' + info.correct + ' / ' + info.total + ' 題</span>' +
                '<span style="color:var(--primary);font-weight:600;">刷 15 題 →</span>' +
              '</div>' +
            '</button>'
          );
        })
        .join("");
    }

    const levelName = target === "1" ? "Python 1級" : target === "2" ? "Python 2級" : "Python 1-2級";
    const heroHeadline =
      todayDone >= dailyGoal
        ? "🎉 今日 15 題小目標已達成！"
        : stats.attempted === 0
        ? "👋 歡迎開始備考！先做 15 題熱身吧"
        : "💪 繼續推進 " + levelName + " 每日練習";

    const heroSub =
      todayDone >= dailyGoal
        ? "今日已完成 " + todayDone + " 題，可以再加練一輪，或挑戰一套歷年真題模擬考！"
        : "不用被千題題庫嚇到——系統已從 " + levelName + " 為您挑好 15 道必練題，約 8 分鐘就能完成一輪。";

    const secondaryBtnText =
      stats.wrongCount > 0 ? "📌 複習錯題本 (" + stats.wrongCount + " 題)" : "📝 挑戰最新歷年真題卷";

    const chaptersHtml =
      (target === "1" || target === "all"
        ? '<div style="margin-bottom:' + (target === "all" ? "20px" : "0") + ';">' +
            '<div style="font-size:13.5px;font-weight:700;color:var(--l1-color);margin-bottom:10px;">🟢 Python 1級 · 5 大考綱關卡（基礎語法與 Turtle 繪圖）</div>' +
            '<div class="chapter-grid">' + buildChapterCards(1) + '</div>' +
          '</div>'
        : "") +
      (target === "2" || target === "all"
        ? '<div>' +
            '<div style="font-size:13.5px;font-weight:700;color:var(--l2-color);margin-bottom:10px;">🟣 Python 2級 · 5 大考綱關卡（核心資料型別與流程控制）</div>' +
            '<div class="chapter-grid">' + buildChapterCards(2) + '</div>' +
          '</div>'
        : "");

    const recentExamsHtml =
      (state.examHistory || []).length === 0
        ? '<div class="empty-state" style="padding:20px 10px;"><p style="font-size:13.5px;">刷完基礎章節後，推薦挑戰 41 套歷年真題整卷模擬！</p></div>'
        : state.examHistory
            .slice(0, 4)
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
      '<div class="hero-start-card">' +
        '<div class="hero-left">' +
          '<div class="target-pills" role="group" aria-label="切換備考級別">' +
            '<button class="target-pill' + (target === "1" ? " active" : "") + '" data-target-level="1">🟢 衝刺 Python 1級</button>' +
            '<button class="target-pill' + (target === "2" ? " active" : "") + '" data-target-level="2">🟣 衝刺 Python 2級</button>' +
            '<button class="target-pill' + (target === "all" ? " active" : "") + '" data-target-level="all">🎯 1-2級一起練</button>' +
          '</div>' +
          '<div class="hero-title">' + heroHeadline + '</div>' +
          '<div class="hero-desc">' + heroSub + '</div>' +
          '<div class="daily-goal-bar">' +
            '<div class="daily-goal-meta"><span>今日練習進度</span><strong>' + todayDone + ' / ' + dailyGoal + ' 題</strong></div>' +
            '<div class="daily-goal-track"><div class="daily-goal-fill" style="width:' + dailyPct + '%"></div></div>' +
          '</div>' +
        '</div>' +
        '<div class="hero-actions">' +
          '<button class="hero-cta-btn" id="heroStartDailyBtn">🚀 ' + (todayDone >= dailyGoal ? "再來 15 題練習" : "開始今日 15 題") + '</button>' +
          '<button class="hero-sub-btn" id="heroSecondaryBtn">' + secondaryBtnText + '</button>' +
        '</div>' +
      '</div>' +

      '<div class="roadmap-strip">' +
        '<button class="roadmap-step" id="roadmapStep1">' +
          '<span class="step-num">1</span>' +
          '<div><div class="step-title">先看考綱重點</div><div class="step-desc">3 分鐘速覽核心語法、Turtle 指令與常見陷阱</div></div>' +
        '</button>' +
        '<button class="roadmap-step" id="roadmapStep2">' +
          '<span class="step-num">2</span>' +
          '<div><div class="step-title">按關卡逐章突破</div><div class="step-desc">每關每次 15 題，答錯自動收進錯題本</div></div>' +
        '</button>' +
        '<button class="roadmap-step" id="roadmapStep3">' +
          '<span class="step-num">3</span>' +
          '<div><div class="step-title">歷年真題整卷模考</div><div class="step-desc">41 套 2019–2025 真題 60 分鐘實戰驗收</div></div>' +
        '</button>' +
      '</div>' +

      '<div class="card" id="chapterRoadmapSection" style="margin-bottom:20px;">' +
        '<div class="card-header" style="flex-wrap:wrap;">' +
          '<div class="card-title">🗺️ 章節闖關地圖（點擊任一關卡開始 15 題專項突破）</div>' +
          '<span style="font-size:12.5px;color:var(--text-muted)">總進度：已刷 ' + stats.attempted + ' / ' + stats.total + ' 題 · 正確率 ' + stats.accuracy + '%</span>' +
        '</div>' +
        chaptersHtml +
      '</div>' +

      '<div class="two-col">' +
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">📊 個人學習數據</div></div>' +
          '<div class="stats-grid" style="grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:0;">' +
            '<div class="stat-card" style="box-shadow:none;background:var(--bg-subtle);">' +
              '<div class="stat-label"><span>累計已掌握</span><span>✅</span></div>' +
              '<div class="stat-value" style="font-size:24px;color:var(--success)">' + stats.correct + '</div>' +
            '</div>' +
            '<div class="stat-card" style="box-shadow:none;background:var(--bg-subtle);">' +
              '<div class="stat-label"><span>累計正確率</span><span>🎯</span></div>' +
              '<div class="stat-value" style="font-size:24px;color:var(--primary)">' + stats.accuracy + '%</div>' +
            '</div>' +
            '<div class="stat-card" style="box-shadow:none;background:var(--bg-subtle);">' +
              '<div class="stat-label"><span>待複習錯題</span><span>📌</span></div>' +
              '<div class="stat-value" style="font-size:24px;color:' + (stats.wrongCount > 0 ? "var(--amber)" : "var(--success)") + '">' + stats.wrongCount + '</div>' +
            '</div>' +
            '<div class="stat-card" style="box-shadow:none;background:var(--bg-subtle);">' +
              '<div class="stat-label"><span>模擬考最高分</span><span>🏆</span></div>' +
              '<div class="stat-value" style="font-size:24px;color:var(--l2-color)">' + (stats.bestExam || "--") + '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<div class="card-header">' +
            '<div class="card-title">📜 最近模擬考紀錄</div>' +
            '<button class="btn btn-sm btn-outline" id="goExamBtn">前往考場</button>' +
          '</div>' +
          recentExamsHtml +
        '</div>' +
      '</div>';

    area.querySelectorAll("[data-target-level]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.targetLevel = btn.dataset.targetLevel;
        saveState();
        renderDashboard(area);
      });
    });

    document.getElementById("heroStartDailyBtn").addEventListener("click", () => {
      startDailyRound(state.targetLevel, 15);
      doNavigate("practice");
    });

    document.getElementById("heroSecondaryBtn").addEventListener("click", () => {
      if (stats.wrongCount > 0) {
        doNavigate("wrongbook");
      } else {
        examPapersTab = state.targetLevel === "2" ? "2" : "1";
        doNavigate("exam");
      }
    });

    document.getElementById("roadmapStep1").addEventListener("click", () => {
      syllabusTab = state.targetLevel === "2" ? "level2" : "overview";
      doNavigate("syllabus");
    });
    document.getElementById("roadmapStep2").addEventListener("click", () => {
      const sec = document.getElementById("chapterRoadmapSection");
      if (sec) sec.scrollIntoView({ behavior: "smooth" });
    });
    document.getElementById("roadmapStep3").addEventListener("click", () => {
      examPapersTab = state.targetLevel === "2" ? "2" : "1";
      doNavigate("exam");
    });

    area.querySelectorAll("[data-chapter-topic]").forEach((el) => {
      el.addEventListener("click", () => {
        startChapterRound(el.dataset.chapterLevel, el.dataset.chapterTopic, 15);
        doNavigate("practice");
      });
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
    if (!practiceState.initialized && getAllQuestions().length > 0) {
      startDailyRound(state.targetLevel || "1", 15);
    } else if (practiceState.list.length === 0 && practiceState.quickMode !== "custom") {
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

    const quickBarHtml =
      '<div class="practice-quick-bar">' +
        '<div class="quick-chips">' +
          '<button class="quick-chip' + (practiceState.quickMode === "daily" ? " active" : "") + '" data-qmode="daily">🌟 今日 15 題</button>' +
          '<button class="quick-chip' + (practiceState.quickMode === "single" ? " active" : "") + '" data-qmode="single">單選題</button>' +
          '<button class="quick-chip' + (practiceState.quickMode === "truefalse" ? " active" : "") + '" data-qmode="truefalse">判斷題</button>' +
          '<button class="quick-chip' + (practiceState.quickMode === "coding" ? " active" : "") + '" data-qmode="coding">🐢 編程與Turtle</button>' +
          '<button class="quick-chip' + (practiceState.quickMode === "real" ? " active" : "") + '" data-qmode="real">📜 歷年真題</button>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:8px;margin-left:auto;flex-wrap:wrap;">' +
          '<button class="auto-next-toggle' + (state.autoNextOnCorrect ? " active" : "") + '" id="toggleAutoNextBtn" type="button" title="答對客觀題後自動跳至下一題">⚡ ' + (state.autoNextOnCorrect ? "答對自動跳題：開" : "自動跳題：關") + '</button>' +
          '<span style="font-size:12.5px;color:var(--text-muted);">' +
            (practiceState.roundLabel ? '<strong>' + escapeHtml(practiceState.roundLabel) + '</strong> · ' : '') +
            '共 <strong>' + practiceState.list.length + '</strong> 題' +
          '</span>' +
          '<button class="btn btn-sm btn-outline" id="toggleAdvFilterBtn">' + (practiceState.showAdvancedFilters ? "收起篩選 ▴" : "⚙️ 進階篩選 ▾") + '</button>' +
        '</div>' +
      '</div>';

    const filterHtml =
      quickBarHtml +
      '<div class="filter-bar' + (practiceState.showAdvancedFilters ? "" : " hidden") + '" id="advancedFilterWrap">' +
        '<div class="filter-group"><label>題源</label><select class="filter-select" id="fSource">' +
          '<option value="all"' + (practiceState.source === "all" ? " selected" : "") + '>全部題庫</option>' +
          '<option value="real"' + (practiceState.source === "real" ? " selected" : "") + '>歷年真題</option>' +
          '<option value="curated"' + (practiceState.source === "curated" ? " selected" : "") + '>精選模擬題(含OJ)</option>' +
        '</select></div>' +
        '<div class="filter-group"><label>級別</label><select class="filter-select" id="fLevel">' +
          '<option value="all"' + (practiceState.level === "all" ? " selected" : "") + '>全部 (1-2級)</option>' +
          '<option value="1"' + (practiceState.level === "1" ? " selected" : "") + '>Python 1級</option>' +
          '<option value="2"' + (practiceState.level === "2" ? " selected" : "") + '>Python 2級</option>' +
        '</select></div>' +
        '<div class="filter-group"><label>考卷</label><select class="filter-select filter-select-paper" id="fPaper">' + paperOptions + '</select></div>' +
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
          '<option value="teacher"' + (practiceState.scope === "teacher" ? " selected" : "") + '>高頻易錯重點</option>' +
          '<option value="wrong"' + (practiceState.scope === "wrong" ? " selected" : "") + '>錯題本題目</option>' +
          '<option value="favorite"' + (practiceState.scope === "favorite" ? " selected" : "") + '>已收藏題目</option>' +
        '</select></div>' +
        '<button class="btn btn-sm btn-outline" id="shufflePracticeBtn">🔀 隨機打亂</button>' +
      '</div>';

    if (practiceState.list.length === 0) {
      area.innerHTML =
        filterHtml +
        '<div class="card empty-state">' +
          '<div class="empty-state-icon">🔍</div>' +
          '<h3>目前篩選條件下沒有符合的題目</h3>' +
          '<p style="margin:8px 0 16px;">可以點下方按鈕開啟一組新的今日推薦 15 題。</p>' +
          '<button class="btn btn-primary" id="resetFilterBtn">🌟 開始今日 15 題</button>' +
        '</div>';
      bindPracticeFilterEvents();
      document.getElementById("resetFilterBtn").addEventListener("click", () => {
        startDailyRound(state.targetLevel || "1", 15);
        renderPractice(area);
      });
      return;
    }

    if (practiceState.index >= practiceState.list.length) practiceState.index = 0;
    const q = practiceState.list[practiceState.index];
    const sess = practiceState.sessionAnswers[q.id] || {};
    const isFav = state.favorites.includes(q.id);
    const inWrong = !!state.wrongBook[q.id];

    // Check if a bite-sized round (<= 30 questions) is 100% completed!
    let roundSummaryHtml = "";
    if (practiceState.list.length > 0 && practiceState.list.length <= 30) {
      let doneInRound = 0;
      let correctInRound = 0;
      const wrongIdsInRound = [];
      practiceState.list.forEach((item) => {
        const s = practiceState.sessionAnswers[item.id];
        if (s && s.submitted) {
          doneInRound++;
          if (s.isCorrect) correctInRound++;
          else wrongIdsInRound.push(item.id);
        }
      });
      if (doneInRound === practiceState.list.length) {
        const roundAcc = Math.round((correctInRound / practiceState.list.length) * 100);
        roundSummaryHtml =
          '<div class="round-summary-card">' +
            '<div style="font-size:28px;margin-bottom:4px;">' + (roundAcc >= 80 ? "🎉" : "👏") + '</div>' +
            '<h3 style="font-size:18px;margin-bottom:4px;">本輪 ' + practiceState.list.length + ' 題練習完成！</h3>' +
            '<p style="font-size:14px;color:var(--text-secondary);margin-bottom:14px;">答對 <strong>' + correctInRound + ' / ' + practiceState.list.length + '</strong> 題 · 本輪正確率 <strong style="color:var(--primary)">' + roundAcc + '%</strong></p>' +
            '<div style="display:flex;justify-content:center;gap:10px;flex-wrap:wrap;">' +
              (wrongIdsInRound.length > 0
                ? '<button class="btn btn-amber" id="roundRedoWrongBtn">🔁 重練本輪錯題 (' + wrongIdsInRound.length + ' 題)</button>'
                : '') +
              '<button class="btn btn-primary" id="roundNext15Btn">🚀 再來一組 15 題</button>' +
            '</div>' +
          '</div>';
      }
    }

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

    const animCls = lastCardAnim ? " " + lastCardAnim : "";
    lastCardAnim = "";

    area.innerHTML =
      filterHtml +
      roundSummaryHtml +
      '<div class="practice-layout">' +
        '<div class="card' + animCls + '" id="activeQuestionCard">' +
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
            '<span class="desktop-only" style="font-size:12px;color:var(--text-muted)">快捷鍵：A-D 作答 · ← → 切題</span>' +
            '<span class="swipe-hint-mobile">👆 左右滑動切題</span>' +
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
    persistSession();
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
              ? '<div class="sample-io-grid">' +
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
    const toggleAdvBtn = document.getElementById("toggleAdvFilterBtn");
    const toggleAutoNextBtn = document.getElementById("toggleAutoNextBtn");
    const roundNext15Btn = document.getElementById("roundNext15Btn");
    const roundRedoWrongBtn = document.getElementById("roundRedoWrongBtn");
    const area = document.getElementById("contentArea");

    if (toggleAutoNextBtn) {
      toggleAutoNextBtn.addEventListener("click", () => {
        state.autoNextOnCorrect = !state.autoNextOnCorrect;
        saveState();
        showToast(state.autoNextOnCorrect ? "已開啟：答對後自動跳至下一題" : "已關閉：手動切換下一題");
        renderPractice(area);
      });
    }

    area.querySelectorAll("[data-qmode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.qmode;
        const targetLvl = state.targetLevel || "1";
        practiceState.initialized = true;
        practiceState.sessionAnswers = {};
        if (mode === "daily") {
          startDailyRound(targetLvl, 15);
        } else if (mode === "single" || mode === "truefalse" || mode === "coding") {
          practiceState.source = "all";
          practiceState.paperId = "all";
          practiceState.level = targetLvl;
          practiceState.type = mode;
          practiceState.topic = "all";
          practiceState.scope = "all";
          practiceState.quickMode = mode;
          practiceState.roundLabel = "";
          rebuildPracticeList();
        } else if (mode === "real") {
          practiceState.source = "real";
          practiceState.paperId = "all";
          practiceState.level = targetLvl;
          practiceState.type = "all";
          practiceState.topic = "all";
          practiceState.scope = "all";
          practiceState.quickMode = "real";
          practiceState.roundLabel = "";
          rebuildPracticeList();
        }
        renderPractice(area);
      });
    });

    if (toggleAdvBtn) {
      toggleAdvBtn.addEventListener("click", () => {
        practiceState.showAdvancedFilters = !practiceState.showAdvancedFilters;
        renderPractice(area);
      });
    }

    if (roundNext15Btn) {
      roundNext15Btn.addEventListener("click", () => {
        startDailyRound(state.targetLevel || "1", 15);
        renderPractice(area);
      });
    }

    if (roundRedoWrongBtn) {
      roundRedoWrongBtn.addEventListener("click", () => {
        const wrongIds = practiceState.list
          .filter((it) => practiceState.sessionAnswers[it.id] && !practiceState.sessionAnswers[it.id].isCorrect)
          .map((it) => it.id);
        practiceState.sessionAnswers = {};
        practiceState.quickMode = "custom";
        practiceState.roundLabel = "本輪錯題重練 (" + wrongIds.length + " 題)";
        rebuildPracticeList(wrongIds);
        renderPractice(area);
      });
    }

    if (fSource) {
      fSource.addEventListener("change", () => {
        practiceState.source = fSource.value;
        practiceState.quickMode = "custom";
        practiceState.roundLabel = "";
        if (practiceState.source === "curated") practiceState.paperId = "all";
        rebuildPracticeList();
        renderPractice(area);
      });
    }
    if (fPaper) {
      fPaper.addEventListener("change", () => {
        practiceState.paperId = fPaper.value;
        practiceState.quickMode = "custom";
        practiceState.roundLabel = "";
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
        practiceState.quickMode = "custom";
        practiceState.roundLabel = "";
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
        clearAutoNext();
        const chosen = Number(btn.dataset.optIdx);
        const isCorrect = chosen === q.answer;
        practiceState.sessionAnswers[q.id] = {
          answer: chosen,
          submitted: true,
          isCorrect: isCorrect
        };
        recordAttempt(q, isCorrect, chosen);
        renderPractice(area);
        if (isCorrect && state.autoNextOnCorrect && practiceState.index < practiceState.list.length - 1) {
          autoNextTimer = setTimeout(() => {
            if (currentView !== "practice") return;
            if (practiceState.index < practiceState.list.length - 1) {
              practiceState.index++;
              lastCardAnim = "card-anim-next";
              renderPractice(area);
              scrollToQuestionTop();
            }
          }, 680);
        }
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
    function goPracticePrev() {
      clearAutoNext();
      if (practiceState.index > 0) {
        practiceState.index--;
        lastCardAnim = "card-anim-prev";
        renderPractice(area);
        scrollToQuestionTop();
      }
    }
    function goPracticeNext() {
      clearAutoNext();
      if (practiceState.index < practiceState.list.length - 1) {
        practiceState.index++;
        lastCardAnim = "card-anim-next";
        renderPractice(area);
        scrollToQuestionTop();
      }
    }
    document.getElementById("prevQBtn").addEventListener("click", goPracticePrev);
    document.getElementById("nextQBtn").addEventListener("click", goPracticeNext);
    attachSwipeNavigation(document.getElementById("activeQuestionCard"), goPracticePrev, goPracticeNext);

    // Palette
    area.querySelectorAll("[data-pidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        practiceState.index = Number(btn.dataset.pidx);
        renderPractice(area);
        scrollToQuestionTop();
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
      persistSession();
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
      desc: "嚴格模擬 Python 等級考試 1級考卷：25 單選（50分）+ 10 判斷（20分）+ 2 編程/Turtle（30分），限時 60 分鐘。",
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
      desc: "嚴格模擬 Python 等級考試 2級考卷：25 單選（50分）+ 10 判斷（20分）+ 2 編程實操（30分），限時 60 分鐘。",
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
      title: "Python 1-2 級綜合模擬卷",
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
    persistSession();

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
        '<div class="exam-preset-grid">' + cardsHtml + '</div>' +
        realPapersHtml +
        '<div class="card">' +
          '<div class="card-header"><div class="card-title">📊 歷史模擬考成績單</div></div>' +
          '<div style="overflow-x:auto;">' + historyHtml + '</div>' +
        '</div>';
      persistSession();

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
          practiceState.quickMode = "custom";
          practiceState.roundLabel = "歷年真題整卷刷題";
          practiceState.initialized = true;
          practiceState.sessionAnswers = {};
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
        '<div class="card" id="activeQuestionCard">' +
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
    persistSession();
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
    function goExamPrev() {
      if (examSession.index > 0) {
        examSession.index--;
        renderExam(area);
        scrollToQuestionTop();
      }
    }
    function goExamNext() {
      if (examSession.index < examSession.questions.length - 1) {
        examSession.index++;
        renderExam(area);
        scrollToQuestionTop();
      }
    }
    document.getElementById("examPrevBtn").addEventListener("click", goExamPrev);
    document.getElementById("examNextBtn").addEventListener("click", goExamNext);
    attachSwipeNavigation(document.getElementById("activeQuestionCard"), goExamPrev, goExamNext);
    area.querySelectorAll("[data-eidx]").forEach((btn) => {
      btn.addEventListener("click", () => {
        examSession.index = Number(btn.dataset.eidx);
        renderExam(area);
        scrollToQuestionTop();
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

  // ==================== View 4: Online E-Books Library & Reader ====================
  function renderEbooks(area) {
    const catalog = window.CIE_EBOOKS_CATALOG || [];

    // 1. Reader View
    if (ebookState.activeBook) {
      const book = ebookState.activeBook;
      const theme = state.ebookTheme || "light";
      const themeIcon = theme === "sepia" ? "🌿" : theme === "dark" ? "🌙" : "☀️";
      const themeWord = theme === "sepia" ? "護眼" : theme === "dark" ? "夜間" : "日間";
      const themeCls = theme === "sepia" ? " theme-sepia" : theme === "dark" ? " theme-dark" : "";
      document.body.classList.add("ebook-reading-mobile");

      area.innerHTML =
        '<div class="ebook-reader-shell">' +
          '<div class="ebook-toolbar">' +
            '<div class="ebook-toolbar-left">' +
              '<button class="ebook-ctrl-btn" id="ebookBackBtn" type="button" aria-label="返回書架">←<span class="ebook-ctrl-text"> 書架</span></button>' +
              '<span class="ebook-toolbar-title">' + escapeHtml(book.title) + '</span>' +
            '</div>' +
            '<div class="ebook-toolbar-controls">' +
              '<button class="ebook-ctrl-btn" id="ebookPracticeTopicBtn" type="button" title="刷本章題目">🎯<span class="ebook-ctrl-text"> 刷本章題目</span></button>' +
              '<button class="ebook-ctrl-btn" id="ebookThemeBtn" type="button" title="切換護眼/夜間模式">' + themeIcon + '<span class="ebook-ctrl-text"> ' + themeWord + '</span></button>' +
              '<span class="ebook-zoom-group">' +
                '<button class="ebook-ctrl-btn" id="ebookZoomOutBtn" type="button" aria-label="縮小">−</button>' +
                '<button class="ebook-ctrl-btn ebook-zoom-desktop" id="ebookZoomResetBtn" type="button">' + Math.round(ebookState.zoom * 100) + '%</button>' +
                '<button class="ebook-ctrl-btn" id="ebookZoomInBtn" type="button" aria-label="放大">＋</button>' +
              '</span>' +
            '</div>' +
          '</div>' +

          '<div class="ebook-stage' + themeCls + '" id="ebookStage">' +
            '<div id="ebookLoadingBox" style="width:min(540px,92%);">' +
              '<div class="skeleton-box" style="height:440px;border-radius:10px;"></div>' +
            '</div>' +
            '<canvas id="ebookCanvas" class="hidden"></canvas>' +
          '</div>' +

          '<div class="ebook-pager-bar">' +
            '<div class="ebook-slider-row">' +
              '<input class="ebook-range" id="ebookRangeSlider" type="range" min="1" max="' + Math.max(1, ebookState.totalPages) + '" value="' + ebookState.page + '" aria-label="翻頁進度條" />' +
            '</div>' +
            '<div class="ebook-pager-controls">' +
              '<button class="btn btn-outline" id="ebookPrevPageBtn" type="button" disabled>← 上頁</button>' +
              '<div class="ebook-page-jump">' +
                '<input class="ebook-page-input" id="ebookPageInput" type="number" min="1" value="' + ebookState.page + '" aria-label="頁碼" />' +
                '<span>/ <strong id="ebookTotalPages">--</strong> 頁</span>' +
              '</div>' +
              '<button class="btn btn-primary" id="ebookNextPageBtn" type="button" disabled>下頁 →</button>' +
            '</div>' +
          '</div>' +
        '</div>';

      const stageEl = document.getElementById("ebookStage");
      const canvasEl = document.getElementById("ebookCanvas");
      const loadingBox = document.getElementById("ebookLoadingBox");
      const prevBtn = document.getElementById("ebookPrevPageBtn");
      const nextBtn = document.getElementById("ebookNextPageBtn");
      const pageInput = document.getElementById("ebookPageInput");
      const rangeSlider = document.getElementById("ebookRangeSlider");
      const totalEl = document.getElementById("ebookTotalPages");
      const zoomResetBtn = document.getElementById("ebookZoomResetBtn");

      async function drawCurrentPage(targetPage) {
        if (!window.EbookReader) return;
        const p = Math.min(Math.max(1, targetPage), Math.max(1, ebookState.totalPages));
        try {
          const info = await window.EbookReader.renderPage(p, canvasEl, stageEl, ebookState.zoom);
          if (!info) return;
          ebookState.page = info.page;
          ebookState.totalPages = info.totalPages;
          if (loadingBox) loadingBox.classList.add("hidden");
          if (canvasEl) canvasEl.classList.remove("hidden");
          if (pageInput) {
            pageInput.max = String(info.totalPages);
            pageInput.value = String(info.page);
          }
          if (rangeSlider) {
            rangeSlider.max = String(info.totalPages);
            rangeSlider.value = String(info.page);
          }
          if (totalEl) totalEl.textContent = String(info.totalPages);
          if (prevBtn) prevBtn.disabled = info.page <= 1;
          if (nextBtn) nextBtn.disabled = info.page >= info.totalPages;
          if (zoomResetBtn) zoomResetBtn.textContent = Math.round(ebookState.zoom * 100) + "%";
          if (stageEl) stageEl.scrollTop = 0;

          if (!state.ebookProgress) state.ebookProgress = {};
          state.ebookProgress[book.id] = {
            page: info.page,
            totalPages: info.totalPages,
            updatedAt: Date.now()
          };
          saveState();
        } catch (err) {
          showToast("頁面渲染失敗，請重試");
        }
      }

      function goEbookPrev() {
        if (ebookState.page > 1) drawCurrentPage(ebookState.page - 1);
      }
      function goEbookNext() {
        if (ebookState.page < ebookState.totalPages) drawCurrentPage(ebookState.page + 1);
      }

      document.getElementById("ebookBackBtn").addEventListener("click", () => {
        cleanupEbookReader();
        ebookState.activeBook = null;
        renderEbooks(area);
      });

      document.getElementById("ebookPracticeTopicBtn").addEventListener("click", () => {
        cleanupEbookReader();
        ebookState.activeBook = null;
        startChapterRound(book.level, book.topic, 15);
        doNavigate("practice");
      });

      document.getElementById("ebookThemeBtn").addEventListener("click", () => {
        const order = ["light", "sepia", "dark"];
        const next = order[(order.indexOf(state.ebookTheme || "light") + 1) % order.length];
        state.ebookTheme = next;
        saveState();
        stageEl.classList.remove("theme-sepia", "theme-dark");
        if (next === "sepia") stageEl.classList.add("theme-sepia");
        else if (next === "dark") stageEl.classList.add("theme-dark");
        const ic = next === "sepia" ? "🌿" : next === "dark" ? "🌙" : "☀️";
        const wd = next === "sepia" ? "護眼" : next === "dark" ? "夜間" : "日間";
        document.getElementById("ebookThemeBtn").innerHTML = ic + '<span class="ebook-ctrl-text"> ' + wd + "</span>";
      });

      document.getElementById("ebookZoomOutBtn").addEventListener("click", () => {
        ebookState.zoom = Math.max(0.6, Math.round((ebookState.zoom - 0.15) * 100) / 100);
        drawCurrentPage(ebookState.page);
      });
      document.getElementById("ebookZoomInBtn").addEventListener("click", () => {
        ebookState.zoom = Math.min(2.2, Math.round((ebookState.zoom + 0.15) * 100) / 100);
        drawCurrentPage(ebookState.page);
      });
      if (zoomResetBtn) {
        zoomResetBtn.addEventListener("click", () => {
          ebookState.zoom = 1.0;
          drawCurrentPage(ebookState.page);
        });
      }

      prevBtn.addEventListener("click", goEbookPrev);
      nextBtn.addEventListener("click", goEbookNext);
      pageInput.addEventListener("change", () => {
        const target = parseInt(pageInput.value, 10);
        if (!isNaN(target)) drawCurrentPage(target);
      });
      if (rangeSlider) {
        rangeSlider.addEventListener("input", () => {
          if (pageInput) pageInput.value = rangeSlider.value;
        });
        rangeSlider.addEventListener("change", () => {
          const target = parseInt(rangeSlider.value, 10);
          if (!isNaN(target)) drawCurrentPage(target);
        });
      }

      // Auto-refit PDF page cleanly when rotating phone or resizing browser
      if (ebookResizeHandler) window.removeEventListener("resize", ebookResizeHandler);
      let resizeTimer = null;
      ebookResizeHandler = () => {
        if (resizeTimer) clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
          if (currentView === "ebooks" && ebookState.activeBook && ebookState.totalPages > 0) {
            drawCurrentPage(ebookState.page);
          }
        }, 220);
      };
      window.addEventListener("resize", ebookResizeHandler);

      // Touch swipe flip when zoom <= 1.05
      attachSwipeNavigation(
        stageEl,
        () => { if (ebookState.zoom <= 1.05) goEbookPrev(); },
        () => { if (ebookState.zoom <= 1.05) goEbookNext(); }
      );

      // Load signed PDF URL and render saved page
      (async () => {
        try {
          let pdfUrl = "";
          if (window.CloudSync && window.CloudSync.isConfigured() && window.CloudSync.getUser()) {
            pdfUrl = await window.CloudSync.getEbookSignedUrl(book.storagePath);
          } else {
            throw new Error("線上電子書需要登入雲端帳號後才能存取私有教材。");
          }
          const opened = await window.EbookReader.open(pdfUrl);
          if (!ebookState.activeBook || ebookState.activeBook.id !== book.id) return;
          ebookState.totalPages = opened.totalPages;
          const saved = state.ebookProgress && state.ebookProgress[book.id];
          const startPage = saved && saved.page ? Math.min(saved.page, opened.totalPages) : 1;
          await drawCurrentPage(startPage);
        } catch (err) {
          if (loadingBox) {
            loadingBox.innerHTML =
              '<div class="card empty-state"><div class="empty-state-icon">📖</div><h3>無法載入電子書</h3><p style="margin:8px 0 14px;color:var(--danger);font-size:13.5px;">' +
              escapeHtml(err && err.message ? err.message : String(err)) +
              '</p><button class="btn btn-primary" id="ebookErrBackBtn">返回書架</button></div>';
            const backErr = document.getElementById("ebookErrBackBtn");
            if (backErr) {
              backErr.addEventListener("click", () => {
                cleanupEbookReader();
                ebookState.activeBook = null;
                renderEbooks(area);
              });
            }
          }
        }
      })();
      return;
    }

    document.body.classList.remove("ebook-reading-mobile");

    // 2. Bookshelf View
    const cats = [
      { key: "all", label: "全部 (" + catalog.length + ")" },
      { key: "level1", label: "🟢 1級課件 (" + catalog.filter((b) => b.category === "level1").length + ")" },
      { key: "level2", label: "🟣 2級課件 (" + catalog.filter((b) => b.category === "level2").length + ")" },
      { key: "mindmaps", label: "🧠 思維導圖 (" + catalog.filter((b) => b.category === "mindmaps").length + ")" },
      { key: "books", label: "📘 入門教材 (" + catalog.filter((b) => b.category === "books").length + ")" }
    ];

    // Find most recently read book for quick resume
    const progMap = state.ebookProgress || {};
    let recentBook = null;
    let recentTs = 0;
    catalog.forEach((b) => {
      const p = progMap[b.id];
      if (p && p.updatedAt && p.updatedAt > recentTs) {
        recentTs = p.updatedAt;
        recentBook = b;
      }
    });

    const recentBannerHtml = recentBook
      ? (function () {
          const p = progMap[recentBook.id];
          const pct = p.totalPages ? Math.round((p.page / p.totalPages) * 100) : 0;
          return (
            '<div class="card" style="margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap;background:linear-gradient(135deg,#eff6ff 0%,#f5f3ff 100%);border-color:#bfdbfe;">' +
              '<div>' +
                '<div style="font-size:12px;font-weight:700;color:var(--primary);margin-bottom:3px;">📖 繼續上次閱讀</div>' +
                '<div style="font-weight:700;font-size:15px;">' + escapeHtml(recentBook.title) + '</div>' +
                '<div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">上次讀到第 ' + p.page + ' / ' + p.totalPages + ' 頁（' + pct + '%）</div>' +
              '</div>' +
              '<button class="btn btn-primary" data-open-ebook="' + escapeHtml(recentBook.id) + '">繼續閱讀 →</button>' +
            '</div>'
          );
        })()
      : "";

    const kw = (ebookState.query || "").trim().toLowerCase();
    const filtered = catalog.filter((b) => {
      if (ebookState.category !== "all" && b.category !== ebookState.category) return false;
      if (kw && !b.title.toLowerCase().includes(kw) && !b.topic.toLowerCase().includes(kw)) return false;
      return true;
    });

    const spineLabel = { level1: "1級", level2: "2級", mindmaps: "導圖", books: "教材" };

    const gridHtml =
      filtered.length === 0
        ? '<div class="card empty-state"><div class="empty-state-icon">🔍</div><h3>找不到符合的電子書</h3></div>'
        : '<div class="ebook-grid">' +
          filtered
            .map((b) => {
              const p = progMap[b.id];
              const pct = p && p.totalPages ? Math.round((p.page / p.totalPages) * 100) : 0;
              return (
                '<button class="ebook-card" data-open-ebook="' + escapeHtml(b.id) + '">' +
                  '<div class="ebook-card-head">' +
                    '<div class="ebook-spine" style="background:' + b.coverColor + ';"><span>' + (spineLabel[b.category] || "PDF") + '</span><span style="font-size:10px;opacity:0.85;">PDF</span></div>' +
                    '<div style="flex:1;min-width:0;">' +
                      '<div class="ebook-title">' + escapeHtml(b.title) + '</div>' +
                      '<div class="ebook-sub">對應考點：' + escapeHtml(b.topic) + ' · ' + b.sizeMB + ' MB</div>' +
                    '</div>' +
                  '</div>' +
                  '<div>' +
                    '<div class="progress-track" style="height:6px;margin-bottom:6px;"><div class="progress-fill" style="width:' + pct + '%;background:' + b.coverColor + ';"></div></div>' +
                    '<div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text-muted);">' +
                      '<span>' + (p ? "已讀至第 " + p.page + " / " + p.totalPages + " 頁" : "尚未閱讀") + '</span>' +
                      '<span style="color:var(--primary);font-weight:600;">' + (p ? "繼續閱讀 →" : "開始閱讀 →") + '</span>' +
                    '</div>' +
                  '</div>' +
                '</button>'
              );
            })
            .join("") +
          '</div>';

    area.innerHTML =
      recentBannerHtml +
      '<div class="ebook-shelf-bar">' +
        '<div class="ebook-chips-scroll">' +
          cats
            .map((c) => '<button class="quick-chip' + (ebookState.category === c.key ? " active" : "") + '" data-ecat="' + c.key + '">' + c.label + '</button>')
            .join("") +
        '</div>' +
        '<input class="text-input" id="ebookSearchInput" type="search" placeholder="搜尋課件或考點..." value="' + escapeHtml(ebookState.query) + '" style="min-width:190px;" />' +
      '</div>' +
      gridHtml;

    area.querySelectorAll("[data-ecat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        ebookState.category = btn.dataset.ecat;
        renderEbooks(area);
      });
    });

    const searchInput = document.getElementById("ebookSearchInput");
    if (searchInput) {
      searchInput.addEventListener("input", () => {
        ebookState.query = searchInput.value;
        renderEbooks(area);
        const ref = document.getElementById("ebookSearchInput");
        if (ref) {
          ref.focus();
          ref.setSelectionRange(ref.value.length, ref.value.length);
        }
      });
    }

    area.querySelectorAll("[data-open-ebook]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = catalog.find((b) => b.id === btn.dataset.openEbook);
        if (!found) return;
        const saved = progMap[found.id];
        ebookState.activeBook = found;
        ebookState.page = saved && saved.page ? saved.page : 1;
        ebookState.totalPages = saved && saved.totalPages ? saved.totalPages : 0;
        ebookState.zoom = 1.0;
        renderEbooks(area);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  // ==================== View 5: Python & Turtle Playground ====================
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
        practiceState.quickMode = "custom";
        practiceState.roundLabel = wrongbookTab === "wrong" ? "錯題集中重練" : wrongbookTab === "favorite" ? "收藏題目重練" : "筆記題目複習";
        practiceState.initialized = true;
        practiceState.sessionAnswers = {};
        rebuildPracticeList(source.map((q) => q.id));
        doNavigate("practice");
      });
    }
    area.querySelectorAll("[data-redo-one]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qid = btn.dataset.redoOne;
        practiceState.quickMode = "custom";
        practiceState.roundLabel = "單題精準複習";
        practiceState.initialized = true;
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
          '<div class="card-header" style="flex-wrap:wrap;"><div class="card-title">📋 ' + escapeHtml(S.overview.title) + '</div><span class="tag tag-type">' + S.overview.examTime + ' · ' + S.overview.totalScore + '</span></div>' +
          '<div class="table-scroll"><table class="ref-table"><thead><tr><th>題型</th><th>常規題量</th><th>分值佔比</th><th>核心考查方向</th></tr></thead><tbody>' +
            S.overview.structure.map((r) => '<tr><td><strong>' + r.part + '</strong></td><td>' + r.count + '</td><td>' + r.score + '</td><td>' + r.focus + '</td></tr>').join("") +
          '</tbody></table></div>' +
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
          '<div class="table-scroll"><table class="ref-table"><thead><tr><th>指令與縮寫</th><th>功能說明</th></tr></thead><tbody>' +
            S.turtleCheatSheet.map((r) => '<tr><td><code class="code-inline">' + escapeHtml(r.cmd) + '</code></td><td>' + escapeHtml(r.desc) + '</td></tr>').join("") +
          '</tbody></table></div>' +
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
        startChapterRound(btn.dataset.sylLevel, btn.dataset.sylTopic, 15);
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
            '<div class="form-two-col">' +
              '<div><label style="display:block;font-weight:600;margin-bottom:4px;">級別</label><select class="filter-select" id="cqLevel" style="width:100%"><option value="1">Python 1級</option><option value="2">Python 2級</option></select></div>' +
              '<div><label style="display:block;font-weight:600;margin-bottom:4px;">題型</label><select class="filter-select" id="cqType" style="width:100%"><option value="single">單選題</option><option value="truefalse">判斷題</option></select></div>' +
            '</div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">知識點標籤</label><input class="text-input" id="cqTopic" style="width:100%" value="自訂練習題" required /></div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">題幹內容</label><textarea class="note-textarea" id="cqStem" required placeholder="請輸入題目敘述..."></textarea></div>' +
            '<div><label style="display:block;font-weight:600;margin-bottom:4px;">程式碼片段（選填）</label><textarea class="note-textarea" id="cqCode" style="font-family:Consolas,monospace;" placeholder="若有程式碼可貼於此處..."></textarea></div>' +
            '<div id="cqOptionsWrap">' +
              '<label style="display:block;font-weight:600;margin-bottom:4px;">四個選項（單選題）</label>' +
              '<div class="form-two-col">' +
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
      a.download = "python-exam-prep-backup-" + todayStr() + ".json";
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
    if (currentView === "ebooks" && ebookState.activeBook) {
      if (e.key === "ArrowLeft") {
        const prevBtn = document.getElementById("ebookPrevPageBtn");
        if (prevBtn && !prevBtn.disabled) prevBtn.click();
      } else if (e.key === "ArrowRight") {
        const nextBtn = document.getElementById("ebookNextPageBtn");
        if (nextBtn && !nextBtn.disabled) nextBtn.click();
      }
      return;
    }
    if (currentView !== "practice" || practiceState.list.length === 0) return;

    const q = practiceState.list[practiceState.index];
    const area = document.getElementById("contentArea");

    if (e.key === "ArrowLeft" && practiceState.index > 0) {
      practiceState.index--;
      renderPractice(area);
      scrollToQuestionTop();
    } else if (e.key === "ArrowRight" && practiceState.index < practiceState.list.length - 1) {
      practiceState.index++;
      renderPractice(area);
      scrollToQuestionTop();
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

  function renderLoadingSkeleton(area) {
    area.innerHTML =
      '<div class="skeleton-wrap" aria-busy="true" aria-label="載入中">' +
        '<div class="skeleton-box skeleton-hero"></div>' +
        '<div class="skeleton-strip">' +
          '<div class="skeleton-box skeleton-step"></div>' +
          '<div class="skeleton-box skeleton-step"></div>' +
          '<div class="skeleton-box skeleton-step"></div>' +
        '</div>' +
        '<div class="skeleton-card">' +
          '<div class="skeleton-box skeleton-line" style="width:42%;"></div>' +
          '<div class="skeleton-grid">' +
            '<div class="skeleton-box skeleton-tile"></div>' +
            '<div class="skeleton-box skeleton-tile"></div>' +
            '<div class="skeleton-box skeleton-tile"></div>' +
            '<div class="skeleton-box skeleton-tile"></div>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  async function enterCloudApp() {
    const authGate = document.getElementById("authGate");
    if (authGate) authGate.classList.add("hidden");
    const area = document.getElementById("contentArea");

    try {
      // 1. Instant boot from local IndexedDB cache on refresh (no waiting!)
      const cached = await window.CloudSync.loadCachedBank();
      if (cached && cached.questions.length > 0) {
        cloudPapers = cached.papers;
        cloudQuestions = cached.questions;
        updateGlobalBadges();
        const restored = restoreSession();
        if (!restored) rebuildPracticeList();
        renderCurrentView();

        // Silently sync latest cloud progress in background
        window.CloudSync.loadProgress().then((remoteState) => {
          if (remoteState) {
            state = mergeLocalAndRemoteState(state, remoteState);
            try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
            updateGlobalBadges();
          } else {
            window.CloudSync.scheduleSaveProgress(state);
          }
        }).catch(() => {});

        // Silently refresh question bank in background if cache is > 12h old
        if (cached.isStale) {
          window.CloudSync.fetchQuestionBank(true).then((fresh) => {
            cloudPapers = fresh.papers;
            cloudQuestions = fresh.questions;
            updateGlobalBadges();
          }).catch(() => {});
        }
        return;
      }

      // 2. First load on this device: show pure visual skeleton shimmer animation (no technical wording)
      renderLoadingSkeleton(area);

      const bank = await window.CloudSync.fetchQuestionBank(false);
      cloudPapers = bank.papers;
      cloudQuestions = bank.questions;

      const remoteState = await window.CloudSync.loadProgress();
      if (remoteState) {
        state = mergeLocalAndRemoteState(state, remoteState);
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) {}
      } else {
        window.CloudSync.scheduleSaveProgress(state);
      }

      updateGlobalBadges();
      const restored = restoreSession();
      if (!restored) {
        rebuildPracticeList();
      }
      renderCurrentView();
    } catch (err) {
      area.innerHTML =
        '<div class="card empty-state"><div class="empty-state-icon">⚠️</div><h3>題庫載入失敗</h3><p style="margin:8px 0 14px;color:var(--danger);">' +
        escapeHtml(err && err.message ? err.message : String(err)) +
        '</p><button class="btn btn-primary" onclick="location.reload()">重新整理重試</button></div>';
    }
  }

  function bindAuthGateEvents() {
    const submitBtn = document.getElementById("authSubmitBtn");
    const msgEl = document.getElementById("authMessage");
    const form = document.getElementById("authForm");
    const logoutBtn = document.getElementById("cloudLogoutBtn");

    function showAuthMsg(text, isSuccess) {
      msgEl.textContent = text;
      msgEl.classList.remove("hidden");
      msgEl.classList.toggle("success", !!isSuccess);
    }

    if (form) {
      form.addEventListener("submit", async (e) => {
        e.preventDefault();
        const email = document.getElementById("authEmail").value.trim();
        const pwd = document.getElementById("authPassword").value;
        submitBtn.disabled = true;
        msgEl.classList.add("hidden");
        try {
          submitBtn.textContent = "登入中...";
          await window.CloudSync.signIn(email, pwd);
          await enterCloudApp();
        } catch (err) {
          showAuthMsg((err && err.message) || "登入失敗，請檢查 Email 與密碼是否正確", false);
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "登入並載入雲端題庫";
        }
      });
    }

    if (logoutBtn) {
      logoutBtn.addEventListener("click", async () => {
        await window.CloudSync.signOut();
        clearPersistedSession();
        cloudQuestions = null;
        cloudPapers = null;
        examSession = null;
        practiceState.list = [];
        practiceState.initialized = false;
        practiceState.sessionAnswers = {};
        const gate = document.getElementById("authGate");
        if (gate) gate.classList.remove("hidden");
        showToast("已登出雲端帳號");
      });
    }
  }

  async function bootstrap() {
    document.querySelectorAll(".nav-item, .bottom-nav-item").forEach((btn) => {
      btn.addEventListener("click", () => navigate(btn.dataset.view));
    });
    const sidebarEl = document.getElementById("sidebar");
    const sidebarBackdrop = document.getElementById("sidebarBackdrop");
    function setSidebarOpen(isOpen) {
      sidebarEl.classList.toggle("open", isOpen);
      if (sidebarBackdrop) sidebarBackdrop.classList.toggle("hidden", !isOpen);
    }
    document.getElementById("openSidebarBtn").addEventListener("click", () => setSidebarOpen(true));
    document.getElementById("closeSidebarBtn").addEventListener("click", () => setSidebarOpen(false));
    if (sidebarBackdrop) sidebarBackdrop.addEventListener("click", () => setSidebarOpen(false));
    document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
    document.getElementById("modalBackdrop").addEventListener("click", (e) => {
      if (e.target.id === "modalBackdrop") closeModal();
    });

    // Click any exam image to view full-size in modal
    document.body.addEventListener("click", (e) => {
      const target = e.target;
      if (target && target.classList && target.classList.contains("exam-img")) {
        e.stopPropagation();
        const rawSrc = target.getAttribute("src") || "";
        if (!/^(https?:\/\/|assets\/)/i.test(rawSrc)) return;
        openModal(
          "試題附圖原圖檢視",
          '<div style="text-align:center;"><img src="' + escapeHtml(rawSrc) + '" alt="試題附圖" style="max-width:100%;max-height:65vh;border-radius:8px;border:1px solid var(--border);" /></div>',
          [{ label: "關閉", cls: "btn-primary", onClick: closeModal }]
        );
      }
    });

    bindAuthGateEvents();

    // Register PWA Service Worker (only on http/https) and listen for install prompt
    if ("serviceWorker" in navigator && (location.protocol === "https:" || location.protocol === "http:")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
    let deferredInstallPrompt = null;
    const pwaBtn = document.getElementById("pwaInstallBtn");
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (pwaBtn) pwaBtn.classList.remove("hidden");
    });
    if (pwaBtn) {
      pwaBtn.addEventListener("click", async () => {
        if (!deferredInstallPrompt) return;
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
        deferredInstallPrompt = null;
        pwaBtn.classList.add("hidden");
      });
    }
    window.addEventListener("appinstalled", () => {
      if (pwaBtn) pwaBtn.classList.add("hidden");
      showToast("已成功安裝至主畫面！");
    });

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
      const restored = restoreSession();
      if (!restored) {
        rebuildPracticeList();
      }
      renderCurrentView();
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
