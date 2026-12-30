/**
 * LDH투자 Private Quant MTS v6.0 — 인터랙티브 캔들차트 렌더러 (chart.js)
 * ------------------------------------------------------------------------------------
 * - 터치 UX: 가로 스와이프 = 차트 이동 / 세로 스크롤 = 페이지 이동 / 핀치 줌 / 십자선(Crosshair)
 * - 기본 추세 오버레이: 5·10·20·60·120·224 이동평균선, 볼린저밴드, 일목균형표 미래 26봉 선행 구름대
 * - 분봉 오버레이: 당일 VWAP(거래량가중평균가) + 전일 종가 기준선
 * - 정밀 타점 시각화: 종목별 변동성(ATR·ADR) 맞춤 매수(▲)/매도(▼) 시그널 + 기술적 지지 밴드
 * - 시나리오 & 검증: 우측 여백 [예측경로] 강세/중립/약세 팬 + 1년 백테스트 진입/청산 타점 + 매물대(VP)
 * - 파동 & 보유선: 다우(HH/HL) 추세선 · 피보나치 되돌림 · 보유 평단/손절/목표가 수평 가이드라인
 */

(function () {
  class MobileCandlestickChart {
    constructor(canvas, hudEl, onModeChange) {
      this.canvas = canvas;
      this.hudEl = hudEl;
      this.onModeChange = onModeChange;

      this.rows = [];
      this.ind = null;
      this.tradePlan = null;
      this.priceAction = null;
      this.chartSignals = null;
      this.forecastPath = null;
      this.meta = null;
      this.timeframe = "day";
      this.backtestTrades = [];
      this.myBuyPrice = null;
      this.myStopLoss = null;
      this.myTarget1 = null;

      this.visibleCount = 75;
      this.rightOffset = 0;

      // 오버레이 옵션
      this.oscMode = "RSI";
      this.showMa = true;
      this.showBb = true;
      this.showCloud = true;
      this.showLevels = true;
      this.showFibo = false;
      this.showVolProfile = false;
      this.showSr = false;
      this.showWave = false;
      this.showSignals = true;
      this.showForecast = true;
      this.showBacktest = false;
      this.showVwap = true;

      // 십자선 & 제스처 상태
      this.crosshairMode = false;
      this.crossIdx = -1;
      this.crossY = -1;
      this._dragging = false;
      this._moved = false;
      this._gestureAxis = null; // "x" | "y" | null
      this._dragStartX = 0;
      this._dragStartY = 0;
      this._dragOrigOffset = 0;
      this._pinchStartDist = 0;
      this._pinchOrigCount = 75;
      this._layout = null;

      this._bindEvents();
    }

    setData({ rows, ind, tradePlan, priceAction, chartSignals, forecastPath, meta, timeframe, backtestTrades, myBuyPrice, myStopLoss, myTarget1 }) {
      this.rows = rows || [];
      this.ind = ind || null;
      this.tradePlan = tradePlan || null;
      if (priceAction !== undefined) this.priceAction = priceAction || null;
      if (chartSignals !== undefined) this.chartSignals = chartSignals || null;
      if (forecastPath !== undefined) this.forecastPath = forecastPath || null;
      this.meta = meta || null;
      this.timeframe = timeframe || "day";
      if (backtestTrades !== undefined) this.backtestTrades = backtestTrades || [];
      if (myBuyPrice !== undefined) this.myBuyPrice = myBuyPrice || null;
      if (myStopLoss !== undefined) this.myStopLoss = myStopLoss || null;
      if (myTarget1 !== undefined) this.myTarget1 = myTarget1 || null;
      this.visibleCount = Math.min(Math.max(30, this.rows.length), Math.max(35, Math.min(120, this.visibleCount || 75)));
      this.rightOffset = 0;
      this.crossIdx = -1;
      this.crossY = -1;
      this.draw();
    }

    setCrosshairMode(on) {
      this.crosshairMode = !!on;
      if (!this.crosshairMode) {
        this.crossIdx = -1;
        this.crossY = -1;
      } else if (this.rows.length) {
        this.crossIdx = Math.max(0, this.rows.length - 1 - this.rightOffset);
        this.crossY = -1;
      }
      this.draw();
    }

    zoom(factor) {
      if (!this.rows.length) return;
      const next = Math.round(this.visibleCount * factor);
      this.visibleCount = Math.max(18, Math.min(Math.min(260, this.rows.length), next));
      this._clampOffset();
      this.draw();
    }

    resetView() {
      this.visibleCount = Math.min(Math.max(35, this.rows.length), 75);
      this.rightOffset = 0;
      this.crossIdx = -1;
      this.crossY = -1;
      this.crosshairMode = false;
      if (this.onModeChange) this.onModeChange(false);
      this.draw();
    }

    _clampOffset() {
      const maxOff = Math.max(0, this.rows.length - this.visibleCount);
      this.rightOffset = Math.max(0, Math.min(maxOff, Math.round(this.rightOffset)));
    }

    _updateCrosshairAt(clientX, clientY) {
      if (!this._layout || !this.rows.length) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const { plotLeft, plotW, start, end, totalSlots } = this._layout;
      const clampedX = Math.max(plotLeft, Math.min(plotLeft + plotW, x));
      const rel = (clampedX - plotLeft) / plotW;
      const idx = Math.max(start, Math.min(end, start + Math.floor(rel * totalSlots)));
      this.crossIdx = idx;
      this.crossY = y;
      this.draw();
    }

    _bindEvents() {
      const c = this.canvas;

      c.addEventListener("touchstart", (e) => {
        if (!this.rows.length) return;
        if (e.touches.length === 2) {
          this._dragging = false;
          this._gestureAxis = "pinch";
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          this._pinchStartDist = Math.hypot(dx, dy);
          this._pinchOrigCount = this.visibleCount;
          return;
        }
        if (e.touches.length === 1) {
          const t = e.touches[0];
          this._moved = false;
          this._gestureAxis = null;
          this._dragStartX = t.clientX;
          this._dragStartY = t.clientY;
          if (this.crosshairMode) {
            this._updateCrosshairAt(t.clientX, t.clientY);
          } else {
            this._dragging = true;
            this._dragOrigOffset = this.rightOffset;
          }
        }
      }, { passive: true });

      c.addEventListener("touchmove", (e) => {
        if (!this.rows.length) return;
        if (e.touches.length === 2 && this._pinchStartDist > 10) {
          e.preventDefault();
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          const dist = Math.hypot(dx, dy);
          const ratio = this._pinchStartDist / Math.max(10, dist);
          this.visibleCount = Math.max(18, Math.min(Math.min(260, this.rows.length), Math.round(this._pinchOrigCount * ratio)));
          this._clampOffset();
          this.draw();
          return;
        }
        if (e.touches.length === 1) {
          const t = e.touches[0];
          if (this.crosshairMode) {
            e.preventDefault();
            this._updateCrosshairAt(t.clientX, t.clientY);
            return;
          }
          if (this._dragging && this._layout) {
            const dx = t.clientX - this._dragStartX;
            const dy = t.clientY - this._dragStartY;
            // 방향 잠금: 가로 이동이면 차트 팬, 세로 이동이면 페이지 스크롤 허용!
            if (!this._gestureAxis && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
              this._gestureAxis = Math.abs(dx) >= Math.abs(dy) ? "x" : "y";
            }
            if (this._gestureAxis === "x") {
              this._moved = true;
              e.preventDefault();
              const barsPerPx = this._layout.totalSlots / Math.max(1, this._layout.plotW);
              this.rightOffset = this._dragOrigOffset + Math.round(dx * barsPerPx);
              this._clampOffset();
              this.crossIdx = -1;
              this.crossY = -1;
              this.draw();
            } else if (this._gestureAxis === "y") {
              this._moved = true; // 세로 스크롤 중에는 탭 십자선 미발동
            }
          }
        }
      }, { passive: false });

      c.addEventListener("touchend", (e) => {
        if (!this.crosshairMode && this._dragging && !this._moved && e.changedTouches.length === 1) {
          const t = e.changedTouches[0];
          this._updateCrosshairAt(t.clientX, t.clientY);
        }
        this._dragging = false;
        this._gestureAxis = null;
        this._pinchStartDist = 0;
      });

      // PC 마우스 지원
      c.addEventListener("mousedown", (e) => {
        if (!this.rows.length) return;
        this._moved = false;
        if (this.crosshairMode) {
          this._updateCrosshairAt(e.clientX, e.clientY);
        } else {
          this._dragging = true;
          this._dragStartX = e.clientX;
          this._dragOrigOffset = this.rightOffset;
        }
      });
      window.addEventListener("mousemove", (e) => {
        if (!this.rows.length) return;
        if (this.crosshairMode && e.buttons === 1) {
          this._updateCrosshairAt(e.clientX, e.clientY);
        } else if (this._dragging && this._layout) {
          const dx = e.clientX - this._dragStartX;
          if (Math.abs(dx) > 3) this._moved = true;
          const barsPerPx = this._layout.totalSlots / Math.max(1, this._layout.plotW);
          this.rightOffset = this._dragOrigOffset + Math.round(dx * barsPerPx);
          this._clampOffset();
          this.draw();
        }
      });
      window.addEventListener("mouseup", (e) => {
        if (this._dragging && !this._moved && e.target === c) {
          this._updateCrosshairAt(e.clientX, e.clientY);
        }
        this._dragging = false;
      });
      c.addEventListener("wheel", (e) => {
        if (!this.rows.length) return;
        e.preventDefault();
        this.zoom(e.deltaY > 0 ? 1.18 : 0.84);
      }, { passive: false });
    }

    _drawAxisRibbon(ctx, xRightEdge, yCenter, w, h, bgColor, line1, line2) {
      const tip = 6;
      const x0 = xRightEdge;
      const y0 = yCenter - h / 2;
      ctx.save();
      ctx.fillStyle = bgColor;
      ctx.beginPath();
      ctx.moveTo(x0, yCenter);
      ctx.lineTo(x0 + tip, y0);
      ctx.lineTo(x0 + w, y0);
      ctx.lineTo(x0 + w, y0 + h);
      ctx.lineTo(x0 + tip, y0 + h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = "#FFFFFF";
      ctx.textAlign = "center";
      const fontStack = '"Pretendard Variable", Pretendard, -apple-system, sans-serif';
      if (line2) {
        ctx.font = `700 9.5px ${fontStack}`;
        ctx.fillText(line1, x0 + tip + (w - tip) / 2, yCenter - 1.5);
        ctx.font = `700 8.5px ${fontStack}`;
        ctx.fillText(line2, x0 + tip + (w - tip) / 2, yCenter + 8.5);
      } else {
        ctx.font = `700 9.5px ${fontStack}`;
        ctx.fillText(line1, x0 + tip + (w - tip) / 2, yCenter + 3.5);
      }
      ctx.restore();
    }

    _fmtVol(v) {
      if (v >= 1e6) return (v / 1e6).toFixed(1) + "M";
      if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
      return String(Math.round(v));
    }

    draw() {
      const canvas = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cssW = canvas.clientWidth || 340;
      const cssH = canvas.clientHeight || 410;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);

      const isDark = document.body.classList.contains("dark");
      const fontStack = '"Pretendard Variable", Pretendard, -apple-system, sans-serif';
      const bgClr = isDark ? "#0D1522" : "#FFFFFF";
      const axisSepClr = isDark ? "#25354D" : "#E4E8F0";
      const gridClr = isDark ? "#172336" : "#F2F4F8";
      const txtClr = isDark ? "#94A3B8" : "#667085";
      const tagBgClr = isDark ? "rgba(13, 21, 34, 0.90)" : "rgba(255, 255, 255, 0.92)";
      const upClr = isDark ? "#F97066" : "#D92D20";
      const downClr = isDark ? "#53B1FD" : "#175CD3";

      ctx.fillStyle = bgClr;
      ctx.fillRect(0, 0, cssW, cssH);

      if (!this.rows.length || !this.ind) {
        ctx.fillStyle = txtClr;
        ctx.font = `13px ${fontStack}`;
        ctx.textAlign = "center";
        ctx.fillText("종목발굴 리스트에서 종목을 선택해 주세요", cssW / 2, cssH / 2);
        return;
      }

      const rows = this.rows;
      const ind = this.ind;
      const n = rows.length;
      const count = Math.min(n, this.visibleCount);
      this._clampOffset();
      const end = n - 1 - this.rightOffset;
      const start = Math.max(0, end - count + 1);
      const actualCount = end - start + 1;

      // 일목 미래 구름대 또는 미래 예상 경로 표시 여백 (우측 빈 공간에만 그려 캔들 가림 0%)
      const hasFutureCloud = this.showCloud && ind.futureSpanA && ind.futureSpanA.length;
      const hasForecast = this.showForecast && this.timeframe === "day" && this.forecastPath;
      const futureBars = (this.rightOffset === 0 && (hasFutureCloud || hasForecast))
        ? Math.min(14, Math.max(8, Math.round(actualCount * 0.15))) : 0;
      const totalSlots = actualCount + futureBars;

      const padL = 6, padR = 66, padT = 18, padB = 20;
      const plotW = cssW - padL - padR;
      const totalH = cssH - padT - padB;
      const priceH = totalH * 0.56;
      const volTop = padT + priceH + 10;
      const volH = totalH * 0.16;
      const oscTop = volTop + volH + 12;
      const oscH = totalH - priceH - volH - 22;

      this._layout = { plotLeft: padL, plotW, padT, priceH, volTop, volH, oscTop, oscH, start, end, count: actualCount, totalSlots };
      const xOf = (idx) => padL + ((idx - start + 0.5) / totalSlots) * plotW;

      let yMin = Infinity, yMax = -Infinity;
      let visHi = -Infinity, visHiIdx = start;
      let visLo = Infinity, visLoIdx = start;
      for (let i = start; i <= end; i++) {
        if (rows[i].low < yMin) yMin = rows[i].low;
        if (rows[i].high > yMax) yMax = rows[i].high;
        if (rows[i].high > visHi) { visHi = rows[i].high; visHiIdx = i; }
        if (rows[i].low < visLo) { visLo = rows[i].low; visLoIdx = i; }
        if (this.showBb) {
          if (ind.bbLower[i] && ind.bbLower[i] < yMin) yMin = ind.bbLower[i];
          if (ind.bbUpper[i] && ind.bbUpper[i] > yMax) yMax = ind.bbUpper[i];
        }
      }
      if (this.showLevels && this.tradePlan && this.timeframe === "day") {
        yMin = Math.min(yMin, this.tradePlan.stopLoss * 0.992);
        yMax = Math.max(yMax, this.tradePlan.target1 * 1.01);
      }
      const yPad = Math.max((yMax - yMin) * 0.08, 1);
      yMin -= yPad; yMax += yPad;
      const yPrice = (v) => padT + (1 - (v - yMin) / (yMax - yMin)) * priceH;
      const priceOfY = (y) => yMax - ((y - padT) / priceH) * (yMax - yMin);

      // 우측 축 구분선
      ctx.strokeStyle = axisSepClr;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL + plotW, padT - 6);
      ctx.lineTo(padL + plotW, oscTop + oscH);
      ctx.stroke();

      // 가격 가로 그리드 & 눈금
      ctx.strokeStyle = gridClr;
      ctx.fillStyle = txtClr;
      ctx.font = "10px sans-serif";
      ctx.textAlign = "left";
      for (let g = 0; g <= 4; g++) {
        const y = padT + (g / 4) * priceH;
        const val = yMax - (g / 4) * (yMax - yMin);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
        ctx.fillText(Math.round(val).toLocaleString(), padL + plotW + 6, y + 3);
      }

      // 0) [매수·매도] 칩 ON 시: 조정 가능 위치(눌림목 밴드)를 캔들 뒤쪽 배경에만 연하게 표시 (차트 가림 제거)
      if (this.showSignals && this.timeframe === "day" && this.chartSignals) {
        const pz = this.chartSignals.pullbackZone;
        if (pz && pz.top > pz.bottom && pz.top >= yMin && pz.bottom <= yMax) {
          const yTop = Math.max(padT, yPrice(pz.top));
          const yBot = Math.min(padT + priceH, yPrice(pz.bottom));
          const bandX = padL + plotW * 0.68;
          const bandW = plotW * 0.32;
          ctx.fillStyle = isDark ? "rgba(16, 185, 129, 0.10)" : "rgba(16, 185, 129, 0.08)";
          ctx.fillRect(bandX, yTop, bandW, Math.max(3, yBot - yTop));
          ctx.strokeStyle = isDark ? "rgba(52, 211, 153, 0.42)" : "rgba(5, 150, 105, 0.36)";
          ctx.lineWidth = 0.9;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(bandX, yTop); ctx.lineTo(padL + plotW, yTop);
          ctx.moveTo(bandX, yBot); ctx.lineTo(padL + plotW, yBot);
          ctx.stroke();
          ctx.setLineDash([]);
          // 우측 가격축 경계에 얇은 녹색 가이드 막대 표시
          ctx.fillStyle = "#10B981";
          ctx.fillRect(padL + plotW - 2, yTop, 3, Math.max(3, yBot - yTop));
          // 텍스트 라벨은 캔들 영역 밖(최상단 여백)에 표시해 차트를 가리지 않음
          ctx.fillStyle = isDark ? "#32D583" : "#067647";
          ctx.font = `700 9.5px ${fontStack}`;
          ctx.textAlign = "left";
          ctx.fillText(`● 지지밴드 ${pz.bottom.toLocaleString()}~${pz.top.toLocaleString()}`, padL + 2, 11);
        }
      }

      // 1) 일목균형표 구름대 (현재 + 미래 26봉 선행 구름대!)
      if (this.showCloud) {
        const drawCloudSeg = (x0, a0, b0, x1, a1, b1, isFuture) => {
          if (a0 == null || b0 == null || a1 == null || b1 == null) return;
          const up = a1 >= b1;
          ctx.fillStyle = up
            ? (isFuture ? "rgba(16,185,129,0.18)" : "rgba(16,185,129,0.13)")
            : (isFuture ? "rgba(225,29,72,0.14)" : "rgba(225,29,72,0.10)");
          ctx.beginPath();
          ctx.moveTo(x0, yPrice(a0));
          ctx.lineTo(x1, yPrice(a1));
          ctx.lineTo(x1, yPrice(b1));
          ctx.lineTo(x0, yPrice(b0));
          ctx.closePath();
          ctx.fill();
        };
        for (let i = start + 1; i <= end; i++) {
          drawCloudSeg(xOf(i - 1), ind.spanA[i - 1], ind.spanB[i - 1], xOf(i), ind.spanA[i], ind.spanB[i], false);
        }
        if (futureBars > 0) {
          let prevX = xOf(end), prevA = ind.spanA[end], prevB = ind.spanB[end];
          for (let f = 0; f < futureBars; f++) {
            const curX = xOf(end + 1 + f);
            const curA = ind.futureSpanA[f], curB = ind.futureSpanB[f];
            drawCloudSeg(prevX, prevA, prevB, curX, curA, curB, true);
            prevX = curX; prevA = curA; prevB = curB;
          }
        }
      }

      // 2) 피보나치 되돌림
      if (this.showFibo && visHi > visLo) {
        const diff = visHi - visLo;
        const fibs = [
          [0.0, "#64748B", "0%"],
          [0.236, "#0284C7", "23.6%"],
          [0.382, "#059669", "38.2%"],
          [0.5, "#D97706", "50.0%"],
          [0.618, "#E11D48", "61.8%"],
          [0.786, "#7C3AED", "78.6%"],
          [1.0, "#64748B", "100%"]
        ];
        const y382 = yPrice(visHi - diff * 0.382);
        const y618 = yPrice(visHi - diff * 0.618);
        ctx.fillStyle = "rgba(245, 158, 11, 0.07)";
        ctx.fillRect(padL, Math.min(y382, y618), plotW, Math.abs(y618 - y382));
        for (const [ratio, clr, lbl] of fibs) {
          const pVal = visHi - diff * ratio;
          const y = yPrice(pVal);
          ctx.strokeStyle = clr;
          ctx.lineWidth = ratio === 0.5 || ratio === 0.618 ? 1.15 : 0.85;
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = tagBgClr;
          ctx.fillRect(padL + 2, y - 10, 92, 11);
          ctx.fillStyle = clr;
          ctx.font = `700 9px ${fontStack}`;
          ctx.textAlign = "left";
          ctx.fillText(`Fib ${lbl} ${Math.round(pVal).toLocaleString()}`, padL + 4, y - 1.5);
        }
      }

      // 2-B) 가격대별 매물대 (Volume Profile · POC 강조)
      if (this.showVolProfile && visHi > visLo) {
        const bins = 18;
        const binVol = new Array(bins).fill(0);
        const step = (visHi - visLo) / bins;
        for (let i = start; i <= end; i++) {
          const tp = (rows[i].high + rows[i].low + rows[i].close) / 3;
          const b = Math.max(0, Math.min(bins - 1, Math.floor((tp - visLo) / step)));
          binVol[b] += rows[i].volume || 0;
        }
        let maxBinVol = 1, pocIdx = 0;
        for (let b = 0; b < bins; b++) {
          if (binVol[b] > maxBinVol) { maxBinVol = binVol[b]; pocIdx = b; }
        }
        const maxBarW = plotW * 0.28;
        for (let b = 0; b < bins; b++) {
          if (binVol[b] <= 0) continue;
          const pLo = visLo + b * step;
          const pHi = pLo + step;
          const yTop = yPrice(pHi);
          const yBot = yPrice(pLo);
          const bw = (binVol[b] / maxBinVol) * maxBarW;
          const isPoc = b === pocIdx;
          ctx.fillStyle = isPoc ? "rgba(197, 155, 95, 0.34)" : (isDark ? "rgba(148, 163, 184, 0.16)" : "rgba(100, 116, 139, 0.15)");
          ctx.fillRect(padL + plotW - bw, yTop, bw, Math.max(2, yBot - yTop - 1));
        }
        const pocPrice = visLo + (pocIdx + 0.5) * step;
        const yPoc = yPrice(pocPrice);
        ctx.strokeStyle = "rgba(197, 155, 95, 0.78)";
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(padL, yPoc); ctx.lineTo(padL + plotW, yPoc); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = tagBgClr;
        ctx.fillRect(padL + 2, yPoc - 10, 96, 11);
        ctx.fillStyle = isDark ? "#E5C48F" : "#9E763C";
        ctx.font = `700 9px ${fontStack}`;
        ctx.textAlign = "left";
        ctx.fillText(`POC ${Math.round(pocPrice).toLocaleString()}`, padL + 4, yPoc - 1.5);
      }

      const drawLine = (arr, color, lw = 1, dash = []) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let started = false;
        for (let i = start; i <= end; i++) {
          if (arr[i] == null) continue;
          const x = xOf(i), y = yPrice(arr[i]);
          if (!started) { ctx.moveTo(x, y); started = true; }
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
      };

      // 3) 볼린저밴드
      if (this.showBb) {
        drawLine(ind.bbUpper, "rgba(2,132,199,0.55)", 1, [3, 3]);
        drawLine(ind.bbLower, "rgba(2,132,199,0.55)", 1, [3, 3]);
      }

      // 4) 캔들스틱
      const barW = Math.max(1.8, (plotW / totalSlots) * 0.66);
      for (let i = start; i <= end; i++) {
        const r = rows[i];
        const x = xOf(i);
        const up = r.close >= r.open;
        const clr = up ? upClr : downClr;
        ctx.strokeStyle = clr;
        ctx.fillStyle = clr;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yPrice(r.high));
        ctx.lineTo(x, yPrice(r.low));
        ctx.stroke();

        const yO = yPrice(r.open), yC = yPrice(r.close);
        ctx.fillRect(x - barW / 2, Math.min(yO, yC), barW, Math.max(1.2, Math.abs(yC - yO)));
      }

      // 5) 이동평균선
      if (this.showMa) {
        drawLine(ind.ma5, "#D97706", 1.1);
        drawLine(ind.ma10, "#0EA5E9", 1.5);
        drawLine(ind.ma20, "#EC4899", 1.4);
        drawLine(ind.ma50, "#059669", 1.15);
        drawLine(ind.ma150, "#7C3AED", 1.3);
        drawLine(ind.ma200, "#EA580C", 1.3);
      }

      // 5-B) 분봉 전용 VWAP & 전일 종가선 (VWAP 칩으로 토글 가능)
      if (this.timeframe.endsWith("m")) {
        if (this.showVwap && ind.vwap) {
          drawLine(ind.vwap, "#0891B2", 1.5, [4, 2]);
          const lastVwap = ind.vwap[end];
          if (lastVwap != null && lastVwap >= yMin && lastVwap <= yMax) {
            ctx.fillStyle = "#0891B2";
            ctx.font = "bold 9px sans-serif";
            ctx.textAlign = "left";
            ctx.fillText(`VWAP ${Math.round(lastVwap).toLocaleString()}`, padL + 4, yPrice(lastVwap) - 3);
          }
        }
        if (ind.prevDayClose && ind.prevDayClose >= yMin && ind.prevDayClose <= yMax) {
          const yp = yPrice(ind.prevDayClose);
          ctx.strokeStyle = "#64748B";
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(padL, yp); ctx.lineTo(padL + plotW, yp); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "#475569";
          ctx.font = "bold 8.5px sans-serif";
          ctx.textAlign = "right";
          ctx.fillText(`전일종가 ${Math.round(ind.prevDayClose).toLocaleString()}`, padL + plotW - 4, yp - 3);
        }
      }

      // 6) 매수·손절·목표가·메이저평단 타점선 (보유종목이면 내가 설정한 손절/목표가 우선 연동!)
      if (this.showLevels && (this.myBuyPrice || (this.tradePlan && this.timeframe === "day"))) {
        const tp = this.tradePlan;
        const levels = this.myBuyPrice
          ? [
              ...(this.myTarget1 ? [[this.myTarget1, "#059669", [4, 3], "내목표"]] : []),
              ...(tp && tp.majorAvgPrice > 0 && this.timeframe === "day" ? [[tp.majorAvgPrice, "#6D28D9", [5, 3], "메이저평단"]] : []),
              ...(tp && tp.trailingStop ? [[tp.trailingStop, "#0891B2", [3, 2], "트레일"]] : []),
              ...(this.myStopLoss ? [[this.myStopLoss, "#E11D48", [4, 3], "내손절"]] : [])
            ]
          : [
              [tp.target2, "#047857", [2, 3], "2차"],
              [tp.target1, "#059669", [4, 3], "1차"],
              [tp.entryPrice, "#D97706", [5, 2], "진입"],
              ...(tp.majorAvgPrice > 0 ? [[tp.majorAvgPrice, "#6D28D9", [5, 3], "메이저평단"]] : []),
              ...(tp.trailingStop ? [[tp.trailingStop, "#0891B2", [3, 2], "트레일"]] : []),
              [tp.stopLoss, "#E11D48", [4, 3], "손절"]
            ];
        for (const [val, clr, dash, tag] of levels) {
          if (val < yMin || val > yMax) continue;
          const y = yPrice(val);
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.1;
          ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          const tagW = tag.length >= 4 ? 46 : 34;
          ctx.fillStyle = tagBgClr;
          ctx.fillRect(padL + plotW - (tagW + 2), y - 10, tagW, 10);
          ctx.fillStyle = clr;
          ctx.font = `700 9px ${fontStack}`;
          ctx.textAlign = "right";
          ctx.fillText(tag, padL + plotW - 3, y - 2);
        }
      }

      // 6-A) 핵심 지지·저항선 & 대칭폭 라인 ([지지·저항] 칩 ON 시)
      if (this.showSr && this.priceAction) {
        const pa = this.priceAction;
        const mm = pa.measuredMove;
        const srLines = [
          ...(pa.resist1 ? [[pa.resist1, upClr, [6, 3], `저항 ${pa.resist1.toLocaleString()}`]] : []),
          ...(pa.support1 ? [[pa.support1, downClr, [6, 3], `지지 ${pa.support1.toLocaleString()}`]] : []),
          ...(mm && mm.symUpTarget ? [[mm.symUpTarget, "#059669", [2, 3], `대칭↑ ${mm.symUpTarget.toLocaleString()}`]] : []),
          ...(mm && mm.symDownTarget ? [[mm.symDownTarget, "#C59B5F", [2, 3], `대칭↓ ${mm.symDownTarget.toLocaleString()}`]] : [])
        ];
        for (const [val, clr, dash, txt] of srLines) {
          if (val < yMin || val > yMax) continue;
          const y = yPrice(val);
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.25;
          ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = tagBgClr;
          ctx.fillRect(padL + 2, y - 11, 92, 11);
          ctx.fillStyle = clr;
          ctx.font = `700 9px ${fontStack}`;
          ctx.textAlign = "left";
          ctx.fillText(txt, padL + 4, y - 2);
        }
      }

      // 6-A2) [파동·추세] 칩 ON 시: ZigZag 파동 + 다우(HH/HL) + 엘리어트 참고번호 + 자동 사선 추세선
      if (this.showWave && this.timeframe === "day" && this.priceAction && this.priceAction.zigzag && this.priceAction.zigzag.length >= 2) {
        const zz = this.priceAction.zigzag;
        // 1) ZigZag 파동선
        ctx.strokeStyle = "rgba(99, 102, 241, 0.72)";
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 2]);
        ctx.beginPath();
        let zzStarted = false;
        for (const p of zz) {
          if (p.idx < start || p.idx > end) continue;
          const x = xOf(p.idx), y = yPrice(p.price);
          if (!zzStarted) { ctx.moveTo(x, y); zzStarted = true; }
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        // 2) 다우 이론 HH/HL/LH/LL + 엘리어트 참고 번호
        ctx.font = "bold 9px sans-serif";
        ctx.textAlign = "center";
        for (const p of zz) {
          if (p.idx < start || p.idx > end) continue;
          const x = xOf(p.idx), y = yPrice(p.price);
          const lbl = `${p.ew || ""}${p.dow || ""}`;
          if (!lbl) continue;
          const isHi = p.type === "H";
          ctx.fillStyle = (p.dow === "HH" || p.dow === "HL") ? "#059669" : (p.dow === "LH" || p.dow === "LL") ? "#E11D48" : "#4F46E5";
          ctx.fillText(lbl, x, isHi ? Math.max(padT + 10, y - 5) : Math.min(padT + priceH - 3, y + 11));
        }

        // 3) 자동 사선 추세선 (지지 추세선 녹색 / 저항 추세선 빨강, 우측 끝까지 연장)
        const tl = this.priceAction.trendLines;
        const drawExtLine = (pair, clr) => {
          if (!pair || pair.length < 2) return;
          const [p1, p2] = pair;
          if (p2.idx <= p1.idx) return;
          const slope = (p2.price - p1.price) / (p2.idx - p1.idx);
          const x1 = xOf(Math.max(start, p1.idx));
          const y1 = yPrice(p1.price + slope * (Math.max(start, p1.idx) - p1.idx));
          const x2 = xOf(end);
          const y2 = yPrice(p1.price + slope * (end - p1.idx));
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(x1, Math.max(padT, Math.min(padT + priceH, y1)));
          ctx.lineTo(x2, Math.max(padT, Math.min(padT + priceH, y2)));
          ctx.stroke();
        };
        if (tl) {
          drawExtLine(tl.upLine, "rgba(5, 150, 105, 0.78)");
          drawExtLine(tl.downLine, "rgba(225, 29, 72, 0.72)");
        }
      }

      // 6-A3) [매수·매도] 칩 ON 시: 차트 매수(▲) / 매도(▼) 화살표!
      if (this.showSignals && this.timeframe === "day" && this.chartSignals) {
        const sigs = this.chartSignals.markers || [];
        ctx.textAlign = "center";
        for (const s of sigs) {
          if (s.idx < start || s.idx > end) continue;
          const sx = xOf(s.idx);
          if (s.type === "BUY") {
            const sy = Math.min(padT + priceH - 2, yPrice(rows[s.idx].low) + 12);
            ctx.fillStyle = "#D92B2B";
            ctx.font = "bold 11px sans-serif";
            ctx.fillText("▲", sx, sy);
            ctx.font = "bold 8px sans-serif";
            ctx.fillText(s.tag || "매수", sx, Math.min(padT + priceH - 1, sy + 8));
          } else {
            const sy = Math.max(padT + 10, yPrice(rows[s.idx].high) - 4);
            ctx.fillStyle = "#1E64DC";
            ctx.font = "bold 11px sans-serif";
            ctx.fillText("▼", sx, sy);
            ctx.font = "bold 8px sans-serif";
            ctx.fillText(s.tag || "매도", sx, Math.max(padT + 8, sy - 9));
          }
        }
      }

      // 6-A4) [미래경로] 칩 ON 시: 우측 빈 여백에만 강세/기본/약세 향후 예상 경로 부채꼴 표시 (캔들 가림 0%)
      if (hasForecast && futureBars >= 4) {
        const fp = this.forecastPath;
        const x0 = xOf(end);
        const x1 = xOf(end + futureBars - 1);
        const clampY = (v) => Math.max(padT + 8, Math.min(padT + priceH - 8, yPrice(v)));
        const y0 = clampY(rows[end].close);
        const yBull = clampY(fp.bull);
        const yBase = clampY(fp.base);
        const yBear = clampY(fp.bear);

        // 강세~약세 은은한 부채꼴 음영
        ctx.fillStyle = isDark ? "rgba(197, 155, 95, 0.11)" : "rgba(197, 155, 95, 0.09)";
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, yBull);
        ctx.lineTo(x1, yBear);
        ctx.closePath();
        ctx.fill();

        const drawPath = (yEnd, clr, lbl) => {
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.35;
          ctx.setLineDash([4, 3]);
          ctx.beginPath();
          ctx.moveTo(x0, y0);
          ctx.lineTo(x1, yEnd);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = clr;
          ctx.beginPath();
          ctx.arc(x1, yEnd, 2.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.font = `700 8.5px ${fontStack}`;
          ctx.textAlign = "right";
          ctx.fillText(lbl, x1 - 2, yEnd - 4);
        };
        drawPath(yBull, upClr, `강세 ${fp.bullPct >= 0 ? "+" : ""}${fp.bullPct}%`);
        drawPath(yBase, "#C59B5F", `중립`);
        drawPath(yBear, downClr, `약세 ${fp.bearPct >= 0 ? "+" : ""}${fp.bearPct}%`);
      }

      // 6-A) 내 보유 평단가 라인 (보유종목 등록 시 모든 봉주기에서 표시!)
      if (this.myBuyPrice && this.myBuyPrice >= yMin && this.myBuyPrice <= yMax) {
        const ym = yPrice(this.myBuyPrice);
        ctx.strokeStyle = "#C59B5F";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([6, 2]);
        ctx.beginPath(); ctx.moveTo(padL, ym); ctx.lineTo(padL + plotW, ym); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "#0B1628";
        ctx.fillRect(padL + 2, ym - 12, 88, 13);
        ctx.fillStyle = "#E5C48F";
        ctx.font = `700 9px ${fontStack}`;
        ctx.textAlign = "left";
        ctx.fillText(`보유평단 ${Math.round(this.myBuyPrice).toLocaleString()}`, padL + 5, ym - 2.5);
      }

      // 6-B) 백테스트 매수(▲) / 청산(▼) 마커 (일봉)
      if (this.showBacktest && this.timeframe === "day" && this.backtestTrades.length) {
        ctx.font = "bold 10px sans-serif";
        ctx.textAlign = "center";
        for (const tr of this.backtestTrades) {
          if (tr.entryIdx >= start && tr.entryIdx <= end) {
            const ex = xOf(tr.entryIdx);
            const ey = Math.min(padT + priceH - 2, yPrice(rows[tr.entryIdx].low) + 12);
            ctx.fillStyle = "#059669";
            ctx.fillText("▲", ex, ey);
          }
          if (tr.exitIdx >= start && tr.exitIdx <= end) {
            const ox = xOf(tr.exitIdx);
            const oy = Math.max(padT + 10, yPrice(rows[tr.exitIdx].high) - 4);
            ctx.fillStyle = tr.returnPct >= 0 ? "#E11D48" : "#2563EB";
            ctx.fillText("▼", ox, oy);
          }
        }
      }

      // 7) 화면 내 최고가 / 최저가
      const hiX = xOf(visHiIdx), hiY = yPrice(visHi);
      const loX = xOf(visLoIdx), loY = yPrice(visLo);
      ctx.font = `700 9.5px ${fontStack}`;
      const hiTxt = `최고 ${Math.round(visHi).toLocaleString()} (${rows[visHiIdx].date.slice(-5)})`;
      ctx.textAlign = hiX > padL + plotW * 0.65 ? "right" : "left";
      ctx.fillStyle = upClr;
      ctx.fillText(hiTxt, hiX + (ctx.textAlign === "right" ? -4 : 4), Math.max(padT + 9, hiY - 4));

      const loTxt = `최저 ${Math.round(visLo).toLocaleString()} (${rows[visLoIdx].date.slice(-5)})`;
      ctx.textAlign = loX > padL + plotW * 0.65 ? "right" : "left";
      ctx.fillStyle = downClr;
      ctx.fillText(loTxt, loX + (ctx.textAlign === "right" ? -4 : 4), Math.min(padT + priceH - 3, loY + 11));

      // 8) 우측 Y축 현재가 리본 태그
      const lastRow = rows[end];
      const prevRow = rows[Math.max(0, end - 1)];
      const curChg = prevRow.close > 0 ? ((lastRow.close / prevRow.close) - 1) * 100 : 0;
      const curPriceY = Math.max(padT + 12, Math.min(padT + priceH - 12, yPrice(lastRow.close)));
      this._drawAxisRibbon(
        ctx, padL + plotW, curPriceY, padR - 2, 24, curChg >= 0 ? "#D92D20" : "#175CD3",
        Math.round(lastRow.close).toLocaleString(),
        `${curChg >= 0 ? "+" : ""}${curChg.toFixed(2)}%`
      );

      // 9) 거래량 서브플롯 + 우측 리본 태그
      ctx.strokeStyle = axisSepClr;
      ctx.beginPath(); ctx.moveTo(padL, volTop - 3); ctx.lineTo(padL + plotW + padR, volTop - 3); ctx.stroke();
      let vMax = 1;
      for (let i = start; i <= end; i++) if (rows[i].volume > vMax) vMax = rows[i].volume;
      for (let i = start; i <= end; i++) {
        const r = rows[i];
        const x = xOf(i);
        const h = (r.volume / vMax) * volH;
        ctx.fillStyle = r.close >= r.open ? "rgba(217, 45, 32, 0.56)" : "rgba(23, 92, 211, 0.56)";
        ctx.fillRect(x - barW / 2, volTop + volH - h, barW, h);
      }
      ctx.fillStyle = txtClr; ctx.font = `700 9.5px ${fontStack}`; ctx.textAlign = "left";
      ctx.fillText("거래량", padL + 3, volTop + 9);
      this._drawAxisRibbon(ctx, padL + plotW, volTop + volH / 2, padR - 2, 16, "#334155", this._fmtVol(lastRow.volume));

      // 10) 하단 RSI / MACD 서브플롯 + 우측 리본 태그
      ctx.strokeStyle = axisSepClr;
      ctx.beginPath(); ctx.moveTo(padL, oscTop - 3); ctx.lineTo(padL + plotW + padR, oscTop - 3); ctx.stroke();

      if (this.oscMode === "RSI") {
        const yR = (v) => oscTop + (1 - Math.max(0, Math.min(100, v)) / 100) * oscH;
        for (const [lv, clr] of [[70, "rgba(225,29,72,0.42)"], [30, "rgba(5,150,105,0.42)"]]) {
          ctx.strokeStyle = clr; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(padL, yR(lv)); ctx.lineTo(padL + plotW, yR(lv)); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = "#EA580C"; ctx.lineWidth = 1.4; ctx.beginPath();
        let st = false;
        for (let i = start; i <= end; i++) {
          if (ind.rsi14[i] == null) continue;
          const x = xOf(i), y = yR(ind.rsi14[i]);
          if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = "#EA580C"; ctx.font = "bold 9.5px sans-serif"; ctx.textAlign = "left";
        ctx.fillText("RSI(14)", padL + 3, oscTop + 9);
        const curRsi = ind.rsi14[end] != null ? ind.rsi14[end] : 50;
        this._drawAxisRibbon(ctx, padL + plotW, Math.max(oscTop + 9, Math.min(oscTop + oscH - 9, yR(curRsi))), padR - 2, 17, "#EA580C", curRsi.toFixed(2));
      } else if (this.oscMode === "OBV" && ind.obv) {
        let oMin = Infinity, oMax = -Infinity;
        for (let i = start; i <= end; i++) {
          const v = ind.obv[i] || 0;
          if (v < oMin) oMin = v;
          if (v > oMax) oMax = v;
        }
        const oSpan = Math.max(1, oMax - oMin);
        const yO = (v) => oscTop + 6 + (1 - (v - oMin) / oSpan) * (oscH - 12);
        // OBV 20봉 이동평균선 (점선)
        ctx.strokeStyle = "#94A3B8"; ctx.lineWidth = 1; ctx.setLineDash([3, 2]); ctx.beginPath();
        let stMa = false;
        for (let i = start; i <= end; i++) {
          if (i < 19) continue;
          let sum = 0; for (let k = i - 19; k <= i; k++) sum += ind.obv[k] || 0;
          const x = xOf(i), y = yO(sum / 20);
          if (!stMa) { ctx.moveTo(x, y); stMa = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.setLineDash([]);
        // OBV 본선
        ctx.strokeStyle = "#7C3AED"; ctx.lineWidth = 1.45; ctx.beginPath();
        for (let i = start; i <= end; i++) {
          const x = xOf(i), y = yO(ind.obv[i] || 0);
          if (i === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = "#7C3AED"; ctx.font = "bold 9.5px sans-serif"; ctx.textAlign = "left";
        ctx.fillText("OBV (거래량누계)", padL + 3, oscTop + 9);
        const curObv = ind.obv[end] || 0;
        const obvTag = (curObv < 0 ? "-" : "") + this._fmtVol(Math.abs(curObv));
        this._drawAxisRibbon(ctx, padL + plotW, Math.max(oscTop + 9, Math.min(oscTop + oscH - 9, yO(curObv))), padR - 2, 17, "#7C3AED", obvTag);
      } else {
        let mAbs = 1e-6;
        for (let i = start; i <= end; i++) {
          mAbs = Math.max(mAbs, Math.abs(ind.macd[i] || 0), Math.abs(ind.macdSig[i] || 0));
        }
        const yM = (v) => oscTop + oscH / 2 - (v / (mAbs * 1.15)) * (oscH / 2);
        ctx.strokeStyle = axisSepClr;
        ctx.beginPath(); ctx.moveTo(padL, yM(0)); ctx.lineTo(padL + plotW, yM(0)); ctx.stroke();
        for (let i = start; i <= end; i++) {
          const hVal = ind.macdHist[i] || 0;
          const y0 = yM(0), yh = yM(hVal);
          ctx.fillStyle = hVal >= 0 ? "rgba(217, 45, 32, 0.48)" : "rgba(23, 92, 211, 0.48)";
          ctx.fillRect(xOf(i) - barW / 2, Math.min(y0, yh), barW, Math.max(1, Math.abs(yh - y0)));
        }
        const drawOscLine = (arr, clr) => {
          ctx.strokeStyle = clr; ctx.lineWidth = 1.25; ctx.beginPath();
          for (let i = start; i <= end; i++) {
            const x = xOf(i), y = yM(arr[i] || 0);
            if (i === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        };
        drawOscLine(ind.macd, "#C59B5F");
        drawOscLine(ind.macdSig, "#EC4899");
        ctx.fillStyle = txtClr; ctx.font = `700 9.5px ${fontStack}`; ctx.textAlign = "left";
        ctx.fillText("MACD(12,26,9)", padL + 3, oscTop + 9);
        const curM = ind.macd[end] || 0;
        this._drawAxisRibbon(ctx, padL + plotW, oscTop + oscH / 2, padR - 2, 17, "#1E293B", Math.round(curM).toLocaleString());
      }

      // 11) X축 날짜/시간 눈금
      ctx.fillStyle = txtClr;
      ctx.font = `9.5px ${fontStack}`;
      ctx.textAlign = "center";
      for (let t = 0; t < 4; t++) {
        const idx = start + Math.floor((t / 3) * (actualCount - 1));
        const dTxt = this.timeframe.endsWith("m") ? rows[idx].date : rows[idx].date.slice(2);
        ctx.fillText(dTxt, xOf(idx), cssH - 5);
      }

      // 12) 터치 십자선 + 가로선 정확한 가격 우측 리본 + 플로팅 시·고·저·종 카드
      const dispIdx = this.crossIdx >= start && this.crossIdx <= end ? this.crossIdx : end;
      if (this.crossIdx >= start && this.crossIdx <= end) {
        const hx = xOf(dispIdx);
        const selRow = rows[dispIdx];
        const hy = (this.crossY >= padT && this.crossY <= padT + priceH) ? this.crossY : yPrice(selRow.close);
        const linePrice = priceOfY(hy);

        ctx.strokeStyle = isDark ? "rgba(212, 175, 119, 0.55)" : "rgba(11, 22, 40, 0.52)";
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, oscTop + oscH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(padL, hy); ctx.lineTo(padL + plotW, hy); ctx.stroke();
        ctx.setLineDash([]);

        this._drawAxisRibbon(ctx, padL + plotW, hy, padR - 2, 18, "#0B1628", Math.round(linePrice).toLocaleString());

        const prevS = rows[Math.max(0, dispIdx - 1)];
        const dChg = prevS.close > 0 ? ((selRow.close / prevS.close) - 1) * 100 : 0;
        const boxW = 138, boxH = 74;
        const bx = hx > padL + plotW * 0.5 ? padL + 6 : padL + plotW - boxW - 6;
        const by = padT + 4;
        ctx.fillStyle = isDark ? "rgba(16, 24, 38, 0.95)" : "rgba(255, 255, 255, 0.95)";
        ctx.strokeStyle = isDark ? "#2D405E" : "#CBD5E1";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, boxW, boxH, 7) : ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        const priTxt = isDark ? "#F1F5F9" : "#101828";
        ctx.textAlign = "left";
        ctx.fillStyle = priTxt;
        ctx.font = `700 9.5px ${fontStack}`;
        ctx.fillText(`${selRow.date} (${dChg >= 0 ? "+" : ""}${dChg.toFixed(2)}%)`, bx + 7, by + 14);
        ctx.font = `9.5px ${fontStack}`;
        ctx.fillStyle = txtClr;
        ctx.fillText(`시가: ${Math.round(selRow.open).toLocaleString()}`, bx + 7, by + 28);
        ctx.fillStyle = upClr;
        ctx.fillText(`고가: ${Math.round(selRow.high).toLocaleString()}`, bx + 7, by + 41);
        ctx.fillStyle = downClr;
        ctx.fillText(`저가: ${Math.round(selRow.low).toLocaleString()}`, bx + 7, by + 54);
        ctx.fillStyle = priTxt;
        ctx.fillText(`종가: ${Math.round(selRow.close).toLocaleString()}`, bx + 7, by + 67);
      }

      if (this.hudEl) {
        const r = rows[dispIdx];
        const m20 = ind.ma20[dispIdx] ? Math.round(ind.ma20[dispIdx]).toLocaleString() : "-";
        const rs = ind.rsi14[dispIdx] ? ind.rsi14[dispIdx].toFixed(1) : "-";
        const mc = ind.macd[dispIdx] != null ? Math.round(ind.macd[dispIdx]).toLocaleString() : "-";
        this.hudEl.textContent = `${r.date} | 시 ${Math.round(r.open).toLocaleString()} 고 ${Math.round(r.high).toLocaleString()} 저 ${Math.round(r.low).toLocaleString()} 종 ${Math.round(r.close).toLocaleString()} | 20MA ${m20} | RSI ${rs} | MACD ${mc}`;
      }
    }
  }

  window.MobileCandlestickChart = MobileCandlestickChart;
})();
