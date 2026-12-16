(function () {
  const CDN_SOURCES = [
    {
      name: "jsDelivr",
      core: "https://cdn.jsdelivr.net/npm/skulpt@1.2.0/dist/skulpt.min.js",
      stdlib: "https://cdn.jsdelivr.net/npm/skulpt@1.2.0/dist/skulpt-stdlib.js"
    },
    {
      name: "unpkg",
      core: "https://unpkg.com/skulpt@1.2.0/dist/skulpt.min.js",
      stdlib: "https://unpkg.com/skulpt@1.2.0/dist/skulpt-stdlib.js"
    },
    {
      name: "GitHub CDN",
      core: "https://cdn.jsdelivr.net/gh/skulpt/skulpt-dist/skulpt.min.js",
      stdlib: "https://cdn.jsdelivr.net/gh/skulpt/skulpt-dist/skulpt-stdlib.js"
    }
  ];

  let engineState = "idle"; // idle | loading | ready | offline
  let statusListeners = [];
  let loadPromise = null;

  function notifyStatus(state, message) {
    engineState = state;
    statusListeners.forEach((fn) => {
      try { fn(state, message); } catch (e) {}
    });
  }

  function loadScript(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = url;
      script.async = true;
      const timer = setTimeout(() => {
        script.remove();
        reject(new Error("timeout"));
      }, timeoutMs || 8000);
      script.onload = () => {
        clearTimeout(timer);
        resolve();
      };
      script.onerror = () => {
        clearTimeout(timer);
        script.remove();
        reject(new Error("load failed"));
      };
      document.head.appendChild(script);
    });
  }

  async function init(onStatus) {
    if (onStatus) statusListeners.push(onStatus);
    if (window.Sk && window.Sk.builtinFiles) {
      notifyStatus("ready", "Python 3 & Turtle 引擎已就緒");
      return true;
    }
    if (loadPromise) return loadPromise;

    notifyStatus("loading", "正在載入 Python 3 引擎...");
    loadPromise = (async () => {
      for (const src of CDN_SOURCES) {
        try {
          if (!window.Sk) {
            await loadScript(src.core, 7000);
          }
          if (!window.Sk || !window.Sk.builtinFiles) {
            await loadScript(src.stdlib, 9000);
          }
          if (window.Sk && window.Sk.builtinFiles) {
            notifyStatus("ready", "Python 3 & Turtle 已就緒 (" + src.name + ")");
            return true;
          }
        } catch (err) {
          // Try next CDN
        }
      }
      notifyStatus("offline", "離線模式（無法載入 Skulpt，仍可刷題與對照參考解答）");
      loadPromise = null;
      return false;
    })();

    return loadPromise;
  }

  function builtinRead(filename) {
    if (!window.Sk || !Sk.builtinFiles || !Sk.builtinFiles["files"][filename]) {
      throw "找不到標準庫模組：'" + filename + "'";
    }
    return Sk.builtinFiles["files"][filename];
  }

  function formatPythonError(err) {
    const raw = err ? err.toString() : "未知執行錯誤";
    if (raw.indexOf("TimeLimitError") !== -1) {
      return "⏱️ 執行逾時：程式執行時間過長，請檢查 while / for 循環是否發生死循環！\n(" + raw + ")";
    }
    return raw;
  }

  async function run(options) {
    const {
      code = "",
      stdin = "",
      turtleTargetId = null,
      silentPrompt = false,
      timeoutMs = 6000
    } = options || {};

    const ready = await init();
    if (!ready) {
      return {
        ok: false,
        output: "",
        error: "目前處於離線或無法連線 CDN 狀態，未能載入瀏覽器端 Python 執行引擎。請連網後點擊「重試載入引擎」，或先對照參考解答與評分點練習。"
      };
    }

    let output = "";
    const stdinLines = stdin === "" ? [] : stdin.replace(/\r\n/g, "\n").split("\n");
    let lineIdx = 0;

    if (turtleTargetId) {
      const targetEl = document.getElementById(turtleTargetId);
      if (targetEl) {
        targetEl.innerHTML = "";
      }
      Sk.TurtleGraphics = {
        target: turtleTargetId,
        width: 420,
        height: 300,
        animate: true
      };
    } else {
      Sk.TurtleGraphics = { target: "" };
    }

    Sk.pre = "";
    Sk.configure({
      output: function (text) {
        output += text;
      },
      read: builtinRead,
      __future__: Sk.python3,
      execLimit: timeoutMs,
      inputfun: function (promptText) {
        if (lineIdx < stdinLines.length) {
          return stdinLines[lineIdx++];
        }
        if (silentPrompt) {
          return "";
        }
        const ans = window.prompt(promptText || "程式呼叫了 input()，請輸入測試資料：");
        return ans === null ? "" : ans;
      },
      inputfunTakesPrompt: true
    });

    try {
      await Sk.misceval.asyncToPromise(function () {
        return Sk.importMainWithBody("<stdin>", false, code, true);
      });
      return { ok: true, output: output, error: null };
    } catch (err) {
      return { ok: false, output: output, error: formatPythonError(err) };
    }
  }

  function normalizeOutput(str) {
    return (str || "")
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => line.trimEnd())
      .join("\n")
      .trim();
  }

  async function judge(code, testCases) {
    const results = [];
    let passed = 0;
    for (let i = 0; i < testCases.length; i++) {
      const tc = testCases[i];
      const res = await run({
        code: code,
        stdin: tc.input || "",
        turtleTargetId: null,
        silentPrompt: true,
        timeoutMs: 4000
      });
      const actual = normalizeOutput(res.output);
      const expected = normalizeOutput(tc.expected);
      const isPass = res.ok && actual === expected;
      if (isPass) passed++;
      results.push({
        index: i + 1,
        input: tc.input,
        expected: expected,
        actual: res.ok ? actual : "(執行錯誤) " + res.error,
        pass: isPass
      });
    }
    return {
      total: testCases.length,
      passed: passed,
      allPassed: passed === testCases.length && testCases.length > 0,
      results: results
    };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function highlightPython(code) {
    const escaped = escapeHtml(code || "");
    const lines = escaped.split("\n");
    const keywords = new Set([
      "False", "None", "True", "and", "as", "assert", "break", "class",
      "continue", "def", "del", "elif", "else", "except", "finally", "for",
      "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
      "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"
    ]);
    const builtins = new Set([
      "print", "input", "int", "float", "str", "list", "tuple", "dict", "set",
      "range", "len", "sum", "max", "min", "sorted", "type", "round", "abs"
    ]);

    return lines.map((line) => {
      // Split comment outside simple quotes
      let result = "";
      let i = 0;
      while (i < line.length) {
        const ch = line[i];
        if (ch === "#") {
          result += '<span class="tok-cmt">' + line.slice(i) + "</span>";
          break;
        }
        if (ch === "'" || ch === '"') {
          const quote = ch;
          let j = i + 1;
          while (j < line.length && line[j] !== quote) {
            if (line[j] === "\\") j++;
            j++;
          }
          j = Math.min(j + 1, line.length);
          result += '<span class="tok-str">' + line.slice(i, j) + "</span>";
          i = j;
          continue;
        }
        if (/[A-Za-z_]/.test(ch)) {
          let j = i + 1;
          while (j < line.length && /[A-Za-z0-9_]/.test(line[j])) j++;
          const word = line.slice(i, j);
          if (keywords.has(word)) {
            result += '<span class="tok-kw">' + word + "</span>";
          } else if (builtins.has(word)) {
            result += '<span class="tok-fn">' + word + "</span>";
          } else {
            result += word;
          }
          i = j;
          continue;
        }
        if (/[0-9]/.test(ch)) {
          let j = i + 1;
          while (j < line.length && /[0-9.]/.test(line[j])) j++;
          result += '<span class="tok-num">' + line.slice(i, j) + "</span>";
          i = j;
          continue;
        }
        result += ch;
        i++;
      }
      return result;
    }).join("\n");
  }

  window.PythonEngine = {
    init: init,
    isReady: () => engineState === "ready",
    getState: () => engineState,
    run: run,
    judge: judge,
    highlightPython: highlightPython,
    escapeHtml: escapeHtml
  };
})();
