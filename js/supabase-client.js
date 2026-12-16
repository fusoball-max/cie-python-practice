(function () {
  const SUPABASE_CDNS = [
    "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.8/dist/umd/supabase.min.js",
    "https://unpkg.com/@supabase/supabase-js@2.49.8/dist/umd/supabase.min.js"
  ];

  let client = null;
  let currentUser = null;
  let signedUrlMap = {};
  let syncTimer = null;
  let syncStatusCb = null;

  function getConfig() {
    const cfg = window.CIE_SUPABASE_CONFIG || {};
    return {
      url: (cfg.url || "").trim().replace(/\/+$/, ""),
      publishableKey: (cfg.publishableKey || "").trim(),
      requireLogin: cfg.requireLogin !== false,
      storageBucket: cfg.storageBucket || "exam-images"
    };
  }

  function isConfigured() {
    const cfg = getConfig();
    return Boolean(cfg.url && cfg.publishableKey);
  }

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url;
      s.async = true;
      const timer = setTimeout(() => {
        s.remove();
        reject(new Error("timeout"));
      }, 9000);
      s.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      s.onerror = () => {
        clearTimeout(timer);
        s.remove();
        reject(new Error("failed"));
      };
      document.head.appendChild(s);
    });
  }

  async function ensureSdkLoaded() {
    if (window.supabase && typeof window.supabase.createClient === "function") {
      return true;
    }
    for (const url of SUPABASE_CDNS) {
      try {
        await loadScript(url);
        if (window.supabase && typeof window.supabase.createClient === "function") {
          return true;
        }
      } catch (e) {}
    }
    return false;
  }

  function notifySync(state, msg) {
    if (typeof syncStatusCb === "function") {
      try { syncStatusCb(state, msg); } catch (e) {}
    }
  }

  async function init(onSyncStatus) {
    syncStatusCb = onSyncStatus || null;
    if (!isConfigured()) {
      notifySync("local", "本地離線模式（未設定 Supabase）");
      return { enabled: false, user: null };
    }
    notifySync("loading", "連接 Supabase 雲端中...");
    const ok = await ensureSdkLoaded();
    if (!ok) {
      notifySync("error", "無法載入 Supabase SDK（請檢查網路）");
      return { enabled: true, error: "無法載入 Supabase SDK，請檢查網路連線。", user: null };
    }

    const cfg = getConfig();
    client = window.supabase.createClient(cfg.url, cfg.publishableKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    const { data, error } = await client.auth.getSession();
    if (error) {
      notifySync("error", "讀取登入狀態失敗");
      return { enabled: true, error: error.message, user: null };
    }

    currentUser = data && data.session ? data.session.user : null;
    if (currentUser) {
      notifySync("ready", "雲端已連線：" + currentUser.email);
    } else {
      notifySync("auth", "請登入以載入雲端題庫");
    }
    return { enabled: true, user: currentUser };
  }

  async function signIn(email, password) {
    if (!client) throw new Error("Supabase 尚未初始化");
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = data.user;
    notifySync("ready", "雲端已連線：" + currentUser.email);
    return currentUser;
  }

  async function signUp(email, password) {
    if (!client) throw new Error("Supabase 尚未初始化");
    const { data, error } = await client.auth.signUp({ email, password });
    if (error) throw error;
    if (data.session && data.user) {
      currentUser = data.user;
      notifySync("ready", "雲端已連線：" + currentUser.email);
    }
    return data;
  }

  async function signOut() {
    if (!client) return;
    await client.auth.signOut();
    currentUser = null;
    signedUrlMap = {};
    notifySync("auth", "已登出");
  }

  function mapQuestionRow(r) {
    const q = {
      id: r.id,
      level: r.level,
      type: r.type,
      topic: r.topic,
      isRealExam: !!r.is_real_exam,
      isTeacherFocus: !!r.is_teacher_focus,
      stem: r.stem || "",
      explanation: r.explanation || ""
    };
    if (r.coding_mode) q.codingMode = r.coding_mode;
    if (r.paper_id) q.paperId = r.paper_id;
    if (r.paper_title) q.paperTitle = r.paper_title;
    if (r.exam_date) q.examDate = r.exam_date;
    if (r.difficulty) q.difficulty = r.difficulty;
    if (r.code) q.code = r.code;
    if (r.options) q.options = r.options;
    if (r.answer !== null && r.answer !== undefined) q.answer = r.answer;
    if (r.teacher_tip) q.teacherTip = r.teacher_tip;
    if (r.input_desc) q.inputDesc = r.input_desc;
    if (r.output_desc) q.outputDesc = r.output_desc;
    if (r.sample_input) q.sampleInput = r.sample_input;
    if (r.sample_output) q.sampleOutput = r.sample_output;
    if (r.starter_code) q.starterCode = r.starter_code;
    if (r.solution) q.solution = r.solution;
    if (r.rubric) q.rubric = r.rubric;
    if (r.test_cases) q.testCases = r.test_cases;
    if (r.turtle_checks) q.turtleChecks = r.turtle_checks;
    return q;
  }

  function mapPaperRow(r) {
    return {
      paperId: r.paper_id,
      title: r.title,
      level: r.level,
      examDate: r.exam_date,
      total: r.total,
      single: r.single_count,
      truefalse: r.truefalse_count,
      coding: r.coding_count
    };
  }

  async function preloadSignedImageUrls(questions) {
    const cfg = getConfig();
    const imgSet = new Set();
    const re = /\[\[IMG:([^\]]+)\]\]/g;
    questions.forEach((q) => {
      const fields = [q.stem, q.explanation, q.rubric, ...(q.options || [])];
      fields.forEach((txt) => {
        if (!txt) return;
        let m;
        while ((m = re.exec(txt)) !== null) {
          imgSet.add(m[1]);
        }
      });
    });

    const relPaths = Array.from(imgSet);
    if (relPaths.length === 0) return;

    // Storage object paths strip leading "assets/exam-images/"
    const storagePaths = relPaths.map((p) => p.replace(/^assets\/exam-images\//, ""));
    const CHUNK = 100;
    for (let i = 0; i < storagePaths.length; i += CHUNK) {
      const sliceStorage = storagePaths.slice(i, i + CHUNK);
      const sliceRel = relPaths.slice(i, i + CHUNK);
      const { data, error } = await client.storage
        .from(cfg.storageBucket)
        .createSignedUrls(sliceStorage, 60 * 60 * 4); // 4-hour signed URLs
      if (!error && Array.isArray(data)) {
        data.forEach((item, idx) => {
          if (item && item.signedUrl) {
            signedUrlMap[sliceRel[idx]] = item.signedUrl;
          }
        });
      }
    }
  }

  async function fetchQuestionBank() {
    if (!client || !currentUser) throw new Error("尚未登入");
    notifySync("loading", "正在從 Supabase 載入題庫...");

    // 1. Fetch exam papers
    const { data: paperRows, error: paperErr } = await client
      .from("exam_papers")
      .select("*")
      .order("exam_date", { ascending: false })
      .order("level", { ascending: true });
    if (paperErr) throw paperErr;

    // 2. Fetch all questions in 1000-row pages (PostgREST default cap = 1000)
    const allRows = [];
    const PAGE = 1000;
    let from = 0;
    while (true) {
      const { data: chunk, error: qErr } = await client
        .from("questions")
        .select("*")
        .order("sort_order", { ascending: true })
        .range(from, from + PAGE - 1);
      if (qErr) throw qErr;
      if (!chunk || chunk.length === 0) break;
      allRows.push(...chunk);
      if (chunk.length < PAGE) break;
      from += PAGE;
    }

    const papers = (paperRows || []).map(mapPaperRow);
    const questions = allRows.map(mapQuestionRow);

    // 3. Batch-generate signed URLs for private Storage images
    await preloadSignedImageUrls(questions);

    notifySync("ready", "雲端已同步 (" + questions.length + " 題)");
    return { papers, questions };
  }

  async function loadProgress() {
    if (!client || !currentUser) return null;
    const { data, error } = await client
      .from("user_progress")
      .select("*")
      .eq("user_id", currentUser.id)
      .maybeSingle();
    if (error) {
      console.warn("載入雲端進度失敗:", error);
      return null;
    }
    if (!data) return null;
    return {
      records: data.records || {},
      wrongBook: data.wrong_book || {},
      favorites: data.favorites || [],
      notes: data.notes || {},
      examHistory: data.exam_history || [],
      customQuestions: data.custom_questions || [],
      activityDates: data.activity_dates || []
    };
  }

  function scheduleSaveProgress(stateObj) {
    if (!client || !currentUser) return;
    if (syncTimer) clearTimeout(syncTimer);
    notifySync("loading", "雲端同步中...");
    syncTimer = setTimeout(async () => {
      try {
        const payload = {
          user_id: currentUser.id,
          records: stateObj.records || {},
          wrong_book: stateObj.wrongBook || {},
          favorites: stateObj.favorites || [],
          notes: stateObj.notes || {},
          exam_history: stateObj.examHistory || [],
          custom_questions: stateObj.customQuestions || [],
          activity_dates: stateObj.activityDates || [],
          updated_at: new Date().toISOString()
        };
        const { error } = await client
          .from("user_progress")
          .upsert(payload, { onConflict: "user_id" });
        if (error) throw error;
        notifySync("ready", "☁️ 已同步至雲端");
      } catch (err) {
        notifySync("error", "雲端同步失敗（已存於本機）");
      }
    }, 800);
  }

  function resolveImageSrc(relPath) {
    if (signedUrlMap[relPath]) return signedUrlMap[relPath];
    return relPath;
  }

  window.CloudSync = {
    getConfig,
    isConfigured,
    init,
    getUser: () => currentUser,
    signIn,
    signUp,
    signOut,
    fetchQuestionBank,
    loadProgress,
    scheduleSaveProgress,
    resolveImageSrc
  };
})();
