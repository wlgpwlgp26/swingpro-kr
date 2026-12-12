/**
 * SwingPro KR 모바일 UI 컨트롤러
 */
(function () {
  const state = {
    allResults: [],
    filtered: [],
    byCode: new Map(),
    selected: null,
    currentTf: "day",
    scanning: false,
    cancelled: false,
    currentTab: "home"
  };

  const chart = new window.MobileCandlestickChart(
    document.getElementById("chartCanvas"),
    document.getElementById("chartHud"),
    (isCross) => {
      document.getElementById("btnCrossMode").classList.toggle("active", isCross);
    }
  );

  // ------------------------------------------------------------------
  // 탭 전환 & 안드로이드 뒤로가기 처리
  // ------------------------------------------------------------------
  function switchTab(tab) {
    state.currentTab = tab;
    document.querySelectorAll(".page").forEach((p) => p.classList.remove("active"));
    document.getElementById(`page-${tab}`).classList.add("active");
    document.querySelectorAll(".nav-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    if (tab === "detail" && state.selected) {
      setTimeout(() => chart.draw(), 40);
    }
    window.scrollTo(0, 0);
  }

  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  window.handleAndroidBack = function () {
    const modal = document.getElementById("guideModal");
    if (modal.classList.contains("open")) {
      modal.classList.remove("open");
      return true;
    }
    if (state.currentTab === "detail") {
      switchTab("list");
      return true;
    }
    if (state.currentTab !== "home") {
      switchTab("home");
      return true;
    }
    return false;
  };

  // ------------------------------------------------------------------
  // 전문가 기법 원리 팝업 모달 & 가이드 탭 렌더링
  // ------------------------------------------------------------------
  function openGuideModal(key) {
    const item = window.EXPERT_GUIDES.find((g) => g.key === key) || window.EXPERT_GUIDES[0];
    document.getElementById("modalTitle").textContent = item.title;
    document.getElementById("modalBody").innerHTML = item.html;
    document.getElementById("guideModal").classList.add("open");
  }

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

  // 가이드 탭 아코디언 구성
  const guideBox = document.getElementById("guideListContainer");
  window.EXPERT_GUIDES.forEach((g, idx) => {
    const el = document.createElement("div");
    el.className = "guide-accordion" + (idx === 0 ? " open" : "");
    el.innerHTML = `
      <div class="guide-acc-head"><span>${g.title}</span><span style="color:#2563EB;">▾</span></div>
      <div class="guide-acc-body modal-body" style="padding-top:10px;">${g.html}</div>
    `;
    el.querySelector(".guide-acc-head").addEventListener("click", () => el.classList.toggle("open"));
    guideBox.appendChild(el);
  });

  // ------------------------------------------------------------------
  // 지수 · 선물 신호등 (1줄 3열: KOSPI, KOSDAQ, 코스피200 선물) + 클릭 시 거래원/수급 팝업
  // ------------------------------------------------------------------
  async function refreshMarketSignals() {
    const renderCard = (elId, shortName, sig, extraMeta = "") => {
      const el = document.getElementById(elId);
      if (!el) return;
      const cls = sig.changePct >= 0 ? "up" : "down";
      const sign = sig.changePct >= 0 ? "+" : "";
      el.innerHTML = `
        <div class="idx-top">
          <span class="idx-name"><span class="dot ${sig.signal}"></span>${shortName}</span>
        </div>
        <div class="idx-val">${sig.close ? sig.close.toLocaleString(undefined, { maximumFractionDigits: 2 }) : "-"}</div>
        <div class="idx-chg ${cls}">${sign}${sig.changePct.toFixed(2)}%</div>
        <span class="idx-badge ${sig.signal}">${sig.statusLabel}</span>
        <div class="idx-meta">${extraMeta || "터치해 수급 보기 ▸"}</div>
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

      if (futRt && futRt.futClose) {
        sigFut.close = futRt.futClose;
        if (futRt.futChangePct != null) sigFut.changePct = futRt.futChangePct;
      }
      const basisTxt = futRt && futRt.basis != null
        ? `베이시스 ${futRt.basis >= 0 ? "+" : ""}${futRt.basis.toFixed(2)}`
        : "터치해 수급 보기 ▸";

      renderCard("cardKospi", "코스피", sigKp);
      renderCard("cardKosdaq", "코스닥", sigKq);
      renderCard("cardFut", "200선물", sigFut, basisTxt);

      const hdrDt = document.getElementById("hdrDateText");
      if (hdrDt && sigKp.dateStr) hdrDt.textContent = `기준일 ${sigKp.dateStr}`;
      document.getElementById("marketAdvice").textContent = `💡 ${sigKp.advice} (각 카드를 터치하면 외인·기관·개인 수급을 볼 수 있습니다)`;
    } catch (e) {
      document.getElementById("marketAdvice").textContent = "지수·선물 조회 실패: 네트워크 연결을 확인하세요.";
    }
  }

  async function openIndexInvestorModal(symbol, label) {
    const modal = document.getElementById("guideModal");
    document.getElementById("modalTitle").textContent = `🏦 ${label} 투자자·거래원 수급`;
    document.getElementById("modalBody").innerHTML = `<div style="text-align:center; padding:24px; color:#64748B;">실시간 수급 데이터를 불러오는 중...</div>`;
    modal.classList.add("open");

    const data = await window.SwingEngine.fetchIndexInvestors(symbol);
    if (!data || !data.deal) {
      document.getElementById("modalBody").innerHTML = `<p>수급 데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.</p>`;
      return;
    }

    const d = data.deal;
    const unit = symbol === "FUT" ? "억원" : "억원";
    const fmtVal = (v) => {
      const s = String(v || "0").trim();
      const num = parseFloat(s.replace(/,/g, "").replace(/\+/g, "")) || 0;
      const cls = num > 0 ? "up" : num < 0 ? "down" : "";
      return `<span class="${cls}">${s}${unit}</span>`;
    };
    const dateFmt = d.bizdate && d.bizdate.length === 8
      ? `${d.bizdate.slice(0, 4)}-${d.bizdate.slice(4, 6)}-${d.bizdate.slice(6, 8)}` : "";

    let progHtml = "";
    if (data.prog) {
      const p = data.prog;
      const items = [];
      if (p.arbitrageValue != null) items.push(`차익 ${fmtVal(p.arbitrageValue)}`);
      if (p.nonArbitrageValue != null) items.push(`비차익 ${fmtVal(p.nonArbitrageValue)}`);
      if (p.totalValue != null) items.push(`전체 ${fmtVal(p.totalValue)}`);
      if (items.length) {
        progHtml = `<div class="g-sec"><h4>⚙️ 프로그램 매매 동향</h4><p style="margin:4px 0; font-weight:700;">${items.join(" &nbsp;|&nbsp; ")}</p></div>`;
      }
    }

    let histHtml = "";
    if (data.history && data.history.length) {
      const rowsHtml = data.history.map((h) => {
        const dt = String(h.bizdate || h.date || "");
        const dStr = dt.length === 8 ? `${dt.slice(4, 6)}/${dt.slice(6, 8)}` : dt;
        return `<tr>
          <td>${dStr}</td>
          <td>${fmtVal(h.foreignValue || h.foreignerPureBuyQuant || 0)}</td>
          <td>${fmtVal(h.institutionalValue || h.organPureBuyQuant || 0)}</td>
          <td>${fmtVal(h.personalValue || h.individualPureBuyQuant || 0)}</td>
        </tr>`;
      }).join("");
      histHtml = `
        <div class="g-sec">
          <h4>📅 최근 일자별 수급 추이</h4>
          <table class="sup-tbl">
            <thead><tr><th>일자</th><th>외국인</th><th>기관</th><th>개인</th></tr></thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>`;
    }

    const naverUrl = `https://m.stock.naver.com/domestic/index/${symbol}/total`;
    document.getElementById("modalBody").innerHTML = `
      <p class="g-meta">기준일: ${dateFmt} · 단위: 억원 (순매수 빨강 / 순매도 파랑)</p>
      <div class="inv-grid3">
        <div class="inv-card"><div class="lbl">외국인</div><div class="val">${fmtVal(d.foreignValue)}</div></div>
        <div class="inv-card"><div class="lbl">기관</div><div class="val">${fmtVal(d.institutionalValue)}</div></div>
        <div class="inv-card"><div class="lbl">개인</div><div class="val">${fmtVal(d.personalValue)}</div></div>
      </div>
      ${progHtml}
      ${histHtml}
      <button class="btn btn-primary btn-full" id="btnModalNaverIdx" style="margin-top:8px;">네이버 증권 ${label} 상세 보기 ↗</button>
    `;
    document.getElementById("btnModalNaverIdx").addEventListener("click", () => {
      if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(naverUrl);
      else window.open(naverUrl, "_blank");
    });
  }

  ["cardKospi", "cardKosdaq", "cardFut"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("click", () => openIndexInvestorModal(el.dataset.sym, el.dataset.label));
    }
  });

  document.getElementById("btnRefreshIdx").addEventListener("click", () => {
    refreshMarketSignals();
    refreshGlobalMacro();
    loadMarketNews(currentNewsCat);
  });

  // ------------------------------------------------------------------
  // 글로벌 핵심 지표 (원/달러 환율 · 나스닥 · S&P500) + 실시간 증시 뉴스
  // ------------------------------------------------------------------
  let currentNewsCat = "mainnews";

  async function refreshGlobalMacro() {
    const renderM = (id, label, item, suffix = "") => {
      const el = document.getElementById(id);
      if (!el || !item) return;
      const cls = item.ratio > 0 ? "up" : item.ratio < 0 ? "down" : "";
      const sign = item.ratio > 0 ? "+" : "";
      el.innerHTML = `
        <div class="macro-lbl">${label}</div>
        <div class="macro-val">${item.price}${suffix}</div>
        <div class="macro-chg ${cls}">${sign}${item.ratio.toFixed(2)}%</div>
      `;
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
    currentNewsCat = category;
    const box = document.getElementById("newsListBox");
    if (!box) return;
    box.innerHTML = `<div style="padding:12px 0; color:#64748B;">뉴스를 불러오는 중...</div>`;
    const list = await window.SwingEngine.fetchMarketNews(category, 6);
    if (!list.length) {
      box.innerHTML = `<div style="padding:12px 0; color:#94A3B8;">불러온 뉴스가 없습니다.</div>`;
      return;
    }
    box.innerHTML = list.map((n, idx) => `
      <div class="news-item" data-nidx="${idx}">
        <div class="news-tit">${n.title}</div>
        <div class="news-meta">${n.office}${n.time ? " · " + n.time : ""}</div>
        ${n.summary ? `<div class="news-desc">${n.summary}</div>` : ""}
      </div>
    `).join("");

    box.querySelectorAll(".news-item").forEach((el) => {
      el.addEventListener("click", () => {
        const item = list[Number(el.dataset.nidx)];
        if (!item || !item.url) return;
        if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(item.url);
        else window.open(item.url, "_blank");
      });
    });
  }

  document.querySelectorAll(".news-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".news-tab").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      loadMarketNews(btn.dataset.ncat);
    });
  });

  // ------------------------------------------------------------------
  // 개별 종목 즉시 분석
  // ------------------------------------------------------------------
  async function runSingleSearch() {
    const q = document.getElementById("inputSingle").value.trim();
    if (!q) return;
    const btn = document.getElementById("btnSingle");
    btn.disabled = true;
    btn.textContent = "조회중...";
    try {
      const meta = await window.SwingEngine.searchSingleStock(q);
      if (!meta) {
        alert(`'${q}' 종목을 찾을 수 없습니다.`);
        return;
      }
      const [rows, sup, fnd, rowsKp] = await Promise.all([
        window.SwingEngine.fetchOhlcv(meta.code, 460),
        window.SwingEngine.fetchSupplyDemand(meta.code),
        window.SwingEngine.fetchFundamentals(meta.code),
        window.SwingEngine.fetchOhlcv("KOSPI", 460)
      ]);
      if (!rows || rows.length < 30) {
        alert("일봉 데이터가 부족합니다.");
        return;
      }
      const existing = state.byCode.get(meta.code);
      let rs = existing ? existing.rsRating : 50;
      if (!existing) {
        const diff = window.SwingEngine.computeRsRawScore(rows) - (rowsKp ? window.SwingEngine.computeRsRawScore(rowsKp) : 0);
        rs = Math.max(1, Math.min(99, Math.round(50 + diff * 1.1)));
      }
      const analysis = window.SwingEngine.analyzeStock(meta, rows, rs, sup, fnd);
      state.byCode.set(meta.code, analysis);
      const idx = state.allResults.findIndex((x) => x.meta.code === meta.code);
      if (idx >= 0) state.allResults[idx] = analysis;
      else state.allResults.unshift(analysis);
      applyFilters();
      selectStock(analysis);
      switchTab("detail");
    } catch (e) {
      alert("종목 분석 오류: " + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = "분석";
    }
  }

  document.getElementById("btnSingle").addEventListener("click", runSingleSearch);
  document.getElementById("inputSingle").addEventListener("keydown", (e) => {
    if (e.key === "Enter") runSingleSearch();
  });

  // ------------------------------------------------------------------
  // 전체 스윙 스캔
  // ------------------------------------------------------------------
  function setProgress(pct, text) {
    document.getElementById("progBar").style.width = `${pct}%`;
    document.getElementById("progText").textContent = text;
  }

  async function startScan() {
    if (state.scanning) return;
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

      setProgress(4, "유동성 상위 종목 목록 수집 중...");
      const universe = await window.SwingEngine.fetchStockUniverse({
        markets, topPerMarket, minMarketCapEok, minTradingValueEok, excludePreferred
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

      setProgress(68, "RS 상대강도 & 전문가 1차 스윙 분석 중...");
      const rsMap = window.SwingEngine.computeUniverseRsRatings(ohlcvMap);
      const prelim = [];
      for (const [code, rows] of ohlcvMap.entries()) {
        prelim.push(window.SwingEngine.analyzeStock(metaMap.get(code), rows, rsMap.get(code) || 50));
      }
      prelim.sort((a, b) => b.totalScore - a.totalScore);

      // 상위 후보 수급 + 실적 보강 (광역 스캔은 상위 80종목, 기본 60종목)
      const enrichLimit = topPerMarket >= 300 ? 80 : 60;
      const topCodes = prelim.slice(0, Math.min(enrichLimit, prelim.length)).map((x) => x.meta.code);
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
            item.meta, item.rows, rsMap.get(item.meta.code) || 50, extra.sup, extra.fnd
          );
        }
        return item;
      });
      finalResults.sort((a, b) => b.totalScore - a.totalScore);

      state.allResults = finalResults;
      state.byCode = new Map(finalResults.map((x) => [x.meta.code, x]));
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

  document.getElementById("btnScan").addEventListener("click", startScan);
  document.getElementById("btnStop").addEventListener("click", () => { state.cancelled = true; });

  // ------------------------------------------------------------------
  // 실시간 필터 & 추천 리스트 렌더링
  // ------------------------------------------------------------------
  document.getElementById("btnToggleFilter").addEventListener("click", (e) => {
    const body = document.getElementById("filterBody");
    const open = body.style.display !== "none";
    body.style.display = open ? "none" : "block";
    e.target.textContent = open ? "필터 펼치기 ▼" : "필터 접기 ▲";
  });

  const filterIds = [
    "selStrategy", "rngScore", "fltMinervini", "fltStage2", "fltRs70",
    "fltVcp", "fltSqueeze", "fltDoubleBuy", "fltCloud", "inpListSearch", "selSort"
  ];
  filterIds.forEach((id) => {
    document.getElementById(id).addEventListener("input", () => {
      if (id === "rngScore") {
        document.getElementById("lblMinScore").textContent = `최소 종합점수: ${document.getElementById(id).value}점`;
      }
      applyFilters();
    });
    document.getElementById(id).addEventListener("change", applyFilters);
  });

  document.getElementById("btnResetFlt").addEventListener("click", () => {
    document.getElementById("selStrategy").value = "ALL";
    document.getElementById("rngScore").value = "0";
    document.getElementById("lblMinScore").textContent = "최소 종합점수: 0점";
    ["fltMinervini", "fltStage2", "fltRs70", "fltVcp", "fltSqueeze", "fltDoubleBuy", "fltCloud"].forEach((id) => {
      document.getElementById(id).checked = false;
    });
    document.getElementById("inpListSearch").value = "";
    applyFilters();
  });

  document.getElementById("btnShareList").addEventListener("click", () => {
    if (!state.filtered.length) return alert("공유할 추천 종목이 없습니다.");
    const lines = ["[SwingPro KR 스윙 추천 종목 TOP 15]"];
    state.filtered.slice(0, 15).forEach((r, idx) => {
      const tp = r.tradePlan;
      lines.push(
        `${idx + 1}. [${r.grade}/${r.totalScore}점] ${r.meta.name}(${r.meta.code}) ${r.strategyType} | 현재 ${r.meta.closePrice.toLocaleString()}원(${r.meta.changeRate >= 0 ? "+" : ""}${r.meta.changeRate}%) | RS ${r.rsRating} | 손절 ${tp.stopLoss.toLocaleString()}(-${tp.riskPct}%) / 1차 ${tp.target1.toLocaleString()}`
      );
    });
    const text = lines.join("\n");
    if (window.AndroidBridge && window.AndroidBridge.shareText) {
      window.AndroidBridge.shareText("SwingPro KR 스윙 추천", text);
    } else {
      navigator.clipboard && navigator.clipboard.writeText(text);
      alert("클립보드에 복사되었습니다.");
    }
  });

  function applyFilters() {
    const strat = document.getElementById("selStrategy").value;
    const minScore = Number(document.getElementById("rngScore").value) || 0;
    const kw = document.getElementById("inpListSearch").value.trim().toLowerCase();
    const sortBy = document.getElementById("selSort").value;

    let list = state.allResults.filter((r) => {
      if (r.totalScore < minScore) return false;
      if (kw && !r.meta.name.toLowerCase().includes(kw) && !r.meta.code.includes(kw)) return false;
      if (strat === "BREAKOUT" && r.strategyType !== "돌파형" && r.strategyType !== "VCP돌파") return false;
      if (strat === "PULLBACK" && r.strategyType !== "눌림목형") return false;
      if (strat === "VCP" && !r.isVcp) return false;
      if (strat === "EP" && !r.isEp) return false;
      if (strat === "TREND" && r.strategyType !== "추세지속") return false;
      if (document.getElementById("fltMinervini").checked && r.minerviniPassed < 6) return false;
      if (document.getElementById("fltStage2").checked && r.stage !== 2) return false;
      if (document.getElementById("fltRs70").checked && r.rsRating < 70) return false;
      if (document.getElementById("fltVcp").checked && !r.isVcp) return false;
      if (document.getElementById("fltSqueeze").checked && !r.isBbSqueeze) return false;
      if (document.getElementById("fltDoubleBuy").checked) {
        if (!r.supply || !(r.supply.doubleBuyToday || r.supply.doubleBuyDays5d >= 2)) return false;
      }
      if (document.getElementById("fltCloud").checked && !r.aboveCloud) return false;
      return true;
    });

    if (sortBy === "score") list.sort((a, b) => b.totalScore - a.totalScore);
    else if (sortBy === "rs") list.sort((a, b) => b.rsRating - a.rsRating);
    else if (sortBy === "tval") list.sort((a, b) => b.tradingValueEok - a.tradingValueEok);
    else if (sortBy === "chg") list.sort((a, b) => b.meta.changeRate - a.meta.changeRate);
    else if (sortBy === "risk") list.sort((a, b) => a.tradePlan.riskPct - b.tradePlan.riskPct);

    state.filtered = list;
    document.getElementById("listCountLbl").textContent = `추천 종목 ${list.length}건 (전체 ${state.allResults.length}건)`;

    const box = document.getElementById("stockListContainer");
    if (!list.length) {
      box.innerHTML = `<div class="empty-box">${state.allResults.length ? "필터 조건에 맞는 종목이 없습니다." : "먼저 [시장·스캔] 탭에서 스캔을 실행해 주세요."}</div>`;
      return;
    }

    box.innerHTML = list.slice(0, 100).map((r) => {
      const m = r.meta;
      const chgCls = m.changeRate >= 0 ? "up" : "down";
      const sign = m.changeRate >= 0 ? "+" : "";
      const supTxt = r.supply && r.supply.dates.length ? r.supply.summaryText : "터치 시 수급 조회";
      const supCls = r.supply && (r.supply.doubleBuyToday || r.supply.doubleBuyDays5d >= 2) ? "tag-sup" : "";
      return `
        <div class="stock-card" data-code="${m.code}">
          <div class="sc-top">
            <div class="sc-left">
              <span class="grade-pill grade-${r.grade}">${r.grade}</span>
              <div>
                <div class="sc-name">${m.name} <span style="font-size:12px; color:#2563EB;">${r.totalScore}점</span></div>
                <div class="sc-code">${m.code} · ${m.market} · 거래대금 ${Math.round(r.tradingValueEok).toLocaleString()}억</div>
              </div>
            </div>
            <div class="sc-price">
              <div>${Math.round(m.closePrice).toLocaleString()}원</div>
              <div class="idx-chg ${chgCls}">${sign}${m.changeRate.toFixed(2)}%</div>
            </div>
          </div>
          <div class="sc-meta">
            <span class="tag tag-strat">${r.strategyType}</span>
            <span class="tag">RS ${r.rsRating}</span>
            <span class="tag">미너비니 ${r.minerviniPassed}/8</span>
            <span class="tag tag-risk">손절 -${r.tradePlan.riskPct}%</span>
            <span class="tag ${supCls}">${supTxt}</span>
          </div>
        </div>
      `;
    }).join("");

    box.querySelectorAll(".stock-card").forEach((el) => {
      el.addEventListener("click", async () => {
        const code = el.dataset.code;
        let item = state.byCode.get(code);
        if (!item) return;
        selectStock(item);
        switchTab("detail");
        if (!item.supply) {
          const [sup, fnd] = await Promise.all([
            window.SwingEngine.fetchSupplyDemand(code),
            window.SwingEngine.fetchFundamentals(code)
          ]);
          item = window.SwingEngine.analyzeStock(item.meta, item.rows, item.rsRating, sup, fnd);
          state.byCode.set(code, item);
          const i = state.allResults.findIndex((x) => x.meta.code === code);
          if (i >= 0) state.allResults[i] = item;
          if (state.selected && state.selected.meta.code === code) selectStock(item);
          applyFilters();
        }
      });
    });
  }

  // ------------------------------------------------------------------
  // 상세 화면 & 포지션 계산기 & 차트 컨트롤
  // ------------------------------------------------------------------
  function selectStock(a) {
    state.selected = a;
    document.getElementById("detailEmpty").style.display = "none";
    document.getElementById("detailContent").style.display = "block";

    const m = a.meta;
    const gEl = document.getElementById("dGrade");
    gEl.textContent = a.grade;
    gEl.className = `grade-pill grade-${a.grade}`;
    document.getElementById("dName").textContent = `${m.name} (${m.code})`;
    const chgCls = m.changeRate >= 0 ? "up" : "down";
    document.getElementById("dMeta").innerHTML = `${m.market} · <b>${Math.round(m.closePrice).toLocaleString()}원</b> <span class="${chgCls}">(${m.changeRate >= 0 ? "+" : ""}${m.changeRate.toFixed(2)}%)</span> · 종합 <b>${a.totalScore}점</b>`;

    document.getElementById("dBadges").innerHTML =
      `<span class="tag tag-strat">${a.strategyType}</span>` +
      a.badges.map((b) => `<span class="tag">${b}</span>`).join("");

    const tp = a.tradePlan;
    document.getElementById("dEntry").textContent = `${tp.entryPrice.toLocaleString()}원`;
    document.getElementById("dStop").textContent = `${tp.stopLoss.toLocaleString()}원 (-${tp.riskPct}%)`;
    document.getElementById("dT1").textContent = `${tp.target1.toLocaleString()}원 (+${tp.target1Pct}%)`;
    document.getElementById("dT2").textContent = `${tp.target2.toLocaleString()}원 (+${tp.target2Pct}%)`;
    document.getElementById("dStopBasis").textContent = `손절 근거: ${tp.stopBasis}`;
    recalcPosition();

    // 5대 점수 바
    document.getElementById("dTotalScore").textContent = a.totalScore;
    const bars = [
      ["추세·구조", a.trendScore, 25, "#3B82F6"],
      ["패턴·VCP", a.patternScore, 25, "#8B5CF6"],
      ["모멘텀·RS", a.momentumScore, 20, "#06B6D4"],
      ["수급·유동성", a.supplyScore, 20, "#10B981"],
      ["실적·CANSLIM", a.fundScore, 10, "#F59E0B"]
    ];
    document.getElementById("dScoreBars").innerHTML = bars.map(([lbl, val, max, clr]) => `
      <div class="score-bar-row">
        <span>${lbl}</span>
        <div class="sb-track"><div class="sb-fill" style="width:${(val / max) * 100}%; background:${clr};"></div></div>
        <span style="text-align:right; color:#475569; font-weight:700;">${val}/${max}</span>
      </div>
    `).join("");

    // 수급 테이블 (외인 · 기관 · 개인 3주체)
    const sup = a.supply;
    if (sup && sup.dates.length) {
      document.getElementById("dSupSummary").textContent =
        `${sup.summaryText} | 5일 추정: 외인 ${sup.foreign5dEok >= 0 ? "+" : ""}${sup.foreign5dEok.toFixed(1)}억 / 기관 ${sup.organ5dEok >= 0 ? "+" : ""}${sup.organ5dEok.toFixed(1)}억`;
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

    // 실시간 호가 잔량 비동기 조회
    loadOrderBook(a.meta.code);

    // 전문가 요약
    const fndTxt = a.fundamental ? a.fundamental.summaryText : "실적 조회 중";
    document.getElementById("dExpertMeta").innerHTML = `
      • <b>와인스타인:</b> ${a.stageLabel} | <b>오닐 RS:</b> ${a.rsRating} (신고가대비 ${a.dist52wHigh}%)<br>
      • <b>VCP:</b> ${a.isVcp ? "포착" : "미포착"} (${a.vcpContractions.join("%→")}%) | <b>ADR(20):</b> ${a.adr20}%<br>
      • <b>지표:</b> RSI ${a.rsi14} / 거래량 ${a.volRatio20}배 / 스퀴즈 ${a.isBbSqueeze ? "O" : "X"} / 구름위 ${a.aboveCloud ? "O" : "X"}<br>
      • <b>분기실적:</b> ${fndTxt}
    `;
    document.getElementById("dPosReasons").innerHTML = a.reasonsPos.map((x) => `✅ ${x}`).join("<br>");
    document.getElementById("dCautReasons").innerHTML = a.reasonsCaut.map((x) => `⚠️ ${x}`).join("<br>");

    // 미너비니 체크리스트
    document.getElementById("dMinerviniGrid").innerHTML = a.minerviniDetails.map(([txt, ok]) =>
      `<div style="color:${ok ? "#047857" : "#94A3B8"}; font-weight:${ok ? "600" : "400"};">${ok ? "✅" : "⬜"} ${txt}</div>`
    ).join("");

    // 현재 선택된 봉 주기(일/주/월/분봉)에 맞춰 차트 로드
    loadChartForTimeframe(state.currentTf);
  }

  async function loadChartForTimeframe(tf) {
    if (!state.selected) return;
    state.currentTf = tf;
    const a = state.selected;
    if (tf === "day") {
      chart.setData({ rows: a.rows, ind: a.ind, tradePlan: a.tradePlan, meta: a.meta, timeframe: "day" });
      return;
    }
    document.getElementById("chartHud").textContent = `${tf} 차트 데이터를 불러오는 중...`;
    const res = await window.SwingEngine.fetchTimeframeChart(a.meta.code, tf);
    if (!res || !res.rows.length) {
      document.getElementById("chartHud").textContent = `${tf} 데이터가 없어 일봉으로 표시합니다.`;
      chart.setData({ rows: a.rows, ind: a.ind, tradePlan: a.tradePlan, meta: a.meta, timeframe: "day" });
      return;
    }
    chart.setData({ rows: res.rows, ind: res.ind, tradePlan: a.tradePlan, meta: a.meta, timeframe: tf });
  }

  function recalcPosition() {
    if (!state.selected) return;
    const tp = state.selected.tradePlan;
    const capWon = (Number(document.getElementById("inpCap").value) || 0) * 10000;
    const riskPct = (Number(document.getElementById("inpRiskPct").value) || 1.5) / 100;
    const riskPerShare = Math.max(1, tp.entryPrice - tp.stopLoss);
    const qty = Math.max(0, Math.min(Math.floor((capWon * riskPct) / riskPerShare), Math.floor(capWon / tp.entryPrice)));
    const invest = qty * tp.entryPrice;
    const maxLoss = qty * riskPerShare;
    const p1 = qty * (tp.target1 - tp.entryPrice);
    const p2 = qty * (tp.target2 - tp.entryPrice);
    const wPct = capWon > 0 ? (invest / capWon) * 100 : 0;

    document.getElementById("dPosCalc").innerHTML = `
      📌 권장 매수 수량: <b>${qty.toLocaleString()}주</b> (투입금 ${invest.toLocaleString()}원 · 비중 ${wPct.toFixed(1)}%)<br>
      🛡️ 손절 시 손실: -${maxLoss.toLocaleString()}원<br>
      💰 1차(1:2) 수익: +${p1.toLocaleString()}원 / 2차(1:3): +${p2.toLocaleString()}원
    `;
  }

  async function loadOrderBook(code) {
    const area = document.getElementById("dOrderBookArea");
    if (!area) return;
    area.innerHTML = "실시간 매도·매수 호가 잔량 조회 중...";
    const ob = await window.SwingEngine.fetchAskingPrice(code);
    if (!ob || (ob.totalSell === 0 && ob.totalBuy === 0)) {
      area.innerHTML = "장 마감 또는 호가 잔량 정보 없음";
      return;
    }
    const tot = ob.totalSell + ob.totalBuy;
    const sellPct = Math.round((ob.totalSell / tot) * 100);
    const buyPct = 100 - sellPct;
    area.innerHTML = `
      <div style="display:flex; justify-content:space-between; font-weight:700; margin-bottom:5px;">
        <span class="down">매도잔량 ${ob.totalSell.toLocaleString()}주 (${sellPct}%)</span>
        <span class="up">매수잔량 ${ob.totalBuy.toLocaleString()}주 (${buyPct}%)</span>
      </div>
      <div style="display:flex; height:10px; border-radius:6px; overflow:hidden; background:#EEF2F7; margin-bottom:6px;">
        <div style="width:${sellPct}%; background:#3B82F6;"></div>
        <div style="width:${buyPct}%; background:#E11D48;"></div>
      </div>
      <div style="font-size:11px; color:#64748B;">※ 증권사별 거래원 상위 5곳은 아래 버튼으로 네이버 증권 창구 화면에서 바로 확인하세요.</div>
    `;
  }

  document.getElementById("btnOpenBroker").addEventListener("click", () => {
    if (!state.selected) return;
    const url = `https://m.stock.naver.com/domestic/stock/${state.selected.meta.code}/investors`;
    if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(url);
    else window.open(url, "_blank");
  });

  document.getElementById("inpCap").addEventListener("input", recalcPosition);
  document.getElementById("inpRiskPct").addEventListener("input", recalcPosition);
  document.getElementById("btnOpenNaver").addEventListener("click", () => {
    if (!state.selected) return;
    const url = `https://m.stock.naver.com/domestic/stock/${state.selected.meta.code}/total`;
    if (window.AndroidBridge && window.AndroidBridge.openExternalUrl) window.AndroidBridge.openExternalUrl(url);
    else window.open(url, "_blank");
  });

  // 봉 주기(일/주/월/분봉 드롭다운) 컨트롤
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

  btnMin.addEventListener("click", (e) => {
    e.stopPropagation();
    minDrop.classList.toggle("open");
  });

  document.querySelectorAll(".min-opt").forEach((opt) => {
    opt.addEventListener("click", (e) => {
      e.stopPropagation();
      minDrop.classList.remove("open");
      setActiveTfButton(opt.dataset.tf);
      loadChartForTimeframe(opt.dataset.tf);
    });
  });

  document.addEventListener("click", () => minDrop.classList.remove("open"));

  // 줌 / 십자선 / 초기화 버튼
  document.getElementById("btnZoomIn").addEventListener("click", () => chart.zoom(0.75));
  document.getElementById("btnZoomOut").addEventListener("click", () => chart.zoom(1.32));
  document.getElementById("btnChartReset").addEventListener("click", () => chart.resetView());
  document.getElementById("btnCrossMode").addEventListener("click", (e) => {
    const next = !chart.crosshairMode;
    chart.setCrosshairMode(next);
    e.target.classList.toggle("active", next);
  });

  // 차트 지표 토글 칩
  const bindChip = (btnId, chipId, prop) => {
    document.getElementById(btnId).addEventListener("click", () => {
      chart[prop] = !chart[prop];
      document.getElementById(chipId).classList.toggle("active", chart[prop]);
      chart.draw();
    });
  };
  bindChip("togMa", "chipMa", "showMa");
  bindChip("togBb", "chipBb", "showBb");
  bindChip("togCloud", "chipCloud", "showCloud");
  bindChip("togLvl", "chipLvl", "showLevels");
  bindChip("togFibo", "chipFibo", "showFibo");

  document.getElementById("togRsi").addEventListener("click", () => {
    chart.oscMode = "RSI";
    document.getElementById("chipRsi").classList.add("active");
    document.getElementById("chipMacd").classList.remove("active");
    chart.draw();
  });
  document.getElementById("togMacd").addEventListener("click", () => {
    chart.oscMode = "MACD";
    document.getElementById("chipMacd").classList.add("active");
    document.getElementById("chipRsi").classList.remove("active");
    chart.draw();
  });

  window.addEventListener("resize", () => { if (state.currentTab === "detail") chart.draw(); });

  // 초기 지수 신호등 + 글로벌 지표 + 증시 뉴스 로드
  refreshMarketSignals();
  refreshGlobalMacro();
  loadMarketNews("mainnews");
})();
