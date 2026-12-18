(function () {
  const PDFJS_SOURCES = [
    {
      base: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174",
      lib: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
      worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
    },
    {
      base: "https://unpkg.com/pdfjs-dist@3.11.174",
      lib: "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.min.js",
      worker: "https://unpkg.com/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
    }
  ];

  let activeBase = PDFJS_SOURCES[0].base;
  let loadLibPromise = null;
  let pdfDoc = null;
  let currentRenderTask = null;
  let currentPage = 1;
  let totalPages = 0;
  let zoomMultiplier = 1.0;

  function loadScript(url) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = url;
      s.async = true;
      const timer = setTimeout(() => {
        s.remove();
        reject(new Error("timeout"));
      }, 10000);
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

  async function ensurePdfJs() {
    if (window.pdfjsLib) return true;
    if (loadLibPromise) return loadLibPromise;

    loadLibPromise = (async () => {
      for (const src of PDFJS_SOURCES) {
        try {
          await loadScript(src.lib);
          if (window.pdfjsLib) {
            activeBase = src.base;
            window.pdfjsLib.GlobalWorkerOptions.workerSrc = src.worker;
            return true;
          }
        } catch (e) {}
      }
      loadLibPromise = null;
      return false;
    })();
    return loadLibPromise;
  }

  async function destroy() {
    if (currentRenderTask) {
      try { currentRenderTask.cancel(); } catch (e) {}
      currentRenderTask = null;
    }
    if (pdfDoc) {
      try { await pdfDoc.destroy(); } catch (e) {}
      pdfDoc = null;
    }
    currentPage = 1;
    totalPages = 0;
  }

  async function open(url, onProgress) {
    const ok = await ensurePdfJs();
    if (!ok) {
      throw new Error("無法載入電子書閱讀引擎（PDF.js），請檢查網路連線後重試。");
    }
    await destroy();

    const loadingTask = window.pdfjsLib.getDocument({
      url: url,
      cMapUrl: activeBase + "/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: activeBase + "/standard_fonts/"
    });

    if (typeof onProgress === "function") {
      loadingTask.onProgress = (p) => {
        if (p && p.total > 0) {
          onProgress(Math.min(100, Math.round((p.loaded / p.total) * 100)));
        }
      };
    }

    pdfDoc = await loadingTask.promise;
    totalPages = pdfDoc.numPages || 1;
    return { totalPages };
  }

  async function renderPage(pageNum, canvasEl, stageEl, zoom) {
    if (!pdfDoc || !canvasEl) return null;
    const clamped = Math.min(Math.max(1, Number(pageNum) || 1), totalPages);
    currentPage = clamped;
    if (typeof zoom === "number" && zoom > 0) {
      zoomMultiplier = zoom;
    }

    if (currentRenderTask) {
      try { currentRenderTask.cancel(); } catch (e) {}
      currentRenderTask = null;
    }

    const page = await pdfDoc.getPage(clamped);
    const unscaledViewport = page.getViewport({ scale: 1.0 });
    const isNarrow = window.innerWidth <= 640;
    const pad = isNarrow ? 8 : 24;
    const availWidth = Math.max(260, (stageEl ? stageEl.clientWidth - pad : 720));
    const fitScale = Math.min(2.2, availWidth / unscaledViewport.width);
    const displayScale = Math.max(0.45, Math.min(3.0, fitScale * zoomMultiplier));

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderViewport = page.getViewport({ scale: displayScale * dpr });
    const cssWidth = Math.round(unscaledViewport.width * displayScale);
    const cssHeight = Math.round(unscaledViewport.height * displayScale);

    canvasEl.width = Math.round(renderViewport.width);
    canvasEl.height = Math.round(renderViewport.height);
    canvasEl.style.width = cssWidth + "px";
    canvasEl.style.height = cssHeight + "px";

    const ctx = canvasEl.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    const task = page.render({ canvasContext: ctx, viewport: renderViewport });
    currentRenderTask = task;
    try {
      await task.promise;
    } catch (err) {
      if (err && err.name === "RenderingCancelledException") {
        return null;
      }
      throw err;
    } finally {
      if (currentRenderTask === task) currentRenderTask = null;
    }

    return { page: clamped, totalPages };
  }

  window.EbookReader = {
    open,
    renderPage,
    destroy,
    getCurrentPage: () => currentPage,
    getTotalPages: () => totalPages
  };
})();
