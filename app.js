/**
 * LDH투자 Private Quant MTS v6.0 — 통합 모바일 UI & 상태 컨트롤러 (app.js)
 * ------------------------------------------------------------------------------------
 * [SECTION 1] 영구 저장소(localStorage) 스키마 · 전역 상태(state) · 설정/스냅샷 관리
 * [SECTION 2] 6탭 내비게이션 · 안드로이드 뒤로가기 · 리서치 가이드 · 백업/복원/API 진단
 * [SECTION 3] 마켓 레짐(코스피·코스닥·선물) · 주도 섹터(대장/후발주) · 글로벌 매크로/뉴스
 * [SECTION 4] 워치리스트(그룹 관리) · 보유 포트폴리오(평단조정/피라미딩 심사) · 트랙레코드
 * [SECTION 5] 포지션 복구 시뮬레이터 · 증권사 잔고 캡처 한국어 OCR(Tesseract.js) 판독기
 * [SECTION 6] 개별 종목 즉시 조회 · 통합 스캐너(코어스윙 · 종가모멘텀 · 스마트머니 · 이중바닥)
 * [SECTION 7] 종목발굴 프리셋/상세 필터 · 포트폴리오 백테스트 · 1:1 종목 정량 비교 모달
 * [SECTION 8] 종목 상세 진단(시계열 예측 · 3중 MTF 타점 · 프라이스액션 · 수급 · 호가/VWAP · 차트)
 */
(function () {
  // ==================================================================
  // [SECTION 1] 영구 저장소(localStorage) 스키마 · 전역 상태 · 설정/스냅샷
  // ==================================================================
  const LS_KEYS = {
    WATCH: "jib_watchlist_v1",
    WATCH_FOLDERS: "jib_watch_folders_v1",
    HOLD: "jib_holdings_v1",
    JOURNAL: "jib_journal_v1",
    PICK_LOG: "jib_pick_log_v1",
    SCAN: "jib_last_scan_v1",
    WHALE: "jib_whale_scan_v1",
    DB: "jib_db_scan_v1",
    PREFS: "jib_prefs_v1",
    DARK: "jib_dark_v1",
    SKIP_UPDATE: "jib_skip_update_v1"
  };

  const APP_VERSION = "6.5";
  const APP_VERSION_CODE = 65;
  const UPDATE_APK_URL = "https://github.com/wlgpwlgp26/swingpro-kr/releases/download/latest/LDH-Invest.apk";
  const UPDATE_PAGE_URL = "https://wlgpwlgp26.github.io/swingpro-kr/download.html";
  const UPDATE_JSON_URL = "https://wlgpwlgp26.github.io/swingpro-kr/version.json";

  function lsLoad(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (_) {
      return fallback;
    }
  }
  function lsSave(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (_) {}
  }

  const state = {
    allResults: [],
    filtered: [],
    byCode: new Map(),
    selected: null,
    currentTf: "day",
    scanning: false,
    cancelled: false,
    whaleResults: [],
    dbResults: [],
    whaleScanning: false,
    whaleCancelled: false,
    scanMode: "SWING",
    currentTab: "home",
    prevTab: "home",
    navList: [],
    navLabel: "",
    navBusy: false,
    sectorData: { industries: [], themes: [] },
    leadingSectorMap: new Map(),
    marketRegime: { signal: "YELLOW", label: "선별 대응장", mult: 0.65 },
    marketFilterMaps: { KOSPI: new Map(), KOSDAQ: new Map() },
    kospiRows: [],
    currentSecTab: "industry",
    currentNewsCat: "mainnews",
    btMode: "TRAIL",
    watchlist: lsLoad(LS_KEYS.WATCH, []),  // [{ code, name, market, lastPrice, changeRate, grade, score, strategyType, folder }]
    watchFolders: lsLoad(LS_KEYS.WATCH_FOLDERS, ["기본", "매집·주도주", "단기·종가"]),
    activeWatchFolder: "ALL",
    holdings: lsLoad(LS_KEYS.HOLD, []),    // [{ code, name, buyPrice, qty, stopLoss, target1, target2, curPrice }]
    journal: lsLoad(LS_KEYS.JOURNAL, []),  // [{ code, name, buyPrice, sellPrice, qty, pnl, retPct, closedAt }]
    pickLog: lsLoad(LS_KEYS.PICK_LOG, []), // [{ date, mode, code, name, entryPrice, curPrice, retPct }]
    lastWatchSyncMs: 0,
    alertTimerId: null,
    firedAlerts: new Set(),
    _notifSeq: 2000,
    prefs: lsLoad(LS_KEYS.PREFS, { market: "ALL", scope: "100", mcap: 1000, tval: 50, exclPref: true, cap: 1000, riskPct: 1.5, alertMonitorOn: false, alertIntervalSec: 60 })
  };

  const chart = new window.MobileCandlestickChart(
    document.getElementById("chartCanvas"),
    document.getElementById("chartHud"),
    (isCross) => {
      document.getElementById("btnCrossMode").classList.toggle("active", isCross);
    }
  );

  // 저장된 사용자 설정 복원
  function restorePrefs() {
    const p = state.prefs;
    document.getElementById("selMarket").value = p.market || "ALL";
    document.getElementById("selScope").value = String(p.scope || "100");
    document.getElementById("inpMcap").value = p.mcap ?? 1000;
    document.getElementById("inpTval").value = p.tval ?? 50;
    document.getElementById("chkExclPref").checked = p.exclPref !== false;
    document.getElementById("inpCap").value = p.cap ?? 1000;
    document.getElementById("inpRiskPct").value = p.riskPct ?? 1.5;
    if (document.getElementById("selAlertInterval")) {
      document.getElementById("selAlertInterval").value = String(p.alertIntervalSec || 60);
    }
  }
  function savePrefs() {
    state.prefs = {
      ...state.prefs,
      market: document.getElementById("selMarket").value,
      scope: document.getElementById("selScope").value,
      mcap: Number(document.getElementById("inpMcap").value) || 0,
      tval: Number(document.getElementById("inpTval").value) || 0,
      exclPref: document.getElementById("chkExclPref").checked,
      cap: Number(document.getElementById("inpCap").value) || 1000,
      riskPct: Number(document.getElementById("inpRiskPct").value) || 1.5,
      alertIntervalSec: document.getElementById("selAlertInterval")
        ? (Number(document.getElementById("selAlertInterval").value) || 60)
        : (state.prefs.alertIntervalSec || 60)
    };
    lsSave(LS_KEYS.PREFS, state.prefs);
  }
  ["selMarket", "selScope", "inpMcap", "inpTval", "chkExclPref", "inpCap", "inpRiskPct"].forEach((id) => {
    document.getElementById(id).addEventListener("change", savePrefs);
  });

  // 최근 스캔 결과 자동 저장 / 복원 (가볍게 요약 저장 → 터치 시 실시간 차트 자동 재조회)
  function saveScanSnapshot(results) {
    const lite = results.slice(0, 150).map((r) => {
      if (r.probUp === undefined && r.rows && r.ind) {
        try {
          const p = window.SwingEngine.computeChartProbability(r, null, state.marketRegime);
          r.probUp = p.upProb;
          r.probEv = p.expectedValuePct;
        } catch (_) {}
      }
      return {
      isSnapshot: true,
      meta: r.meta,
      totalScore: r.totalScore, grade: r.grade,
      probUp: r.probUp, probEv: r.probEv,
      aboveMa10: r.aboveMa10, ma10Rising: r.ma10Rising, ma10: r.ma10,
      trendScore: r.trendScore, patternScore: r.patternScore, momentumScore: r.momentumScore,
      supplyScore: r.supplyScore, fundScore: r.fundScore,
      strategyType: r.strategyType, badges: r.badges,
      minerviniPassed: r.minerviniPassed, stage: r.stage, stageLabel: r.stageLabel,
      rsRating: r.rsRating, isVcp: r.isVcp, isEp: r.isEp, isBbSqueeze: r.isBbSqueeze,
      isPocketPivot: r.isPocketPivot, isHighTightFlag: r.isHighTightFlag,
      isIgnitionBar: r.isIgnitionBar, isStealthAccum: r.isStealthAccum,
      isNearHigh52: r.isNearHigh52, isTurnaround: r.isTurnaround,
      isDanteBowl: r.isDanteBowl, isApLeader: r.isApLeader,
      isCubeBase: r.isCubeBase, isKimValue: r.isKimValue,
      isObvBreakout: r.isObvBreakout, isRsiBullDiv: r.isRsiBullDiv,
      weeklyBull: r.weeklyBull, leadingSector: r.leadingSector, instMcapPct: r.instMcapPct,
      isRealDoubleBuy: r.isRealDoubleBuy, isConsecDoubleBuy: r.isConsecDoubleBuy,
      isMineFree: r.isMineFree, mineRisks: r.mineRisks,
      aboveCloud: r.aboveCloud, tradingValueEok: r.tradingValueEok,
      tradePlan: r.tradePlan,
      majorSupply: r.majorSupply || null,
      supply: r.supply ? {
        summaryText: r.supply.summaryText,
        doubleBuyToday: r.supply.doubleBuyToday,
        doubleBuyDays5d: r.supply.doubleBuyDays5d,
        dates: r.supply.dates.slice(0, 1)
      } : null
      };
    });
    const savedAt = new Date().toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    lsSave(LS_KEYS.SCAN, { savedAt, items: lite });
    document.getElementById("lastScanMeta").textContent = `저장됨 ${savedAt}`;
    renderHomeBriefing();
  }

  function restoreScanSnapshot() {
    const snap = lsLoad(LS_KEYS.SCAN, null);
    if (!snap || !Array.isArray(snap.items) || !snap.items.length) return;
    state.allResults = snap.items;
    state.byCode = new Map(snap.items.map((x) => [x.meta.code, x]));
    document.getElementById("lastScanMeta").textContent = `최근 저장 ${snap.savedAt} (${snap.items.length}종목)`;
    applyFilters();
  }

  function openExternal(url) {
    if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(url);
    else window.open(url, "_blank");
  }

  // ==================================================================
  // [SECTION 2] 6탭 내비게이션 · 안드로이드 뒤로가기 · 기법 가이드 · 백업/복원
  // ==================================================================
  function switchTab(tab) {
    // 전체화면 차트 닫기
    const cc = document.getElementById("chartCardBox");
    if (cc && cc.classList.contains("fullscreen")) {
      cc.classList.remove("fullscreen");
      document.getElementById("btnFullscreen").textContent = "확대창";
    }
    if (tab === "detail" && state.currentTab !== "detail") {
      state.prevTab = state.currentTab || "home";
    }
    state.currentTab = tab;
    document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
    document.getElementById(`page-${tab}`).classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    if (tab === "detail" && state.selected) setTimeout(() => chart.draw(), 50);
    if (tab === "watch") {
      renderWatchAndHoldings();
      // 탭 진입 시 30초 경과했으면 보유·관심종목 현재가 자동 최신화!
      if ((state.holdings.length || state.watchlist.length) && Date.now() - state.lastWatchSyncMs > 30000) {
        refreshHoldingsPrices(true);
      }
    }
    window.scrollTo(0, 0);
  }

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  window.handleAndroidBack = function () {
    const cc = document.getElementById("chartCardBox");
    if (cc && cc.classList.contains("fullscreen")) {
      toggleFullscreen();
      return true;
    }
    const modal = document.getElementById("guideModal");
    if (modal.classList.contains("open")) {
      modal.classList.remove("open");
      return true;
    }
    if (state.currentTab === "detail") { switchTab(state.prevTab || "home"); return true; }
    if (state.currentTab !== "home") { switchTab("home"); return true; }
    return false;
  };

  // ------------------------------------------------------------------
  // 기법 가이드 모달 & 가이드 탭
  // ------------------------------------------------------------------
  function openGuideModal(key) {
    const item = window.EXPERT_GUIDES.find((g) => g.key === key) || window.EXPERT_GUIDES[0];
    document.getElementById("modalTitle").textContent = item.title;
    document.getElementById("modalBody").innerHTML = item.html;
    document.getElementById("guideModal").classList.add("open");
  }

  function openShapeGlossary(label) {
    const dict = window.SHAPE_GLOSSARY || {};
    const txt = String(label || "");
    const matchKey = Object.keys(dict).find((k) => txt.includes(k));
    const entry = matchKey ? dict[matchKey] : null;
    if (!entry) { openGuideModal("price_action"); return; }
    document.getElementById("modalTitle").textContent = entry.title;
    document.getElementById("modalBody").innerHTML = `
      <div class="g-sec">
        <h4>패턴 정의 및 구조적 의미</h4>
        <p style="margin:4px 0 0 0;">${entry.desc}</p>
      </div>
      <p class="g-tip"><b>실전 운용 원칙:</b> ${entry.tip}</p>
    `;
    document.getElementById("guideModal").classList.add("open");
  }

  // 종목 상세 3단 서브탭 전환 (차트·타점 / 패턴·검증 / 수급·뉴스)
  function switchDetailSubTab(subKey) {
    document.querySelectorAll(".dsub-btn").forEach((b) => b.classList.toggle("active", b.dataset.dsub === subKey));
    document.querySelectorAll(".dsub-pane").forEach((p) => p.classList.toggle("active", p.id === `dsub-${subKey}`));
    if (subKey === "chart" && state.selected) setTimeout(() => chart.draw(), 40);
  }
  document.querySelectorAll(".dsub-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchDetailSubTab(btn.dataset.dsub));
  });

  document.querySelectorAll(".help-btn, .chip-q").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      openGuideModal(btn.dataset.guide);
    });
  });

  document.getElementById("btnCloseModal").addEventListener("click", () => {
    document.getElementById("guideModal").classList.remove("open");
  });
  document.getElementById("guideModal").addEventListener("click", (e) => {
    if (e.target.id === "guideModal") e.target.classList.remove("open");
  });

  const guideBox = document.getElementById("guideListContainer");
  window.EXPERT_GUIDES.forEach((g, idx) => {
    const el = document.createElement("div");
    el.className = "guide-accordion" + (idx === 0 ? " open" : "");
    el.innerHTML = `
      <div class="guide-acc-head"><span>${g.title}</span><span style="color:var(--brand-gold-deep);">▾</span></div>
      <div class="guide-acc-body modal-body" style="padding-top:10px;">${g.html}</div>
    `;
    el.querySelector(".guide-acc-head").addEventListener("click", () => el.classList.toggle("open"));
    guideBox.appendChild(el);
  });

  document.getElementById("btnForceUpdate").addEventListener("click", () => {
    window.SwingEngine.clearCache();
    const base = window.location.href.split("?")[0];
    window.location.replace(`${base}?v=${Date.now()}`);
  });

  function safeCopyText(label, text, okMsg) {
    if (window.AndroidBridge && typeof window.AndroidBridge.copyText === "function") {
      try {
        window.AndroidBridge.copyText(label || "LDH투자", text);
        if (window.AndroidBridge.showToast) window.AndroidBridge.showToast(okMsg);
        else alert(okMsg);
        return;
      } catch (_) {}
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(() => alert(okMsg))
        .catch(() => prompt("아래 텍스트를 직접 복사해 주세요:", text));
      return;
    }
    prompt("아래 텍스트를 직접 복사해 주세요:", text);
  }

  // 데이터 백업 / 복원 / API 연결 상태 진단
  document.getElementById("btnBackupData").addEventListener("click", () => {
    const payload = JSON.stringify({
      app: "ldh-invest",
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      watchlist: state.watchlist,
      watchFolders: state.watchFolders,
      holdings: state.holdings,
      journal: state.journal,
      pickLog: state.pickLog,
      prefs: state.prefs
    });
    if (window.AndroidBridge && typeof window.AndroidBridge.shareText === "function") {
      window.AndroidBridge.shareText("LDH투자 데이터 백업", payload);
    } else {
      safeCopyText("LDH투자 백업", payload, "백업 JSON 데이터가 클립보드에 복사되었습니다. 안전한 메모장 등에 보관해 주세요.");
    }
  });

  document.getElementById("btnRestoreData").addEventListener("click", () => {
    document.getElementById("modalTitle").textContent = "데이터 복원 (백업 JSON 입력)";
    document.getElementById("modalBody").innerHTML = `
      <p class="g-meta">이전에 [데이터 백업]으로 저장해 둔 JSON 문자열을 아래에 붙여넣고 복원을 실행하세요.</p>
      <textarea id="txtRestoreJson" rows="6" style="width:100%; border:1px solid var(--border-strong); background:var(--bg-surface); color:var(--text-primary); border-radius:8px; padding:8px; font-size:11.5px; box-sizing:border-box;" placeholder='{"app":"ldh-invest",...}'></textarea>
      <button class="btn btn-primary btn-full" id="btnConfirmRestore" style="margin-top:8px;">데이터 복원 실행</button>
    `;
    document.getElementById("guideModal").classList.add("open");
    document.getElementById("btnConfirmRestore").addEventListener("click", () => {
      try {
        const obj = JSON.parse(document.getElementById("txtRestoreJson").value.trim());
        if (!obj || typeof obj !== "object") throw new Error("유효한 JSON이 아닙니다.");
        if (Array.isArray(obj.watchFolders) && obj.watchFolders.length) {
          state.watchFolders = obj.watchFolders.includes("기본") ? obj.watchFolders : ["기본", ...obj.watchFolders];
          lsSave(LS_KEYS.WATCH_FOLDERS, state.watchFolders);
        }
        if (Array.isArray(obj.watchlist)) { state.watchlist = obj.watchlist; lsSave(LS_KEYS.WATCH, state.watchlist); }
        if (Array.isArray(obj.holdings)) { state.holdings = obj.holdings; lsSave(LS_KEYS.HOLD, state.holdings); }
        if (Array.isArray(obj.journal)) { state.journal = obj.journal; lsSave(LS_KEYS.JOURNAL, state.journal); }
        if (Array.isArray(obj.pickLog)) { state.pickLog = obj.pickLog; lsSave(LS_KEYS.PICK_LOG, state.pickLog); renderPickLog(); }
        if (obj.prefs && typeof obj.prefs === "object") { state.prefs = { ...state.prefs, ...obj.prefs }; lsSave(LS_KEYS.PREFS, state.prefs); restorePrefs(); }
        renderWatchAndHoldings();
        document.getElementById("guideModal").classList.remove("open");
        alert(`복원 완료 (보유 ${state.holdings.length} / 관심 ${state.watchlist.length} / 그룹 ${state.watchFolders.length} / 일지 ${state.journal.length}건)`);
      } catch (e) {
        alert("복원 실패: 올바른 백업 JSON 형식이 아닙니다. (" + e.message + ")");
      }
    });
  });

  document.getElementById("btnApiDiag").addEventListener("click", async () => {
    const box = document.getElementById("apiDiagResult");
    box.style.display = "block";
    box.innerHTML = "4대 금융 데이터 엔드포인트 응답 상태를 점검 중입니다...";
    const res = await window.SwingEngine.runApiDiagnostics();
    box.innerHTML = res.map((r) =>
      `<span style="color:${r.ok ? "var(--sem-ok)" : "var(--krx-up)"}; font-weight:800;">${r.ok ? "[정상]" : "[지연]"}</span> <b>${r.name}</b>: ${r.ok ? `응답 ${r.ms}ms` : `오류 (${r.err || "응답없음"})`}`
    ).join("<br>");
  });

  // 앱 내 새 버전 자동 확인 & 업데이트 알림 팝업
  function getCurrentAppVersionInfo() {
    let code = APP_VERSION_CODE;
    let ver = APP_VERSION;
    if (window.AndroidBridge && typeof window.AndroidBridge.getAppVersionCode === "function") {
      try {
        const nc = Number(window.AndroidBridge.getAppVersionCode());
        if (nc > 0) code = nc;
      } catch (_) {}
    }
    if (window.AndroidBridge && typeof window.AndroidBridge.getAppVersion === "function") {
      try {
        const nv = String(window.AndroidBridge.getAppVersion() || "").trim();
        if (nv) ver = nv;
      } catch (_) {}
    }
    return { code, ver };
  }

  function fetchUpdateManifestNative() {
    if (window.AndroidBridge && typeof window.AndroidBridge.checkAppUpdate === "function") {
      return new Promise((resolve) => {
        const reqId = `upd_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        let done = false;
        const finish = (val) => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          window.__onAppUpdateResult = null;
          resolve(val);
        };
        const timer = setTimeout(() => finish(null), 10000);
        window.__onAppUpdateResult = function (ok, b64) {
          if (!ok || !b64) return finish(null);
          try {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            const txt = new TextDecoder("utf-8").decode(bytes);
            finish(JSON.parse(txt));
          } catch (_) {
            finish(null);
          }
        };
        try {
          window.AndroidBridge.checkAppUpdate(reqId);
        } catch (_) {
          finish(null);
        }
      });
    }
    return fetch(`${UPDATE_JSON_URL}?t=${Date.now()}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }

  function showUpdateModal(remote, current) {
    const apkUrl = (remote && remote.apkUrl) || UPDATE_APK_URL;
    const pageUrl = (remote && remote.pageUrl) || UPDATE_PAGE_URL;
    const notes = Array.isArray(remote && remote.notes) ? remote.notes : [];
    const notesHtml = notes.length
      ? `<div class="g-sec"><h4>주요 변경 사항</h4><ul>${notes.map((n) => `<li>${String(n).replace(/</g, "&lt;")}</li>`).join("")}</ul></div>`
      : "";
    document.getElementById("modalTitle").textContent = `새 버전 업데이트 안내 (v${remote.version})`;
    document.getElementById("modalBody").innerHTML = `
      <div class="panel-gold" style="margin-bottom:10px; font-size:12.5px; line-height:1.55;">
        <b>LDH투자 Private Quant MTS v${remote.version}</b> 버전이 배포되었습니다.<br>
        <span style="color:var(--text-muted); font-size:11.5px;">현재 버전 v${current.ver} → 최신 버전 v${remote.version}${remote.updatedAt ? ` (${remote.updatedAt})` : ""}</span>
      </div>
      ${notesHtml}
      <p class="g-tip" style="margin-bottom:12px;">
        기존 앱을 삭제하지 않고 그대로 <b>덮어쓰기 설치</b>하면 보유종목 · 관심종목 · 매매일지 데이터가 그대로 유지됩니다.
      </p>
      <div class="row" style="gap:6px; margin-bottom:6px;">
        <button class="btn btn-primary" id="btnDoUpdateApk" style="flex:1;">지금 다운로드</button>
        <button class="btn" id="btnSkipUpdateToday" style="padding:10px 14px;">나중에</button>
      </div>
      <button class="btn btn-sm btn-full" id="btnOpenUpdatePage">설치 안내 페이지 열기 ↗</button>
    `;
    document.getElementById("guideModal").classList.add("open");
    document.getElementById("btnDoUpdateApk").addEventListener("click", () => openExternal(apkUrl));
    document.getElementById("btnOpenUpdatePage").addEventListener("click", () => openExternal(pageUrl));
    document.getElementById("btnSkipUpdateToday").addEventListener("click", () => {
      const todayKey = new Date().toISOString().slice(0, 10);
      lsSave(LS_KEYS.SKIP_UPDATE, { versionCode: Number(remote.versionCode) || 0, date: todayKey });
      document.getElementById("guideModal").classList.remove("open");
    });
  }

  async function checkAppUpdate(manual = false) {
    const btn = document.getElementById("btnCheckUpdate");
    if (manual && btn) { btn.disabled = true; btn.textContent = "확인 중..."; }
    try {
      const remote = await fetchUpdateManifestNative();
      const cur = getCurrentAppVersionInfo();
      if (!remote || !remote.versionCode) {
        if (manual) alert("업데이트 정보를 가져오지 못했습니다. 네트워크 연결을 확인해 주세요.");
        return;
      }
      const rCode = Number(remote.versionCode) || 0;
      if (rCode > cur.code) {
        if (!manual) {
          const skip = lsLoad(LS_KEYS.SKIP_UPDATE, null);
          const todayKey = new Date().toISOString().slice(0, 10);
          if (skip && Number(skip.versionCode) === rCode && skip.date === todayKey) return;
        }
        showUpdateModal(remote, cur);
      } else if (manual) {
        if (window.AndroidBridge && window.AndroidBridge.showToast) {
          window.AndroidBridge.showToast(`현재 최신 버전(v${cur.ver})을 사용 중입니다.`);
        } else {
          alert(`현재 최신 버전(v${cur.ver})을 사용 중입니다.`);
        }
      }
    } finally {
      if (manual && btn) { btn.disabled = false; btn.textContent = "업데이트 확인"; }
    }
  }

  if (document.getElementById("btnCheckUpdate")) {
    document.getElementById("btnCheckUpdate").addEventListener("click", () => checkAppUpdate(true));
  }

  // ==================================================================
  // [SECTION 3] 시장 신호등(코스피·코스닥·선물) · 주도 섹터 · 글로벌 지표/뉴스
  // ==================================================================
  async function refreshMarketSignals() {
    const renderCard = (elId, shortName, sig, extraMeta = "") => {
      const el = document.getElementById(elId);
      if (!el) return;
      const cls = sig.changePct >= 0 ? "up" : "down";
      const sign = sig.changePct >= 0 ? "+" : "";
      el.innerHTML = `
        <div class="idx-top"><span class="idx-name"><span class="dot ${sig.signal}"></span>${shortName}</span></div>
        <div class="idx-val">${sig.close ? sig.close.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "-"}</div>
        <div class="idx-chg ${cls}">${sign}${sig.changePct.toFixed(2)}%</div>
        <span class="idx-badge ${sig.signal}">${sig.statusLabel}</span>
        <div class="idx-meta">${extraMeta || "수급 상세 ▸"}</div>
      `;
    };

    try {
      const [rowsKp, rowsKq, rowsFut, futRt] = await Promise.all([
        window.SwingEngine.fetchOhlcv("KOSPI", 460),
        window.SwingEngine.fetchOhlcv("KOSDAQ", 460),
        window.SwingEngine.fetchOhlcv("FUT", 460),
        window.SwingEngine.fetchFuturesRealtime()
      ]);
      const sigKp = window.SwingEngine.analyzeMarketIndex("KOSPI", rowsKp);
      const sigKq = window.SwingEngine.analyzeMarketIndex("KOSDAQ", rowsKq);
      const sigFut = window.SwingEngine.analyzeMarketIndex("코스피200 선물", rowsFut);
      state.kospiRows = rowsKp || [];
      state.marketFilterMaps = {
        KOSPI: window.SwingEngine.buildMarketFilterMap(rowsKp),
        KOSDAQ: window.SwingEngine.buildMarketFilterMap(rowsKq)
      };

      if (futRt && futRt.futClose) {
        sigFut.close = futRt.futClose;
        if (futRt.futChangePct != null) sigFut.changePct = futRt.futChangePct;
      }
      const basisTxt = futRt && futRt.basis != null
        ? `베이시스 ${futRt.basis >= 0 ? "+" : ""}${futRt.basis.toFixed(2)}`
        : "수급 상세 ▸";

      renderCard("cardKospi", "KOSPI", sigKp);
      renderCard("cardKosdaq", "KOSDAQ", sigKq);
      renderCard("cardFut", "200선물", sigFut, basisTxt);

      // 시장 레짐(신호등) 저장 → 포지션 계산기 자동 비중 조절에 연동
      const regSig = (sigKp.signal === "RED" && sigKq.signal === "RED") ? "RED"
        : (sigKp.signal === "GREEN" && sigKq.signal !== "RED") ? "GREEN"
        : (sigKp.signal === "RED" || sigKq.signal === "RED") ? "YELLOW" : sigKp.signal;
      const regMult = regSig === "GREEN" ? 1.0 : regSig === "YELLOW" ? 0.65 : 0.35;
      const regLabel = regSig === "GREEN" ? "강세 레짐 (비중 100%)" : regSig === "YELLOW" ? "중립 선별장 (비중 65%)" : "약세 방어장 (비중 35%)";
      state.marketRegime = { signal: regSig, label: regLabel, mult: regMult };
      recalcPosition();
      renderHomeBriefing();

      const statusTag = futRt && futRt.status === "OPEN" ? "장중" : "기준";
      const hdrDt = document.getElementById("hdrDateText");
      if (hdrDt && sigKp.dateStr) hdrDt.textContent = `${statusTag} ${sigKp.dateStr}`;
      document.getElementById("marketAdvice").textContent = `레짐 코멘트: ${sigKp.advice}`;
    } catch (_) {
      document.getElementById("marketAdvice").textContent = "지수·선물 데이터 조회 지연: 네트워크 연결을 확인해 주세요.";
    }
  }

  async function openIndexInvestorModal(symbol, label) {
    const modal = document.getElementById("guideModal");
    document.getElementById("modalTitle").textContent = `${label} 투자자별 · 프로그램 수급`;
    document.getElementById("modalBody").innerHTML = `<div style="text-align:center; padding:24px; color:var(--text-muted);">실시간 수급 데이터를 조회 중입니다...</div>`;
    modal.classList.add("open");

    const data = await window.SwingEngine.fetchIndexInvestors(symbol);
    if (!data || !data.deal) {
      document.getElementById("modalBody").innerHTML = `<p>수급 데이터를 불러오지 못했습니다.</p>`;
      return;
    }
    const d = data.deal;
    const fmtVal = (v) => {
      const s = String(v || "0").trim();
      const num = parseFloat(s.replace(/,/g, "").replace(/\+/g, "")) || 0;
      const cls = num > 0 ? "up" : num < 0 ? "down" : "";
      return `<span class="${cls}">${s}억원</span>`;
    };
    const dateFmt = d.bizdate && d.bizdate.length === 8
      ? `${d.bizdate.slice(0, 4)}-${d.bizdate.slice(4, 6)}-${d.bizdate.slice(6, 8)}` : "";

    let progHtml = "";
    if (data.prog) {
      const p = data.prog, items = [];
      if (p.arbitrageValue != null) items.push(`차익 ${fmtVal(p.arbitrageValue)}`);
      if (p.nonArbitrageValue != null) items.push(`비차익 ${fmtVal(p.nonArbitrageValue)}`);
      if (p.totalValue != null) items.push(`전체 ${fmtVal(p.totalValue)}`);
      if (items.length) progHtml = `<div class="g-sec"><h4>프로그램 매매 동향</h4><p style="margin:4px 0; font-weight:700;">${items.join(" &nbsp;|&nbsp; ")}</p></div>`;
    }

    let histHtml = "";
    if (data.history && data.history.length) {
      const rowsHtml = data.history.map((h) => {
        const dt = String(h.bizdate || h.date || "");
        const dStr = dt.length === 8 ? `${dt.slice(4, 6)}/${dt.slice(6, 8)}` : dt;
        return `<tr><td>${dStr}</td><td>${fmtVal(h.foreignValue || 0)}</td><td>${fmtVal(h.institutionalValue || 0)}</td><td>${fmtVal(h.personalValue || 0)}</td></tr>`;
      }).join("");
      histHtml = `<div class="g-sec"><h4>최근 일자별 투자자 수급</h4><table class="sup-tbl"><thead><tr><th>일자</th><th>외국인</th><th>기관</th><th>개인</th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
    }

    const naverUrl = `https://m.stock.naver.com/domestic/index/${symbol}/total`;
    document.getElementById("modalBody").innerHTML = `
      <p class="g-meta">기준일: ${dateFmt} · 순매수 빨강 / 순매도 파랑</p>
      <div class="inv-grid3">
        <div class="inv-card"><div class="lbl">외국인</div><div class="val">${fmtVal(d.foreignValue)}</div></div>
        <div class="inv-card"><div class="lbl">기관</div><div class="val">${fmtVal(d.institutionalValue)}</div></div>
        <div class="inv-card"><div class="lbl">개인</div><div class="val">${fmtVal(d.personalValue)}</div></div>
      </div>
      ${progHtml}${histHtml}
      <button class="btn btn-primary btn-full" id="btnModalNaverIdx" style="margin-top:8px;">네이버 증권 ${label} 상세 보기 ↗</button>
    `;
    document.getElementById("btnModalNaverIdx").addEventListener("click", () => openExternal(naverUrl));
  }

  ["cardKospi", "cardKosdaq", "cardFut"].forEach((id) => {
    document.getElementById(id).addEventListener("click", (e) => {
      const el = e.currentTarget;
      openIndexInvestorModal(el.dataset.sym, el.dataset.label);
    });
  });

  // ------------------------------------------------------------------
  // 🔥 오늘의 주도 업종 / 테마 TOP 6
  // ------------------------------------------------------------------
  async function buildLeadingSectorMap() {
    const map = new Map();
    const extraStocks = [];
    const seenExtra = new Set();
    const indTop = (state.sectorData.industries || []).filter((s) => s.changeRate >= 0.5).slice(0, 5);
    const thmTop = (state.sectorData.themes || []).filter((s) => s.changeRate >= 0.8).slice(0, 5);
    const targets = [...indTop, ...thmTop];
    if (!targets.length) return { map, extraStocks };
    await Promise.all(targets.map(async (sec) => {
      try {
        const stocks = await window.SwingEngine.fetchSectorStocks(sec.kind, sec.no, 15);
        for (const st of stocks) {
          const prev = map.get(st.code);
          if (!prev || sec.changeRate > prev.changeRate) {
            map.set(st.code, { name: sec.name, kind: sec.kind, changeRate: sec.changeRate });
          }
          if (!seenExtra.has(st.code) && st.closePrice > 0) {
            seenExtra.add(st.code);
            extraStocks.push(st);
          }
        }
      } catch (_) {}
    }));
    state.leadingSectorMap = map;
    state.leadingSectorStocks = extraStocks;
    return { map, extraStocks };
  }

  async function refreshLeadingSectors() {
    try {
      state.sectorData = await window.SwingEngine.fetchLeadingSectors();
      renderSectors();
      renderHomeBriefing();
      buildLeadingSectorMap();
    } catch (_) {}
  }

  function renderSectors() {
    const box = document.getElementById("sectorGridBox");
    const list = state.currentSecTab === "industry" ? state.sectorData.industries : state.sectorData.themes;
    if (!list || !list.length) {
      box.innerHTML = `<div style="grid-column:1/-1; color:#94A3B8; font-size:12px;">주도 섹터 정보를 불러오지 못했습니다.</div>`;
      return;
    }
    box.innerHTML = list.map((s, idx) => {
      const cls = s.changeRate > 0 ? "up" : s.changeRate < 0 ? "down" : "";
      const sign = s.changeRate > 0 ? "+" : "";
      const len = (s.name || "").length;
      const fSize = len <= 6 ? 12 : len <= 10 ? 11 : len <= 14 ? 10 : 9.3;
      return `
        <div class="sector-box" data-sidx="${idx}">
          <span class="sector-name" style="font-size:${fSize}px;">${idx + 1}. ${s.name}</span>
          <span class="sector-rate ${cls}">${sign}${s.changeRate.toFixed(2)}%</span>
        </div>`;
    }).join("");
    box.querySelectorAll(".sector-box").forEach((el) => {
      el.addEventListener("click", () => {
        const item = list[Number(el.dataset.sidx)];
        if (item) openSectorModal(item);
      });
    });
  }

  async function openSectorModal(sec) {
    const modal = document.getElementById("guideModal");
    const kindLbl = sec.kind === "industry" ? "업종" : "테마";
    const sign = sec.changeRate > 0 ? "+" : "";
    const cls = sec.changeRate > 0 ? "up" : sec.changeRate < 0 ? "down" : "";
    document.getElementById("modalTitle").textContent = `${sec.name} (${kindLbl} · 주도/순환매 분류)`;
    document.getElementById("modalBody").innerHTML = `<div style="text-align:center; padding:24px; color:var(--text-muted);">섹터 내 주도주 · 순환매 후발주 정량 분류 중...</div>`;
    modal.classList.add("open");

    const stocks = await window.SwingEngine.fetchSectorStocks(sec.kind, sec.no, 30);
    const grouped = window.SwingEngine.classifySectorLeadersAndFollowers(stocks);
    let activeFilter = "ALL";
    const verifiedMap = new Map(); // code -> { tags: [], ok: bool }

    const renderRow = (st) => {
      const sCls = st.changeRate > 0 ? "up" : st.changeRate < 0 ? "down" : "";
      const sSign = st.changeRate > 0 ? "+" : "";
      const badgeHtml = st.role === "LEADER"
        ? `<span class="tag ${st.overheated ? "tag-risk" : "tag-strat"}" style="font-size:10px; padding:1px 6px;">${st.roleBadge}</span>`
        : st.role === "FOLLOWER"
          ? `<span class="tag tag-sup" style="font-size:10px; padding:1px 6px;">순환매 후보${st.gapFromLeader > 0 ? ` (주도주比 -${st.gapFromLeader.toFixed(1)}%)` : ""}</span>`
          : "";
      const ver = verifiedMap.get(st.code);
      const verHtml = ver && ver.tags.length
        ? `<div class="sc-meta" style="margin-top:3px;">${ver.tags.map((t) => `<span class="tag ${t.cls || "tag-strat"}">${t.text}</span>`).join("")}</div>`
        : "";
      return `
        <div class="news-item" data-sec-code="${st.code}" style="display:flex; justify-content:space-between; align-items:center; padding:9px 4px; gap:8px;">
          <div style="min-width:0; flex:1;">
            <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
              <span style="font-size:13.5px; font-weight:800; color:var(--text-primary);">${st.name}</span>
              ${badgeHtml}
            </div>
            <div style="font-size:11px; color:var(--text-muted); margin-top:2px;">${st.code} · 대금 ${Math.round(st.tradingValueEok).toLocaleString()}억${st.marketCapEok ? ` · 시총 ${st.marketCapEok >= 10000 ? (st.marketCapEok / 10000).toFixed(1) + "조" : Math.round(st.marketCapEok).toLocaleString() + "억"}` : ""}</div>
            ${verHtml}
          </div>
          <div style="text-align:right; white-space:nowrap;">
            <div style="font-size:13.5px; font-weight:800; color:var(--text-primary);">${Math.round(st.closePrice).toLocaleString()}원</div>
            <div class="idx-chg ${sCls}">${sSign}${st.changeRate.toFixed(2)}%</div>
          </div>
        </div>`;
    };

    const renderModalBody = () => {
      let contentHtml = "";
      if (!stocks.length) {
        contentHtml = `<div style="padding:14px 0; color:var(--text-muted);">소속 종목을 불러오지 못했습니다. 아래 버튼으로 네이버 증권에서 확인해 주세요.</div>`;
      } else if (activeFilter === "LEADER") {
        contentHtml = grouped.leaders.length
          ? grouped.leaders.map(renderRow).join("")
          : `<div style="padding:14px 0; color:var(--text-muted); font-size:12px;">뚜렷한 상승 주도주가 없습니다.</div>`;
      } else if (activeFilter === "FOLLOWER") {
        contentHtml = grouped.followers.length
          ? grouped.followers.map(renderRow).join("")
          : `<div style="padding:14px 0; color:var(--text-muted); font-size:12px;">현재 조건(+0.3~8.5%·유동성 확보)에 부합하는 순환매 후발주가 없습니다.</div>`;
      } else {
        if (grouped.leaders.length) {
          contentHtml += `<div class="panel-gold" style="font-size:11.5px; font-weight:800; padding:6px 9px; margin-bottom:4px;">주도 대장주 (${grouped.leaders.length}) — 섹터 모멘텀 견인 · +14% 이상 과열 추격 유의</div>`
            + grouped.leaders.map(renderRow).join("");
        }
        if (grouped.followers.length) {
          contentHtml += `<div class="panel-ok" style="font-size:11.5px; font-weight:800; padding:6px 9px; margin:8px 0 4px 0;">순환매 후발주 (${grouped.followers.length}) — 유동성 확보 및 상승 여력 보유</div>`
            + grouped.followers.map(renderRow).join("");
        }
        if (grouped.others.length) {
          contentHtml += `<div class="panel-subtle" style="font-size:11px; font-weight:700; padding:5px 9px; margin:8px 0 4px 0;">기타 편입 종목 (${grouped.others.length})</div>`
            + grouped.others.slice(0, 12).map(renderRow).join("");
        }
      }

      document.getElementById("modalBody").innerHTML = `
        <p class="g-meta" style="margin-bottom:6px;">평균 등락률 <b class="${cls}">${sign}${sec.changeRate.toFixed(2)}%</b> · 상승 ${sec.riseCount} / 하락 ${sec.fallCount} (총 ${sec.totalCount}종목)</p>
        <div class="panel-subtle" style="border-left:3px solid var(--brand-gold); font-size:11.5px; margin-bottom:8px; line-height:1.45;">
          ${grouped.summary}
        </div>
        <div class="row" style="gap:5px; margin-bottom:8px; flex-wrap:wrap;">
          <button class="news-tab ${activeFilter === "ALL" ? "active" : ""}" data-sflt="ALL" style="padding:4px 9px; font-size:11px;">전체</button>
          <button class="news-tab ${activeFilter === "LEADER" ? "active" : ""}" data-sflt="LEADER" style="padding:4px 9px; font-size:11px;">주도주(${grouped.leaders.length})</button>
          <button class="news-tab ${activeFilter === "FOLLOWER" ? "active" : ""}" data-sflt="FOLLOWER" style="padding:4px 9px; font-size:11px;">후발주(${grouped.followers.length})</button>
          ${grouped.followers.length ? `<button class="btn btn-sm btn-accent" id="btnVerifyFollowers" style="margin-left:auto; padding:4px 8px; font-size:10.5px;">후발주 추세검증</button>` : ""}
        </div>
        <div style="max-height:44vh; overflow-y:auto; margin-bottom:10px;">${contentHtml}</div>
        <button class="btn btn-primary btn-full" id="btnOpenNaverSec">네이버 증권 '${sec.name}' 상세 보기 ↗</button>
      `;

      document.getElementById("modalBody").querySelectorAll("[data-sflt]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeFilter = btn.dataset.sflt;
          renderModalBody();
        });
      });

      const vBtn = document.getElementById("btnVerifyFollowers");
      if (vBtn) {
        vBtn.addEventListener("click", async () => {
          vBtn.disabled = true;
          vBtn.textContent = "검증중...";
          const topF = grouped.followers.slice(0, 6);
          await Promise.all(topF.map(async (st) => {
            try {
              const rows = await window.SwingEngine.fetchOhlcv(st.code, 120);
              if (!rows || rows.length < 25) return;
              const n = rows.length;
              const cur = rows[n - 1].close;
              const ma5 = window.SwingEngine.tailSma(rows, 5);
              const ma20 = window.SwingEngine.tailSma(rows, 20);
              const ma60 = window.SwingEngine.tailSma(rows, 60);
              const v20 = window.SwingEngine.tailSma(rows, 20, 1, "volume") || 0;
              const vr = v20 > 0 ? (rows[n - 1].volume || 0) / v20 : 1;
              let hi20 = 0; for (let i = n - 21; i < n - 1; i++) if (rows[i].high > hi20) hi20 = rows[i].high;
              const tags = [];
              if (ma5 && ma20 && ma60 && ma5 > ma20 && ma20 > ma60) tags.push({ text: "정배열 우위", cls: "tag-sup" });
              else if (ma20 && cur >= ma20) tags.push({ text: "20MA 상회", cls: "tag-strat" });
              else tags.push({ text: "20MA 하회", cls: "tag-risk" });
              if (vr >= 1.5) tags.push({ text: `거래량 ${vr.toFixed(1)}배`, cls: "tag-strat" });
              if (hi20 > 0 && cur >= hi20 * 0.97) tags.push({ text: "20일고점 근접", cls: "tag-strat" });
              verifiedMap.set(st.code, { tags });
            } catch (_) {}
          }));
          activeFilter = "FOLLOWER";
          renderModalBody();
        });
      }

      document.getElementById("modalBody").querySelectorAll("[data-sec-code]").forEach((row) => {
        row.addEventListener("click", () => {
          modal.classList.remove("open");
          openStockByCode(row.dataset.secCode);
        });
      });
      document.getElementById("btnOpenNaverSec").addEventListener("click", () => openExternal(sec.url));
    };

    renderModalBody();
  }

  document.querySelectorAll("[data-sectab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-sectab]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.currentSecTab = btn.dataset.sectab;
      renderSectors();
    });
  });

  // ------------------------------------------------------------------
  // 글로벌 지표(환율·나스닥·S&P500·반도체) + 증시 뉴스
  // ------------------------------------------------------------------
  async function refreshGlobalMacro() {
    const renderM = (id, label, item, suffix = "") => {
      const el = document.getElementById(id);
      if (!el || !item) return;
      const cls = item.ratio > 0 ? "up" : item.ratio < 0 ? "down" : "";
      const sign = item.ratio > 0 ? "+" : "";
      el.innerHTML = `<div class="macro-lbl">${label}</div><div class="macro-val">${item.price}${suffix}</div><div class="macro-chg ${cls}">${sign}${item.ratio.toFixed(2)}%</div>`;
    };
    try {
      const m = await window.SwingEngine.fetchGlobalMacro();
      renderM("macUsd", "원/달러 환율", m.usdkrw, "원");
      renderM("macNq", "미국 나스닥", m.nasdaq);
      renderM("macSp", "S&P 500", m.sp500);
      renderM("macSox", "필라델피아 반도체", m.sox);
    } catch (_) {}
  }

  async function loadMarketNews(category = "mainnews") {
    state.currentNewsCat = category;
    const box = document.getElementById("newsListBox");
    box.innerHTML = `<div style="padding:10px 0; color:#64748B;">뉴스를 불러오는 중...</div>`;
    const list = await window.SwingEngine.fetchMarketNews(category, 6);
    if (!list.length) {
      box.innerHTML = `<div style="padding:10px 0; color:#94A3B8;">불러온 뉴스가 없습니다.</div>`;
      return;
    }
    box.innerHTML = list.map((n, idx) => `
      <div class="news-item" data-nidx="${idx}">
        <div class="news-tit">${n.title}</div>
        <div class="news-meta">${n.office}${n.time ? " · " + n.time : ""}</div>
        ${n.summary ? `<div class="news-desc">${n.summary}</div>` : ""}
      </div>`).join("");
    box.querySelectorAll(".news-item").forEach((el) => {
      el.addEventListener("click", () => {
        const item = list[Number(el.dataset.nidx)];
        if (item && item.url) openExternal(item.url);
      });
    });
  }

  document.querySelectorAll(".news-tab[data-ncat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".news-tab[data-ncat]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      loadMarketNews(btn.dataset.ncat);
    });
  });

  if (document.getElementById("btnRefreshNewsPage")) {
    document.getElementById("btnRefreshNewsPage").addEventListener("click", () => {
      refreshGlobalMacro();
      loadMarketNews(state.currentNewsCat);
      if (window.AndroidBridge && window.AndroidBridge.showToast) {
        window.AndroidBridge.showToast("글로벌 지표와 증시 뉴스를 새로고침했습니다.");
      }
    });
  }

  // 실시간 새로고침 (장중 캐시 강제 초기화!)
  document.getElementById("btnRefreshIdx").addEventListener("click", () => {
    window.SwingEngine.clearCache();
    refreshMarketSignals();
    refreshLeadingSectors();
    refreshGlobalMacro();
    loadMarketNews(state.currentNewsCat);
    if (window.AndroidBridge && window.AndroidBridge.showToast) {
      window.AndroidBridge.showToast("실시간 시세·뉴스를 새로고침했습니다.");
    }
  });

  // ==================================================================
  // [SECTION 4] 관심종목(폴더 관리) · 보유종목(물타기/불타기 진단) · 일지 · 성적표
  // ==================================================================
  function isWatched(code) {
    return state.watchlist.some((w) => w.code === code);
  }

  function toggleWatch(analysisOrMeta) {
    const m = analysisOrMeta.meta || analysisOrMeta;
    const idx = state.watchlist.findIndex((w) => w.code === m.code);
    if (idx >= 0) {
      state.watchlist.splice(idx, 1);
    } else {
      const tp = analysisOrMeta.tradePlan || null;
      const defAlert = (analysisOrMeta.vcpPivot && analysisOrMeta.vcpPivot > (m.closePrice || 0))
        ? Math.round(analysisOrMeta.vcpPivot)
        : (tp && tp.breakoutTrigger > (m.closePrice || 0)
            ? Math.round(tp.breakoutTrigger)
            : (analysisOrMeta.priceAction && analysisOrMeta.priceAction.resist1 > (m.closePrice || 0) ? analysisOrMeta.priceAction.resist1 : 0));
      const targetFolder = (state.activeWatchFolder && state.activeWatchFolder !== "ALL")
        ? state.activeWatchFolder
        : ((state.watchFolders && state.watchFolders[0]) || "기본");
      state.watchlist.unshift({
        code: m.code, name: m.name, market: m.market || "KOSPI",
        lastPrice: m.closePrice || 0, changeRate: m.changeRate || 0,
        grade: analysisOrMeta.grade || "-", score: analysisOrMeta.totalScore || 0,
        strategyType: analysisOrMeta.strategyType || "관심",
        alertPrice: defAlert,
        limitLow: (tp && tp.optimalLimitLow) || 0,
        limitHigh: (tp && tp.optimalLimitHigh) || 0,
        breakoutTrigger: (tp && tp.breakoutTrigger) || 0,
        folder: targetFolder
      });
      if (window.AndroidBridge && window.AndroidBridge.showToast) {
        window.AndroidBridge.showToast(`${m.name} → [${targetFolder}] 폴더에 저장됨`);
      }
    }
    lsSave(LS_KEYS.WATCH, state.watchlist);
    updateDetailStarBtn();
    renderWatchAndHoldings();
  }

  function updateDetailStarBtn() {
    const btn = document.getElementById("btnDetailStar");
    if (!state.selected) return;
    const on = isWatched(state.selected.meta.code);
    btn.textContent = on ? "★" : "☆";
    btn.classList.toggle("on", on);
  }

  document.getElementById("btnDetailStar").addEventListener("click", () => {
    if (!state.selected) return;
    toggleWatch(state.selected);
    applyFilters();
  });

  function openHoldingModal(analysis) {
    const m = analysis.meta;
    const tp = analysis.tradePlan;
    const existing = state.holdings.find((h) => h.code === m.code);
    const defPrice = existing ? existing.buyPrice : Math.round(m.closePrice);
    const defQty = existing ? existing.qty : 10;
    const defStop = existing ? existing.stopLoss : (tp ? tp.stopLoss : Math.round(m.closePrice * 0.94));
    const defT1 = existing ? existing.target1 : (tp ? tp.target1 : Math.round(m.closePrice * 1.12));

    document.getElementById("modalTitle").textContent = `보유 포지션 등록 — ${m.name}`;
    document.getElementById("modalBody").innerHTML = `
      <p class="g-meta">평균 매입단가와 수량을 등록하면 [포트폴리오] 탭에서 실시간 평가손익 및 리스크/목표가 도달 여부를 추적합니다.</p>
      <div class="form-grid">
        <div class="field"><label>평균 매입단가 (원)</label><input type="number" id="mHoldPrice" value="${defPrice}" /></div>
        <div class="field"><label>보유 수량 (주)</label><input type="number" id="mHoldQty" value="${defQty}" /></div>
        <div class="field"><label>리스크 손절선 (원)</label><input type="number" id="mHoldStop" value="${defStop}" /></div>
        <div class="field"><label>1차 목표가 (원)</label><input type="number" id="mHoldT1" value="${defT1}" /></div>
      </div>
      <div class="row" style="margin-top:8px;">
        <button class="btn btn-primary" id="btnSaveHold" style="flex:1;">포지션 저장</button>
        ${existing ? `<button class="btn btn-danger" id="btnDelHold">삭제</button>` : ""}
      </div>
    `;
    document.getElementById("guideModal").classList.add("open");

    document.getElementById("btnSaveHold").addEventListener("click", () => {
      const rec = {
        code: m.code, name: m.name, market: m.market,
        strategyType: (existing && existing.strategyType) || analysis.strategyType || "직접진입",
        buyPrice: Number(document.getElementById("mHoldPrice").value) || m.closePrice,
        qty: Math.max(1, Number(document.getElementById("mHoldQty").value) || 1),
        stopLoss: Number(document.getElementById("mHoldStop").value) || Math.round(m.closePrice * 0.94),
        target1: Number(document.getElementById("mHoldT1").value) || Math.round(m.closePrice * 1.12),
        curPrice: m.closePrice
      };
      const i = state.holdings.findIndex((h) => h.code === m.code);
      if (i >= 0) state.holdings[i] = rec; else state.holdings.unshift(rec);
      lsSave(LS_KEYS.HOLD, state.holdings);
      document.getElementById("guideModal").classList.remove("open");
      updateDetailHoldingUI();
      renderWatchAndHoldings();
      applyFilters();
      if (window.AndroidBridge && window.AndroidBridge.showToast) window.AndroidBridge.showToast(`${m.name} 보유중 등록 완료! 차트에 평단선이 표시됩니다.`);
    });
    if (existing) {
      document.getElementById("btnDelHold").addEventListener("click", () => {
        state.holdings = state.holdings.filter((h) => h.code !== m.code);
        lsSave(LS_KEYS.HOLD, state.holdings);
        document.getElementById("guideModal").classList.remove("open");
        updateDetailHoldingUI();
        renderWatchAndHoldings();
        applyFilters();
      });
    }
  }

  document.getElementById("btnAddHolding").addEventListener("click", () => {
    if (state.selected) openHoldingModal(state.selected);
  });

  async function updateDetailHoldingUI() {
    const btn = document.getElementById("btnAddHolding");
    const card = document.getElementById("dMyHoldingCard");
    const advSec = document.getElementById("dHoldingAdvisorSection");
    if (!state.selected) return;
    const a = state.selected;
    const m = a.meta;
    const h = state.holdings.find((x) => x.code === m.code);
    if (!h) {
      btn.textContent = "보유";
      btn.classList.remove("btn-primary");
      card.style.display = "none";
      advSec.style.display = "none";
      chart.myBuyPrice = null;
      chart.myStopLoss = null;
      chart.myTarget1 = null;
      chart.draw();
      return;
    }
    btn.textContent = "보유중";
    btn.classList.add("btn-primary");
    const livePrice = (m.nxt && m.nxt.isActiveExtended) ? m.nxt.price : m.closePrice;
    const cur = livePrice || h.curPrice || h.buyPrice;
    h.curPrice = cur;
    if (m.nxt && m.nxt.isActiveExtended) h.nxtSession = m.nxt.sessionLabel;
    else delete h.nxtSession;
    const pnl = (cur - h.buyPrice) * h.qty;
    const ret = h.buyPrice > 0 ? ((cur / h.buyPrice) - 1) * 100 : 0;
    const cls = ret > 0 ? "up" : ret < 0 ? "down" : "";
    const span = Math.max(1, h.target1 - h.stopLoss);
    const pctPos = Math.max(0, Math.min(100, Math.round(((cur - h.stopLoss) / span) * 100)));
    const fillClr = cur <= h.stopLoss ? "var(--krx-up)" : cur >= h.target1 ? "var(--sem-ok)" : "var(--brand-gold)";
    let statusTxt = "포지션 유지";
    if (cur <= h.stopLoss) statusTxt = "손절선 이탈";
    else if (cur >= h.target1) statusTxt = "1차 목표 도달";

    card.style.display = "block";
    card.innerHTML = `
      <div class="row" style="justify-content:space-between; margin-bottom:5px;">
        <span style="font-size:13px; font-weight:800; color:var(--text-primary);">보유 포지션 현황 (${h.qty.toLocaleString()}주)</span>
        <div class="row" style="gap:5px;">
          <button class="btn btn-sm btn-accent" id="btnCloseMyHold" style="padding:3px 8px;">청산 기록</button>
          <button class="btn btn-sm" id="btnEditMyHold" style="padding:3px 8px;">수정</button>
          <button class="btn btn-sm" id="btnGoWatchTab" style="padding:3px 8px;">포트폴리오 ▸</button>
        </div>
      </div>
      <div class="row" style="justify-content:space-between; font-size:12.5px;">
        <span style="color:var(--text-secondary);">평균단가 <b>${Math.round(h.buyPrice).toLocaleString()}원</b></span>
        <span class="${cls}" style="font-weight:800;">${pnl >= 0 ? "+" : ""}${Math.round(pnl).toLocaleString()}원 (${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%)</span>
      </div>
      <div class="hold-bar-track"><div class="hold-bar-fill" style="width:${pctPos}%; background:${fillClr};"></div></div>
      <div class="row" style="justify-content:space-between; font-size:10.5px; color:var(--text-muted);">
        <span>손절 ${Math.round(h.stopLoss).toLocaleString()}</span>
        <b style="color:var(--brand-gold-deep);">${statusTxt}</b>
        <span>목표 ${Math.round(h.target1).toLocaleString()}</span>
      </div>
    `;
    document.getElementById("btnCloseMyHold").addEventListener("click", () => openCloseHoldingModal(h));
    document.getElementById("btnEditMyHold").addEventListener("click", () => openHoldingModal(state.selected));
    document.getElementById("btnGoWatchTab").addEventListener("click", () => switchTab("watch"));
    chart.myBuyPrice = h.buyPrice;
    chart.myStopLoss = h.stopLoss;
    chart.myTarget1 = h.target1;
    chart.draw();

    // 보유종목 전용: 컨센서스 조회 후 평단조정(-)/피라미딩(+) + 전망/시나리오 + 행동지침 렌더링
    advSec.style.display = "block";
    document.getElementById("dOutlookCard").innerHTML = `<div class="card-title"><span class="title-with-bar">보유 포지션 전망 &amp; 시나리오</span></div><div style="color:var(--text-muted); font-size:12px;">증권사 목표주가·리포트 및 정량 근거를 분석 중입니다...</div>`;
    const consensus = await window.SwingEngine.fetchConsensusAndResearch(m.code, m);
    if (!state.selected || state.selected.meta.code !== m.code) return;
    const adv = window.SwingEngine.buildHoldingAdvisor(a, h, consensus);
    renderHoldingAdvisor(adv, h);
  }

  function renderHoldingAdvisor(adv, h) {
    // ----------------------------------------------------------------
    // ① 단일 통합 카드: 손실(-)이면 평단조정 심사 / 수익(+)이면 피라미딩 심사
    // ----------------------------------------------------------------
    const addCard = document.getElementById("dAddStrategyCard");
    addCard.className = "card " + (adv.isProfit ? "advisor-fire" : "advisor-water");
    const modeTitle = adv.isProfit
      ? `추세 피라미딩 (비중 확대) 심사 · 수익 +${adv.retPct.toFixed(2)}%`
      : `평단 조정 (추가 매수) 심사 · 손실 ${adv.retPct.toFixed(2)}%`;
    const modeTag = adv.isProfit ? "피라미딩 시뮬레이터" : "평단 조정 시뮬레이터";
    const defAddQty = Math.max(1, Math.round(h.qty * ((adv.recAddRatio || 50) / 100)));

    addCard.innerHTML = `
      <div class="card-title" style="margin-bottom:8px;">
        <span class="title-with-bar" style="color:${adv.isProfit ? "var(--krx-up)" : "var(--krx-down)"};">${modeTitle}</span>
      </div>
      <div class="verdict-banner verdict-${adv.verdict}">
        <div style="font-weight:800; font-size:13px; margin-bottom:4px;">${adv.verdictTitle}</div>
        <div>${adv.verdictSummary}</div>
      </div>
      ${adv.criteriaChecks && adv.criteriaChecks.length ? `
      <div class="panel-subtle" style="margin-bottom:8px; font-size:11.5px; line-height:1.6;">
        <div style="font-weight:800; color:var(--text-primary); margin-bottom:4px;">${adv.isProfit ? "피라미딩" : "추가 매수"} 5대 정량 심사 (${adv.criteriaChecks.filter((x) => x.ok).length}/5 충족)</div>
        ${adv.criteriaChecks.map((c) => `
          <div style="display:flex; justify-content:space-between; gap:6px; border-bottom:1px dashed var(--border-subtle); padding:3px 0;">
            <span style="font-weight:700; color:${c.ok ? "var(--sem-ok)" : "var(--krx-up)"}; white-space:nowrap;">${c.ok ? "충족" : "미달"} · ${c.label}</span>
            <span style="color:var(--text-muted); text-align:right; font-size:11px;">${c.detail}</span>
          </div>`).join("")}
      </div>` : ""}
      <div style="font-size:11.5px; color:var(--text-secondary); line-height:1.6; margin-bottom:8px;">
        ${adv.modeEvidence.map((e) => `• ${e}`).join("<br>")}
      </div>
      <div class="sim-box">
        <div class="row" style="justify-content:space-between; margin-bottom:7px;">
          <b style="font-size:12.5px; color:var(--text-primary);">${modeTag} (현재가 ${Math.round(adv.cur).toLocaleString()}원 기준)</b>
        </div>
        <div class="row" style="gap:5px; margin-bottom:7px;">
          <button class="btn btn-sm" data-simratio="0.3" style="flex:1;">기존 30%</button>
          <button class="btn btn-sm" data-simratio="0.5" style="flex:1;">기존 50%</button>
          <button class="btn btn-sm" data-simratio="1.0" style="flex:1;">기존 100%</button>
        </div>
        <div class="row" style="gap:8px;">
          <div class="field" style="flex:1; margin:0;">
            <label>추가 편입 수량 (주)</label>
            <input type="number" id="inpSimQty" value="${defAddQty}" min="1" step="1" />
          </div>
          <div class="field" style="flex:1; margin:0;">
            <label>추가 매수 단가 (원)</label>
            <input type="number" id="inpSimPrice" value="${Math.round(adv.cur)}" step="100" />
          </div>
        </div>
        <div class="sim-res" id="dSimResult"></div>
        <button class="btn btn-sm btn-primary btn-full" id="btnApplySim" style="margin-top:8px;">시뮬레이션 결과를 보유 평균단가에 반영</button>
      </div>
    `;

    function calcSim() {
      const addQty = Math.max(0, Math.round(Number(document.getElementById("inpSimQty").value) || 0));
      const addPrice = Math.max(1, Number(document.getElementById("inpSimPrice").value) || adv.cur);
      const addCost = addQty * addPrice;
      const newQty = h.qty + addQty;
      const newAvg = newQty > 0 ? Math.round(((h.buyPrice * h.qty) + addCost) / newQty) : h.buyPrice;
      const newRet = newAvg > 0 ? ((adv.cur / newAvg) - 1) * 100 : 0;
      const oldNeedUp = adv.cur > 0 && h.buyPrice > adv.cur ? ((h.buyPrice / adv.cur) - 1) * 100 : 0;
      const newNeedUp = adv.cur > 0 && newAvg > adv.cur ? ((newAvg / adv.cur) - 1) * 100 : 0;
      const extraInfo = adv.isProfit
        ? `비중 확대 후 <b>본절 방어선(새 평단): ${newAvg.toLocaleString()}원</b> (현재가 대비 ${newRet >= 0 ? "+" : ""}${newRet.toFixed(2)}% 쿠션)`
        : `원금 회복 필요 상승률: <b>+${oldNeedUp.toFixed(1)}% → +${newNeedUp.toFixed(1)}%</b>`;
      document.getElementById("dSimResult").innerHTML = `
        • 추가 투입금액: <b>${Math.round(addCost).toLocaleString()}원</b> (${addQty.toLocaleString()}주) → 총 <b>${newQty.toLocaleString()}주</b><br>
        • 조정 평균단가: ${Math.round(h.buyPrice).toLocaleString()}원 → <b style="color:var(--brand-gold-deep);">${newAvg.toLocaleString()}원</b> (조정 수익률 ${newRet >= 0 ? "+" : ""}${newRet.toFixed(2)}%)<br>
        • ${extraInfo}
      `;
      return { newQty, newAvg };
    }
    calcSim();

    addCard.querySelectorAll("[data-simratio]").forEach((b) => {
      b.addEventListener("click", () => {
        const r = Number(b.dataset.simratio);
        document.getElementById("inpSimQty").value = Math.max(1, Math.round(h.qty * r));
        calcSim();
      });
    });
    document.getElementById("inpSimQty").addEventListener("input", calcSim);
    document.getElementById("inpSimPrice").addEventListener("input", calcSim);
    document.getElementById("btnApplySim").addEventListener("click", () => {
      const { newQty, newAvg } = calcSim();
      if (newQty <= h.qty) return;
      h.qty = newQty;
      h.buyPrice = newAvg;
      if (adv.isProfit && newAvg > h.stopLoss) h.stopLoss = newAvg; // 피라미딩 시 본절 스탑 자동 상향
      lsSave(LS_KEYS.HOLD, state.holdings);
      updateDetailHoldingUI();
      renderWatchAndHoldings();
      if (window.AndroidBridge && window.AndroidBridge.showToast) {
        window.AndroidBridge.showToast(`반영 완료: 평균단가 ${newAvg.toLocaleString()}원 (${newQty.toLocaleString()}주)`);
      }
    });

    // ----------------------------------------------------------------
    // ② 보유종목 전망 & 주가 예상 시나리오 (확실한 데이터 근거)
    // ----------------------------------------------------------------
    const outCard = document.getElementById("dOutlookCard");
    const sc = adv.scenarios;
    const cons = adv.consensus;
    const consHtml = cons && cons.targetPrice > 0
      ? `<div class="plan-box panel-gold" style="margin-bottom:8px;">
           <div class="lbl">${cons.isPrefAdjusted ? "우선주 괴리율 환산 목표주가" : "애널리스트 컨센서스"} (${cons.createDate || "최신"})</div>
           <div class="val" style="color:var(--text-primary);">목표주가 ${cons.targetPrice.toLocaleString()}원 <span class="${adv.upsidePct >= 0 ? "up" : "down"}" style="font-size:12.5px;">(${adv.upsidePct >= 0 ? "+" : ""}${adv.upsidePct}%)</span></div>
           <div style="font-size:11px; color:var(--text-secondary); margin-top:2px;">투자의견 ${cons.recommMean} / 5.00 (${cons.recommLabel})${cons.isPrefAdjusted ? `<br>※ 본주 ${cons.commonName}(${cons.commonClose.toLocaleString()}원) 목표가 ${cons.rawCommonTarget.toLocaleString()}원 × 괴리율(${cons.prefDiscountPct}%) 환산` : ""}</div>
         </div>`
      : `<div style="font-size:11.5px; color:var(--text-muted); margin-bottom:8px;">※ 증권사 컨센서스 미제공 종목으로 기술적 구조·수급·재무 팩터 기반으로 목표 레인지를 산출했습니다.</div>`;

    const repHtml = cons && cons.researches && cons.researches.length
      ? `<div style="margin-top:9px; border-top:1px solid var(--border-subtle); padding-top:8px;">
           <div style="font-size:11.5px; font-weight:800; color:var(--text-primary); margin-bottom:4px;">최근 발행 증권사 리포트</div>
           ${cons.researches.slice(0, 3).map((r, idx) => `
             <div class="news-item" data-repidx="${idx}" style="padding:6px 2px;">
               <div class="news-tit" style="font-size:12px;">[${r.firm}] ${r.title}</div>
               <div class="news-meta">${r.date}</div>
             </div>`).join("")}
         </div>`
      : "";

    outCard.innerHTML = `
      <div class="card-title">
        <span class="title-with-bar">보유 포지션 전망 &amp; 시나리오</span>
        <span class="idx-badge ${adv.outlookTone}" style="margin:0;">${adv.outlookLabel}</span>
      </div>
      ${consHtml}
      <div class="scen-grid">
        <div class="scen-box panel-ok">
          <div class="lbl" style="color:var(--sem-ok);">강세 상단</div>
          <div class="val" style="color:var(--sem-ok);">${sc.bullPrice.toLocaleString()}</div>
          <div class="sub">+${sc.bullPct}% (고점·ATR)</div>
        </div>
        <div class="scen-box panel-warn">
          <div class="lbl" style="color:var(--sem-warn);">핵심 지지~저항</div>
          <div class="val" style="color:var(--sem-warn); font-size:11.5px;">${sc.baseSupport.toLocaleString()}<br>~${sc.baseResist.toLocaleString()}</div>
          <div class="sub">20MA·구름대</div>
        </div>
        <div class="scen-box panel-bull">
          <div class="lbl" style="color:var(--krx-up);">하방 방어선</div>
          <div class="val" style="color:var(--krx-up);">${sc.bearPrice.toLocaleString()}</div>
          <div class="sub">${sc.bearPct}% (60MA·2ATR)</div>
        </div>
      </div>
      <div style="font-size:12px; color:var(--text-secondary); line-height:1.65; margin-top:6px;">
        <b style="color:var(--text-primary);">정량 판단 근거:</b><br>
        ${adv.outlookReasons.join("<br>")}
      </div>
      ${repHtml}
    `;
    if (cons && cons.researches) {
      outCard.querySelectorAll("[data-repidx]").forEach((el) => {
        el.addEventListener("click", () => {
          const r = cons.researches[Number(el.dataset.repidx)];
          if (r && r.url) openExternal(r.url);
        });
      });
    }

    // ----------------------------------------------------------------
    // ③ 현재 상태(- / +) 맞춤 행동 지침
    // ----------------------------------------------------------------
    const actCard = document.getElementById("dActionPlanCard");
    const stepCls = adv.isProfit ? "profit" : "loss";
    actCard.innerHTML = `
      <div class="card-title">
        <span class="title-with-bar">포지션 운용 실행 원칙 (${adv.isProfit ? "수익 +" + adv.retPct.toFixed(2) + "%" : "손실 " + adv.retPct.toFixed(2) + "%"})</span>
      </div>
      ${adv.actions.map((txt) => `<div class="action-step ${stepCls}">${txt}</div>`).join("")}
    `;
  }

  function renderWatchAndHoldings() {
    // 1) 보유종목
    const hBox = document.getElementById("holdingsContainer");
    const hSum = document.getElementById("holdingsSummary");
    if (!state.holdings.length) {
      hSum.textContent = "";
      hBox.innerHTML = `<div class="empty-box" style="padding:20px 10px;">등록된 보유 포지션이 없습니다.<br>상단 <b>[잔고 이미지 등록]</b>으로 증권사 잔고를 인식하거나 종목 상세에서 <b>[보유]</b>를 선택하세요.</div>`;
    } else {
      let totBuy = 0, totCur = 0;
      hBox.innerHTML = state.holdings.map((h) => {
        const cur = h.curPrice || h.buyPrice;
        const pnl = (cur - h.buyPrice) * h.qty;
        const ret = h.buyPrice > 0 ? ((cur / h.buyPrice) - 1) * 100 : 0;
        totBuy += h.buyPrice * h.qty;
        totCur += cur * h.qty;
        const cls = ret > 0 ? "up" : ret < 0 ? "down" : "";
        const span = Math.max(1, h.target1 - h.stopLoss);
        const pctPos = Math.max(0, Math.min(100, Math.round(((cur - h.stopLoss) / span) * 100)));
        let badge = `<span class="tag tag-strat">보유 유지</span>`;
        if (cur <= h.stopLoss) badge = `<span class="tag tag-risk">손절선 이탈</span>`;
        else if (cur >= h.target1) badge = `<span class="tag tag-sup">1차 목표 도달</span>`;
        const fillClr = cur <= h.stopLoss ? "var(--krx-up)" : cur >= h.target1 ? "var(--sem-ok)" : "var(--brand-gold)";
        return `
          <div class="hold-card" data-hcode="${h.code}">
            <div class="sc-top" style="margin-bottom:4px;">
              <div>
                <div class="sc-name">${h.name} <span style="font-size:11.5px; color:var(--text-muted);">${h.qty.toLocaleString()}주</span> ${h.nxtSession ? `<span class="tag" style="font-size:10px;padding:1px 5px;">${h.nxtSession}</span>` : ""}</div>
                <div class="sc-code">평균단가 ${Math.round(h.buyPrice).toLocaleString()}원 → 현재가 ${Math.round(cur).toLocaleString()}원</div>
              </div>
              <div class="sc-price ${cls}">
                <div>${pnl >= 0 ? "+" : ""}${Math.round(pnl).toLocaleString()}원</div>
                <div style="font-size:12px;">${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%</div>
              </div>
            </div>
            <div class="hold-bar-track"><div class="hold-bar-fill" style="width:${pctPos}%; background:${fillClr};"></div></div>
            <div class="row" style="justify-content:space-between; font-size:10.5px; color:var(--text-muted);">
              <span>손절 ${Math.round(h.stopLoss).toLocaleString()}</span>
              ${badge}
              <span>목표 ${Math.round(h.target1).toLocaleString()}</span>
            </div>
            <div class="row" style="justify-content:flex-end; gap:5px; margin-top:8px;">
              <button class="btn btn-sm" data-diaghold="${h.code}" style="padding:4px 9px;">복구 · 평단진단</button>
              <button class="btn btn-sm btn-accent" data-closehold="${h.code}" style="padding:4px 10px;">청산 기록</button>
            </div>
          </div>`;
      }).join("");

      const totPnl = totCur - totBuy;
      const totRet = totBuy > 0 ? (totPnl / totBuy) * 100 : 0;
      const tCls = totPnl >= 0 ? "up" : "down";
      // 보유종목 주도섹터 쏠림 체크
      const secCounts = {};
      state.holdings.forEach((h) => {
        const s = state.leadingSectorMap.get(h.code);
        if (s && s.name) secCounts[s.name] = (secCounts[s.name] || 0) + 1;
      });
      const crowded = Object.entries(secCounts).filter(([, cnt]) => cnt >= 2).map(([nm, cnt]) => `${nm}(${cnt}종목)`);
      const crowdHtml = crowded.length
        ? `<div style="margin-top:4px; color:var(--sem-warn); font-weight:700; font-size:11.5px;">섹터 집중도 유의: ${crowded.join(", ")} — 동일 섹터 동조화 리스크 점검</div>` : "";
      hSum.innerHTML = `총 평가손익: <b class="${tCls}">${totPnl >= 0 ? "+" : ""}${Math.round(totPnl).toLocaleString()}원 (${totRet >= 0 ? "+" : ""}${totRet.toFixed(2)}%)</b> · 총 평가액 ${Math.round(totCur).toLocaleString()}원${crowdHtml}`;

      hBox.querySelectorAll("[data-closehold]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const targetH = state.holdings.find((x) => x.code === btn.dataset.closehold);
          if (targetH) openCloseHoldingModal(targetH);
        });
      });
      hBox.querySelectorAll("[data-diaghold]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const targetH = state.holdings.find((x) => x.code === btn.dataset.diaghold);
          if (!targetH) return;
          const body = document.getElementById("recoveryBody");
          const tog = document.getElementById("btnToggleRecovery");
          if (body && body.style.display === "none") {
            body.style.display = "block";
            if (tog) tog.textContent = "접기 ▴";
          }
          const sel = document.getElementById("selRecHolding");
          if (sel) sel.value = targetH.code;
          document.getElementById("inpRecAvg").value = Math.round(targetH.buyPrice);
          document.getElementById("inpRecQty").value = Math.round(targetH.qty);
          document.getElementById("inpRecCur").value = Math.round(targetH.curPrice || targetH.buyPrice);
          runRecoveryDiagnosis();
          const card = document.getElementById("recoveryCard");
          if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      });
      hBox.querySelectorAll(".hold-card").forEach((el) => {
        el.addEventListener("click", () => {
          setNavContext("보유", state.holdings.map((h) => h.code));
          openStockByCode(el.dataset.hcode);
        });
      });
    }

    // 2) 관심종목 (폴더 선택 · 생성 · 삭제 · 이동)
    if (!Array.isArray(state.watchFolders) || !state.watchFolders.length) {
      state.watchFolders = ["기본"];
    }
    if (state.activeWatchFolder !== "ALL" && !state.watchFolders.includes(state.activeWatchFolder)) {
      state.activeWatchFolder = "ALL";
    }
    const delFolderBtn = document.getElementById("btnDelWatchFolder");
    if (delFolderBtn) {
      delFolderBtn.style.display = (state.activeWatchFolder !== "ALL" && state.activeWatchFolder !== "기본") ? "inline-block" : "none";
    }
    const fBar = document.getElementById("watchFolderBar");
    if (fBar) {
      const counts = new Map();
      for (const w of state.watchlist) {
        const fn = (w.folder && state.watchFolders.includes(w.folder)) ? w.folder : "기본";
        counts.set(fn, (counts.get(fn) || 0) + 1);
      }
      fBar.innerHTML =
        `<button class="preset-pill ${state.activeWatchFolder === "ALL" ? "active" : ""}" data-wfolder="ALL">전체(${state.watchlist.length})</button>` +
        state.watchFolders.map((fn) =>
          `<button class="preset-pill ${state.activeWatchFolder === fn ? "active" : ""}" data-wfolder="${fn}">${fn}(${counts.get(fn) || 0})</button>`
        ).join("");
      fBar.querySelectorAll("[data-wfolder]").forEach((btn) => {
        btn.addEventListener("click", () => {
          state.activeWatchFolder = btn.dataset.wfolder;
          renderWatchAndHoldings();
        });
      });
    }

    const visibleWatch = state.activeWatchFolder === "ALL"
      ? state.watchlist
      : state.watchlist.filter((w) => {
          const fn = (w.folder && state.watchFolders.includes(w.folder)) ? w.folder : "기본";
          return fn === state.activeWatchFolder;
        });

    document.getElementById("watchCountLbl").textContent = `${visibleWatch.length}종목`;
    const wBox = document.getElementById("watchlistContainer");
    if (!state.watchlist.length) {
      wBox.innerHTML = `<div class="empty-box" style="padding:20px 10px;">종목 카드나 상세 화면의 <b>☆</b> 아이콘을 선택하면 워치리스트 그룹에 저장됩니다.</div>`;
    } else if (!visibleWatch.length) {
      wBox.innerHTML = `<div class="empty-box" style="padding:18px 10px;"><b>[${state.activeWatchFolder}]</b> 그룹에 등록된 관심종목이 없습니다.<br><span style="font-size:11px; color:var(--text-muted);">다른 그룹의 종목 카드에서 그룹을 변경할 수 있습니다.</span></div>`;
    } else {
      wBox.innerHTML = visibleWatch.map((w) => {
        const cls = w.changeRate >= 0 ? "up" : "down";
        const curFolder = (w.folder && state.watchFolders.includes(w.folder)) ? w.folder : "기본";
        const folderOpts = state.watchFolders.map((fn) =>
          `<option value="${fn}" ${fn === curFolder ? "selected" : ""}>${fn}</option>`
        ).join("");
        const hitAlert = w.alertPrice > 0 && w.lastPrice >= w.alertPrice;
        const nearAlert = w.alertPrice > 0 && !hitAlert && w.lastPrice >= w.alertPrice * 0.985;
        const inLimitBand = w.limitLow > 0 && w.limitHigh > 0 && w.lastPrice >= w.limitLow * 0.995 && w.lastPrice <= w.limitHigh * 1.005;
        const limitTag = (w.limitLow > 0 && w.limitHigh > 0)
          ? `<span class="tag ${inLimitBand ? "tag-sup" : ""}" style="font-size:10px;padding:1px 6px;">${inLimitBand ? "지정가 도달 " : "눌림밴드 "}${Math.round(w.limitLow).toLocaleString()}~${Math.round(w.limitHigh).toLocaleString()}</span> `
          : "";
        const alertTag = limitTag + (hitAlert
          ? `<span class="tag tag-sup" style="font-size:10px;padding:1px 6px;">감시가 돌파 ${Math.round(w.alertPrice).toLocaleString()}</span>`
          : nearAlert
          ? `<span class="tag tag-strat" style="font-size:10px;padding:1px 6px;">돌파 임박 ${Math.round(w.alertPrice).toLocaleString()}</span>`
          : w.alertPrice > 0
          ? `<span class="tag" style="font-size:10px;padding:1px 6px;">감시가 ${Math.round(w.alertPrice).toLocaleString()}</span>`
          : "");
        return `
          <div class="stock-card" data-wcode="${w.code}">
            <div class="sc-top" style="margin-bottom:4px;">
              <div class="sc-left">
                <button class="star-btn on" data-unstar="${w.code}">★</button>
                <div>
                  <div class="sc-name">${w.name} <span style="font-size:11.5px; color:var(--brand-gold-deep);">${w.grade !== "-" ? w.grade + " " + w.score + "점" : ""}</span> ${w.nxtSession ? `<span class="tag" style="font-size:10px;padding:1px 5px;">${w.nxtSession}</span>` : ""}</div>
                  <div class="sc-code">${w.code} · ${w.market} · ${w.strategyType}</div>
                </div>
              </div>
              <div class="sc-price">
                <div>${Math.round(w.lastPrice).toLocaleString()}원</div>
                <div class="idx-chg ${cls}">${w.changeRate >= 0 ? "+" : ""}${Number(w.changeRate).toFixed(2)}%</div>
              </div>
            </div>
            <div class="row" style="justify-content:space-between; align-items:center; gap:5px; flex-wrap:wrap;">
              <div>${alertTag}</div>
              <div class="row" style="gap:4px;">
                <select data-movefolder="${w.code}" style="padding:2px 6px; font-size:10.5px; width:auto;">${folderOpts}</select>
                <button class="btn btn-sm" data-setalert="${w.code}" style="padding:2px 8px; font-size:10.5px;">${w.alertPrice > 0 ? "감시가 수정" : "감시가 설정"}</button>
              </div>
            </div>
          </div>`;
      }).join("");

      wBox.querySelectorAll("[data-movefolder]").forEach((sel) => {
        sel.addEventListener("click", (e) => e.stopPropagation());
        sel.addEventListener("change", (e) => {
          e.stopPropagation();
          const w = state.watchlist.find((x) => x.code === sel.dataset.movefolder);
          if (!w) return;
          w.folder = sel.value;
          lsSave(LS_KEYS.WATCH, state.watchlist);
          renderWatchAndHoldings();
        });
      });

      wBox.querySelectorAll("[data-setalert]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const w = state.watchlist.find((x) => x.code === btn.dataset.setalert);
          if (!w) return;
          const inp = prompt(`${w.name} 매수 대기 감시가(돌파 목표가, 원)를 입력하세요.\n(0 입력 시 해제)`, w.alertPrice || Math.round((w.lastPrice || 0) * 1.03));
          if (inp === null) return;
          w.alertPrice = Math.max(0, Math.round(Number(inp) || 0));
          lsSave(LS_KEYS.WATCH, state.watchlist);
          renderWatchAndHoldings();
        });
      });

      wBox.querySelectorAll("[data-unstar]").forEach((btn) => {
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          state.watchlist = state.watchlist.filter((x) => x.code !== btn.dataset.unstar);
          lsSave(LS_KEYS.WATCH, state.watchlist);
          renderWatchAndHoldings();
          applyFilters();
        });
      });
      wBox.querySelectorAll(".stock-card").forEach((el) => {
        el.addEventListener("click", () => {
          const wLbl = state.activeWatchFolder === "ALL" ? "관심 전체" : `관심·${state.activeWatchFolder}`;
          const wCodes = Array.from(wBox.querySelectorAll(".stock-card")).map((c) => c.dataset.wcode).filter(Boolean);
          setNavContext(wLbl, wCodes);
          openStockByCode(el.dataset.wcode);
        });
      });
    }

    // 3) 📒 내 스윙 매매일지 (실현손익) + 스캐너 사후 성적표 + 홈 화면 보유종목 긴급 배너 + 1분 브리핑
    renderJournal();
    renderPickLog();
    syncRecoveryHoldings();
    renderHomeHoldingAlerts();
    renderHomeBriefing();
  }

  // 🌅 오늘의 1분 브리핑 (시장 신호등 · 주도 섹터 · 내 계좌 · 최근 스캔 TOP 3)
  function renderHomeBriefing() {
    const body = document.getElementById("homeBriefingBody");
    if (!body) return;
    const reg = state.marketRegime || { signal: "YELLOW", label: "확인 중", mult: 0.65 };
    const ind1 = state.sectorData && state.sectorData.industries && state.sectorData.industries[0];
    const thm1 = state.sectorData && state.sectorData.themes && state.sectorData.themes[0];
    const secParts = [];
    if (ind1) secParts.push(`업종 <b>${ind1.name}</b>(${ind1.changeRate >= 0 ? "+" : ""}${ind1.changeRate.toFixed(1)}%)`);
    if (thm1) secParts.push(`테마 <b>${thm1.name}</b>(${thm1.changeRate >= 0 ? "+" : ""}${thm1.changeRate.toFixed(1)}%)`);
    const secLine = secParts.length ? secParts.join(" · ") : "불러오는 중";

    let holdTxt = `보유 ${state.holdings.length}종목 · 관심 ${state.watchlist.length}종목`;
    if (state.holdings.length) {
      let bSum = 0, cSum = 0;
      for (const h of state.holdings) { bSum += h.buyPrice * h.qty; cSum += (h.curPrice || h.buyPrice) * h.qty; }
      const rPct = bSum > 0 ? ((cSum - bSum) / bSum) * 100 : 0;
      const cls = rPct >= 0 ? "up" : "down";
      holdTxt = `보유 ${state.holdings.length}종목 (<b class="${cls}">${rPct >= 0 ? "+" : ""}${rPct.toFixed(1)}%</b>) · 관심 ${state.watchlist.length}종목`;
    }

    const top3 = (state.allResults || []).slice(0, 3);
    const top3Html = top3.length
      ? `<div class="sc-meta" style="margin-top:5px;">` +
        top3.map((r) => `<span class="tag tag-strat" data-briefcode="${r.meta.code}" style="cursor:pointer;">${r.meta.name} (${r.grade} · ${r.totalScore}점)</span>`).join("") +
        `</div>`
      : `<span style="color:var(--text-muted);">최근 스캔 이력 없음 (하단 유니버스 스캐너 실행)</span>`;

    body.innerHTML = `
      <div>• <b>마켓 레짐:</b> <span class="idx-badge ${reg.signal}" style="margin:0;">${reg.label}</span></div>
      <div>• <b>주도 자금:</b> ${secLine}</div>
      <div>• <b>포트폴리오:</b> ${holdTxt}</div>
      <div>• <b>상위 포착:</b> ${top3Html}</div>
    `;
    body.querySelectorAll("[data-briefcode]").forEach((el) => {
      el.addEventListener("click", () => openStockByCode(el.dataset.briefcode));
    });
  }

  if (document.getElementById("btnToggleBrief")) {
    document.getElementById("btnToggleBrief").addEventListener("click", (e) => {
      const b = document.getElementById("homeBriefingBody");
      const open = b.style.display !== "none";
      b.style.display = open ? "none" : "block";
      e.target.textContent = open ? "열기 ▾" : "접기 ▴";
    });
  }

  function renderHomeHoldingAlerts() {
    const box = document.getElementById("homeHoldAlert");
    if (!box) return;
    const alerts = [];
    for (const h of (state.holdings || [])) {
      const cur = h.curPrice || h.buyPrice;
      const ret = h.buyPrice > 0 ? ((cur / h.buyPrice) - 1) * 100 : 0;
      if (cur <= h.stopLoss) {
        alerts.push({ code: h.code, tone: "STOP", text: `[손절선 이탈${h.nxtSession ? " · " + h.nxtSession : ""}] ${h.name} 현재 ${Math.round(cur).toLocaleString()}원 (${ret.toFixed(1)}%) ≤ 손절 ${Math.round(h.stopLoss).toLocaleString()}원` });
      } else if (cur >= h.target1) {
        alerts.push({ code: h.code, tone: "TARGET", text: `[1차 목표 도달${h.nxtSession ? " · " + h.nxtSession : ""}] ${h.name} 현재 ${Math.round(cur).toLocaleString()}원 (+${ret.toFixed(1)}%) ≥ 목표 ${Math.round(h.target1).toLocaleString()}원 — 분할익절 검토` });
      }
    }
    // 관심종목 매수 대기 감시가(돌파 피벗) 도달/임박 알림
    for (const w of (state.watchlist || [])) {
      if (!w.alertPrice || !w.lastPrice) continue;
      if (w.lastPrice >= w.alertPrice) {
        alerts.push({ code: w.code, tone: "BUY", text: `[감시가 돌파${w.nxtSession ? " · " + w.nxtSession : ""}] ${w.name} 현재 ${Math.round(w.lastPrice).toLocaleString()}원 ≥ 감시가 ${Math.round(w.alertPrice).toLocaleString()}원` });
      } else if (w.lastPrice >= w.alertPrice * 0.985) {
        alerts.push({ code: w.code, tone: "BUY", text: `[감시가 근접] ${w.name} 현재 ${Math.round(w.lastPrice).toLocaleString()}원 (감시가 ${Math.round(w.alertPrice).toLocaleString()}원 인접)` });
      }
    }
    if (!alerts.length) {
      box.style.display = "none";
      box.innerHTML = "";
      return;
    }
    box.style.display = "block";
    box.innerHTML = alerts.map((al) => {
      const pCls = al.tone === "STOP" ? "panel-bull" : al.tone === "BUY" ? "panel-gold" : "panel-ok";
      return `<div data-alertcode="${al.code}" class="${pCls}" style="font-size:12px; font-weight:700; margin-bottom:6px; cursor:pointer;">${al.text} ▸</div>`;
    }).join("");
    box.querySelectorAll("[data-alertcode]").forEach((el) => {
      el.addEventListener("click", () => openStockByCode(el.dataset.alertcode));
    });
  }

  function openCloseHoldingModal(h) {
    const defSell = Math.round(h.curPrice || h.buyPrice);
    document.getElementById("modalTitle").textContent = `포지션 청산 기록 — ${h.name}`;
    document.getElementById("modalBody").innerHTML = `
      <p class="g-meta">체결 매도단가와 수량을 입력하면 실현손익이 <b>[실현손익 트랙레코드]</b>에 기록됩니다.</p>
      <div class="form-grid">
        <div class="field"><label>매도 체결단가 (원)</label><input type="number" id="mSellPrice" value="${defSell}" /></div>
        <div class="field"><label>매도 수량 (최대 ${h.qty}주)</label><input type="number" id="mSellQty" value="${h.qty}" min="1" max="${h.qty}" /></div>
      </div>
      <div class="sim-res" id="mSellPreview"></div>
      <button class="btn btn-primary btn-full" id="btnConfirmSell" style="margin-top:10px;">청산 확정 및 트랙레코드 저장</button>
    `;
    document.getElementById("guideModal").classList.add("open");

    const updatePrev = () => {
      const sp = Number(document.getElementById("mSellPrice").value) || defSell;
      const sq = Math.max(1, Math.min(h.qty, Math.round(Number(document.getElementById("mSellQty").value) || h.qty)));
      const pnl = Math.round((sp - h.buyPrice) * sq);
      const ret = h.buyPrice > 0 ? Math.round(((sp / h.buyPrice) - 1) * 10000) / 100 : 0;
      const cls = pnl >= 0 ? "up" : "down";
      document.getElementById("mSellPreview").innerHTML = `평단 ${Math.round(h.buyPrice).toLocaleString()}원 → 매도 ${sp.toLocaleString()}원 (${sq}주)<br>예상 실현손익: <b class="${cls}">${pnl >= 0 ? "+" : ""}${pnl.toLocaleString()}원 (${ret >= 0 ? "+" : ""}${ret.toFixed(2)}%)</b>`;
      return { sp, sq, pnl, ret };
    };
    updatePrev();
    document.getElementById("mSellPrice").addEventListener("input", updatePrev);
    document.getElementById("mSellQty").addEventListener("input", updatePrev);
    document.getElementById("btnConfirmSell").addEventListener("click", () => {
      const { sp, sq, pnl, ret } = updatePrev();
      const closedAt = new Date().toLocaleDateString("ko-KR", { month: "2-digit", day: "2-digit" });
      state.journal.unshift({ code: h.code, name: h.name, strategyType: h.strategyType || "일반", buyPrice: h.buyPrice, sellPrice: sp, qty: sq, pnl, retPct: ret, closedAt });
      lsSave(LS_KEYS.JOURNAL, state.journal.slice(0, 100));
      if (sq >= h.qty) state.holdings = state.holdings.filter((x) => x.code !== h.code);
      else h.qty -= sq;
      lsSave(LS_KEYS.HOLD, state.holdings);
      document.getElementById("guideModal").classList.remove("open");
      updateDetailHoldingUI();
      renderWatchAndHoldings();
      applyFilters();
      if (window.AndroidBridge && window.AndroidBridge.showToast) {
        window.AndroidBridge.showToast(`${h.name} 청산 기록 완료 (${pnl >= 0 ? "+" : ""}${pnl.toLocaleString()}원)`);
      }
    });
  }

  function renderJournal() {
    const statsEl = document.getElementById("journalStats");
    const stratEl = document.getElementById("journalStratStats");
    const listEl = document.getElementById("journalContainer");
    const list = state.journal || [];
    if (!list.length) {
      statsEl.innerHTML = "";
      if (stratEl) stratEl.innerHTML = "";
      listEl.innerHTML = `<div class="empty-box" style="padding:16px 10px;">보유 포트폴리오에서 <b>[청산 기록]</b>을 실행하면 전략별 누적 승률 및 실현손익이 집계됩니다.</div>`;
      return;
    }
    const total = list.length;
    const wins = list.filter((j) => j.pnl > 0).length;
    const winRate = Math.round((wins / total) * 100);
    const avgRet = Math.round((list.reduce((s, j) => s + j.retPct, 0) / total) * 10) / 10;
    const sumPnl = list.reduce((s, j) => s + j.pnl, 0);
    const pCls = sumPnl >= 0 ? "up" : "down";
    const aCls = avgRet >= 0 ? "up" : "down";
    statsEl.innerHTML = `
      <div class="bt-box"><div class="lbl">청산 횟수</div><div class="val">${total}회</div></div>
      <div class="bt-box"><div class="lbl">승률</div><div class="val" style="color:var(--brand-gold-deep);">${winRate}%</div></div>
      <div class="bt-box"><div class="lbl">평균수익</div><div class="val ${aCls}">${avgRet >= 0 ? "+" : ""}${avgRet}%</div></div>
      <div class="bt-box"><div class="lbl">누적손익</div><div class="val ${pCls}" style="font-size:11.5px;">${sumPnl >= 0 ? "+" : ""}${Math.round(sumPnl / 10000).toLocaleString()}만</div></div>
    `;
    if (stratEl) {
      const byStrat = {};
      for (const j of list) {
        const k = j.strategyType || "일반";
        if (!byStrat[k]) byStrat[k] = { cnt: 0, wins: 0, sumRet: 0 };
        byStrat[k].cnt++;
        if (j.pnl > 0) byStrat[k].wins++;
        byStrat[k].sumRet += j.retPct;
      }
      stratEl.innerHTML = `<div style="font-size:11px; font-weight:700; color:var(--text-muted); margin-bottom:4px;">전략 유형별 실현 트랙레코드</div><div class="sc-meta">` +
        Object.entries(byStrat).map(([k, s]) => {
          const wr = Math.round((s.wins / s.cnt) * 100);
          const ar = Math.round((s.sumRet / s.cnt) * 10) / 10;
          const cls = ar >= 0 ? "up" : "down";
          return `<span class="tag">${k} ${s.cnt}회 · 승률 ${wr}% · <b class="${cls}">${ar >= 0 ? "+" : ""}${ar}%</b></span>`;
        }).join("") + `</div>`;
    }
    listEl.innerHTML = `<table class="sup-tbl"><thead><tr><th>일자</th><th>종목(전략)</th><th>수익률</th><th>실현손익</th></tr></thead><tbody>` +
      list.slice(0, 15).map((j) => {
        const c = j.pnl >= 0 ? "up" : "down";
        const stTag = j.strategyType ? `<span style="font-size:10px; color:var(--text-muted);"> (${j.strategyType})</span>` : "";
        return `<tr><td>${j.closedAt}</td><td style="font-weight:700;">${j.name}${stTag}</td><td class="${c}"><b>${j.retPct >= 0 ? "+" : ""}${j.retPct.toFixed(1)}%</b></td><td class="${c}">${j.pnl >= 0 ? "+" : ""}${Math.round(j.pnl).toLocaleString()}</td></tr>`;
      }).join("") + `</tbody></table>`;
  }

  document.getElementById("btnClearJournal").addEventListener("click", () => {
    if (!state.journal.length) return;
    if (confirm("매매일지 기록을 모두 초기화할까요?")) {
      state.journal = [];
      lsSave(LS_KEYS.JOURNAL, []);
      renderJournal();
    }
  });

  // 📈 스캐너 사후 성적표 & 종목코드 1초 복사
  function recordScanPicks(mode, items) {
    if (!Array.isArray(items) || !items.length) return;
    const d = new Date();
    const today = `${d.getMonth() + 1}/${d.getDate()}`;
    const top = items.slice(0, 5);
    for (const x of top) {
      const code = (x.meta && x.meta.code) || x.code;
      const name = (x.meta && x.meta.name) || x.name;
      const price = Math.round(((x.meta && x.meta.closePrice) || x.closePrice || 0));
      if (!code || !price) continue;
      if (state.pickLog.some((p) => p.date === today && p.mode === mode && p.code === code)) continue;
      state.pickLog.unshift({ date: today, mode, code, name, entryPrice: price, curPrice: price, retPct: 0 });
    }
    state.pickLog = state.pickLog.slice(0, 80);
    lsSave(LS_KEYS.PICK_LOG, state.pickLog);
    renderPickLog();
  }

  function renderPickLog() {
    const box = document.getElementById("pickLogContainer");
    if (!box) return;
    const list = state.pickLog || [];
    if (!list.length) {
      box.innerHTML = `<div class="empty-box" style="padding:14px 10px;">유니버스 스캔 실행 시 상위 포착 종목이 자동 기록되어 사후 수익률을 추적합니다.</div>`;
      return;
    }
    const modeNames = { SWING: "코어스윙", CLOSING: "종가모멘텀", WHALE: "스마트머니", DOUBLE_BOTTOM: "이중바닥" };
    const byMode = {};
    for (const p of list) {
      if (!byMode[p.mode]) byMode[p.mode] = { cnt: 0, wins: 0, sumRet: 0 };
      byMode[p.mode].cnt++;
      if ((p.retPct || 0) > 0) byMode[p.mode].wins++;
      byMode[p.mode].sumRet += (p.retPct || 0);
    }
    const sumHtml = `<div class="sc-meta" style="margin-bottom:6px;">` + Object.entries(byMode).map(([k, s]) => {
      const wr = Math.round((s.wins / s.cnt) * 100);
      const ar = (s.sumRet / s.cnt).toFixed(1);
      const cls = Number(ar) >= 0 ? "up" : "down";
      return `<span class="tag">${modeNames[k] || k} ${s.cnt}건 · 승률 ${wr}% · <b class="${cls}">${Number(ar) >= 0 ? "+" : ""}${ar}%</b></span>`;
    }).join("") + `</div>`;
    const rowsHtml = `<table class="sup-tbl"><thead><tr><th>일자/모드</th><th>종목</th><th>기록가</th><th>수익률</th></tr></thead><tbody>` +
      list.slice(0, 12).map((p) => {
        const cls = (p.retPct || 0) > 0 ? "up" : (p.retPct || 0) < 0 ? "down" : "";
        return `<tr><td>${p.date} ${modeNames[p.mode] || p.mode}</td><td style="font-weight:700;">${p.name}</td><td>${Math.round(p.entryPrice).toLocaleString()}</td><td class="${cls}"><b>${(p.retPct || 0) >= 0 ? "+" : ""}${(p.retPct || 0).toFixed(1)}%</b></td></tr>`;
      }).join("") + `</tbody></table>`;
    box.innerHTML = sumHtml + rowsHtml;
  }

  async function refreshPickLogPrices() {
    const btn = document.getElementById("btnRefreshPickLog");
    if (!state.pickLog.length) {
      alert("채점할 스캐너 사후 성적표 기록이 없습니다.");
      return;
    }
    if (btn) { btn.disabled = true; btn.textContent = "채점중..."; }
    try {
      const codes = [...new Set(state.pickLog.slice(0, 30).map((p) => p.code))];
      const priceMap = new Map();
      await window.SwingEngine.runPool(codes, 6, async (c) => {
        const m = await window.SwingEngine.fetchBasicMeta(c);
        if (m && m.closePrice > 0) priceMap.set(c, m.closePrice);
        return null;
      });
      state.pickLog.forEach((p) => {
        const cur = priceMap.get(p.code);
        if (cur && p.entryPrice > 0) {
          p.curPrice = cur;
          p.retPct = Math.round(((cur / p.entryPrice) - 1) * 1000) / 10;
        }
      });
      lsSave(LS_KEYS.PICK_LOG, state.pickLog);
      renderPickLog();
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "성과 갱신"; }
    }
  }

  if (document.getElementById("btnRefreshPickLog")) {
    document.getElementById("btnRefreshPickLog").addEventListener("click", refreshPickLogPrices);
  }
  if (document.getElementById("btnClearPickLog")) {
    document.getElementById("btnClearPickLog").addEventListener("click", () => {
      if (!state.pickLog.length) {
        alert("초기화할 스캐너 기록이 없습니다.");
        return;
      }
      if (confirm("스캐너 사후 성적표 기록을 초기화할까요?")) {
        state.pickLog = [];
        lsSave(LS_KEYS.PICK_LOG, []);
        renderPickLog();
      }
    });
  }
  if (document.getElementById("btnCopyCode")) {
    document.getElementById("btnCopyCode").addEventListener("click", () => {
      if (!state.selected || !state.selected.meta) {
        alert("먼저 종목을 선택해 주세요.");
        return;
      }
      const code = state.selected.meta.code;
      const name = state.selected.meta.name;
      safeCopyText("종목코드", code, `${name} (${code}) 종목코드가 복사되었습니다. 증권사 앱에 붙여넣기하세요.`);
    });
  }

  // 🔔 네이티브 상단 푸시 · 진동 실시간 타점 알리미
  function dispatchNativePushAlert(title, message) {
    state._notifSeq = (state._notifSeq || 2000) + 1;
    if (window.AndroidBridge && typeof window.AndroidBridge.sendNotification === "function") {
      window.AndroidBridge.sendNotification(state._notifSeq, title, message);
      return;
    }
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      try { navigator.vibrate([240, 110, 240]); } catch (_) {}
    }
    if (typeof Notification !== "undefined") {
      if (Notification.permission === "granted") {
        try { new Notification(title, { body: message }); return; } catch (_) {}
      } else if (Notification.permission !== "denied") {
        Notification.requestPermission().then((perm) => {
          if (perm === "granted") { try { new Notification(title, { body: message }); } catch (_) {} }
        });
      }
    }
    if (window.AndroidBridge && window.AndroidBridge.showToast) {
      window.AndroidBridge.showToast(`${title} — ${message}`);
    }
  }

  function checkAndFirePriceAlerts(prevPricesMap) {
    const d = new Date();
    const todayKey = `${d.getMonth() + 1}/${d.getDate()}`;
    let fired = 0;
    const fireOnce = (code, kind, title, msg) => {
      const k = `${todayKey}_${code}_${kind}`;
      if (state.firedAlerts.has(k)) return;
      state.firedAlerts.add(k);
      dispatchNativePushAlert(title, msg);
      fired++;
    };

    for (const h of (state.holdings || [])) {
      const cur = h.curPrice || 0;
      if (cur <= 0) continue;
      if (h.stopLoss > 0 && cur <= h.stopLoss) {
        fireOnce(h.code, "HOLD_STOP", `[손절선 이탈] ${h.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (설정 손절선 ${Math.round(h.stopLoss).toLocaleString()}원 이탈 — 리스크 점검)`);
      } else if (h.target2 > 0 && cur >= h.target2) {
        fireOnce(h.code, "HOLD_T2", `[2차 목표 도달] ${h.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (2차 목표 ${Math.round(h.target2).toLocaleString()}원 도달)`);
      } else if (h.target1 > 0 && cur >= h.target1) {
        fireOnce(h.code, "HOLD_T1", `[1차 목표 도달] ${h.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (1차 목표 ${Math.round(h.target1).toLocaleString()}원 도달 — 분할 익절 검토)`);
      }
    }

    for (const w of (state.watchlist || [])) {
      const cur = w.lastPrice || 0;
      if (cur <= 0) continue;
      const prevP = prevPricesMap ? (prevPricesMap.get(w.code) || 0) : 0;
      if (w.alertPrice > 0 && cur >= w.alertPrice) {
        fireOnce(w.code, `WATCH_ALERT_${w.alertPrice}`, `[감시가 돌파] ${w.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (감시가 ${Math.round(w.alertPrice).toLocaleString()}원 도달)`);
      } else if (!w.alertPrice && w.breakoutTrigger > 0 && cur >= w.breakoutTrigger && (!prevP || prevP < w.breakoutTrigger)) {
        fireOnce(w.code, `WATCH_TRIG_${w.breakoutTrigger}`, `[돌파 타점 도달] ${w.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (돌파 확인가 ${Math.round(w.breakoutTrigger).toLocaleString()}원 돌파 — 거래량 확인)`);
      }
      if (w.limitLow > 0 && w.limitHigh > 0 && cur >= w.limitLow * 0.995 && cur <= w.limitHigh * 1.005) {
        fireOnce(w.code, `WATCH_LIMIT_${w.limitHigh}`, `[눌림 지정가 진입] ${w.name}`, `현재가 ${Math.round(cur).toLocaleString()}원 (최적 눌림 밴드 ${Math.round(w.limitLow).toLocaleString()}~${Math.round(w.limitHigh).toLocaleString()}원 진입)`);
      }
    }
    return fired;
  }

  function updateAlertMonitorUI(statusNote) {
    const badge = document.getElementById("alertMonitorBadge");
    const btn = document.getElementById("btnToggleAlertMonitor");
    const st = document.getElementById("alertMonitorStatus");
    const on = !!(state.prefs && state.prefs.alertMonitorOn);
    const sec = (state.prefs && state.prefs.alertIntervalSec) || 60;
    if (badge) {
      badge.textContent = on ? `감시 활성 (${Math.round(sec / 60)}분)` : "대기";
      badge.className = on ? "tag tag-sup" : "tag";
    }
    if (btn) {
      btn.textContent = on ? "감시 중지" : "감시 시작";
      btn.classList.toggle("btn-danger", on);
      btn.classList.toggle("btn-primary", !on);
    }
    if (st && statusNote) st.innerHTML = statusNote;
  }

  function setAlertMonitorActive(on, runImmediate = true) {
    if (state.alertTimerId) {
      clearInterval(state.alertTimerId);
      state.alertTimerId = null;
    }
    state.prefs.alertMonitorOn = !!on;
    savePrefs();
    if (on) {
      if (window.AndroidBridge && typeof window.AndroidBridge.requestNotifyPermission === "function") {
        window.AndroidBridge.requestNotifyPermission();
      } else if (typeof Notification !== "undefined" && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
      const sec = Math.max(30, Number(state.prefs.alertIntervalSec) || 60);
      const totCnt = (state.holdings.length || 0) + (state.watchlist.length || 0);
      updateAlertMonitorUI(`실시간 감시 가동 중 (${Math.round(sec / 60)}분 주기 · 모니터링 대상 <b>${totCnt}종목</b>)`);
      if (runImmediate && totCnt > 0) refreshHoldingsPrices(true);
      state.alertTimerId = setInterval(() => {
        if ((state.holdings.length || 0) + (state.watchlist.length || 0) > 0) {
          refreshHoldingsPrices(true);
        }
      }, sec * 1000);
    } else {
      updateAlertMonitorUI("관심종목(지정가 밴드 · 돌파 타점) 및 보유종목(손절선 · 목표가) 도달 시 네이티브 상단 알림과 진동으로 즉시 통지합니다.");
    }
  }

  function initAlertMonitor() {
    if (document.getElementById("btnToggleAlertMonitor")) {
      document.getElementById("btnToggleAlertMonitor").addEventListener("click", () => {
        setAlertMonitorActive(!state.prefs.alertMonitorOn, true);
      });
    }
    if (document.getElementById("selAlertInterval")) {
      document.getElementById("selAlertInterval").addEventListener("change", () => {
        savePrefs();
        if (state.prefs.alertMonitorOn) setAlertMonitorActive(true, false);
      });
    }
    if (document.getElementById("btnTestPushAlert")) {
      document.getElementById("btnTestPushAlert").addEventListener("click", () => {
        if (window.AndroidBridge && typeof window.AndroidBridge.requestNotifyPermission === "function") {
          window.AndroidBridge.requestNotifyPermission();
        }
        dispatchNativePushAlert("LDH투자 실시간 타점 · 리스크 알림", "네이티브 상단 푸시 알림 및 진동 모듈이 정상 작동 중입니다.");
        updateAlertMonitorUI("테스트 푸시 알림 및 진동을 발송했습니다. 기기 상단 알림창을 확인해 주세요.");
      });
    }
    if (state.prefs && state.prefs.alertMonitorOn) {
      setAlertMonitorActive(true, false);
    } else {
      updateAlertMonitorUI();
    }
  }

  async function refreshHoldingsPrices(silent = false) {
    const btn = document.getElementById("btnRefreshHoldings");
    if (btn && !silent) { btn.disabled = true; btn.textContent = "갱신중..."; }
    try {
      const prevPricesMap = new Map();
      state.holdings.forEach((h) => prevPricesMap.set(h.code, h.curPrice || 0));
      state.watchlist.forEach((w) => { if (!prevPricesMap.has(w.code)) prevPricesMap.set(w.code, w.lastPrice || 0); });

      const codes = [...new Set([...state.holdings.map((h) => h.code), ...state.watchlist.map((w) => w.code)])];
      await window.SwingEngine.runPool(codes, 6, async (c) => {
        const m = await window.SwingEngine.fetchBasicMeta(c);
        if (!m) return null;
        const useNxt = m.nxt && m.nxt.isActiveExtended;
        const effPrice = useNxt ? m.nxt.price : m.closePrice;
        const effChg = useNxt ? m.nxt.changeRate : m.changeRate;
        const sess = useNxt ? m.nxt.sessionLabel : "";
        state.holdings.forEach((h) => {
          if (h.code === c) { h.curPrice = effPrice; if (sess) h.nxtSession = sess; else delete h.nxtSession; }
        });
        state.watchlist.forEach((w) => {
          if (w.code === c) { w.lastPrice = effPrice; w.changeRate = effChg; if (sess) w.nxtSession = sess; else delete w.nxtSession; }
        });
        return m;
      });
      state.lastWatchSyncMs = Date.now();
      lsSave(LS_KEYS.HOLD, state.holdings);
      lsSave(LS_KEYS.WATCH, state.watchlist);
      renderWatchAndHoldings();

      if (state.prefs && state.prefs.alertMonitorOn) {
        const fired = checkAndFirePriceAlerts(prevPricesMap);
        const nowStr = new Date().toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        updateAlertMonitorUI(`실시간 감시 활성 · 최근 점검 <b>${nowStr}</b> (대상 ${codes.length}종목${fired > 0 ? ` · <b style="color:var(--krx-up);">알림 ${fired}건 통지</b>` : " · 특이 도달 없음"})`);
      }
    } finally {
      if (btn && !silent) { btn.disabled = false; btn.textContent = "시세 갱신"; }
    }
  }

  // 🩹 손실 계좌 회복 · 물타기 진단기
  // ==================================================================
  // [SECTION 5] 손실 계좌 회복 진단기 · 증권사 스크린샷 한국어 OCR 판독기
  // ==================================================================
  function syncRecoveryHoldings() {
    const sel = document.getElementById("selRecHolding");
    const badge = document.getElementById("recLossBadge");
    if (!sel) return;
    const losing = (state.holdings || []).filter((h) => {
      const cur = h.curPrice || h.buyPrice;
      return h.buyPrice > 0 && cur < h.buyPrice;
    });
    if (badge) {
      if (losing.length) {
        badge.style.display = "inline-block";
        badge.textContent = `손실 ${losing.length}종목`;
      } else {
        badge.style.display = "none";
      }
    }
    const prevVal = sel.value;
    sel.innerHTML = `<option value="">직접 입력</option>` +
      (state.holdings || []).map((h) => {
        const cur = h.curPrice || h.buyPrice;
        const ret = h.buyPrice > 0 ? ((cur / h.buyPrice) - 1) * 100 : 0;
        return `<option value="${h.code}">${h.name} (${ret >= 0 ? "+" : ""}${ret.toFixed(1)}%)</option>`;
      }).join("");
    if (prevVal && [...sel.options].some((o) => o.value === prevVal)) sel.value = prevVal;
  }

  function runRecoveryDiagnosis() {
    const box = document.getElementById("recoveryResult");
    if (!box) return;
    const avg = Number(document.getElementById("inpRecAvg").value) || 0;
    const qty = Number(document.getElementById("inpRecQty").value) || 0;
    const cur = Number(document.getElementById("inpRecCur").value) || 0;
    const addMan = Math.max(0, Number(document.getElementById("inpRecAddMan").value) || 0);
    const addAmt = addMan * 10000;

    if (avg <= 0 || qty <= 0 || cur <= 0) {
      box.innerHTML = `<div class="empty-box" style="padding:10px; font-size:11.5px;">평단가 · 수량 · 현재가를 입력해 주세요.</div>`;
      return;
    }
    const investAmt = avg * qty;
    const evalAmt = cur * qty;
    const pnl = evalAmt - investAmt;
    const lossPct = ((cur / avg) - 1) * 100;
    const needBounce = cur < avg ? ((avg / cur) - 1) * 100 : 0;

    if (lossPct >= 0) {
      box.innerHTML = `<div class="panel-ok" style="font-size:12px; font-weight:700;">현재 평가수익 구간(<b>+${lossPct.toFixed(2)}%</b>, +${Math.round(pnl / 10000).toLocaleString()}만원)입니다. 추가 평단 조정 대신 방어선 상향 및 분할 차익실현 전략이 유효합니다.</div>`;
      return;
    }

    const addQty = addAmt > 0 ? Math.floor(addAmt / cur) : 0;
    const realAddAmt = addQty * cur;
    const newQty = qty + addQty;
    const newInvest = investAmt + realAddAmt;
    const newAvg = newQty > 0 ? Math.round(newInvest / newQty) : avg;
    const newNeedBounce = newAvg > cur ? ((newAvg / cur) - 1) * 100 : 0;
    const savedBounce = Math.max(0, needBounce - newNeedBounce);
    // 추가 투입 후 -10% 더 하락 시 추가 리스크 경고
    const drop10Pnl = (cur * 0.9 * newQty) - newInvest;
    // 교체매매 비교: 손절 확정 후 건당 +7% 복리로 원금 회복까지 필요한 횟수
    const tradesForRec7 = Math.ceil(Math.log(investAmt / Math.max(1, evalAmt)) / Math.log(1.07));
    const tradesForRec5 = Math.ceil(Math.log(investAmt / Math.max(1, evalAmt)) / Math.log(1.05));

    let panelCls = "panel-warn", verdictClr = "var(--sem-warn)", verdictTitle = "조건부 분할 비중조정 검토";
    let verdictBody = `평가손실(${lossPct.toFixed(1)}%) 중간 구간입니다. 차트상 <b>20일선 안착 및 거래량 동반 양봉 반등</b>이 확인된 이후에만 1회 분할 대응을 권장합니다.`;
    if (lossPct <= -25) {
      panelCls = "panel-bull"; verdictClr = "var(--krx-up)";
      verdictTitle = "하락 추세 추가매수 제한 (비중 축소 · 리밸런싱 우선)";
      verdictBody = `손실폭이 <b>${lossPct.toFixed(1)}%</b>에 달해 원금 회복까지 <b>+${needBounce.toFixed(1)}%</b> 상승이 요구됩니다. 추세 회복 전 성급한 비중 확대는 자금 효율을 저하시킵니다.`;
    } else if (lossPct >= -10) {
      panelCls = "panel-ok"; verdictClr = "var(--sem-ok)";
      verdictTitle = "단기 회복 가능 구간 (핵심 지지선 방어 중심)";
      verdictBody = `손실폭이 제한적이어서 <b>+${needBounce.toFixed(1)}%</b> 반등 시 원금이 회복됩니다. 무리한 평단 조정보다 설정 손절선을 준수하며 기술적 반등을 확인하세요.`;
    }

    const selCode = (document.getElementById("selRecHolding") && document.getElementById("selRecHolding").value) || "";
    const goChartBtn = selCode ? `<button class="btn btn-sm btn-full" id="btnRecGoChart" style="margin-top:8px;">종목 차트 · 5대 추가매수 심사 기준 확인 ▸</button>` : "";

    box.innerHTML = `
      <div class="${panelCls}" style="margin-bottom:8px;">
        <div style="font-size:12.5px; font-weight:800; color:${verdictClr}; margin-bottom:3px;">${verdictTitle}</div>
        <div style="font-size:11.5px; color:var(--text-secondary); line-height:1.5;">${verdictBody}</div>
      </div>
      <div class="bt-grid" style="margin-bottom:8px;">
        <div class="bt-box"><div class="lbl">현재 손실률</div><div class="val down">${lossPct.toFixed(1)}%</div></div>
        <div class="bt-box"><div class="lbl">평가 손실</div><div class="val down" style="font-size:11px;">${Math.round(pnl / 10000).toLocaleString()}만</div></div>
        <div class="bt-box"><div class="lbl">회복 필요반등</div><div class="val" style="color:var(--sem-warn);">+${needBounce.toFixed(1)}%</div></div>
        <div class="bt-box"><div class="lbl">조정 평단가</div><div class="val" style="font-size:11px;">${newAvg.toLocaleString()}</div></div>
      </div>
      <div class="panel-subtle" style="font-size:11.5px; color:var(--text-secondary); line-height:1.62;">
        <b style="color:var(--text-primary);">1. 평단 조정 시뮬레이션 (+${addQty.toLocaleString()}주 / ${Math.round(realAddAmt / 10000).toLocaleString()}만원)</b><br>
        • 평균단가: ${Math.round(avg).toLocaleString()}원 → <b>${newAvg.toLocaleString()}원</b> (회복 필요 상승률 +${needBounce.toFixed(1)}% → <b>+${newNeedBounce.toFixed(1)}%</b>, ${savedBounce.toFixed(1)}%p 단축)<br>
        • <span style="color:var(--krx-up); font-weight:700;">리스크 점검: 추가 편입 후 -10% 하락 시 총 평가손실 ${Math.round(drop10Pnl / 10000).toLocaleString()}만원</span><br>
        <b style="color:var(--text-primary);">2. 리밸런싱 복리 회전 비교 (교체 운용 시)</b><br>
        • 건당 <b>+5%</b> 복리 시 <b>${tradesForRec5}회</b> · 건당 <b>+7%</b> 복리 시 <b>${tradesForRec7}회</b> 회전으로 원금 회복 가능<br>
        <b style="color:var(--text-primary);">3. 포트폴리오 리스크 제어 3원칙</b><br>
        • ① 기술적 반등 시 평균단가 고집보다 <b>20일·60일선 저항 구간에서 분할 축소</b><br>
        • ② 회수 자본은 <b>승률 70%+ / 10MA 추세</b> 정량 우위 종목으로 리밸런싱<br>
        • ③ 하락 구간 추가 편입은 <b>최대 1회(기존 원금의 30% 이내)</b>로 엄격히 제한
      </div>
      ${goChartBtn}
    `;
    const gcBtn = document.getElementById("btnRecGoChart");
    if (gcBtn && selCode) {
      gcBtn.addEventListener("click", () => openStockByCode(selCode));
    }
  }

  if (document.getElementById("btnToggleRecovery")) {
    document.getElementById("btnToggleRecovery").addEventListener("click", (e) => {
      const body = document.getElementById("recoveryBody");
      if (!body) return;
      const open = body.style.display !== "none";
      body.style.display = open ? "none" : "block";
      e.target.textContent = open ? "열기 ▾" : "접기 ▴";
    });
  }
  if (document.getElementById("selRecHolding")) {
    document.getElementById("selRecHolding").addEventListener("change", (e) => {
      const h = (state.holdings || []).find((x) => x.code === e.target.value);
      if (!h) return;
      document.getElementById("inpRecAvg").value = Math.round(h.buyPrice);
      document.getElementById("inpRecQty").value = Math.round(h.qty);
      document.getElementById("inpRecCur").value = Math.round(h.curPrice || h.buyPrice);
      runRecoveryDiagnosis();
    });
  }
  if (document.getElementById("btnCalcRecovery")) {
    document.getElementById("btnCalcRecovery").addEventListener("click", runRecoveryDiagnosis);
  }

  // 📷 앱 내 증권사 스크린샷 자동 인식 (Tesseract.js 한국어+영어 OCR 지연 로딩)
  let _tesseractPromise = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (_tesseractPromise) return _tesseractPromise;
    _tesseractPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js";
      s.onload = () => resolve(window.Tesseract);
      s.onerror = () => { _tesseractPromise = null; reject(new Error("OCR 엔진 로드 실패 (인터넷 연결을 확인하세요)")); };
      document.head.appendChild(s);
    });
    return _tesseractPromise;
  }

  function parseBrokerOcrText(rawText) {
    const clean = String(rawText || "").replace(/\u00a0/g, " ");
    const toNum = (s) => {
      const v = Number(String(s || "").replace(/[^\d]/g, ""));
      return isFinite(v) && v > 0 ? v : 0;
    };

    const pickByLabel = (re) => {
      const m = clean.match(re);
      return m ? toNum(m[1]) : 0;
    };

    const avg = pickByLabel(/(?:평단가|평균단가|매입단가|매수가|매입가)[^\d]{0,12}([\d,]{3,})/);
    const cur = pickByLabel(/(?:현재가|종가|평가단가|시장가)[^\d]{0,12}([\d,]{3,})/);
    const qty = pickByLabel(/(?:보유수량|수량|잔고|가능수량)[^\d]{0,10}([\d,]{1,})/);

    // 6자리 종목코드 탐지 (숫자 6자리 우선 · 중복 전부 수집)
    const codeMatches = [...clean.matchAll(/(?:^|\D)(\d{6})(?:\D|$)/g)].map((m) => m[1]);
    const codes = [...new Set(codeMatches)].slice(0, 6);

    // 중복 숫자 후보 추출 (가격 후보 vs 수량 후보)
    const allRawNums = (clean.match(/\d{1,3}(?:,\d{3})+|\d{3,7}/g) || [])
      .map((s) => toNum(s))
      .filter((n) => n > 0 && n < 50000000);
    const uniqPrices = [...new Set(allRawNums.filter((n) => n >= 500 && n <= 5000000))].slice(0, 8);
    const uniqQtys = [...new Set(allRawNums.filter((n) => n >= 1 && n <= 100000))].slice(0, 6);

    // 한글 종목명 후보 추출 (흔한 UI 용어 제외)
    const stopWords = new Set(["평단가", "평균단가", "매입단가", "매수가", "매입가", "현재가", "평가금액", "평가손익", "수익률", "보유수량", "잔고", "매수", "매도", "코스피", "코스닥", "주문", "차트", "계좌", "수수료", "세금"]);
    const koTokens = (clean.match(/[가-힣]{2,10}/g) || []).filter((t) => !stopWords.has(t));

    return { avg, cur, qty, code: codes[0] || "", codes, uniqPrices, uniqQtys, koTokens: [...new Set(koTokens)].slice(0, 6) };
  }

  function renderOcrCandidatePicker(stockCands, parsed) {
    const picker = document.getElementById("recOcrPicker");
    if (!picker) return;
    const hasMulti = stockCands.length >= 2 || parsed.uniqPrices.length >= 2 || !stockCands.length;
    if (!hasMulti) { picker.style.display = "none"; return; }

    const stockChips = stockCands.length
      ? stockCands.map((s) => `<button class="btn btn-sm" data-ocrstock="${s.code}" style="padding:3px 7px; font-size:10.5px;">${s.name}(${s.code})</button>`).join("")
      : `<span style="font-size:11px; color:var(--text-muted);">자동 매칭된 종목이 없습니다. 아래에서 직접 입력해 주세요.</span>`;

    const avgChips = parsed.uniqPrices.map((p) =>
      `<button class="btn btn-sm" data-ocravg="${p}" style="padding:2px 6px; font-size:10.5px;">${p.toLocaleString()}원</button>`
    ).join("");

    const qtyChips = parsed.uniqQtys.map((q) =>
      `<button class="btn btn-sm" data-ocrqty="${q}" style="padding:2px 6px; font-size:10.5px;">${q.toLocaleString()}주</button>`
    ).join("");

    picker.style.display = "block";
    picker.innerHTML = `
      <div class="row" style="justify-content:space-between; margin-bottom:6px;">
        <b style="font-size:11.5px; color:var(--text-primary);">판독 후보 항목 확인 · 직접 지정</b>
        <button class="btn btn-sm" id="btnCloseOcrPicker" style="padding:1px 7px; font-size:10px;">완료</button>
      </div>
      <div style="font-size:10.5px; font-weight:700; color:var(--text-muted); margin-bottom:3px;">1) 종목 선택 (또는 직접 입력)</div>
      <div class="row" style="flex-wrap:wrap; gap:4px; margin-bottom:5px;">${stockChips}</div>
      <div class="row" style="gap:5px; margin-bottom:7px;">
        <input type="text" id="inpOcrManualStock" placeholder="종목명 또는 6자리 코드 입력" style="flex:1; padding:5px 8px; font-size:11.5px;" />
        <button class="btn btn-sm btn-primary" id="btnOcrManualFind" style="white-space:nowrap;">조회</button>
      </div>
      ${avgChips ? `<div style="font-size:10.5px; font-weight:700; color:var(--text-muted); margin-bottom:3px;">2) 평균단가 후보</div><div class="row" style="flex-wrap:wrap; gap:4px; margin-bottom:6px;">${avgChips}</div>` : ""}
      ${qtyChips ? `<div style="font-size:10.5px; font-weight:700; color:var(--text-muted); margin-bottom:3px;">3) 보유수량 후보</div><div class="row" style="flex-wrap:wrap; gap:4px;">${qtyChips}</div>` : ""}
    `;

    const applyMatchedStock = async (code) => {
      const m = await window.SwingEngine.fetchBasicMeta(code);
      if (!m) return false;
      document.getElementById("inpRecCur").value = Math.round(m.closePrice || 0);
      const sel = document.getElementById("selRecHolding");
      if (sel && ![...sel.options].some((o) => o.value === m.code)) {
        sel.add(new Option(`[인식] ${m.name} (${m.code})`, m.code));
      }
      if (sel) sel.value = m.code;
      const ocrStatus = document.getElementById("recOcrStatus");
      if (ocrStatus) ocrStatus.innerHTML = `종목 선택 완료: <b>${m.name} (${m.code})</b> · 현재가 ${Math.round(m.closePrice).toLocaleString()}원 반영`;
      runRecoveryDiagnosis();
      return true;
    };

    picker.querySelectorAll("[data-ocrstock]").forEach((btn) => {
      btn.addEventListener("click", () => applyMatchedStock(btn.dataset.ocrstock));
    });
    picker.querySelectorAll("[data-ocravg]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("inpRecAvg").value = Number(btn.dataset.ocravg);
        runRecoveryDiagnosis();
      });
    });
    picker.querySelectorAll("[data-ocrqty]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.getElementById("inpRecQty").value = Number(btn.dataset.ocrqty);
        runRecoveryDiagnosis();
      });
    });
    const mfBtn = document.getElementById("btnOcrManualFind");
    if (mfBtn) {
      mfBtn.addEventListener("click", async () => {
        const q = (document.getElementById("inpOcrManualStock").value || "").trim();
        if (!q) return;
        mfBtn.disabled = true; mfBtn.textContent = "조회중";
        try {
          const found = await window.SwingEngine.searchSingleStock(q);
          if (found) await applyMatchedStock(found.code);
          else alert(`'${q}' 종목을 찾지 못했습니다.`);
        } finally {
          mfBtn.disabled = false; mfBtn.textContent = "조회";
        }
      });
    }
    const closeBtn = document.getElementById("btnCloseOcrPicker");
    if (closeBtn) closeBtn.addEventListener("click", () => { picker.style.display = "none"; });
  }

  // 📷 다종목 잔고 스크린샷 일괄 테이블 파서 & 일괄 보유 등록기
  async function parseMultiHoldingsFromOcr(rawText) {
    const lines = String(rawText || "").replace(/\u00a0/g, " ").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const stopSet = new Set([
      "평단가", "평균단가", "매입단가", "매수가", "매입가", "현재가", "평가금액", "매입금액",
      "평가손익", "수익률", "보유수량", "가능수량", "주문가능", "잔고", "매수", "매도", "코스피",
      "코스닥", "주문", "차트", "계좌", "수수료", "세금", "총평가", "추정자산", "예수금",
      "국내주식", "해외주식", "보유종목", "현금", "신용", "유통", "손익", "단가", "수량", "정렬"
    ]);
    const toInt = (s) => {
      const v = Number(String(s || "").replace(/[^\d]/g, ""));
      return isFinite(v) && v > 0 ? v : 0;
    };

    const rowBlocks = [];
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      const codeM = ln.match(/(?:^|\D)(\d{6})(?:\D|$)/);
      const koTokens = (ln.match(/[가-힣]{2,12}/g) || []).filter((t) => !stopSet.has(t) && !/(?:단가|금액|손익|수익률|수량|예수금|자산|계좌)$/.test(t));
      if (!codeM && !koTokens.length) continue;
      // 인접 1~2줄의 숫자 정보까지 하나의 블록으로 결합 (다음 종목 줄이 나오기 전까지)
      let blockTxt = ln;
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + 2); j++) {
        const nxt = lines[j];
        const nxtKo = (nxt.match(/[가-힣]{2,12}/g) || []).filter((t) => !stopSet.has(t) && !/(?:단가|금액|손익|수익률|수량|원|주)$/.test(t));
        const nxtCode = nxt.match(/(?:^|\D)(\d{6})(?:\D|$)/);
        if (nxtCode || nxtKo.length >= 1) break;
        blockTxt += " " + nxt;
      }
      rowBlocks.push({ code: codeM ? codeM[1] : "", token: koTokens[0] || "", blockTxt });
    }

    const resolved = [];
    const seenCodes = new Set();
    for (const rb of rowBlocks.slice(0, 15)) {
      let meta = null;
      try {
        if (rb.code) meta = await window.SwingEngine.fetchBasicMeta(rb.code);
        if (!meta && rb.token) {
          const ac = await window.SwingEngine.searchAutocomplete(rb.token, 2);
          if (ac && ac.length) {
            const top = ac[0];
            // 종목명 유사성 검증 (완전 무관한 단어 오인식 방지)
            const aClean = top.name.replace(/\s+/g, "");
            if (aClean.includes(rb.token) || rb.token.includes(aClean) || rb.token.length >= 3) {
              meta = await window.SwingEngine.fetchBasicMeta(top.code);
            }
          }
        }
      } catch (_) {}
      if (!meta || seenCodes.has(meta.code)) continue;
      seenCodes.add(meta.code);

      // 블록 내 수량(N주) 및 매입단가 추출
      const cleanBlk = rb.blockTxt.replace(/[+-]?\d+\.\d+\s*%/g, " "); // 수익률 소수 제거
      let qty = 0;
      const qtyM = cleanBlk.match(/([\d,]{1,7})\s*주/);
      if (qtyM) qty = toInt(qtyM[1]);

      const nums = (cleanBlk.match(/\d{1,3}(?:,\d{3})+|\d{2,8}/g) || [])
        .map((s) => toInt(s))
        .filter((v) => v > 0 && String(v) !== meta.code);

      if (!qty) {
        const smalls = nums.filter((v) => v >= 1 && v < Math.max(500, (meta.closePrice || 1000) * 0.35) && v <= 50000);
        if (smalls.length) qty = smalls[0];
      }
      if (!qty) qty = 1;

      const curP = Math.round(meta.closePrice || 0);
      // 현재가 대비 0.25배 ~ 4.0배 범위 내 단가 후보 중 총평가금(price*qty)을 제외한 값을 평단가로 추정
      const priceCands = nums.filter((v) => {
        if (v === qty) return false;
        if (qty >= 2 && curP > 0 && Math.abs(v - curP * qty) / (curP * qty) < 0.45) return false;
        return curP > 0 ? (v >= curP * 0.22 && v <= curP * 4.5) : (v >= 500 && v <= 3000000);
      });
      // 현재가와 정확히 같은 값 외에 매입단가가 있으면 우선 선택
      const nonCur = priceCands.filter((v) => curP <= 0 || Math.abs(v - curP) >= Math.max(5, curP * 0.003));
      const estAvg = nonCur.length ? nonCur[0] : (priceCands[0] || curP);

      resolved.push({
        code: meta.code,
        name: meta.name,
        market: meta.market || "KOSPI",
        curPrice: curP,
        buyPrice: Math.round(estAvg || curP),
        qty: Math.max(1, Math.round(qty))
      });
    }
    return resolved;
  }

  function renderOcrBatchBox(batchItems) {
    const box = document.getElementById("recOcrBatchBox");
    if (!box) return;
    if (!Array.isArray(batchItems) || !batchItems.length) {
      box.style.display = "none";
      return;
    }
    let rowsState = batchItems.map((it) => ({ ...it, checked: true }));

    const drawBatch = () => {
      box.style.display = "block";
      box.innerHTML = `
        <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:6px;">
          <b style="font-size:12px; color:var(--text-primary);">다종목 잔고 일괄 판독 (${rowsState.length}종목) — 단가·수량 검수</b>
          <button class="btn btn-sm" id="btnCloseBatchOcr" style="padding:1px 7px; font-size:10px;">닫기</button>
        </div>
        <div style="overflow-x:auto; margin-bottom:7px;">
          <table class="sup-tbl" style="font-size:11px;">
            <thead><tr><th>선택</th><th>종목(현재가)</th><th>평균단가(원)</th><th>수량(주)</th></tr></thead>
            <tbody>
              ${rowsState.map((r, idx) => `
                <tr>
                  <td><input type="checkbox" data-bchk="${idx}" ${r.checked ? "checked" : ""} /></td>
                  <td style="text-align:left; font-weight:700;">${r.name}<br><span style="font-size:9.5px; color:var(--text-muted);">${r.code} · ${r.curPrice.toLocaleString()}원</span></td>
                  <td><input type="number" data-bavg="${idx}" value="${r.buyPrice}" style="width:82px; padding:3px 5px; font-size:11px;" /></td>
                  <td><input type="number" data-bqty="${idx}" value="${r.qty}" min="1" style="width:56px; padding:3px 5px; font-size:11px;" /></td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        <div class="row" style="gap:5px; margin-bottom:7px;">
          <input type="text" id="inpBatchAddQuery" placeholder="누락 종목명/코드 직접 추가" style="flex:1; padding:5px 7px; font-size:11px;" />
          <button class="btn btn-sm" id="btnBatchAddRow" style="white-space:nowrap;">＋ 종목 추가</button>
        </div>
        <div class="row" style="gap:5px; flex-wrap:wrap;">
          <button class="btn btn-primary" id="btnBatchSaveHoldings" style="flex:1; font-size:11.5px; padding:8px 10px;">선택 포지션 일괄 등록</button>
          <button class="btn btn-accent" id="btnBatchSaveAndDiagnose" style="flex:1; font-size:11.5px; padding:8px 10px;">일괄 등록 + 포트폴리오 진단</button>
        </div>
      `;

      const syncInputs = () => {
        box.querySelectorAll("[data-bchk]").forEach((el) => { rowsState[Number(el.dataset.bchk)].checked = el.checked; });
        box.querySelectorAll("[data-bavg]").forEach((el) => { rowsState[Number(el.dataset.bavg)].buyPrice = Math.max(1, Math.round(Number(el.value) || 0)); });
        box.querySelectorAll("[data-bqty]").forEach((el) => { rowsState[Number(el.dataset.bqty)].qty = Math.max(1, Math.round(Number(el.value) || 1)); });
      };

      document.getElementById("btnCloseBatchOcr").addEventListener("click", () => { box.style.display = "none"; });
      document.getElementById("btnBatchAddRow").addEventListener("click", async () => {
        syncInputs();
        const q = (document.getElementById("inpBatchAddQuery").value || "").trim();
        if (!q) return;
        const found = await window.SwingEngine.searchSingleStock(q);
        if (!found) { alert(`'${q}' 종목을 찾지 못했습니다.`); return; }
        const m = (await window.SwingEngine.fetchBasicMeta(found.code)) || found;
        if (!rowsState.some((x) => x.code === m.code)) {
          rowsState.push({ code: m.code, name: m.name, market: m.market || "KOSPI", curPrice: Math.round(m.closePrice || 0), buyPrice: Math.round(m.closePrice || 10000), qty: 1, checked: true });
        }
        drawBatch();
      });

      const commitBatch = async (runRestructureAfter) => {
        syncInputs();
        const chosen = rowsState.filter((r) => r.checked && r.buyPrice > 0 && r.qty > 0);
        if (!chosen.length) { alert("등록할 종목을 1개 이상 선택해 주세요."); return; }
        const saveBtn = document.getElementById("btnBatchSaveHoldings");
        if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "차트 맞춤 손절·목표 계산 중..."; }
        try {
          await window.SwingEngine.runPool(chosen, 6, async (item) => {
            let stopLoss = Math.round(item.curPrice * 0.94);
            let target1 = Math.round(Math.max(item.buyPrice * 1.05, item.curPrice * 1.12));
            let target2 = Math.round(Math.max(item.buyPrice * 1.10, item.curPrice * 1.20));
            let strategyType = "이미지등록";
            try {
              const rows = await window.SwingEngine.fetchOhlcv(item.code, 180);
              if (rows && rows.length >= 30) {
                const an = window.SwingEngine.analyzeStock({ code: item.code, name: item.name, market: item.market, closePrice: item.curPrice }, rows, 55);
                if (an && an.tradePlan) {
                  stopLoss = an.tradePlan.stopLoss;
                  target1 = Math.max(an.tradePlan.target1, Math.round(item.buyPrice * 1.03));
                  target2 = Math.max(an.tradePlan.target2, Math.round(item.buyPrice * 1.08));
                  strategyType = an.strategyType || "이미지등록";
                }
              }
            } catch (_) {}
            const rec = {
              code: item.code, name: item.name, market: item.market,
              strategyType, buyPrice: item.buyPrice, qty: item.qty,
              stopLoss, target1, target2, curPrice: item.curPrice || item.buyPrice
            };
            const exIdx = state.holdings.findIndex((h) => h.code === item.code);
            if (exIdx >= 0) state.holdings[exIdx] = rec;
            else state.holdings.push(rec);
            return rec;
          });
          lsSave(LS_KEYS.HOLD, state.holdings);
          renderWatchAndHoldings();
          applyFilters();
          box.style.display = "none";
          if (window.AndroidBridge && window.AndroidBridge.showToast) {
            window.AndroidBridge.showToast(`${chosen.length}종목 보유 목록에 일괄 등록 완료!`);
          }
          if (runRestructureAfter) {
            await runPortfolioRestructureDiagnosis();
          } else {
            const hCard = document.getElementById("holdingsContainer");
            if (hCard) hCard.scrollIntoView({ behavior: "smooth", block: "nearest" });
          }
        } finally {
          if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "선택 포지션 일괄 등록"; }
        }
      };

      document.getElementById("btnBatchSaveHoldings").addEventListener("click", () => commitBatch(false));
      document.getElementById("btnBatchSaveAndDiagnose").addEventListener("click", () => commitBatch(true));
    };

    drawBatch();
  }

  // 포트폴리오 전체 리밸런싱 · 복구 우선순위 리포트
  async function runPortfolioRestructureDiagnosis() {
    const outBox = document.getElementById("portfolioRestructureBox");
    const btn = document.getElementById("btnPortfolioRestructure");
    if (!outBox) return;
    if (!state.holdings || !state.holdings.length) {
      alert("등록된 보유 포지션이 없습니다. 먼저 [잔고 이미지 등록] 또는 종목 상세 [보유]로 종목을 추가해 주세요.");
      return;
    }
    outBox.style.display = "block";
    outBox.innerHTML = `<div class="panel-subtle" style="font-size:12px; font-weight:700; margin-bottom:8px;">보유 ${state.holdings.length}종목의 추세·수급·재무·매물벽을 정량 분석하여 리밸런싱 우선순위를 산출 중입니다...</div>`;
    if (btn) { btn.disabled = true; btn.textContent = "분석중..."; }

    try {
      const diagList = [];
      await window.SwingEngine.runPool(state.holdings, 6, async (h) => {
        const [meta, rows, sup, fnd] = await Promise.all([
          window.SwingEngine.fetchBasicMeta(h.code),
          window.SwingEngine.fetchOhlcv(h.code, 260),
          window.SwingEngine.fetchSupplyDemand(h.code),
          window.SwingEngine.fetchFundamentals(h.code)
        ]);
        const cur = (meta && meta.closePrice > 0) ? meta.closePrice : (h.curPrice || h.buyPrice);
        h.curPrice = cur;
        const invest = h.buyPrice * h.qty;
        const evalAmt = cur * h.qty;
        const pnl = evalAmt - invest;
        const retPct = h.buyPrice > 0 ? ((cur / h.buyPrice) - 1) * 100 : 0;

        let an = null, prob = null;
        if (rows && rows.length >= 30) {
          an = window.SwingEngine.analyzeStock(meta || { code: h.code, name: h.name, market: h.market || "KOSPI", closePrice: cur }, rows, 55, sup, fnd);
          prob = window.SwingEngine.computeChartProbability(an, null, state.marketRegime);
        }

        const score = an ? an.totalScore : 45;
        const upProb = prob ? prob.upProb : 50;
        const stage = an ? an.stage : 3;
        const isMine = an ? (an.isMineFree === false) : false;
        const ms = an ? an.majorSupply : null;
        const hitStop = h.stopLoss > 0 && cur <= h.stopLoss;

        // 3단계 우선순위 분류: 1(최우선 정리·축소) / 2(반등 대기·추매보류) / 3(핵심 주력 보유)
        let tier = 2, tierBadge = "2순위 · 반등 축소/관망", actionTxt = "";
        if (isMine || stage === 4 || (hitStop && score < 55) || (score < 46 && retPct < -6)) {
          tier = 1;
          tierBadge = "1순위 · 우선 정리/교체";
          const why = isMine ? `재무 리스크(${(an.mineRisks || []).join(",")})`
            : stage === 4 ? "4단계 역배열 하락추세"
            : hitStop ? "손절선 이탈 + 모멘텀 약화"
            : `정량 점수 열위(${score}점)`;
          actionTxt = `${why} — 추가 매수 제한 · 기술적 반등 구간에서 비중 축소 및 자본 회수 권장`;
        } else if (!isMine && (stage === 2 || (an && an.aboveMa10)) && score >= 60 && upProb >= 55 && (!ms || ms.state !== "PROFIT_BOMB")) {
          tier = 3;
          tierBadge = "3순위 · 코어 주력 보유";
          const mNote = (ms && ms.state === "SWEET_SPOT") ? " + 메이저 평단 지지" : "";
          actionTxt = `2단계 상승구조(${score}점 · 상승확률 ${upProb}%${mNote}) — 손절선(${Math.round(an.tradePlan.stopLoss).toLocaleString()}원) 준수하며 코어 포지션 유지`;
        } else if (ms && ms.state === "PROFIT_BOMB") {
          tier = 2;
          tierBadge = "차익출회 경계 · 분할익절";
          actionTxt = `외인·기관 추정평단 대비 +${ms.majorGapPct}% 과열 — 30~50% 분할 차익실현 권장`;
        } else {
          const wallNote = (an && an.tradePlan && an.tradePlan.overheadWall > 0)
            ? `상단 매물벽(${an.tradePlan.overheadWall.toLocaleString()}원)`
            : "평균단가/저항선";
          actionTxt = `중립 박스권(${score}점 · 확률 ${upProb}%) — 추가 편입 보류, ${wallNote} 도달 시 비중 조절`;
        }

        diagList.push({ h, cur, invest, evalAmt, pnl, retPct, score, upProb, tier, tierBadge, actionTxt, ms });
        return null;
      });

      lsSave(LS_KEYS.HOLD, state.holdings);
      diagList.sort((a, b) => (a.tier - b.tier) || (a.score - b.score));

      const totInvest = diagList.reduce((s, d) => s + d.invest, 0);
      const totEval = diagList.reduce((s, d) => s + d.evalAmt, 0);
      const totPnl = totEval - totInvest;
      const tier1List = diagList.filter((d) => d.tier === 1);
      const tier3List = diagList.filter((d) => d.tier === 3);
      const tier1Eval = tier1List.reduce((s, d) => s + d.evalAmt, 0);
      const lockedPct = totEval > 0 ? Math.round((tier1Eval / totEval) * 100) : 0;
      const rotTrades7 = totInvest > totEval && totEval > 0
        ? Math.ceil(Math.log(totInvest / totEval) / Math.log(1.07))
        : 0;

      outBox.innerHTML = `
        <div class="panel-subtle" style="margin-bottom:10px;">
          <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:6px;">
            <b style="font-size:12.5px; color:var(--text-primary);">포트폴리오 리밸런싱 · 복구 리포트</b>
            <button class="btn btn-sm" id="btnCloseRestructure" style="padding:1px 7px; font-size:10px;">닫기</button>
          </div>
          <div class="panel-gold" style="font-size:11.5px; line-height:1.6; margin-bottom:8px;">
            • <b>비효율 고착 자본(1순위 리밸런싱 대상):</b> <b style="color:var(--krx-up);">${tier1List.length}종목 · ${Math.round(tier1Eval / 10000).toLocaleString()}만원</b> (비중 ${lockedPct}%)<br>
            • <b>코어 추세 우위 종목:</b> <b style="color:var(--sem-ok);">${tier3List.length}종목</b> ${tier3List.length ? `(${tier3List.map((x) => x.h.name).join(", ")})` : "(신규 상위 모멘텀 종목 교체 권장)"}<br>
            ${rotTrades7 > 0
              ? `• <b>자본 회복 시뮬레이션:</b> 열위 포지션 정리 후 정량 우위 타점(건당 +7% 복리) 운용 시 <b>약 ${rotTrades7}회</b> 회전으로 총원금 회복 가능`
              : `• <b>포트폴리오 상태:</b> 현재 합산 <b class="up">+${Math.round(totPnl).toLocaleString()}원</b> 평가수익 구간입니다. 열위 종목 축소로 수익률을 극대화하세요.`}
          </div>
          ${diagList.map((d) => {
            const pCls = d.tier === 1 ? "panel-bull" : d.tier === 3 ? "panel-ok" : "panel-warn";
            const rCls = d.retPct >= 0 ? "up" : "down";
            const msTxt = d.ms && d.ms.majorAvgPrice > 0 ? ` · 메이저평단 ${d.ms.majorGapPct >= 0 ? "+" : ""}${d.ms.majorGapPct}%` : "";
            return `
              <div data-rscode="${d.h.code}" class="${pCls}" style="padding:8px 10px; margin-bottom:6px; cursor:pointer;">
                <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:3px;">
                  <span style="font-size:12px; font-weight:800; color:var(--text-primary);">${d.h.name} <span class="tag" style="font-size:10px; padding:1px 5px;">${d.tierBadge}</span></span>
                  <b class="${rCls}" style="font-size:11.5px;">${d.retPct >= 0 ? "+" : ""}${d.retPct.toFixed(1)}% (${Math.round(d.evalAmt / 10000).toLocaleString()}만)</b>
                </div>
                <div style="font-size:10.5px; color:var(--text-muted); margin-bottom:2px;">정량 ${d.score}점 · 상승확률 ${d.upProb}%${msTxt}</div>
                <div style="font-size:11px; font-weight:700; color:var(--text-primary); line-height:1.45;">• ${d.actionTxt}</div>
              </div>`;
          }).join("")}
        </div>
      `;
      document.getElementById("btnCloseRestructure").addEventListener("click", () => { outBox.style.display = "none"; });
      outBox.querySelectorAll("[data-rscode]").forEach((el) => {
        el.addEventListener("click", () => openStockByCode(el.dataset.rscode));
      });
      outBox.scrollIntoView({ behavior: "smooth", block: "nearest" });
    } catch (e) {
      outBox.innerHTML = `<div class="panel-bull" style="font-size:11.5px;">포트폴리오 진단 중 오류: ${e.message}</div>`;
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = "포트폴리오 진단"; }
    }
  }
  if (document.getElementById("btnPortfolioRestructure")) {
    document.getElementById("btnPortfolioRestructure").addEventListener("click", runPortfolioRestructureDiagnosis);
  }

  if (document.getElementById("btnRecUploadShot") && document.getElementById("inpRecShot")) {
    const shotBtn = document.getElementById("btnRecUploadShot");
    const shotInp = document.getElementById("inpRecShot");
    const ocrStatus = document.getElementById("recOcrStatus");

    const expandRecoveryPanel = () => {
      const body = document.getElementById("recoveryBody");
      const tog = document.getElementById("btnToggleRecovery");
      if (body && body.style.display === "none") {
        body.style.display = "block";
        if (tog) tog.textContent = "접기 ▴";
      }
      const recCard = document.getElementById("recoveryCard");
      if (recCard) recCard.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    const processBalanceImages = async (files) => {
      if (!files || !files.length) {
        ocrStatus.style.display = "block";
        ocrStatus.innerHTML = `<span style="color:var(--text-muted);">선택된 이미지가 없습니다.</span>`;
        return;
      }
      expandRecoveryPanel();
      shotBtn.disabled = true;
      ocrStatus.style.display = "block";
      ocrStatus.innerHTML = `이미지 <b>${files.length}장</b> 선택됨 — 한국어 OCR 판독 모듈을 초기화하는 중입니다...`;
      try {
        const T = await loadTesseract();
        let combinedText = "";
        for (let fi = 0; fi < files.length; fi++) {
          const res = await T.recognize(files[fi], "kor+eng", {
            logger: (m) => {
              if (m && m.status === "recognizing text" && typeof m.progress === "number") {
                const fileTag = files.length > 1 ? `(${fi + 1}/${files.length}) ` : "";
                ocrStatus.innerHTML = `잔고 이미지 ${fileTag}텍스트 판독 중... <b>${Math.round(m.progress * 100)}%</b>`;
              }
            }
          });
          combinedText += "\n" + ((res && res.data && res.data.text) || "");
        }
        const text = combinedText.trim();
        if (!text) {
          ocrStatus.innerHTML = `<span style="color:var(--sem-warn);">이미지에서 글자를 찾지 못했습니다. 종목명·평단가·수량이 선명하게 보이도록 다시 캡처하거나 아래에 직접 입력해 주세요.</span>`;
          return;
        }
        const batchHoldings = await parseMultiHoldingsFromOcr(text);
        const parsed = parseBrokerOcrText(text);

        if (batchHoldings.length >= 2 || (files.length >= 2 && batchHoldings.length >= 1)) {
          renderOcrBatchBox(batchHoldings);
        } else {
          const batchBox = document.getElementById("recOcrBatchBox");
          if (batchBox) batchBox.style.display = "none";
        }

        // 중복 후보 수집 (6자리 코드들 + 한글 종목명 검색 결과들)
        const candMap = new Map();
        for (const bh of batchHoldings) {
          candMap.set(bh.code, { code: bh.code, name: bh.name, closePrice: bh.curPrice });
        }
        for (const cd of (parsed.codes || [])) {
          try {
            const m = await window.SwingEngine.fetchBasicMeta(cd);
            if (m && !candMap.has(m.code)) candMap.set(m.code, { code: m.code, name: m.name, closePrice: m.closePrice });
          } catch (_) {}
        }
        for (const tk of (parsed.koTokens || [])) {
          if (candMap.size >= 6) break;
          try {
            const ac = await window.SwingEngine.searchAutocomplete(tk, 3);
            for (const item of (ac || [])) {
              if (!candMap.has(item.code) && candMap.size < 6) {
                candMap.set(item.code, { code: item.code, name: item.name, closePrice: 0 });
              }
            }
          } catch (_) {}
        }
        const stockCands = [...candMap.values()];
        let matchedStock = stockCands.length ? await window.SwingEngine.fetchBasicMeta(stockCands[0].code) : null;

        const firstBatch = batchHoldings[0] || null;
        if (parsed.avg > 0) document.getElementById("inpRecAvg").value = parsed.avg;
        else if (firstBatch && firstBatch.buyPrice > 0) document.getElementById("inpRecAvg").value = firstBatch.buyPrice;
        if (parsed.qty > 0) document.getElementById("inpRecQty").value = parsed.qty;
        else if (firstBatch && firstBatch.qty > 0) document.getElementById("inpRecQty").value = firstBatch.qty;
        if (matchedStock && matchedStock.closePrice > 0) {
          document.getElementById("inpRecCur").value = Math.round(matchedStock.closePrice);
          const sel = document.getElementById("selRecHolding");
          if (sel && ![...sel.options].some((o) => o.value === matchedStock.code)) {
            sel.add(new Option(`[인식] ${matchedStock.name} (${matchedStock.code})`, matchedStock.code));
          }
          if (sel) sel.value = matchedStock.code;
        } else if (parsed.cur > 0) {
          document.getElementById("inpRecCur").value = parsed.cur;
        }

        const safeSnippet = text.replace(/</g, "&lt;").replace(/\n+/g, " / ").slice(0, 140);
        ocrStatus.innerHTML =
          `판독 완료:${batchHoldings.length >= 2 ? ` <b style="color:var(--brand-gold-deep);">다종목 ${batchHoldings.length}개 추출 완료 (하단 테이블에서 일괄 등록 가능)</b>` : (matchedStock ? ` 기본 매칭 <b>${matchedStock.name}(${matchedStock.code})</b>` : "")}` +
          `${batchHoldings.length < 2 && stockCands.length >= 2 ? ` <b style="color:var(--sem-warn);">(후보 ${stockCands.length}건 — 하단에서 선택)</b>` : ""}` +
          `<br><span style="color:var(--text-faint); font-size:10px;">추출 원문: ${safeSnippet}...</span>`;

        if (batchHoldings.length < 2) {
          renderOcrCandidatePicker(stockCands, parsed);
        } else {
          const picker = document.getElementById("recOcrPicker");
          if (picker) picker.style.display = "none";
        }
        runRecoveryDiagnosis();
      } catch (err) {
        ocrStatus.innerHTML = `<span style="color:var(--krx-up);">판독 오류: ${err.message}</span>`;
      } finally {
        shotBtn.disabled = false;
        shotInp.value = "";
      }
    };

    // Android 네이티브 사진첩 직접 콜백
    window.__onNativeImagesPicked = function (jsonStr) {
      try {
        const list = JSON.parse(jsonStr || "[]");
        if (Array.isArray(list) && list.length) {
          processBalanceImages(list);
        } else {
          ocrStatus.style.display = "block";
          ocrStatus.innerHTML = `<span style="color:var(--text-muted);">사진 선택이 취소되었습니다.</span>`;
        }
      } catch (e) {
        ocrStatus.style.display = "block";
        ocrStatus.innerHTML = `<span style="color:var(--krx-up);">이미지 전달 오류: ${e.message}</span>`;
      }
    };

    const openImagePicker = () => {
      expandRecoveryPanel();
      ocrStatus.style.display = "block";
      ocrStatus.innerHTML = "사진첩을 여는 중입니다...";
      if (window.AndroidBridge && typeof window.AndroidBridge.pickBalanceImages === "function") {
        try {
          window.AndroidBridge.pickBalanceImages();
          return;
        } catch (_) {}
      }
      try {
        shotInp.value = "";
        shotInp.click();
      } catch (err) {
        alert("이미지 선택창을 열지 못했습니다. (" + err.message + ")");
      }
    };

    window.__openBalanceImagePicker = openImagePicker;
    shotBtn.addEventListener("click", openImagePicker);
    shotInp.addEventListener("change", (e) => {
      const files = e.target.files ? [...e.target.files] : [];
      if (files.length) processBalanceImages(files);
    });
  }

  if (document.getElementById("btnHoldUploadShot")) {
    document.getElementById("btnHoldUploadShot").addEventListener("click", () => {
      if (typeof window.__openBalanceImagePicker === "function") {
        window.__openBalanceImagePicker();
        return;
      }
      const inp = document.getElementById("inpRecShot");
      if (inp) {
        try { inp.value = ""; inp.click(); } catch (_) {}
      }
    });
  }

  if (document.getElementById("btnSaveRecToHold")) {
    document.getElementById("btnSaveRecToHold").addEventListener("click", async () => {
      const sel = document.getElementById("selRecHolding");
      let code = (sel && sel.value) || "";
      const avg = Number(document.getElementById("inpRecAvg").value) || 0;
      const qty = Math.max(1, Math.round(Number(document.getElementById("inpRecQty").value) || 1));
      const cur = Number(document.getElementById("inpRecCur").value) || avg;
      if (!code) {
        const q = (prompt("등록할 종목명 또는 6자리 코드를 입력하세요.") || "").trim();
        if (!q) return;
        const found = await window.SwingEngine.searchSingleStock(q);
        if (!found) { alert(`'${q}' 종목을 찾지 못했습니다.`); return; }
        code = found.code;
      }
      if (avg <= 0) { alert("평단가를 입력해 주세요."); return; }
      const meta = await window.SwingEngine.fetchBasicMeta(code);
      const name = (meta && meta.name) || code;
      const market = (meta && meta.market) || "KOSPI";
      const curPrice = (meta && meta.closePrice > 0) ? meta.closePrice : cur;
      const existing = state.holdings.find((h) => h.code === code);
      const rec = {
        code, name, market,
        strategyType: (existing && existing.strategyType) || "이미지등록",
        buyPrice: Math.round(avg),
        qty,
        stopLoss: (existing && existing.stopLoss) || Math.round(curPrice * 0.94),
        target1: (existing && existing.target1) || Math.round(Math.max(avg * 1.05, curPrice * 1.12)),
        curPrice: Math.round(curPrice)
      };
      const i = state.holdings.findIndex((h) => h.code === code);
      if (i >= 0) state.holdings[i] = rec; else state.holdings.unshift(rec);
      lsSave(LS_KEYS.HOLD, state.holdings);
      renderWatchAndHoldings();
      applyFilters();
      if (window.AndroidBridge && window.AndroidBridge.showToast) {
        window.AndroidBridge.showToast(`${name} 보유종목에 저장 완료!`);
      } else {
        alert(`${name} 보유종목에 저장되었습니다.`);
      }
    });
  }

  document.getElementById("btnRefreshHoldings").addEventListener("click", () => refreshHoldingsPrices(false));

  // 관심종목 폴더 생성 / 삭제
  if (document.getElementById("btnAddWatchFolder")) {
    document.getElementById("btnAddWatchFolder").addEventListener("click", () => {
      const name = (prompt("새 관심종목 폴더 이름을 입력하세요. (예: 반도체, 장기투자)") || "").trim();
      if (!name) return;
      if (state.watchFolders.includes(name)) {
        state.activeWatchFolder = name;
        renderWatchAndHoldings();
        return;
      }
      state.watchFolders.push(name);
      lsSave(LS_KEYS.WATCH_FOLDERS, state.watchFolders);
      state.activeWatchFolder = name;
      renderWatchAndHoldings();
    });
  }
  if (document.getElementById("btnDelWatchFolder")) {
    document.getElementById("btnDelWatchFolder").addEventListener("click", () => {
      const cur = state.activeWatchFolder;
      if (!cur || cur === "ALL" || cur === "기본") return;
      if (!confirm(`[${cur}] 폴더를 삭제할까요?\n폴더 안의 종목은 사라지지 않고 [기본] 폴더로 이동합니다.`)) return;
      state.watchlist.forEach((w) => {
        if (w.folder === cur) w.folder = "기본";
      });
      state.watchFolders = state.watchFolders.filter((fn) => fn !== cur);
      if (!state.watchFolders.length) state.watchFolders = ["기본"];
      state.activeWatchFolder = "ALL";
      lsSave(LS_KEYS.WATCH, state.watchlist);
      lsSave(LS_KEYS.WATCH_FOLDERS, state.watchFolders);
      renderWatchAndHoldings();
    });
  }

  // ==================================================================
  // [SECTION 6] 개별 종목 즉시 검색 · 통합 스캐너(스윙 · 종가베팅 · 세력매집 · 쌍바닥)
  // ==================================================================
  async function openStockByCode(code) {
    const cached = state.byCode.get(code);
    if (cached && !cached.isSnapshot && cached.rows && cached.rows.length) {
      selectStock(cached);
      switchTab("detail");
      return;
    }
    document.getElementById("inputSingle").value = code;
    await runSingleSearch(code);
  }

  async function runSingleSearch(forcedQuery) {
    const q = (typeof forcedQuery === "string" ? forcedQuery : document.getElementById("inputSingle").value).trim();
    if (!q) return;
    const btn = document.getElementById("btnSingle");
    btn.disabled = true; btn.textContent = "조회중...";
    try {
      const meta = await window.SwingEngine.searchSingleStock(q);
      if (!meta) { alert(`'${q}' 종목을 찾을 수 없습니다.`); return; }
      const [rows, sup, fnd, rowsKp] = await Promise.all([
        window.SwingEngine.fetchOhlcv(meta.code, 460),
        window.SwingEngine.fetchSupplyDemand(meta.code),
        window.SwingEngine.fetchFundamentals(meta.code),
        window.SwingEngine.fetchOhlcv("KOSPI", 460)
      ]);
      if (!rows || rows.length < 5) { alert("일봉 데이터가 부족합니다."); return; }
      const existing = state.byCode.get(meta.code);
      let rs = existing && existing.rsRating ? existing.rsRating : 50;
      if (!existing || !existing.rsRating) {
        const diff = window.SwingEngine.computeRsRawScore(rows) - (rowsKp ? window.SwingEngine.computeRsRawScore(rowsKp) : 0);
        rs = Math.max(1, Math.min(99, Math.round(50 + diff * 1.1)));
      }
      const analysis = window.SwingEngine.analyzeStock(meta, rows, rs, sup, fnd, {
        leadingSector: state.leadingSectorMap.get(meta.code) || null
      });
      state.byCode.set(meta.code, analysis);
      const idx = state.allResults.findIndex((x) => x.meta.code === meta.code);
      if (idx >= 0) state.allResults[idx] = analysis; else state.allResults.unshift(analysis);
      applyFilters();
      selectStock(analysis);
      switchTab("detail");
    } catch (e) {
      alert("종목 분석 오류: " + e.message);
    } finally {
      btn.disabled = false; btn.textContent = "정밀 분석";
    }
  }

  // 실시간 종목 검색 자동완성 드롭다운
  const acBox = document.getElementById("acDropdown");
  const inpSingle = document.getElementById("inputSingle");
  let acTimer = null;

  inpSingle.addEventListener("input", () => {
    const q = inpSingle.value.trim();
    clearTimeout(acTimer);
    if (q.length < 1) { acBox.classList.remove("open"); return; }
    acTimer = setTimeout(async () => {
      const items = await window.SwingEngine.searchAutocomplete(q, 12);
      if (inpSingle.value.trim() !== q) return;
      if (!items.length) { acBox.classList.remove("open"); return; }
      acBox.innerHTML = items.map((it) => `
        <div class="ac-item" data-accode="${it.code}">
          <span style="font-weight:800; color:var(--text-primary); font-size:13.5px;">${it.name}</span>
          <span style="font-size:11.5px; color:var(--text-muted);">${it.code} · ${it.market}</span>
        </div>`).join("");
      acBox.classList.add("open");
      acBox.querySelectorAll(".ac-item").forEach((el) => {
        el.addEventListener("click", (e) => {
          e.stopPropagation();
          acBox.classList.remove("open");
          openStockByCode(el.dataset.accode);
        });
      });
    }, 220);
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".ac-wrap")) acBox.classList.remove("open");
  });

  document.getElementById("btnSingle").addEventListener("click", () => { acBox.classList.remove("open"); runSingleSearch(); });
  inpSingle.addEventListener("keydown", (e) => { if (e.key === "Enter") { acBox.classList.remove("open"); runSingleSearch(); } });

  // ------------------------------------------------------------------
  // 전체 스윙 스캔 (장중 최신화 + 확대 보강 + 자동 저장)
  // ------------------------------------------------------------------
  function setProgress(pct, text) {
    document.getElementById("progBar").style.width = `${pct}%`;
    document.getElementById("progText").textContent = text;
  }

  async function startScan() {
    if (state.scanning) return;
    savePrefs();
    window.SwingEngine.clearCache(); // 장중 최신 데이터 강제 반영
    state.scanning = true;
    state.cancelled = false;
    document.getElementById("btnScan").disabled = true;
    document.getElementById("btnStop").style.display = "inline-block";

    try {
      const mVal = document.getElementById("selMarket").value;
      const markets = mVal === "ALL" ? ["KOSPI", "KOSDAQ"] : [mVal];
      const topPerMarket = Number(document.getElementById("selScope").value) || 100;
      const minMarketCapEok = Number(document.getElementById("inpMcap").value) || 0;
      const minTradingValueEok = Number(document.getElementById("inpTval").value) || 0;
      const excludePreferred = document.getElementById("chkExclPref").checked;

      setProgress(3, "주도 섹터·테마 대장주 & 유동성 상위 목록 수집 중...");
      if (!state.sectorData.industries.length && !state.sectorData.themes.length) {
        try { state.sectorData = await window.SwingEngine.fetchLeadingSectors(); renderSectors(); } catch (_) {}
      }
      const { extraStocks } = await buildLeadingSectorMap();

      const universe = await window.SwingEngine.fetchStockUniverse({
        markets, topPerMarket, minMarketCapEok, minTradingValueEok, excludePreferred, extraStocks
      });
      if (state.cancelled) { setProgress(0, "스캔 중지됨"); return; }
      if (!universe.length) {
        alert("조건에 맞는 종목이 없습니다. 시총/거래대금 조건을 낮춰보세요.");
        setProgress(0, "조건 종목 없음");
        return;
      }

      const metaMap = new Map(universe.map((m) => [m.code, m]));
      const codes = universe.map((m) => m.code);
      setProgress(10, `총 ${codes.length}종목 일봉 차트 수집 중...`);

      const ohlcvMap = await window.SwingEngine.runPool(
        codes, 8,
        async (code) => {
          const r = await window.SwingEngine.fetchOhlcv(code, 460);
          return r && r.length >= 60 ? r : null;
        },
        (done, total) => setProgress(10 + Math.round((done / total) * 55), `일봉 수집 중 (${done}/${total})`),
        () => state.cancelled
      );
      if (state.cancelled) { setProgress(0, "스캔 중지됨"); return; }

      setProgress(66, "주도 섹터 매칭 & RS 상대강도 1차 스윙 분석 중...");
      if (!state.leadingSectorMap.size) {
        if (!state.sectorData.industries.length && !state.sectorData.themes.length) {
          try { state.sectorData = await window.SwingEngine.fetchLeadingSectors(); renderSectors(); } catch (_) {}
        }
        await buildLeadingSectorMap();
      }
      const rsMap = window.SwingEngine.computeUniverseRsRatings(ohlcvMap);
      const prelim = [];
      for (const [code, rows] of ohlcvMap.entries()) {
        prelim.push(window.SwingEngine.analyzeStock(metaMap.get(code), rows, rsMap.get(code) || 50, null, null, {
          leadingSector: state.leadingSectorMap.get(code) || null
        }));
      }
      prelim.sort((a, b) => b.totalScore - a.totalScore);

      // 수급·실적 보강 범위 확대 (표준 100 / 광역 140) + 시동봉/VCP/포켓피벗/HTF/신고가임박 최우선 포함!
      const enrichLimit = topPerMarket >= 300 ? 140 : 100;
      const prioritySet = new Set();
      for (const x of prelim) {
        if (x.isIgnitionBar || x.isVcp || x.isPocketPivot || x.isHighTightFlag || x.isNearHigh52 || x.isBreakout) {
          prioritySet.add(x.meta.code);
          if (prioritySet.size >= Math.floor(enrichLimit * 0.65)) break;
        }
      }
      for (const x of prelim) {
        if (prioritySet.size >= enrichLimit) break;
        prioritySet.add(x.meta.code);
      }
      const topCodes = [...prioritySet];
      const enrichMap = await window.SwingEngine.runPool(
        topCodes, 8,
        async (code) => {
          const [sup, fnd] = await Promise.all([
            window.SwingEngine.fetchSupplyDemand(code),
            window.SwingEngine.fetchFundamentals(code)
          ]);
          return { sup, fnd };
        },
        (done, total) => setProgress(70 + Math.round((done / total) * 28), `수급·실적 정밀 분석 (${done}/${total})`),
        () => state.cancelled
      );
      if (state.cancelled) { setProgress(0, "스캔 중지됨"); return; }

      const finalResults = prelim.map((item) => {
        const extra = enrichMap.get(item.meta.code);
        if (extra) {
          return window.SwingEngine.analyzeStock(
            item.meta, item.rows, rsMap.get(item.meta.code) || 50, extra.sup, extra.fnd,
            { leadingSector: state.leadingSectorMap.get(item.meta.code) || null }
          );
        }
        return item;
      });
      finalResults.sort((a, b) => b.totalScore - a.totalScore);

      state.allResults = finalResults;
      state.byCode = new Map(finalResults.map((x) => [x.meta.code, x]));
      saveScanSnapshot(finalResults);
      recordScanPicks("SWING", finalResults);
      applyFilters();

      setProgress(100, `완료! 총 ${finalResults.length}종목 분석 완료`);
      switchTab("list");
    } catch (e) {
      alert("스캔 오류: " + e.message);
      setProgress(0, "오류 발생");
    } finally {
      state.scanning = false;
      document.getElementById("btnScan").disabled = false;
      document.getElementById("btnStop").style.display = "none";
    }
  }

  // 통합 퀀트 스캐너 실행기 (드롭다운에서 선택한 모드에 따라 실행)
  const SCAN_MODE_INFO = {
    SWING: {
      btnText: "유니버스 스캔 실행",
      desc: "유동성 및 시가총액 기준을 충족하는 유니버스를 대상으로 5대 팩터 정량 점수를 산출합니다.",
      guide: "strategy"
    },
    CLOSING: {
      btnText: "종가 모멘텀 스캔 실행",
      desc: "당일 고가 마감(종가강도 70%+ · 양봉) 및 거래량 급증 종목을 포착하여 종목발굴 탭에 정렬합니다.",
      guide: "closing_bet"
    },
    WHALE: {
      btnText: "스마트머니 매집 스캔 실행",
      desc: "시총·거래대금 제약 없이 전종목 일봉에서 바닥 응축·대량 매집봉·OBV 선행 유입 패턴을 탐색합니다.",
      guide: "whale_scanner"
    },
    DOUBLE_BOTTOM: {
      btnText: "장기 추세전환 스캔 실행",
      desc: "장기 하락 채널 돌파 및 수평 이중바닥 지지 후 20·60·120·224일선 추세 전환 종목을 탐색합니다.",
      guide: "falling_bottom"
    }
  };

  function updateScanModeUI(mode) {
    state.scanMode = mode || "SWING";
    const info = SCAN_MODE_INFO[state.scanMode] || SCAN_MODE_INFO.SWING;
    const optSwing = document.getElementById("optSwing");
    const optWhale = document.getElementById("optWhale");
    const optDb = document.getElementById("optDoubleBottom");
    if (optSwing) optSwing.style.display = state.scanMode === "SWING" ? "block" : "none";
    if (optWhale) optWhale.style.display = state.scanMode === "WHALE" ? "block" : "none";
    if (optDb) optDb.style.display = state.scanMode === "DOUBLE_BOTTOM" ? "block" : "none";
    const desc = document.getElementById("scanModeDesc");
    if (desc) desc.textContent = info.desc;
    const btn = document.getElementById("btnScan");
    if (btn && !state.scanning && !state.whaleScanning) btn.textContent = info.btnText;
    if (state.scanMode === "WHALE" || state.scanMode === "DOUBLE_BOTTOM") {
      renderInlineScanResults();
    } else {
      const tb = document.getElementById("whaleResultToolbar");
      const bx = document.getElementById("whaleResultBox");
      if (tb) tb.style.display = "none";
      if (bx) bx.innerHTML = "";
    }
  }

  function runSelectedScan() {
    const mode = (document.getElementById("selScanMode") && document.getElementById("selScanMode").value) || "SWING";
    if (mode === "CLOSING") startClosingBetScan();
    else if (mode === "WHALE") startWhaleScan();
    else if (mode === "DOUBLE_BOTTOM") startDoubleBottomScan();
    else startScan();
  }

  if (document.getElementById("selScanMode")) {
    document.getElementById("selScanMode").addEventListener("change", (e) => updateScanModeUI(e.target.value));
  }
  if (document.getElementById("btnScanModeHelp")) {
    document.getElementById("btnScanModeHelp").addEventListener("click", () => {
      const info = SCAN_MODE_INFO[state.scanMode] || SCAN_MODE_INFO.SWING;
      openGuideModal(info.guide);
    });
  }

  document.getElementById("btnScan").addEventListener("click", runSelectedScan);
  document.getElementById("btnStop").addEventListener("click", () => {
    state.cancelled = true;
    state.whaleCancelled = true;
  });

  // 🌆 종가베팅 (15:00~15:20) 전용 스캐너
  async function startClosingBetScan() {
    if (state.scanning) return;
    window.SwingEngine.clearCache();
    state.scanning = true;
    state.cancelled = false;
    document.getElementById("btnScan").disabled = true;
    document.getElementById("btnStop").style.display = "inline-block";

    try {
      setProgress(8, "종가 모멘텀: 강세·거래량·주도섹터 후보 수집 중...");
      if (!state.sectorData.industries.length && !state.sectorData.themes.length) {
        try { state.sectorData = await window.SwingEngine.fetchLeadingSectors(); renderSectors(); } catch (_) {}
      }
      const { extraStocks } = await buildLeadingSectorMap();
      const univ = await window.SwingEngine.fetchStockUniverse({
        markets: ["KOSPI", "KOSDAQ"],
        topPerMarket: 60,
        minMarketCapEok: 300,
        minTradingValueEok: 50,
        excludePreferred: true,
        extraStocks
      });
      // 당일 +2.5% 이상 ~ +21% 이하 양봉 강세 후보 우선 80종목 고속 스캔
      const candidates = univ.filter((m) => m.changeRate >= 2.5 && m.changeRate <= 21).slice(0, 80);
      const poolList = candidates.length >= 15 ? candidates : univ.slice(0, 80);
      const metaMap = new Map(poolList.map((m) => [m.code, m]));

      const ohlcvMap = await window.SwingEngine.runPool(
        poolList.map((m) => m.code), 10,
        async (code) => {
          const r = await window.SwingEngine.fetchOhlcv(code, 220);
          return r && r.length >= 25 ? r : null;
        },
        (done, total) => setProgress(12 + Math.round((done / total) * 58), `종가 모멘텀 차트 분석 (${done}/${total})`),
        () => state.cancelled
      );
      if (state.cancelled) { setProgress(0, "중지됨"); return; }

      const rsMap = window.SwingEngine.computeUniverseRsRatings(ohlcvMap);
      const hits = [];
      for (const [code, rows] of ohlcvMap.entries()) {
        const item = window.SwingEngine.analyzeStock(metaMap.get(code), rows, rsMap.get(code) || 50, null, null, {
          leadingSector: state.leadingSectorMap.get(code) || null
        });
        const cb = window.SwingEngine.evaluateClosingBet(item);
        if (cb) {
          item.closingBet = cb;
          item.badges = [`종가모멘텀 ${cb.cbScore}`, ...cb.tags.slice(0, 2), ...(item.badges || [])].slice(0, 6);
          hits.push(item);
        }
      }
      hits.sort((a, b) => (b.closingBet.cbScore - a.closingBet.cbScore) || (b.totalScore - a.totalScore));

      // 상위 20개 종목 수급 보강 (메이저 동반매수 확인)
      const top20 = hits.slice(0, 20).map((x) => x.meta.code);
      const enrichMap = await window.SwingEngine.runPool(
        top20, 8,
        async (code) => {
          const [sup, fnd] = await Promise.all([
            window.SwingEngine.fetchSupplyDemand(code),
            window.SwingEngine.fetchFundamentals(code)
          ]);
          return { sup, fnd };
        },
        (done, total) => setProgress(74 + Math.round((done / total) * 24), `종가 모멘텀 수급 검증 (${done}/${total})`),
        () => state.cancelled
      );

      const finalResults = hits.map((item) => {
        const extra = enrichMap.get(item.meta.code);
        if (!extra) return item;
        const upgraded = window.SwingEngine.analyzeStock(item.meta, item.rows, rsMap.get(item.meta.code) || 50, extra.sup, extra.fnd, {
          leadingSector: state.leadingSectorMap.get(item.meta.code) || null
        });
        const cb = window.SwingEngine.evaluateClosingBet(upgraded) || item.closingBet;
        upgraded.closingBet = cb;
        upgraded.badges = [`종가모멘텀 ${cb.cbScore}`, ...cb.tags.slice(0, 2), ...(upgraded.badges || [])].slice(0, 6);
        return upgraded;
      });
      finalResults.sort((a, b) => (b.closingBet.cbScore - a.closingBet.cbScore) || (b.totalScore - a.totalScore));

      state.allResults = finalResults;
      state.byCode = new Map(finalResults.map((x) => [x.meta.code, x]));
      resetAllFilterInputs();
      if (document.getElementById("chkEliteOnly")) document.getElementById("chkEliteOnly").checked = false;
      document.querySelectorAll(".preset-pill").forEach((p) => p.classList.toggle("active", p.dataset.preset === "ALL"));
      saveScanSnapshot(finalResults);
      recordScanPicks("CLOSING", finalResults);
      applyFilters();

      const mult = finalResults.length && finalResults[0].ind ? (finalResults[0].ind.intradayVolMult || 1) : 1;
      const multTxt = mult > 1.05 ? ` · 장중 거래량 ${mult.toFixed(1)}배 보정` : "";
      setProgress(100, `종가 모멘텀 스캔 완료: ${finalResults.length}종목 포착${multTxt}`);
      if (finalResults.length) {
        switchTab("list");
      } else {
        alert("현재 강한 고가 마감(종가강도 70%+) + 거래량 급증 기준에 부합하는 종가 모멘텀 후보가 없습니다.");
      }
    } catch (e) {
      alert("종가 모멘텀 스캔 오류: " + e.message);
      setProgress(0, "오류 발생");
    } finally {
      state.scanning = false;
      document.getElementById("btnScan").disabled = false;
      document.getElementById("btnStop").style.display = "none";
    }
  }

  // ------------------------------------------------------------------
  // 전종목 스마트머니 매집 추적 스캐너 (거래대금·시총 제약 해제)
  // ------------------------------------------------------------------
  function setWhaleProgress(pct, text) {
    setProgress(pct, text);
  }

  function renderInlineScanResults() {
    if (state.scanMode === "DOUBLE_BOTTOM") return renderDoubleBottomResults();
    return renderWhaleResults();
  }

  function renderDoubleBottomResults() {
    const box = document.getElementById("whaleResultBox");
    const bar = document.getElementById("whaleResultToolbar");
    const lbl = document.getElementById("whaleCountLbl");
    if (!box) return;
    const all = state.dbResults || [];
    if (!all.length) {
      if (bar) bar.style.display = "none";
      box.innerHTML = "";
      return;
    }
    if (bar) bar.style.display = "flex";
    const flt = (document.getElementById("selDbFilter") && document.getElementById("selDbFilter").value) || "ALL";
    const q = ((document.getElementById("inpWhaleSearch") && document.getElementById("inpWhaleSearch").value) || "").trim().toLowerCase();

    let list = all.filter((x) => {
      if (flt === "EARLY" && x.phase !== "EARLY") return false;
      if (flt === "TURN" && x.phase !== "TURN") return false;
      if (q && !x.name.toLowerCase().includes(q) && !x.code.toLowerCase().includes(q)) return false;
      return true;
    });
    list.sort((a, b) => b.accumScore - a.accumScore || a.lowDiffPct - b.lowDiffPct);

    if (lbl) lbl.textContent = `이중바닥 포착 ${list.length}종목 (전체 ${all.length}건)`;
    if (!list.length) {
      box.innerHTML = `<div class="empty-box" style="padding:14px 8px; font-size:12px;">선택한 전환 단계에 부합하는 종목이 없습니다.</div>`;
      return;
    }

    box.innerHTML = list.slice(0, 60).map((x) => {
      const chgCls = x.changeRate > 0 ? "up" : x.changeRate < 0 ? "down" : "";
      const chgStr = `${x.changeRate >= 0 ? "+" : ""}${x.changeRate.toFixed(2)}%`;
      const mcapStr = x.marketCapEok >= 10000 ? `${(x.marketCapEok / 10000).toFixed(1)}조` : `${Math.round(x.marketCapEok).toLocaleString()}억`;
      const tags = (x.signals || []).map((s) => `<span class="tag tag-strat">${s}</span>`).join("");
      const mineHtml = x.mineCheck
        ? (x.mineCheck.ok
            ? `<div style="font-size:10.5px; font-weight:800; color:var(--sem-ok); margin-bottom:4px;">재무 · 공시 양호</div>`
            : `<div style="font-size:10.5px; font-weight:800; color:var(--krx-up); margin-bottom:4px;">리스크 유의: ${x.mineCheck.risks.join(" · ")}</div>`)
        : "";
      return `
        <div class="whale-item" data-wcode="${x.code}">
          <div class="whale-item-top">
            <div style="display:flex; align-items:center; gap:5px; min-width:0;">
              <span class="whale-phase ${x.phase}">${x.phaseLabel}</span>
              <b style="font-size:13.5px; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${x.name}</b>
              <span style="font-size:10.5px; color:var(--text-muted);">${x.code}</span>
            </div>
            <span style="font-size:12px; font-weight:900; color:var(--brand-gold-deep); white-space:nowrap;">${x.accumScore}점</span>
          </div>
          ${mineHtml}
          <div class="row" style="justify-content:space-between; font-size:11.5px; margin-bottom:4px;">
            <span><b>${x.closePrice.toLocaleString()}원</b> <span class="${chgCls}" style="font-weight:700;">${chgStr}</span></span>
            <span style="color:var(--text-muted); font-size:11px;">시총 ${mcapStr} · 저점比 +${x.riseFromBottomPct}%</span>
          </div>
          <div style="font-size:11px; color:var(--text-secondary); font-weight:700; margin-bottom:5px;">
            수평 이중바닥 지지: ${x.leftLow.toLocaleString()}원 / ${x.rightLow.toLocaleString()}원 (편차 ${x.lowDiffPct}%)
          </div>
          <div class="sc-meta">${tags}</div>
        </div>
      `;
    }).join("");
    box.querySelectorAll(".whale-item").forEach((el) => {
      el.addEventListener("click", () => {
        const codes = Array.from(box.querySelectorAll(".whale-item")).map((c) => c.dataset.wcode).filter(Boolean);
        setNavContext("쌍바닥", codes);
        openStockByCode(el.dataset.wcode);
      });
    });
  }

  function renderWhaleResults() {
    const box = document.getElementById("whaleResultBox");
    const bar = document.getElementById("whaleResultToolbar");
    const lbl = document.getElementById("whaleCountLbl");
    if (!box) return;
    const all = state.whaleResults || [];
    if (!all.length) {
      if (bar) bar.style.display = "none";
      box.innerHTML = "";
      return;
    }
    if (bar) bar.style.display = "flex";
    const flt = (document.getElementById("selWhaleFilter") && document.getElementById("selWhaleFilter").value) || "ALL";
    const q = ((document.getElementById("inpWhaleSearch") && document.getElementById("inpWhaleSearch").value) || "").trim().toLowerCase();

    let list = all.filter((x) => {
      if (flt === "LAUNCH" && !x.isLaunchToday && x.phase !== "LAUNCH") return false;
      if (flt === "READY" && x.phase !== "READY" && x.phase !== "LAUNCH") return false;
      if (flt === "BAR2" && x.accumBarCount < 2) return false;
      if (flt === "NEAR_AVG" && Math.abs(x.gapFromAvgPct) > 5.0) return false;
      if (q && !x.name.toLowerCase().includes(q) && !x.code.toLowerCase().includes(q)) return false;
      return true;
    });
    list.sort((a, b) => (b.isLaunchToday ? 1 : 0) - (a.isLaunchToday ? 1 : 0) || b.accumScore - a.accumScore || b.accumBarCount - a.accumBarCount);

    if (lbl) lbl.textContent = `포착 ${list.length}종목 (전체 ${all.length}건)`;
    if (!list.length) {
      box.innerHTML = `<div class="empty-box" style="padding:14px 8px; font-size:12px;">선택한 필터에 맞는 매집 종목이 없습니다.</div>`;
      return;
    }

    const showList = list.slice(0, 60);
    box.innerHTML = showList.map((x) => {
      const chgCls = x.changeRate > 0 ? "up" : x.changeRate < 0 ? "down" : "";
      const chgStr = `${x.changeRate >= 0 ? "+" : ""}${x.changeRate.toFixed(2)}%`;
      const gapStr = `${x.gapFromAvgPct >= 0 ? "+" : ""}${x.gapFromAvgPct.toFixed(1)}%`;
      const mcapStr = x.marketCapEok >= 10000 ? `${(x.marketCapEok / 10000).toFixed(1)}조` : `${Math.round(x.marketCapEok).toLocaleString()}억`;
      const tvalStr = x.tradingValueEok >= 1 ? `${x.tradingValueEok.toFixed(1)}억` : `${Math.round(x.tradingValueEok * 100)}백만`;
      const tags = (x.signals || []).map((s) => `<span class="tag tag-strat">${s}</span>`).join("");
      const mineHtml = x.mineCheck
        ? (x.mineCheck.ok
            ? `<div style="font-size:10.5px; font-weight:800; color:var(--sem-ok); margin-bottom:4px;">재무 · 공시 양호</div>`
            : `<div style="font-size:10.5px; font-weight:800; color:var(--krx-up); margin-bottom:4px;">리스크 유의: ${x.mineCheck.risks.join(" · ")}</div>`)
        : "";
      return `
        <div class="whale-item" data-wcode="${x.code}">
          <div class="whale-item-top">
            <div style="display:flex; align-items:center; gap:5px; min-width:0;">
              <span class="whale-phase ${x.phase}">${x.phaseLabel}</span>
              <b style="font-size:13.5px; color:var(--text-primary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${x.name}</b>
              <span style="font-size:10.5px; color:var(--text-muted);">${x.code}</span>
            </div>
            <span style="font-size:12px; font-weight:900; color:var(--brand-gold-deep); white-space:nowrap;">${x.accumScore}점</span>
          </div>
          ${mineHtml}
          <div class="row" style="justify-content:space-between; font-size:11.5px; margin-bottom:4px;">
            <span><b>${x.closePrice.toLocaleString()}원</b> <span class="${chgCls}" style="font-weight:700;">${chgStr}</span></span>
            <span style="color:var(--text-muted); font-size:11px;">시총 ${mcapStr} · 대금 ${tvalStr}</span>
          </div>
          <div style="font-size:11px; color:var(--text-secondary); font-weight:700; margin-bottom:5px; line-height:1.45;">
            추정 매집단가 ${x.estAvgPrice.toLocaleString()}원 (괴리 ${gapStr}) · 52주 위치 ${x.pos52Pct}%
            ${x.zoneLow && x.zoneHigh ? `<br><span style="color:var(--text-muted); font-weight:600;">핵심 매집구간 ${x.zoneLow.toLocaleString()}~${x.zoneHigh.toLocaleString()}원 (${x.anchorDays || 60}일 POC+매집봉)</span>` : ""}
          </div>
          <div class="sc-meta">${tags}</div>
        </div>
      `;
    }).join("") + (list.length > 60 ? `<div style="text-align:center; font-size:11px; color:var(--text-muted); padding:6px;">상위 60종목 표시 중 (종목 필터로 추가 검색 가능)</div>` : "");

    box.querySelectorAll(".whale-item").forEach((el) => {
      el.addEventListener("click", () => {
        const codes = Array.from(box.querySelectorAll(".whale-item")).map((c) => c.dataset.wcode).filter(Boolean);
        setNavContext("매집", codes);
        openStockByCode(el.dataset.wcode);
      });
    });
  }

  function restoreWhaleSnapshot() {
    const snap = lsLoad(LS_KEYS.WHALE, null);
    if (!snap || !Array.isArray(snap.items) || !snap.items.length) return;
    state.whaleResults = snap.items;
  }

  async function startWhaleScan() {
    if (state.whaleScanning || state.scanning) {
      alert("이미 다른 스캔이 진행 중입니다. 완료 후 시도해 주세요.");
      return;
    }
    state.whaleScanning = true;
    state.whaleCancelled = false;
    state.whaleResults = [];
    renderWhaleResults();

    const btnStart = document.getElementById("btnScan");
    const btnStop = document.getElementById("btnStop");
    if (btnStart) btnStart.disabled = true;
    if (btnStop) btnStop.style.display = "inline-block";

    try {
      const mVal = (document.getElementById("selWhaleMarket") && document.getElementById("selWhaleMarket").value) || "ALL";
      const markets = mVal === "ALL" ? ["KOSPI", "KOSDAQ"] : [mVal];
      const excludePreferred = document.getElementById("chkExclPref") ? document.getElementById("chkExclPref").checked : true;

      setWhaleProgress(3, "코스피·코스닥 전종목 목록 수집 중 (시총·거래대금 무시)...");
      const allStocks = await window.SwingEngine.fetchAllKrxStocks({
        markets,
        excludePreferred,
        onProgress: (mkt, cnt) => setWhaleProgress(5, `${mkt} 전종목 수집 중... (현재 ${cnt.toLocaleString()}종목)`),
        isCancelled: () => state.whaleCancelled
      });

      if (state.whaleCancelled) {
        setWhaleProgress(0, "전종목 스캔 중지됨");
        return;
      }
      if (!allStocks.length) {
        setWhaleProgress(0, "전종목 목록을 불러오지 못했습니다.");
        return;
      }

      const total = allStocks.length;
      setWhaleProgress(10, `총 ${total.toLocaleString()}종목 전수 차트 매집 스캔 시작...`);

      let lastRenderCount = 0;
      let lastRenderTs = Date.now();

      await window.SwingEngine.runPool(
        allStocks,
        16,
        async (meta) => {
          const rows = await window.SwingEngine.fetchOhlcv(meta.code, 360);
          if (!rows || rows.length < 70) return null;
          const hit = window.SwingEngine.analyzeWhaleAccumulation(meta, rows);
          if (hit) {
            state.whaleResults.push(hit);
          }
          return null;
        },
        (done, tot) => {
          const pct = 10 + Math.round((done / tot) * 89);
          setWhaleProgress(pct, `전종목 스캔 (${done.toLocaleString()}/${tot.toLocaleString()}) · 포착 ${state.whaleResults.length}종목`);
          const now = Date.now();
          if (state.whaleResults.length !== lastRenderCount && (now - lastRenderTs > 900 || done === tot)) {
            lastRenderCount = state.whaleResults.length;
            lastRenderTs = now;
            renderWhaleResults();
          }
        },
        () => state.whaleCancelled
      );

      state.whaleResults.sort((a, b) => b.accumScore - a.accumScore || b.accumBarCount - a.accumBarCount);
      const savedAt = new Date().toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
      lsSave(LS_KEYS.WHALE, { savedAt, items: state.whaleResults.slice(0, 200) });
      recordScanPicks("WHALE", state.whaleResults);
      renderWhaleResults();

      if (state.whaleCancelled) {
        setWhaleProgress(100, `중지됨 · 포착 ${state.whaleResults.length}종목 저장`);
      } else {
        setWhaleProgress(100, `스캔 완료: 전종목 ${total.toLocaleString()}개 중 스마트머니 매집 ${state.whaleResults.length}종목 포착`);
      }
    } catch (e) {
      alert("전종목 매집 스캔 오류: " + e.message);
      setWhaleProgress(0, "오류 발생");
    } finally {
      state.whaleScanning = false;
      if (btnStart) { btnStart.disabled = false; btnStart.textContent = (SCAN_MODE_INFO[state.scanMode] || SCAN_MODE_INFO.SWING).btnText; }
      if (btnStop) btnStop.style.display = "none";
    }
  }

  // 📐 전종목 하락채널 돌파 · 수평 큰 쌍바닥 스캐너
  async function startDoubleBottomScan() {
    if (state.whaleScanning || state.scanning) {
      alert("이미 다른 스캔이 진행 중입니다. 완료 후 시도해 주세요.");
      return;
    }
    state.whaleScanning = true;
    state.whaleCancelled = false;
    state.dbResults = [];
    renderDoubleBottomResults();

    const btnStart = document.getElementById("btnScan");
    const btnStop = document.getElementById("btnStop");
    if (btnStart) btnStart.disabled = true;
    if (btnStop) btnStop.style.display = "inline-block";

    try {
      const mVal = (document.getElementById("selDbMarket") && document.getElementById("selDbMarket").value) || "ALL";
      const markets = mVal === "ALL" ? ["KOSPI", "KOSDAQ"] : [mVal];
      const excludePreferred = document.getElementById("chkExclPref") ? document.getElementById("chkExclPref").checked : true;

      setProgress(3, "코스피·코스닥 전종목 목록 수집 중 (쌍바닥·하락채널)...");
      const allStocks = await window.SwingEngine.fetchAllKrxStocks({
        markets, excludePreferred,
        onProgress: (mkt, cnt) => setProgress(5, `${mkt} 전종목 수집 중... (현재 ${cnt.toLocaleString()}종목)`),
        isCancelled: () => state.whaleCancelled
      });
      if (state.whaleCancelled) { setProgress(0, "쌍바닥 스캔 중지됨"); return; }
      if (!allStocks.length) { setProgress(0, "전종목 목록을 불러오지 못했습니다."); return; }

      const total = allStocks.length;
      setProgress(10, `총 ${total.toLocaleString()}종목 하락채널·쌍바닥 차트 스캔 시작...`);
      let lastRenderCount = 0, lastRenderTs = Date.now();

      await window.SwingEngine.runPool(
        allStocks, 16,
        async (meta) => {
          const rows = await window.SwingEngine.fetchOhlcv(meta.code, 420);
          if (!rows || rows.length < 100) return null;
          const hit = window.SwingEngine.analyzeFallingChannelBottom(meta, rows);
          if (hit) state.dbResults.push(hit);
          return null;
        },
        (done, tot) => {
          const pct = 10 + Math.round((done / tot) * 89);
          setProgress(pct, `쌍바닥 스캔 (${done.toLocaleString()}/${tot.toLocaleString()}) · 포착 ${state.dbResults.length}종목`);
          const now = Date.now();
          if (state.dbResults.length !== lastRenderCount && (now - lastRenderTs > 900 || done === tot)) {
            lastRenderCount = state.dbResults.length;
            lastRenderTs = now;
            renderDoubleBottomResults();
          }
        },
        () => state.whaleCancelled
      );

      state.dbResults.sort((a, b) => b.accumScore - a.accumScore || a.lowDiffPct - b.lowDiffPct);
      const savedAt = new Date().toLocaleString("ko-KR", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
      lsSave(LS_KEYS.DB, { savedAt, items: state.dbResults.slice(0, 200) });
      recordScanPicks("DOUBLE_BOTTOM", state.dbResults);
      renderDoubleBottomResults();
      setProgress(100, state.whaleCancelled
        ? `중지됨 · 쌍바닥 포착 ${state.dbResults.length}종목 저장`
        : `완료! 전종목 ${total.toLocaleString()}개 중 하락채널·쌍바닥 ${state.dbResults.length}종목 포착`);
    } catch (e) {
      alert("쌍바닥 스캔 오류: " + e.message);
      setProgress(0, "오류 발생");
    } finally {
      state.whaleScanning = false;
      if (btnStart) { btnStart.disabled = false; btnStart.textContent = (SCAN_MODE_INFO[state.scanMode] || SCAN_MODE_INFO.SWING).btnText; }
      if (btnStop) btnStop.style.display = "none";
    }
  }

  function restoreDbSnapshot() {
    const snap = lsLoad(LS_KEYS.DB, null);
    if (!snap || !Array.isArray(snap.items) || !snap.items.length) return;
    state.dbResults = snap.items;
  }

  if (document.getElementById("selWhaleFilter")) {
    document.getElementById("selWhaleFilter").addEventListener("change", renderInlineScanResults);
  }
  if (document.getElementById("selDbFilter")) {
    document.getElementById("selDbFilter").addEventListener("change", renderInlineScanResults);
  }
  if (document.getElementById("inpWhaleSearch")) {
    document.getElementById("inpWhaleSearch").addEventListener("input", renderInlineScanResults);
  }

  // 🚨 포착 종목(세력매집/쌍바닥) 1초 지뢰 · 오버행(적자/유증/CB 등) 일괄 검증
  if (document.getElementById("btnVerifyWhaleMines")) {
    document.getElementById("btnVerifyWhaleMines").addEventListener("click", async () => {
      const btn = document.getElementById("btnVerifyWhaleMines");
      const list = state.scanMode === "DOUBLE_BOTTOM" ? (state.dbResults || []) : (state.whaleResults || []);
      if (!list.length) return;
      btn.disabled = true;
      btn.textContent = "검증중...";
      const MINE_KW = ["유상증자", "유증", "전환사채", "CB", "BW", "감자", "관리종목", "상장폐지", "횡령", "배임", "영업적자", "적자전환", "거래정지", "불성실", "오버행", "어닝쇼크"];
      try {
        const targets = list.slice(0, 15);
        await window.SwingEngine.runPool(targets, 6, async (item) => {
          const risks = [];
          try {
            const [fnd, news] = await Promise.all([
              window.SwingEngine.fetchFundamentals(item.code),
              window.SwingEngine.fetchStockNews(item.code, 5)
            ]);
            if (fnd && fnd.isProfitable === false) risks.push("영업적자");
            const foundKw = new Set();
            for (const n of (news || [])) {
              const hay = `${n.title || ""} ${n.summary || ""}`;
              for (const kw of MINE_KW) if (hay.includes(kw)) foundKw.add(kw);
            }
            for (const kw of [...foundKw].slice(0, 3)) risks.push(kw);
          } catch (_) {}
          item.mineCheck = { ok: risks.length === 0, risks };
          return null;
        });
        renderInlineScanResults();
        const badCnt = targets.filter((x) => x.mineCheck && !x.mineCheck.ok).length;
        if (window.AndroidBridge && window.AndroidBridge.showToast) {
          window.AndroidBridge.showToast(`상위 ${targets.length}종목 점검 완료 (리스크 유의 ${badCnt}건)`);
        }
      } finally {
        btn.disabled = false;
        btn.textContent = "재무 리스크 점검";
      }
    });
  }

  // ==================================================================
  // [SECTION 7] 추천 탭 프리셋/상세 필터 · 포트폴리오 백테스트 · 1:1 종목 비교
  // ==================================================================
  document.getElementById("btnToggleFilter").addEventListener("click", (e) => {
    const body = document.getElementById("filterBody");
    const open = body.style.display !== "none";
    body.style.display = open ? "none" : "block";
    e.target.textContent = open ? "상세 필터 ▾" : "상세 필터 ▴";
  });

  ["selStrategy", "rngScore", "chkEliteOnly", "fltRealDouble", "fltBreakIgn", "fltPullbackBase", "fltVcpHigh", "fltDante", "fltStrongTrend", "fltSector", "fltSafeValue", "inpListSearch", "selSort"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", () => {
      if (id === "rngScore") document.getElementById("lblMinScore").textContent = `최소 종합점수: ${el.value}점`;
      applyFilters();
    });
    el.addEventListener("change", applyFilters);
  });

  function resetAllFilterInputs() {
    document.getElementById("selStrategy").value = "ALL";
    document.getElementById("rngScore").value = "0";
    document.getElementById("lblMinScore").textContent = "최소 종합점수: 0점";
    ["fltRealDouble", "fltBreakIgn", "fltPullbackBase", "fltVcpHigh", "fltDante", "fltStrongTrend", "fltSector", "fltSafeValue"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    document.getElementById("inpListSearch").value = "";
    state.activePreset = "ALL";
  }

  document.getElementById("btnResetFlt").addEventListener("click", () => {
    resetAllFilterInputs();
    if (document.getElementById("chkEliteOnly")) document.getElementById("chkEliteOnly").checked = true;
    document.querySelectorAll(".preset-pill").forEach((p) => p.classList.toggle("active", p.dataset.preset === "ALL"));
    applyFilters();
  });

  // ⚡ 핵심 6대 원클릭 프리셋
  document.querySelectorAll(".preset-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      document.querySelectorAll(".preset-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
      resetAllFilterInputs();
      const pr = pill.dataset.preset;
      state.activePreset = pr;
      if (pr === "REAL_DOUBLE") document.getElementById("fltRealDouble").checked = true;
      else if (pr === "BREAK_IGN") document.getElementById("fltBreakIgn").checked = true;
      else if (pr === "PULLBACK") document.getElementById("fltPullbackBase").checked = true;
      else if (pr === "VCP_HIGH") document.getElementById("fltVcpHigh").checked = true;
      else if (pr === "SAFE_VAL") document.getElementById("fltSafeValue").checked = true;
      applyFilters();
    });
  });

  // 📊 멀티종목 포트폴리오 1년 백테스트 모달 (시총상위 고정풀 vs 필터풀 + 수익곡선 vs KOSPI + 전/후반기 검증)
  function buildEquitySvg(curve) {
    if (!curve || curve.length < 2) return "";
    const W = 310, H = 108, pL = 34, pR = 8, pT = 10, pB = 18;
    const vals = [];
    for (const c of curve) { vals.push(c.eqPct, c.benchPct); }
    let mn = Math.min(0, ...vals), mx = Math.max(5, ...vals);
    if (mx - mn < 5) { mx += 3; mn -= 2; }
    const xOf = (idx) => pL + (idx / (curve.length - 1)) * (W - pL - pR);
    const yOf = (v) => pT + (1 - (v - mn) / (mx - mn)) * (H - pT - pB);
    const eqPts = curve.map((c, i) => `${xOf(i).toFixed(1)},${yOf(c.eqPct).toFixed(1)}`).join(" ");
    const bnPts = curve.map((c, i) => `${xOf(i).toFixed(1)},${yOf(c.benchPct).toFixed(1)}`).join(" ");
    const y0 = yOf(0).toFixed(1);
    const lastEq = curve[curve.length - 1].eqPct;
    const eqClr = lastEq >= 0 ? "#C59B5F" : "#D92D20";
    return `
      <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; background:var(--bg-subtle); border:1px solid var(--border-subtle); border-radius:8px; margin-bottom:8px;">
        <line x1="${pL}" y1="${y0}" x2="${W - pR}" y2="${y0}" stroke="var(--border-strong)" stroke-dasharray="3,2" stroke-width="1"/>
        <text x="${pL - 3}" y="${pT + 7}" font-size="8.5" fill="var(--text-muted)" text-anchor="end">${mx.toFixed(0)}%</text>
        <text x="${pL - 3}" y="${y0}" font-size="8.5" fill="var(--text-muted)" text-anchor="end">0%</text>
        <text x="${pL - 3}" y="${H - pB}" font-size="8.5" fill="var(--text-muted)" text-anchor="end">${mn.toFixed(0)}%</text>
        <polyline fill="none" stroke="var(--text-faint)" stroke-width="1.4" stroke-dasharray="4,2" points="${bnPts}"/>
        <polyline fill="none" stroke="${eqClr}" stroke-width="2" points="${eqPts}"/>
        <text x="${pL + 4}" y="${H - 4}" font-size="8.5" fill="${eqClr}" font-weight="700">━ 포트폴리오 (${lastEq >= 0 ? "+" : ""}${lastEq}%)</text>
        <text x="${W - pR}" y="${H - 4}" font-size="8.5" fill="var(--text-muted)" text-anchor="end">┈ KOSPI (${curve[curve.length - 1].benchPct >= 0 ? "+" : ""}${curve[curve.length - 1].benchPct}%)</text>
      </svg>`;
  }

  function openPortfolioBacktestModal(poolMode = "MCAP") {
    const allValid = state.allResults.filter((r) => r.rows && r.rows.length >= 70 && r.ind);
    const filtValid = state.filtered.filter((r) => r.rows && r.rows.length >= 70 && r.ind);
    if (!allValid.length) {
      alert("포트폴리오 백테스트는 실시간 스캔 완료 후 실행할 수 있습니다.\n[시장·스캔] 탭에서 스캔을 먼저 실행해 주세요!");
      return;
    }
    const pool = poolMode === "MCAP"
      ? [...allValid].sort((a, b) => (b.meta.marketCapEok || 0) - (a.meta.marketCapEok || 0)).slice(0, 80)
      : (filtValid.length ? filtValid : allValid).slice(0, 50);

    const pb = window.SwingEngine.runPortfolioBacktest(pool, {
      maxSlots: 5,
      mode: state.btMode,
      feePct: 0.45,
      entryTiming: "NEXT_OPEN",
      useMarketFilter: true,
      marketFilterMaps: state.marketFilterMaps,
      benchmarkRows: state.kospiRows
    });
    const cumCls = pb.cumReturnPct >= 0 ? "up" : "down";
    const pfClr = pb.profitFactor >= 1.5 ? "#059669" : pb.profitFactor >= 1.0 ? "#2563EB" : "#DC2626";
    const alphaTxt = pb.alphaPct !== null
      ? `<span class="${pb.alphaPct >= 0 ? "up" : "down"}" style="font-weight:800;">초과수익(Alpha) ${pb.alphaPct >= 0 ? "+" : ""}${pb.alphaPct}%p</span> (KOSPI ${pb.benchmarkReturnPct >= 0 ? "+" : ""}${pb.benchmarkReturnPct}%)`
      : "지수 벤치마크 준비중";
    const h1 = pb.halfSplit.h1, h2 = pb.halfSplit.h2;
    const contribHtml = pb.topContributors.length
      ? pb.topContributors.map((c) => `<span class="tag">${c.name} (${c.count}회 · <b class="${c.sumRet >= 0 ? "up" : "down"}">${c.sumRet >= 0 ? "+" : ""}${c.sumRet}%</b>)</span>`).join("")
      : `<span style="color:#64748B;">체결 이력 없음</span>`;
    const recHtml = pb.recentTrades.length
      ? `<table class="sup-tbl"><thead><tr><th>진입일</th><th>종목</th><th>전략</th><th>수익률</th></tr></thead><tbody>` +
        pb.recentTrades.map((t) => `<tr><td>${t.entryDate.slice(2)}</td><td style="font-weight:700;">${t.name}</td><td>${t.type}</td><td class="${t.returnPct >= 0 ? "up" : "down"}"><b>${t.returnPct >= 0 ? "+" : ""}${t.returnPct}%</b></td></tr>`).join("") +
        `</tbody></table>`
      : `<p style="color:#64748B;">최근 1년간 체결된 거래가 없습니다.</p>`;

    document.getElementById("modalTitle").textContent = `포트폴리오 1년 백테스트 (${pb.stockCount}종목)`;
    document.getElementById("modalBody").innerHTML = `
      <div class="row" style="gap:6px; margin-bottom:8px;">
        <button class="news-tab ${poolMode === "MCAP" ? "active" : ""}" data-pbpool="MCAP" style="flex:1; padding:5px 6px; font-size:11px;">시총상위 고정풀 (편향 제거)</button>
        <button class="news-tab ${poolMode === "FILTER" ? "active" : ""}" data-pbpool="FILTER" style="flex:1; padding:5px 6px; font-size:11px;">현재 필터 상위 50</button>
      </div>
      <p class="g-meta">최대 ${pb.maxSlots}종목 동시보유 · 익일 시가 · 비용 ${pb.feePct}% · 약세장 ${pb.marketBlockedCount || 0}건 제한 · ${alphaTxt}</p>
      ${buildEquitySvg(pb.equityCurve)}
      <div class="bt-grid" style="margin-bottom:8px;">
        <div class="bt-box"><div class="lbl">1년 누적수익</div><div class="val ${cumCls}">${pb.cumReturnPct >= 0 ? "+" : ""}${pb.cumReturnPct}%</div></div>
        <div class="bt-box"><div class="lbl">승률 (${pb.totalTrades}회)</div><div class="val" style="color:var(--brand-gold-deep);">${pb.winRate}%</div></div>
        <div class="bt-box"><div class="lbl">손익비(PF)</div><div class="val" style="color:${pfClr};">${pb.profitFactor}</div></div>
        <div class="bt-box"><div class="lbl">MDD / 샤프</div><div class="val" style="font-size:11.5px;"><span class="down">-${pb.mddPct}%</span> / ${pb.sharpe}</div></div>
      </div>
      <div class="row" style="gap:6px; margin-bottom:10px; font-size:11.5px;">
        <div class="bt-box" style="flex:1; padding:6px;"><div class="lbl">전반기 (Walk-Forward 1)</div><div class="val ${h1.cumRet >= 0 ? "up" : "down"}" style="font-size:12px;">${h1.cumRet >= 0 ? "+" : ""}${h1.cumRet}% <span style="font-size:10px; color:var(--text-muted);">(승률 ${h1.winRate}% · ${h1.count}회)</span></div></div>
        <div class="bt-box" style="flex:1; padding:6px;"><div class="lbl">후반기 (Walk-Forward 2)</div><div class="val ${h2.cumRet >= 0 ? "up" : "down"}" style="font-size:12px;">${h2.cumRet >= 0 ? "+" : ""}${h2.cumRet}% <span style="font-size:10px; color:var(--text-muted);">(승률 ${h2.winRate}% · ${h2.count}회)</span></div></div>
      </div>
      <div class="g-sec">
        <h4>수익 기여 상위 종목</h4>
        <div class="sc-meta" style="margin-top:4px;">${contribHtml}</div>
      </div>
      <div class="g-sec">
        <h4>최근 포트폴리오 체결 이력</h4>
        ${recHtml}
      </div>
    `;
    document.getElementById("guideModal").classList.add("open");
    document.getElementById("modalBody").querySelectorAll("[data-pbpool]").forEach((b) => {
      b.addEventListener("click", () => openPortfolioBacktestModal(b.dataset.pbpool));
    });
  }

  document.getElementById("btnPortBt").addEventListener("click", () => openPortfolioBacktestModal("MCAP"));

  // ⚖️ 후보 종목 1:1 비교 (VS 비교 모드)
  async function ensureFullAnalysis(codeOrQuery) {
    const q = String(codeOrQuery || "").trim();
    if (!q) return null;
    const cached = state.byCode.get(q.toUpperCase());
    if (cached && !cached.isSnapshot && cached.rows && cached.rows.length && cached.supply && cached.fundamental) {
      return cached;
    }
    const meta = cached ? cached.meta : await window.SwingEngine.searchSingleStock(q);
    if (!meta) return null;
    const [rows, sup, fnd] = await Promise.all([
      cached && cached.rows && cached.rows.length ? Promise.resolve(cached.rows) : window.SwingEngine.fetchOhlcv(meta.code, 460),
      cached && cached.supply ? Promise.resolve(cached.supply) : window.SwingEngine.fetchSupplyDemand(meta.code),
      cached && cached.fundamental ? Promise.resolve(cached.fundamental) : window.SwingEngine.fetchFundamentals(meta.code)
    ]);
    if (!rows || rows.length < 5) return null;
    let rs = cached && cached.rsRating ? cached.rsRating : 50;
    if (!cached || !cached.rsRating) {
      const kp = state.kospiRows && state.kospiRows.length ? state.kospiRows : await window.SwingEngine.fetchOhlcv("KOSPI", 460);
      const diff = window.SwingEngine.computeRsRawScore(rows) - (kp ? window.SwingEngine.computeRsRawScore(kp) : 0);
      rs = Math.max(1, Math.min(99, Math.round(50 + diff * 1.1)));
    }
    const full = window.SwingEngine.analyzeStock(meta, rows, rs, sup, fnd, {
      leadingSector: state.leadingSectorMap.get(meta.code) || null
    });
    state.byCode.set(meta.code, full);
    const idx = state.allResults.findIndex((x) => x.meta.code === meta.code);
    if (idx >= 0) state.allResults[idx] = full; else state.allResults.unshift(full);
    return full;
  }

  function getCompareCandidateList() {
    const map = new Map();
    const add = (code, name, score) => {
      if (!code || map.has(code)) return;
      map.set(code, { code, name: name || code, score: score || 0 });
    };
    state.filtered.slice(0, 40).forEach((r) => add(r.meta.code, r.meta.name, r.totalScore));
    state.allResults.slice(0, 40).forEach((r) => add(r.meta.code, r.meta.name, r.totalScore));
    state.holdings.forEach((h) => add(h.code, h.name, 0));
    state.watchlist.forEach((w) => add(w.code, w.name, w.score));
    return [...map.values()];
  }

  async function openCompareModal(codeA, codeB) {
    const cands = getCompareCandidateList();
    let selA = codeA || (cands[0] && cands[0].code) || "";
    let selB = codeB || (cands.find((x) => x.code !== selA) && cands.find((x) => x.code !== selA).code) || "";

    const modal = document.getElementById("guideModal");
    document.getElementById("modalTitle").textContent = "종목 1:1 정량 비교 (VS)";
    const optsHtml = (selectedCode) => cands.length
      ? cands.map((c) => `<option value="${c.code}" ${c.code === selectedCode ? "selected" : ""}>${c.name}${c.score ? ` (${c.score}점)` : ""}</option>`).join("")
      : `<option value="">종목 검색으로 추가</option>`;

    document.getElementById("modalBody").innerHTML = `
      <div class="row" style="gap:6px; margin-bottom:6px;">
        <select id="cmpSelA" style="flex:1; font-size:12px;">${optsHtml(selA)}</select>
        <span style="font-weight:900; color:var(--brand-gold-deep); font-size:12px;">VS</span>
        <select id="cmpSelB" style="flex:1; font-size:12px;">${optsHtml(selB)}</select>
      </div>
      <div class="row" style="gap:5px; margin-bottom:10px;">
        <input type="text" id="cmpAddInput" placeholder="비교할 종목명/코드 입력 → 우측 적용" style="flex:1; font-size:12px; padding:6px 8px;" />
        <button class="btn btn-sm btn-primary" id="cmpAddBtn" style="white-space:nowrap;">비교 적용</button>
      </div>
      <div id="cmpResultArea" style="text-align:center; padding:18px 6px; color:var(--text-muted); font-size:12px;">두 종목의 팩터 지표를 비교하는 중...</div>
    `;
    modal.classList.add("open");

    async function renderComparison(cA, cB) {
      const area = document.getElementById("cmpResultArea");
      if (!cA || !cB || cA === cB) {
        area.innerHTML = `<div style="padding:16px; color:var(--text-muted);">서로 다른 두 종목을 선택하거나 상단 입력창에서 비교 종목을 지정해 주세요.</div>`;
        return;
      }
      area.innerHTML = `<div style="padding:18px; color:var(--text-muted);">두 종목의 추세·수급·재무·1년 백테스트를 정량 비교 중...</div>`;
      const [a, b] = await Promise.all([ensureFullAnalysis(cA), ensureFullAnalysis(cB)]);
      if (!a || !b) {
        area.innerHTML = `<div style="padding:16px; color:var(--krx-up);">종목 데이터를 불러오지 못했습니다. 종목명이나 코드를 확인해 주세요.</div>`;
        return;
      }

      const btOpt = (st) => ({
        mode: "TRAIL", feePct: 0.45, entryTiming: "NEXT_OPEN", useMarketFilter: true,
        marketFilterMap: state.marketFilterMaps ? (state.marketFilterMaps[st.meta.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI"] || state.marketFilterMaps.KOSPI) : null
      });
      const btA = window.SwingEngine.runSwingBacktest(a.rows, a.ind, btOpt(a));
      const btB = window.SwingEngine.runSwingBacktest(b.rows, b.ind, btOpt(b));

      let winsA = 0, winsB = 0;
      const row = (label, txtA, txtB, numA, numB, lowerBetter = false) => {
        let win = 0; // 1 = A, 2 = B
        if (numA !== null && numB !== null && isFinite(numA) && isFinite(numB) && numA !== numB) {
          win = lowerBetter ? (numA < numB ? 1 : 2) : (numA > numB ? 1 : 2);
          if (win === 1) winsA++; else winsB++;
        }
        const stA = win === 1 ? "background:var(--sem-ok-bg); color:var(--sem-ok); font-weight:800;" : "";
        const stB = win === 2 ? "background:var(--sem-ok-bg); color:var(--sem-ok); font-weight:800;" : "";
        return `<tr>
          <td style="font-weight:700; color:var(--text-secondary); background:var(--bg-subtle); text-align:left; padding:6px;">${label}</td>
          <td style="padding:6px; ${stA}">${win === 1 ? "우위 · " : ""}${txtA}</td>
          <td style="padding:6px; ${stB}">${win === 2 ? "우위 · " : ""}${txtB}</td>
        </tr>`;
      };

      const supA = a.instMcapPct !== null && a.instMcapPct !== undefined ? a.instMcapPct : (a.supply ? (a.supply.foreign5dEok + a.supply.organ5dEok) / 100 : null);
      const supB = b.instMcapPct !== null && b.instMcapPct !== undefined ? b.instMcapPct : (b.supply ? (b.supply.foreign5dEok + b.supply.organ5dEok) / 100 : null);
      const supTxt = (st) => st.instMcapPct !== null && st.instMcapPct !== undefined
        ? `시총 ${st.instMcapPct >= 0 ? "+" : ""}${st.instMcapPct.toFixed(2)}%`
        : (st.supply ? st.supply.summaryText : "-");
      const fundTxt = (st) => {
        if (!st.fundamental || !st.fundamental.latestQuarter) return "미확인";
        const y = st.fundamental.opIncomeYoy !== null ? `영익 ${st.fundamental.opIncomeYoy >= 0 ? "+" : ""}${st.fundamental.opIncomeYoy}%` : "";
        return `${st.isMineFree === false ? "유의" : "양호"} ${y}`.trim();
      };
      const fundNum = (st) => (st.isMineFree === false ? -999 : (st.fundamental && st.fundamental.opIncomeYoy !== null ? st.fundamental.opIncomeYoy : 0));

      const rowsHtml = [
        row("종합 점수", `${a.grade} (${a.totalScore}점)`, `${b.grade} (${b.totalScore}점)`, a.totalScore, b.totalScore),
        row("전략 · 주봉", `${a.strategyType} · ${a.weeklyBull ? "정배열" : "조정"}`, `${b.strategyType} · ${b.weeklyBull ? "정배열" : "조정"}`, a.weeklyBull ? 1 : 0, b.weeklyBull ? 1 : 0),
        row("상대강도 RS", `${a.rsRating} (고점 ${a.dist52wHigh}%)`, `${b.rsRating} (고점 ${b.dist52wHigh}%)`, a.rsRating, b.rsRating),
        row("미너비니", `${a.minerviniPassed}/8${a.isVcp ? " · VCP" : ""}`, `${b.minerviniPassed}/8${b.isVcp ? " · VCP" : ""}`, a.minerviniPassed + (a.isVcp ? 0.5 : 0), b.minerviniPassed + (b.isVcp ? 0.5 : 0)),
        row("손절 리스크", `-${a.tradePlan.riskPct}%`, `-${b.tradePlan.riskPct}%`, a.tradePlan.riskPct, b.tradePlan.riskPct, true),
        row("1년 백테스트", `${btA.cumReturnPct >= 0 ? "+" : ""}${btA.cumReturnPct}% (PF ${btA.profitFactor})`, `${btB.cumReturnPct >= 0 ? "+" : ""}${btB.cumReturnPct}% (PF ${btB.profitFactor})`, btA.cumReturnPct, btB.cumReturnPct),
        row("백테스트 MDD", `-${btA.mddPct}% (승률 ${btA.winRate}%)`, `-${btB.mddPct}% (승률 ${btB.winRate}%)`, btA.mddPct, btB.mddPct, true),
        row("5일 수급강도", supTxt(a), supTxt(b), supA, supB),
        row("재무 건전성", fundTxt(a), fundTxt(b), fundNum(a), fundNum(b)),
        row("거래대금", `${Math.round(a.tradingValueEok).toLocaleString()}억`, `${Math.round(b.tradingValueEok).toLocaleString()}억`, a.tradingValueEok, b.tradingValueEok)
      ].join("");

      const winner = winsA > winsB ? a : winsB > winsA ? b : (a.totalScore >= b.totalScore ? a : b);
      const safer = a.tradePlan.riskPct <= b.tradePlan.riskPct ? a : b;
      const verdictTxt = winsA === winsB
        ? `두 종목이 <b>${winsA} : ${winsB}</b>로 균형을 이룹니다. 리스크 관리 측면은 <b>${safer.meta.name}</b>(-${safer.tradePlan.riskPct}%), 종합 점수는 <b>${winner.meta.name}</b>(${winner.totalScore}점)이 우위입니다.`
        : `<b>${winner.meta.name}</b>이(가) <b>${Math.max(winsA, winsB)} : ${Math.min(winsA, winsB)}</b> 지표 우위를 기록했습니다.${safer.meta.code !== winner.meta.code ? ` (단, 손절 폭은 <b>${safer.meta.name}</b> -${safer.tradePlan.riskPct}%가 더 짧습니다.)` : " (추세 및 리스크 지표 동시 우위)"}`;

      area.innerHTML = `
        <div class="panel-gold" style="font-size:12px; text-align:left; margin-bottom:8px; line-height:1.5;">
          <b>정량 비교 결론:</b> ${verdictTxt}
        </div>
        <table class="sup-tbl" style="font-size:11.5px; margin-bottom:10px;">
          <thead>
            <tr>
              <th style="width:26%; text-align:left;">팩터</th>
              <th style="width:37%;">${a.meta.name}<br><span style="font-size:10px; font-weight:500;">${Math.round(a.meta.closePrice).toLocaleString()}원</span></th>
              <th style="width:37%;">${b.meta.name}<br><span style="font-size:10px; font-weight:500;">${Math.round(b.meta.closePrice).toLocaleString()}원</span></th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div class="row" style="gap:6px;">
          <button class="btn btn-sm" id="btnCmpGoA" style="flex:1;">${a.meta.name} 상세 진단</button>
          <button class="btn btn-sm" id="btnCmpGoB" style="flex:1;">${b.meta.name} 상세 진단</button>
        </div>
      `;
      document.getElementById("btnCmpGoA").addEventListener("click", () => { modal.classList.remove("open"); selectStock(a); switchTab("detail"); });
      document.getElementById("btnCmpGoB").addEventListener("click", () => { modal.classList.remove("open"); selectStock(b); switchTab("detail"); });
    }

    const selAEl = document.getElementById("cmpSelA");
    const selBEl = document.getElementById("cmpSelB");
    selAEl.addEventListener("change", () => renderComparison(selAEl.value, selBEl.value));
    selBEl.addEventListener("change", () => renderComparison(selAEl.value, selBEl.value));
    document.getElementById("cmpAddBtn").addEventListener("click", async () => {
      const q = document.getElementById("cmpAddInput").value.trim();
      if (!q) return;
      const found = await ensureFullAnalysis(q);
      if (!found) { alert(`'${q}' 종목을 찾을 수 없습니다.`); return; }
      if (![...selBEl.options].some((o) => o.value === found.meta.code)) {
        const opt = new Option(`${found.meta.name} (${found.totalScore}점)`, found.meta.code);
        selBEl.add(opt, 0);
        selAEl.add(new Option(`${found.meta.name} (${found.totalScore}점)`, found.meta.code), 0);
      }
      selBEl.value = found.meta.code;
      document.getElementById("cmpAddInput").value = "";
      renderComparison(selAEl.value, selBEl.value);
    });

    renderComparison(selA, selB);
  }

  document.getElementById("btnOpenCompare").addEventListener("click", () => openCompareModal());
  document.getElementById("btnDetailCompare").addEventListener("click", () => {
    if (state.selected) openCompareModal(state.selected.meta.code);
  });

  document.getElementById("btnShareList").addEventListener("click", () => {
    if (!state.filtered.length) return alert("공유할 추천 종목이 없습니다.");
    const lines = ["[LDH투자 스윙 추천 종목 TOP 15]"];
    state.filtered.slice(0, 15).forEach((r, idx) => {
      const tp = r.tradePlan;
      lines.push(`${idx + 1}. [${r.grade}/${r.totalScore}점] ${r.meta.name}(${r.meta.code}) ${r.strategyType} | 현재 ${Math.round(r.meta.closePrice).toLocaleString()}원(${r.meta.changeRate >= 0 ? "+" : ""}${r.meta.changeRate}%) | RS ${r.rsRating} | 손절 ${tp.stopLoss.toLocaleString()}(-${tp.riskPct}%) / 1차 ${tp.target1.toLocaleString()}`);
    });
    const text = lines.join("\n");
    if (window.AndroidBridge && typeof window.AndroidBridge.shareText === "function") {
      window.AndroidBridge.shareText("LDH투자 스윙 추천", text);
    } else {
      safeCopyText("LDH투자 스윙 추천", text, "추천 종목 리포트가 클립보드에 복사되었습니다.");
    }
  });

  function applyFilters() {
    const strat = document.getElementById("selStrategy").value;
    const minScore = Number(document.getElementById("rngScore").value) || 0;
    const kw = document.getElementById("inpListSearch").value.trim().toLowerCase();
    const sortBy = document.getElementById("selSort").value;

    const eliteOnly = document.getElementById("chkEliteOnly") && document.getElementById("chkEliteOnly").checked;
    const isBreakGroup = (r) => r.isIgnitionBar || r.isPocketPivot || r.isApLeader || r.strategyType === "돌파형" || r.strategyType === "VCP돌파";
    const isPullGroup = (r) => r.strategyType === "눌림목형" || r.isCubeBase;
    const isVcpGroup = (r) => r.isVcp || r.isHighTightFlag || r.isNearHigh52;
    const isTrendGroup = (r) => r.stage === 2 && r.rsRating >= 70 && (r.weeklyBull || r.minerviniPassed >= 6);
    const isRealDbl = (r) => r.isRealDoubleBuy || r.isConsecDoubleBuy;
    const isSafeGroup = (r) => r.isMineFree !== false && (r.isTurnaround || r.isKimValue || (r.fundScore >= 5));
    const getProb = (r) => {
      if (r.probUp !== undefined) return { up: r.probUp, ev: r.probEv ?? 0 };
      if (r.rows && r.ind) {
        try {
          const p = window.SwingEngine.computeChartProbability(r, null, state.marketRegime);
          r.probUp = p.upProb;
          r.probEv = p.expectedValuePct;
          return { up: r.probUp, ev: r.probEv };
        } catch (_) {}
      }
      return { up: 0, ev: -1 };
    };

    let list = state.allResults.filter((r) => {
      if (r.totalScore < minScore) return false;
      if (kw && !r.meta.name.toLowerCase().includes(kw) && !r.meta.code.includes(kw)) return false;
      if (state.activePreset === "HIGH_PROB") {
        const pr = getProb(r);
        if (r.isMineFree === false || pr.up < 70 || pr.ev <= 0) return false;
      } else if (state.activePreset === "ABOVE_MA10") {
        const is10 = r.aboveMa10 !== undefined ? (r.aboveMa10 && r.ma10Rising !== false) : (r.rows && r.ind && r.ind.ma10 ? r.meta.closePrice >= r.ind.ma10[r.rows.length - 1] : false);
        if (!is10 || r.isMineFree === false) return false;
      } else if (eliteOnly && !kw && (r.totalScore < 55 || r.stage === 4)) {
        return false;
      }
      if (strat === "BREAK_IGN" && !isBreakGroup(r)) return false;
      if (strat === "PULLBACK" && !isPullGroup(r)) return false;
      if (strat === "VCP_HIGH" && !isVcpGroup(r)) return false;
      if (strat === "EP" && !r.isEp) return false;
      if (strat === "DANTE" && !r.isDanteBowl) return false;
      if (document.getElementById("fltRealDouble").checked && !isRealDbl(r)) return false;
      if (document.getElementById("fltBreakIgn").checked && !isBreakGroup(r)) return false;
      if (document.getElementById("fltPullbackBase").checked && !isPullGroup(r)) return false;
      if (document.getElementById("fltVcpHigh").checked && !isVcpGroup(r)) return false;
      if (document.getElementById("fltDante").checked && !r.isDanteBowl) return false;
      if (document.getElementById("fltStrongTrend").checked && !isTrendGroup(r)) return false;
      if (document.getElementById("fltSector").checked && !r.leadingSector) return false;
      if (document.getElementById("fltSafeValue").checked && !isSafeGroup(r)) return false;
      return true;
    });

    if (state.activePreset === "HIGH_PROB") list.sort((a, b) => (b.probUp || 0) - (a.probUp || 0) || (b.probEv || 0) - (a.probEv || 0));
    else if (sortBy === "score") list.sort((a, b) => b.totalScore - a.totalScore);
    else if (sortBy === "rs") list.sort((a, b) => b.rsRating - a.rsRating);
    else if (sortBy === "tval") list.sort((a, b) => b.tradingValueEok - a.tradingValueEok);
    else if (sortBy === "chg") list.sort((a, b) => b.meta.changeRate - a.meta.changeRate);
    else if (sortBy === "risk") list.sort((a, b) => a.tradePlan.riskPct - b.tradePlan.riskPct);

    state.filtered = list;
    document.getElementById("listCountLbl").textContent = `선별 종목 ${list.length}건 (전체 ${state.allResults.length}건)`;

    const box = document.getElementById("stockListContainer");
    if (!list.length) {
      const emptyMsg = state.activePreset === "HIGH_PROB"
        ? "현재 <b>상승 확률 70% 이상 + 재무건전성 + 기대값(+)</b> 기준을 동시에 충족하는 종목이 없습니다.<br><span style='font-size:11.5px; color:var(--text-muted);'>무리한 진입을 제한하는 방어 구간입니다. 장중 재스캔하거나 관망을 권장합니다.</span>"
        : (state.allResults.length ? "설정한 필터 조건에 부합하는 종목이 없습니다." : "먼저 [시장·스캔] 탭에서 유니버스 스캔을 실행해 주세요.");
      box.innerHTML = `<div class="empty-box">${emptyMsg}</div>`;
      return;
    }

    box.innerHTML = list.slice(0, 100).map((r) => {
      const m = r.meta;
      const chgCls = m.changeRate >= 0 ? "up" : "down";
      const sign = m.changeRate >= 0 ? "+" : "";
      const starred = isWatched(m.code);
      const isHeld = state.holdings.some((h) => h.code === m.code);
      return `
        <div class="stock-card" data-code="${m.code}">
          <div class="sc-top">
            <div class="sc-left">
              <button class="star-btn ${starred ? "on" : ""}" data-starcode="${m.code}">${starred ? "★" : "☆"}</button>
              <span class="grade-pill grade-${r.grade}">${r.grade}</span>
              <div>
                <div class="sc-name">${m.name} <span style="font-size:12px; color:var(--brand-gold-deep);">${r.totalScore}점</span> ${isHeld ? `<span class="tag tag-strat" style="font-size:10px;padding:1px 5px;">보유중</span>` : ""}</div>
                <div class="sc-code">${m.code} · ${m.market} · 거래대금 ${Math.round(r.tradingValueEok).toLocaleString()}억</div>
              </div>
            </div>
            <div class="sc-price">
              <div>${Math.round(m.closePrice).toLocaleString()}원</div>
              <div class="idx-chg ${chgCls}">${sign}${m.changeRate.toFixed(2)}%</div>
            </div>
          </div>
          <div class="sc-meta">${(() => {
            const tags = [`<span class="tag tag-strat">${r.strategyType}</span>`, `<span class="tag">RS ${r.rsRating}</span>`, `<span class="tag tag-risk">리스크 -${r.tradePlan.riskPct}%</span>`];
            if (r.probUp >= 70) tags.unshift(`<span class="tag tag-strat" style="font-weight:800;">확률 ${r.probUp}%</span>`);
            else if (r.probUp >= 65) tags.unshift(`<span class="tag tag-sup" style="font-weight:800;">확률 ${r.probUp}%</span>`);
            if (r.isRealDoubleBuy) tags.unshift(`<span class="tag tag-sup">메이저동반</span>`);
            else if (r.isConsecDoubleBuy) tags.unshift(`<span class="tag tag-sup">연속동반매수</span>`);
            if (r.isMineFree === false) tags.push(`<span class="tag tag-risk">재무유의</span>`);
            const extra = Math.max(0, tags.length - 3);
            return tags.slice(0, 3).join("") + (extra ? `<span class="tag" style="color:var(--text-muted);">+${extra}</span>` : "");
          })()}</div>
        </div>`;
    }).join("");

    box.querySelectorAll("[data-starcode]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const item = state.byCode.get(btn.dataset.starcode);
        if (item) { toggleWatch(item); applyFilters(); }
      });
    });

    box.querySelectorAll(".stock-card").forEach((el) => {
      el.addEventListener("click", async () => {
        const code = el.dataset.code;
        let item = state.byCode.get(code);
        if (!item) return;
        setNavContext("추천", state.filtered.map((r) => r.meta && r.meta.code).filter(Boolean));
        if (item.isSnapshot || !item.rows) {
          await openStockByCode(code);
          return;
        }
        selectStock(item);
        switchTab("detail");
        if (!item.supply) {
          const [sup, fnd] = await Promise.all([
            window.SwingEngine.fetchSupplyDemand(code),
            window.SwingEngine.fetchFundamentals(code)
          ]);
          item = window.SwingEngine.analyzeStock(item.meta, item.rows, item.rsRating, sup, fnd, {
            leadingSector: state.leadingSectorMap.get(code) || null
          });
          state.byCode.set(code, item);
          const i = state.allResults.findIndex((x) => x.meta.code === code);
          if (i >= 0) state.allResults[i] = item;
          if (state.selected && state.selected.meta.code === code) selectStock(item);
          applyFilters();
        }
      });
    });
  }

  // ==================================================================
  // [SECTION 8] 종목 상세 분석(퀀트 예측 · 3중 MTF 타점 · 백테스트 · 호가/VWAP · 차트)
  // ==================================================================
  function renderDetailProbability(a, bt) {
    const card = document.getElementById("dProbCard");
    if (!card || !a || !a.rows || !a.ind) return;
    a._lastBt = bt;
    const p = window.SwingEngine.computeChartProbability(a, bt, state.marketRegime);
    a._lastProb = p;
    const hz = window.SwingEngine.computeHorizonOutlook(a, bt, state.marketRegime, state.kospiRows);
    if (hz && hz.futurePath) {
      chart.forecastPath = hz.futurePath;
      if (state.currentTab === "detail") chart.draw();
    }

    let activeHz = "short";
    const renderHorizonBody = () => {
      const evCls = p.expectedValuePct >= 0 ? "up" : "down";
      const curHz = hz ? hz[activeHz] : null;
      const upProb = curHz ? curHz.upProb : p.upProb;
      const downProb = curHz ? curHz.downProb : p.downProb;
      const tone = curHz ? curHz.tone : p.stanceTone;
      const stance = curHz ? curHz.label : p.stance;
      const sc = curHz || p.scenarios;
      const hist = curHz ? curHz.hist : { win: p.histWin10, avg: p.histAvg10, total: p.simTotal };
      const fwdLbl = activeHz === "short" ? "5일 후" : activeHz === "long" ? "40일 후" : "20일 후";
      const histTxt = hist && hist.win !== null
        ? `유사 차트 ${hist.total}회 중 ${fwdLbl} 상승 <b>${hist.win}%</b> (평균 ${hist.avg >= 0 ? "+" : ""}${hist.avg}%)`
        : "유사 차트 표본 부족";
      const reasonsHtml = curHz && curHz.reasons.length
        ? `<div style="font-size:11.5px; line-height:1.6; color:var(--text-secondary); margin-bottom:6px;">${curHz.reasons.map((x) => `• ${x}`).join("<br>")}</div>`
        : "";
      const pivotHtml = curHz && curHz.pivotText
        ? `<div class="panel-subtle" style="font-size:11px; font-weight:700; border-left:3px solid var(--brand-gold); padding:6px 9px;">시나리오 전환 기준: ${curHz.pivotText}</div>`
        : "";
      const q = curHz && curHz.quant;
      const cv = curHz && curHz.crossVal;
      const sa = curHz && curHz.selfAcc;
      const ns = curHz && curHz.newsSent;
      const aw = curHz && curHz.autoW;
      const mb = curHz && curHz.mktBeta;
      const awHtml = aw ? ` · 가중치 <b>${aw.regime}</b>(${Math.round(aw.baseW * 100)}:${Math.round(aw.quantW * 100)})` : "";
      const mbHtml = mb ? `<div style="font-size:10px; margin-top:2px; color:var(--text-secondary); font-weight:700;">지수 민감도(β): <b>${mb.beta}</b> (상관 ${mb.corr} · ${mb.label})${mb.betaAdj ? ` · 보정 ${mb.betaAdj >= 0 ? "+" : ""}${mb.betaAdj}%p` : ""}</div>` : "";
      const saHtml = sa ? `<div style="font-size:10px; margin-top:4px; color:${sa.accuracyPct >= 65 ? "var(--sem-ok)" : sa.accuracyPct < 50 ? "var(--krx-up)" : "var(--text-secondary)"}; font-weight:800;">Walk-Forward 자가 적중률: <b>${sa.accuracyPct}%</b> (${sa.hits}/${sa.total}회 · ${sa.label})${awHtml}</div>` : "";
      const nsKws = ns ? [...ns.bullKws.map((k) => `+${k}`), ...ns.bearKws.map((k) => `-${k}`)].join(" · ") : "";
      const nsHtml = (ns && ns.label !== "중립/미조회")
        ? `<div style="font-size:10px; margin-top:2px; color:${ns.tone === "BULL" ? "var(--sem-ok)" : ns.tone === "BEAR" ? "var(--krx-up)" : "var(--text-secondary)"}; font-weight:700;">뉴스 모멘텀 감성: <b>${ns.label}</b> (${ns.adj >= 0 ? "+" : ""}${ns.adj}%p)${nsKws ? ` · ${nsKws}` : ""}</div>`
        : "";
      const cvBadges = cv ? `<div style="display:grid; grid-template-columns:repeat(4,1fr); gap:4px; margin-top:6px;">` +
        cv.axes.map((ax) => {
          const st = ax.state === "BULL"
            ? "background:var(--sem-ok-bg); color:var(--sem-ok); border:1px solid var(--sem-ok-bd);"
            : ax.state === "BEAR"
              ? "background:var(--krx-up-bg); color:var(--krx-up); border:1px solid var(--krx-up-bd);"
              : "background:var(--bg-muted); color:var(--text-secondary); border:1px solid var(--border-subtle);";
          const dot = ax.state === "BULL" ? "●" : ax.state === "BEAR" ? "▲" : "○";
          return `<div style="${st} border-radius:6px; padding:3px 4px; text-align:center; font-size:9.8px; font-weight:800; line-height:1.25;">${dot} ${ax.label}<br><span style="font-weight:600; font-size:9px;">${ax.text}</span></div>`;
        }).join("") + `</div><div style="font-size:10px; margin-top:4px; color:var(--brand-gold-deep); font-weight:700;">4축 정합성: 우호 ${cv.bullHits}/4 · 경계 ${cv.bearHits}/4 · 신뢰도 <b>${cv.confidence}</b> (보정 ${cv.totalAdj >= 0 ? "+" : ""}${cv.totalAdj}%p)</div>${saHtml}${mbHtml}${nsHtml}` : "";
      const quantHtml = q ? `
        <div class="panel-gold" style="font-size:11px; margin-bottom:8px; line-height:1.52;">
          <b>퀀트 시계열 교차검증 (${q.horizonDays}거래일)</b><br>
          ${q.pattern
            ? `• <b>3D 패턴 매칭 TOP ${q.pattern.count}</b> (가격·거래량·RSI 유사도 ${q.pattern.avgSimPct}%): 상승 <b>${q.pattern.upProb}%</b> · ${q.pattern.p20 >= 0 ? "+" : ""}${q.pattern.p20}% ~ ${q.pattern.p80 >= 0 ? "+" : ""}${q.pattern.p80}%<br>`
            : `• 3D 패턴 매칭: 유사 표본 부족 (부트스트랩 단독 산출)<br>`}
          • <b>${q.mc.mode || "부트스트랩"} ${(q.mc.sims || 2000).toLocaleString()}회</b> (EWMA ${q.mc.sigmaPct}%): 상승 <b>${q.mc.upProb}%</b> · P20~P80 ${q.mc.p20 >= 0 ? "+" : ""}${q.mc.p20}% ~ ${q.mc.p80 >= 0 ? "+" : ""}${q.mc.p80}%${q.mc.p10 !== undefined ? ` <span style="color:var(--krx-up); font-size:10px;">(Tail P10 ${q.mc.p10}%)</span>` : ""}
          ${cvBadges}
        </div>` : "";

      card.innerHTML = `
        <div class="card-title" style="margin-bottom:7px;">
          <span class="title-with-bar">퀀트 시계열 확률 · 목표 레인지</span>
          <div class="row" style="gap:4px;">
            <span class="idx-badge ${tone}" style="margin:0;">${stance}</span>
            <button class="help-btn" id="btnHelpProb">?</button>
          </div>
        </div>
        <div class="row" style="gap:5px; margin-bottom:8px;">
          <button class="news-tab ${activeHz === "short" ? "active" : ""}" data-hz="short" style="flex:1; padding:5px 4px; font-size:11px;">초단기 (1~5일)</button>
          <button class="news-tab ${activeHz === "mid" ? "active" : ""}" data-hz="mid" style="flex:1; padding:5px 4px; font-size:11px;">중기 (2~4주)</button>
          <button class="news-tab ${activeHz === "long" ? "active" : ""}" data-hz="long" style="flex:1; padding:5px 4px; font-size:11px;">장기 (1~3개월)</button>
        </div>
        <div style="display:flex; justify-content:space-between; font-size:13px; font-weight:800; margin-bottom:5px;">
          <span class="up">상승 확률 ${upProb}%</span>
          <span class="down">하락 확률 ${downProb}%</span>
        </div>
        <div style="display:flex; height:10px; border-radius:6px; overflow:hidden; background:var(--bg-muted); margin-bottom:9px;">
          <div style="width:${upProb}%; background:var(--krx-up);"></div>
          <div style="width:${downProb}%; background:var(--krx-down);"></div>
        </div>
        <div class="scen-grid" style="margin-bottom:8px;">
          <div class="scen-box panel-bull">
            <div class="lbl" style="color:var(--krx-up);">강세 목표치</div>
            <div class="val" style="color:var(--krx-up);">${sc.bullTarget.toLocaleString()}</div>
            <div class="sub">${sc.bullPct >= 0 ? "+" : ""}${sc.bullPct}%</div>
          </div>
          <div class="scen-box panel-warn">
            <div class="lbl" style="color:var(--sem-warn);">중립 레인지</div>
            <div class="val" style="color:var(--sem-warn); font-size:11.5px;">${sc.baseLow.toLocaleString()}<br>~${sc.baseHigh.toLocaleString()}</div>
            <div class="sub">예상 등락 구간</div>
          </div>
          <div class="scen-box panel-bear">
            <div class="lbl" style="color:var(--krx-down);">약세 방어선</div>
            <div class="val" style="color:var(--krx-down);">${sc.bearTarget.toLocaleString()}</div>
            <div class="sub">${sc.bearPct}%</div>
          </div>
        </div>
        <div class="panel-subtle" style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:4px; font-size:11px; padding:6px 9px; margin-bottom:7px;">
          <span>기대수익(EV) <b class="${evCls}">${p.expectedValuePct >= 0 ? "+" : ""}${p.expectedValuePct}%</b>${sa ? ` · 적중률 <b>${sa.accuracyPct}%</b>` : ""}${cv ? ` · 신뢰도 <b>${cv.confidence}</b>` : ""}</span>
          <button class="btn btn-sm" id="btnToggleProbDetail" style="padding:2px 8px; font-size:10.5px;">정량 근거 ▾</button>
        </div>
        <div id="probDetailBox" style="display:none;">
          ${quantHtml}
          <div style="font-size:11px; color:var(--text-muted); margin-bottom:6px;">• ${histTxt}</div>
          ${reasonsHtml}
          ${pivotHtml}
        </div>
      `;
      const tdBtn = document.getElementById("btnToggleProbDetail");
      if (tdBtn) {
        tdBtn.addEventListener("click", () => {
          const box = document.getElementById("probDetailBox");
          if (!box) return;
          const open = box.style.display !== "none";
          box.style.display = open ? "none" : "block";
          tdBtn.textContent = open ? "정량 근거 ▾" : "정량 근거 ▴";
        });
      }
      const hb = document.getElementById("btnHelpProb");
      if (hb) hb.addEventListener("click", () => openGuideModal("horizon_outlook"));
      card.querySelectorAll("[data-hz]").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeHz = btn.dataset.hz;
          renderHorizonBody();
        });
      });
    };

    renderHorizonBody();
    renderBuySellZoneCard(a, p);
  }

  function renderBuySellZoneCard(a, prob) {
    const card = document.getElementById("dBuySellCard");
    if (!card || !a) return;
    const bz = window.SwingEngine.computeBuySellZone(a, prob, state.marketRegime, a._intraday || null);
    const toneStyles = {
      BUY:       { cls: "panel-bull", clr: "var(--krx-up)" },
      BUY_SOFT:  { cls: "panel-gold", clr: "var(--brand-gold-deep)" },
      YELLOW:    { cls: "panel-warn", clr: "var(--sem-warn)" },
      SELL_SOFT: { cls: "panel-bear", clr: "var(--krx-down)" },
      SELL:      { cls: "panel-bear", clr: "var(--krx-down)" }
    };
    const st = toneStyles[bz.tone] || toneStyles.YELLOW;
    const tp = a.tradePlan || {};
    const mtfHtml = Array.isArray(bz.mtfChecks) && bz.mtfChecks.length
      ? `<div style="display:grid; grid-template-columns:repeat(4,1fr); gap:4px; margin-bottom:8px;">` +
        bz.mtfChecks.map((mc) => {
          const mSt = mc.state === "BULL"
            ? "background:var(--sem-ok-bg); color:var(--sem-ok); border:1px solid var(--sem-ok-bd);"
            : mc.state === "BEAR"
              ? "background:var(--krx-up-bg); color:var(--krx-up); border:1px solid var(--krx-up-bd);"
              : "background:var(--bg-subtle); color:var(--text-muted); border:1px solid var(--border-subtle);";
          const dot = mc.state === "BULL" ? "●" : mc.state === "BEAR" ? "▲" : "○";
          return `<div style="${mSt} border-radius:7px; padding:4px 3px; text-align:center; font-size:10px; font-weight:800; line-height:1.25;">${dot} ${mc.label}<br><span style="font-weight:700; font-size:9.3px;">${mc.text}</span></div>`;
        }).join("") + `</div>`
      : "";
    const entryGridHtml = (tp.optimalLimitLow && tp.optimalLimitHigh && tp.breakoutTrigger)
      ? `<div style="display:grid; grid-template-columns:1fr 1fr; gap:6px; margin-bottom:8px;">
          <div class="panel-ok" style="padding:7px 9px;">
            <div style="font-size:10px; font-weight:800; color:var(--sem-ok); display:flex; justify-content:space-between; align-items:center;">
              <span>최적 눌림 지정가</span>
              ${tp.isChasing ? `<span class="tag tag-risk" style="padding:0 4px; font-size:9px;">이격+${tp.chaseGapPct}%</span>` : ""}
            </div>
            <div style="font-size:12.5px; font-weight:800; color:var(--text-primary); margin-top:2px;">${tp.optimalLimitLow.toLocaleString()}~${tp.optimalLimitHigh.toLocaleString()}원</div>
          </div>
          <div class="panel-gold" style="padding:7px 9px;">
            <div style="font-size:10px; font-weight:800; color:var(--brand-gold-deep);">돌파 확인 타점가</div>
            <div style="font-size:12.5px; font-weight:800; color:var(--text-primary); margin-top:2px;">${tp.breakoutTrigger.toLocaleString()}원 <span style="font-size:10px; font-weight:600; color:var(--text-muted);">거래량동반</span></div>
          </div>
        </div>`
      : "";
    const ms = a.majorSupply || null;
    const msClr = ms
      ? (ms.state === "SWEET_SPOT" ? "var(--sem-ok)" : ms.state === "PROFIT_BOMB" ? "var(--krx-up)" : ms.state === "BROKEN" ? "var(--krx-down)" : "var(--brand-gold-deep)")
      : "var(--text-secondary)";
    const msHtml = (ms && ms.majorAvgPrice > 0)
      ? `<div style="margin-bottom:4px;"><b style="color:${msClr};">40일 메이저 추정평단:</b> <b>${ms.majorAvgPrice.toLocaleString()}원</b> (괴리 <b style="color:${msClr};">${ms.majorGapPct >= 0 ? "+" : ""}${ms.majorGapPct}%</b> · <b>${ms.label}</b>)${ms.vpPocPrice > 0 ? ` · POC <b>${ms.vpPocPrice.toLocaleString()}원</b>` : ""}</div>`
      : "";
    const wallHtml = (tp.overheadWall && tp.overheadWall > 0)
      ? `<div style="margin-bottom:4px;"><b style="color:${tp.realRR !== null && tp.realRR < 1.35 ? "var(--krx-up)" : "var(--text-secondary)"};">상단 매물벽 · 저항:</b> <b>${tp.overheadWall.toLocaleString()}원</b> (+${tp.roomToWallPct}%${tp.realRR !== null ? ` · 실질 손익비 <b style="color:${tp.realRR >= 1.5 ? "var(--sem-ok)" : tp.realRR < 1.35 ? "var(--krx-up)" : "var(--sem-warn)"};">${tp.realRR}:1</b>` : ""})</div>`
      : "";
    const pz = a.chartSignals && a.chartSignals.pullbackZone;
    const pzHtml = pz
      ? `<div style="margin-bottom:4px;"><b style="color:var(--sem-ok);">기술적 지지 밴드:</b> <b>${pz.bottom.toLocaleString()}원 ~ ${pz.top.toLocaleString()}원</b> (${pz.botPct}% ~ ${pz.topPct}%) · 차트 우측 녹색 밴드</div>`
      : "";
    card.innerHTML = `
      <div class="card-title" style="margin-bottom:8px;">
        <span class="title-with-bar">포지션 타점 및 손익비 진단</span>
        <span style="font-size:11px; font-weight:800; color:${st.clr};">타점 스코어 ${bz.score >= 0 ? "+" : ""}${bz.score}</span>
      </div>
      <div class="${st.cls}" style="padding:9px 11px; margin-bottom:8px;">
        <div style="font-size:13.5px; font-weight:800; color:${st.clr}; margin-bottom:2px;">${bz.badge}</div>
        <div style="font-size:11.5px; color:var(--text-secondary); font-weight:600;">${bz.subLabel}</div>
      </div>
      ${mtfHtml}
      <div style="position:relative; height:8px; border-radius:5px; background:linear-gradient(90deg,#175CD3 0%,#60A5FA 25%,#C59B5F 50%,#F97066 75%,#D92D20 100%); margin:6px 2px 5px 2px;">
        <div style="position:absolute; top:-4px; left:calc(${bz.gaugePct}% - 8px); width:16px; height:16px; border-radius:50%; background:var(--bg-surface); border:3px solid var(--brand-navy); box-shadow:0 1px 4px rgba(0,0,0,0.3);"></div>
      </div>
      <div style="display:flex; justify-content:space-between; font-size:10px; font-weight:700; color:var(--text-muted); margin-bottom:8px;">
        <span style="color:var(--krx-down);">진입보류</span>
        <span>차익실현</span>
        <span>중립대기</span>
        <span>분할진입</span>
        <span style="color:var(--krx-up);">매수유효</span>
      </div>
      ${entryGridHtml}
      <div class="panel-subtle" style="font-size:11.5px; line-height:1.6;">
        ${msHtml}
        ${wallHtml}
        ${pzHtml}
        <div style="margin-bottom:4px;"><b style="color:var(--krx-up);">신규 진입 전략:</b> ${bz.forNewBuyer}</div>
        <div><b style="color:var(--krx-down);">보유 포지션 대응:</b> ${bz.forHolder}</div>
        ${bz.reasons.length ? `<div style="margin-top:5px; padding-top:5px; border-top:1px dashed var(--border-strong); font-size:11px; color:var(--text-muted);">판단 근거: ${bz.reasons.join(" · ")}</div>` : ""}
      </div>
    `;
  }

  function renderPriceActionCard(a) {
    const card = document.getElementById("dPriceActionCard");
    if (!card || !a) return;
    const pa = a.priceAction || (a.rows ? window.SwingEngine.analyzePriceAction(a.rows, a.ind) : null);
    if (!pa) { card.style.display = "none"; return; }
    card.style.display = "block";
    const mm = pa.measuredMove;

    const tagHtml = (items, emptyTxt) => {
      if (!items || !items.length) return `<span style="color:var(--text-muted); font-size:11.5px;">${emptyTxt}</span>`;
      return items.map((it) => {
        const cls = it.bias === "BULL" ? "tag-sup" : it.bias === "BEAR" ? "tag-risk" : "";
        return `<span class="tag-wrap"><span class="tag ${cls}">${it.name}</span><button class="tag-q" data-shape="${it.name.replace(/"/g, "")}" title="패턴 해설">?</button></span>`;
      }).join("");
    };

    const srClr = pa.srBias === "BULL" ? "var(--sem-ok)" : pa.srBias === "BEAR" ? "var(--krx-up)" : "var(--text-primary)";
    const dow = pa.dowTheory;
    const dowClr = dow && dow.bias === "BULL" ? "var(--sem-ok)" : dow && dow.bias === "BEAR" ? "var(--krx-up)" : "var(--text-secondary)";
    const nve = pa.nveTargets;
    const nveHtml = nve
      ? `<div style="margin-top:6px; padding-top:6px; border-top:1px dashed var(--border-strong); font-size:11px; color:var(--text-secondary); display:flex; align-items:center; justify-content:space-between; gap:4px; flex-wrap:wrap;">
           <span><b>일목 ${nve.dir === "UP" ? "상승" : "하락"} N·V·E 목표치:</b> N <b>${nve.N.toLocaleString()}</b> · V <b>${nve.V.toLocaleString()}</b> · E <b>${nve.E.toLocaleString()}</b></span>
           <button class="tag-q" data-shape="NVE" title="일목 N·V·E 설명">?</button>
         </div>`
      : "";
    card.innerHTML = `
      <div class="card-title">
        <span class="title-with-bar">프라이스 액션 · 패턴 · 대칭 목표치</span>
        <button class="help-btn" id="btnHelpPa">?</button>
      </div>
      <div class="panel-subtle" style="font-size:12px; font-weight:700; color:${srClr}; margin-bottom:8px;">
        ${pa.srStatus}<br>
        <span style="font-size:11px; color:var(--text-muted); font-weight:600;">핵심 지지 ${pa.support1 ? pa.support1.toLocaleString() + "원" : "-"} &nbsp;|&nbsp; 핵심 저항 ${pa.resist1 ? pa.resist1.toLocaleString() + "원" : "-"}</span>
        ${dow ? `<div style="font-size:11.5px; color:${dowClr}; margin-top:4px; display:flex; align-items:center; gap:5px;"><span>다우 구조: ${dow.label}</span><button class="tag-q" data-shape="다우" title="다우 이론 설명">?</button></div>` : ""}
      </div>
      <div style="margin-bottom:7px;">
        <div style="font-size:11px; font-weight:700; color:var(--text-secondary); margin-bottom:3px;">최근 캔들 시그널 <span style="font-weight:500; color:var(--text-muted);">(? 선택 시 해설)</span></div>
        <div class="sc-meta">${tagHtml(pa.candles, "특이 반전 캔들 미관측 (일반 봉)")}</div>
      </div>
      <div style="margin-bottom:9px;">
        <div style="font-size:11px; font-weight:700; color:var(--text-secondary); margin-bottom:3px;">클래식 차트 패턴 <span style="font-weight:500; color:var(--text-muted);">(? 선택 시 해설)</span></div>
        <div class="sc-meta">${tagHtml(pa.chartPatterns, "특이 클래식 패턴 미형성")}</div>
      </div>
      ${mm ? `
      <div class="panel-gold">
        <div style="font-size:11.5px; font-weight:800; color:var(--text-primary); margin-bottom:5px;">1:1 대칭 파동 목표치 (Measured Move: ${mm.waveHeight.toLocaleString()}원 · ${mm.wavePct}%)</div>
        <div class="row" style="gap:6px; font-size:11.5px;">
          <div class="panel-ok" style="flex:1; padding:6px 8px;">
            <div style="font-size:10px; color:var(--sem-ok); font-weight:700;">저항 돌파 시 대칭 상단</div>
            <div style="font-size:13px; font-weight:800; color:var(--sem-ok);">${mm.symUpTarget.toLocaleString()}원 <span style="font-size:11px;">(+${mm.symUpPct}%)</span></div>
          </div>
          <div class="panel-bull" style="flex:1; padding:6px 8px;">
            <div style="font-size:10px; color:var(--krx-up); font-weight:700;">지지 이탈 시 대칭 하단</div>
            <div style="font-size:13px; font-weight:800; color:var(--krx-up);">${mm.symDownTarget.toLocaleString()}원 <span style="font-size:11px;">(${mm.symDownPct}%)</span></div>
          </div>
        </div>
        ${nveHtml}
        <div style="font-size:10.5px; color:var(--text-muted); margin-top:5px;">※ 기준 스윙 구간: 고점 ${mm.swingHi.toLocaleString()}원 ↔ 저점 ${mm.swingLo.toLocaleString()}원 ([지지·저항] 칩으로 차트 표시)</div>
      </div>` : ""}
    `;
    const hb = document.getElementById("btnHelpPa");
    if (hb) hb.addEventListener("click", () => openGuideModal("price_action"));
    card.querySelectorAll("[data-shape]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openShapeGlossary(btn.dataset.shape);
      });
    });
  }

  function renderDetailBacktest(a) {
    if (!a || !a.rows || !a.ind) return;
    const feeEl = document.getElementById("chkBtFee");
    const openEl = document.getElementById("chkBtNextOpen");
    const mktEl = document.getElementById("chkBtMktFilter");
    const feePct = !feeEl || feeEl.checked ? 0.45 : 0;
    const entryTiming = !openEl || openEl.checked ? "NEXT_OPEN" : "CLOSE";
    const useMarketFilter = !mktEl || mktEl.checked;
    const mktKey = a.meta && a.meta.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI";
    const mktMap = state.marketFilterMaps ? (state.marketFilterMaps[mktKey] || state.marketFilterMaps.KOSPI) : null;
    const bt = window.SwingEngine.runSwingBacktest(a.rows, a.ind, { mode: state.btMode, feePct, entryTiming, useMarketFilter, marketFilterMap: mktMap });
    a._btTrades = bt.trades;
    renderDetailProbability(a, bt);
    const cumCls = bt.cumReturnPct >= 0 ? "up" : "down";
    const pfClr = bt.profitFactor >= 1.5 ? "#059669" : bt.profitFactor >= 1.0 ? "#2563EB" : "#DC2626";
    document.getElementById("dBtStats").innerHTML = `
      <div class="bt-box"><div class="lbl">승률 (${bt.totalTrades}회)</div><div class="val" style="color:#2563EB;">${bt.winRate}%</div></div>
      <div class="bt-box"><div class="lbl">1년 누적</div><div class="val ${cumCls}">${bt.cumReturnPct >= 0 ? "+" : ""}${bt.cumReturnPct}%</div></div>
      <div class="bt-box"><div class="lbl">손익비(PF)</div><div class="val" style="color:${pfClr};">${bt.profitFactor}</div></div>
      <div class="bt-box"><div class="lbl">최대낙폭</div><div class="val down">-${bt.mddPct}%</div></div>
    `;

    const stratEl = document.getElementById("dBtStratBreakdown");
    const stratKeys = Object.keys(bt.byStrategy || {});
    if (stratEl) {
      stratEl.innerHTML = stratKeys.length
        ? `<div class="sc-meta" style="margin:4px 0;">` + stratKeys.map((k) => {
            const s = bt.byStrategy[k];
            const cls = s.avgRet >= 0 ? "up" : "down";
            return `<span class="tag">${k} ${s.count}회 · 승률 ${s.winRate}% · <b class="${cls}">${s.avgRet >= 0 ? "+" : ""}${s.avgRet}%</b></span>`;
          }).join("") + `</div>`
        : "";
    }

    if (!bt.trades.length) {
      document.getElementById("dBtList").innerHTML = "최근 1년간 진입 조건에 부합한 매매 이력이 없습니다.";
    } else {
      const recRows = bt.trades.slice(-6).reverse().map((t) => {
        const c = t.returnPct >= 0 ? "up" : "down";
        return `<tr><td>${t.entryDate.slice(2)}</td><td>${t.type}</td><td>${t.reason}</td><td class="${c}"><b>${t.returnPct >= 0 ? "+" : ""}${t.returnPct}%</b></td></tr>`;
      }).join("");
      document.getElementById("dBtList").innerHTML = `
        <table class="sup-tbl"><thead><tr><th>진입일</th><th>전략</th><th>청산사유</th><th>수익률</th></tr></thead><tbody>${recRows}</tbody></table>
        <div style="font-size:10.5px; color:#64748B; margin-top:4px;">※ ${entryTiming === "NEXT_OPEN" ? "익일 시가 체결" : "신호 당일 종가"} · 거래비용 ${feePct}%${useMarketFilter && bt.marketBlockedCount ? ` · 약세장 ${bt.marketBlockedCount}건 차단` : ""} · 차트 [백테스트] 칩으로 타점 표시</div>
      `;
    }
  }

  ["chkBtFee", "chkBtNextOpen", "chkBtMktFilter"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("change", () => {
      if (state.selected) {
        renderDetailBacktest(state.selected);
        if (state.currentTf === "day") loadChartForTimeframe("day");
      }
    });
  });

  document.querySelectorAll("[data-btmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("[data-btmode]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.btMode = btn.dataset.btmode;
      if (state.selected) {
        renderDetailBacktest(state.selected);
        if (state.currentTf === "day") loadChartForTimeframe("day");
      }
    });
  });

  function renderDetailNxtBar(m) {
    const bar = document.getElementById("dNxtBar");
    if (!bar) return;
    const nxt = m && m.nxt;
    if (!nxt || !nxt.tradable) {
      bar.style.display = "none";
      bar.innerHTML = "";
      return;
    }
    const chgCls = nxt.changeRate > 0 ? "up" : nxt.changeRate < 0 ? "down" : "";
    const sign = nxt.changeRate > 0 ? "+" : "";
    const gapVsKrx = (m.closePrice > 0 && nxt.price > 0) ? ((nxt.price / m.closePrice) - 1) * 100 : 0;
    const gapAlert = nxt.isActiveExtended && Math.abs(gapVsKrx) >= 3
      ? ` <span class="tag ${gapVsKrx > 0 ? "tag-risk" : ""}" style="font-size:10px; padding:1px 5px;">정규장比 ${gapVsKrx > 0 ? "+" : ""}${gapVsKrx.toFixed(1)}%</span>`
      : "";
    const statusTxt = nxt.status === "OPEN" ? "체결중" : "마감";
    const panelCls = nxt.isActiveExtended ? "panel-gold" : "panel-subtle";
    bar.style.display = "block";
    bar.innerHTML = `
      <div class="${panelCls}" style="padding:6px 9px; font-size:11.5px; display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:4px;">
        <span><b>${nxt.sessionLabel}</b> (${statusTxt}${nxt.timeStr ? " · " + nxt.timeStr : ""})${gapAlert}</span>
        <span>${nxt.price > 0 ? `<b>${Math.round(nxt.price).toLocaleString()}원</b> <span class="${chgCls}">(${sign}${nxt.changeRate.toFixed(2)}%)</span>` : "NXT 거래지원"}</span>
      </div>
    `;
  }

  function setNavContext(label, codes) {
    const uniq = [];
    const seen = new Set();
    (codes || []).forEach((c) => {
      const k = String(c || "").trim();
      if (k && !seen.has(k)) { seen.add(k); uniq.push(k); }
    });
    state.navLabel = label || "목록";
    state.navList = uniq;
  }

  function updateDetailNavBar() {
    const bar = document.getElementById("detailNavBar");
    const cnt = document.getElementById("dNavCounter");
    const btnPrev = document.getElementById("btnPrevStock");
    const btnNext = document.getElementById("btnNextStock");
    if (!bar || !cnt || !btnPrev || !btnNext) return;
    const curCode = state.selected && state.selected.meta ? state.selected.meta.code : "";
    const idx = state.navList.indexOf(curCode);
    if (!curCode || idx < 0 || state.navList.length <= 1) {
      bar.style.display = "none";
      return;
    }
    bar.style.display = "flex";
    cnt.textContent = `${state.navLabel || "목록"} ${idx + 1} / ${state.navList.length} · 좌우 스와이프`;
    btnPrev.disabled = state.navBusy || idx <= 0;
    btnNext.disabled = state.navBusy || idx >= state.navList.length - 1;
  }

  async function navigateDetail(delta) {
    if (state.navBusy || !state.selected || !state.selected.meta) return;
    const curCode = state.selected.meta.code;
    const idx = state.navList.indexOf(curCode);
    if (idx < 0 || state.navList.length <= 1) return;
    const targetIdx = idx + delta;
    if (targetIdx < 0 || targetIdx >= state.navList.length) return;
    const nextCode = state.navList[targetIdx];
    const cnt = document.getElementById("dNavCounter");
    state.navBusy = true;
    if (cnt) cnt.textContent = `불러오는 중... (${targetIdx + 1} / ${state.navList.length})`;
    updateDetailNavBar();
    try {
      await openStockByCode(nextCode);
    } finally {
      state.navBusy = false;
      updateDetailNavBar();
    }
  }

  function selectStock(a) {
    state.selected = a;
    document.getElementById("detailEmpty").style.display = "none";
    document.getElementById("detailContent").style.display = "block";
    updateDetailStarBtn();
    updateDetailHoldingUI();
    updateDetailNavBar();

    const m = a.meta;
    const gEl = document.getElementById("dGrade");
    gEl.textContent = a.grade;
    gEl.className = `grade-pill grade-${a.grade}`;
    document.getElementById("dName").textContent = `${m.name} (${m.code})`;
    const chgCls = m.changeRate >= 0 ? "up" : "down";
    document.getElementById("dMeta").innerHTML = `${m.market} · <b>${Math.round(m.closePrice).toLocaleString()}원</b> <span class="${chgCls}">(${m.changeRate >= 0 ? "+" : ""}${m.changeRate.toFixed(2)}%)</span> · 정량 <b>${a.totalScore}점</b>`;

    document.getElementById("dBadges").innerHTML =
      `<span class="tag tag-strat">${a.strategyType}</span>` +
      (m.nxt && m.nxt.tradable ? `<span class="tag">NXT</span>` : "") +
      a.badges.map((b) => `<span class="tag">${b}</span>`).join("");

    renderDetailNxtBar(m);
    if (!m.nxt) {
      window.SwingEngine.fetchBasicMeta(m.code).then((fresh) => {
        if (!fresh || !fresh.nxt) return;
        m.nxt = fresh.nxt;
        if (state.selected && state.selected.meta.code === m.code) {
          renderDetailNxtBar(m);
          updateDetailHoldingUI();
        }
      });
    }

    const tp = a.tradePlan;
    document.getElementById("dEntry").textContent = `${tp.entryPrice.toLocaleString()}원`;
    document.getElementById("dStop").textContent = `${tp.stopLoss.toLocaleString()}원 (-${tp.riskPct}%)`;
    document.getElementById("dT1").textContent = `${tp.target1.toLocaleString()}원 (+${tp.target1Pct}%)`;
    document.getElementById("dT2").textContent = `${tp.target2.toLocaleString()}원 (+${tp.target2Pct}%)`;
    const precisionPlanTxt = (tp.optimalLimitLow && tp.optimalLimitHigh && tp.breakoutTrigger)
      ? `<br>• <b>2단 지정가 전략:</b> 눌림 지정가 <b style="color:var(--sem-ok);">${tp.optimalLimitLow.toLocaleString()}~${tp.optimalLimitHigh.toLocaleString()}원</b> · 돌파 확인가 <b style="color:var(--brand-gold-deep);">${tp.breakoutTrigger.toLocaleString()}원</b>` +
        (tp.overheadWall > 0 && tp.realRR !== null ? ` · 실질손익비 <b style="color:${tp.realRR >= 1.5 ? "var(--sem-ok)" : tp.realRR < 1.35 ? "var(--krx-up)" : "var(--sem-warn)"};">${tp.realRR}:1</b>` : "")
      : "";
    document.getElementById("dStopBasis").innerHTML = `• <b>손절 산출 기준:</b> ${tp.stopBasis}` +
      (tp.trailingStop ? ` · <b>트레일링 스탑(10MA/ATR): ${tp.trailingStop.toLocaleString()}원</b>` : "") +
      precisionPlanTxt;
    recalcPosition();

    // 1년 백테스트 계산 & 표시 (트레일링 분할 vs 고정 1:2)
    renderDetailBacktest(a);
    renderPriceActionCard(a);

    // 5대 점수 바
    document.getElementById("dTotalScore").textContent = a.totalScore;
    const bars = [
      ["추세 · 구조", a.trendScore, 25, "#0B1628"],
      ["패턴 · VCP", a.patternScore, 25, "#C59B5F"],
      ["모멘텀 · RS", a.momentumScore, 20, "#2563EB"],
      ["수급 · 유동성", a.supplyScore, 20, "#067647"],
      ["실적 · 밸류", a.fundScore, 10, "#B54708"]
    ];
    document.getElementById("dScoreBars").innerHTML = bars.map(([lbl, val, max, clr]) => `
      <div class="score-bar-row">
        <span>${lbl}</span>
        <div class="sb-track"><div class="sb-fill" style="width:${(val / max) * 100}%; background:${clr === "#0B1628" ? "var(--brand-navy)" : clr};"></div></div>
        <span style="text-align:right; color:var(--text-secondary); font-weight:700;">${val}/${max}</span>
      </div>`).join("");

    // 수급 테이블 & 40거래일 메이저 수급 추정 평단가 대조
    const sup = a.supply;
    if (sup && sup.dates.length) {
      const mcapTxt = a.instMcapPct !== null && a.instMcapPct !== undefined
        ? ` · 시총대비 ${a.instMcapPct >= 0 ? "+" : ""}${a.instMcapPct.toFixed(2)}%` : "";
      const ms = a.majorSupply;
      const majorBoxHtml = (ms && ms.majorAvgPrice > 0)
        ? `<div class="panel-gold" style="margin-top:6px; padding:7px 9px; font-size:11px; line-height:1.52;">
             <b>${ms.label}:</b> 합산 추정평단 <b>${ms.majorAvgPrice.toLocaleString()}원</b> (괴리 <b>${ms.majorGapPct >= 0 ? "+" : ""}${ms.majorGapPct}%</b> · 20일 누적 <b>${ms.major20dEok >= 0 ? "+" : ""}${ms.major20dEok}억</b>)<br>
             <span style="color:var(--text-muted);">외국인 평단 ${ms.foreignAvgPrice ? ms.foreignAvgPrice.toLocaleString() + "원" : "-"} · 기관 평단 ${ms.organAvgPrice ? ms.organAvgPrice.toLocaleString() + "원" : "-"}${ms.vpPocPrice ? " · 60일 최대매물대(POC) " + ms.vpPocPrice.toLocaleString() + "원" : ""}</span>
           </div>`
        : "";
      document.getElementById("dSupSummary").innerHTML =
        `<div>${sup.summaryText} | 5일 합산: 외인 ${sup.foreign5dEok >= 0 ? "+" : ""}${sup.foreign5dEok.toFixed(1)}억 / 기관 ${sup.organ5dEok >= 0 ? "+" : ""}${sup.organ5dEok.toFixed(1)}억${mcapTxt}</div>${majorBoxHtml}`;
      document.getElementById("dSupTbody").innerHTML = sup.dates.slice(0, 5).map((d, i) => {
        const f = sup.foreignNet[i], o = sup.organNet[i], indv = (sup.indivNet && sup.indivNet[i]) || 0;
        return `<tr>
          <td>${d}</td>
          <td class="${f > 0 ? "up" : f < 0 ? "down" : ""}">${f >= 0 ? "+" : ""}${f.toLocaleString()}</td>
          <td class="${o > 0 ? "up" : o < 0 ? "down" : ""}">${o >= 0 ? "+" : ""}${o.toLocaleString()}</td>
          <td class="${indv > 0 ? "up" : indv < 0 ? "down" : ""}">${indv >= 0 ? "+" : ""}${indv.toLocaleString()}</td>
        </tr>`;
      }).join("");
    } else {
      document.getElementById("dSupSummary").textContent = "수급 데이터 조회 중...";
      document.getElementById("dSupTbody").innerHTML = "";
    }

    // 비동기: 종목별 최신 뉴스 & 실시간 호가 잔량
    loadStockNews(m.code);
    loadOrderBook(m.code);

    const fndTxt = a.fundamental ? a.fundamental.summaryText : "실적 조회 중";
    const valParts = [];
    if (a.fundamental) {
      if (a.fundamental.per != null) valParts.push(`PER ${a.fundamental.per}배`);
      if (a.fundamental.pbr != null) valParts.push(`PBR ${a.fundamental.pbr}배`);
      if (a.fundamental.divYield != null) valParts.push(`배당 ${a.fundamental.divYield}%`);
    }
    const isUndervalued = a.fundamental && a.fundamental.per > 0 && a.fundamental.per <= 15 && a.fundamental.pbr > 0 && a.fundamental.pbr <= 1.5;
    const valTxt = valParts.length ? `${valParts.join(" · ")}${isUndervalued ? ` <span class="tag tag-sup" style="font-size:10px;padding:1px 5px;">밸류 메리트</span>` : ""}` : "집계중";
    const secTxt = a.leadingSector ? `${a.leadingSector.name} (${a.leadingSector.changeRate >= 0 ? "+" : ""}${a.leadingSector.changeRate.toFixed(1)}%)` : "해당없음";
    const vcpTxt = a.isVcp ? `포착 (${a.vcpWaves || 3}파동: ${a.vcpContractions.join("%→")}%)` : "미포착";
    const mineTxt = a.isMineFree === false ? `<span class="up">유의 (${(a.mineRisks || []).join(", ")})</span>` : `<span style="color:var(--sem-ok);">건전</span>`;
    document.getElementById("dExpertMeta").innerHTML = `
      • <b>스테이지:</b> ${a.stageLabel} | <b>주봉(MTF):</b> ${a.weeklyBull ? "정배열 우위" : "중립/조정"} | <b>상대강도(RS):</b> ${a.rsRating} (52주고점 ${a.dist52wHigh}%)<br>
      • <b>패턴구조:</b> VCP ${vcpTxt} / 포켓피벗 ${a.isPocketPivot ? "충족" : "-"} / HTF ${a.isHighTightFlag ? "충족" : "-"} | <b>ADR(20):</b> ${a.adr20}%<br>
      • <b>모멘텀:</b> RSI ${a.rsi14} / 종가강도 ${Math.round((a.dcr ?? 0.5) * 100)}% / OBV신고가 ${a.isObvBreakout ? "충족" : "-"} / 다이버전스 ${a.isRsiBullDiv ? "충족" : "-"}<br>
      • <b>주도섹터:</b> ${secTxt} | <b>재무건전성:</b> ${mineTxt}<br>
      • <b>밸류에이션:</b> ${valTxt}<br>
      • <b>분기실적:</b> ${fndTxt}
    `;
    const qBox = document.getElementById("dQuarterTable");
    if (qBox) {
      const qs = a.fundamental && Array.isArray(a.fundamental.quarters) ? a.fundamental.quarters : [];
      if (qs.length) {
        qBox.innerHTML = `<div style="font-size:11px; font-weight:700; color:var(--text-secondary); margin-bottom:4px;">최근 4분기 재무 추이 (억원 / %)</div>
          <table class="sup-tbl"><thead><tr><th>분기</th><th>매출액</th><th>영업이익</th><th>부채비율</th></tr></thead><tbody>` +
          qs.map((q) => {
            const opCls = q.op != null ? (q.op > 0 ? "up" : q.op < 0 ? "down" : "") : "";
            return `<tr><td>${q.q}</td><td>${q.rev != null ? Math.round(q.rev).toLocaleString() : "-"}</td><td class="${opCls}"><b>${q.op != null ? Math.round(q.op).toLocaleString() : "-"}</b></td><td>${q.debt != null ? q.debt + "%" : "-"}</td></tr>`;
          }).join("") + `</tbody></table>`;
      } else {
        qBox.innerHTML = "";
      }
    }
    document.getElementById("dPosReasons").innerHTML = a.reasonsPos.map((x) => `• [강점] ${x}`).join("<br>");
    document.getElementById("dCautReasons").innerHTML = a.reasonsCaut.map((x) => `• [유의] ${x}`).join("<br>");
    document.getElementById("dMinerviniGrid").innerHTML = a.minerviniDetails.map(([txt, ok]) =>
      `<div style="color:${ok ? "var(--sem-ok)" : "var(--text-faint)"}; font-weight:${ok ? "700" : "400"};">${ok ? "●" : "○"} ${txt}</div>`
    ).join("");

    loadChartForTimeframe(state.currentTf);
  }

  const RISK_KEYWORDS = ["유상증자", "전환사채", "신주인수권부사채", "CB 발행", "BW 발행", "감자", "관리종목", "거래정지", "불성실공시", "횡령", "배임", "상장폐지", "의견거절", "자본잠식"];

  async function loadStockNews(code) {
    const box = document.getElementById("dStockNewsBox");
    const riskBanner = document.getElementById("dRiskAlertBanner");
    riskBanner.style.display = "none";
    box.innerHTML = "이 종목의 최신 뉴스를 불러오는 중...";
    const list = await window.SwingEngine.fetchStockNews(code, 6);
    if (state.selected && state.selected.meta && state.selected.meta.code === code) {
      state.selected._newsList = list || [];
      renderDetailProbability(state.selected, state.selected._lastBt);
    }
    if (!list.length) {
      box.innerHTML = "최근 관련 뉴스가 없습니다.";
      return;
    }

    // 🚨 악재 키워드 자동 감지
    const hits = [];
    for (const n of list) {
      const hay = `${n.title} ${n.summary || ""}`;
      for (const kw of RISK_KEYWORDS) {
        if (hay.includes(kw)) {
          hits.push({ kw, title: n.title });
          break;
        }
      }
    }
    if (hits.length) {
      const kws = [...new Set(hits.map((x) => x.kw))].join(", ");
      riskBanner.innerHTML = `<b>리스크 공시 · 뉴스 키워드 감지: [${kws}]</b><br>관련 헤드라인: "${hits[0].title}"<br><span style="font-size:11px;">※ 자본조달(유증·CB)·관리종목 등 희석 및 규제 이슈 여부를 반드시 점검하세요.</span>`;
      riskBanner.style.display = "block";
    }

    box.innerHTML = list.slice(0, 5).map((n, idx) => `
      <div class="news-item" data-snidx="${idx}">
        <div class="news-tit">${n.title}</div>
        <div class="news-meta">${n.office}${n.time ? " · " + n.time : ""}</div>
      </div>`).join("");
    box.querySelectorAll(".news-item").forEach((el) => {
      el.addEventListener("click", () => {
        const item = list[Number(el.dataset.snidx)];
        if (item && item.url) openExternal(item.url);
      });
    });
  }

  async function loadChartForTimeframe(tf) {
    if (!state.selected) return;
    state.currentTf = tf;
    const a = state.selected;
    const held = state.holdings.find((h) => h.code === a.meta.code);
    const myBuy = held ? held.buyPrice : null;
    const myStop = held ? held.stopLoss : null;
    const myT1 = held ? held.target1 : null;
    if (tf === "day") {
      chart.setData({ rows: a.rows, ind: a.ind, tradePlan: a.tradePlan, priceAction: a.priceAction, chartSignals: a.chartSignals, meta: a.meta, timeframe: "day", backtestTrades: a._btTrades || [], myBuyPrice: myBuy, myStopLoss: myStop, myTarget1: myT1 });
      return;
    }
    document.getElementById("chartHud").textContent = `${tf} 차트 데이터를 불러오는 중...`;
    const res = await window.SwingEngine.fetchTimeframeChart(a.meta.code, tf);
    if (!res || !res.rows.length) {
      document.getElementById("chartHud").textContent = `${tf} 데이터가 없어 일봉으로 표시합니다.`;
      chart.setData({ rows: a.rows, ind: a.ind, tradePlan: a.tradePlan, priceAction: a.priceAction, chartSignals: a.chartSignals, meta: a.meta, timeframe: "day", backtestTrades: a._btTrades || [], myBuyPrice: myBuy, myStopLoss: myStop, myTarget1: myT1 });
      return;
    }
    chart.setData({ rows: res.rows, ind: res.ind, tradePlan: a.tradePlan, priceAction: a.priceAction, chartSignals: null, meta: a.meta, timeframe: tf, backtestTrades: [], myBuyPrice: myBuy, myStopLoss: myStop, myTarget1: myT1 });
  }

  async function loadOrderBook(code) {
    const area = document.getElementById("dOrderBookArea");
    area.innerHTML = "실시간 호가 잔량 · 체결강도 · 당일 VWAP 조회 중...";
    const [ob, str] = await Promise.all([
      window.SwingEngine.fetchAskingPrice(code),
      window.SwingEngine.fetchTradeStrength(code)
    ]);
    if (state.selected && state.selected.meta && state.selected.meta.code !== code) return;
    if (state.selected && state.selected.meta && state.selected.meta.code === code) {
      state.selected._intraday = { str, ob };
      renderBuySellZoneCard(state.selected, state.selected._lastProb || null);
    }
    let strHtml = "";
    if (str) {
      const sClr = str.strength >= 110 ? "var(--krx-up)" : str.strength <= 90 ? "var(--krx-down)" : "var(--text-secondary)";
      const sLbl = str.strength >= 120 ? "강한 매수 우위" : str.strength >= 100 ? "매수 우위" : str.strength >= 85 ? "매도 우위" : "강한 매도 우위";
      const vwapHtml = (str.vwap && str.vwap > 0)
        ? `<div style="font-size:11px; color:var(--text-secondary); margin-top:3px;">당일 VWAP(거래량가중단가): <b>${Math.round(str.vwap).toLocaleString()}원</b> (<b style="color:${str.aboveVwap ? "var(--sem-ok)" : "var(--krx-up)"};">${str.aboveVwap ? "상회" : "하회"} ${str.vwapGapPct >= 0 ? "+" : ""}${str.vwapGapPct}%</b>)</div>`
        : "";
      strHtml = `
        <div class="panel-subtle" style="padding:7px 9px; margin-bottom:8px; font-size:11.5px;">
          <div style="display:flex; justify-content:space-between; align-items:center;">
            <span>당일 체결강도(1분봉 추정): <b style="color:${sClr};">${str.strength.toFixed(1)}%</b> (${sLbl})</span>
            <span style="color:var(--text-muted);">일중 위치 <b>${str.posPct}%</b></span>
          </div>
          ${vwapHtml}
        </div>`;
    }
    if (!ob || (ob.totalSell === 0 && ob.totalBuy === 0)) {
      area.innerHTML = strHtml + "장 마감 또는 호가 잔량 데이터 미수신";
      return;
    }
    const tot = ob.totalSell + ob.totalBuy;
    const sellPct = Math.round((ob.totalSell / tot) * 100);
    const buyPct = 100 - sellPct;
    area.innerHTML = strHtml + `
      <div style="display:flex; justify-content:space-between; font-weight:700; margin-bottom:5px;">
        <span class="down">매도잔량 ${ob.totalSell.toLocaleString()}주 (${sellPct}%)</span>
        <span class="up">매수잔량 ${ob.totalBuy.toLocaleString()}주 (${buyPct}%)</span>
      </div>
      <div style="display:flex; height:10px; border-radius:6px; overflow:hidden; background:var(--bg-muted); margin-bottom:6px;">
        <div style="width:${sellPct}%; background:var(--krx-down);"></div>
        <div style="width:${buyPct}%; background:var(--krx-up);"></div>
      </div>
      <div style="font-size:11px; color:var(--text-muted);">※ 증권사별 거래원 상위 5개 창구는 하단 버튼에서 실시간 조회 가능합니다.</div>
    `;
  }

  document.getElementById("btnOpenBroker").addEventListener("click", () => {
    if (state.selected) openExternal(`https://m.stock.naver.com/domestic/stock/${state.selected.meta.code}/investors`);
  });
  document.getElementById("btnOpenNaver").addEventListener("click", () => {
    if (state.selected) openExternal(`https://m.stock.naver.com/domestic/stock/${state.selected.meta.code}/total`);
  });
  if (document.getElementById("btnOpenDart")) {
    document.getElementById("btnOpenDart").addEventListener("click", () => {
      if (state.selected) openExternal(`https://m.stock.naver.com/domestic/stock/${state.selected.meta.code}/notice`);
    });
  }

  // 다크 모드 토글 (영구 저장 + 차트 즉시 재렌더링)
  const btnDark = document.getElementById("btnDarkMode");
  function applyDarkMode(isDark) {
    document.body.classList.toggle("dark", !!isDark);
    if (btnDark) btnDark.textContent = isDark ? "라이트" : "다크";
    lsSave(LS_KEYS.DARK, !!isDark);
    if (state.selected) setTimeout(() => chart.draw(), 30);
  }
  applyDarkMode(lsLoad(LS_KEYS.DARK, false));
  if (btnDark) {
    btnDark.addEventListener("click", () => applyDarkMode(!document.body.classList.contains("dark")));
  }

  function recalcPosition() {
    if (!state.selected) return;
    const tp = state.selected.tradePlan;
    const capWon = (Number(document.getElementById("inpCap").value) || 0) * 10000;
    const baseRiskPct = (Number(document.getElementById("inpRiskPct").value) || 1.5) / 100;
    const useRegime = document.getElementById("chkRegimeSize") && document.getElementById("chkRegimeSize").checked;
    const reg = state.marketRegime || { signal: "YELLOW", label: "중립 선별장 (비중 65%)", mult: 0.65 };
    const mult = useRegime ? reg.mult : 1.0;
    const effRiskPct = baseRiskPct * mult;
    const riskPerShare = Math.max(1, tp.entryPrice - tp.stopLoss);
    const qty = Math.max(0, Math.min(Math.floor((capWon * effRiskPct) / riskPerShare), Math.floor((capWon * mult) / tp.entryPrice)));
    const invest = qty * tp.entryPrice;
    const maxLoss = qty * riskPerShare;
    const p1 = qty * (tp.target1 - tp.entryPrice);
    const p2 = qty * (tp.target2 - tp.entryPrice);
    const wPct = capWon > 0 ? (invest / capWon) * 100 : 0;

    const regNote = useRegime
      ? `<br>• <b>마켓 레짐 연동:</b> <b>${reg.label}</b> (적용 리스크 ${(effRiskPct * 100).toFixed(2)}%)${reg.signal === "RED" ? ` · <span class="up">약세장 돌파 진입 자제 권장</span>` : ""}`
      : "";

    // 3분할 매수(40/30/30%) & 3분할 익절(50/30/20%) 자동 플랜
    let splitHtml = "";
    if (qty >= 3) {
      const b1 = Math.max(1, Math.round(qty * 0.4));
      const b2 = Math.max(1, Math.round(qty * 0.3));
      const b3 = Math.max(0, qty - b1 - b2);
      const s1 = Math.max(1, Math.round(qty * 0.5));
      const s2 = Math.max(1, Math.round(qty * 0.3));
      const s3 = Math.max(0, qty - s1 - s2);
      splitHtml = `
        <div style="margin-top:7px; padding-top:7px; border-top:1px dashed var(--border-strong); font-size:11px; line-height:1.6;">
          <b>3분할 집행 스케줄 (총 ${qty.toLocaleString()}주):</b><br>
          • <b>분할 진입:</b> 1차(40%) <b>${b1}주</b> → 2차 돌파확인(30%) <b>${b2}주</b> → 3차 지지확인(30%) <b>${b3}주</b><br>
          • <b>분할 청산:</b> 1차목표(50%) <b>${s1}주</b> → 2차목표(30%) <b>${s2}주</b> → 트레일링(20%) <b>${s3}주</b>
        </div>`;
    }

    document.getElementById("dPosCalc").innerHTML = `
      • <b>적정 편입 수량:</b> <b>${qty.toLocaleString()}주</b> (투입액 ${invest.toLocaleString()}원 · 포트폴리오 비중 ${wPct.toFixed(1)}%)<br>
      • <b>최대 허용 손실(1R):</b> -${maxLoss.toLocaleString()}원<br>
      • <b>기대 수익 규모:</b> 1차(2R) +${p1.toLocaleString()}원 / 2차(3R) +${p2.toLocaleString()}원${regNote}${splitHtml}
    `;
  }
  document.getElementById("inpCap").addEventListener("input", recalcPosition);
  document.getElementById("inpRiskPct").addEventListener("input", recalcPosition);
  if (document.getElementById("chkRegimeSize")) {
    document.getElementById("chkRegimeSize").addEventListener("change", recalcPosition);
  }

  // 차트 봉주기 / 전체화면 / 줌 / 지표 칩 컨트롤
  const minDrop = document.getElementById("minDropdown");
  const btnMin = document.getElementById("btnMinMenu");

  function setActiveTfButton(tf) {
    document.querySelectorAll(".tf-btn").forEach((b) => b.classList.remove("active"));
    document.querySelectorAll(".min-opt").forEach((o) => o.classList.toggle("active", o.dataset.tf === tf));
    if (tf.endsWith("m")) {
      btnMin.classList.add("active");
      btnMin.textContent = (tf === "60m" ? "60분" : tf.replace("m", "분")) + " ▾";
    } else {
      btnMin.textContent = "분봉 ▾";
      const match = document.querySelector(`.tf-btn[data-tf="${tf}"]`);
      if (match) match.classList.add("active");
    }
  }

  document.querySelectorAll(".tf-btn[data-tf]").forEach((btn) => {
    btn.addEventListener("click", () => {
      minDrop.classList.remove("open");
      setActiveTfButton(btn.dataset.tf);
      loadChartForTimeframe(btn.dataset.tf);
    });
  });
  btnMin.addEventListener("click", (e) => { e.stopPropagation(); minDrop.classList.toggle("open"); });
  document.querySelectorAll(".min-opt").forEach((opt) => {
    opt.addEventListener("click", (e) => {
      e.stopPropagation();
      minDrop.classList.remove("open");
      setActiveTfButton(opt.dataset.tf);
      loadChartForTimeframe(opt.dataset.tf);
    });
  });
  document.addEventListener("click", () => minDrop.classList.remove("open"));

  function toggleFullscreen() {
    const cc = document.getElementById("chartCardBox");
    const isFs = cc.classList.toggle("fullscreen");
    document.getElementById("btnFullscreen").textContent = isFs ? "닫기" : "확대창";
    setTimeout(() => chart.draw(), 50);
  }
  document.getElementById("btnFullscreen").addEventListener("click", toggleFullscreen);
  document.getElementById("btnZoomIn").addEventListener("click", () => chart.zoom(0.75));
  document.getElementById("btnZoomOut").addEventListener("click", () => chart.zoom(1.32));
  document.getElementById("btnChartReset").addEventListener("click", () => chart.resetView());
  document.getElementById("btnCrossMode").addEventListener("click", (e) => {
    const next = !chart.crosshairMode;
    chart.setCrosshairMode(next);
    e.target.classList.toggle("active", next);
  });

  const bindChip = (btnId, chipId, prop) => {
    document.getElementById(btnId).addEventListener("click", () => {
      chart[prop] = !chart[prop];
      document.getElementById(chipId).classList.toggle("active", chart[prop]);
      chart.draw();
    });
  };
  if (document.getElementById("btnToggleExtraChips")) {
    document.getElementById("btnToggleExtraChips").addEventListener("click", (e) => {
      const box = document.getElementById("extraChartChips");
      if (!box) return;
      const open = box.style.display !== "none";
      box.style.display = open ? "none" : "flex";
      e.target.textContent = open ? "보조지표 ▾" : "보조지표 ▴";
    });
  }
  bindChip("togSig", "chipSig", "showSignals");
  bindChip("togForecast", "chipForecast", "showForecast");
  bindChip("togMa", "chipMa", "showMa");
  bindChip("togBb", "chipBb", "showBb");
  bindChip("togCloud", "chipCloud", "showCloud");
  bindChip("togLvl", "chipLvl", "showLevels");
  bindChip("togFibo", "chipFibo", "showFibo");
  bindChip("togVolProf", "chipVolProf", "showVolProfile");
  bindChip("togSr", "chipSr", "showSr");
  bindChip("togWave", "chipWave", "showWave");
  bindChip("togBt", "chipBt", "showBacktest");
  bindChip("togVwap", "chipVwap", "showVwap");

  const setOscMode = (mode) => {
    chart.oscMode = mode;
    document.getElementById("chipRsi").classList.toggle("active", mode === "RSI");
    document.getElementById("chipMacd").classList.toggle("active", mode === "MACD");
    document.getElementById("chipObv").classList.toggle("active", mode === "OBV");
    chart.draw();
  };
  document.getElementById("togRsi").addEventListener("click", () => setOscMode("RSI"));
  document.getElementById("togMacd").addEventListener("click", () => setOscMode("MACD"));
  document.getElementById("togObv").addEventListener("click", () => setOscMode("OBV"));

  if (document.getElementById("btnPrevStock")) {
    document.getElementById("btnPrevStock").addEventListener("click", () => navigateDetail(-1));
  }
  if (document.getElementById("btnNextStock")) {
    document.getElementById("btnNextStock").addEventListener("click", () => navigateDetail(1));
  }
  (function bindDetailSwipe() {
    const targets = [
      document.getElementById("detailHeaderCard"),
      document.querySelector(".detail-subtabs")
    ].filter(Boolean);
    targets.forEach((el) => {
      let sx = 0, sy = 0, st = 0;
      el.addEventListener("touchstart", (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        if (e.target && e.target.closest("button, a, input, select")) return;
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
        st = Date.now();
      }, { passive: true });
      el.addEventListener("touchend", (e) => {
        if (!st || !e.changedTouches || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - sx;
        const dy = e.changedTouches[0].clientY - sy;
        const dt = Date.now() - st;
        st = 0;
        if (dt > 600 || Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        if (dx < 0) navigateDetail(1);
        else navigateDetail(-1);
      }, { passive: true });
    });
  })();

  window.addEventListener("resize", () => { if (state.currentTab === "detail") chart.draw(); });

  // 초기화 실행
  if (window.SwingEngine && window.SwingEngine.isWebMode) {
    const notice = document.getElementById("pcWebNotice");
    if (notice) notice.style.display = "block";
  }
  restorePrefs();
  initAlertMonitor();
  restoreScanSnapshot();
  restoreWhaleSnapshot();
  restoreDbSnapshot();
  updateScanModeUI("SWING");
  renderWatchAndHoldings();
  refreshMarketSignals();
  refreshLeadingSectors();
  refreshGlobalMacro();
  loadMarketNews("mainnews");
  setTimeout(() => checkAppUpdate(false), 2000);
})();
