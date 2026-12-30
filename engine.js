/**
 * LDH투자 Private Quant MTS v6.0 — 통합 퀀트 · 스윙 · 스마트머니 매집 · 정밀타점 분석 엔진 (engine.js)
 * ------------------------------------------------------------------------------------
 * [SECTION 1] 네이티브 브리지(AndroidBridge / Web CORS 폴백) · 캐시 · 공통 유틸리티
 * [SECTION 2] 네이버 금융 실시간 시세 · 전종목 유니버스 · 재무 · 수급 수집기
 * [SECTION 3] 기술적 지표(SMA/EMA/BB/일목/RSI/MACD/ATR/ADR) · 주봉 MTF · RS 상대강도
 * [SECTION 4] 프라이스 액션(캔들/패턴/다우/일목NVE) · 변동성(ATR) 맞춤 매수·매도 시그널
 * [SECTION 5] 종목 종합 퀀트 분석(100점) · 매물벽 실질손익비(realRR) · 2단 정밀 지정가
 * [SECTION 6] 실시간 선물/호가/거시/뉴스 · 주도섹터(대장·후발주) · 체결강도/VWAP · 컨센서스
 * [SECTION 7] 1년 스윙 백테스트(트레일링 분할/고정) · 멀티종목 포트폴리오 Walk-Forward 검증
 * [SECTION 8] 보유 포지션 어드바이저(평단조정/피라미딩 5대 심사) · 퀀트 시계열 예측(부트스트랩 2,000회·3D 패턴)
 * [SECTION 9] 포지션 타점 및 손익비 진단(3중 MTF) · 특화 스캐너(종가 모멘텀 · 스마트머니 매집 · 이중바닥)
 */

(function () {
  // ==================================================================
  // [SECTION 1] 네이티브 브리지 · 인메모리 캐시 · 공통 파싱/수학 유틸리티
  // ==================================================================
  const _pending = new Map();
  let _reqSeq = 1;
  const _ohlcvCache = new Map();
  const _supplyCache = new Map();
  const _fundCache = new Map();
  const _consensusCache = new Map();
  const CACHE_TTL_MS = 10 * 60 * 1000;

  function clearCache() {
    _ohlcvCache.clear();
    _supplyCache.clear();
    _fundCache.clear();
    _consensusCache.clear();
  }

  function decodeBase64Utf8(b64) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder("utf-8").decode(bytes);
  }

  window.__onNativeHttp = function (reqId, ok, b64Body) {
    const entry = _pending.get(reqId);
    if (!entry) return;
    _pending.delete(reqId);
    try {
      const text = decodeBase64Utf8(b64Body || "");
      if (ok) entry.resolve(text);
      else entry.reject(new Error(text || "HTTP Error"));
    } catch (e) {
      entry.reject(e);
    }
  };

  const _isWebMode = !(window.AndroidBridge && typeof window.AndroidBridge.fetchUrl === "function");
  let _preferredWebProxy = -1; // -1: 미정, 0: direct, 1: allorigins, 2: corsproxy, 3: codetabs
  const _WEB_PROXIES = [
    (u) => u,
    (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
    (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
    (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`
  ];

  async function fetchWithTimeout(targetUrl, ms = 11000) {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), ms) : null;
    try {
      const r = await fetch(targetUrl, ctrl ? { signal: ctrl.signal } : undefined);
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.text();
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function webHttpGet(url) {
    const order = [];
    if (_preferredWebProxy >= 0) order.push(_preferredWebProxy);
    for (let i = 0; i < _WEB_PROXIES.length; i++) {
      if (i !== _preferredWebProxy) order.push(i);
    }
    let lastErr = null;
    for (const idx of order) {
      try {
        const text = await fetchWithTimeout(_WEB_PROXIES[idx](url), idx === 0 ? 4000 : 11000);
        if (text && text.length > 0) {
          _preferredWebProxy = idx;
          return text;
        }
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error("CORS 프록시 응답 없음");
  }

  function nativeHttpGet(url) {
    if (window.AndroidBridge && typeof window.AndroidBridge.fetchUrl === "function") {
      return new Promise((resolve, reject) => {
        const id = "r" + (_reqSeq++);
        const timer = setTimeout(() => {
          if (_pending.has(id)) {
            _pending.delete(id);
            reject(new Error("요청 시간 초과"));
          }
        }, 16000);
        _pending.set(id, {
          resolve: (t) => { clearTimeout(timer); resolve(t); },
          reject: (e) => { clearTimeout(timer); reject(e); }
        });
        window.AndroidBridge.fetchUrl(id, url);
      });
    }
    return webHttpGet(url);
  }

  function parseNum(v) {
    if (v === null || v === undefined) return 0;
    if (typeof v === "number") return isFinite(v) ? v : 0;
    const s = String(v).trim().replace(/,/g, "").replace(/%/g, "").replace(/\+/g, "");
    if (!s || s === "-" || s === "N/A") return 0;
    const n = parseFloat(s);
    return isFinite(n) ? n : 0;
  }

  function parseKoreanAmountEok(text) {
    if (!text) return 0;
    const s = String(text).replace(/,/g, "").replace(/원/g, "").trim();
    let total = 0;
    const mJo = s.match(/([\d.]+)\s*조/);
    if (mJo) total += parseFloat(mJo[1]) * 10000;
    const mEok = s.match(/([\d.]+)\s*억/);
    if (mEok) total += parseFloat(mEok[1]);
    if (total > 0) return total;
    const mMan = s.match(/([\d.]+)\s*백만/);
    if (mMan) return parseFloat(mMan[1]) / 100;
    return parseNum(s);
  }

  function isValidKrxCode(code) {
    return typeof code === "string" && /^[0-9A-Za-z]{6}$/.test(code.trim());
  }

  function isPreferredStock(code, name) {
    if (!code || code.length !== 6) return false;
    if (/우[0-9A-Z]?(\(전환\))?$/.test(name || "")) return true;
    return !code.endsWith("0");
  }

  function isExcludedStock(code, name, excludePref) {
    if (!isValidKrxCode(code)) return true;
    const up = (name || "").toUpperCase();
    const bad = [
      "스팩", "SPAC", "리츠", "REIT", "인프라", "맥쿼리", "ETN", "ETF",
      "KODEX", "TIGER", "KBSTAR", "ACE ", "SOL ", "ARIRANG", "HANARO",
      "KOSEF", "PLUS ", "RISE ", "TIMEFOLIO", "선물", "인버스", "레버리지"
    ];
    if (bad.some((k) => up.includes(k))) return true;
    if (excludePref && isPreferredStock(code, name)) return true;
    return false;
  }

  function tailSma(rows, len, offset = 0, field = "close") {
    if (!rows) return null;
    const end = rows.length - offset;
    const start = end - len;
    if (start < 0 || len <= 0) return null;
    let sum = 0;
    for (let i = start; i < end; i++) sum += (rows[i][field] || 0);
    return sum / len;
  }

  function fmtDateYMD(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}${m}${day}`;
  }

  // ==================================================================
  // [SECTION 2] 네이버 금융 실시간 시세 · 전종목 유니버스 · 재무 · 수급 수집기
  // ==================================================================
  async function fetchStockUniverse(opts) {
    const markets = opts.markets || ["KOSPI", "KOSDAQ"];
    const topPerMkt = opts.topPerMarket || 100;
    const minMcap = opts.minMarketCapEok ?? 1000;
    const minTval = opts.minTradingValueEok ?? 50;
    const exclPref = opts.excludePreferred !== false;

    const map = new Map();

    async function fetchPages(endpoint, market, totalItems) {
      const pageSize = 50;
      const pages = Math.max(1, Math.ceil(totalItems / pageSize));
      for (let p = 1; p <= pages; p++) {
        const url = `https://m.stock.naver.com/api/stocks/${endpoint}/${market}?page=${p}&pageSize=${pageSize}`;
        try {
          const txt = await nativeHttpGet(url);
          const data = JSON.parse(txt);
          const items = data.stocks || [];
          if (!items.length) break;
          for (const it of items) {
            if (it.stockEndType !== "stock") continue;
            const code = String(it.itemCode || "").trim();
            const name = String(it.stockName || "").trim();
            if (isExcludedStock(code, name, exclPref)) continue;
            const mcap = parseNum(it.marketValue);
            const tval = parseNum(it.accumulatedTradingValue) / 100.0;
            const closePrice = parseNum(it.closePrice);
            const changeRate = parseNum(it.fluctuationsRatio);
            const volume = Math.round(parseNum(it.accumulatedTradingVolume));

            if (!map.has(code)) {
              map.set(code, { code, name, market, closePrice, changeRate, marketCapEok: mcap, tradingValueEok: tval, volume });
            } else {
              const ex = map.get(code);
              if (mcap > 0 && ex.marketCapEok === 0) ex.marketCapEok = mcap;
              if (tval > ex.tradingValueEok) ex.tradingValueEok = tval;
            }
          }
        } catch (_) {
          break;
        }
      }
    }

    for (const mkt of markets) {
      // 거래량 건조 VCP 중소형주 누락 방지를 위해 시총 순위 페이지를 1페이지(+50종목) 추가 확보
      await fetchPages("marketValue", mkt, topPerMkt + 50);
      await fetchPages("quantTop", mkt, 50);
      await fetchPages("up", mkt, 30);
    }

    // 오늘의 주도 업종·테마 상위 종목을 스캔 유니버스에 자동 합류 (사각지대 제거!)
    if (Array.isArray(opts.extraStocks)) {
      for (const st of opts.extraStocks) {
        const code = String(st.code || "").trim().toUpperCase();
        const name = String(st.name || "").trim();
        if (!code || map.has(code) || isExcludedStock(code, name, exclPref)) continue;
        map.set(code, {
          code, name, market: st.market || "KOSPI",
          closePrice: st.closePrice || 0,
          changeRate: st.changeRate || 0,
          marketCapEok: st.marketCapEok || minMcap,
          tradingValueEok: st.tradingValueEok || minTval,
          volume: st.volume || 0
        });
      }
    }

    const list = [];
    for (const m of map.values()) {
      if (m.closePrice <= 0) continue;
      if (m.marketCapEok > 0 && m.marketCapEok < minMcap) continue;
      if (m.tradingValueEok < minTval) continue;
      list.push(m);
    }
    list.sort((a, b) => b.tradingValueEok - a.tradingValueEok);
    return list;
  }

  // 거래대금·시총 조건 완전 무시: 코스피/코스닥 전종목(상장 보통주) 수집
  async function fetchAllKrxStocks(opts = {}) {
    const markets = opts.markets || ["KOSPI", "KOSDAQ"];
    const exclPref = opts.excludePreferred !== false;
    const onProgress = opts.onProgress;
    const isCancelled = opts.isCancelled;
    const map = new Map();
    const pageSize = 100;

    for (const mkt of markets) {
      let page = 1;
      let doneMarket = false;
      while (!doneMarket && page <= 35) {
        if (isCancelled && isCancelled()) return [...map.values()];
        // 4페이지씩 병렬 수집으로 전종목 목록 고속 확보
        const batchPages = [];
        for (let k = 0; k < 4 && page <= 35; k++, page++) batchPages.push(page);
        const results = await Promise.all(batchPages.map(async (p) => {
          const url = `https://m.stock.naver.com/api/stocks/marketValue/${mkt}?page=${p}&pageSize=${pageSize}`;
          try {
            const txt = await nativeHttpGet(url);
            const data = JSON.parse(txt);
            return data.stocks || [];
          } catch (_) {
            return [];
          }
        }));
        for (const items of results) {
          if (!items.length) { doneMarket = true; continue; }
          for (const it of items) {
            if (it.stockEndType !== "stock") continue;
            const code = String(it.itemCode || "").trim();
            const name = String(it.stockName || "").trim();
            if (isExcludedStock(code, name, exclPref)) continue;
            const closePrice = parseNum(it.closePrice);
            if (closePrice <= 0) continue;
            const mcap = parseNum(it.marketValue);
            const tval = parseNum(it.accumulatedTradingValue) / 100.0;
            const changeRate = parseNum(it.fluctuationsRatio);
            const volume = Math.round(parseNum(it.accumulatedTradingVolume));
            if (!map.has(code)) {
              map.set(code, { code, name, market: mkt, closePrice, changeRate, marketCapEok: mcap, tradingValueEok: tval, volume });
            }
          }
          if (items.length < pageSize) doneMarket = true;
        }
        if (onProgress) onProgress(mkt, map.size);
      }
    }
    return [...map.values()];
  }

  // 스마트머니 매집 차트 정밀 탐지 엔진 (거래대금·시총 무관, 엄격 5단계 관문으로 상위 1~2%만 추출)
  function analyzeWhaleAccumulation(meta, rows) {
    if (!rows || rows.length < 80) return null;
    const n = rows.length;
    const last = rows[n - 1];
    const close = last.close;
    if (!close || close < 500) return null; // 500원 미만 초저가 왜곡 동전주 제외

    const ma20 = tailSma(rows, 20);
    const ma20Prev10 = tailSma(rows, 20, 10);
    const ma60 = tailSma(rows, 60);
    const ma120 = n >= 120 ? tailSma(rows, 120) : ma60;
    const ma224 = n >= 224 ? tailSma(rows, 224) : ma120;
    if (!ma20 || !ma60 || !ma20Prev10) return null;

    const vol5 = tailSma(rows, 5, 0, "volume") || 0;
    const vol20 = tailSma(rows, 20, 0, "volume") || 0;
    const vol60 = tailSma(rows, 60, 0, "volume") || 0;
    // 거래정지 직전·유령 호가(20일 평균 거래량 5,000주 미만) 제외 → 가짜 5배 거래량 왜곡 차단
    if (vol20 < 5000) return null;

    // [관문 1] 이미 급등 완료(설거지 위험) 및 하락 추세 투매 배제
    const disp20 = ((close / ma20) - 1) * 100;
    const ret20 = rows[n - 21] && rows[n - 21].close > 0 ? ((close / rows[n - 21].close) - 1) * 100 : 0;
    if (disp20 > 18 || ret20 > 35) return null;
    if (close < ma20 * 0.96 || ma20 < ma20Prev10 * 0.965) return null; // 20일선 이탈 하락세 제외

    // 1년(최대 240봉) 고저 및 40/60일 저변동성 박스권 계산
    const lookYear = Math.min(n, 240);
    let high52 = 0, low52 = Infinity;
    for (let i = n - lookYear; i < n; i++) {
      if (rows[i].high > high52) high52 = rows[i].high;
      if (rows[i].low > 0 && rows[i].low < low52) low52 = rows[i].low;
    }
    const pos52 = high52 > low52 ? (close - low52) / (high52 - low52) : 0.5;
    if (pos52 > 0.58) return null; // 진짜 바닥~중하단 매집 구간만 허용

    let boxHigh60 = 0, boxLow60 = Infinity;
    let boxHigh40 = 0, boxLow40 = Infinity;
    for (let i = n - 60; i < n; i++) {
      if (rows[i].high > boxHigh60) boxHigh60 = rows[i].high;
      if (rows[i].low > 0 && rows[i].low < boxLow60) boxLow60 = rows[i].low;
      if (i >= n - 40) {
        if (rows[i].high > boxHigh40) boxHigh40 = rows[i].high;
        if (rows[i].low > 0 && rows[i].low < boxLow40) boxLow40 = rows[i].low;
      }
    }
    const boxRange60 = boxLow60 > 0 ? ((boxHigh60 - boxLow60) / boxLow60) * 100 : 99;
    const boxRange40 = boxLow40 > 0 ? ((boxHigh40 - boxLow40) / boxLow40) * 100 : 99;
    if (boxRange40 > 26 && boxRange60 > 32) return null; // 박스권 횡보가 아닌 난잡한 차트 제외
    if (close <= boxLow60 * 1.03) return null; // 바닥 지지 반등 없이 신저가에 붙어있는 종목 제외

    // [관문 2] 진짜 매집봉 탐지 (거래량 3.5배+ & 장중 +7%+ & 종가 방어 & 이후 저점 이탈 없음)
    let accumBarCount = 0;
    let upperShadowSpikeCount = 0;
    let spikeVolSum = 0;
    let spikeBodyPvSum = 0;
    let firstSpikeIdx = -1;
    let lastSpikeIdx = -1;
    let maxVolRatio = 0;
    for (let i = Math.max(20, n - 60); i < n; i++) {
      const r = rows[i];
      const prev = rows[i - 1];
      if (!prev || prev.close <= 0) continue;
      let v20Local = 0;
      for (let j = i - 20; j < i; j++) v20Local += (rows[j].volume || 0);
      v20Local /= 20;
      if (v20Local <= 0) continue;

      const vRatio = r.volume / v20Local;
      const highPct = ((r.high / prev.close) - 1) * 100;
      const closePct = ((r.close / prev.close) - 1) * 100;
      const rng = Math.max(1, r.high - r.low);
      const upperShadow = (r.high - Math.max(r.open, r.close)) / rng;

      // 엄격 기준: 거래량 3.5배 이상 + 장중 고가 +7% 이상 + 종가 -1% 이상 방어(투매 음봉 제외)
      if (vRatio >= 3.5 && highPct >= 7.0 && closePct >= -1.0) {
        // 사후 검증: 매집봉 출현 이후 종가가 그날 저점 -7% 아래로 무너졌으면 설거지(가짜)로 탈락!
        let brokeFloor = false;
        for (let f = i + 1; f < n; f++) {
          if (rows[f].close < r.low * 0.93) { brokeFloor = true; break; }
        }
        if (brokeFloor) continue;

        if (lastSpikeIdx < 0 || i - lastSpikeIdx >= 4) {
          accumBarCount++;
          spikeVolSum += r.volume;
          // 윗꼬리 왜곡을 배제한 몸통 중심가((시가+종가)/2)로 매집봉 체결 단가 누적
          const bodyMid = (r.open + r.close) / 2;
          spikeBodyPvSum += bodyMid * r.volume;
          if (firstSpikeIdx < 0) firstSpikeIdx = i;
          lastSpikeIdx = i;
          if (vRatio > maxVolRatio) maxVolRatio = vRatio;
          if (upperShadow >= 0.38 && highPct >= 8.0) upperShadowSpikeCount++;
        }
      }
    }

    // [관문 3] OBV 숨은 매집 · 거래량 건조 · 이평 밀집/224선 구조 검증
    const obvStart = Math.max(0, n - 70);
    let obv = 0;
    let obv60High = -Infinity, obv60Low = Infinity;
    let obvAtStart40 = 0;
    for (let i = obvStart + 1; i < n; i++) {
      if (rows[i].close > rows[i - 1].close) obv += (rows[i].volume || 0);
      else if (rows[i].close < rows[i - 1].close) obv -= (rows[i].volume || 0);
      if (i === n - 40) obvAtStart40 = obv;
      if (i >= n - 60) {
        if (obv > obv60High) obv60High = obv;
        if (obv < obv60Low) obv60Low = obv;
      }
    }
    const obvPos = obv60High > obv60Low ? (obv - obv60Low) / (obv60High - obv60Low) : 0.5;
    const priceChg40 = rows[n - 41] && rows[n - 41].close > 0 ? ((close / rows[n - 41].close) - 1) * 100 : 0;
    const hasObvAccum = obv > obvAtStart40 && obvPos >= 0.85 && priceChg40 <= 12;

    // 핵심 필수 관문: 진짜 매집봉 2회 이상 OR (초대형 5배+ 매집봉 1회 + OBV 숨은매집)
    if (!(accumBarCount >= 2 || (accumBarCount === 1 && maxVolRatio >= 5.0 && hasObvAccum))) {
      return null;
    }

    const spikeAvgVol = accumBarCount > 0 ? spikeVolSum / accumBarCount : 0;
    const isVolDry = spikeAvgVol > 0 && vol5 <= spikeAvgVol * 0.25 && vol5 <= vol20 * 0.82;

    const maVals = [ma20, ma60, ma120].filter((x) => x && x > 0);
    const maSpread = maVals.length >= 2 ? ((Math.max(...maVals) - Math.min(...maVals)) / Math.min(...maVals)) * 100 : 99;
    const isMaCoiled = maSpread <= 7.5;

    const ratio224 = ma224 > 0 ? close / ma224 : 0;
    const isNear224 = ratio224 >= 0.95 && ratio224 <= 1.09 && close >= ma20;

    // [관문 4] 3대 구조 확인(OBV 매집 / 거래량 건조 / 이평밀집·224선) 중 최소 2개 이상 동시 충족 필수!
    const structHits = (hasObvAccum ? 1 : 0) + (isVolDry ? 1 : 0) + ((isMaCoiled || isNear224) ? 1 : 0);
    if (structHits < 2) return null;

    // 정밀 점수 산출 (0~100점)
    let score = 0;
    const signals = [];

    if (accumBarCount >= 3) {
      score += 32;
      signals.push(`매집봉 ${accumBarCount}회(${maxVolRatio.toFixed(1)}배)`);
    } else if (accumBarCount === 2) {
      score += 24;
      signals.push(`매집봉 2회(${maxVolRatio.toFixed(1)}배)`);
    } else {
      score += 18;
      signals.push(`초대형 매집봉(${maxVolRatio.toFixed(1)}배)`);
    }
    if (upperShadowSpikeCount >= 1) {
      score += 6;
      signals.push("윗꼬리 매물소화");
    }

    if (pos52 <= 0.42) { score += 12; signals.push(`저점권(${Math.round(pos52 * 100)}%)`); }
    else { score += 6; }

    const tightBox = Math.min(boxRange40, boxRange60);
    if (tightBox <= 18) { score += 14; signals.push(`고밀도 박스응축(${Math.round(tightBox)}%)`); }
    else if (tightBox <= 24) { score += 10; signals.push(`변동성 수축횡보(${Math.round(tightBox)}%)`); }
    else { score += 5; }

    if (hasObvAccum) { score += 14; signals.push("OBV 선행유입"); }
    if (isVolDry) { score += 12; signals.push("거래량 수축건조"); }
    if (isMaCoiled) { score += 10; signals.push(`이평 밀집(${maSpread.toFixed(1)}%)`); }
    if (isNear224) { score += 10; signals.push(ratio224 >= 1.0 ? "224MA 안착" : "224MA 돌파임박"); }

    let hadSpring = false;
    for (let i = n - 15; i < n - 1; i++) {
      if (rows[i].low < ma20 * 0.96 && rows[i].close < ma20 && close >= ma20 * 1.005) {
        hadSpring = true; break;
      }
    }
    if (hadSpring) { score += 6; signals.push("지지 회복(Spring)"); }

    const finalScore = Math.min(100, Math.round(score));
    // [관문 5] 최소 75점 이상 A급 정예 매집 차트만 최종 통과
    if (finalScore < 75) return null;

    // 정밀 세력 추정 평단가: [매집 시작점 앵커 구간 최대 매물대 POC(70%) + 매집봉 몸통 중심 평단(30%)]
    // 1) 매집 시작점(Anchor) 산출: 최근 90일 저점일 또는 첫 매집봉일 중 앞선 시점 (최소 40일~최대 110일)
    const lookAnchor = Math.min(n, 90);
    let low90 = Infinity, low90Idx = n - lookAnchor;
    for (let i = n - lookAnchor; i < n; i++) {
      if (rows[i].low > 0 && rows[i].low < low90) { low90 = rows[i].low; low90Idx = i; }
    }
    const rawAnchor = firstSpikeIdx >= 0 ? Math.min(firstSpikeIdx, low90Idx) - 5 : low90Idx - 5;
    const anchorIdx = Math.max(Math.max(0, n - 110), Math.min(n - 40, rawAnchor));
    const anchorDays = n - anchorIdx;

    // 2) 매집 구간 내 24구간 가격대별 매물대(Volume Profile) → 최대 매물대 POC & 핵심 매집 구간(55% Value Area)
    let minP = Infinity, maxP = 0;
    for (let i = anchorIdx; i < n; i++) {
      const bLow = Math.min(rows[i].open, rows[i].close);
      const bHigh = Math.max(rows[i].open, rows[i].close);
      if (rows[i].low > 0 && rows[i].low < minP) minP = rows[i].low;
      if (bHigh > maxP) maxP = bHigh;
    }
    if (maxP <= minP) { minP = close * 0.95; maxP = close * 1.05; }
    const BINS = 24;
    const binStep = (maxP - minP) / BINS;
    const bins = new Float64Array(BINS);
    let totalBinVol = 0;
    for (let i = anchorIdx; i < n; i++) {
      const r = rows[i];
      const v = r.volume || 0;
      if (v <= 0) continue;
      // 윗꼬리 추격 왜곡을 줄이기 위해 몸통(시가~종가) 및 아래꼬리 영역에 거래량 배분
      const lo = Math.min(r.low, r.open, r.close);
      const hi = Math.max(r.open, r.close);
      // 양봉/보합은 1.0배, 하락 음봉은 0.55배 가중치로 매집 단가 편향 보정
      const wVol = r.close >= r.open ? v : v * 0.55;
      const bStart = Math.max(0, Math.min(BINS - 1, Math.floor((lo - minP) / binStep)));
      const bEnd = Math.max(bStart, Math.min(BINS - 1, Math.floor((hi - minP) / binStep)));
      const perBin = wVol / (bEnd - bStart + 1);
      for (let b = bStart; b <= bEnd; b++) {
        bins[b] += perBin;
        totalBinVol += perBin;
      }
    }

    let pocBin = 0, maxBinVol = -1;
    for (let b = 0; b < BINS; b++) {
      if (bins[b] > maxBinVol) { maxBinVol = bins[b]; pocBin = b; }
    }
    const pocPrice = minP + (pocBin + 0.5) * binStep;

    // POC 중심으로 좌우 확장하며 누적 거래량 55% 핵심 매집 방어 구간 산출
    let loBin = pocBin, hiBin = pocBin, accVol = bins[pocBin];
    const targetVol = totalBinVol * 0.55;
    while (accVol < targetVol && (loBin > 0 || hiBin < BINS - 1)) {
      const leftV = loBin > 0 ? bins[loBin - 1] : -1;
      const rightV = hiBin < BINS - 1 ? bins[hiBin + 1] : -1;
      if (leftV >= rightV && loBin > 0) { loBin--; accVol += bins[loBin]; }
      else if (hiBin < BINS - 1) { hiBin++; accVol += bins[hiBin]; }
      else break;
    }
    const zoneLow = roundKrxPrice(minP + loBin * binStep);
    const zoneHigh = roundKrxPrice(minP + (hiBin + 1) * binStep);

    // 3) 매집봉 몸통 중심 평단(30%) + 매집 구간 최대 매물대 POC(70%) 결합
    const spikeBodyAvg = spikeVolSum > 0 ? (spikeBodyPvSum / spikeVolSum) : pocPrice;
    const estAvgPrice = roundKrxPrice(pocPrice * 0.70 + spikeBodyAvg * 0.30);
    const gapFromAvgPct = estAvgPrice > 0 ? Math.round(((close / estAvgPrice) - 1) * 1000) / 10 : 0;

    let phase = "BASE";
    let phaseLabel = "바닥 응축";
    if (finalScore >= 86 && (isMaCoiled || isNear224) && isVolDry && close >= ma20) {
      phase = "READY";
      phaseLabel = "돌파 임박";
    } else if (accumBarCount >= 2 || hasObvAccum) {
      phase = "ACCUM";
      phaseLabel = "매집 진행";
    }

    // 당일 모멘텀 점화 탐지 (장중 시간 보정 예상 거래량 반영)
    const volMult = getIntradayVolumeMultiplier(last.date);
    const todayVolEff = (last.volume || 0) * volMult;
    const todayVolRatio = vol20 > 0 ? Math.round((todayVolEff / vol20) * 100) / 100 : 1;
    const prevClose = rows[n - 2] ? rows[n - 2].close : close;
    const todayRetPct = prevClose > 0 ? ((close / prevClose) - 1) * 100 : 0;
    const todayDcr = last.high > last.low ? (close - last.low) / (last.high - last.low) : 0.5;
    let prevBoxHigh20 = 0;
    for (let i = Math.max(0, n - 21); i < n - 1; i++) {
      if (rows[i].high > prevBoxHigh20) prevBoxHigh20 = rows[i].high;
    }
    const brokeBox = close >= boxHigh40 * 0.985 || close >= prevBoxHigh20 * 0.995;
    const broke224 = ma224 > 0 && prevClose < ma224 && close >= ma224;
    const isLaunchToday = close > last.open && todayRetPct >= 3.2 && todayRetPct <= 22
      && todayVolRatio >= 1.8 && todayDcr >= 0.58 && (brokeBox || broke224 || todayRetPct >= 5.0);
    const launchReason = isLaunchToday
      ? (broke224 ? "224MA 돌파 점화" : brokeBox ? "박스 상단 돌파" : `거래량 ${todayVolRatio.toFixed(1)}배 점화`)
      : "";
    if (isLaunchToday) {
      phase = "LAUNCH";
      phaseLabel = "모멘텀 점화";
      signals.unshift(launchReason);
    }

    return {
      code: meta.code,
      name: meta.name,
      market: meta.market,
      closePrice: Math.round(close),
      changeRate: meta.changeRate || 0,
      marketCapEok: meta.marketCapEok || 0,
      tradingValueEok: Math.round((meta.tradingValueEok || 0) * 10) / 10,
      accumScore: finalScore,
      phase,
      phaseLabel,
      isLaunchToday,
      launchReason,
      todayVolRatio,
      accumBarCount,
      maxVolRatio: Math.round(maxVolRatio * 10) / 10,
      boxRange: Math.round(tightBox),
      pos52Pct: Math.round(pos52 * 100),
      estAvgPrice,
      pocPrice: roundKrxPrice(pocPrice),
      zoneLow,
      zoneHigh,
      anchorDays,
      gapFromAvgPct,
      hasObvAccum,
      isVolDry,
      isMaCoiled,
      isNear224,
      signals: signals.slice(0, 5)
    };
  }

  function parseNxtInfo(ov) {
    if (!ov || typeof ov !== "object") return null;
    const price = parseNum(ov.overPrice);
    let chg = parseNum(ov.fluctuationsRatio);
    const cmp = ov.compareToPreviousPrice || {};
    const isNeg = cmp.code === "4" || cmp.code === "5" || cmp.name === "FALLING" || cmp.name === "LOWER_LIMIT";
    if (isNeg && chg > 0) chg = -chg;
    const session = String(ov.tradingSessionType || "");
    const status = String(ov.overMarketStatus || "");
    const tradable = ov.tradableStatus === "tradable" || price > 0;
    const sessionLabel = session === "PRE_MARKET" ? "NXT 프리"
      : session === "AFTER_MARKET" ? "NXT 애프터"
      : session === "REGULAR_MARKET" ? "NXT 정규" : "NXT";
    const isActiveExtended = (session === "PRE_MARKET" || session === "AFTER_MARKET") && price > 0;
    const dtStr = String(ov.localTradedAt || "");
    const timeStr = dtStr.length >= 16 ? dtStr.slice(11, 16) : "";
    return {
      tradable, session, sessionLabel, status,
      price, changeRate: chg, timeStr, isActiveExtended
    };
  }

  async function fetchBasicMeta(code) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!isValidKrxCode(cleanCode)) return null;
    try {
      const d = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${encodeURIComponent(cleanCode)}/basic`));
      if (!d || (!d.stockName && !d.itemCode && !d.closePrice)) return null;
      const name = d.stockName || cleanCode;
      const mktRaw = String((d.stockExchangeType && d.stockExchangeType.nameEng) || "KOSPI").toUpperCase();
      const market = mktRaw.includes("KOSDAQ") ? "KOSDAQ" : mktRaw.includes("KONEX") ? "KONEX" : "KOSPI";
      const closePrice = parseNum(d.closePrice);
      const changeRate = parseNum(d.fluctuationsRatio);
      const nxt = parseNxtInfo(d.overMarketPriceInfo);
      let mcap = 0, tval = 0, vol = 0;
      try {
        const it = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${encodeURIComponent(cleanCode)}/integration`));
        for (const info of (it.totalInfos || [])) {
          if (info.code === "marketValue") mcap = parseKoreanAmountEok(info.value);
          else if (info.code === "accumulatedTradingValue") tval = parseKoreanAmountEok(info.value);
          else if (info.code === "accumulatedTradingVolume") vol = Math.round(parseNum(info.value));
        }
      } catch (_) {}
      return { code: cleanCode, name, market, closePrice, changeRate, marketCapEok: mcap, tradingValueEok: tval, volume: vol, nxt };
    } catch (_) {
      // 1차 API 장애 시 네이버 실시간 polling API로 자동 폴백
      try {
        const p = JSON.parse(await nativeHttpGet(`https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:${encodeURIComponent(cleanCode)}`));
        const d = p && p.result && p.result.areas && p.result.areas[0] && p.result.areas[0].datas && p.result.areas[0].datas[0];
        if (!d || !d.nv) return null;
        return {
          code: cleanCode,
          name: d.nm || cleanCode,
          market: d.mt === "2" ? "KOSDAQ" : "KOSPI",
          closePrice: Number(d.nv) || 0,
          changeRate: Number(d.cr) || 0,
          marketCapEok: d.countOfListedStock ? Math.round((Number(d.nv) * Number(d.countOfListedStock)) / 1e8) : 0,
          tradingValueEok: d.aa ? Math.round(Number(d.aa) / 1e8) : 0,
          volume: Number(d.aq) || 0,
          nxt: parseNxtInfo(d.nxtOverMarketPriceInfo)
        };
      } catch (__) {
        return null;
      }
    }
  }

  async function searchAutocomplete(query, limit = 12) {
    const q = (query || "").trim();
    if (!q) return [];

    async function fetchAc(keyword) {
      const url = `https://ac.stock.naver.com/ac?q=${encodeURIComponent(keyword)}&target=stock,etf,etn`;
      const data = JSON.parse(await nativeHttpGet(url));
      const out = [];
      const seen = new Set();
      for (const it of (data.items || [])) {
        const code = String(it.code || "").trim().toUpperCase();
        const isKor = it.nationCode === "KOR" || String(it.url || "").startsWith("/domestic/stock/");
        if (isKor && isValidKrxCode(code) && !seen.has(code)) {
          seen.add(code);
          out.push({
            code,
            name: it.name || code,
            market: it.typeName || it.typeCode || "국내"
          });
        }
      }
      return out;
    }

    try {
      let list = await fetchAc(q);
      const compact = q.replace(/\s+/g, "");
      if (!list.length && compact && compact !== q) {
        list = await fetchAc(compact);
      }
      // 6자리 영숫자 코드 직접 입력 시 자동완성에 없으면 기본 메타 조회로 보강
      if (!list.length && isValidKrxCode(compact)) {
        const direct = await fetchBasicMeta(compact);
        if (direct) list.push({ code: direct.code, name: direct.name, market: direct.market });
      }
      // 정확 일치 → 앞부분 일치 → 일반 일치 순 정렬
      const qLow = compact.toLowerCase();
      list.sort((a, b) => {
        const aName = a.name.replace(/\s+/g, "").toLowerCase();
        const bName = b.name.replace(/\s+/g, "").toLowerCase();
        const rank = (nm, cd) => (nm === qLow || cd.toLowerCase() === qLow) ? 0 : nm.startsWith(qLow) ? 1 : 2;
        return rank(aName, a.code) - rank(bName, b.code);
      });
      return list.slice(0, limit);
    } catch (_) {
      return [];
    }
  }

  async function searchSingleStock(query) {
    const q = (query || "").trim();
    if (!q) return null;
    const compact = q.replace(/\s+/g, "").toUpperCase();
    if (isValidKrxCode(compact)) {
      const m = await fetchBasicMeta(compact);
      if (m) return m;
    }
    try {
      const list = await searchAutocomplete(q, 15);
      for (const it of list) {
        const m = await fetchBasicMeta(it.code);
        if (m) return m;
        // basic API가 일시 실패해도 자동완성 메타로 폴백 (일봉에서 가격 자동 보강)
        return {
          code: it.code, name: it.name,
          market: String(it.market || "").includes("코스닥") ? "KOSDAQ" : "KOSPI",
          closePrice: 0, changeRate: 0, marketCapEok: 0, tradingValueEok: 0, volume: 0
        };
      }
    } catch (_) {}
    return null;
  }

  async function fetchOhlcv(symbol, days = 460, timeframe = "day") {
    const cacheKey = `${symbol}_${timeframe}`;
    const now = Date.now();
    const cached = _ohlcvCache.get(cacheKey);
    const ttl = timeframe === "day" ? CACHE_TTL_MS : 60 * 1000;
    if (cached && now - cached.ts < ttl) return cached.rows;

    const endDt = new Date(now + 86400000);
    const startDt = new Date(now - days * 86400000);
    const url = `https://fchart.stock.naver.com/siseJson.naver?symbol=${encodeURIComponent(symbol)}&requestType=1&startTime=${fmtDateYMD(startDt)}&endTime=${fmtDateYMD(endDt)}&timeframe=${timeframe}`;
    try {
      const raw = await nativeHttpGet(url);
      const normalized = raw.trim().replace(/'/g, '"').replace(/,\s*\]/g, "]");
      const arr = JSON.parse(normalized);
      if (!Array.isArray(arr) || arr.length < 2) return null;
      const rows = [];
      for (let i = 1; i < arr.length; i++) {
        const r = arr[i];
        if (!Array.isArray(r) || r.length < 6) continue;
        const dStr = String(r[0]).trim();
        let o = Number(r[1]), h = Number(r[2]), l = Number(r[3]), c = Number(r[4]), v = Number(r[5]) || 0;
        if (!c || c <= 0) continue;
        if (!o || o <= 0) o = c;
        if (!h || h <= 0) h = Math.max(o, c);
        if (!l || l <= 0) l = Math.min(o, c);
        rows.push({
          date: dStr.length === 8 ? `${dStr.slice(0, 4)}-${dStr.slice(4, 6)}-${dStr.slice(6, 8)}` : dStr,
          open: o, high: h, low: l, close: c, volume: v
        });
      }
      if (!rows.length) return null;
      _ohlcvCache.set(cacheKey, { ts: now, rows });
      return rows;
    } catch (_) {
      return null;
    }
  }

  async function fetchMinuteBars(code, intervalMin = 5) {
    const now = Date.now();
    const rawKey = `${code}_min1_raw`;
    let min1 = null;
    const cached = _ohlcvCache.get(rawKey);
    if (cached && now - cached.ts < 45 * 1000) {
      min1 = cached.rows;
    } else {
      const endDt = new Date(now + 86400000);
      const startDt = new Date(now - 10 * 86400000);
      const url = `https://api.stock.naver.com/chart/domestic/item/${encodeURIComponent(code)}/minute?startDateTime=${fmtDateYMD(startDt)}0900&endDateTime=${fmtDateYMD(endDt)}2000`;
      try {
        const items = JSON.parse(await nativeHttpGet(url));
        if (!Array.isArray(items) || !items.length) return null;
        min1 = [];
        let prevDay = "";
        let prevCumVol = 0;
        for (const it of items) {
          const dt = String(it.localDateTime || "");
          if (dt.length < 12) continue;
          const dayPart = dt.slice(0, 8);
          const hh = Number(dt.slice(8, 10));
          const mm = Number(dt.slice(10, 12));
          const o = Number(it.openPrice) || Number(it.currentPrice);
          const h = Number(it.highPrice) || o;
          const l = Number(it.lowPrice) || o;
          const c = Number(it.currentPrice) || o;
          const cumV = Number(it.accumulatedTradingVolume) || 0;
          let vol = 0;
          if (dayPart !== prevDay) {
            vol = cumV;
            prevDay = dayPart;
          } else {
            vol = Math.max(0, cumV - prevCumVol);
          }
          prevCumVol = cumV;
          if (!c || c <= 0) continue;
          min1.push({
            dayPart, hh, mm,
            date: `${dt.slice(4, 6)}-${dt.slice(6, 8)} ${dt.slice(8, 10)}:${dt.slice(10, 12)}`,
            open: o, high: h, low: l, close: c, volume: vol
          });
        }
        if (min1.length) _ohlcvCache.set(rawKey, { ts: now, rows: min1 });
      } catch (_) {
        return null;
      }
    }

    if (!min1 || !min1.length) return null;
    if (intervalMin <= 1) return min1;

    // 3분 / 5분 / 10분 / 15분 / 30분 / 60분(시간봉) 집계
    const grouped = [];
    let curKey = "";
    let curBar = null;
    for (const b of min1) {
      const totalM = b.hh * 60 + b.mm;
      const bucketM = Math.floor(totalM / intervalMin) * intervalMin;
      const bH = String(Math.floor(bucketM / 60)).padStart(2, "0");
      const bM = String(bucketM % 60).padStart(2, "0");
      const key = `${b.dayPart}_${bH}${bM}`;
      if (key !== curKey) {
        if (curBar) grouped.push(curBar);
        curKey = key;
        curBar = {
          date: `${b.dayPart.slice(4, 6)}-${b.dayPart.slice(6, 8)} ${bH}:${bM}`,
          open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume
        };
      } else {
        if (b.high > curBar.high) curBar.high = b.high;
        if (b.low < curBar.low) curBar.low = b.low;
        curBar.close = b.close;
        curBar.volume += b.volume;
      }
    }
    if (curBar) grouped.push(curBar);
    return grouped;
  }

  async function fetchTimeframeChart(code, tf) {
    let rows = null;
    let prevDayClose = null;
    if (tf === "day") rows = await fetchOhlcv(code, 460, "day");
    else if (tf === "week") rows = await fetchOhlcv(code, 1200, "week");
    else if (tf === "month") rows = await fetchOhlcv(code, 2600, "month");
    else if (tf.endsWith("m")) {
      const mins = parseInt(tf, 10) || 5;
      rows = await fetchMinuteBars(code, mins);
    }
    if (!rows || !rows.length) return null;
    const ind = computeIndicators(rows);

    // 분봉 전용: 당일 VWAP (거래량가중평균가) & 전일 종가 계산
    if (tf.endsWith("m")) {
      const vwap = new Array(rows.length).fill(null);
      let curDay = "", cumPV = 0, cumV = 0;
      const lastDay = rows[rows.length - 1].date.slice(0, 5);
      for (let i = 0; i < rows.length; i++) {
        const dPart = rows[i].date.slice(0, 5);
        if (dPart !== curDay) {
          if (curDay && dPart === lastDay && i > 0) prevDayClose = rows[i - 1].close;
          curDay = dPart;
          cumPV = 0;
          cumV = 0;
        }
        const tp = (rows[i].high + rows[i].low + rows[i].close) / 3;
        const v = Math.max(1, rows[i].volume);
        cumPV += tp * v;
        cumV += v;
        vwap[i] = cumV > 0 ? cumPV / cumV : rows[i].close;
      }
      ind.vwap = vwap;
      ind.prevDayClose = prevDayClose;
    }

    return { rows, ind, timeframe: tf };
  }

  async function fetchSupplyDemand(code) {
    const now = Date.now();
    const cached = _supplyCache.get(code);
    if (cached && now - cached.ts < CACHE_TTL_MS) return cached.info;

    const info = {
      code, dates: [], foreignNet: [], organNet: [], indivNet: [], closePrices: [],
      foreignHoldRatio: 0, foreignConsec: 0, organConsec: 0,
      doubleBuyToday: false, doubleBuyDays5d: 0,
      foreignTodayEok: 0, organTodayEok: 0, indivTodayNet: 0,
      foreign5dEok: 0, organ5dEok: 0,
      foreignAvgPrice: 0, organAvgPrice: 0, majorAvgPrice: 0,
      major20dEok: 0, major40dEok: 0, majorBuyDays20d: 0,
      summaryText: "수급 데이터 없음"
    };
    try {
      const items = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${code}/trend?pageSize=40&page=1`));
      if (!Array.isArray(items) || !items.length) return info;

      items.forEach((it, idx) => {
        const d = String(it.bizdate || "");
        info.dates.push(d.length === 8 ? `${d.slice(4, 6)}/${d.slice(6, 8)}` : d);
        info.foreignNet.push(Math.round(parseNum(it.foreignerPureBuyQuant)));
        info.organNet.push(Math.round(parseNum(it.organPureBuyQuant)));
        info.indivNet.push(Math.round(parseNum(it.individualPureBuyQuant)));
        info.closePrices.push(parseNum(it.closePrice));
        if (idx === 0) info.foreignHoldRatio = parseNum(it.foreignerHoldRatio);
      });

      let fc = 0; for (const v of info.foreignNet) { if (v > 0) fc++; else break; }
      let oc = 0; for (const v of info.organNet) { if (v > 0) oc++; else break; }
      info.foreignConsec = fc;
      info.organConsec = oc;
      info.doubleBuyToday = info.foreignNet[0] > 0 && info.organNet[0] > 0;
      let db5 = 0, f5 = 0, o5 = 0;
      const lim = Math.min(5, info.dates.length);
      for (let i = 0; i < lim; i++) {
        if (info.foreignNet[i] > 0 && info.organNet[i] > 0) db5++;
        f5 += info.foreignNet[i] * info.closePrices[i];
        o5 += info.organNet[i] * info.closePrices[i];
      }
      info.doubleBuyDays5d = db5;
      info.foreign5dEok = f5 / 1e8;
      info.organ5dEok = o5 / 1e8;
      const p0 = info.closePrices[0] || 0;
      info.foreignTodayEok = Math.round(((info.foreignNet[0] || 0) * p0) / 1e7) / 10;
      info.organTodayEok = Math.round(((info.organNet[0] || 0) * p0) / 1e7) / 10;
      info.indivTodayNet = info.indivNet[0] || 0;

      // 40거래일(약 2개월) 외인·기관 순매수 가중 평균 매수단가(메이저 추정 평단가) 산출
      let fPv = 0, fVol = 0, oPv = 0, oVol = 0, mPv = 0, mVol = 0;
      let m20 = 0, m40 = 0, mBuyDays20 = 0;
      const lim40 = Math.min(40, info.dates.length);
      for (let i = 0; i < lim40; i++) {
        const px = info.closePrices[i] || 0;
        if (px <= 0) continue;
        const fn = info.foreignNet[i] || 0;
        const on = info.organNet[i] || 0;
        const w = i < 20 ? 1.0 : 0.7; // 최근 1개월 1.0배 · 이전 1개월 0.7배 가중
        if (fn > 0) { fPv += fn * px * w; fVol += fn * w; }
        if (on > 0) { oPv += on * px * w; oVol += on * w; }
        const netSum = fn + on;
        const posSum = Math.max(0, fn) + Math.max(0, on);
        if (netSum > 0) {
          mPv += netSum * px * w;
          mVol += netSum * w;
        } else if (posSum > 0 && mVol === 0) {
          mPv += posSum * px * (w * 0.5);
          mVol += posSum * (w * 0.5);
        }
        const dayEok = (netSum * px) / 1e8;
        m40 += dayEok;
        if (i < 20) {
          m20 += dayEok;
          if (netSum > 0) mBuyDays20++;
        }
      }
      info.foreignAvgPrice = fVol > 0 ? roundKrxPrice(fPv / fVol) : 0;
      info.organAvgPrice = oVol > 0 ? roundKrxPrice(oPv / oVol) : 0;
      info.majorAvgPrice = mVol > 0 ? roundKrxPrice(mPv / mVol) : (info.foreignAvgPrice || info.organAvgPrice || 0);
      info.major20dEok = Math.round(m20 * 10) / 10;
      info.major40dEok = Math.round(m40 * 10) / 10;
      info.majorBuyDays20d = mBuyDays20;

      const parts = [];
      if (info.doubleBuyToday) parts.push("쌍끌이");
      else if (db5 >= 2) parts.push(`5일중 ${db5}일 쌍끌이`);
      if (fc >= 2) parts.push(`외인 ${fc}일↑`);
      else if (info.foreign5dEok > 10) parts.push(`외인 +${Math.round(info.foreign5dEok)}억`);
      if (oc >= 2) parts.push(`기관 ${oc}일↑`);
      else if (info.organ5dEok > 10) parts.push(`기관 +${Math.round(info.organ5dEok)}억`);
      if (!parts.length) {
        parts.push(info.foreign5dEok + info.organ5dEok > 0 ? "외인·기관 순매수 우위" : "수급 약함/매도 우위");
      }
      info.summaryText = parts.join(" · ");
      _supplyCache.set(code, { ts: now, info });
      return info;
    } catch (_) {
      return info;
    }
  }

  async function fetchFundamentals(code) {
    const now = Date.now();
    const cached = _fundCache.get(code);
    if (cached && now - cached.ts < CACHE_TTL_MS) return cached.info;

    const info = {
      code, latestQuarter: "", revenueYoy: null, opIncomeYoy: null,
      isProfitable: null, isTurnaround: false, debtRatio: null, roe: null,
      per: null, pbr: null, divYield: null, lossStreak: 0,
      mineRisks: [], isMineFree: true, quarters: [], summaryText: "실적 미확인"
    };
    try {
      const data = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${code}/finance/quarter`));
      const fi = data.financeInfo || {};
      const titles = fi.trTitleList || [];
      const rows = fi.rowList || [];
      let keys = titles.filter((t) => t.key && t.isConsensus !== "Y").map((t) => t.key);
      if (!keys.length) keys = titles.filter((t) => t.key).map((t) => t.key);
      keys.sort();

      function getRowMap(title) {
        const r = rows.find((x) => x.title === title || (x.title && x.title.includes(title)));
        const out = {};
        if (!r || !r.columns) return out;
        for (const [k, v] of Object.entries(r.columns)) {
          const raw = v && v.value;
          if (raw === null || raw === undefined || String(raw).trim() === "" || String(raw).trim() === "-") {
            out[k] = null;
          } else {
            out[k] = parseNum(raw);
          }
        }
        return out;
      }

      const revMap = getRowMap("매출액");
      const opMap = getRowMap("영업이익");
      const debtMap = getRowMap("부채비율");
      const roeMap = getRowMap("ROE");
      const perMap = getRowMap("PER");
      const pbrMap = getRowMap("PBR");
      const divMap = getRowMap("시가배당률");
      const validKeys = keys.filter((k) => opMap[k] !== null && opMap[k] !== undefined || (revMap[k] !== null && revMap[k] !== undefined));
      if (!validKeys.length) return info;

      const latestK = validKeys[validKeys.length - 1];
      info.latestQuarter = `${latestK.slice(0, 4)}.${latestK.slice(4)}`;
      const yoyK = `${Number(latestK.slice(0, 4)) - 1}${latestK.slice(4)}`;
      const prevK = validKeys.length >= 2 ? validKeys[validKeys.length - 2] : null;

      function calcGrowth(m) {
        const cur = m[latestK];
        let base = m[yoyK];
        if (base === null || base === undefined) base = prevK ? m[prevK] : null;
        if (cur === null || cur === undefined || base === null || base === undefined) return null;
        if (base > 0) return Math.round(((cur - base) / base) * 1000) / 10;
        if (base < 0 && cur > 0) return 100.0;
        return null;
      }

      info.revenueYoy = calcGrowth(revMap);
      info.opIncomeYoy = calcGrowth(opMap);
      if (opMap[latestK] !== null && opMap[latestK] !== undefined) info.isProfitable = opMap[latestK] > 0;
      const opBase = (opMap[yoyK] !== null && opMap[yoyK] !== undefined) ? opMap[yoyK] : (prevK ? opMap[prevK] : null);
      if (opBase !== null && opBase < 0 && opMap[latestK] !== null && opMap[latestK] > 0) {
        info.isTurnaround = true;
      }

      // 최근 부채비율 · ROE · PER · PBR · 배당수익률 · 연속 영업적자 분기 수
      for (let idx = validKeys.length - 1; idx >= 0; idx--) {
        const k = validKeys[idx];
        if (info.debtRatio === null && debtMap[k] !== null && debtMap[k] !== undefined) info.debtRatio = Math.round(debtMap[k] * 10) / 10;
        if (info.roe === null && roeMap[k] !== null && roeMap[k] !== undefined) info.roe = Math.round(roeMap[k] * 10) / 10;
        if (info.per === null && perMap[k] !== null && perMap[k] !== undefined && perMap[k] > 0) info.per = Math.round(perMap[k] * 10) / 10;
        if (info.pbr === null && pbrMap[k] !== null && pbrMap[k] !== undefined && pbrMap[k] > 0) info.pbr = Math.round(pbrMap[k] * 10) / 10;
        if (info.divYield === null && divMap[k] !== null && divMap[k] !== undefined && divMap[k] >= 0) info.divYield = Math.round(divMap[k] * 100) / 100;
      }
      let lossStreak = 0;
      for (let idx = validKeys.length - 1; idx >= 0; idx--) {
        const v = opMap[validKeys[idx]];
        if (v === null || v === undefined) continue;
        if (v < 0) lossStreak++;
        else break;
      }
      info.lossStreak = lossStreak;

      const mines = [];
      if (lossStreak >= 3) mines.push(`${lossStreak}분기 연속 영업적자`);
      else if (info.isProfitable === false) mines.push("최근 분기 영업적자");
      if (info.debtRatio !== null && info.debtRatio >= 250) mines.push(`고부채 위험(${info.debtRatio}%)`);
      else if (info.debtRatio !== null && info.debtRatio >= 200) mines.push(`부채비율 주의(${info.debtRatio}%)`);
      if (info.roe !== null && info.roe < 0) mines.push(`ROE 음수(${info.roe}%)`);
      info.mineRisks = mines;
      info.isMineFree = mines.length === 0;

      // 최근 4개 분기 실적 추이 (매출·영업이익·부채비율)
      info.quarters = validKeys.slice(-4).map((k) => ({
        q: `${k.slice(2, 4)}.${k.slice(4)}`,
        rev: revMap[k] !== undefined ? revMap[k] : null,
        op: opMap[k] !== undefined ? opMap[k] : null,
        debt: debtMap[k] !== undefined ? debtMap[k] : null
      }));

      const parts = [];
      if (info.revenueYoy !== null) parts.push(`매출 ${info.revenueYoy >= 0 ? "+" : ""}${info.revenueYoy.toFixed(1)}%`);
      if (info.opIncomeYoy !== null) parts.push(`영익 ${info.opIncomeYoy >= 0 ? "+" : ""}${info.opIncomeYoy.toFixed(1)}%`);
      if (info.debtRatio !== null) parts.push(`부채 ${info.debtRatio}%`);
      if (info.roe !== null) parts.push(`ROE ${info.roe}%`);
      if (info.isProfitable === false) parts.push("적자");
      info.summaryText = `[${info.latestQuarter}] ` + (parts.length ? parts.join(" / ") : "집계중");
      _fundCache.set(code, { ts: now, info });
      return info;
    } catch (_) {
      return info;
    }
  }

  // ==================================================================
  // [SECTION 3] 기술적 지표(SMA/EMA/BB/일목/RSI/MACD/ATR/ADR) · 주봉 MTF · RS
  // ==================================================================
  function sma(arr, w) {
    const out = new Array(arr.length).fill(null);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= w) sum -= arr[i - w];
      if (i >= w - 1) out[i] = sum / w;
    }
    return out;
  }

  function ema(arr, span) {
    const out = new Array(arr.length).fill(null);
    const alpha = 2 / (span + 1);
    let val = arr[0];
    out[0] = val;
    for (let i = 1; i < arr.length; i++) {
      val = alpha * arr[i] + (1 - alpha) * val;
      out[i] = val;
    }
    return out;
  }

  function rollingMax(arr, w) {
    const out = new Array(arr.length).fill(null);
    for (let i = 0; i < arr.length; i++) {
      const s = Math.max(0, i - w + 1);
      if (i < Math.min(w, 10) - 1) continue;
      let mx = -Infinity;
      for (let j = s; j <= i; j++) if (arr[j] > mx) mx = arr[j];
      out[i] = mx;
    }
    return out;
  }

  function rollingMin(arr, w) {
    const out = new Array(arr.length).fill(null);
    for (let i = 0; i < arr.length; i++) {
      const s = Math.max(0, i - w + 1);
      if (i < Math.min(w, 10) - 1) continue;
      let mn = Infinity;
      for (let j = s; j <= i; j++) if (arr[j] < mn) mn = arr[j];
      out[i] = mn;
    }
    return out;
  }

  // ⏱️ 장중 시간 보정 예상 거래량 배수 (KST 09:00~15:30 정규장 경과 시간 기준)
  function getIntradayVolumeMultiplier(lastDateStr) {
    if (!lastDateStr) return 1.0;
    const now = new Date();
    const kstMs = now.getTime() + (now.getTimezoneOffset() * 60000) + (9 * 3600000);
    const kst = new Date(kstMs);
    const dow = kst.getDay();
    if (dow === 0 || dow === 6) return 1.0; // 주말
    const ymd = `${kst.getFullYear()}-${String(kst.getMonth() + 1).padStart(2, "0")}-${String(kst.getDate()).padStart(2, "0")}`;
    const normDate = String(lastDateStr).slice(0, 10);
    if (normDate !== ymd) return 1.0; // 과거 장마감 데이터
    const mins = kst.getHours() * 60 + kst.getMinutes();
    const openMins = 9 * 60;       // 09:00
    const closeMins = 15 * 60 + 30; // 15:30 (390분)
    if (mins < openMins || mins >= closeMins) return 1.0;
    const elapsed = Math.max(15, mins - openMins); // 장초반 15분 미만 폭주 방지
    const rawMult = 390 / elapsed;
    return Math.round(Math.max(1.0, Math.min(8.0, rawMult)) * 100) / 100;
  }

  function computeIndicators(rows) {
    const n = rows.length;
    const close = rows.map((r) => r.close);
    const high = rows.map((r) => r.high);
    const low = rows.map((r) => r.low);
    const vol = rows.map((r) => r.volume);

    const ind = {
      ma5: sma(close, 5), ma10: sma(close, 10), ma20: sma(close, 20),
      ma50: sma(close, 50), ma60: sma(close, 60), ma112: sma(close, 112),
      ma120: sma(close, 120), ma150: sma(close, 150), ma200: sma(close, 200),
      ma224: sma(close, 224),
      volMa20: sma(vol, 20), volMa50: sma(vol, 50)
    };

    // 볼린저밴드 (20, 2) & 밴드폭 백분위
    const bbMid = ind.ma20;
    const bbUpper = new Array(n).fill(null);
    const bbLower = new Array(n).fill(null);
    const bbWidth = new Array(n).fill(null);
    for (let i = 19; i < n; i++) {
      let sq = 0;
      for (let j = i - 19; j <= i; j++) sq += (close[j] - bbMid[i]) ** 2;
      const sd = Math.sqrt(sq / 20);
      bbUpper[i] = bbMid[i] + 2 * sd;
      bbLower[i] = bbMid[i] - 2 * sd;
      bbWidth[i] = bbMid[i] > 0 ? ((bbUpper[i] - bbLower[i]) / bbMid[i]) * 100 : null;
    }
    const bbRank = new Array(n).fill(null);
    for (let i = 30; i < n; i++) {
      if (bbWidth[i] === null) continue;
      const s = Math.max(0, i - 119);
      let cnt = 0, le = 0;
      for (let j = s; j <= i; j++) {
        if (bbWidth[j] !== null) {
          cnt++;
          if (bbWidth[j] <= bbWidth[i]) le++;
        }
      }
      if (cnt >= 25) bbRank[i] = (le / cnt) * 100;
    }
    ind.bbMid = bbMid; ind.bbUpper = bbUpper; ind.bbLower = bbLower; ind.bbRank = bbRank;

    // 일목균형표 (9, 26, 52) — 현재 구름대 + 미래 26봉 선행 구름대
    const h9 = rollingMax(high, 9), l9 = rollingMin(low, 9);
    const h26 = rollingMax(high, 26), l26 = rollingMin(low, 26);
    const h52 = rollingMax(high, 52), l52 = rollingMin(low, 52);
    const spanARaw = new Array(n).fill(null);
    const spanBRaw = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      if (h9[i] !== null && h26[i] !== null && h52[i] !== null) {
        const tenkan = (h9[i] + l9[i]) / 2;
        const kijun = (h26[i] + l26[i]) / 2;
        spanARaw[i] = (tenkan + kijun) / 2;
        spanBRaw[i] = (h52[i] + l52[i]) / 2;
      }
    }
    const spanA = new Array(n).fill(null);
    const spanB = new Array(n).fill(null);
    const cloudTop = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const src = i - 26;
      if (src >= 0 && spanARaw[src] !== null && spanBRaw[src] !== null) {
        spanA[i] = spanARaw[src];
        spanB[i] = spanBRaw[src];
        cloudTop[i] = Math.max(spanA[i], spanB[i]);
      }
    }
    const futureSpanA = [];
    const futureSpanB = [];
    for (let f = 1; f <= 26; f++) {
      const src = n - 26 + f - 1;
      futureSpanA.push(src >= 0 && src < n ? spanARaw[src] : null);
      futureSpanB.push(src >= 0 && src < n ? spanBRaw[src] : null);
    }
    ind.spanA = spanA; ind.spanB = spanB; ind.cloudTop = cloudTop;
    ind.futureSpanA = futureSpanA; ind.futureSpanB = futureSpanB;

    // RSI (14, Wilder)
    const rsi = new Array(n).fill(null);
    let ag = 0, al = 0;
    for (let i = 1; i < n; i++) {
      const diff = close[i] - close[i - 1];
      const g = diff > 0 ? diff : 0;
      const l = diff < 0 ? -diff : 0;
      if (i === 1) { ag = g; al = l; }
      else { ag = (ag * 13 + g) / 14; al = (al * 13 + l) / 14; }
      if (i >= 14) {
        rsi[i] = al > 0 ? 100 - 100 / (1 + ag / al) : (ag > 0 ? 100 : 50);
      }
    }
    ind.rsi14 = rsi;

    // MACD (12, 26, 9)
    const e12 = ema(close, 12), e26 = ema(close, 26);
    const macd = close.map((_, i) => e12[i] - e26[i]);
    const macdSig = ema(macd, 9);
    const macdHist = macd.map((v, i) => v - macdSig[i]);
    ind.macd = macd; ind.macdSig = macdSig; ind.macdHist = macdHist;

    // ATR(14) & ADR(20)
    const atr = new Array(n).fill(null);
    let aVal = high[0] - low[0];
    for (let i = 1; i < n; i++) {
      const tr = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
      aVal = (aVal * 13 + tr) / 14;
      if (i >= 14) atr[i] = aVal;
    }
    const drPct = rows.map((r) => (r.low > 0 ? ((r.high - r.low) / r.low) * 100 : 0));
    ind.atr14 = atr;
    ind.adr20 = sma(drPct, 20);
    const intradayMult = n > 0 ? getIntradayVolumeMultiplier(rows[n - 1].date) : 1.0;
    ind.intradayVolMult = intradayMult;
    ind.rawVolRatio20 = vol.map((v, i) => (ind.volMa20[i] > 0 ? v / ind.volMa20[i] : 1));
    ind.volRatio20 = ind.rawVolRatio20.map((vr, i) => (i === n - 1 && intradayMult > 1 ? vr * intradayMult : vr));
    ind.high52w = rollingMax(high, Math.min(252, n));
    ind.low52w = rollingMin(low, Math.min(252, n));

    // OBV (거래량 누계) & 20일 OBV 신고가 + 당일 종가강도(DCR)
    const obv = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      if (close[i] > close[i - 1]) obv[i] = obv[i - 1] + vol[i];
      else if (close[i] < close[i - 1]) obv[i] = obv[i - 1] - vol[i];
      else obv[i] = obv[i - 1];
    }
    ind.obv = obv;
    ind.obvHigh20 = rollingMax(obv, 20);
    ind.dcr = rows.map((r) => (r.high > r.low ? (r.close - r.low) / (r.high - r.low) : 0.5));
    return ind;
  }

  // 일봉 → 주봉(ISO 주간) 리샘플링 & 주봉 MTF 추세 판정 (추가 네트워크 요청 없음)
  function computeWeeklyTrend(rows) {
    const out = { weeklyBull: false, wClose: 0, wMa10: 0, wMa30: 0, wSlope30: 0, weeks: 0 };
    if (!rows || rows.length < 50) return out;
    const weekly = [];
    let curWeekKey = "", curBar = null;
    for (const r of rows) {
      if (!r.date || r.date.length < 10) continue;
      const dt = new Date(r.date + "T00:00:00");
      if (isNaN(dt.getTime())) continue;
      // 월요일 기준 주차 키 계산
      const day = dt.getDay();
      const diffToMon = (day === 0 ? -6 : 1 - day);
      const mon = new Date(dt.getTime() + diffToMon * 86400000);
      const key = `${mon.getFullYear()}-${mon.getMonth() + 1}-${mon.getDate()}`;
      if (key !== curWeekKey) {
        if (curBar) weekly.push(curBar);
        curWeekKey = key;
        curBar = { open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume };
      } else {
        if (r.high > curBar.high) curBar.high = r.high;
        if (r.low < curBar.low) curBar.low = r.low;
        curBar.close = r.close;
        curBar.volume += r.volume;
      }
    }
    if (curBar) weekly.push(curBar);
    const wn = weekly.length;
    out.weeks = wn;
    if (wn < 12) return out;

    const wCloses = weekly.map((w) => w.close);
    const wMa10Arr = sma(wCloses, 10);
    const wMa30Arr = sma(wCloses, Math.min(30, wn));
    const last = wn - 1;
    const wClose = wCloses[last];
    const wMa10 = wMa10Arr[last] ?? wClose;
    const wMa30 = wMa30Arr[last] ?? wMa10;
    const prevIdx = Math.max(0, last - 4);
    const prevMa30 = wMa30Arr[prevIdx] ?? wMa30;
    const wSlope30 = prevMa30 > 0 ? ((wMa30 - prevMa30) / prevMa30) * 100 : 0;

    out.wClose = wClose;
    out.wMa10 = wMa10;
    out.wMa30 = wMa30;
    out.wSlope30 = Math.round(wSlope30 * 100) / 100;
    out.weeklyBull = wClose > wMa10 && wMa10 > wMa30 && wSlope30 >= -0.2;
    return out;
  }

  function computeRsRawScore(rows) {
    const n = rows.length;
    if (n < 25 || rows[n - 1].close <= 0) return -999;
    const cLast = rows[n - 1].close;
    function ret(lb) {
      const base = rows[Math.max(0, n - 1 - lb)].close;
      return base > 0 ? (cLast / base - 1) * 100 : 0;
    }
    const r3 = ret(63);
    const r6 = n >= 127 ? ret(126) : r3;
    const r9 = n >= 190 ? ret(189) : r6;
    const r12 = n >= 253 ? ret(252) : r9;
    return 0.4 * r3 + 0.2 * r6 + 0.2 * r9 + 0.2 * r12;
  }

  function computeUniverseRsRatings(ohlcvMap) {
    const valid = [];
    for (const [code, rows] of ohlcvMap.entries()) {
      const raw = computeRsRawScore(rows);
      if (raw > -900) valid.push([code, raw]);
    }
    valid.sort((a, b) => a[1] - b[1]);
    const ratings = new Map();
    const n = valid.length || 1;
    valid.forEach(([code], idx) => {
      ratings.set(code, Math.max(1, Math.min(99, Math.round(((idx + 1) / n) * 98) + 1)));
    });
    return ratings;
  }

  // ==================================================================
  // [SECTION 4] 지수 신호등 · 프라이스 액션(캔들/패턴/다우/NVE) · 동적 화살표 시그널
  // ==================================================================
  function analyzeMarketIndex(name, rows) {
    if (!rows || rows.length < 30) {
      return {
        name, close: 0, changePct: 0, aboveMa20: false, aboveMa200: false,
        signal: "YELLOW", statusLabel: "확인 중", recommendedWeight: "관망",
        advice: "지수 데이터를 불러오지 못했습니다.", dateStr: ""
      };
    }
    const ind = computeIndicators(rows);
    const i = rows.length - 1;
    const close = rows[i].close;
    const prev = rows[i - 1].close;
    const chg = prev > 0 ? (close / prev - 1) * 100 : 0;
    const ma20 = ind.ma20[i] ?? close;
    const ma50 = ind.ma50[i] ?? ma20;
    const ma200 = ind.ma200[i] ?? ma50;
    const ma20Prev5 = ind.ma20[Math.max(0, i - 5)] ?? ma20;
    const above20 = close >= ma20;
    const above200 = close >= ma200;

    let signal = "YELLOW", label = "선별 대응장", weight = "30~50%";
    let advice = "단기 조정·반등 구간입니다. 쌍끌이·RS 상위 주도주만 선별 진입하세요.";
    if (above20 && above200 && (ma20 >= ma50 || ma20 >= ma20Prev5)) {
      signal = "GREEN"; label = "적극 매수장"; weight = "70~100%";
      advice = "20일·200일선 위 강세 추세입니다. 돌파·VCP 스윙에 유리합니다.";
    } else if (!above20 && !above200) {
      signal = "RED"; label = "현금 관망장"; weight = "0~20%";
      advice = "20일·200일선 하회 약세장입니다. 현금 비중을 높이세요.";
    }
    return {
      name, close, changePct: chg, aboveMa20: above20, aboveMa200: above200,
      signal, statusLabel: label, recommendedWeight: weight, advice, dateStr: rows[i].date
    };
  }

  function roundKrxPrice(price) {
    const step = price < 2000 ? 1 : price < 5000 ? 5 : price < 20000 ? 10
      : price < 50000 ? 50 : price < 200000 ? 100 : price < 500000 ? 500 : 1000;
    return Math.round(price / step) * step;
  }

  /**
   * 캔들 모양 · 클래식 차트 패턴 · 핵심 지지/저항 돌파 · 대칭 상승/하락폭 (Measured Move) 분석
   */
  function analyzePriceAction(rows, ind) {
    const empty = {
      candles: [], chartPatterns: [],
      support1: 0, resist1: 0, srStatus: "데이터 부족",
      measuredMove: null
    };
    const n = rows ? rows.length : 0;
    if (!rows || n < 20) return empty;
    const i = n - 1;
    const last = rows[i], prev = rows[i - 1], prev2 = rows[Math.max(0, i - 2)];
    const cur = last.close;
    const vr = (ind && ind.volRatio20 && ind.volRatio20[i]) || 1;
    const ma20 = (ind && ind.ma20 && ind.ma20[i]) || cur;

    // 1) 캔들 모양 자동 인식 (최근 봉 기준)
    const candles = [];
    const range = Math.max(1e-6, last.high - last.low);
    const body = Math.abs(last.close - last.open);
    const bodyPct = body / range;
    const upperWick = last.high - Math.max(last.open, last.close);
    const lowerWick = Math.min(last.open, last.close) - last.low;
    const isBull = last.close > last.open;
    const isBear = last.close < last.open;
    const dayRet = prev.close > 0 ? ((last.close / prev.close) - 1) * 100 : 0;

    if (bodyPct <= 0.12 && range / cur >= 0.012) {
      candles.push({ name: "십자 도지 (변곡 경계)", bias: "NEUTRAL" });
    }
    if (lowerWick >= Math.max(body * 2.0, range * 0.55) && upperWick <= range * 0.22) {
      candles.push({ name: cur <= ma20 * 1.03 ? "망치형 (저점 반등 신호)" : "교수형 (고점 경계)", bias: cur <= ma20 * 1.03 ? "BULL" : "BEAR" });
    }
    if (upperWick >= Math.max(body * 2.0, range * 0.55) && lowerWick <= range * 0.22) {
      candles.push({ name: cur >= ma20 * 1.02 ? "유성형 (고점 윗꼬리 매물)" : "역망치형 (반등 시도)", bias: cur >= ma20 * 1.02 ? "BEAR" : "BULL" });
    }
    if (isBull && dayRet >= 4.5 && bodyPct >= 0.65 && (last.close - last.low) / range >= 0.80) {
      candles.push({ name: `장대양봉 (+${dayRet.toFixed(1)}% · 강한 매수)`, bias: "BULL" });
    } else if (isBear && dayRet <= -4.5 && bodyPct >= 0.65 && (last.close - last.low) / range <= 0.20) {
      candles.push({ name: `장대음봉 (${dayRet.toFixed(1)}% · 강한 매도)`, bias: "BEAR" });
    }
    // 장악형 (Engulfing)
    const prevBull = prev.close > prev.open, prevBear = prev.close < prev.open;
    if (prevBear && isBull && last.open <= prev.close * 1.005 && last.close >= prev.open && body > Math.abs(prev.close - prev.open) * 1.05) {
      candles.push({ name: `강세 장악형${vr >= 1.3 ? " (거래량 동반)" : ""}`, bias: "BULL" });
    } else if (prevBull && isBear && last.open >= prev.close * 0.995 && last.close <= prev.open && body > Math.abs(prev.close - prev.open) * 1.05) {
      candles.push({ name: "약세 장악형 (하락 반전 주의)", bias: "BEAR" });
    }
    // 샛별형 (Morning Star) / 저녁별형 (Evening Star)
    if (n >= 3) {
      const p2Ret = prev2.open > 0 ? ((prev2.close / prev2.open) - 1) * 100 : 0;
      const p1BodyPct = prev.high > prev.low ? Math.abs(prev.close - prev.open) / (prev.high - prev.low) : 0.5;
      if (p2Ret <= -2.5 && p1BodyPct <= 0.35 && isBull && last.close >= (prev2.open + prev2.close) / 2) {
        candles.push({ name: "샛별형 (3봉 상승 반전)", bias: "BULL" });
      } else if (p2Ret >= 2.5 && p1BodyPct <= 0.35 && isBear && last.close <= (prev2.open + prev2.close) / 2) {
        candles.push({ name: "저녁별형 (3봉 하락 반전)", bias: "BEAR" });
      }
    }

    // 2) 스윙 피벗(ZigZag) 추출 (최근 85봉) — 지지·저항 & 차트 패턴 & 대칭폭 공통 기반
    const look = Math.min(85, n - 5);
    const sStart = Math.max(2, n - look);
    const pivH = [], pivL = [];
    for (let k = sStart; k < n - 2; k++) {
      if (rows[k].high >= rows[k - 1].high && rows[k].high >= rows[k - 2].high &&
          rows[k].high >= rows[k + 1].high && rows[k].high >= rows[k + 2].high) {
        pivH.push({ idx: k, price: rows[k].high });
      }
      if (rows[k].low <= rows[k - 1].low && rows[k].low <= rows[k - 2].low &&
          rows[k].low <= rows[k + 1].low && rows[k].low <= rows[k + 2].low) {
        pivL.push({ idx: k, price: rows[k].low });
      }
    }

    // 3) 핵심 지지선 · 저항선 클러스터링 (±2.2% 내 터치 횟수 기반)
    const clusterLevels = (pts) => {
      const clusters = [];
      for (const p of pts) {
        const match = clusters.find((c) => Math.abs(c.price - p.price) / c.price <= 0.022);
        if (match) {
          match.price = (match.price * match.touches + p.price) / (match.touches + 1);
          match.touches++;
          if (p.idx > match.lastIdx) match.lastIdx = p.idx;
        } else {
          clusters.push({ price: p.price, touches: 1, lastIdx: p.idx });
        }
      }
      return clusters.sort((a, b) => (b.touches - a.touches) || (b.lastIdx - a.lastIdx));
    };

    const resClusters = clusterLevels(pivH);
    const supClusters = clusterLevels(pivL);
    let resist1 = 0, support1 = 0;
    const aboveRes = resClusters.filter((c) => c.price >= cur * 0.99);
    const belowSup = supClusters.filter((c) => c.price <= cur * 1.01);
    if (aboveRes.length) resist1 = roundKrxPrice(aboveRes.sort((a, b) => a.price - b.price)[0].price);
    else if (resClusters.length) resist1 = roundKrxPrice(resClusters[0].price);
    if (belowSup.length) support1 = roundKrxPrice(belowSup.sort((a, b) => b.price - a.price)[0].price);
    else if (supClusters.length) support1 = roundKrxPrice(supClusters[0].price);

    // fallback: 최근 20일 고점/저점
    let hi20 = -Infinity, lo20 = Infinity;
    for (let k = Math.max(0, n - 21); k < n - 1; k++) {
      if (rows[k].high > hi20) hi20 = rows[k].high;
      if (rows[k].low < lo20) lo20 = rows[k].low;
    }
    if (!resist1 && isFinite(hi20)) resist1 = roundKrxPrice(hi20);
    if (!support1 && isFinite(lo20)) support1 = roundKrxPrice(lo20);

    let srStatus = "지지~저항 박스권 내부";
    let srBias = "NEUTRAL";
    if (resist1 > 0 && cur > resist1 * 1.002 && prev.close <= resist1 * 1.01) {
      srStatus = `🔥 핵심 저항선(${resist1.toLocaleString()}원) 돌파!`;
      srBias = "BULL";
    } else if (support1 > 0 && cur < support1 * 0.992 && prev.close >= support1 * 0.985) {
      srStatus = `🚨 핵심 지지선(${support1.toLocaleString()}원) 이탈 주의!`;
      srBias = "BEAR";
    } else if (support1 > 0 && Math.abs(cur - support1) / support1 <= 0.025 && isBull) {
      srStatus = `🛡️ 핵심 지지선(${support1.toLocaleString()}원) 지지 반등`;
      srBias = "BULL";
    } else if (resist1 > 0 && Math.abs(resist1 - cur) / cur <= 0.025) {
      srStatus = `⚡ 핵심 저항선(${resist1.toLocaleString()}원) 돌파 임박`;
      srBias = "BULL";
    }

    // 4) 클래식 차트 패턴 탐지 (이중바닥 W / 이중천장 M / 헤드앤숄더 / 삼각수렴 / 박스권)
    const chartPatterns = [];
    if (pivH.length >= 3) {
      const h1 = pivH[pivH.length - 3], h2 = pivH[pivH.length - 2], h3 = pivH[pivH.length - 1];
      if (h2.price > h1.price * 1.03 && h2.price > h3.price * 1.03 && Math.abs(h1.price - h3.price) / h1.price <= 0.055) {
        chartPatterns.push({ name: "헤드앤숄더(H&S) 고점 경계", bias: "BEAR" });
      }
    }
    if (pivL.length >= 3) {
      const l1 = pivL[pivL.length - 3], l2 = pivL[pivL.length - 2], l3 = pivL[pivL.length - 1];
      if (l2.price < l1.price * 0.97 && l2.price < l3.price * 0.97 && Math.abs(l1.price - l3.price) / l1.price <= 0.055) {
        chartPatterns.push({ name: "역헤드앤숄더 (바닥 반전)", bias: "BULL" });
      }
    }
    if (pivL.length >= 2) {
      const l1 = pivL[pivL.length - 2], l2 = pivL[pivL.length - 1];
      if (l2.idx - l1.idx >= 6 && Math.abs(l1.price - l2.price) / l1.price <= 0.038) {
        let neck = 0;
        for (let k = l1.idx; k <= l2.idx; k++) if (rows[k].high > neck) neck = rows[k].high;
        if (neck > Math.max(l1.price, l2.price) * 1.05 && cur >= Math.min(l1.price, l2.price)) {
          const broken = cur > neck;
          chartPatterns.push({
            name: broken ? "이중바닥(W) 넥라인 돌파" : "이중바닥(W) 형성 중",
            bias: "BULL",
            neckline: roundKrxPrice(neck),
            height: neck - Math.min(l1.price, l2.price)
          });
        }
      }
    }
    if (pivH.length >= 2) {
      const h1 = pivH[pivH.length - 2], h2 = pivH[pivH.length - 1];
      if (h2.idx - h1.idx >= 6 && Math.abs(h1.price - h2.price) / h1.price <= 0.038) {
        let neck = Infinity;
        for (let k = h1.idx; k <= h2.idx; k++) if (rows[k].low < neck) neck = rows[k].low;
        if (isFinite(neck) && Math.min(h1.price, h2.price) > neck * 1.05) {
          const broken = cur < neck;
          chartPatterns.push({
            name: broken ? "이중천장(M) 넥라인 이탈" : "이중천장(M) 고점 저항 주의",
            bias: "BEAR",
            neckline: roundKrxPrice(neck),
            height: Math.max(h1.price, h2.price) - neck
          });
        }
      }
    }
    if (pivH.length >= 2 && pivL.length >= 2) {
      const h1 = pivH[pivH.length - 2], h2 = pivH[pivH.length - 1];
      const l1 = pivL[pivL.length - 2], l2 = pivL[pivL.length - 1];
      const higherLows = l2.price > l1.price * 1.015;
      const lowerHighs = h2.price < h1.price * 0.985;
      const flatHighs = Math.abs(h2.price - h1.price) / h1.price <= 0.025;
      if (higherLows && flatHighs) {
        chartPatterns.push({ name: "상승 삼각수렴 (저점↑ · 저항 수평)", bias: "BULL" });
      } else if (higherLows && lowerHighs) {
        chartPatterns.push({ name: "대칭 삼각수렴 (방향성 돌파 임박)", bias: "NEUTRAL" });
      }
    }
    // 박스권 체크 (최근 25일 고저폭 <= 15%)
    let bHi = -Infinity, bLo = Infinity;
    for (let k = Math.max(0, n - 25); k < n; k++) {
      if (rows[k].high > bHi) bHi = rows[k].high;
      if (rows[k].low < bLo) bLo = rows[k].low;
    }
    const boxPct = bLo > 0 ? ((bHi - bLo) / bLo) * 100 : 99;
    if (boxPct <= 15 && !chartPatterns.length) {
      chartPatterns.push({ name: `박스권 횡보 (진폭 ${boxPct.toFixed(1)}%)`, bias: "NEUTRAL" });
    }

    // 5) 대칭 하락폭 · 대칭 상승폭 측정 (Measured Move · 1:1 파동 대칭 투사)
    const swingHi = Math.max(resist1 || 0, isFinite(hi20) ? hi20 : cur);
    const swingLo = Math.min(support1 || cur, isFinite(lo20) ? lo20 : cur);
    const waveHeight = Math.max(cur * 0.04, swingHi - swingLo);
    const wavePct = swingHi > 0 ? Math.round((waveHeight / swingHi) * 1000) / 10 : 0;

    // 1:1 대칭 상승 목표가 (저항/넥라인 돌파 시 직전 파동폭만큼 상승)
    const symUpTarget = roundKrxPrice(swingHi + waveHeight);
    const symUpPct = cur > 0 ? Math.round(((symUpTarget / cur) - 1) * 1000) / 10 : 0;

    // 1:1 대칭 하락 목표가 (지지/넥라인 이탈 시 직전 파동폭만큼 대칭 하락)
    const symDownRaw = Math.max(cur * 0.5, swingLo - waveHeight);
    const symDownTarget = roundKrxPrice(symDownRaw);
    const symDownPct = cur > 0 ? Math.round(((symDownTarget / cur) - 1) * 1000) / 10 : 0;

    const measuredMove = {
      swingHi: roundKrxPrice(swingHi),
      swingLo: roundKrxPrice(swingLo),
      waveHeight: roundKrxPrice(waveHeight),
      wavePct,
      symUpTarget, symUpPct,
      symDownTarget, symDownPct
    };

    // 6) ZigZag 교대 피벗 · 다우 이론 (HH/HL/LH/LL + 자동 추세선) · 일목 N·V·E 계산치 · 엘리어트 참고 파동
    const allPiv = [
      ...pivH.map((p) => ({ idx: p.idx, type: "H", price: p.price })),
      ...pivL.map((p) => ({ idx: p.idx, type: "L", price: p.price }))
    ].sort((a, b) => a.idx - b.idx);
    const zz = [];
    for (const p of allPiv) {
      if (!zz.length) { zz.push(p); continue; }
      const top = zz[zz.length - 1];
      if (top.type === p.type) {
        if ((p.type === "H" && p.price > top.price) || (p.type === "L" && p.price < top.price)) {
          zz[zz.length - 1] = p;
        }
      } else {
        zz.push(p);
      }
    }

    // 다우 이론 HH/HL/LH/LL 라벨링
    let lastH = null, lastL = null;
    for (const p of zz) {
      if (p.type === "H") {
        p.dow = lastH ? (p.price >= lastH.price * 1.003 ? "HH" : "LH") : "H";
        lastH = p;
      } else {
        p.dow = lastL ? (p.price >= lastL.price * 1.003 ? "HL" : "LL") : "L";
        lastL = p;
      }
    }
    const zzH = zz.filter((p) => p.type === "H");
    const zzL = zz.filter((p) => p.type === "L");
    const latestH = zzH.length ? zzH[zzH.length - 1] : null;
    const latestL = zzL.length ? zzL[zzL.length - 1] : null;
    let dowLabel = "다우 중립/전환 구간", dowBias = "NEUTRAL";
    if (latestH && latestL) {
      if (latestH.dow === "HH" && latestL.dow === "HL") { dowLabel = "다우 상승 추세 (HH·HL 고점↑ 저점↑)"; dowBias = "BULL"; }
      else if (latestH.dow === "LH" && latestL.dow === "LL") { dowLabel = "다우 하락 추세 (LH·LL 고점↓ 저점↓)"; dowBias = "BEAR"; }
      else if (latestL.dow === "HL") { dowLabel = "다우 저점 상승 (HL · 추세 유지)"; dowBias = "BULL"; }
      else if (latestH.dow === "LH") { dowLabel = "다우 고점 하락 (LH · 저항 경계)"; dowBias = "BEAR"; }
    }

    // 자동 사선 추세선 (최근 2개 저점 지지선 & 최근 2개 고점 저항선)
    const trendLines = {
      upLine: zzL.length >= 2 ? [zzL[zzL.length - 2], zzL[zzL.length - 1]] : null,
      downLine: zzH.length >= 2 ? [zzH[zzH.length - 2], zzH[zzH.length - 1]] : null
    };

    // 엘리어트 참고 파동 라벨 (최근 5개 교대 피벗에 ①②③④⑤ 또는 ⓐⓑⓒ 부여 — 참고용)
    const recentZz = zz.slice(-5);
    const waveNumsUp = ["①", "②", "③", "④", "⑤"];
    const waveNumsDn = ["ⓐ", "ⓑ", "ⓒ"];
    if (dowBias === "BEAR") {
      const tail3 = recentZz.slice(-3);
      tail3.forEach((p, idx) => { p.ew = waveNumsDn[idx] || ""; });
    } else {
      recentZz.forEach((p, idx) => { p.ew = waveNumsUp[idx] || ""; });
    }

    // 일목균형표 3대 가격론 (N · V · E 계산치 · ABCD 대칭)
    let nveTargets = null;
    if (zz.length >= 3) {
      const A = zz[zz.length - 3], B = zz[zz.length - 2], C = zz[zz.length - 1];
      if (A.price < B.price && C.price < B.price) {
        // 상승 N파동 (A저 → B고 → C눌림)
        const nVal = roundKrxPrice(C.price + (B.price - A.price));
        const vVal = roundKrxPrice(B.price + (B.price - C.price));
        const eVal = roundKrxPrice(B.price + (B.price - A.price));
        nveTargets = { dir: "UP", N: nVal, V: vVal, E: eVal };
      } else if (A.price > B.price && C.price > B.price) {
        // 하락 N파동 (A고 → B저 → C반등)
        const nVal = roundKrxPrice(Math.max(cur * 0.45, C.price - (A.price - B.price)));
        const vVal = roundKrxPrice(Math.max(cur * 0.45, B.price - (C.price - B.price)));
        const eVal = roundKrxPrice(Math.max(cur * 0.45, B.price - (A.price - B.price)));
        nveTargets = { dir: "DOWN", N: nVal, V: vVal, E: eVal };
      }
    }

    return {
      candles,
      chartPatterns,
      support1,
      resist1,
      srStatus,
      srBias,
      measuredMove,
      dowTheory: { label: dowLabel, bias: dowBias },
      zigzag: zz.slice(-8),
      trendLines,
      nveTargets
    };
  }

  /**
   * 차트 위 직접 표시용 핵심 매수(▲) · 매도(▼) 화살표 시그널 & 조정 가능 위치(눌림목 존) 계산
   * - 포지션 상태 머신(매수→보유→매도 교대)으로 잡신호 제거, 진짜 사야/팔아야 할 핵심 변곡점에만 표시
   */
  function computeChartSignals(rows, ind, priceAction = null) {
    const out = { markers: [], pullbackZone: null };
    const n = rows ? rows.length : 0;
    if (!rows || n < 30 || !ind) return out;

    const markers = [];
    let holding = false;
    let entryPrice = 0;
    let peakPrice = 0;
    let entryIdx = -99;
    let lastSignalIdx = -20;
    const sIdx = Math.max(25, n - 180);

    for (let k = sIdx; k < n; k++) {
      const r = rows[k], prev = rows[k - 1];
      const ma5 = ind.ma5[k], ma20 = ind.ma20[k], ma60 = ind.ma60[k];
      const ma20Prev5 = ind.ma20[k - 5];
      const rsi = ind.rsi14[k] ?? 50;
      const vr = ind.volRatio20[k] ?? 1;
      const dcr = ind.dcr ? (ind.dcr[k] ?? 0.5) : (r.high > r.low ? (r.close - r.low) / (r.high - r.low) : 0.5);
      const macdH = ind.macdHist ? ind.macdHist[k] : null;
      const macdHPrev = ind.macdHist ? ind.macdHist[k - 1] : null;
      if (!ma5 || !ma20 || !ma20Prev5) continue;

      const disp20 = ((r.close / ma20) - 1) * 100;
      const bodyPct = r.open > 0 ? ((r.close - r.open) / r.open) * 100 : 0;
      const range = Math.max(1e-6, r.high - r.low);
      const upperWick = r.high - Math.max(r.open, r.close);

      // 종목별 변동성(ADR20 · ATR14) 기반 동적 타점 임계치 (대형주·소형주 맞춤 보정)
      const adrK = Math.max(1.4, Math.min(9.0, (ind.adr20 && ind.adr20[k]) || 3.2));
      const atrPctK = (ind.atr14 && ind.atr14[k] && r.close > 0)
        ? Math.max(1.2, Math.min(8.5, (ind.atr14[k] / r.close) * 100))
        : adrK * 0.85;
      const boBodyMin = Math.max(1.5, Math.min(4.2, adrK * 0.72));
      const pbBodyMin = Math.max(1.0, Math.min(2.8, adrK * 0.50));
      const revBodyMin = Math.max(1.8, Math.min(4.8, adrK * 0.85));
      const maxDispBo = Math.max(7.5, Math.min(16.0, adrK * 3.1));

      if (!holding) {
        if (k - lastSignalIdx < 10) continue; // 직전 청산 후 10봉 쿨다운 (잦은 매매 방지)

        let prevHi20 = 0, prevHi60 = 0;
        for (let j = Math.max(0, k - 20); j < k; j++) if (rows[j].high > prevHi20) prevHi20 = rows[j].high;
        for (let j = Math.max(0, k - 60); j < k - 5; j++) if (rows[j].high > prevHi60) prevHi60 = rows[j].high;
        const ma20Rising = ma20 >= ma20Prev5 * 0.998;
        const macdUp = macdH !== null && macdHPrev !== null ? (macdH > macdHPrev) : true;

        // 가짜 돌파 · 끝물 추격 차단: 직전 3일 연속 상승 여부 & 직전 5일 응축도 점검
        let priorUpStreak = 0;
        for (let m = k - 1; m >= Math.max(1, k - 4); m--) {
          if (rows[m].close > rows[m - 1].close) priorUpStreak++;
          else break;
        }
        const base5Idx = Math.max(0, k - 6);
        const prior5dRet = rows[base5Idx].close > 0 ? ((rows[k - 1].close / rows[base5Idx].close) - 1) * 100 : 0;
        let hi5 = 0, lo5 = Infinity;
        for (let m = Math.max(0, k - 5); m < k; m++) {
          if (rows[m].high > hi5) hi5 = rows[m].high;
          if (rows[m].low > 0 && rows[m].low < lo5) lo5 = rows[m].low;
        }
        const prior5dTight = lo5 > 0 && isFinite(lo5) ? (((hi5 - lo5) / lo5) * 100 <= Math.max(11.5, adrK * 3.5)) : true;
        const notLateChase = priorUpStreak < 3 && prior5dRet <= Math.max(7.5, adrK * 2.4) && prior5dTight;

        // 눌림 중 거래량 감소(매도세 소진) 확인 + 머리 바로 위(+1.8% 이내) 60일 저항벽 충돌 회피
        const minPrev3Vr = Math.min(
          ind.volRatio20[Math.max(0, k - 1)] ?? 1,
          ind.volRatio20[Math.max(0, k - 2)] ?? 1,
          ind.volRatio20[Math.max(0, k - 3)] ?? 1
        );
        const pullbackVolDry = minPrev3Vr <= 0.92;
        const blockedBy60Ceiling = prevHi60 > r.close && ((prevHi60 / r.close) - 1) * 100 <= Math.max(1.8, atrPctK * 0.65);

        // 1) 진짜 돌파 매수: 응축 후 첫 돌파(연속 양봉 추격 제외) + ATR 맞춤 양봉 + 거래량 2.0배+ + 종가강도 68%+
        const isStrongBo = notLateChase && r.close >= prevHi20 * 0.998 && bodyPct >= boBodyMin && dcr >= 0.68 && vr >= 2.0
          && ma20Rising && r.close > ma20 && (!ma60 || ma20 >= ma60 * 0.99) && rsi <= 68 && disp20 <= maxDispBo;

        // 2) 진짜 눌림 반등: 정배열(5>20>60) + 조정 중 거래량 감소 확인 + 20일선 지지 양봉 반등 + 상단 저항 여유
        const isStrongPb = !blockedBy60Ceiling && pullbackVolDry && ma5 > ma20 && ma60 && ma20 > ma60 && ma20Rising
          && r.low <= ma20 * 1.015 && r.close >= ma20 * 1.005 && bodyPct >= pbBodyMin
          && dcr >= 0.68 && (vr >= 1.2 || r.close > prev.high) && rsi >= 40 && rsi <= 58;

        // 3) 바닥 추세 전환: 20일선 하회 후 거래량 2.2배+ 맞춤 장대양봉 회복 + MACD 상승전환 + 상단 저항 여유
        const isReversal = !blockedBy60Ceiling && prev.close < ma20 && r.close > ma20 * 1.012 && bodyPct >= revBodyMin
          && dcr >= 0.70 && vr >= 2.2 && rsi >= 44 && rsi <= 64 && macdUp && (macdH === null || macdH > 0);

        if (isStrongBo || isStrongPb || isReversal) {
          const tag = isStrongBo ? "돌파" : isStrongPb ? "눌림" : "반전";
          markers.push({ idx: k, type: "BUY", tag });
          holding = true;
          entryPrice = r.close;
          peakPrice = r.high;
          entryIdx = k;
          lastSignalIdx = k;
        } else if (
          // 보유 중이 아니더라도 큰 추세 붕괴(20·60일선 동시 이탈 투매) 시 1회 경고 화살표
          k - lastSignalIdx >= 22 && prev.close >= ma20 && r.close < ma20 * 0.975
          && (!ma60 || r.close < ma60) && bodyPct <= -Math.max(2.8, adrK * 0.85) && vr >= 2.0 && dcr <= 0.30
        ) {
          markers.push({ idx: k, type: "SELL", tag: "이탈" });
          lastSignalIdx = k;
        }
      } else {
        if (r.high > peakPrice) peakPrice = r.high;
        const retPct = entryPrice > 0 ? ((r.close / entryPrice) - 1) * 100 : 0;
        const ddFromPeak = peakPrice > 0 ? ((r.close / peakPrice) - 1) * 100 : 0;
        const heldBars = k - entryIdx;

        const stopPctDyn = -Math.max(3.8, Math.min(9.5, atrPctK * 1.85));
        const tpPctDyn = Math.max(7.5, Math.min(20.0, atrPctK * 3.4));
        const trailDdDyn = -Math.max(4.0, Math.min(9.5, atrPctK * 1.9));

        // 1) 종목 변동성 맞춤 손절
        const isStopLoss = retPct <= stopPctDyn;

        // 2) 종목 변동성 맞춤 고점 익절 (과열 + 음봉/긴윗꼬리 또는 고점 대비 동적 트레일링 이탈)
        const isTakeProfit = (retPct >= tpPctDyn && (
          ((rsi >= 75 || disp20 >= Math.max(13, adrK * 3.8)) && (r.close < r.open || (upperWick / range >= 0.52 && dcr < 0.42)))
          || (ddFromPeak <= trailDdDyn && r.close < ma5)
        ));

        // 3) 추세 이탈 매도: 4봉 이상 보유 후 20일선 명확 이탈
        const isTrendBreak = heldBars >= 4 && (
          (r.close < ma20 * 0.982 && prev.close < ma20)
          || (r.close < ma20 * 0.978 && bodyPct <= -Math.max(2.2, adrK * 0.75) && vr >= 1.35 && dcr <= 0.35)
        );

        if (isStopLoss || isTakeProfit || isTrendBreak) {
          const tag = isTakeProfit ? "익절" : isStopLoss ? "손절" : "매도";
          markers.push({ idx: k, type: "SELL", tag });
          holding = false;
          entryPrice = 0;
          peakPrice = 0;
          lastSignalIdx = k;
        }
      }
    }
    out.markers = markers;

    // 조정 가능 위치 (건강한 눌림목 지지 밴드: 5일~20일선 / 피보나치 38.2~50% / 핵심지지선 결합)
    const last = n - 1;
    const cur = rows[last].close;
    const ma5 = ind.ma5[last] || cur;
    const ma10 = ind.ma10[last] || cur;
    const ma20 = ind.ma20[last] || cur;
    const cloudTop = (ind.cloudTop && ind.cloudTop[last]) || ma20;

    let hi30 = -Infinity, lo30 = Infinity;
    for (let k = Math.max(0, n - 30); k < n; k++) {
      if (rows[k].high > hi30) hi30 = rows[k].high;
      if (rows[k].low < lo30) lo30 = rows[k].low;
    }
    const fib382 = hi30 > lo30 ? hi30 - (hi30 - lo30) * 0.382 : cur * 0.96;
    const fib500 = hi30 > lo30 ? hi30 - (hi30 - lo30) * 0.500 : cur * 0.93;
    const sup1 = (priceAction && priceAction.support1) ? priceAction.support1 : ma20;

    // 현재가 아래에 있는 현실적 조정 지지 후보들 중 상단/하단 산출
    const cands = [ma10, ma20, fib382, fib500, sup1, cloudTop].filter((v) => v > cur * 0.84 && v <= cur * 1.005);
    let zTop, zBot;
    if (cands.length >= 2) {
      cands.sort((a, b) => b - a);
      zTop = roundKrxPrice(cands[0]);
      zBot = roundKrxPrice(cands[Math.min(cands.length - 1, 2)]);
    } else {
      zTop = roundKrxPrice(Math.min(cur * 0.98, Math.max(ma20, cur * 0.95)));
      zBot = roundKrxPrice(zTop * 0.965);
    }
    if (zBot >= zTop) zBot = roundKrxPrice(zTop * 0.97);
    const topPct = cur > 0 ? Math.round(((zTop / cur) - 1) * 1000) / 10 : 0;
    const botPct = cur > 0 ? Math.round(((zBot / cur) - 1) * 1000) / 10 : 0;
    out.pullbackZone = { top: zTop, bottom: zBot, topPct, botPct };
    return out;
  }

  // ==================================================================
  // [SECTION 5] 종목 종합 스윙 분석(100점) · 매물벽 실질손익비(realRR) · 2단 정밀 지정가
  // ==================================================================
  function analyzeStock(meta, rows, rsRating = 50, supply = null, fundamental = null, extraCtx = null) {
    const ind = computeIndicators(rows);
    const n = rows.length;
    const i = n - 1;
    const last = rows[i];
    const prev = rows[Math.max(0, i - 1)];
    const close = last.close;

    const m = { ...meta };
    if (!m.closePrice) m.closePrice = close;
    if (!m.changeRate && prev.close > 0) m.changeRate = Math.round((close / prev.close - 1) * 10000) / 100;
    const tvalEok = m.tradingValueEok > 0 ? m.tradingValueEok : (close * last.volume) / 1e8;

    const ma5 = ind.ma5[i] ?? close;
    const ma10 = ind.ma10[i] ?? ma5;
    const ma20 = ind.ma20[i] ?? close;
    const ma50 = ind.ma50[i] ?? ma20;
    const ma60 = ind.ma60[i] ?? ma50;
    const ma112 = ind.ma112[i] ?? ma60;
    const ma150 = ind.ma150[i] ?? ma60;
    const ma200 = ind.ma200[i] ?? ma150;
    const ma224 = ind.ma224[i] ?? ma200;
    const ma200Prev20 = ind.ma200[Math.max(0, i - 20)] ?? ind.ma60[Math.max(0, i - 20)] ?? ma200;
    const ma200Rising = ma200 > ma200Prev20;

    // 주봉-일봉 MTF 추세
    const weekly = computeWeeklyTrend(rows);
    const weeklyBull = weekly.weeklyBull;

    const high52 = ind.high52w[i] ?? close;
    const low52 = ind.low52w[i] ?? close;
    const distHigh = high52 > 0 ? Math.round((close / high52 - 1) * 1000) / 10 : 0;
    const distLow = low52 > 0 ? Math.round((close / low52 - 1) * 1000) / 10 : 0;

    // 미너비니 8대 조건
    const mChecks = [
      ["주가 > 150일·200일선", close > ma150 && close > ma200],
      ["150일선 > 200일선", ma150 > ma200],
      ["200일선 1개월 이상 우상향", ma200Rising],
      ["50일선 > 150일·200일선", ma50 > ma150 && ma50 > ma200],
      ["주가 > 50일선", close > ma50],
      ["52주 신저가 대비 +30% 이상", distLow >= 30],
      ["52주 신고가 대비 -25% 이내", distHigh >= -25],
      ["상대강도(RS) 70 이상", rsRating >= 70]
    ];
    const minerviniPassed = mChecks.filter((x) => x[1]).length;

    // 와인스타인 스테이지
    const lb = Math.min(20, i);
    const prevMa150 = ind.ma150[i - lb] ?? ind.ma60[i - lb] ?? ma150;
    const slope150 = prevMa150 > 0 ? ((ma150 - prevMa150) / prevMa150) * 100 : 0;
    const dist150 = ma150 > 0 ? ((close - ma150) / ma150) * 100 : 0;
    let stage = 1, stageLabel = "1단계 (바닥 매집/횡보)";
    if (close > ma150 && slope150 > 0.35) { stage = 2; stageLabel = "2단계 (정배열 상승)"; }
    else if (close < ma150 && slope150 < -0.35) { stage = 4; stageLabel = "4단계 (역배열 하락)"; }
    else if (close >= ma150 && distHigh > -18 && slope150 <= 0.35) {
      if (dist150 < 6 && slope150 >= -0.15) { stage = 2; stageLabel = "2단계 초입 (돌파 준비)"; }
      else { stage = 3; stageLabel = "3단계 (고점 횡보/분배)"; }
    }

    // 동적 피벗(ZigZag) 기반 정밀 VCP 탐지 (최근 65거래일 실제 스윙 고점·저점 수축 파동 측정)
    let isVcp = false, vcpC = [0, 0, 0], vcpDry = false, vcpPivot = last.high, vcpWaves = 0;
    if (n >= 65) {
      const startW = n - 65;
      // 1) 3봉 좌우 프랙탈 피벗 고점·저점 탐색 후 교대(ZigZag) 정리
      const rawPivots = [];
      for (let k = startW + 2; k < n - 2; k++) {
        const isHi = rows[k].high >= rows[k - 1].high && rows[k].high >= rows[k - 2].high &&
                     rows[k].high >= rows[k + 1].high && rows[k].high >= rows[k + 2].high;
        const isLo = rows[k].low <= rows[k - 1].low && rows[k].low <= rows[k - 2].low &&
                     rows[k].low <= rows[k + 1].low && rows[k].low <= rows[k + 2].low;
        if (isHi) rawPivots.push({ idx: k, type: "H", price: rows[k].high });
        else if (isLo) rawPivots.push({ idx: k, type: "L", price: rows[k].low });
      }
      // 연속된 같은 타입 피벗은 더 극단값으로 병합
      const zz = [];
      for (const p of rawPivots) {
        if (!zz.length) { zz.push(p); continue; }
        const top = zz[zz.length - 1];
        if (top.type === p.type) {
          if ((p.type === "H" && p.price > top.price) || (p.type === "L" && p.price < top.price)) {
            zz[zz.length - 1] = p;
          }
        } else {
          zz.push(p);
        }
      }
      // H -> L 하락 수축 파동(Contraction) 추출
      const contractions = [];
      for (let k = 0; k < zz.length - 1; k++) {
        if (zz[k].type === "H" && zz[k + 1].type === "L") {
          const depth = zz[k].price > 0 ? Math.round(((zz[k].price - zz[k + 1].price) / zz[k].price) * 1000) / 10 : 0;
          if (depth >= 2.0) contractions.push({ hi: zz[k].price, lo: zz[k + 1].price, depth });
        }
      }
      // 마지막 최근 10일 변동폭을 마지막 수축 파동으로 보강
      let rHi = -Infinity, rLo = Infinity;
      for (let k = n - 10; k < n; k++) {
        if (rows[k].high > rHi) rHi = rows[k].high;
        if (rows[k].low < rLo) rLo = rows[k].low;
      }
      const lastRange = rHi > 0 ? Math.round(((rHi - rLo) / rHi) * 1000) / 10 : 0;

      const vMa50 = ind.volMa50[i] || 0;
      let vPre = 0; for (let k = n - 11; k < n - 1; k++) vPre += rows[k].volume;
      vPre /= 10;
      vcpDry = vMa50 > 0 && vPre < vMa50 * 0.85;
      let piv = 0; for (let k = n - 21; k < n - 1; k++) if (rows[k].high > piv) piv = rows[k].high;
      vcpPivot = piv || last.high;

      if (contractions.length >= 2) {
        const recent = contractions.slice(-3);
        const depths = recent.map((c) => c.depth);
        if (depths.length === 2 && lastRange < depths[1]) depths.push(lastRange);
        vcpC = depths;
        vcpWaves = depths.length;
        const firstD = depths[0], lastD = depths[depths.length - 1];
        let tightening = true;
        for (let k = 1; k < depths.length; k++) {
          if (depths[k] > depths[k - 1] * 0.92) { tightening = false; break; }
        }
        const prog = tightening && firstD >= 8.0 && lastD <= 12.0 && lastD < firstD * 0.72;
        isVcp = prog && close >= vcpPivot * 0.90 && (vcpDry || ind.volRatio20[i] >= 1.5);
      } else {
        // 피벗이 적은 완만한 수축은 기존 3구간 폴백
        function segRange(s, e) {
          let hi = -Infinity, lo = Infinity;
          for (let k = s; k < e; k++) {
            if (rows[k].high > hi) hi = rows[k].high;
            if (rows[k].low < lo) lo = rows[k].low;
          }
          return hi > 0 ? Math.round(((hi - lo) / hi) * 1000) / 10 : 0;
        }
        const b = n - 55;
        const c1 = segRange(b, b + 22), c2 = segRange(b + 22, b + 40), c3 = segRange(b + 40, n);
        vcpC = [c1, c2, c3];
        vcpWaves = 3;
        const prog = (c1 >= c2 * 1.05 && c2 >= c3 * 1.05 && c3 <= 14) || (c1 >= 14 && c3 <= 10.0 && c3 < c1 * 0.65 && c3 < c2 * 0.95);
        isVcp = prog && close >= vcpPivot * 0.90 && (vcpDry || ind.volRatio20[i] >= 1.5);
      }
    }

    // EP 탐지
    let isEp = false, epDetail = "";
    if (n >= 25) {
      for (const off of [1, 2, 3]) {
        const k = n - off;
        const r = rows[k], pr = rows[k - 1];
        if (!pr || pr.close <= 0) continue;
        const gap = (r.open / pr.close - 1) * 100;
        const ret = (r.close / pr.close - 1) * 100;
        const vr = ind.volRatio20[k] || 0;
        if ((gap >= 6 || ret >= 12) && vr >= 2.5 && r.close >= r.open * 0.98 && close >= r.low) {
          isEp = true;
          epDetail = `${r.date.slice(5)} 갭${gap >= 0 ? "+" : ""}${gap.toFixed(1)}% (거래량 ${vr.toFixed(1)}배)`;
          break;
        }
      }
    }

    // 돌파형 / 눌림목형 / 포켓피벗 / 하이타이트플래그 / OBV·RSI다이버전스 / 윗꼬리 필터
    let prevHigh20 = 0;
    for (let k = Math.max(0, n - 21); k < n - 1; k++) if (rows[k].high > prevHigh20) prevHigh20 = rows[k].high;
    const volR = Math.round((ind.volRatio20[i] || 1) * 100) / 100;
    const dcr = Math.round((ind.dcr[i] ?? 0.5) * 100) / 100;
    const disp20 = ma20 > 0 ? Math.round(((close / ma20) - 1) * 1000) / 10 : 0;
    const isWeakClose = dcr < 0.45 && last.high > close * 1.02;

    // 20일 고점 돌파 (윗꼬리 가짜 돌파 필터 적용: DCR >= 0.50)
    const rawBreakout = close >= prevHigh20 * 0.985 && close > last.open && volR >= 1.5 && (prev.close < prevHigh20 * 1.01 || close > prevHigh20);
    const isBreakout = rawBreakout && dcr >= 0.50;
    const isFakeBreakoutWarn = rawBreakout && dcr < 0.45;

    // ① 포켓 피벗 (Pocket Pivot): 최근 10거래일 중 최대 하락일 거래량을 상회하는 양봉 조기 돌파
    let isPocketPivot = false;
    if (n >= 22 && close > prev.close && close > last.open && dcr >= 0.55) {
      let maxDownVol10 = 0;
      for (let k = n - 11; k < n - 1; k++) {
        if (k > 0 && rows[k].close < rows[k - 1].close) {
          if (rows[k].volume > maxDownVol10) maxDownVol10 = rows[k].volume;
        }
      }
      const volOk = maxDownVol10 > 0 ? last.volume > maxDownVol10 : volR >= 1.4;
      const posOk = close >= ma10 * 0.97 && close >= ma20 * 0.98 && close <= ma10 * 1.08 && close <= prevHigh20 * 1.04;
      isPocketPivot = volOk && volR >= 1.15 && posOk && ma20 >= ma60 * 0.97;
    }

    // ② 하이 타이트 플래그 (High Tight Flag / 10일선 깃발형): 45일 내 +30% 급등 후 고점 -15% 이내 타이트 응축
    let isHighTightFlag = false, htfRallyPct = 0;
    if (n >= 50) {
      let low45 = Infinity, hi20Htf = 0;
      for (let k = n - 45; k < n - 5; k++) if (rows[k].low < low45) low45 = rows[k].low;
      for (let k = n - 20; k < n; k++) if (rows[k].high > hi20Htf) hi20Htf = rows[k].high;
      htfRallyPct = low45 > 0 && isFinite(low45) ? Math.round(((hi20Htf / low45) - 1) * 1000) / 10 : 0;
      let hi8 = -Infinity, lo8 = Infinity;
      for (let k = n - 8; k < n; k++) {
        if (rows[k].high > hi8) hi8 = rows[k].high;
        if (rows[k].low < lo8) lo8 = rows[k].low;
      }
      const range8Pct = hi8 > 0 ? ((hi8 - lo8) / hi8) * 100 : 99;
      let avgV5 = 0; for (let k = n - 6; k < n - 1; k++) avgV5 += rows[k].volume; avgV5 /= 5;
      const volDryOrBreak = (ind.volMa20[i] > 0 && avgV5 < ind.volMa20[i] * 0.85) || volR >= 1.4;
      isHighTightFlag = htfRallyPct >= 30 && close >= hi20Htf * 0.85 && range8Pct <= 13.5 && close >= ma20 * 0.97 && volDryOrBreak;
    }

    // ③ OBV 20일 선행 신고가 돌파 & RSI 상승 다이버전스
    const prevObvHigh20 = n >= 22 ? (ind.obvHigh20[i - 1] ?? ind.obv[i]) : ind.obv[i];
    const isObvBreakout = n >= 22 && ind.obv[i] > prevObvHigh20 && last.volume >= (ind.volMa20[i] || 0);

    let isRsiBullDiv = false;
    if (n >= 40 && ind.rsi14[i] !== null && ind.rsi14[i] < 58 && close > prev.close) {
      let idxRec = n - 1, loRec = Infinity;
      for (let k = n - 10; k < n; k++) if (rows[k].low < loRec) { loRec = rows[k].low; idxRec = k; }
      let idxPrev = n - 20, loPrev = Infinity;
      for (let k = n - 35; k < n - 10; k++) if (rows[k].low < loPrev) { loPrev = rows[k].low; idxPrev = k; }
      const rRec = ind.rsi14[idxRec], rPrev = ind.rsi14[idxPrev];
      if (rRec !== null && rPrev !== null && loRec <= loPrev * 1.015 && rRec >= rPrev + 3.0) {
        isRsiBullDiv = true;
      }
    }

    let hasImpulse = false, impVol = 0, recHigh15 = 0;
    for (let k = Math.max(1, n - 16); k < n - 2; k++) {
      const rRet = rows[k - 1].close > 0 ? rows[k].close / rows[k - 1].close - 1 : 0;
      if (rRet >= 0.06 || (ind.volRatio20[k] || 0) >= 2.2) {
        hasImpulse = true;
        if (rows[k].volume > impVol) impVol = rows[k].volume;
      }
    }
    for (let k = Math.max(0, n - 15); k < n; k++) if (rows[k].high > recHigh15) recHigh15 = rows[k].high;
    let avgV3 = 0; for (let k = Math.max(0, n - 3); k < n; k++) avgV3 += rows[k].volume; avgV3 /= 3;
    const nearMa5 = ma5 > 0 && Math.abs(close - ma5) / ma5 <= 0.035;
    const nearMa20 = ma20 > 0 && Math.abs(close - ma20) / ma20 <= 0.045;
    const isPullback = hasImpulse && (nearMa5 || nearMa20) && close < recHigh15 * 0.98 && impVol > 0 && avgV3 < impVol * 0.55 && close >= ma20 * 0.97;

    // ④ 🔥 시동봉 (Ignition Bar): 직전 5일 거래량 건조 + 횡보 후 오늘 거래량 1.9배+ 양봉 첫 시동
    let isIgnitionBar = false;
    if (n >= 22) {
      let avgV5Prev = 0, hi5P = -Infinity, lo5P = Infinity;
      for (let k = n - 6; k < n - 1; k++) {
        avgV5Prev += rows[k].volume;
        if (rows[k].high > hi5P) hi5P = rows[k].high;
        if (rows[k].low < lo5P) lo5P = rows[k].low;
      }
      avgV5Prev /= 5;
      const range5P = lo5P > 0 && isFinite(lo5P) ? ((hi5P - lo5P) / lo5P) * 100 : 99;
      const todayRet = prev.close > 0 ? ((close / prev.close) - 1) * 100 : 0;
      const volDried = (ind.volMa20[i] || 0) > 0 && avgV5Prev <= ind.volMa20[i] * 0.72;
      isIgnitionBar = volDried && range5P <= 12.0 && todayRet >= 2.8 && close > last.open && dcr >= 0.62 && volR >= 1.9 && close >= ma20 * 0.98;
    }

    // ⑤ 👑 52주 신고가 임박(-7% 이내) + 최근 1개월 RS 가속
    const ret1m = n >= 22 && rows[n - 21].close > 0 ? ((close / rows[n - 21].close) - 1) * 100 : 0;
    const ret3m = n >= 64 && rows[n - 63].close > 0 ? ((close / rows[n - 63].close) - 1) * 100 : ret1m;
    const isNearHigh52 = distHigh >= -7.0 && rsRating >= 75 && stage === 2 && weeklyBull;
    const isRsAccel = ret1m >= 10 && ret1m > ret3m * 0.55;

    // ⑥ 224MA 장기 추세 전환 (224일 장기이평선 돌파·안착 + 이전 기저 매집 이력)
    let isDanteBowl = false;
    if (n >= 120 && ma224 > 0) {
      let below224Days = 0;
      const bStart = Math.max(0, n - 120);
      for (let k = bStart; k < n - 15; k++) {
        const m224k = ind.ma224[k] || ind.ma200[k] || ind.ma112[k];
        if (m224k && rows[k].close < m224k) below224Days++;
      }
      const nearOrAbove224 = close >= ma224 * 0.97 && close <= ma224 * 1.14;
      const broke224 = (close > ma224 && prev.close <= ma224 * 1.02 && volR >= 1.4) || (close >= ma224 && close > ma20 && ma20 >= ma112 * 0.96);
      isDanteBowl = below224Days >= 20 && nearOrAbove224 && broke224 && close > ma20 * 0.98;
    }

    // ⑦ ⚡ AP투자연구소(김용재) — 거래대금 300억+ 주도주 & 5일선 급등 눌림/돌파
    const dayRetNow = prev.close > 0 ? ((close / prev.close) - 1) * 100 : 0;
    const isApLeader = tvalEok >= 300 && close >= ma5 * 0.985 && ma5 > ma20 &&
      ((Math.abs(close - ma5) / ma5 <= 0.035 && close > last.open) || (dayRetNow >= 4.5 && volR >= 1.8 && dcr >= 0.65)) &&
      (ind.rsi14[i] ?? 50) >= 48 && (ind.rsi14[i] ?? 50) <= 75;

    // ⑧ 🧊 큐브스테이션 — 기준봉(장대양봉+거래량 2.5배+) 출현 후 중심선(50%) 지지 매물소화 눌림목
    let isCubeBase = false, cubeMidPrice = 0;
    if (n >= 25) {
      for (let k = n - 3; k >= Math.max(1, n - 15); k--) {
        const bk = rows[k], bp = rows[k - 1];
        const bRet = bp.close > 0 ? ((bk.close / bp.close) - 1) * 100 : 0;
        const bVr = ind.volRatio20[k] || 0;
        if (bRet >= 7.5 && bk.close > bk.open && bVr >= 2.3) {
          const midP = (bk.open + bk.close) / 2;
          let avgV3c = 0;
          for (let j = n - 3; j < n; j++) avgV3c += rows[j].volume;
          avgV3c /= 3;
          if (close >= midP * 0.985 && close <= bk.high * 1.04 && avgV3c < bk.volume * 0.48) {
            isCubeBase = true;
            cubeMidPrice = roundKrxPrice(midP);
            break;
          }
        }
      }
    }

    // 기타 지표
    const maAlignedShort = close > ma20 && ma5 > ma20 && ma20 > ma60;
    const ma10Prev3 = ind.ma10[Math.max(0, i - 3)] ?? ma10;
    const ma10Rising = ma10 >= ma10Prev3;
    const aboveMa10 = close >= ma10 && ma10 >= ma20 * 0.995;
    const aboveCloud = close > (ind.cloudTop[i] ?? ma60);
    let minRank5 = 100;
    for (let k = Math.max(0, n - 5); k < n; k++) if (ind.bbRank[k] !== null && ind.bbRank[k] < minRank5) minRank5 = ind.bbRank[k];
    const isBbSqueeze = minRank5 <= 25;
    const bbBreakout = ind.bbUpper[i] !== null && close >= ind.bbUpper[i] * 0.995;
    const rsi14 = Math.round((ind.rsi14[i] ?? 50) * 10) / 10;
    const macdBull = ind.macd[i] > ind.macdSig[i] && (ind.macd[i] > 0 || ind.macdHist[i] > ind.macdHist[Math.max(0, i - 1)]);
    const adr20 = Math.round((ind.adr20[i] ?? 0) * 100) / 100;

    // ------------------------------------------------------------------
    // 종합 점수 (100점)
    // ------------------------------------------------------------------
    const pos = [], caut = [], badges = [];

    let trendScore = (minerviniPassed / 8) * 11;
    if (stage === 2) { trendScore += 5.5; pos.push("와인스타인 2단계 상승 추세 (150일선 위 우상향)"); }
    else if (stage === 1) trendScore += 2;
    else if (stage === 4) caut.push("와인스타인 4단계 하락 추세 (역배열 주의)");
    if (maAlignedShort) { trendScore += 3.5; pos.push("단·중기 이평선 정배열 (5일 > 20일 > 60일)"); }
    if (aboveCloud) { trendScore += 2.5; pos.push("일목균형표 구름대 위 (상단 저항 적음)"); }
    else caut.push("일목균형표 구름대 아래 또는 내부");
    if (weeklyBull) { trendScore += 2.5; pos.push("주봉-일봉 MTF 정배열 (10주선 > 30주선 우상향)"); }
    if (minerviniPassed >= 7) { badges.push(`미너비니 ${minerviniPassed}/8`); pos.push(`미너비니 트렌드 템플릿 ${minerviniPassed}/8 충족`); }
    trendScore = Math.min(25, trendScore);

    let patternScore = 0;
    if (isVcp) { patternScore += 10; badges.push("VCP응축"); pos.push(`VCP 변동성 수축 (${vcpC[0]}%→${vcpC[1]}%→${vcpC[2]}%)`); }
    if (isIgnitionBar) { patternScore += 9; badges.push("수급점화봉"); pos.push(`수급 점화봉 출현 (5일 거래량 수축 후 ${volR.toFixed(1)}배 양봉 점화)`); }
    if (isDanteBowl) { patternScore += 6; badges.push("224MA전환"); pos.push(`장기 추세선 전환 (224일선 ${Math.round(ma224).toLocaleString()}원 돌파·안착)`); }
    if (isCubeBase) { patternScore += 6; badges.push("기준봉지지"); pos.push(`대량 기준봉 중심선(${cubeMidPrice.toLocaleString()}원) 지지 · 매물 소화`); }
    if (isApLeader) { patternScore += 5; badges.push("5MA주도"); pos.push(`단기 5일선 추세 주도주 (거래대금 ${Math.round(tvalEok).toLocaleString()}억)`); }
    if (isPocketPivot) { patternScore += 9; badges.push("포켓피벗"); pos.push(`포켓 피벗 조기 돌파 (거래량 ${volR.toFixed(1)}배 · 종가강도 ${Math.round(dcr * 100)}%)`); }
    if (isHighTightFlag) { patternScore += 9; badges.push("HTF깃발"); pos.push(`하이 타이트 플래그 (45일 +${htfRallyPct}% 상승 후 고점 응축)`); }
    if (isBbSqueeze) { patternScore += 5; badges.push("볼린저스퀴즈"); pos.push("볼린저밴드 변동성 스퀴즈(응축)"); }
    if (bbBreakout && volR >= 1.4 && dcr >= 0.5) { patternScore += 4; pos.push("볼린저 상단 돌파 + 거래량 증가"); }
    if (isBreakout) { patternScore += 8; badges.push("전고점돌파"); pos.push(`20일 고점 돌파 (거래량 ${volR.toFixed(1)}배 · 종가강도 ${Math.round(dcr * 100)}%)`); }
    if (isPullback) { patternScore += 8; badges.push("눌림목지지"); pos.push("상승 파동 후 거래량 수축 눌림목 지지"); }
    if (isEp) { patternScore += 9; badges.push("EP모멘텀"); pos.push(`에피소딕 피봇(EP) 발생: ${epDetail}`); }
    if (isObvBreakout) { patternScore += 3; pos.push("OBV 20일 선행 신고가 돌파 (매집 수급 유입)"); }
    if (isRsiBullDiv) { patternScore += 4; badges.push("RSI다이버전스"); pos.push("RSI 상승 다이버전스 포착 (추세 반전 신호)"); }
    if (isFakeBreakoutWarn) { patternScore = Math.max(0, patternScore - 3); caut.push(`돌파 윗꼬리 과다 (종가강도 ${Math.round(dcr * 100)}%) — 돌파 실패 유의`); }
    else if (isWeakClose) { caut.push(`장중 윗꼬리 매물 출회 (종가강도 ${Math.round(dcr * 100)}%)`); }
    if (disp20 >= 18) { caut.push(`20일선 이격 +${disp20}% 단기 과열 (추격 진입 주의)`); }
    patternScore = Math.min(25, patternScore);

    let momentumScore = 0;
    if (rsRating >= 90) { momentumScore += 7.5; badges.push(`RS ${rsRating}`); pos.push(`상대강도 RS ${rsRating} (상위 10% 모멘텀 주도주)`); }
    else if (rsRating >= 80) { momentumScore += 6; badges.push(`RS ${rsRating}`); pos.push(`상대강도 RS ${rsRating} (상위 20% 강세주)`); }
    else if (rsRating >= 70) { momentumScore += 4; }
    else if (rsRating >= 50) { momentumScore += 2; }
    if (isNearHigh52) { momentumScore += 2; badges.push("신고가근접"); pos.push(`52주 신고가 -${Math.abs(distHigh).toFixed(1)}% 밀착 + 주봉 정배열${isRsAccel ? " (RS 가속)" : ""}`); }

    // 주도 섹터/테마 소속 가산점
    const leadingSector = (extraCtx && extraCtx.leadingSector) ? extraCtx.leadingSector : null;
    if (leadingSector) {
      const secBonus = rsRating >= 70 ? 2.5 : 1.5;
      momentumScore += secBonus;
      badges.push("주도섹터");
      pos.push(`오늘의 주도 ${leadingSector.kind === "industry" ? "업종" : "테마"} [${leadingSector.name} ${leadingSector.changeRate >= 0 ? "+" : ""}${leadingSector.changeRate.toFixed(1)}%] 소속`);
    }

    if (adr20 >= 3.5 && adr20 <= 11) momentumScore += 3.5;
    else if ((adr20 >= 2.5 && adr20 < 3.5) || (adr20 > 11 && adr20 <= 14)) momentumScore += 2;
    else if (adr20 < 2.2) caut.push(`ADR ${adr20}% — 변동성 낮음`);
    else if (adr20 > 14) caut.push(`ADR ${adr20}% — 초고변동성 주의`);

    if (rsi14 >= 48 && rsi14 <= 68) { momentumScore += 3.5; pos.push(`RSI ${rsi14} (건강한 상승 모멘텀)`); }
    else if ((rsi14 >= 40 && rsi14 < 48) || (rsi14 > 68 && rsi14 <= 74)) momentumScore += 2;
    else if (rsi14 > 75) { momentumScore += 0.5; caut.push(`RSI ${rsi14} 단기 과매수 (추격 주의)`); }

    if (macdBull) { momentumScore += 3.5; pos.push("MACD 상승 추세 유지"); }
    else if (ind.macd[i] > 0) momentumScore += 1.5;
    momentumScore = Math.min(20, momentumScore);

    let supplyScore = tvalEok >= 1000 ? 6.5 : tvalEok >= 300 ? 5 : tvalEok >= 100 ? 3.5 : tvalEok >= 30 ? 1.5 : 0;
    if (tvalEok >= 1000) pos.push(`거래대금 ${Math.round(tvalEok).toLocaleString()}억 원 (주도 유동성)`);
    let instMcapPct = null;
    let isRealDoubleBuy = false;
    let isConsecDoubleBuy = false;
    if (supply && supply.dates.length) {
      const inst5dEok = (supply.foreign5dEok || 0) + (supply.organ5dEok || 0);
      const fToday = supply.foreignTodayEok || 0;
      const oToday = supply.organTodayEok || 0;
      const instTodayEok = fToday + oToday;
      const indivSold = (supply.indivTodayNet || 0) < 0;
      if (m.marketCapEok > 0) {
        instMcapPct = Math.round((inst5dEok / m.marketCapEok) * 10000) / 100; // % 단위
      }
      // 메이저 동반매수 4대 정밀 기준: ① 최소금액(각 3억+ 또는 합산 10억+&각 1억+) ② 개인 순매도 ③ 5일 누적 플러스 ④ 거래대금 5%+ 또는 시총 0.15%+
      const amtOk = (fToday >= 3 && oToday >= 3) || (instTodayEok >= 10 && fToday >= 1 && oToday >= 1);
      const ratioOk = (tvalEok > 0 && (instTodayEok / tvalEok) >= 0.05) || (instMcapPct !== null && instMcapPct >= 0.15);
      isRealDoubleBuy = supply.doubleBuyToday && amtOk && indivSold && inst5dEok > 0 && ratioOk;
      isConsecDoubleBuy = !isRealDoubleBuy && supply.doubleBuyDays5d >= 2 && inst5dEok >= 5 && (instMcapPct === null || instMcapPct >= 0.10);

      if (isRealDoubleBuy) {
        supplyScore += 6.5;
        badges.push("메이저동반");
        pos.push(`메이저 동반 순매수 포착 (당일 외인 +${fToday.toFixed(1)}억 · 기관 +${oToday.toFixed(1)}억 · 개인 물량 흡수)`);
      } else if (isConsecDoubleBuy) {
        supplyScore += 4.5;
        badges.push(`연속동반매수(${supply.doubleBuyDays5d}일)`);
        pos.push(`5일 중 ${supply.doubleBuyDays5d}일 연속 외인·기관 동반 순매수 (5일 합산 +${Math.round(inst5dEok)}억)`);
      } else if (supply.doubleBuyToday) {
        supplyScore += 1.5; // 소액/단발 동반 순매수는 소폭만 반영
      }
      if (supply.foreignConsec >= 3) { supplyScore += 3; pos.push(`외국인 ${supply.foreignConsec}일 연속 순매수`); }
      else if (supply.foreign5dEok > 10) supplyScore += 1.5;
      if (supply.organConsec >= 3) { supplyScore += 3; pos.push(`기관 ${supply.organConsec}일 연속 순매수`); }
      else if (supply.organ5dEok > 10) supplyScore += 1.5;
      // 시가총액 대비 5일 외인·기관 순매수 강도(%) 가산점
      if (instMcapPct !== null) {
        if (instMcapPct >= 0.5) {
          supplyScore += 3;
          pos.push(`시총 대비 5일 수급 강도 +${instMcapPct.toFixed(2)}% (강한 기관·외인 순유입)`);
        } else if (instMcapPct >= 0.2) {
          supplyScore += 1.5;
          pos.push(`시총 대비 5일 수급 강도 +${instMcapPct.toFixed(2)}% (양호한 유입)`);
        } else if (instMcapPct <= -0.5) {
          caut.push(`시총 대비 5일 수급 이탈 ${instMcapPct.toFixed(2)}% (매도 압력 주의)`);
        }
      }
      if (supply.foreign5dEok < -20 && supply.organ5dEok < -20) caut.push("최근 5일 외인·기관 동반 순매도");
    }

    // 외인·기관 40거래일 메이저 수급 추정 평단가 대조 & 차익출회 경계 판정
    let majorSupply = null;
    if (supply && supply.majorAvgPrice > 0) {
      const mAvg = supply.majorAvgPrice;
      const mGap = Math.round(((close / mAvg) - 1) * 1000) / 10;
      const m20Eok = supply.major20dEok || 0;
      const todayInstEok = (supply.foreignTodayEok || 0) + (supply.organTodayEok || 0);
      let mState = "NEUTRAL";
      let mLabel = "메이저 평단 중립";
      if (m20Eok > 0 && mGap >= -3.2 && mGap <= 4.8 && stage !== 4) {
        mState = "SWEET_SPOT";
        mLabel = "메이저 평단 지지권";
        supplyScore += 2.5;
        badges.push("메이저평단지지");
        pos.push(`외인·기관 추정평단(${mAvg.toLocaleString()}원) 부근 눌림 지지 (${mGap >= 0 ? "+" : ""}${mGap}% · 20일 +${m20Eok}억 순유입)`);
      } else if (mGap >= 22.0 && (todayInstEok < 0 || rsi14 >= 70 || dcr < 0.45)) {
        mState = "PROFIT_BOMB";
        mLabel = "메이저 차익출회 경계";
        caut.push(`외인·기관 추정평단(${mAvg.toLocaleString()}원) 대비 +${mGap}% 과열 — 메이저 차익 매물 출회 경계`);
      } else if (mGap >= 22.0) {
        mState = "EXTENDED";
        mLabel = "메이저 고수익 구간";
      } else if (m20Eok > 0 && mGap > 4.8 && mGap < 22.0) {
        mState = "ACCUM_TREND";
        mLabel = "메이저 추세 유지";
      } else if (m20Eok < 0 && mGap <= -4.5) {
        mState = "BROKEN";
        mLabel = "메이저 평단 하회";
        caut.push(`외인·기관 추정평단(${mAvg.toLocaleString()}원) 하회(${mGap}%) 및 20일 순매도 이탈 주의`);
      }
      majorSupply = {
        majorAvgPrice: mAvg,
        foreignAvgPrice: supply.foreignAvgPrice || 0,
        organAvgPrice: supply.organAvgPrice || 0,
        majorGapPct: mGap,
        major20dEok: m20Eok,
        major40dEok: supply.major40dEok || 0,
        majorBuyDays20d: supply.majorBuyDays20d || 0,
        vpPocPrice: 0,
        state: mState,
        label: mLabel
      };
    }
    supplyScore = Math.min(20, supplyScore);

    // ⑥ 스마트머니 매집주 (최근 10일 횡보/눌림 + 외인·기관 매집 또는 OBV 신고가)
    let hi10S = -Infinity, lo10S = Infinity;
    for (let k = Math.max(0, n - 10); k < n; k++) {
      if (rows[k].high > hi10S) hi10S = rows[k].high;
      if (rows[k].low < lo10S) lo10S = rows[k].low;
    }
    const range10Pct = lo10S > 0 && isFinite(lo10S) ? ((hi10S - lo10S) / lo10S) * 100 : 99;
    const quietBase = range10Pct <= 13.5 && Math.abs(disp20) <= 9.0 && close >= ma60 * 0.96;
    const hasStealthFlow = supply && supply.dates && supply.dates.length
      ? (supply.doubleBuyDays5d >= 2 || supply.foreignConsec >= 3 || supply.organConsec >= 3 || (instMcapPct !== null && instMcapPct >= 0.25))
      : (isObvBreakout && close >= ma20 && volR <= 1.6);
    const isStealthAccum = quietBase && hasStealthFlow;
    if (isStealthAccum) {
      supplyScore = Math.min(20, supplyScore + 2.5);
      badges.push("스마트머니매집");
      pos.push(`스마트머니 매집 포착 (10일 진폭 ${range10Pct.toFixed(1)}% 수렴 중 외인·기관/OBV 유입)`);
    }

    let fundScore = 0;
    const mineRisks = [];
    let isTurnaround = false;
    if (fundamental) {
      if (fundamental.isProfitable === true) fundScore += 3;
      else if (fundamental.isProfitable === false) caut.push("최근 분기 영업적자 유의");
      if (fundamental.isTurnaround) {
        isTurnaround = true;
        fundScore += 4;
        badges.push("흑자전환");
        pos.push("분기 영업이익 적자→흑자 턴어라운드");
      }
      if (fundamental.opIncomeYoy !== null) {
        if (fundamental.opIncomeYoy >= 50 && fundamental.isProfitable) isTurnaround = true;
        if (fundamental.opIncomeYoy >= 25) { fundScore += 4.5; badges.push("실적고성장"); pos.push(`분기 영업이익 +${fundamental.opIncomeYoy}% 고성장`); }
        else if (fundamental.opIncomeYoy >= 10) fundScore += 2.5;
      }
      if (fundamental.revenueYoy !== null && fundamental.revenueYoy >= 15) fundScore += 2.5;
      if (Array.isArray(fundamental.mineRisks) && fundamental.mineRisks.length) {
        fundamental.mineRisks.forEach((mr) => {
          mineRisks.push(mr);
          caut.push(`재무 리스크 유의: ${mr}`);
        });
        if (fundamental.lossStreak >= 3 || (fundamental.debtRatio !== null && fundamental.debtRatio >= 250)) {
          fundScore = Math.max(0, fundScore - 3);
        }
      }
    }
    const isMineFree = mineRisks.length === 0;
    fundScore = Math.min(10, fundScore);

    // ⑨ 거시 저평가 우량 밸류 전환 (저PER/저PBR 흑자 + 200일선 부근 추세 회전)
    const ma20Prev5 = ind.ma20[Math.max(0, i - 5)] ?? ma20;
    const disp200 = ma200 > 0 ? ((close / ma200) - 1) * 100 : 0;
    const hasValueMetric = fundamental && fundamental.isProfitable === true &&
      ((fundamental.per !== null && fundamental.per > 0 && fundamental.per <= 15) ||
       (fundamental.pbr !== null && fundamental.pbr > 0 && fundamental.pbr <= 1.2));
    const isKimValue = isMineFree && hasValueMetric && disp200 >= -12 && disp200 <= 12 && close >= ma20 && ma20 >= ma20Prev5 * 0.995;
    if (isKimValue) {
      fundScore = Math.min(10, fundScore + 2.5);
      badges.push("저평가밸류");
      pos.push(`저평가 밸류 전환 (저PER·저PBR 우량 흑자 + 200일선 이격 ${disp200 >= 0 ? "+" : ""}${disp200.toFixed(1)}%)`);
    }

    const totalScore = Math.round((trendScore + patternScore + momentumScore + supplyScore + fundScore) * 10) / 10;
    const grade = totalScore >= 80 ? "S" : totalScore >= 68 ? "A" : totalScore >= 55 ? "B" : totalScore >= 42 ? "C" : "D";

    const strategyType = isEp ? "EP모멘텀" : (isVcp && isBreakout) ? "VCP돌파"
      : isIgnitionBar ? "수급점화" : isHighTightFlag ? "HTF깃발" : isPocketPivot ? "포켓피벗"
      : isBreakout ? "돌파형" : isPullback ? "눌림목형" : isVcp ? "VCP응축"
      : (stage === 2 && maAlignedShort) ? "추세지속" : "관망대기";

    const priceAction = analyzePriceAction(rows, ind);
    const chartSignals = computeChartSignals(rows, ind, priceAction);

    // [정밀 타점 v5.4] ① 종목별 ATR 맞춤 손절폭 + ② 60일 매물벽(POC)·저항 실질 손익비 + ③ 추격 방지 최적 지정가 밴드
    const atr = ind.atr14[i] ?? close * 0.03;
    const atrPctNow = close > 0 ? Math.max(1.2, Math.min(8.5, (atr / close) * 100)) : 3.0;
    const entry = (strategyType === "VCP응축" && vcpPivot > close * 1.005 && vcpPivot <= close * 1.045)
      ? roundKrxPrice(vcpPivot) : roundKrxPrice(close);
    const maxStopDistRatio = Math.max(0.045, Math.min(0.092, (atrPctNow * 2.05) / 100));
    const minStopDistRatio = Math.max(0.022, Math.min(0.042, (atrPctNow * 0.88) / 100));
    const minStop = entry * (1 - maxStopDistRatio);
    const maxStop = entry * (1 - minStopDistRatio);
    let low5 = Infinity, low10 = Infinity;
    for (let k = Math.max(0, n - 5); k < n; k++) if (rows[k].low < low5) low5 = rows[k].low;
    for (let k = Math.max(0, n - 10); k < n; k++) if (rows[k].low < low10) low10 = rows[k].low;

    const cands = [
      [last.low * 0.995, "당일(돌파/지지) 저점 이탈"],
      [ma5 * 0.992, "5일선 이탈"],
      [low5 * 0.995, "최근 5일 저점 이탈"],
      [low10 * 0.995, "최근 10일 스윙 저점 이탈"],
      [ma20 * 0.99, "20일선 이탈"],
      [entry - 1.35 * atr, "1.35×ATR 변동성 기준"]
    ].filter(([p]) => p >= minStop && p <= maxStop);

    let stopRaw, stopBasis;
    if (cands.length) {
      cands.sort((a, b) => b[0] - a[0]);
      [stopRaw, stopBasis] = cands[0];
    } else {
      const aStop = entry - 1.6 * atr;
      stopRaw = Math.min(maxStop, Math.max(minStop, aStop));
      stopBasis = `종목 맞춤 변동성(1.6×ATR / -${Math.round((1 - stopRaw / entry) * 1000) / 10}%) 기준`;
    }
    let stopLoss = roundKrxPrice(stopRaw);
    if (stopLoss >= entry) { stopLoss = roundKrxPrice(entry * 0.95); stopBasis = "기본 -5% 손절"; }
    const risk = entry - stopLoss;
    const riskPct = Math.round((risk / entry) * 10000) / 100;
    const target1 = roundKrxPrice(entry + 2 * risk);
    const target2 = roundKrxPrice(entry + 3 * risk);
    const trailingStop = roundKrxPrice(Math.max(ma10 * 0.99, close - 1.9 * atr));

    // 최근 60봉 가격대별 매물대(16구간) → 머리 위 두꺼운 매물벽 + 핵심 저항선까지 남은 공간(실질 손익비) 계산
    let vpLo = Infinity, vpHi = 0;
    const vpStart = Math.max(0, n - 60);
    for (let k = vpStart; k < n; k++) {
      if (rows[k].low > 0 && rows[k].low < vpLo) vpLo = rows[k].low;
      if (rows[k].high > vpHi) vpHi = rows[k].high;
    }
    let upperVpWall = 0;
    let vpPocPrice = 0;
    if (vpHi > vpLo) {
      const VB = 16;
      const vStep = (vpHi - vpLo) / VB;
      const vBins = new Float64Array(VB);
      for (let k = vpStart; k < n; k++) {
        const tpP = (rows[k].high + rows[k].low + rows[k].close) / 3;
        const bIdx = Math.max(0, Math.min(VB - 1, Math.floor((tpP - vpLo) / vStep)));
        vBins[bIdx] += (rows[k].volume || 0);
      }
      let maxVb = 0, maxVbIdx = 0;
      for (let b = 0; b < VB; b++) {
        if (vBins[b] > maxVb) { maxVb = vBins[b]; maxVbIdx = b; }
      }
      vpPocPrice = roundKrxPrice(vpLo + (maxVbIdx + 0.5) * vStep);
      for (let b = 0; b < VB; b++) {
        const centerP = vpLo + (b + 0.5) * vStep;
        if (centerP > close * 1.008 && vBins[b] >= maxVb * 0.72) {
          upperVpWall = roundKrxPrice(centerP);
          break;
        }
      }
    }
    if (majorSupply && vpPocPrice > 0) {
      majorSupply.vpPocPrice = vpPocPrice;
    }
    const resistCandidates = [];
    if (priceAction && priceAction.resist1 > close * 1.006) resistCandidates.push(priceAction.resist1);
    if (upperVpWall > close * 1.006) resistCandidates.push(upperVpWall);
    resistCandidates.sort((a, b) => a - b);
    const overheadWall = resistCandidates.length ? resistCandidates[0] : 0;
    const roomToWallPct = overheadWall > 0 ? Math.round(((overheadWall / close) - 1) * 1000) / 10 : null;
    const realRR = (roomToWallPct !== null && riskPct > 0) ? Math.round((roomToWallPct / riskPct) * 100) / 100 : null;

    // 추격 방지 2단 정밀 타점: ① 최적 눌림 지정가 밴드(5/10일선·기준봉 중심선·조정존 교차) ② 돌파 확인 타점가
    const pz = chartSignals && chartSignals.pullbackZone;
    const limitAnchors = [ma5, ma10, cubeMidPrice || 0, pz ? pz.top : 0]
      .filter((v) => v > close * 0.88 && v <= close * 1.002)
      .sort((a, b) => b - a);
    const optimalLimitHigh = limitAnchors.length ? roundKrxPrice(limitAnchors[0]) : roundKrxPrice(close * (1 - Math.min(0.025, atrPctNow * 0.35 / 100)));
    const optimalLimitLow = roundKrxPrice(Math.min(
      optimalLimitHigh * 0.985,
      limitAnchors.length >= 2 ? limitAnchors[Math.min(2, limitAnchors.length - 1)] : (pz ? pz.bottom : ma20)
    ));
    let hi20Prev = 0;
    for (let k = Math.max(0, n - 21); k < n - 1; k++) if (rows[k].high > hi20Prev) hi20Prev = rows[k].high;
    const rawTrigger = (vcpPivot > close) ? vcpPivot : (overheadWall > 0 ? overheadWall : Math.max(hi20Prev, last.high));
    const breakoutTrigger = roundKrxPrice(rawTrigger > close ? rawTrigger : close * 1.015);
    const chaseGapPct = optimalLimitHigh > 0 ? Math.round(((close / optimalLimitHigh) - 1) * 1000) / 10 : 0;
    const isChasing = chaseGapPct >= Math.max(2.6, (adr20 || 3.0) * 0.82);

    return {
      meta: m, rows, ind,
      totalScore, grade,
      trendScore: Math.round(trendScore * 10) / 10,
      patternScore: Math.round(patternScore * 10) / 10,
      momentumScore: Math.round(momentumScore * 10) / 10,
      supplyScore: Math.round(supplyScore * 10) / 10,
      fundScore: Math.round(fundScore * 10) / 10,
      strategyType, badges: badges.slice(0, 6),
      minerviniPassed, minerviniDetails: mChecks,
      isVcp, vcpContractions: vcpC, vcpDry, vcpPivot, vcpWaves,
      isPocketPivot, isHighTightFlag, htfRallyPct,
      isIgnitionBar, isStealthAccum, isNearHigh52, isRsAccel, isTurnaround,
      isDanteBowl, isApLeader, isCubeBase, cubeMidPrice, isKimValue,
      isObvBreakout, isRsiBullDiv, dcr, disp20,
      weeklyBull, weekly, leadingSector, instMcapPct,
      isRealDoubleBuy, isConsecDoubleBuy,
      mineRisks, isMineFree, priceAction, chartSignals,
      stage, stageLabel, rsRating, dist52wHigh: distHigh, dist52wLow: distLow,
      adr20, isEp, epDetail, maAlignedShort, aboveMa10, ma10Rising, ma10: Math.round(ma10), aboveCloud, isBbSqueeze, bbBreakout,
      rsi14, macdBull, volRatio20: volR, tradingValueEok: Math.round(tvalEok * 10) / 10,
      isBreakout, isPullback, supply, majorSupply, fundamental,
      tradePlan: {
        entryPrice: entry, stopLoss, riskPct,
        target1, target1Pct: Math.round(((target1 / entry) - 1) * 10000) / 100,
        target2, target2Pct: Math.round(((target2 / entry) - 1) * 10000) / 100,
        trailingStop, stopBasis,
        optimalLimitLow, optimalLimitHigh, breakoutTrigger,
        chaseGapPct, isChasing,
        overheadWall, roomToWallPct, realRR,
        majorAvgPrice: majorSupply ? majorSupply.majorAvgPrice : 0,
        vpPocPrice
      },
      reasonsPos: pos, reasonsCaut: caut
    };
  }

  // ==================================================================
  // [SECTION 6] 비동기 풀 · 실시간 선물/호가/거시/뉴스 · 주도섹터(대장·후발주)
  // ==================================================================
  async function runPool(items, concurrency, worker, onProgress, isCancelled) {
    let idx = 0, done = 0;
    const results = new Map();
    async function next() {
      while (idx < items.length && !isCancelled()) {
        const cur = items[idx++];
        try {
          const val = await worker(cur);
          if (val !== null && val !== undefined) results.set(cur, val);
        } catch (_) {}
        done++;
        if (onProgress) onProgress(done, items.length, cur);
      }
    }
    const runners = [];
    for (let i = 0; i < Math.min(concurrency, items.length); i++) runners.push(next());
    await Promise.all(runners);
    return results;
  }

  async function fetchFuturesRealtime() {
    try {
      const data = JSON.parse(await nativeHttpGet("https://polling.finance.naver.com/api/realtime?query=SERVICE_INDEX:FUT,KPI200"));
      const datas = (data.result && data.result.areas && data.result.areas[0] && data.result.areas[0].datas) || [];
      const fut = datas.find((d) => d.cd === "FUT");
      const kpi = datas.find((d) => d.cd === "KPI200");
      return {
        futClose: fut ? fut.nv / 100 : null,
        futChangePct: fut ? fut.cr : null,
        basis: kpi && kpi.bs != null ? kpi.bs / 100 : null,
        status: fut ? fut.ms : ""
      };
    } catch (_) {
      return null;
    }
  }

  async function fetchAskingPrice(code) {
    try {
      const d = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${code}/askingPrice`));
      const totalSell = Math.round(parseNum(d.totalSell));
      const totalBuy = Math.round(parseNum(d.totalBuy));
      return {
        totalSell,
        totalBuy,
        sellTop: (d.sellInfo || []).slice(-3).reverse(),
        buyTop: (d.buyInfo || []).slice(0, 3)
      };
    } catch (_) {
      return null;
    }
  }

  async function fetchIndexInvestors(symbol) {
    try {
      const [integRaw, trendRaw] = await Promise.all([
        nativeHttpGet(`https://m.stock.naver.com/api/index/${symbol}/integration`).catch(() => "{}"),
        nativeHttpGet(`https://m.stock.naver.com/api/index/${symbol}/trend?pageSize=5&page=1`).catch(() => "[]")
      ]);
      const integ = JSON.parse(integRaw || "{}");
      const deal = integ.dealTrendInfo || null;
      const prog = integ.programTrendInfo || null;
      let history = [];
      try {
        const tr = JSON.parse(trendRaw || "[]");
        if (Array.isArray(tr)) history = tr.slice(0, 5);
        else if (tr && Array.isArray(tr.datas)) history = tr.datas.slice(0, 5);
      } catch (_) {}
      return { deal, prog, history };
    } catch (_) {
      return null;
    }
  }

  async function fetchGlobalMacro() {
    const parseItem = (raw, isFx) => {
      try {
        const d = JSON.parse(raw);
        const obj = isFx ? (d.exchangeInfo || {}) : d;
        return {
          price: obj.closePrice || "-",
          ratio: parseNum(obj.fluctuationsRatio),
          diff: obj.fluctuations || obj.compareToPreviousClosePrice || "0"
        };
      } catch (_) {
        return null;
      }
    };
    const [fxRaw, nqRaw, spRaw, soxRaw] = await Promise.all([
      nativeHttpGet("https://api.stock.naver.com/marketindex/exchange/FX_USDKRW").catch(() => "{}"),
      nativeHttpGet("https://api.stock.naver.com/index/.IXIC/basic").catch(() => "{}"),
      nativeHttpGet("https://api.stock.naver.com/index/.INX/basic").catch(() => "{}"),
      nativeHttpGet("https://api.stock.naver.com/index/.SOX/basic").catch(() => "{}")
    ]);
    return {
      usdkrw: parseItem(fxRaw, true),
      nasdaq: parseItem(nqRaw, false),
      sp500: parseItem(spRaw, false),
      sox: parseItem(soxRaw, false)
    };
  }

  async function fetchMarketNews(category = "mainnews", pageSize = 7) {
    try {
      const items = JSON.parse(
        await nativeHttpGet(`https://m.stock.naver.com/api/news/list?category=${category}&pageSize=${pageSize}&page=1`)
      );
      if (!Array.isArray(items)) return [];
      return items.map((it) => {
        const dt = String(it.dt || "");
        const timeStr = dt.length >= 12 ? `${dt.slice(4, 6)}/${dt.slice(6, 8)} ${dt.slice(8, 10)}:${dt.slice(10, 12)}` : "";
        return {
          title: it.tit || "",
          office: it.ohnm || "",
          time: timeStr,
          summary: (it.subcontent || "").trim(),
          url: it.oid && it.aid ? `https://n.news.naver.com/mnews/article/${it.oid}/${it.aid}` : "https://m.stock.naver.com/news"
        };
      }).filter((x) => x.title);
    } catch (_) {
      return [];
    }
  }

  async function fetchStockNews(code, pageSize = 5) {
    try {
      const clusters = JSON.parse(
        await nativeHttpGet(`https://m.stock.naver.com/api/news/stock/${encodeURIComponent(code)}?pageSize=${pageSize}&page=1`)
      );
      if (!Array.isArray(clusters)) return [];
      const out = [];
      for (const cl of clusters) {
        const arr = Array.isArray(cl.items) ? cl.items : [cl];
        for (const it of arr) {
          if (!it || !it.title) continue;
          const dt = String(it.datetime || "");
          const timeStr = dt.length >= 12 ? `${dt.slice(4, 6)}/${dt.slice(6, 8)} ${dt.slice(8, 10)}:${dt.slice(10, 12)}` : "";
          out.push({
            title: it.title,
            office: it.officeName || "",
            time: timeStr,
            summary: (it.body || "").trim(),
            url: it.officeId && it.articleId
              ? `https://n.news.naver.com/mnews/article/${it.officeId}/${it.articleId}`
              : `https://m.stock.naver.com/domestic/stock/${code}/news`
          });
          if (out.length >= pageSize) return out;
        }
      }
      return out;
    } catch (_) {
      return [];
    }
  }

  async function fetchLeadingSectors() {
    const parseGroups = (raw, kind) => {
      try {
        const d = JSON.parse(raw);
        return (d.groups || []).slice(0, 6).map((g) => ({
          no: g.no,
          kind,
          name: g.name,
          changeRate: parseNum(g.changeRate),
          riseCount: Number(g.riseCount) || 0,
          fallCount: Number(g.fallCount) || 0,
          totalCount: Number(g.totalCount) || 0,
          url: kind === "industry"
            ? `https://m.stock.naver.com/domestic/home/industry/${g.no}`
            : `https://m.stock.naver.com/domestic/home/theme/${g.no}`
        }));
      } catch (_) {
        return [];
      }
    };
    const [indRaw, thmRaw] = await Promise.all([
      nativeHttpGet("https://m.stock.naver.com/api/stocks/industry?page=1&pageSize=6").catch(() => "{}"),
      nativeHttpGet("https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=6").catch(() => "{}")
    ]);
    return {
      industries: parseGroups(indRaw, "industry"),
      themes: parseGroups(thmRaw, "theme")
    };
  }

  async function fetchSectorStocks(kind, no, pageSize = 30) {
    const ep = kind === "industry" ? "industry" : "theme";
    try {
      const d = JSON.parse(
        await nativeHttpGet(`https://m.stock.naver.com/api/stocks/${ep}/${no}?page=1&pageSize=${pageSize}`)
      );
      return (d.stocks || []).filter((s) => s.stockEndType === "stock").map((s) => ({
        code: String(s.itemCode || "").trim().toUpperCase(),
        name: s.stockName || "",
        closePrice: parseNum(s.closePrice),
        changeRate: parseNum(s.fluctuationsRatio),
        marketCapEok: parseNum(s.marketValue),
        tradingValueEok: parseNum(s.accumulatedTradingValue) / 100.0,
        volume: Math.round(parseNum(s.accumulatedTradingVolume))
      })).filter((x) => isValidKrxCode(x.code) && x.closePrice > 0);
    } catch (_) {
      return [];
    }
  }

  /**
   * 주도 업종 · 테마 내 대장주 vs 덜 오른 2등 후발주(순환매 진입후보) 자동 분류
   */
  function classifySectorLeadersAndFollowers(stocks) {
    const clean = (stocks || []).filter((s) => s && s.closePrice > 0 && !isExcludedStock(s.code, s.name, true));
    if (!clean.length) return { leaders: [], followers: [], others: [], summary: "분석 가능한 종목이 없습니다." };

    const maxTval = Math.max(1, ...clean.map((s) => s.tradingValueEok || 0));
    const scored = clean.map((s) => {
      const chg = s.changeRate || 0;
      const tval = s.tradingValueEok || 0;
      // 대장력 점수: 상승률 + 거래대금(자금 유입 규모) 결합
      const liqScore = Math.log10(tval + 1) * 4.2 + (tval / maxTval) * 6;
      const leaderScore = chg * 1.35 + liqScore;
      return { ...s, leaderScore };
    });

    // 1) 대장주 선별: 대장력 상위 & 상승(+3% 이상 또는 섹터 내 최상위 상승) 1~3종목
    const byLeader = [...scored].sort((a, b) => b.leaderScore - a.leaderScore);
    const leaders = [];
    const leaderCodes = new Set();
    for (const s of byLeader) {
      if (leaders.length >= 3) break;
      if (s.changeRate >= 4.0 || (leaders.length === 0 && s.changeRate > 0)) {
        leaders.push({
          ...s,
          role: "LEADER",
          overheated: s.changeRate >= 14.0,
          roleBadge: s.changeRate >= 14.0 ? "주도주 · 과열유의" : "주도 대장주"
        });
        leaderCodes.add(s.code);
      }
    }

    const topLeader = leaders[0] || byLeader[0];
    const topLeaderChg = topLeader ? topLeader.changeRate : 0;

    // 2) 덜 오른 2등 후발주(순환매 진입후보): 대장주 제외, +0.5% ~ +8.5% 적정 상승 + 유동성 확보 + 대장 대비 괴리 존재
    const followers = [];
    const others = [];
    for (const s of scored) {
      if (leaderCodes.has(s.code)) continue;
      const gapFromLeader = Math.round((topLeaderChg - s.changeRate) * 10) / 10;
      const isSweetRise = s.changeRate >= 0.3 && s.changeRate <= 8.5;
      const hasLiq = s.tradingValueEok >= 5 || s.tradingValueEok >= maxTval * 0.05;
      const hasCatchupRoom = topLeaderChg >= 3.0 ? gapFromLeader >= 2.0 : s.changeRate > 0;

      if (isSweetRise && hasLiq && hasCatchupRoom) {
        // 순환매 매력도: +1.5~6% 구간 우대 + 거래대금 + 대장주와의 키맞추기 여력
        const sweetBonus = (s.changeRate >= 1.5 && s.changeRate <= 6.0) ? 12 : 5;
        const catchupScore = sweetBonus + Math.min(18, Math.max(0, gapFromLeader) * 1.1) + Math.log10(s.tradingValueEok + 1) * 5;
        followers.push({
          ...s,
          role: "FOLLOWER",
          gapFromLeader,
          catchupScore: Math.round(catchupScore * 10) / 10,
          roleBadge: "순환매 후발주"
        });
      } else {
        others.push({ ...s, role: "OTHER", gapFromLeader });
      }
    }

    followers.sort((a, b) => b.catchupScore - a.catchupScore);
    others.sort((a, b) => b.changeRate - a.changeRate);

    let summary = "";
    if (topLeader && topLeader.changeRate >= 14.0 && followers.length) {
      summary = `주도주 <b>${topLeader.name}(+${topLeader.changeRate.toFixed(1)}%)</b> 단기 과열 구간 — 추격 진입보다 <b>순환매 후발주 ${followers.length}종목</b> 확산 여부 점검 권장`;
    } else if (topLeader && followers.length) {
      summary = `주도주 <b>${topLeader.name}(${topLeader.changeRate >= 0 ? "+" : ""}${topLeader.changeRate.toFixed(1)}%)</b> 강세 유지 · 상승 여력 보유한 <b>순환매 후발주 ${followers.length}종목</b> 포착`;
    } else if (topLeader) {
      summary = `주도주 <b>${topLeader.name}(${topLeader.changeRate >= 0 ? "+" : ""}${topLeader.changeRate.toFixed(1)}%)</b> 중심 흐름 (후발주 확산 대기)`;
    } else {
      summary = "뚜렷한 상승 주도주 미형성 — 관망 구간";
    }

    return { leaders, followers, others, summary };
  }

  // ==================================================================
  // [SECTION 7] 약세장 필터 · 1년 스윙 백테스트 · 포트폴리오 Walk-Forward · 체결강도/VWAP
  // ==================================================================
  /**
   * 지수(코스피/코스닥) 일봉 기반 약세장 필터 맵 생성
   * - true: 20일선 위 또는 (20일>=60일선 && 60일선 위) → 신규 진입 허용
   * - false: 20일·60일선 하회 약세 구간 → 신규 진입 차단
   */
  function buildMarketFilterMap(indexRows) {
    const map = new Map();
    if (!indexRows || indexRows.length < 30) return map;
    const ind = computeIndicators(indexRows);
    for (let i = 0; i < indexRows.length; i++) {
      const c = indexRows[i].close;
      const m20 = ind.ma20[i];
      const m60 = ind.ma60[i];
      if (!m20) { map.set(indexRows[i].date, true); continue; }
      const allow = c >= m20 || (m60 && m20 >= m60 && c >= m60);
      map.set(indexRows[i].date, !!allow);
    }
    return map;
  }

  /**
   * 최근 1년(약 250거래일) 스윙 전략 고도화 백테스트
   * - 진입: 포켓피벗 / 20일 돌파(윗꼬리 필터) / 20일선 눌림목
   * - 현실 옵션:
   *   - feePct: 왕복 거래비용(수수료+거래세+슬리피지, 기본 0.45%)
   *   - entryTiming: "NEXT_OPEN"(익일 시가 체결, 기본) | "CLOSE"(신호 당일 종가)
   *   - marketFilterMap: 지수 약세장 진입 차단 맵 (선택)
   * - 청산 모드:
   *   - "TRAIL" (기본): 1:2 도달 시 50% 분할익절 + 본절 스탑 상향 + 나머지 10일선/2×ATR 트레일링 스탑 (최대 40일)
   *   - "FIXED" (비교): 손절 -6%, 고정 익절 +12%, 20일선 이탈, 최대 15일
   */
  function runSwingBacktest(rows, ind, opts = {}) {
    const mode = opts.mode || "TRAIL";
    const feePct = opts.feePct !== undefined ? Number(opts.feePct) : 0.45;
    const entryTiming = opts.entryTiming || "NEXT_OPEN";
    const mktMap = opts.useMarketFilter !== false && opts.marketFilterMap instanceof Map && opts.marketFilterMap.size
      ? opts.marketFilterMap : null;
    const emptyRes = {
      mode, feePct, entryTiming, trades: [], totalTrades: 0, wins: 0, winRate: 0,
      avgReturnPct: 0, cumReturnPct: 0, profitFactor: 0, mddPct: 0,
      marketBlockedCount: 0, byStrategy: {}
    };
    const n = rows ? rows.length : 0;
    if (!rows || n < 70 || !ind) return emptyRes;

    const startIdx = Math.max(60, n - 250);
    const trades = [];
    let pos = null;
    let marketBlockedCount = 0;

    for (let i = startIdx; i < n; i++) {
      const r = rows[i];
      const prev = rows[i - 1];
      const ma5 = ind.ma5[i], ma10 = ind.ma10[i], ma20 = ind.ma20[i], ma60 = ind.ma60[i];
      const rsi = ind.rsi14[i] ?? 50;
      const vr = ind.volRatio20[i] ?? 1;
      const atr = ind.atr14[i] ?? r.close * 0.03;
      const dcr = ind.dcr ? (ind.dcr[i] ?? 0.5) : (r.high > r.low ? (r.close - r.low) / (r.high - r.low) : 0.5);

      if (pos) {
        const holdDays = i - pos.entryIdx;
        if (r.high > pos.peakHigh) pos.peakHigh = r.high;

        if (mode === "FIXED") {
          const stopP = pos.entryPrice * 0.94;
          const targetP = pos.entryPrice * 1.12;
          let exitPrice = null, reason = "";
          if (r.low <= stopP) { exitPrice = Math.min(r.open, stopP) < stopP ? r.open : stopP; reason = "손절(-6%)"; }
          else if (r.high >= targetP) { exitPrice = targetP; reason = "고정익절(+12%)"; }
          else if (ma20 && r.close < ma20 * 0.985 && holdDays >= 3) { exitPrice = r.close; reason = "20일선 이탈"; }
          else if (holdDays >= 15 || i === n - 1) { exitPrice = r.close; reason = i === n - 1 ? "보유중(현재)" : "기간만료(15일)"; }
          if (exitPrice !== null) {
            const rawRet = ((exitPrice / pos.entryPrice) - 1) * 100 - feePct;
            const retPct = Math.round(rawRet * 10) / 10;
            trades.push({
              entryIdx: pos.entryIdx, exitIdx: i,
              entryDate: rows[pos.entryIdx].date, exitDate: r.date,
              entryPrice: pos.entryPrice, exitPrice,
              returnPct: retPct, reason, type: pos.type
            });
            pos = null;
          }
          continue;
        }

        // TRAIL 모드: 분할 익절(50% @ 1:2) + 본절 스탑 상향 + 10일선/2×ATR 트레일링 스탑
        let exitPrice = null, reason = "";
        if (!pos.partialTaken && r.high >= pos.target1) {
          pos.partialTaken = true;
          pos.partialRet = ((pos.target1 / pos.entryPrice) - 1) * 100;
          pos.stopPrice = Math.max(pos.stopPrice, pos.entryPrice * 1.005); // 본절+비용 이상 스탑 상향
        }

        if (pos.partialTaken) {
          const trailAtr = pos.peakHigh - 2.0 * atr;
          const trailMa10 = ma10 ? ma10 * 0.99 : pos.stopPrice;
          pos.stopPrice = Math.max(pos.stopPrice, trailAtr, trailMa10);
        }

        if (r.low <= pos.stopPrice) {
          exitPrice = Math.min(r.open, pos.stopPrice) < pos.stopPrice ? r.open : pos.stopPrice;
          reason = pos.partialTaken ? "반익+트레일링" : "손절";
        } else if (!pos.partialTaken && ma20 && r.close < ma20 * 0.98 && holdDays >= 4) {
          exitPrice = r.close;
          reason = "20일선 이탈";
        } else if (holdDays >= 40 || i === n - 1) {
          exitPrice = r.close;
          reason = i === n - 1 ? (pos.partialTaken ? "반익+보유중" : "보유중(현재)") : (pos.partialTaken ? "반익+40일청산" : "기간만료(40일)");
        }

        if (exitPrice !== null) {
          const remRet = ((exitPrice / pos.entryPrice) - 1) * 100;
          const blendedRet = (pos.partialTaken ? (pos.partialRet * 0.5 + remRet * 0.5) : remRet) - feePct;
          const retPct = Math.round(blendedRet * 10) / 10;
          trades.push({
            entryIdx: pos.entryIdx, exitIdx: i,
            entryDate: rows[pos.entryIdx].date, exitDate: r.date,
            entryPrice: pos.entryPrice, exitPrice,
            returnPct: retPct, reason, type: pos.type
          });
          pos = null;
        }
        continue;
      }

      if (i >= n - 3 || !ma5 || !ma10 || !ma20 || !ma60) continue;

      // 직전 20일 고점
      let prevHi20 = 0;
      for (let k = Math.max(0, i - 20); k < i; k++) if (rows[k].high > prevHi20) prevHi20 = rows[k].high;

      // 포켓 피벗 체크 (최근 10일 최대 하락일 거래량 상회)
      let maxDownVol10 = 0;
      for (let k = Math.max(1, i - 10); k < i; k++) {
        if (rows[k].close < rows[k - 1].close && rows[k].volume > maxDownVol10) maxDownVol10 = rows[k].volume;
      }
      const isPocket = r.close > prev.close && r.close > r.open && dcr >= 0.55 && vr >= 1.2
        && (maxDownVol10 > 0 ? r.volume > maxDownVol10 : vr >= 1.5)
        && r.close >= ma10 * 0.98 && r.close <= ma10 * 1.07 && ma20 >= ma60 && rsi <= 72;

      // 20일 돌파 (윗꼬리 필터 DCR >= 0.55)
      const isBreakout = r.close >= prevHi20 * 0.99 && r.close > r.open && dcr >= 0.55 && vr >= 1.5
        && r.close > ma20 && ma20 >= ma60 && rsi <= 74;

      // 정배열 20일선 눌림목 양봉
      const nearMa20 = Math.abs(r.low - ma20) / ma20 <= 0.025 && r.close > ma20 && r.close > r.open && dcr >= 0.5;
      const isPullback = ma5 > ma20 && ma20 > ma60 && nearMa20 && rsi >= 42 && rsi <= 62 && vr >= 0.7 && vr <= 1.8;

      if (isPocket || isBreakout || isPullback) {
        if (mktMap && mktMap.has(r.date) && !mktMap.get(r.date)) {
          marketBlockedCount++;
          continue;
        }
        const useNextOpen = entryTiming === "NEXT_OPEN" && i + 1 < n;
        const fillIdx = useNextOpen ? i + 1 : i;
        const fillBar = rows[fillIdx];
        const fillPrice = useNextOpen ? (fillBar.open > 0 ? fillBar.open : fillBar.close) : r.close;
        // 익일 시가 과도한 갭상승(+7% 초과) 시 추격 방지 필터
        if (useNextOpen && fillPrice > r.close * 1.07) continue;

        const initStop = Math.max(fillPrice * 0.93, Math.min(fillPrice * 0.965, fillPrice - 1.5 * atr));
        const risk = Math.max(fillPrice * 0.035, fillPrice - initStop);
        pos = {
          entryIdx: fillIdx,
          entryPrice: fillPrice,
          stopPrice: initStop,
          target1: fillPrice + 2 * risk,
          peakHigh: fillBar.high,
          partialTaken: false,
          partialRet: 0,
          type: isBreakout ? "돌파" : isPocket ? "포켓피벗" : "눌림목"
        };
        if (useNextOpen) i = fillIdx; // 익일 체결 봉은 보유 시작일로 처리
      }
    }

    const total = trades.length;
    const wins = trades.filter((t) => t.returnPct > 0).length;
    const avgRet = total ? Math.round((trades.reduce((s, t) => s + t.returnPct, 0) / total) * 10) / 10 : 0;
    let eq = 1.0, peakEq = 1.0, maxDd = 0;
    let grossWin = 0, grossLoss = 0;
    const byStrategy = {};
    for (const t of trades) {
      eq *= (1 + t.returnPct / 100);
      if (eq > peakEq) peakEq = eq;
      const dd = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      if (t.returnPct > 0) grossWin += t.returnPct;
      else grossLoss += Math.abs(t.returnPct);

      if (!byStrategy[t.type]) byStrategy[t.type] = { count: 0, wins: 0, sumRet: 0 };
      byStrategy[t.type].count++;
      if (t.returnPct > 0) byStrategy[t.type].wins++;
      byStrategy[t.type].sumRet += t.returnPct;
    }
    for (const k of Object.keys(byStrategy)) {
      const s = byStrategy[k];
      s.winRate = Math.round((s.wins / s.count) * 100);
      s.avgRet = Math.round((s.sumRet / s.count) * 10) / 10;
    }
    const cumRet = Math.round((eq - 1) * 1000) / 10;
    const pf = grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : (grossWin > 0 ? 9.99 : 0);

    return {
      mode, feePct, entryTiming,
      trades,
      totalTrades: total,
      wins,
      winRate: total ? Math.round((wins / total) * 100) : 0,
      avgReturnPct: avgRet,
      cumReturnPct: cumRet,
      profitFactor: pf,
      mddPct: Math.round(maxDd * 10) / 10,
      marketBlockedCount,
      byStrategy
    };
  }

  /**
   * 당일 1분봉 기반 실시간 추정 체결강도(%) 및 장중 고저 위치 계산
   */
  async function fetchTradeStrength(code) {
    try {
      const bars = await fetchMinuteBars(code, 1);
      if (!bars || !bars.length) return null;
      const lastDay = bars[bars.length - 1].date.slice(0, 5);
      let upVol = 0, dnVol = 0, hi = -Infinity, lo = Infinity, cur = 0, pvSum = 0, vSum = 0;
      for (let i = 0; i < bars.length; i++) {
        const b = bars[i];
        if (b.date.slice(0, 5) !== lastDay) continue;
        if (b.high > hi) hi = b.high;
        if (b.low < lo) lo = b.low;
        cur = b.close;
        const v = b.volume || 0;
        if (v > 0) {
          pvSum += ((b.high + b.low + b.close) / 3) * v;
          vSum += v;
        }
        const prevC = i > 0 ? bars[i - 1].close : b.open;
        if (b.close > b.open || (b.close === b.open && b.close >= prevC)) upVol += v;
        else dnVol += v;
      }
      if (upVol + dnVol <= 0) return null;
      const strength = dnVol > 0 ? Math.min(500, Math.round((upVol / dnVol) * 1000) / 10) : 200;
      const posPct = hi > lo ? Math.round(((cur - lo) / (hi - lo)) * 100) : 50;
      const vwap = vSum > 0 ? roundKrxPrice(pvSum / vSum) : roundKrxPrice(cur);
      const vwapGapPct = vwap > 0 ? Math.round(((cur / vwap) - 1) * 1000) / 10 : 0;
      const aboveVwap = cur >= vwap * 0.998;
      return { strength, upVol, dnVol, posPct, vwap, vwapGapPct, aboveVwap };
    } catch (_) {
      return null;
    }
  }

  /**
   * 네이버 핵심 4대 API 연결 상태 자가 진단 (응답속도 ms + 정상 여부)
   */
  async function runApiDiagnostics() {
    const checks = [
      ["지수 일봉 (fchart)", "https://fchart.stock.naver.com/siseJson.naver?symbol=KOSPI&requestType=1&startTime=20261201&endTime=20261231&timeframe=day"],
      ["종목 기본 · NXT (/basic)", "https://m.stock.naver.com/api/stock/005930/basic"],
      ["실시간 폴백 (polling)", "https://polling.finance.naver.com/api/realtime?query=SERVICE_ITEM:005930"],
      ["수급 · 뉴스 API", "https://m.stock.naver.com/api/stock/005930/trend?pageSize=2&page=1"]
    ];
    return Promise.all(checks.map(async ([name, url]) => {
      const t0 = Date.now();
      try {
        const txt = await nativeHttpGet(url);
        return { name, ok: !!(txt && txt.length > 10), ms: Date.now() - t0 };
      } catch (e) {
        return { name, ok: false, ms: Date.now() - t0, err: e.message };
      }
    }));
  }

  /**
   * 멀티종목 포트폴리오 1년 백테스트 (최대 N종목 동시보유 · 균등배분 · 거래비용 + 지수 필터 + 벤치마크 비교 + 전/후반기 검증)
   */
  function runPortfolioBacktest(stockList, opts = {}) {
    const maxSlots = opts.maxSlots || 5;
    const mode = opts.mode || "TRAIL";
    const feePct = opts.feePct !== undefined ? Number(opts.feePct) : 0.45;
    const entryTiming = opts.entryTiming || "NEXT_OPEN";
    const useMarketFilter = opts.useMarketFilter !== false;
    const mktMaps = opts.marketFilterMaps || null;
    const benchRows = Array.isArray(opts.benchmarkRows) ? opts.benchmarkRows : null;

    const validStocks = (stockList || []).filter((s) => s && s.rows && s.rows.length >= 70 && s.ind);
    const allCandidates = [];
    let totalBlocked = 0;
    for (const st of validStocks) {
      const mktKey = st.meta && st.meta.market === "KOSDAQ" ? "KOSDAQ" : "KOSPI";
      const mktMap = mktMaps ? (mktMaps[mktKey] || mktMaps.KOSPI || null) : null;
      const bt = runSwingBacktest(st.rows, st.ind, { mode, feePct, entryTiming, useMarketFilter, marketFilterMap: mktMap });
      totalBlocked += bt.marketBlockedCount || 0;
      for (const t of bt.trades) {
        allCandidates.push({
          code: st.meta.code,
          name: st.meta.name,
          score: st.totalScore || 50,
          entryDate: t.entryDate,
          exitDate: t.exitDate,
          returnPct: t.returnPct,
          type: t.type,
          reason: t.reason
        });
      }
    }

    // 진입일 기준 시간순 정렬 (같은 날은 종합점수 높은 종목 우선)
    allCandidates.sort((a, b) => a.entryDate.localeCompare(b.entryDate) || (b.score - a.score));

    const active = []; // 현재 보유 중인 슬롯들
    const executed = [];
    for (const cand of allCandidates) {
      for (let k = active.length - 1; k >= 0; k--) {
        if (active[k].exitDate <= cand.entryDate) active.splice(k, 1);
      }
      if (active.length >= maxSlots) continue;
      if (active.some((a) => a.code === cand.code)) continue;
      active.push(cand);
      executed.push(cand);
    }

    // 벤치마크(KOSPI) 날짜 -> 종가 맵
    const benchPriceByDate = new Map();
    if (benchRows) {
      for (const br of benchRows) benchPriceByDate.set(br.date, br.close);
    }
    const getBenchClose = (dStr) => {
      if (!benchRows || !benchRows.length) return null;
      if (benchPriceByDate.has(dStr)) return benchPriceByDate.get(dStr);
      let lastC = benchRows[0].close;
      for (const br of benchRows) {
        if (br.date <= dStr) lastC = br.close;
        else break;
      }
      return lastC;
    };

    // 청산일 순 계좌 수익곡선 & 벤치마크 곡선 & 전/후반기(Walk-Forward) 분리
    const byExit = [...executed].sort((a, b) => a.exitDate.localeCompare(b.exitDate));
    const startDate = byExit.length ? byExit[0].entryDate : "";
    const endDate = byExit.length ? byExit[byExit.length - 1].exitDate : "";
    const benchStart = startDate ? getBenchClose(startDate) : null;
    const benchEnd = endDate ? getBenchClose(endDate) : null;

    let eq = 1.0, peakEq = 1.0, maxDd = 0;
    let grossWin = 0, grossLoss = 0;
    const slotRets = [];
    const byStock = new Map();
    const equityCurve = startDate ? [{ date: startDate, eqPct: 0, benchPct: 0 }] : [];

    for (const t of byExit) {
      const contrib = (t.returnPct / 100) / maxSlots;
      slotRets.push(contrib);
      eq *= (1 + contrib);
      if (eq > peakEq) peakEq = eq;
      const dd = peakEq > 0 ? ((peakEq - eq) / peakEq) * 100 : 0;
      if (dd > maxDd) maxDd = dd;
      if (t.returnPct > 0) grossWin += t.returnPct;
      else grossLoss += Math.abs(t.returnPct);

      const bCur = getBenchClose(t.exitDate);
      const bPct = (benchStart && bCur) ? Math.round(((bCur / benchStart) - 1) * 1000) / 10 : 0;
      equityCurve.push({
        date: t.exitDate,
        eqPct: Math.round((eq - 1) * 1000) / 10,
        benchPct: bPct
      });

      const prev = byStock.get(t.code) || { code: t.code, name: t.name, count: 0, sumRet: 0 };
      prev.count++;
      prev.sumRet += t.returnPct;
      byStock.set(t.code, prev);
    }

    // 전/후반기 분리 (Walk-Forward Split)
    const midIdx = Math.floor(byExit.length / 2);
    const calcHalf = (arr) => {
      if (!arr.length) return { count: 0, winRate: 0, cumRet: 0 };
      let heq = 1.0, hw = 0;
      for (const t of arr) {
        if (t.returnPct > 0) hw++;
        heq *= (1 + (t.returnPct / 100) / maxSlots);
      }
      return {
        count: arr.length,
        winRate: Math.round((hw / arr.length) * 100),
        cumRet: Math.round((heq - 1) * 1000) / 10
      };
    };
    const halfSplit = {
      h1: calcHalf(byExit.slice(0, midIdx)),
      h2: calcHalf(byExit.slice(midIdx))
    };

    const total = executed.length;
    const wins = executed.filter((t) => t.returnPct > 0).length;
    const avgRet = total ? Math.round((executed.reduce((s, t) => s + t.returnPct, 0) / total) * 10) / 10 : 0;
    const cumRet = Math.round((eq - 1) * 1000) / 10;
    const benchmarkReturnPct = (benchStart && benchEnd) ? Math.round(((benchEnd / benchStart) - 1) * 1000) / 10 : null;
    const alphaPct = benchmarkReturnPct !== null ? Math.round((cumRet - benchmarkReturnPct) * 10) / 10 : null;
    const pf = grossLoss > 0 ? Math.round((grossWin / grossLoss) * 100) / 100 : (grossWin > 0 ? 9.99 : 0);

    let sharpe = 0;
    if (slotRets.length >= 5) {
      const mean = slotRets.reduce((s, v) => s + v, 0) / slotRets.length;
      const variance = slotRets.reduce((s, v) => s + (v - mean) ** 2, 0) / slotRets.length;
      const sd = Math.sqrt(variance);
      if (sd > 0) sharpe = Math.round(((mean * Math.sqrt(slotRets.length) - 0.03) / (sd * Math.sqrt(slotRets.length))) * 100) / 100;
    }

    const topContributors = [...byStock.values()]
      .sort((a, b) => b.sumRet - a.sumRet)
      .slice(0, 5)
      .map((x) => ({ ...x, sumRet: Math.round(x.sumRet * 10) / 10 }));

    return {
      stockCount: validStocks.length,
      maxSlots, mode, feePct, entryTiming,
      totalTrades: total,
      wins,
      winRate: total ? Math.round((wins / total) * 100) : 0,
      avgReturnPct: avgRet,
      cumReturnPct: cumRet,
      benchmarkReturnPct,
      alphaPct,
      equityCurve,
      halfSplit,
      profitFactor: pf,
      mddPct: Math.round(maxDd * 10) / 10,
      sharpe,
      marketBlockedCount: totalBlocked,
      topContributors,
      recentTrades: byExit.slice(-6).reverse()
    };
  }

  async function fetchConsensusAndResearch(code, meta = null) {
    const now = Date.now();
    const cached = _consensusCache.get(code);
    if (cached && now - cached.ts < CACHE_TTL_MS) return cached.info;

    const info = {
      code, targetPrice: 0, rawCommonTarget: 0, isPrefAdjusted: false,
      commonName: "", commonClose: 0, prefDiscountPct: 0,
      recommMean: 0, recommLabel: "의견 없음",
      createDate: "", researches: []
    };
    try {
      const d = JSON.parse(await nativeHttpGet(`https://m.stock.naver.com/api/stock/${encodeURIComponent(code)}/integration`));
      const c = d.consensusInfo || {};
      const rawTp = parseNum(c.priceTargetMean);
      const rm = parseNum(c.recommMean);
      const stockName = (meta && meta.name) || d.stockName || "";
      const curClose = (meta && meta.closePrice) || 0;

      info.rawCommonTarget = rawTp > 0 ? Math.round(rawTp) : 0;
      info.targetPrice = info.rawCommonTarget;
      info.recommMean = rm > 0 ? Math.round(rm * 100) / 100 : 0;
      info.createDate = c.createDate || "";
      if (rm >= 4.2) info.recommLabel = "강력매수";
      else if (rm >= 3.8) info.recommLabel = "매수";
      else if (rm >= 3.2) info.recommLabel = "매수우위/중립";
      else if (rm > 0) info.recommLabel = "중립/주의";

      // 우선주 판별: 네이버 API가 보통주 목표가를 그대로 반환하므로 본주 대비 현재 괴리율로 정밀 환산!
      if (rawTp > 0 && isPreferredStock(code, stockName)) {
        const commonCode = code.slice(0, 5) + "0";
        const [commonMeta, prefBasic] = await Promise.all([
          fetchBasicMeta(commonCode),
          curClose > 0 ? Promise.resolve({ closePrice: curClose }) : fetchBasicMeta(code)
        ]);
        const prefP = (prefBasic && prefBasic.closePrice) || curClose;
        const commP = commonMeta && commonMeta.closePrice ? commonMeta.closePrice : 0;
        if (commP > 0 && prefP > 0) {
          const ratio = prefP / commP;
          info.targetPrice = roundKrxPrice(rawTp * ratio);
          info.isPrefAdjusted = true;
          info.commonName = commonMeta.name || (stockName.replace(/우[0-9A-Z]?(\(전환\))?$/, ""));
          info.commonClose = Math.round(commP);
          info.prefDiscountPct = Math.round((ratio - 1) * 1000) / 10; // 예: -63.8%
        }
      }

      const list = Array.isArray(d.researches) ? d.researches.slice(0, 4) : [];
      info.researches = list.map((r) => {
        const wd = String(r.wdt || "");
        const dStr = wd.length === 8 ? `${wd.slice(0, 4)}.${wd.slice(4, 6)}.${wd.slice(6, 8)}` : wd;
        return {
          firm: r.bnm || "증권사",
          title: r.tit || "",
          date: dStr,
          url: `https://m.stock.naver.com/domestic/stock/${code}/research`
        };
      }).filter((x) => x.title);

      _consensusCache.set(code, { ts: now, info });
      return info;
    } catch (_) {
      return info;
    }
  }

  // ==================================================================
  // [SECTION 8] 보유종목 어드바이저(물타기/불타기 5대 심사) · 퀀트 시계열 예측 엔진
  // ==================================================================
  /**
   * 보유 종목 전용: 물타기(-)/불타기(+) 단일 동적 진단 + 전망·주가예상 + 확실한 근거 기반 행동 지침
   */
  function buildHoldingAdvisor(analysis, holding, consensus) {
    const m = analysis.meta;
    const rows = analysis.rows || [];
    const ind = analysis.ind || {};
    const n = rows.length;
    const i = Math.max(0, n - 1);
    const cur = m.closePrice || (n ? rows[i].close : holding.buyPrice);
    const buyP = holding.buyPrice || cur;
    const qty = holding.qty || 1;
    const retPct = buyP > 0 ? Math.round(((cur / buyP) - 1) * 10000) / 100 : 0;
    const pnl = Math.round((cur - buyP) * qty);
    const isProfit = retPct >= 0;

    const ma5 = ind.ma5 && ind.ma5[i] ? ind.ma5[i] : cur;
    const ma20 = ind.ma20 && ind.ma20[i] ? ind.ma20[i] : cur;
    const ma60 = ind.ma60 && ind.ma60[i] ? ind.ma60[i] : cur;
    const ma150 = ind.ma150 && ind.ma150[i] ? ind.ma150[i] : ma60;
    const atr = ind.atr14 && ind.atr14[i] ? ind.atr14[i] : cur * 0.03;
    const bbUp = ind.bbUpper && ind.bbUpper[i] ? ind.bbUpper[i] : cur * 1.08;
    const cloudTop = ind.cloudTop && ind.cloudTop[i] ? ind.cloudTop[i] : ma60;
    const cloudBot = ind.spanA && ind.spanB && ind.spanA[i] != null && ind.spanB[i] != null
      ? Math.min(ind.spanA[i], ind.spanB[i]) : ma60 * 0.96;
    const disp20 = ma20 > 0 ? Math.round(((cur / ma20) - 1) * 1000) / 10 : 0;

    let hi20 = cur, lo20 = cur, hi60 = cur;
    for (let k = Math.max(0, n - 20); k < n; k++) {
      if (rows[k].high > hi20) hi20 = rows[k].high;
      if (rows[k].low < lo20) lo20 = rows[k].low;
    }
    for (let k = Math.max(0, n - 60); k < n; k++) if (rows[k].high > hi60) hi60 = rows[k].high;
    const high52 = ind.high52w && ind.high52w[i] ? ind.high52w[i] : hi60;

    const sup = analysis.supply;
    const f5 = sup ? sup.foreign5dEok : 0;
    const o5 = sup ? sup.organ5dEok : 0;
    const instFlow = f5 + o5;
    const fnd = analysis.fundamental;
    const rsi = analysis.rsi14;
    const rs = analysis.rsRating;
    const stage = analysis.stage;

    // ----------------------------------------------------------------
    // 1) 물타기(- 손실) / 불타기(+ 수익) 5대 정밀 기준 심사 (종목별 맞춤 이유·기준)
    // ----------------------------------------------------------------
    const mode = isProfit ? "FIRE" : "WATER";
    let verdict = "CAUTION"; // "OK" | "CAUTION" | "BLOCK"
    let verdictTitle = "";
    let verdictSummary = "";
    let recAddRatio = 0; // 기존 수량 대비 권장 추가 비율 (%)
    const modeEvidence = [];
    const criteriaChecks = []; // [{ label, ok, detail }]
    const pa = analysis.priceAction || {};
    const dcr = analysis.dcr ?? 0.5;
    const hasBearCandle = (pa.candles || []).some((c) => c.bias === "BEAR");
    const lastIsBull = n ? rows[i].close > rows[i].open : false;
    const instMcap = analysis.instMcapPct;

    if (mode === "WATER") {
      // 손실 구간: 물타기 5대 정밀 기준 심사
      const hitStop = cur <= holding.stopLoss;
      const deepLoss = retPct <= -10;
      const nearMa20 = ma20 > 0 && cur >= ma20 * 0.96 && cur <= ma20 * 1.03;
      const nearMa60 = ma60 > 0 && cur >= ma60 * 0.96 && cur <= ma60 * 1.04;
      const nearSup = pa.support1 > 0 && cur >= pa.support1 * 0.97 && cur <= pa.support1 * 1.03;
      const hasSupport = nearMa20 || nearMa60 || nearSup || analysis.aboveCloud;
      const strongInstSell = (f5 < -15 && o5 < -15) || (instMcap !== null && instMcap <= -0.35);
      const isMineRisk = analysis.isMineFree === false || (fnd && fnd.isProfitable === false);
      const noPanicBar = dcr >= 0.42 && !hasBearCandle;

      const c1 = !hitStop && !deepLoss;
      const c2 = stage === 2 || (stage === 1 && cur >= ma20 * 0.97);
      const c3 = hasSupport && noPanicBar;
      const c4 = !strongInstSell;
      const c5 = !isMineRisk;

      criteriaChecks.push(
        { label: "손절선·손실폭 방어", ok: c1, detail: hitStop ? `손절가(${Math.round(holding.stopLoss).toLocaleString()}원) 이탈` : deepLoss ? `손실 ${retPct.toFixed(1)}% (-10% 한계 초과)` : `손실 ${retPct.toFixed(1)}% (손절가 여유)` },
        { label: "중장기 추세 유지", ok: c2, detail: stage === 4 ? `4단계 하락추세(150일선 하회)` : `${analysis.stageLabel}` },
        { label: "핵심 지지선·반등형", ok: c3, detail: hasSupport ? (noPanicBar ? `${nearMa20 ? "20일선" : nearSup ? "핵심지지선" : nearMa60 ? "60일선" : "구름대"} 지지 유지` : "지지권이나 음봉/매도 출회중") : `지지선 이탈 (20일선 이격 ${disp20}%)` },
        { label: "외인·기관 수급 방어", ok: c4, detail: strongInstSell ? `동반 매도 이탈 (5일 ${instFlow.toFixed(0)}억)` : (sup && sup.dates.length ? sup.summaryText : "수급 특이 이탈 없음") },
        { label: "재무 건전성 확보", ok: c5, detail: isMineRisk ? `${(analysis.mineRisks && analysis.mineRisks.length ? analysis.mineRisks.join(", ") : "최근 분기 적자")}` : "흑자·재무 양호" }
      );
      const passCnt = criteriaChecks.filter((x) => x.ok).length;

      modeEvidence.push(`현재 손실 ${retPct.toFixed(2)}% (평균단가 ${Math.round(buyP).toLocaleString()}원 → 현재가 ${Math.round(cur).toLocaleString()}원)`);
      if (sup && sup.dates.length) modeEvidence.push(`5일 수급: 외인 ${f5 >= 0 ? "+" : ""}${f5.toFixed(1)}억 / 기관 ${o5 >= 0 ? "+" : ""}${o5.toFixed(1)}억`);

      if (hitStop || deepLoss) {
        verdict = "BLOCK";
        verdictTitle = "추가 매수 제한 (손절선 이탈 · 손실 한도 초과)";
        recAddRatio = 0;
        verdictSummary = `${hitStop ? `설정 손절가(${Math.round(holding.stopLoss).toLocaleString()}원)를 이미 이탈` : `손실폭(${retPct.toFixed(1)}%)이 허용 한도(-10%)를 초과`}했습니다. 하락 구간에서의 비중 확대는 리스크를 가중시키므로 추가 매수를 중단하고, 손절 원칙 준수 또는 20일선(${Math.round(ma20).toLocaleString()}원) 회복 전까지 관망하세요.`;
      } else if (stage === 4) {
        verdict = "BLOCK";
        verdictTitle = "추가 매수 제한 (4단계 역배열 하락 추세)";
        recAddRatio = 0;
        verdictSummary = `장기 기준선인 150일선(${Math.round(ma150).toLocaleString()}원) 아래 4단계 하락 국면입니다. 역배열 구간에서 평단 조정을 시도하면 장기 자금 고착 위험이 크므로 기술적 반등 시 비중 축소가 유리합니다.`;
      } else if (isMineRisk) {
        verdict = "BLOCK";
        verdictTitle = "추가 매수 제한 (재무 리스크 · 적자/고부채 유의)";
        recAddRatio = 0;
        verdictSummary = `${criteriaChecks[4].detail} 상태입니다. 재무 건전성이 취약한 종목은 하락 시 유상증자·CB 발행 등 희석 리스크가 높으므로 추가 투입을 제한하고 리스크 관리에 집중하세요.`;
      } else if (strongInstSell && !analysis.aboveCloud) {
        verdict = "BLOCK";
        verdictTitle = "추가 매수 제한 (외인·기관 동반 순매도 이탈)";
        recAddRatio = 0;
        verdictSummary = `최근 5일간 외인·기관이 ${Math.round(instFlow).toLocaleString()}억 원 규모로 동반 순매도 중이며 일목 구름대 하단입니다. 메이저 수급 이탈 구간에서는 추가 매수를 보류하고 순매수 전환을 확인하세요.`;
      } else if (passCnt >= 4 && c1 && c2 && c3 && rsi <= 56) {
        verdict = "OK";
        verdictTitle = `조건부 1회 분할 비중확대 가능 (5대 기준 ${passCnt}/5 충족)`;
        recAddRatio = 35;
        const supNm = nearMa20 ? `20일선(${Math.round(ma20).toLocaleString()}원)` : nearSup ? `핵심 지지선(${pa.support1.toLocaleString()}원)` : nearMa60 ? `60일선(${Math.round(ma60).toLocaleString()}원)` : "일목 구름대";
        verdictSummary = `2단계 상승 구조·재무 건전성·${supNm} 지지가 모두 확인되었습니다(RSI ${rsi}). ${supNm} 종가 이탈 시 일괄 청산을 전제로 기존 수량의 30~40% 이내 1회 분할 매수만 검토하세요.`;
      } else {
        verdict = "CAUTION";
        const failedNames = criteriaChecks.filter((x) => !x.ok).map((x) => x.label).join(", ");
        verdictTitle = `추가 매수 보류 (${failedNames || "반등 양봉"} 미확인)`;
        recAddRatio = 0;
        verdictSummary = `평단 조정 5대 심사 기준 중 [${failedNames || "양봉 반등"}]이 아직 충족되지 않았습니다. 성급한 추가 매수보다 20일선(${Math.round(ma20).toLocaleString()}원) 위로 거래량 동반 양봉 안착을 먼저 확인하세요.`;
      }
    } else {
      // 수익 구간: 피라미딩(비중 확대) 5대 정밀 기준 심사
      const overheated = rsi >= 74 || disp20 >= 15;
      const reachedT1 = cur >= holding.target1;
      const nearResistWall = pa.resist1 > cur && ((pa.resist1 / cur) - 1) * 100 <= 3.5;
      const weakUpperWick = (dcr < 0.45 && disp20 > 4) || hasBearCandle;
      const instSelling = (f5 < -15 && o5 < -15) || (instMcap !== null && instMcap <= -0.3);
      const hasCushion = retPct >= 2.5 && stage === 2 && rs >= 65;
      const healthySetup = analysis.isBreakout || analysis.isVcp || analysis.isPocketPivot || analysis.isIgnitionBar || analysis.isPullback || (cur >= ma5 * 0.985 && ma5 > ma20 && lastIsBull);

      const c1 = !overheated;
      const c2 = !reachedT1 && !nearResistWall;
      const c3 = !weakUpperWick;
      const c4 = hasCushion && healthySetup;
      const c5 = !instSelling;

      criteriaChecks.push(
        { label: "단기 과열 없음", ok: c1, detail: overheated ? `과열 주의 (RSI ${rsi} · 20일 이격 +${disp20}%)` : `적정 구간 (RSI ${rsi} · 이격 +${disp20}%)` },
        { label: "목표가·저항 여유", ok: c2, detail: reachedT1 ? `1차 목표(${Math.round(holding.target1).toLocaleString()}원) 도달` : nearResistWall ? `상단 핵심 저항(${pa.resist1.toLocaleString()}원) 근접` : `상단 저항까지 여유 확보` },
        { label: "캔들·종가강도 건전", ok: c3, detail: weakUpperWick ? `고점 윗꼬리/약세캔들 출회 (종가강도 ${Math.round(dcr * 100)}%)` : `종가강도 ${Math.round(dcr * 100)}% 양호` },
        { label: "수익 쿠션·돌파/지지", ok: c4, detail: !hasCushion ? `수익 +${retPct.toFixed(1)}% (쿠션 +2.5%·2단계·RS65+ 필요)` : (healthySetup ? `2단계·RS ${rs} + 돌파/지지 타점` : `추가 돌파·5일선 지지 대기`) },
        { label: "메이저 수급 유지", ok: c5, detail: instSelling ? `외인·기관 차익 매도 이탈 (${instFlow.toFixed(0)}억)` : (sup && sup.dates.length ? sup.summaryText : "수급 이탈 없음") }
      );
      const passCnt = criteriaChecks.filter((x) => x.ok).length;

      modeEvidence.push(`현재 수익 +${retPct.toFixed(2)}% (평가손익 +${pnl.toLocaleString()}원 · 평균단가 ${Math.round(buyP).toLocaleString()}원)`);
      if (sup && sup.dates.length) modeEvidence.push(`5일 수급: 외인 ${f5 >= 0 ? "+" : ""}${f5.toFixed(1)}억 / 기관 ${o5 >= 0 ? "+" : ""}${o5.toFixed(1)}억`);

      if (reachedT1 || overheated) {
        verdict = "BLOCK";
        verdictTitle = "비중 확대 제한 · 분할 차익실현 우선 (과열/목표 도달)";
        recAddRatio = 0;
        verdictSummary = `${reachedT1 ? `1차 목표가(${Math.round(holding.target1).toLocaleString()}원)에 도달` : `RSI ${rsi} / 20일선 이격 +${disp20}% 단기 과열 구간`}입니다. 고점 비중 확대는 평균단가를 급격히 높여 변동성에 취약해지므로, 30~50% 분할 익절 후 잔여 물량만 트레일링하세요.`;
      } else if (nearResistWall || weakUpperWick) {
        verdict = "BLOCK";
        verdictTitle = "비중 확대 제한 (상단 저항 매물대 · 윗꼬리 출회)";
        recAddRatio = 0;
        verdictSummary = `${nearResistWall ? `상단 핵심 저항선(${pa.resist1.toLocaleString()}원)이 3.5% 이내에 위치` : `고점 부근 윗꼬리(종가강도 ${Math.round(dcr * 100)}%) 매물이 출회`}하고 있습니다. 거래량을 동반한 종가 돌파·안착 확인 전까지 추가 진입을 보류하세요.`;
      } else if (instSelling) {
        verdict = "BLOCK";
        verdictTitle = "비중 확대 제한 (외인·기관 차익실현 순매도)";
        recAddRatio = 0;
        verdictSummary = `포지션은 수익권(+${retPct.toFixed(1)}%)이나 최근 5일간 외인·기관이 ${Math.round(instFlow).toLocaleString()}억 원 순매도로 차익을 실현 중입니다. 추가 매수 대신 손절선을 평균단가(${Math.round(buyP).toLocaleString()}원) 위로 상향해 수익을 방어하세요.`;
      } else if (passCnt >= 4 && c1 && c2 && c4) {
        verdict = "OK";
        verdictTitle = `추세 피라미딩(비중 확대) 적합 (5대 기준 ${passCnt}/5 충족)`;
        recAddRatio = 40;
        verdictSummary = `수익 쿠션(+${retPct.toFixed(1)}%) + 비과열(RSI ${rsi}) + 2단계 주도력(RS ${rs})이 모두 검증되었습니다. 기존 수량의 30~50% 이내로 분할 편입하되, 체결 직후 조정된 새 평균단가를 본절 방어선으로 상향하세요.`;
      } else {
        verdict = "CAUTION";
        const failedNames = criteriaChecks.filter((x) => !x.ok).map((x) => x.label).join(", ");
        verdictTitle = `피라미딩 대기 (${failedNames || "추가 돌파"} 확인 필요)`;
        recAddRatio = 25;
        verdictSummary = `수익권(+${retPct.toFixed(1)}%)이나 [${failedNames || "명확한 돌파/지지"}] 요건이 미충족되었습니다. 직전 20일 고점(${Math.round(hi20).toLocaleString()}원) 돌파 또는 5일선(${Math.round(ma5).toLocaleString()}원) 지지 확인 후 소규모(25~30%) 비중 확대를 검토하세요.`;
      }
    }

    // ----------------------------------------------------------------
    // 2) 전망 및 주가 예상 시나리오 (확실한 데이터·컨센서스 근거)
    // ----------------------------------------------------------------
    let outlookPts = 0;
    const outlookReasons = [];

    // 추세 근거
    if (stage === 2 && analysis.minerviniPassed >= 6) {
      outlookPts += 2;
      outlookReasons.push(`• [추세 우위] 와인스타인 2단계 상승기 + 미너비니 ${analysis.minerviniPassed}/8 충족 + RS ${rs}`);
    } else if (stage === 4) {
      outlookPts -= 2;
      outlookReasons.push(`• [추세 약세] 150일선(${Math.round(ma150).toLocaleString()}원) 하회 4단계 하락 추세`);
    } else {
      outlookReasons.push(`• [추세 중립] ${analysis.stageLabel} · RS ${rs} · 20일선(${Math.round(ma20).toLocaleString()}원) 이격 ${disp20}%`);
    }

    // 수급 근거
    if (sup && sup.dates.length) {
      if (sup.doubleBuyToday || sup.doubleBuyDays5d >= 2 || instFlow > 30) {
        outlookPts += 2;
        outlookReasons.push(`• [수급 우호] 최근 5일 외인(${f5 >= 0 ? "+" : ""}${f5.toFixed(0)}억)·기관(${o5 >= 0 ? "+" : ""}${o5.toFixed(0)}억) 매수 우위 (${sup.summaryText})`);
      } else if (f5 < -20 && o5 < -20) {
        outlookPts -= 2;
        outlookReasons.push(`• [수급 부담] 최근 5일 외인(${f5.toFixed(0)}억)·기관(${o5.toFixed(0)}억) 동반 순매도`);
      } else {
        outlookReasons.push(`• [수급 중립] 5일 외인 ${f5 >= 0 ? "+" : ""}${f5.toFixed(0)}억 / 기관 ${o5 >= 0 ? "+" : ""}${o5.toFixed(0)}억`);
      }
    }

    // 실적 근거
    if (fnd && fnd.latestQuarter) {
      if (fnd.isProfitable && fnd.opIncomeYoy !== null && fnd.opIncomeYoy >= 20) {
        outlookPts += 2;
        outlookReasons.push(`• [실적 성장] ${fnd.summaryText} — 분기 이익 고성장 요건 충족`);
      } else if (fnd.isProfitable === false) {
        outlookPts -= 2;
        outlookReasons.push(`• [실적 유의] ${fnd.summaryText} — 영업적자 리스크 점검 필요`);
      } else {
        outlookReasons.push(`• [실적 양호] ${fnd.summaryText}`);
      }
    }

    // 증권사 컨센서스 근거
    let upsidePct = null;
    if (consensus && consensus.targetPrice > 0) {
      upsidePct = Math.round(((consensus.targetPrice / cur) - 1) * 1000) / 10;
      if (upsidePct >= 15 && consensus.recommMean >= 3.8) outlookPts += 1;
      else if (upsidePct < 0) outlookPts -= 1;
      if (consensus.isPrefAdjusted) {
        outlookReasons.push(
          `• [우선주 환산 목표가] ${consensus.targetPrice.toLocaleString()}원 (괴리 반영 여력 ${upsidePct >= 0 ? "+" : ""}${upsidePct}%) · 본주 ${consensus.commonName} 목표가(${consensus.rawCommonTarget.toLocaleString()}원) 기준`
        );
      } else {
        outlookReasons.push(
          `• [애널리스트 컨센서스] 평균 목표가 ${consensus.targetPrice.toLocaleString()}원 (상승여력 ${upsidePct >= 0 ? "+" : ""}${upsidePct}%) · 투자의견 ${consensus.recommMean}/5.0 (${consensus.recommLabel})`
        );
      }
    } else {
      outlookReasons.push(`• [컨센서스] 증권사 목표주가 커버리지 미존재 (기술적·수급 팩터 중심 대응)`);
    }

    let outlookLabel = "중립 (박스권 · 선별 대응)", outlookTone = "YELLOW";
    if (outlookPts >= 3) { outlookLabel = "긍정적 (상승 추세 우위)"; outlookTone = "GREEN"; }
    else if (outlookPts <= -2) { outlookLabel = "주의 (하방 리스크 우위)"; outlookTone = "RED"; }

    // 주가 예상 시나리오 (명확한 산출 근거 표기)
    const techBullRaw = Math.max(hi20 + 1.5 * atr, bbUp * 1.03, cur * 1.08);
    const bullPrice = roundKrxPrice(Math.min(Math.max(techBullRaw, high52), cur * 1.30));
    const bullPct = Math.round(((bullPrice / cur) - 1) * 1000) / 10;

    const baseSupport = roundKrxPrice(Math.min(cur * 0.985, Math.max(cur * 0.90, Math.min(ma20, cloudTop))));
    const baseResist = roundKrxPrice(Math.max(cur * 1.03, hi20, bbUp));

    const bearRaw = Math.min(ma60, cloudBot, cur - 2.0 * atr);
    const bearPrice = roundKrxPrice(Math.max(cur * 0.80, Math.min(cur * 0.93, bearRaw)));
    const bearPct = Math.round(((bearPrice / cur) - 1) * 1000) / 10;

    // ----------------------------------------------------------------
    // 3) - / + 상태별 구체적 행동 지침 (Step-by-step Action Plan)
    // ----------------------------------------------------------------
    const actions = [];
    if (!isProfit) {
      // 손실 구간 행동 지침
      if (cur <= holding.stopLoss) {
        actions.push(`1. [즉시 리스크 제어] 현재가(${Math.round(cur).toLocaleString()}원)가 설정 손절선(${Math.round(holding.stopLoss).toLocaleString()}원)을 하회했습니다. 손실 확대를 차단하기 위해 원칙 청산 또는 최소 50% 이상 비중 축소를 실행하세요.`);
        actions.push(`2. [추가 매수 금지] 20일선(${Math.round(ma20).toLocaleString()}원) 및 손절선을 회복하기 전까지 평단 조정 목적의 추가 매수를 제한하세요.`);
        actions.push(`3. [재진입 기준] 향후 20일선(${Math.round(ma20).toLocaleString()}원) 상단으로 거래량 1.5배 이상 동반 안착이 확인될 때 재진입을 검토하세요.`);
      } else if (retPct <= -5) {
        actions.push(`1. [손절선 방어 대기] 현재 ${retPct.toFixed(2)}% 평가손실로 손절선(${Math.round(holding.stopLoss).toLocaleString()}원)에 근접해 있습니다. 종가 기준 이탈 시 기계적으로 대응할 수 있도록 주문 기준을 점검하세요.`);
        actions.push(`2. [비중 조정 판단] ${verdict === "OK" ? `2단계 상승 구조가 유지되고 있으므로 시뮬레이터로 30~50% 분할 편입 시 조정 평단가를 확인한 뒤, 양봉 지지 확인 시에만 1회 실행하세요.` : `현 구간에서는 추가 매수를 보류하고 기술적 반등 시 평균단가(${Math.round(buyP).toLocaleString()}원) 부근 비중 축소를 우선 검토하세요.`}`);
        actions.push(`3. [펀더멘털 점검] 5일 수급(${sup ? sup.summaryText : "확인필요"}) 및 공시/뉴스상 희석 이슈(유상증자·어닝쇼크) 유무를 반드시 확인하세요.`);
      } else {
        actions.push(`1. [정상 변동성 범위] ${retPct.toFixed(2)}% 평가손실은 일평균 변동폭(ADR ${analysis.adr20}%) 내의 통상적 조정입니다. 성급한 매도보다 설정 손절선(${Math.round(holding.stopLoss).toLocaleString()}원) 준수에 집중하세요.`);
        actions.push(`2. [지지선 모니터링] 단기 지지 구간 ${baseSupport.toLocaleString()}원(20일선/구름대) 방어 여부를 확인하세요. 거래량 수축과 함께 아래꼬리 양봉이 형성되면 반등 확률이 높아집니다.`);
        actions.push(`3. [추가 편입 기준] ${verdict === "OK" ? "핵심 지지선 반등 확인 시 소규모 1회 분할 편입 가능" : "평균단가 회복 전까지 추가 매수 없이 관망 권장"}.`);
      }
    } else {
      // 수익 구간 행동 지침
      if (cur >= holding.target1 || rsi >= 75) {
        actions.push(`1. [분할 차익실현] 수익률 +${retPct.toFixed(2)}% (${cur >= holding.target1 ? "1차 목표가 도달" : "RSI " + rsi + " 단기 과열"}). 보유 수량의 30~50%를 분할 매도해 실현수익을 확보하세요.`);
        actions.push(`2. [트레일링 스탑 상향] 잔여 물량의 방어선은 평균단가(${Math.round(buyP).toLocaleString()}원) 이상 또는 5일선(${Math.round(ma5).toLocaleString()}원) 종가 이탈 기준으로 상향해 원금 손실 가능성을 차단하세요.`);
        actions.push(`3. [잔여 추세 추종] 5일·10일선이 유지되는 한 강세 시나리오 상단(${bullPrice.toLocaleString()}원${consensus && consensus.targetPrice > bullPrice ? " / 컨센서스 " + consensus.targetPrice.toLocaleString() + "원" : ""})까지 추세를 보유하세요.`);
      } else if (retPct >= 4) {
        actions.push(`1. [본절 방어선 설정] +${retPct.toFixed(2)}% 수익 구간에 진입했습니다. 손절선을 평균단가(${Math.round(buyP).toLocaleString()}원) 부근으로 상향 조정해 원금을 보호하세요.`);
        actions.push(`2. [피라미딩 판단] ${verdict === "OK" ? `추세 및 상대강도(RS ${rs})가 우위에 있으므로 시뮬레이터에서 기존 수량의 30~50% 이내 추가 편입 시 조정 평단가를 확인해 보세요.` : `현 가격대 추격 매수보다 5일선(${Math.round(ma5).toLocaleString()}원) 눌림 지지 확인 후 비중 확대를 검토하는 것이 유리합니다.`}`);
        actions.push(`3. [목표가 운용] 1차 목표가 ${Math.round(holding.target1).toLocaleString()}원(손익비 1:2) 도달 시 50% 분할 익절 원칙을 유지하세요.`);
      } else {
        actions.push(`1. [수익 초기 안착] +${retPct.toFixed(2)}% 초기 수익 구간입니다. 단기 흔들림에 대비해 기존 손절선(${Math.round(holding.stopLoss).toLocaleString()}원)을 유지하며 추세를 관찰하세요.`);
        actions.push(`2. [비중 확대 대기] 20일 고점(${Math.round(hi20).toLocaleString()}원) 돌파 또는 +4% 이상 수익 쿠션 확보 전까지 피라미딩은 보류하세요.`);
        actions.push(`3. [수급 지속성 점검] 최근 5일 외인·기관 수급(${sup ? sup.summaryText : "-"}) 유입이 지속되면 1차 목표(${Math.round(holding.target1).toLocaleString()}원)까지 보유합니다.`);
      }
    }

    return {
      mode, isProfit, cur, buyP, qty, retPct, pnl,
      verdict, verdictTitle, verdictSummary, recAddRatio, modeEvidence, criteriaChecks,
      outlookLabel, outlookTone, outlookReasons,
      consensus, upsidePct,
      scenarios: {
        bullPrice, bullPct,
        baseSupport, baseResist,
        bearPrice, bearPct,
        ma20: Math.round(ma20), ma60: Math.round(ma60), atr: Math.round(atr)
      },
      actions
    };
  }

  /**
   * 차트매매 관점 상승·하락 확률 & 향후 5~20거래일 전망 분석
   * - ① 1년 백테스트 승률/PF + 과거 유사 차트 구간 10일 후 실제 상승비율
   * - ② 추세 구조 (와인스타인·미너비니·주봉 MTF·일목구름)
   * - ③ 차트 패턴 & 매물/윗꼬리/과열 필터
   * - ④ RS 주도력 · 시총대비 수급 · 시장 신호등 레짐
   * - ⑤ 손익비 기반 기대값(EV) & 3단(강세/중립/하락) 주가 전망 시나리오
   */
  function computeChartProbability(analysis, bt, marketRegime = null) {
    const rows = analysis.rows || [];
    const ind = analysis.ind || {};
    const n = rows.length;
    const i = Math.max(0, n - 1);
    const cur = analysis.meta.closePrice || (n ? rows[i].close : 0);
    const ma20 = (ind.ma20 && ind.ma20[i]) || cur;
    const ma60 = (ind.ma60 && ind.ma60[i]) || ma20;
    const atr = (ind.atr14 && ind.atr14[i]) || cur * 0.03;
    const bbUp = (ind.bbUpper && ind.bbUpper[i]) || cur * 1.08;
    const cloudTop = (ind.cloudTop && ind.cloudTop[i]) || ma60;
    const cloudBot = (ind.spanA && ind.spanB && ind.spanA[i] != null && ind.spanB[i] != null)
      ? Math.min(ind.spanA[i], ind.spanB[i]) : ma60 * 0.96;

    // 1) 과거 유사 차트 구간 10거래일 후 실제 상승 비율 계산 (실증 통계)
    let simTotal = 0, simUp10 = 0, simSum10 = 0;
    const curAbove20 = cur >= ma20;
    const curRsi = analysis.rsi14 ?? 50;
    if (n >= 40) {
      const sIdx = Math.max(20, n - 240);
      for (let k = sIdx; k < n - 10; k++) {
        const m20k = ind.ma20 && ind.ma20[k];
        const rsik = ind.rsi14 && ind.rsi14[k];
        if (!m20k || rsik == null) continue;
        const aboveK = rows[k].close >= m20k;
        if (aboveK === curAbove20 && Math.abs(rsik - curRsi) <= 10) {
          simTotal++;
          const fwdRet = ((rows[k + 10].close / rows[k].close) - 1) * 100;
          if (fwdRet > 0) simUp10++;
          simSum10 += fwdRet;
        }
      }
    }
    const histWin10 = simTotal >= 5 ? Math.round((simUp10 / simTotal) * 100) : null;
    const histAvg10 = simTotal >= 5 ? Math.round((simSum10 / simTotal) * 10) / 10 : null;

    // 2) 50% 기준선에서 차트·백테스트·수급·레짐 가중 점수 누적
    let score = 50;
    const bullFactors = [];
    const bearFactors = [];

    // [A] 추세 구조 (±15)
    if (analysis.stage === 2) { score += 6; bullFactors.push("와인스타인 2단계 상승 추세 (150일선 위 우상향)"); }
    else if (analysis.stage === 4) { score -= 9; bearFactors.push("와인스타인 4단계 하락 추세 (150일선 하회)"); }
    if (analysis.weeklyBull) { score += 4; bullFactors.push("주봉-일봉 MTF 정배열 일치"); }
    else { score -= 2.5; bearFactors.push("주봉 추세 중립 또는 조정 구간"); }
    if (analysis.maAlignedShort) score += 3;
    else if (cur < ma20) { score -= 4; bearFactors.push("단기 생명선(20일선) 이탈 상태"); }
    if (analysis.aboveCloud) score += 2.5;
    else { score -= 2.5; bearFactors.push("일목 구름대 하단/내부 매물 저항"); }

    // [B] 차트 패턴 & 과열/윗꼬리 필터 (±15)
    const activePatterns = [];
    if (analysis.isVcp) { score += 5; activePatterns.push("VCP 수축"); }
    if (analysis.isPocketPivot) { score += 5; activePatterns.push("포켓피벗"); }
    if (analysis.isHighTightFlag) { score += 4.5; activePatterns.push("HTF 깃발"); }
    if (analysis.isBreakout) { score += 4; activePatterns.push("20일 돌파"); }
    if (analysis.isPullback) { score += 4; activePatterns.push("눌림목 지지"); }
    if (analysis.isEp) { score += 4; activePatterns.push("EP 급등"); }
    if (activePatterns.length) bullFactors.push(`유효 진입 패턴 포착 (${activePatterns.slice(0, 3).join(" · ")})`);
    if (analysis.isObvBreakout) { score += 2.5; bullFactors.push("OBV 20일 선행 신고가 (거래량 매집)"); }
    if (analysis.isRsiBullDiv) { score += 3; bullFactors.push("RSI 상승 다이버전스 반전 신호"); }

    const dcr = analysis.dcr ?? 0.5;
    const disp20 = analysis.disp20 ?? 0;
    if (dcr < 0.45) { score -= 4.5; bearFactors.push(`당일 윗꼬리 매물 출회 (종가강도 ${Math.round(dcr * 100)}%)`); }
    if (curRsi >= 75) { score -= 5.5; bearFactors.push(`RSI ${curRsi} 단기 과매수 (차익 매물 주의)`); }
    if (disp20 >= 18) { score -= 4.5; bearFactors.push(`20일선 이격 +${disp20}% 과열 (눌림 리스크)`); }

    // [C] 백테스트 & 과거 유사구간 실증 (±12)
    if (bt && bt.totalTrades >= 2) {
      const conf = Math.min(1, bt.totalTrades / 5);
      if (bt.winRate >= 55 && bt.profitFactor >= 1.3) {
        score += 6 * conf;
        bullFactors.push(`1년 백테스트 우수 (승률 ${bt.winRate}% · PF ${bt.profitFactor} · ${bt.cumReturnPct >= 0 ? "+" : ""}${bt.cumReturnPct}%)`);
      } else if (bt.winRate < 40 || bt.profitFactor < 0.9) {
        score -= 6 * conf;
        bearFactors.push(`1년 백테스트 부진 (승률 ${bt.winRate}% · PF ${bt.profitFactor} · 전략 궁합 낮음)`);
      }
    }
    if (histWin10 !== null) {
      if (histWin10 >= 60) {
        score += 4;
        bullFactors.push(`과거 유사 차트 구간 10일 후 상승확률 ${histWin10}% (평균 ${histAvg10 >= 0 ? "+" : ""}${histAvg10}%)`);
      } else if (histWin10 <= 42) {
        score -= 4;
        bearFactors.push(`과거 유사 차트 구간 10일 후 상승확률 ${histWin10}%로 열세`);
      }
    }

    // [D] RS 주도력 · 수급 · 재무지뢰 · 시장 레짐 (±10)
    if (analysis.rsRating >= 80) { score += 3.5; bullFactors.push(`오닐 RS ${analysis.rsRating} 상위 주도주`); }
    else if (analysis.rsRating < 40) { score -= 3.5; bearFactors.push(`오닐 RS ${analysis.rsRating} 시장 대비 소외`); }
    if (analysis.instMcapPct !== null && analysis.instMcapPct !== undefined) {
      if (analysis.instMcapPct >= 0.3) { score += 3; bullFactors.push(`시총대비 5일 외인·기관 순매수 +${analysis.instMcapPct.toFixed(2)}%`); }
      else if (analysis.instMcapPct <= -0.3) { score -= 3; bearFactors.push(`시총대비 5일 외인·기관 순매도 ${analysis.instMcapPct.toFixed(2)}%`); }
    }
    if (analysis.isMineFree === false) { score -= 4; bearFactors.push(`재무 지뢰 주의 (${(analysis.mineRisks || []).join(", ")})`); }
    if (marketRegime && marketRegime.signal === "GREEN") score += 2.5;
    else if (marketRegime && marketRegime.signal === "RED") { score -= 5; bearFactors.push("시장 지수 약세장(RED) — 하방 압력 주의"); }

    // [E] 캔들 모양 · 클래식 차트 패턴 · 지지/저항 돌파 반영 (±8)
    const pa = analysis.priceAction;
    if (pa) {
      for (const c of (pa.candles || [])) {
        if (c.bias === "BULL") { score += 3; bullFactors.push(`캔들 신호: ${c.name}`); }
        else if (c.bias === "BEAR") { score -= 3.5; bearFactors.push(`캔들 경고: ${c.name}`); }
      }
      for (const cp of (pa.chartPatterns || [])) {
        if (cp.bias === "BULL") { score += 4; bullFactors.push(`차트 패턴: ${cp.name}`); }
        else if (cp.bias === "BEAR") { score -= 4.5; bearFactors.push(`차트 패턴: ${cp.name}`); }
      }
      if (pa.srBias === "BULL") { score += 3; bullFactors.push(pa.srStatus); }
      else if (pa.srBias === "BEAR") { score -= 4; bearFactors.push(pa.srStatus); }
      if (pa.dowTheory) {
        if (pa.dowTheory.bias === "BULL") { score += 3; bullFactors.push(pa.dowTheory.label); }
        else if (pa.dowTheory.bias === "BEAR") { score -= 3.5; bearFactors.push(pa.dowTheory.label); }
      }
    }

    const upProb = Math.max(15, Math.min(85, Math.round(score)));
    const downProb = 100 - upProb;

    // 3) 손익비 기대값(EV) 계산
    const tp = analysis.tradePlan || { riskPct: 5, target1Pct: 10 };
    const expectedValuePct = Math.round((((upProb / 100) * tp.target1Pct) - ((downProb / 100) * tp.riskPct)) * 100) / 100;

    // 4) 향후 5~20거래일 차트매매 3단 전망 시나리오
    let hi20 = cur, lo20 = cur;
    for (let k = Math.max(0, n - 20); k < n; k++) {
      if (rows[k].high > hi20) hi20 = rows[k].high;
      if (rows[k].low < lo20) lo20 = rows[k].low;
    }
    const bullTarget = roundKrxPrice(Math.min(cur * 1.30, Math.max(tp.target1, hi20 + 1.5 * atr, bbUp * 1.02)));
    const bullPct = cur > 0 ? Math.round(((bullTarget / cur) - 1) * 1000) / 10 : 0;
    const baseLow = roundKrxPrice(Math.max(cur * 0.90, Math.min(cur * 0.985, ma20, cloudTop)));
    const baseHigh = roundKrxPrice(Math.max(cur * 1.03, hi20, bbUp));
    const bearTarget = roundKrxPrice(Math.max(cur * 0.78, Math.min(tp.stopLoss, ma60, cloudBot, cur - 2.0 * atr)));
    const bearPct = cur > 0 ? Math.round(((bearTarget / cur) - 1) * 1000) / 10 : 0;

    let stance = "중립 관망 · 타점 대기", stanceTone = "YELLOW";
    if (upProb >= 65 && expectedValuePct > 1.5) { stance = "상승 우위 · 분할 진입 적합"; stanceTone = "GREEN"; }
    else if (upProb >= 56 && expectedValuePct > 0.5) { stance = "완만한 상승 우위 · 눌림/돌파 선별"; stanceTone = "GREEN"; }
    else if (upProb <= 42 || expectedValuePct < 0) { stance = "하락 리스크 우위 · 진입 보류"; stanceTone = "RED"; }

    return {
      upProb, downProb,
      expectedValuePct,
      stance, stanceTone,
      histWin10, histAvg10, simTotal,
      scenarios: { bullTarget, bullPct, baseLow, baseHigh, bearTarget, bearPct },
      bullFactors: bullFactors.slice(0, 4),
      bearFactors: bearFactors.slice(0, 4)
    };
  }

  /**
   * 🔬 퀀트 정밀 예측 v4.3:
   * ① 실제 과거 수익률 부트스트랩 2,000회 (최근 가중 EWMA + 꼬리 리스크 P10/P20/P50/P80)
   * ② 가격(55%) + 거래량(25%) + RSI(20%) 3차원 유사 차트 TOP 10 매칭
   */
  function computeQuantForecast(rows, horizonDays = 15, rsiArr = null) {
    const n = rows ? rows.length : 0;
    if (n < 60) return null;
    const cur = rows[n - 1].close;
    if (!cur || cur <= 0) return null;

    // 결정론적 난수 생성기 (같은 종목·같은 날엔 항상 동일한 시뮬레이션 결과 유지)
    let seed = (Math.round(cur) * 2654435761 + n * 1013904223 + horizonDays * 97) >>> 0;
    const rand = () => {
      seed = (seed + 0x6D2B79F5) >>> 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const randNorm = () => {
      const u1 = Math.max(1e-7, rand());
      const u2 = rand();
      return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    };

    const pctAt = (arr, q) => {
      if (!arr.length) return 0;
      const idx = Math.max(0, Math.min(arr.length - 1, Math.floor((arr.length - 1) * q)));
      return arr[idx];
    };

    // ① 실제 과거 수익률 부트스트랩 2,000회 (한국 주식 특유의 갭·급변동 꼬리 리스크 실제 반영)
    const lookRet = Math.min(n - 1, 220);
    const rets = [];
    for (let k = n - lookRet; k < n; k++) {
      const p0 = rows[k - 1].close, p1 = rows[k].close;
      if (p0 > 0 && p1 > 0) rets.push(Math.log(p1 / p0));
    }
    let mu = 0, varSum = 0, ewmaVar = 0;
    if (rets.length >= 20) {
      mu = rets.reduce((s, v) => s + v, 0) / rets.length;
      varSum = rets.reduce((s, v) => s + (v - mu) ** 2, 0) / rets.length;
      const lambda = 0.94;
      ewmaVar = varSum;
      for (let idx = 0; idx < rets.length; idx++) {
        const d = rets[idx] - mu;
        ewmaVar = lambda * ewmaVar + (1 - lambda) * (d * d);
      }
    }
    const blendedVar = ewmaVar > 0 ? (ewmaVar * 0.75 + varSum * 0.25) : (varSum || 0.0004);
    mu = Math.max(-0.0025, Math.min(0.0025, mu));
    const sigma = Math.max(0.008, Math.min(0.065, Math.sqrt(blendedVar || 0.0004)));

    const SIMS = 2000;
    const mcFinals = new Array(SIMS);
    let mcUp = 0;
    const rLen = rets.length;
    const recentStart = Math.max(0, rLen - 60);
    if (rLen >= 20) {
      for (let s = 0; s < SIMS; s++) {
        let logSum = 0;
        for (let step = 0; step < horizonDays; step++) {
          // 50%는 최근 60거래일 실제 수익률에서, 50%는 전체 220일에서 복원 추출 (최신 변동성 + 꼬리위험 동시 반영)
          const pickRecent = rand() < 0.5 && (rLen - recentStart) >= 15;
          const idx = pickRecent
            ? recentStart + Math.floor(rand() * (rLen - recentStart))
            : Math.floor(rand() * rLen);
          logSum += rets[idx];
        }
        const retPct = (Math.exp(logSum) - 1) * 100;
        mcFinals[s] = retPct;
        if (retPct > 0) mcUp++;
      }
    } else {
      const drift = (mu - 0.5 * sigma * sigma) * horizonDays;
      const volH = sigma * Math.sqrt(horizonDays);
      for (let s = 0; s < SIMS; s++) {
        const retPct = (Math.exp(drift + volH * randNorm()) - 1) * 100;
        mcFinals[s] = retPct;
        if (retPct > 0) mcUp++;
      }
    }
    mcFinals.sort((a, b) => a - b);
    const mc = {
      sims: SIMS,
      mode: rLen >= 20 ? "부트스트랩" : "정규분포",
      upProb: Math.round((mcUp / SIMS) * 100),
      p10: Math.round(pctAt(mcFinals, 0.10) * 10) / 10,
      p20: Math.round(pctAt(mcFinals, 0.20) * 10) / 10,
      p50: Math.round(pctAt(mcFinals, 0.50) * 10) / 10,
      p80: Math.round(pctAt(mcFinals, 0.80) * 10) / 10,
      sigmaPct: Math.round(sigma * 1000) / 10
    };

    // ② 가격(55%) + 거래량(25%) + RSI(20%) 3차원 유사 차트 TOP 10 매칭
    const W = 20;
    const maxStart = n - W - horizonDays - 1;
    let pattern = null;
    if (maxStart >= 15) {
      const buildVec = (sIdx, getter) => {
        const vec = new Array(W);
        let sum = 0;
        for (let j = 0; j < W; j++) {
          const v = getter(sIdx + j);
          vec[j] = v;
          sum += v;
        }
        const mean = sum / W;
        let norm2 = 0;
        for (let j = 0; j < W; j++) {
          vec[j] -= mean;
          norm2 += vec[j] * vec[j];
        }
        return { vec, norm: Math.sqrt(norm2) };
      };
      const dotCorr = (a, b) => {
        if (a.norm <= 1e-6 || b.norm <= 1e-6) return 0;
        let dot = 0;
        for (let j = 0; j < W; j++) dot += a.vec[j] * b.vec[j];
        return dot / (a.norm * b.norm);
      };

      const curPriceBase = Math.max(1e-6, rows[n - W].close);
      const curPVec = buildVec(n - W, (k) => rows[k].close / curPriceBase - 1);
      const curVVec = buildVec(n - W, (k) => Math.log((rows[k].volume || 0) + 1));
      const curRsi = (rsiArr && rsiArr[n - 1] != null) ? rsiArr[n - 1] : 50;

      if (curPVec.norm > 1e-6) {
        const cands = [];
        for (let s = 0; s <= maxStart; s++) {
          const hBase = Math.max(1e-6, rows[s].close);
          const hPVec = buildVec(s, (k) => rows[k].close / hBase - 1);
          const pCorr = dotCorr(curPVec, hPVec);
          if (pCorr < 0.25) continue;
          const hVVec = buildVec(s, (k) => Math.log((rows[k].volume || 0) + 1));
          const vCorr = dotCorr(curVVec, hVVec);
          const hRsi = (rsiArr && rsiArr[s + W - 1] != null) ? rsiArr[s + W - 1] : curRsi;
          const rsiSim = Math.max(0, 1 - Math.abs(curRsi - hRsi) / 40);
          const sim3d = pCorr * 0.55 + Math.max(0, vCorr) * 0.25 + rsiSim * 0.20;
          if (sim3d >= 0.42) {
            const entryC = rows[s + W - 1].close;
            const fwdC = rows[s + W - 1 + horizonDays].close;
            if (entryC > 0 && fwdC > 0) {
              cands.push({ idx: s, corr: sim3d, pCorr, vCorr, fwdRet: ((fwdC / entryC) - 1) * 100 });
            }
          }
        }
        cands.sort((a, b) => b.corr - a.corr);
        const picked = [];
        for (const c of cands) {
          if (picked.some((p) => Math.abs(p.idx - c.idx) < 5)) continue;
          picked.push(c);
          if (picked.length >= 10) break;
        }
        if (picked.length >= 4) {
          const fwdArr = picked.map((p) => p.fwdRet).sort((a, b) => a - b);
          const wins = picked.filter((p) => p.fwdRet > 0).length;
          const avgCorr = Math.round((picked.reduce((s, p) => s + p.corr, 0) / picked.length) * 100);
          pattern = {
            mode: "3D",
            count: picked.length,
            avgSimPct: avgCorr,
            upProb: Math.round((wins / picked.length) * 100),
            p20: Math.round(pctAt(fwdArr, 0.20) * 10) / 10,
            p50: Math.round(pctAt(fwdArr, 0.50) * 10) / 10,
            p80: Math.round(pctAt(fwdArr, 0.80) * 10) / 10
          };
        }
      }
    }

    // 결합 예상치 (유사 패턴이 있으면 50% 패턴 + 50% 몬테카를로, 없으면 100% 몬테카를로)
    const clampR = (v) => Math.max(-30, Math.min(35, Math.round(v * 10) / 10));
    const bullPct = clampR(pattern ? (pattern.p80 * 0.5 + mc.p80 * 0.5) : mc.p80);
    const basePct = clampR(pattern ? (pattern.p50 * 0.5 + mc.p50 * 0.5) : mc.p50);
    const bearPct = clampR(pattern ? (pattern.p20 * 0.5 + mc.p20 * 0.5) : mc.p20);
    const upProb = pattern ? Math.round(pattern.upProb * 0.55 + mc.upProb * 0.45) : mc.upProb;

    return {
      horizonDays,
      mc,
      pattern,
      upProb,
      bullPct, basePct, bearPct,
      bullTarget: roundKrxPrice(cur * (1 + bullPct / 100)),
      baseTarget: roundKrxPrice(cur * (1 + basePct / 100)),
      bearTarget: roundKrxPrice(cur * (1 + bearPct / 100))
    };
  }

  /**
   * 🔮 기간별 향후 전망 예측 (초단기 1~5일 · 중기 2~4주 · 장기 1~3개월) + 차트 미래 경로 데이터
   */
  function computeHorizonOutlook(analysis, bt, marketRegime = null, indexRows = null) {
    const rows = analysis.rows || [];
    const ind = analysis.ind || {};
    const n = rows.length;
    const i = Math.max(0, n - 1);
    const cur = analysis.meta.closePrice || (n ? rows[i].close : 0);
    if (!cur || !n) return null;

    const ma5 = (ind.ma5 && ind.ma5[i]) || cur;
    const ma20 = (ind.ma20 && ind.ma20[i]) || cur;
    const ma60 = (ind.ma60 && ind.ma60[i]) || ma20;
    const ma150 = (ind.ma150 && ind.ma150[i]) || ma60;
    const ma224 = (ind.ma224 && ind.ma224[i]) || ma150;
    const atr = (ind.atr14 && ind.atr14[i]) || cur * 0.03;
    const curRsi = analysis.rsi14 ?? 50;
    const dcr = analysis.dcr ?? 0.5;
    const disp5 = ma5 > 0 ? ((cur / ma5) - 1) * 100 : 0;
    const disp20 = analysis.disp20 ?? 0;

    // 과거 유사 차트 구간 N일 후 실제 상승 비율 계산 헬퍼
    const calcFwdHist = (fwdDays) => {
      if (n < fwdDays + 35) return { win: null, avg: null, total: 0 };
      let total = 0, up = 0, sum = 0;
      const curAbove20 = cur >= ma20;
      const sIdx = Math.max(20, n - 240);
      for (let k = sIdx; k < n - fwdDays; k++) {
        const m20k = ind.ma20 && ind.ma20[k];
        const rsik = ind.rsi14 && ind.rsi14[k];
        if (!m20k || rsik == null) continue;
        if ((rows[k].close >= m20k) === curAbove20 && Math.abs(rsik - curRsi) <= 10) {
          total++;
          const ret = ((rows[k + fwdDays].close / rows[k].close) - 1) * 100;
          if (ret > 0) up++;
          sum += ret;
        }
      }
      return total >= 5
        ? { win: Math.round((up / total) * 100), avg: Math.round((sum / total) * 10) / 10, total }
        : { win: null, avg: null, total };
    };

    const h5 = calcFwdHist(5);
    const h20 = calcFwdHist(20);
    const h40 = calcFwdHist(40);

    // 최근 연속 양봉/음봉 일수 계산
    let upStreak = 0, downStreak = 0;
    for (let k = i; k >= Math.max(1, i - 6); k--) {
      if (rows[k].close > rows[k - 1].close) {
        if (downStreak > 0) break;
        upStreak++;
      } else if (rows[k].close < rows[k - 1].close) {
        if (upStreak > 0) break;
        downStreak++;
      } else break;
    }

    // =================================================================
    // 1) ⚡ 초단기 전망 (1~5거래일)
    // =================================================================
    let sScore = 50;
    const sReasons = [];
    if (disp5 >= 7.5) { sScore -= 11; sReasons.push(`5일선 이격 +${disp5.toFixed(1)}% 단기 과열(숨고르기 압력)`); }
    else if (disp5 >= 0.5 && disp5 <= 4.5 && cur >= ma20) { sScore += 7; sReasons.push("5일선 위 건전한 단기 탄력 유지"); }
    else if (disp5 <= -5.5 && cur >= ma60) { sScore += 6; sReasons.push("단기 과매도 — 기술적 반등 시도 구간"); }

    if (upStreak >= 4) { sScore -= 7; sReasons.push(`${upStreak}거래일 연속 상승 피로도(차익 매물 주의)`); }
    else if (downStreak >= 4 && cur >= ma60 * 0.97) { sScore += 5; sReasons.push(`${downStreak}일 연속 하락 후 단기 되돌림 가능`); }

    if (dcr >= 0.72 && rows[i].close > rows[i].open) { sScore += 8; sReasons.push(`강한 종가 마감(종가강도 ${Math.round(dcr * 100)}%) — 익일 탄력 우위`); }
    else if (dcr < 0.35) { sScore -= 9; sReasons.push(`당일 윗꼬리 매물 출회(종가강도 ${Math.round(dcr * 100)}%)`); }

    if (curRsi >= 76) { sScore -= 9; sReasons.push(`RSI ${curRsi} 단기 과매수 경고`); }
    else if (curRsi <= 32) { sScore += 7; sReasons.push(`RSI ${curRsi} 단기 과매도 반등권`); }

    if (analysis.isRealDoubleBuy) { sScore += 8; sReasons.push("외인·기관 동반 순매수 유입"); }
    else if (analysis.instMcapPct !== null && analysis.instMcapPct <= -0.3) { sScore -= 6; sReasons.push("단기 외인·기관 순매도 압력"); }

    if (h5.win !== null) {
      if (h5.win >= 60) { sScore += 6; sReasons.push(`유사 구간 5일 후 상승 ${h5.win}% (평균 ${h5.avg >= 0 ? "+" : ""}${h5.avg}%)`); }
      else if (h5.win <= 40) { sScore -= 6; sReasons.push(`유사 구간 5일 후 상승 ${h5.win}% 열세`); }
    }
    if (marketRegime && marketRegime.signal === "RED") sScore -= 5;

    const sUp = Math.max(20, Math.min(82, Math.round(sScore)));
    const sBull = roundKrxPrice(cur + Math.max(atr * 1.8, cur * 0.04));
    const sBear = roundKrxPrice(Math.max(cur * 0.88, Math.min(ma5 * 0.97, cur - atr * 1.4)));
    const sBaseLow = roundKrxPrice(Math.min(cur * 0.985, ma5));
    const sBaseHigh = roundKrxPrice(Math.max(cur * 1.025, cur + atr * 0.9));
    const sTone = sUp >= 58 ? "GREEN" : sUp <= 44 ? "RED" : "YELLOW";
    const sLabel = sUp >= 62 ? "단기 상승 탄력 우위" : sUp >= 55 ? "완만한 단기 강세" : sUp <= 42 ? "단기 조정·눌림 주의" : "단기 박스권 눈치보기";

    // =================================================================
    // 2) 📈 중기 전망 (2~4주 · 10~20거래일)
    // =================================================================
    const baseProb = computeChartProbability(analysis, bt, marketRegime);
    let mScore = baseProb.upProb;
    const mReasons = [...baseProb.bullFactors.slice(0, 2), ...baseProb.bearFactors.slice(0, 2)];
    if (h20.win !== null) {
      if (h20.win >= 62) { mScore += 4; mReasons.push(`유사 구간 20일 후 상승 ${h20.win}% (평균 ${h20.avg >= 0 ? "+" : ""}${h20.avg}%)`); }
      else if (h20.win <= 40) { mScore -= 4; mReasons.push(`유사 구간 20일 후 상승 ${h20.win}% 부진`); }
    }
    const mUp = Math.max(18, Math.min(84, Math.round(mScore)));
    const mSc = baseProb.scenarios;
    const mTone = mUp >= 58 ? "GREEN" : mUp <= 44 ? "RED" : "YELLOW";
    const mLabel = mUp >= 64 ? "중기 상승 추세 우위" : mUp >= 55 ? "완만한 중기 우상향" : mUp <= 42 ? "중기 하방 압력 주의" : "중기 횡보·방향 탐색";

    // =================================================================
    // 3) 🏛️ 장기 전망 (1~3개월 · 40~60거래일)
    // =================================================================
    let lScore = 50;
    const lReasons = [];
    if (analysis.stage === 2) { lScore += 12; lReasons.push("와인스타인 2단계 장기 상승 사이클"); }
    else if (analysis.stage === 4) { lScore -= 14; lReasons.push("와인스타인 4단계 장기 하락 추세 주의"); }
    else if (analysis.stage === 1) { lScore += 4; lReasons.push("1단계 바닥 다지기 구간 (전환 대기)"); }

    if (analysis.weeklyBull) { lScore += 8; lReasons.push("주봉 상승 정배열 유지"); }
    else { lScore -= 5; lReasons.push("주봉 중립/조정 구간"); }

    if (cur > ma224) { lScore += 6; lReasons.push(`장기 생명선(224일선 ${Math.round(ma224).toLocaleString()}원) 상회`); }
    else { lScore -= 5; lReasons.push("224일선 하회 — 장기 매물 저항 존재"); }

    if (analysis.rsRating >= 80) { lScore += 6; lReasons.push(`시장 주도력 최상위 (RS ${analysis.rsRating})`); }
    else if (analysis.rsRating < 35) { lScore -= 6; lReasons.push(`장기 소외주 (RS ${analysis.rsRating})`); }

    const fnd = analysis.fundamental;
    if (fnd) {
      if (fnd.isProfitable && fnd.opIncomeYoy !== null && fnd.opIncomeYoy >= 20) {
        lScore += 8; lReasons.push(`분기 영업이익 +${fnd.opIncomeYoy}% 고성장`);
      } else if (fnd.isProfitable === false) {
        lScore -= 10; lReasons.push("영업적자 지속 — 장기 보유 리스크 주의");
      }
    }
    if (analysis.isMineFree === false) { lScore -= 6; lReasons.push("재무 리스크 항목 감지"); }

    if (h40.win !== null) {
      if (h40.win >= 60) { lScore += 5; lReasons.push(`유사 구간 40일 후 상승 ${h40.win}% (평균 ${h40.avg >= 0 ? "+" : ""}${h40.avg}%)`); }
      else if (h40.win <= 40) { lScore -= 5; lReasons.push(`유사 구간 40일 후 상승 ${h40.win}% 열세`); }
    }

    const lUp = Math.max(18, Math.min(84, Math.round(lScore)));
    const lBull = roundKrxPrice(Math.max(mSc.bullTarget * 1.08, cur + atr * 5.0, cur * 1.18));
    const lBear = roundKrxPrice(Math.max(cur * 0.72, Math.min(ma150, ma224, cur - atr * 3.5)));
    const lBaseLow = roundKrxPrice(Math.min(cur * 0.94, ma60));
    const lBaseHigh = roundKrxPrice(Math.max(cur * 1.08, mSc.bullTarget));
    const lTone = lUp >= 58 ? "GREEN" : lUp <= 44 ? "RED" : "YELLOW";
    const lLabel = lUp >= 64 ? "장기 추세 확장 유망" : lUp >= 55 ? "완만한 장기 우상향" : lUp <= 42 ? "장기 약세·보수적 접근" : "장기 박스권·실적 확인 필요";

    const pct = (t) => cur > 0 ? Math.round(((t / cur) - 1) * 1000) / 10 : 0;

    // 🔬 퀀트 정밀 예측 v4.3 (가격·거래량·RSI 3D 유사차트 + 부트스트랩 2,000회)
    const q5 = computeQuantForecast(rows, 5, ind.rsi14);
    const q15 = computeQuantForecast(rows, 15, ind.rsi14);
    const q40 = computeQuantForecast(rows, 40, ind.rsi14);

    // 4축 퀀트 다중 교차검증 (차트 외 정보: 수급 · 시장 · 실적 · 회전율)
    let supplyState = "NEUTRAL", supplyTxt = "중립", supplyAdj = 0;
    if (analysis.isRealDoubleBuy || (analysis.instMcapPct !== null && analysis.instMcapPct >= 0.25)) {
      supplyState = "BULL"; supplyTxt = analysis.isRealDoubleBuy ? "동반순매수" : "순매수 우위"; supplyAdj = 4;
    } else if (analysis.instMcapPct !== null && analysis.instMcapPct <= -0.25) {
      supplyState = "BEAR"; supplyTxt = "순매도 이탈"; supplyAdj = -4;
    }

    let mktState = "NEUTRAL", mktTxt = "중립장", mktAdj = 0;
    if (marketRegime && marketRegime.signal === "GREEN") { mktState = "BULL"; mktTxt = "강세장"; mktAdj = 3; }
    else if (marketRegime && marketRegime.signal === "RED") { mktState = "BEAR"; mktTxt = "약세장"; mktAdj = -5; }

    let earnState = "NEUTRAL", earnTxt = "보통/미확인", earnAdj = 0;
    const fndQ = analysis.fundamental;
    if (fndQ && fndQ.isProfitable && fndQ.opIncomeYoy !== null && fndQ.opIncomeYoy >= 15) {
      earnState = "BULL"; earnTxt = `이익+${Math.round(fndQ.opIncomeYoy)}%`; earnAdj = 3;
    } else if ((fndQ && fndQ.isProfitable === false) || analysis.isMineFree === false) {
      earnState = "BEAR"; earnTxt = "적자/재무유의"; earnAdj = -4;
    } else if (fndQ && fndQ.isProfitable) {
      earnState = "NEUTRAL"; earnTxt = "흑자 유지"; earnAdj = 1;
    }

    const vrNow = analysis.volRatio20 || 1;
    const mcapNow = (analysis.meta && analysis.meta.marketCapEok) || 0;
    const tvalNow = analysis.tradingValueEok || 0;
    const turnoverPct = mcapNow > 0 ? Math.round((tvalNow / mcapNow) * 1000) / 10 : 0;
    let turnState = "NEUTRAL", turnTxt = `${vrNow.toFixed(1)}배`, turnAdj = 0;
    if (vrNow >= 1.5 && dcr >= 0.55 && turnoverPct <= 15) {
      turnState = "BULL"; turnTxt = `유입 ${vrNow.toFixed(1)}배`; turnAdj = 3;
    } else if ((vrNow >= 2.0 && dcr < 0.35) || turnoverPct >= 25) {
      turnState = "BEAR"; turnTxt = "과열/투매"; turnAdj = -3;
    }

    const axes = [
      { key: "supply", label: "수급", state: supplyState, text: supplyTxt },
      { key: "market", label: "시장", state: mktState, text: mktTxt },
      { key: "earn", label: "실적", state: earnState, text: earnTxt },
      { key: "turn", label: "회전율", state: turnState, text: turnTxt }
    ];
    const bullHits = axes.filter((x) => x.state === "BULL").length;
    const bearHits = axes.filter((x) => x.state === "BEAR").length;
    const totalAdj = supplyAdj + mktAdj + earnAdj + turnAdj;
    const confidence = (bullHits >= 3 || bearHits >= 3) ? "높음" : (bullHits >= 1 && bearHits >= 1) ? "낮음(엇갈림)" : "보통";
    const crossVal = { axes, bullHits, bearHits, totalAdj, confidence };

    // 📰 종목 뉴스 호재 · 악재 감성 분석 (제목·요약 키워드)
    const analyzeNewsSentiment = (newsList) => {
      if (!Array.isArray(newsList) || !newsList.length) {
        return { adj: 0, label: "중립/미조회", tone: "NEUTRAL", bullKws: [], bearKws: [] };
      }
      const BULL_KW = ["수주", "공급계약", "흑자전환", "사상최대", "최대실적", "자사주", "소각", "배당확대", "신고가", "FDA", "임상성공", "허가", "승인", "인수", "호실적", "목표가 상향"];
      const BEAR_KW = ["유상증자", "유증", "전환사채", "CB", "BW", "감자", "관리종목", "상장폐지", "횡령", "배임", "영업적자", "적자전환", "어닝쇼크", "리콜", "소송", "압수수색", "거래정지", "불성실", "오버행", "목표가 하향"];
      const bullHits = new Set(), bearHits = new Set();
      for (const item of newsList) {
        const hay = `${item.title || ""} ${item.summary || ""}`;
        for (const kw of BULL_KW) if (hay.includes(kw)) bullHits.add(kw);
        for (const kw of BEAR_KW) if (hay.includes(kw)) bearHits.add(kw);
      }
      const bCnt = Math.min(3, bullHits.size);
      const rCnt = Math.min(4, bearHits.size);
      const rawAdj = Math.round((bCnt * 2.0) - (rCnt * 2.5));
      const adj = Math.max(-8, Math.min(5, rawAdj));
      const tone = adj >= 2 ? "BULL" : adj <= -2 ? "BEAR" : "NEUTRAL";
      const label = adj >= 2 ? "호재 우위" : adj <= -2 ? "악재 주의" : "중립";
      return { adj, label, tone, bullKws: [...bullHits].slice(0, 3), bearKws: [...bearHits].slice(0, 3) };
    };

    // 🧪 예측 모델 자가 적중률 채점 (과거 120봉 워크포워드 10일 방향성 검증)
    const calcSelfAccuracy = () => {
      if (n < 75) return null;
      const startK = Math.max(25, n - 140);
      const endK = n - 11;
      let total = 0, hits = 0;
      for (let k = startK; k <= endK; k += 5) {
        const m20k = ind.ma20 && ind.ma20[k];
        const m60k = ind.ma60 && ind.ma60[k];
        const rsik = (ind.rsi14 && ind.rsi14[k]) ?? 50;
        const m20Prev = ind.ma20 && ind.ma20[k - 5];
        if (!m20k || !m20Prev) continue;
        let sc = 50;
        if (rows[k].close >= m20k) sc += 6; else sc -= 6;
        if (m20k >= m20Prev) sc += 4; else sc -= 4;
        if (m60k) sc += (rows[k].close >= m60k ? 3 : -3);
        if (rsik >= 75) sc -= 6;
        else if (rsik <= 32) sc += 5;
        if (sc >= 54 || sc <= 46) {
          const predUp = sc >= 54;
          const actualUp = rows[k + 10].close > rows[k].close;
          total++;
          if (predUp === actualUp) hits++;
        }
      }
      if (total < 6) return null;
      const accuracyPct = Math.round((hits / total) * 100);
      const label = accuracyPct >= 65 ? "신뢰 높음" : accuracyPct >= 50 ? "보통" : "예측 어려움(주의)";
      return { total, hits, accuracyPct, label };
    };

    const newsSent = analyzeNewsSentiment(analysis._newsList);
    const selfAcc = calcSelfAccuracy();

    // 🧠 종목별 맞춤 앙상블 가중치 자동 최적화 (추세형 vs 박스권/반전형)
    const calcAutoWeights = () => {
      if (n < 75) return { regime: "균형형", baseW: 0.70, quantW: 0.30, trendHit: null, revHit: null };
      const sK = Math.max(25, n - 140), eK = n - 11;
      let tTot = 0, tHit = 0, rTot = 0, rHit = 0;
      for (let k = sK; k <= eK; k += 4) {
        const m20k = ind.ma20 && ind.ma20[k];
        const m20P = ind.ma20 && ind.ma20[k - 5];
        const rsik = (ind.rsi14 && ind.rsi14[k]) ?? 50;
        if (!m20k || !m20P) continue;
        const actualUp = rows[k + 10].close > rows[k].close;
        // 추세 신호
        if ((rows[k].close >= m20k && m20k >= m20P) || (rows[k].close < m20k && m20k < m20P)) {
          tTot++;
          if ((rows[k].close >= m20k) === actualUp) tHit++;
        }
        // 반전/평균회귀 신호
        if (rsik <= 36 || rsik >= 68) {
          rTot++;
          if ((rsik <= 36) === actualUp) rHit++;
        }
      }
      const tRate = tTot >= 5 ? tHit / tTot : 0.5;
      const rRate = rTot >= 5 ? rHit / rTot : 0.5;
      if (tRate >= rRate + 0.08 && tTot >= 5) {
        return { regime: "추세형", baseW: 0.78, quantW: 0.22, trendHit: Math.round(tRate * 100), revHit: rTot >= 5 ? Math.round(rRate * 100) : null };
      } else if (rRate >= tRate + 0.08 && rTot >= 5) {
        return { regime: "반전형", baseW: 0.55, quantW: 0.45, trendHit: tTot >= 5 ? Math.round(tRate * 100) : null, revHit: Math.round(rRate * 100) };
      }
      return { regime: "균형형", baseW: 0.70, quantW: 0.30, trendHit: tTot >= 5 ? Math.round(tRate * 100) : null, revHit: rTot >= 5 ? Math.round(rRate * 100) : null };
    };

    // 📡 코스피/코스닥 베타(민감도) · 상관계수 자동 산출
    const calcMarketBeta = () => {
      if (!Array.isArray(indexRows) || indexRows.length < 30 || n < 30) return null;
      const idxMap = new Map();
      for (let k = 1; k < indexRows.length; k++) {
        const p0 = indexRows[k - 1].close, p1 = indexRows[k].close;
        if (p0 > 0 && p1 > 0) idxMap.set(indexRows[k].date, (p1 / p0) - 1);
      }
      const pairs = [];
      for (let k = Math.max(1, n - 70); k < n; k++) {
        const ir = idxMap.get(rows[k].date);
        const p0 = rows[k - 1].close, p1 = rows[k].close;
        if (ir !== undefined && p0 > 0 && p1 > 0) pairs.push([(p1 / p0) - 1, ir]);
      }
      if (pairs.length < 20) return null;
      const ms = pairs.reduce((s, p) => s + p[0], 0) / pairs.length;
      const mi = pairs.reduce((s, p) => s + p[1], 0) / pairs.length;
      let cov = 0, varI = 0, varS = 0;
      for (const [sr, ir] of pairs) {
        cov += (sr - ms) * (ir - mi);
        varI += (ir - mi) ** 2;
        varS += (sr - ms) ** 2;
      }
      if (varI <= 1e-10 || varS <= 1e-10) return null;
      const beta = Math.round((cov / varI) * 100) / 100;
      const corr = Math.round((cov / Math.sqrt(varI * varS)) * 100) / 100;
      let betaAdj = 0;
      if (marketRegime && marketRegime.signal === "RED") {
        if (beta >= 1.25 && corr >= 0.35) betaAdj = -3;
        else if (Math.abs(corr) < 0.25) betaAdj = 2; // 독자 테마주 과도 감점 완화
      } else if (marketRegime && marketRegime.signal === "GREEN") {
        if (beta >= 1.15 && corr >= 0.35) betaAdj = 2;
      }
      const label = Math.abs(corr) < 0.25 ? "독자 행보" : beta >= 1.25 ? "고베타(민감)" : beta <= 0.7 ? "저베타(방어)" : "시장 동조";
      return { beta, corr, betaAdj, label };
    };

    const autoW = calcAutoWeights();
    const mktBeta = calcMarketBeta();
    const totalAdjAll = totalAdj + newsSent.adj + (mktBeta ? mktBeta.betaAdj : 0);
    const blendProb = (base, q) => {
      const b = q ? (base * autoW.baseW + q.upProb * autoW.quantW) : base;
      return Math.max(15, Math.min(85, Math.round(b + totalAdjAll)));
    };
    const sUpFinal = blendProb(sUp, q5);
    const mUpFinal = blendProb(mUp, q15);
    const lUpFinal = blendProb(lUp, q40);

    const fpBull = q15 ? q15.bullTarget : mSc.bullTarget;
    const fpBase = q15 ? q15.baseTarget : roundKrxPrice((mSc.baseLow + mSc.baseHigh) / 2);
    const fpBear = q15 ? q15.bearTarget : mSc.bearTarget;

    return {
      short: {
        title: "초단기 (1~5일)",
        upProb: sUpFinal, downProb: 100 - sUpFinal, label: sLabel, tone: sTone,
        bullTarget: q5 ? q5.bullTarget : sBull, bullPct: q5 ? q5.bullPct : pct(sBull),
        baseLow: q5 ? Math.min(sBaseLow, q5.baseTarget) : sBaseLow,
        baseHigh: q5 ? Math.max(sBaseHigh, q5.baseTarget) : sBaseHigh,
        bearTarget: q5 ? q5.bearTarget : sBear, bearPct: q5 ? q5.bearPct : pct(sBear),
        hist: h5,
        quant: q5,
        crossVal,
        newsSent,
        selfAcc,
        autoW,
        mktBeta,
        pivotText: `5일선(${Math.round(ma5).toLocaleString()}원) 종가 유지 시 단기 상승 유효 · 이탈 시 눌림 전환`,
        reasons: sReasons.slice(0, 3)
      },
      mid: {
        title: "중기 (2~4주)",
        upProb: mUpFinal, downProb: 100 - mUpFinal, label: mLabel, tone: mTone,
        bullTarget: fpBull, bullPct: pct(fpBull),
        baseLow: q15 ? Math.min(mSc.baseLow, fpBase) : mSc.baseLow,
        baseHigh: q15 ? Math.max(mSc.baseHigh, fpBase) : mSc.baseHigh,
        bearTarget: fpBear, bearPct: pct(fpBear),
        hist: h20,
        quant: q15,
        crossVal,
        newsSent,
        selfAcc,
        autoW,
        mktBeta,
        pivotText: `20일선(${Math.round(ma20).toLocaleString()}원) 지지 시 중기 강세 유지 · 이탈 시 60일선(${Math.round(ma60).toLocaleString()}원)까지 조정 유의`,
        reasons: mReasons.slice(0, 3)
      },
      long: {
        title: "장기 (1~3개월)",
        upProb: lUpFinal, downProb: 100 - lUpFinal, label: lLabel, tone: lTone,
        bullTarget: q40 ? q40.bullTarget : lBull, bullPct: q40 ? q40.bullPct : pct(lBull),
        baseLow: q40 ? Math.min(lBaseLow, q40.baseTarget) : lBaseLow,
        baseHigh: q40 ? Math.max(lBaseHigh, q40.baseTarget) : lBaseHigh,
        bearTarget: q40 ? q40.bearTarget : lBear, bearPct: q40 ? q40.bearPct : pct(lBear),
        hist: h40,
        quant: q40,
        crossVal,
        newsSent,
        selfAcc,
        autoW,
        mktBeta,
        pivotText: `60일선(${Math.round(ma60).toLocaleString()}원)·224일선(${Math.round(ma224).toLocaleString()}원) 위 안착 시 장기 추세 유효`,
        reasons: lReasons.slice(0, 3)
      },
      crossVal,
      newsSent,
      selfAcc,
      futurePath: {
        bull: fpBull,
        base: fpBase,
        bear: fpBear,
        bullPct: pct(fpBull),
        basePct: pct(fpBase),
        bearPct: pct(fpBear)
      }
    };
  }

  // ==================================================================
  // [SECTION 9] 포지션 타점 및 손익비 진단(3중 MTF) · 특화 스캐너(종가 · 스마트머니 · 이중바닥)
  // ==================================================================
  /**
   * 실시간 포지션 타점 및 손익비 판별 (적극매수 / 분할매수 / 관망 / 차익실현 / 진입보류)
   * - 점수(-100 ~ +100) + 5단계 상태 + 신규 진입/보유 포지션 맞춤 대응 지침
   */
  function computeBuySellZone(analysis, prob = null, marketRegime = null, intraday = null) {
    const cur = analysis.meta.closePrice || 0;
    const tp = analysis.tradePlan || { entryPrice: cur, stopLoss: Math.round(cur * 0.94), riskPct: 6, target1: Math.round(cur * 1.12), trailingStop: Math.round(cur * 0.96) };
    const pa = analysis.priceAction || {};
    const rsi = analysis.rsi14 ?? 50;
    const disp20 = analysis.disp20 ?? 0;
    const dcr = analysis.dcr ?? 0.5;
    const adr = Math.max(1.5, analysis.adr20 || 3.2);
    const rows = analysis.rows || [];
    const ind = analysis.ind || {};
    const i = rows.length ? rows.length - 1 : 0;
    const ma20 = (ind.ma20 && ind.ma20[i]) ? roundKrxPrice(ind.ma20[i]) : cur;

    let score = 0; // -100(강력매도) ~ +100(강력매수)
    const reasons = [];

    // 1) 추세 & 위치
    if (analysis.stage === 2) { score += 18; }
    else if (analysis.stage === 4) { score -= 30; reasons.push("와인스타인 4단계 하락 추세"); }
    if (analysis.weeklyBull) score += 10;
    else score -= 6;
    if (analysis.maAlignedShort) score += 8;
    else if (cur < ma20) { score -= 14; reasons.push(`20일선(${ma20.toLocaleString()}원) 하회`); }

    // 2) 매수 타점 신호 (진입 우위 가점)
    const buyTriggers = [];
    if (analysis.isIgnitionBar) { score += 18; buyTriggers.push("수급점화봉 출현"); }
    if (analysis.isPocketPivot) { score += 16; buyTriggers.push("포켓피벗 조기돌파"); }
    if (analysis.isVcp && analysis.isBreakout) { score += 18; buyTriggers.push("VCP 돌파"); }
    else if (analysis.isBreakout) { score += 14; buyTriggers.push("20일 전고점 돌파"); }
    if (analysis.isPullback) { score += 15; buyTriggers.push("거래량 수축 눌림목"); }
    if (analysis.isCubeBase) { score += 13; buyTriggers.push("기준봉 중심선 지지"); }
    if (analysis.isDanteBowl) { score += 13; buyTriggers.push("224MA 장기 추세전환"); }
    if (analysis.isStealthAccum) { score += 12; buyTriggers.push("스마트머니 매집"); }
    if (analysis.isKimValue) { score += 10; buyTriggers.push("저평가 밸류 전환"); }
    if (pa.srBias === "BULL") { score += 10; buyTriggers.push("핵심 지지/저항 돌파"); }
    if (buyTriggers.length) reasons.push(`진입 시그널: ${buyTriggers.slice(0, 2).join(" · ")}`);

    // 3) 과열 · 연속 양봉 추격 · 매물벽 실질 손익비 · 약세 신호 (정밀 필터 v5.4)
    let isOverheated = false;
    let blockedByWall = false;
    let blockedByIntraday = false;

    const overheatDisp = Math.max(13, Math.min(22, Math.round(adr * 4.2)));
    if (rsi >= 75) { score -= 32; isOverheated = true; reasons.push(`RSI ${rsi} 단기 과매수 (익절/추격금지 구간)`); }
    else if (rsi >= 70) { score -= 15; isOverheated = true; reasons.push(`RSI ${rsi} 과열 근접`); }
    if (disp20 >= overheatDisp) { score -= 26; isOverheated = true; reasons.push(`20일선 이격 +${disp20}% 과열 (종목 변동성 기준 초과)`); }
    else if (disp20 >= overheatDisp * 0.75) { score -= 10; }

    // 3~4일 연속 상승 추격 차단
    let upStreak = 0;
    for (let k = i; k >= Math.max(1, i - 4); k--) {
      if (rows[k].close > rows[k - 1].close) upStreak++;
      else break;
    }
    const ret4d = (rows.length >= 5 && rows[i - 4].close > 0) ? ((cur / rows[i - 4].close) - 1) * 100 : 0;
    if (upStreak >= 3 && ret4d >= Math.max(8.5, adr * 2.5)) {
      score -= 15;
      reasons.push(`${upStreak}거래일 연속 급등(+${ret4d.toFixed(1)}%) — 추격 매수 주의`);
    }
    if (tp.isChasing && tp.chaseGapPct >= 3.0) {
      score -= 10;
    }

    // 머리 바로 위 매물벽 · 핵심 저항선 실질 손익비(realRR) 필터
    const isStrongVolumeBreak = analysis.isBreakout && (analysis.volRatio20 || 1) >= 2.0 && dcr >= 0.70;
    if (tp.overheadWall > 0 && tp.realRR !== null && tp.realRR < 1.35 && !isStrongVolumeBreak) {
      score -= 20;
      blockedByWall = true;
      reasons.push(`머리 위 매물벽(${tp.overheadWall.toLocaleString()}원, +${tp.roomToWallPct}%) 근접 — 실질 손익비 ${tp.realRR}:1 불리`);
    }

    if (dcr < 0.40 && disp20 > 4) { score -= 16; reasons.push(`고점 윗꼬리 매물 출회 (종가강도 ${Math.round(dcr * 100)}%)`); }
    if (pa.srBias === "BEAR") { score -= 22; reasons.push(pa.srStatus); }
    for (const c of (pa.candles || [])) {
      if (c.bias === "BEAR") { score -= 14; reasons.push(`약세 캔들: ${c.name}`); break; }
    }
    for (const cp of (pa.chartPatterns || [])) {
      if (cp.bias === "BEAR") { score -= 16; reasons.push(`하락 패턴: ${cp.name}`); break; }
    }

    // 4) 주봉 · 일봉 · 장중(분봉 VWAP · 체결강도 · 호가) 3중 일치 + 수급 · 레짐 반영
    const str = intraday && intraday.str;
    const ob = intraday && intraday.ob;
    let intraState = "NONE", intraText = "조회중/장마감";
    if (str) {
      const obBuyPct = (ob && (ob.totalSell + ob.totalBuy) > 0) ? Math.round((ob.totalBuy / (ob.totalSell + ob.totalBuy)) * 100) : null;
      if (str.aboveVwap && str.strength >= 102) {
        intraState = "BULL";
        intraText = `VWAP↑ · 체결 ${Math.round(str.strength)}%`;
        score += str.strength >= 118 ? 11 : 7;
      } else if (str.strength <= 86 || (!str.aboveVwap && str.vwapGapPct <= -1.0)) {
        intraState = "BEAR";
        intraText = `${!str.aboveVwap ? "VWAP↓ · " : ""}체결 ${Math.round(str.strength)}%`;
        score -= 16;
        blockedByIntraday = true;
        reasons.push(`장중 수급 약세(${intraText}) — 오후 종가 안착 확인 전 진입 보류`);
      } else {
        intraState = "NEUTRAL";
        intraText = `체결 ${Math.round(str.strength)}%`;
      }
      if (obBuyPct !== null && obBuyPct <= 30 && str.strength < 95) {
        score -= 5;
      }
    }

    const dailyBull = analysis.stage === 2 || (cur >= ma20 && analysis.stage !== 4);
    const wallOk = !blockedByWall;
    const mtfChecks = [
      { label: "주봉추세", state: analysis.weeklyBull ? "BULL" : "NEUTRAL", text: analysis.weeklyBull ? "정배열" : "중립/조정" },
      { label: "일봉구조", state: dailyBull ? "BULL" : "BEAR", text: dailyBull ? "20일선↑" : "약세/이탈" },
      { label: "장중VWAP", state: intraState === "NONE" ? "NEUTRAL" : intraState, text: intraText },
      { label: "매물벽여유", state: wallOk ? "BULL" : "BEAR", text: wallOk ? (tp.realRR !== null ? `손익비 ${tp.realRR}:1` : "상단열림") : `+${tp.roomToWallPct}% 저항` }
    ];
    const mtfAligned3 = analysis.weeklyBull && dailyBull && intraState === "BULL" && wallOk;
    if (mtfAligned3) {
      score += 6;
      reasons.unshift("주봉·일봉·장중 VWAP 3중 정렬 + 상단 매물벽 여유 확보");
    }

    if (prob) {
      if (prob.upProb >= 65 && prob.expectedValuePct > 1.2) score += 12;
      else if (prob.upProb <= 42) score -= 18;
    }
    const ms = analysis.majorSupply || null;
    let blockedByMajorBomb = false;
    if (ms && ms.majorAvgPrice > 0) {
      if (ms.state === "SWEET_SPOT") {
        score += 10;
        reasons.unshift(`외인·기관 추정평단(${ms.majorAvgPrice.toLocaleString()}원, ${ms.majorGapPct >= 0 ? "+" : ""}${ms.majorGapPct}%) 지지 구간`);
      } else if (ms.state === "PROFIT_BOMB") {
        score -= 18;
        blockedByMajorBomb = true;
        reasons.unshift(`외인·기관 추정평단(${ms.majorAvgPrice.toLocaleString()}원) 대비 +${ms.majorGapPct}% 차익출회 경계`);
      } else if (ms.state === "BROKEN") {
        score -= 8;
      }
    }
    if (analysis.instMcapPct !== null && analysis.instMcapPct !== undefined) {
      if (analysis.instMcapPct >= 0.3) score += 8;
      else if (analysis.instMcapPct <= -0.3) { score -= 10; reasons.push("외인·기관 순매도 이탈"); }
    }
    if (marketRegime && marketRegime.signal === "RED") { score -= 14; reasons.push("시장 약세 레짐(RED) 유의"); }

    const clamped = Math.max(-100, Math.min(100, Math.round(score)));
    const gaugePct = Math.round(((clamped + 100) / 200) * 100);

    const limitBandTxt = (tp.optimalLimitLow && tp.optimalLimitHigh)
      ? `${tp.optimalLimitLow.toLocaleString()}~${tp.optimalLimitHigh.toLocaleString()}원`
      : `${ma20.toLocaleString()}원 부근`;
    const trigTxt = tp.breakoutTrigger ? `${tp.breakoutTrigger.toLocaleString()}원` : (pa.resist1 ? `${pa.resist1.toLocaleString()}원` : "전고점");

    let zone = "WAIT_HOLD";
    let badge = blockedByWall ? "저항 매물대 근접 · 돌파/눌림 대기"
      : blockedByIntraday ? "장중 수급 약세 · 종가 확인 대기"
      : "중립 관망 · 정밀 지정가 대기";
    let subLabel = blockedByWall
      ? `상단 매물벽(${tp.overheadWall.toLocaleString()}원) 대비 손절폭이 커서 현 가격 진입 시 실질 손익비가 불리합니다`
      : blockedByIntraday
        ? "일봉 추세 구조는 유지 중이나 당일 분봉 VWAP·체결강도가 약세여서 종가 확인을 권장합니다"
        : "방향성 확인 구간 — 지정가 눌림 지지 또는 저항 돌파 확인 후 진입";
    let tone = "YELLOW";
    let forNewBuyer = `추격 진입 제한 · <b>눌림 지정가(${limitBandTxt})</b> 분할 대기 또는 <b>${trigTxt} 거래량 돌파</b> 확인 시 진입`;
    let forHolder = `보유 포지션은 손절선(${tp.stopLoss.toLocaleString()}원) · 트레일링(${(tp.trailingStop || ma20).toLocaleString()}원) 기준 유지`;

    if (clamped >= 38 && !isOverheated && !blockedByWall && !blockedByIntraday && !blockedByMajorBomb) {
      zone = "STRONG_BUY";
      badge = mtfAligned3 ? "적극 매수 유효 구간 (3중 MTF 정렬)" : "적극 매수 유효 구간";
      subLabel = tp.isChasing
        ? `추세는 강하나 단기 지지 대비 +${tp.chaseGapPct}% 이격되어 일괄 진입보다 분할 지정가 대응 권장`
        : (ms && ms.state === "SWEET_SPOT"
            ? `외인·기관 추정평단(${ms.majorAvgPrice.toLocaleString()}원) 지지 + 상단 매물벽 여유가 검증된 우위 구간`
            : "추세 · 패턴 타점 · 실질 손익비가 모두 검증된 진입 우위 구간");
      tone = "BUY";
      forNewBuyer = tp.isChasing
        ? `현재가 일괄 추격 대신 <b>1차 30% 선진입 + 잔여 눌림 지정가(${limitBandTxt})</b> 대기 (손절 ${tp.stopLoss.toLocaleString()}원 준수)`
        : `기준 진입가 <b>${tp.entryPrice.toLocaleString()}원</b> (또는 지정가 ${limitBandTxt}) 분할 매수 유효 · 손절 ${tp.stopLoss.toLocaleString()}원(-${tp.riskPct}%)`;
      forHolder = `추세 강화 구간 · 방어선을 평단/트레일링(${(tp.trailingStop || ma20).toLocaleString()}원)으로 상향하며 보유`;
    } else if (clamped >= 15 && !isOverheated && !blockedByWall && !blockedByMajorBomb) {
      zone = "BUY_SPLIT";
      badge = blockedByIntraday ? "눌림 분할 대기 (장중 VWAP 회복 확인)" : "분할 매수 진입 구간 (초입/눌림)";
      subLabel = "상승 우위 구조이나 일괄 진입보다 지정가 2~3분할 매수를 권장합니다";
      tone = "BUY_SOFT";
      forNewBuyer = `<b>최적 눌림 지정가(${limitBandTxt})</b>에 2~3분할 대기하거나, 당일 VWAP·거래량 회복 확인 시 진입`;
      forHolder = `20일선(${ma20.toLocaleString()}원) 지지 유지 중이므로 1차 목표(${tp.target1.toLocaleString()}원)까지 보유`;
    } else if (blockedByMajorBomb || isOverheated || (clamped <= -15 && clamped > -40 && cur >= ma20)) {
      zone = "TAKE_PROFIT";
      badge = blockedByMajorBomb ? "메이저 차익출회 경계 · 분할 익절 구간" : "차익 실현 · 추격 제한 구간";
      subLabel = blockedByMajorBomb
        ? `외인·기관 평균 매수단가(${ms.majorAvgPrice.toLocaleString()}원) 대비 +${ms.majorGapPct}% 이격되어 차익실현 매물 출회 가능성이 높습니다`
        : "단기 과열 또는 상단 저항 도달 — 분할 차익실현 우위 구간";
      tone = "SELL_SOFT";
      forNewBuyer = `신규 추격 진입 제한 · 최소 <b>눌림 지정가(${limitBandTxt})</b>까지 기술적 조정을 대기하세요`;
      forHolder = `보유 물량의 30~50% 분할 매도로 수익 확정 후, 잔여 물량은 트레일링 스탑(${(tp.trailingStop || ma20).toLocaleString()}원) 대응`;
    } else if (clamped <= -25) {
      zone = "SELL_AVOID";
      badge = "리스크 관리 · 신규 진입 보류";
      subLabel = "하락 추세 · 핵심 지지 이탈 또는 매도 수급 우위 구간";
      tone = "SELL";
      forNewBuyer = `신규 매수 보류 · 20일선(${ma20.toLocaleString()}원) 상단으로 거래량 동반 안착 전까지 관망`;
      forHolder = `손절선(${tp.stopLoss.toLocaleString()}원) 이탈 시 원칙 청산 또는 기술적 반등 시 비중 축소로 자본 방어 우선`;
    }

    return {
      zone, score: clamped, gaugePct, badge, subLabel, tone,
      mtfChecks, mtfAligned3, blockedByWall, blockedByIntraday, blockedByMajorBomb,
      majorSupply: ms,
      forNewBuyer, forHolder,
      reasons: reasons.slice(0, 3)
    };
  }

  /**
   * 🌆 종가베팅 (15:00~15:20) 전용 적합도 평가
   * - 강한 고가 마감(종가강도 DCR 72%+, 80%+ 최상) + 양봉 + 적정 상승(+3.5~19%) + 예상 거래량 1.6배+ + 20일선 상회
   */
  function evaluateClosingBet(item) {
    if (!item || !item.rows || item.rows.length < 22) return null;
    const n = item.rows.length;
    const last = item.rows[n - 1];
    const prev = item.rows[n - 2];
    const close = last.close;
    if (close <= last.open || !prev || prev.close <= 0) return null;
    const chg = ((close / prev.close) - 1) * 100;
    if (chg < 3.0 || chg > 20.5) return null;

    const dcr = item.dcr ?? (last.high > last.low ? (close - last.low) / (last.high - last.low) : 0.5);
    if (dcr < 0.70) return null;

    const vr = item.volRatio20 || 1;
    if (vr < 1.45) return null;

    const ma20 = item.ind && item.ind.ma20 ? item.ind.ma20[n - 1] : close;
    if (ma20 && close < ma20 * 0.995) return null;

    let score = 40;
    const tags = [];
    if (dcr >= 0.88) { score += 24; tags.push(`고가마감(${Math.round(dcr * 100)}%)`); }
    else if (dcr >= 0.80) { score += 18; tags.push(`종가강도 ${Math.round(dcr * 100)}%`); }
    else { score += 10; tags.push(`윗꼬리 적음(${Math.round(dcr * 100)}%)`); }

    if (vr >= 3.0) { score += 18; tags.push(`거래량 ${vr.toFixed(1)}배 폭증`); }
    else if (vr >= 2.0) { score += 13; tags.push(`거래량 ${vr.toFixed(1)}배`); }
    else { score += 7; }

    if (item.isBreakout || item.isIgnitionBar) { score += 10; tags.push("20일 돌파·점화"); }
    if (item.leadingSector) { score += 8; tags.push("주도섹터"); }
    if (item.isRealDoubleBuy) { score += 8; tags.push("메이저동반"); }
    if (chg >= 5 && chg <= 14) score += 5;

    return {
      cbScore: Math.min(100, Math.round(score)),
      dcrPct: Math.round(dcr * 100),
      volRatio: Math.round(vr * 10) / 10,
      chgPct: Math.round(chg * 10) / 10,
      tags: tags.slice(0, 4)
    };
  }

  /**
   * 📐 하락채널 돌파 · 수평 큰 쌍바닥 → 장기이평선(60·120·224) 전환 스캔 엔진
   * - ① 장기 하락 채널(하향 평행/수렴 고점·저점 추세선)
   * - ② 수평 지지선 쌍바닥(왼쪽 저점 vs 최근 저점 ±8.5% 이내)
   * - ③ 채널 상단 돌파 후 5·20일선 상향 회전 (초입 EARLY)
   * - ④ 60/120/224일 장기이평선 상향 돌파 · 계단식 상승 전환 (전환 TURN)
   */
  function analyzeFallingChannelBottom(meta, rows) {
    if (!rows || rows.length < 100) return null;
    const n = rows.length;
    const last = rows[n - 1];
    const close = last.close;
    if (!close || close < 500) return null;

    const ma5 = tailSma(rows, 5);
    const ma20 = tailSma(rows, 20);
    const ma20Prev5 = tailSma(rows, 20, 5);
    const ma60 = tailSma(rows, 60);
    const ma120 = n >= 120 ? tailSma(rows, 120) : ma60;
    const ma224 = n >= 224 ? tailSma(rows, 224) : ma120;
    if (!ma5 || !ma20 || !ma60 || !ma20Prev5) return null;

    // 20일 평균 거래량 3,000주 미만 초저유동성 왜곡 제외
    let vol20 = 0;
    for (let i = n - 20; i < n; i++) vol20 += (rows[i].volume || 0);
    vol20 /= 20;
    if (vol20 < 3000) return null;

    // [1] 최근 220봉 내 왼쪽 바닥(leftLow)과 오른쪽(최근) 바닥(rightLow) 탐색
    const look = Math.min(n - 5, 220);
    const startIdx = n - look;
    const recentWinStart = Math.max(startIdx + 25, n - 55);

    let rightLow = Infinity, rightLowIdx = n - 10;
    for (let i = recentWinStart; i < n - 1; i++) {
      if (rows[i].low > 0 && rows[i].low < rightLow) {
        rightLow = rows[i].low;
        rightLowIdx = i;
      }
    }
    if (!isFinite(rightLow) || rightLow <= 0) return null;

    // 현재가가 이미 바닥 대비 너무 멀리(+95% 초과) 날아간 종목 또는 바닥 이탈 하락 진행 중 제외
    const riseFromBottomPct = ((close / rightLow) - 1) * 100;
    if (riseFromBottomPct < 3.0 || riseFromBottomPct > 95) return null;
    if (close < ma20 * 0.985) return null; // 20일선 회복/지지 필수

    // 왼쪽 바닥: rightLowIdx보다 최소 25봉~최대 170봉 앞 구간에서 유사한 수평 저점 탐색
    const leftSearchEnd = Math.max(startIdx + 5, rightLowIdx - 22);
    const leftSearchStart = Math.max(startIdx, rightLowIdx - 170);
    let leftLow = Infinity, leftLowIdx = -1;
    for (let i = leftSearchStart; i < leftSearchEnd; i++) {
      if (rows[i].low > 0 && rows[i].low < leftLow) {
        leftLow = rows[i].low;
        leftLowIdx = i;
      }
    }
    if (leftLowIdx < 0 || !isFinite(leftLow)) return null;

    // 수평 쌍바닥 정합성 (±9.5% 이내 유사 저점)
    const lowDiffPct = Math.abs((rightLow - leftLow) / Math.min(leftLow, rightLow)) * 100;
    if (lowDiffPct > 9.5) return null;

    // 두 바닥 사이의 중간 반등 고점 (W자 쌍바닥 넥라인 / 채널 상단 기준)
    let midHigh = 0, midHighIdx = leftLowIdx;
    for (let i = leftLowIdx + 3; i < rightLowIdx - 3; i++) {
      if (rows[i].high > midHigh) { midHigh = rows[i].high; midHighIdx = i; }
    }
    const bouncePct = midHigh > 0 ? ((midHigh / Math.max(leftLow, rightLow)) - 1) * 100 : 0;
    if (bouncePct < 7.0) return null; // 평평한 무변동 횡보 제외

    // [2] 하락 채널 검증: midHighIdx ~ rightLowIdx 구간 고점들의 선형회귀 기울기가 음수(하락)
    const chStart = midHighIdx;
    const chEnd = rightLowIdx;
    const chLen = chEnd - chStart + 1;
    if (chLen < 12) return null;
    let sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (let i = chStart; i <= chEnd; i++) {
      const x = i - chStart;
      const y = rows[i].high;
      sx += x; sy += y; sxy += x * y; sxx += x * x;
    }
    const denom = chLen * sxx - sx * sx;
    if (denom <= 0) return null;
    const slope = (chLen * sxy - sx * sy) / denom;
    const intercept = (sy - slope * sx) / chLen;
    // 하락 기울기(채널 전체 기간 동안 최소 -3% 이상 하락) 확인
    const slopeDropPct = ((slope * chLen) / Math.max(1, intercept)) * 100;
    if (slopeDropPct > -2.5) return null;

    // 오늘 가격에서 연장한 하락 채널 상단 저항선 돌파 여부
    const chUpperNow = intercept + slope * (n - 1 - chStart);
    const brokeChannel = close >= Math.min(midHigh, Math.max(chUpperNow, rightLow * 1.04)) * 0.99;
    if (!brokeChannel) return null;

    // [3] 이평선 회전 & 장기선 돌파 판별
    const ma20Rising = ma20 >= ma20Prev5 * 0.998;
    const shortBull = ma5 >= ma20 * 0.995;
    if (!ma20Rising && !shortBull) return null;

    const above60 = close >= ma60;
    const above120 = close >= ma120;
    const above224 = close >= ma224;
    const maCrossCount = (above60 ? 1 : 0) + (above120 ? 1 : 0) + (above224 ? 1 : 0);

    // 단계 분류
    const isTurn = above60 && above120 && ma224 && above224 && ma5 > ma20;
    const phase = isTurn ? "TURN" : "EARLY";
    const phaseLabel = isTurn ? "장기선 정배열 전환" : "추세돌파 초입";

    // 점수 산출 (0~100)
    let score = 42;
    const signals = [];
    if (lowDiffPct <= 3.5) { score += 16; signals.push(`정밀 쌍바닥(오차 ${lowDiffPct.toFixed(1)}%)`); }
    else if (lowDiffPct <= 6.5) { score += 11; signals.push(`수평 쌍바닥(${lowDiffPct.toFixed(1)}%)`); }
    else { score += 6; signals.push("유사 이중바닥"); }

    if (slopeDropPct <= -12) { score += 12; signals.push(`하락채널 돌파(${Math.round(slopeDropPct)}%)`); }
    else { score += 8; signals.push("하락채널 돌파"); }

    if (maCrossCount === 3) { score += 14; signals.push("60·120·224선 모두 돌파"); }
    else if (maCrossCount === 2) { score += 10; signals.push("장기선 2개 돌파"); }
    else if (maCrossCount === 1) { score += 5; signals.push("60일선 돌파"); }

    if (ma5 > ma20 && ma20Rising) { score += 10; signals.push("5·20선 우상향 회전"); }
    if (riseFromBottomPct >= 8 && riseFromBottomPct <= 45) { score += 8; signals.push(`바닥比 +${riseFromBottomPct.toFixed(0)}%`); }

    const finalScore = Math.min(100, Math.round(score));
    if (finalScore < 65) return null;

    return {
      code: meta.code,
      name: meta.name,
      market: meta.market,
      closePrice: Math.round(close),
      changeRate: meta.changeRate || 0,
      marketCapEok: meta.marketCapEok || 0,
      tradingValueEok: Math.round((meta.tradingValueEok || 0) * 10) / 10,
      accumScore: finalScore,
      phase,
      phaseLabel,
      leftLow: Math.round(leftLow),
      rightLow: Math.round(rightLow),
      lowDiffPct: Math.round(lowDiffPct * 10) / 10,
      riseFromBottomPct: Math.round(riseFromBottomPct * 10) / 10,
      bouncePct: Math.round(bouncePct * 10) / 10,
      maCrossCount,
      signals: signals.slice(0, 5)
    };
  }

  window.SwingEngine = {
    isWebMode: _isWebMode,
    clearCache,
    roundKrxPrice,
    tailSma,
    getIntradayVolumeMultiplier,
    evaluateClosingBet,
    analyzeFallingChannelBottom,
    fetchStockUniverse,
    fetchAllKrxStocks,
    analyzeWhaleAccumulation,
    searchAutocomplete,
    searchSingleStock,
    fetchBasicMeta,
    fetchOhlcv,
    fetchTimeframeChart,
    fetchFuturesRealtime,
    fetchIndexInvestors,
    fetchAskingPrice,
    fetchTradeStrength,
    runApiDiagnostics,
    fetchGlobalMacro,
    fetchMarketNews,
    fetchStockNews,
    fetchLeadingSectors,
    fetchSectorStocks,
    classifySectorLeadersAndFollowers,
    fetchConsensusAndResearch,
    buildHoldingAdvisor,
    analyzePriceAction,
    computeChartSignals,
    computeChartProbability,
    computeQuantForecast,
    computeHorizonOutlook,
    computeBuySellZone,
    buildMarketFilterMap,
    runSwingBacktest,
    runPortfolioBacktest,
    computeIndicators,
    computeWeeklyTrend,
    fetchSupplyDemand,
    fetchFundamentals,
    computeRsRawScore,
    computeUniverseRsRatings,
    analyzeMarketIndex,
    analyzeStock,
    runPool
  };
})();
