/**
 * 집사러가자 — MTS급 인터랙티브 캔들차트 (화이트 프리미엄)
 * - 우측 Y축 현재가(등락률)·거래량·RSI/MACD 오각형 리본 태그 표시
 * - 화면 내 최고가 / 최저가 자동 라벨 (↑ 고가 / ↓ 저가)
 * - 한 손가락 좌우 드래그(Pan) + 두 손가락 핀치 줌 / +/- 버튼 확대·축소
 * - 탭 또는 [십자선] 모드: 해당 봉 시·고·저·종 플로팅 카드 + 가로선 위치의 정확한 가격 우측 축 표시
 * - 피보나치 되돌림 (0% / 23.6% / 38.2% / 50% / 61.8% / 78.6% / 100%)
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
      this.meta = null;
      this.timeframe = "day";

      // 뷰 윈도우 (오른쪽 끝으로부터 오프셋 + 화면에 표시할 봉 개수)
      this.visibleCount = 75;
      this.rightOffset = 0; // 0 = 가장 최신 봉이 오른쪽 끝

      // 오버레이 옵션
      this.oscMode = "RSI";
      this.showMa = true;
      this.showBb = true;
      this.showCloud = true;
      this.showLevels = true;
      this.showFibo = false;

      // 십자선 & 제스처 상태
      this.crosshairMode = false;
      this.crossIdx = -1;
      this.crossY = -1;
      this._dragging = false;
      this._moved = false;
      this._dragStartX = 0;
      this._dragOrigOffset = 0;
      this._pinchStartDist = 0;
      this._pinchOrigCount = 75;
      this._layout = null;

      this._bindEvents();
    }

    setData({ rows, ind, tradePlan, meta, timeframe }) {
      this.rows = rows || [];
      this.ind = ind || null;
      this.tradePlan = tradePlan || null;
      this.meta = meta || null;
      this.timeframe = timeframe || "day";
      this.visibleCount = Math.min(Math.max(35, this.rows.length), 75);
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
      const { plotLeft, plotW, start, count } = this._layout;
      const clampedX = Math.max(plotLeft, Math.min(plotLeft + plotW, x));
      const rel = (clampedX - plotLeft) / plotW;
      const idx = Math.max(start, Math.min(start + count - 1, start + Math.floor(rel * count)));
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
          const dx = e.touches[0].clientX - e.touches[1].clientX;
          const dy = e.touches[0].clientY - e.touches[1].clientY;
          this._pinchStartDist = Math.hypot(dx, dy);
          this._pinchOrigCount = this.visibleCount;
          return;
        }
        if (e.touches.length === 1) {
          const t = e.touches[0];
          this._moved = false;
          if (this.crosshairMode) {
            this._updateCrosshairAt(t.clientX, t.clientY);
          } else {
            this._dragging = true;
            this._dragStartX = t.clientX;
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
          } else if (this._dragging && this._layout) {
            const dx = t.clientX - this._dragStartX;
            if (Math.abs(dx) > 4) this._moved = true;
            if (this._moved) {
              e.preventDefault();
              const barsPerPx = this.visibleCount / Math.max(1, this._layout.plotW);
              this.rightOffset = this._dragOrigOffset + Math.round(dx * barsPerPx);
              this._clampOffset();
              this.crossIdx = -1;
              this.crossY = -1;
              this.draw();
            }
          }
        }
      }, { passive: false });

      c.addEventListener("touchend", (e) => {
        if (!this.crosshairMode && this._dragging && !this._moved && e.changedTouches.length === 1) {
          // 짧게 탭하면 해당 봉의 고가/저가/가로선 가격 즉시 표시!
          const t = e.changedTouches[0];
          this._updateCrosshairAt(t.clientX, t.clientY);
        }
        this._dragging = false;
        this._pinchStartDist = 0;
      });

      // PC 마우스 지원 (드래그 팬 + 클릭 십자선 + 휠 줌)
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
          const barsPerPx = this.visibleCount / Math.max(1, this._layout.plotW);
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
      if (line2) {
        ctx.font = "bold 9.5px sans-serif";
        ctx.fillText(line1, x0 + tip + (w - tip) / 2, yCenter - 1.5);
        ctx.font = "bold 8.5px sans-serif";
        ctx.fillText(line2, x0 + tip + (w - tip) / 2, yCenter + 8.5);
      } else {
        ctx.font = "bold 9.5px sans-serif";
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
      const cssH = canvas.clientHeight || 400;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);

      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, cssW, cssH);

      if (!this.rows.length || !this.ind) {
        ctx.fillStyle = "#94A3B8";
        ctx.font = "13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("추천 리스트에서 종목을 선택하세요", cssW / 2, cssH / 2);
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

      const padL = 6, padR = 66, padT = 18, padB = 20;
      const plotW = cssW - padL - padR;
      const totalH = cssH - padT - padB;
      const priceH = totalH * 0.56;
      const volTop = padT + priceH + 10;
      const volH = totalH * 0.16;
      const oscTop = volTop + volH + 12;
      const oscH = totalH - priceH - volH - 22;

      this._layout = { plotLeft: padL, plotW, padT, priceH, volTop, volH, oscTop, oscH, start, end, count: actualCount };
      const xOf = (idx) => padL + ((idx - start + 0.5) / actualCount) * plotW;

      // 화면 내 최고/최저가 및 Y 범위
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
      ctx.strokeStyle = "#E2E8F0";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL + plotW, padT - 6);
      ctx.lineTo(padL + plotW, oscTop + oscH);
      ctx.stroke();

      // 가격 가로 그리드 & 눈금
      ctx.strokeStyle = "#F1F5F9";
      ctx.fillStyle = "#64748B";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "left";
      for (let g = 0; g <= 4; g++) {
        const y = padT + (g / 4) * priceH;
        const val = yMax - (g / 4) * (yMax - yMin);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
        ctx.fillText(Math.round(val).toLocaleString(), padL + plotW + 6, y + 3);
      }

      // 1) 일목균형표 구름대
      if (this.showCloud) {
        for (let i = start + 1; i <= end; i++) {
          const a0 = ind.spanA[i - 1], b0 = ind.spanB[i - 1];
          const a1 = ind.spanA[i], b1 = ind.spanB[i];
          if (a0 == null || b0 == null || a1 == null || b1 == null) continue;
          ctx.fillStyle = a1 >= b1 ? "rgba(16,185,129,0.13)" : "rgba(225,29,72,0.10)";
          ctx.beginPath();
          ctx.moveTo(xOf(i - 1), yPrice(a0));
          ctx.lineTo(xOf(i), yPrice(a1));
          ctx.lineTo(xOf(i), yPrice(b1));
          ctx.lineTo(xOf(i - 1), yPrice(b0));
          ctx.closePath();
          ctx.fill();
        }
      }

      // 2) 피보나치 되돌림 (화면 내 최고점 ~ 최저점 자동 계산)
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
        // 황금 구간(38.2% ~ 61.8%) 은은한 음영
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
          ctx.fillStyle = "rgba(255,255,255,0.86)";
          ctx.fillRect(padL + 2, y - 10, 92, 11);
          ctx.fillStyle = clr;
          ctx.font = "bold 9px sans-serif";
          ctx.textAlign = "left";
          ctx.fillText(`Fib ${lbl} ${Math.round(pVal).toLocaleString()}`, padL + 4, y - 1.5);
        }
      }

      // 3) 볼린저밴드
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
      if (this.showBb) {
        drawLine(ind.bbUpper, "rgba(2,132,199,0.55)", 1, [3, 3]);
        drawLine(ind.bbLower, "rgba(2,132,199,0.55)", 1, [3, 3]);
      }

      // 4) 캔들스틱
      const barW = Math.max(1.8, (plotW / actualCount) * 0.65);
      for (let i = start; i <= end; i++) {
        const r = rows[i];
        const x = xOf(i);
        const up = r.close >= r.open;
        const clr = up ? "#E11D48" : "#2563EB";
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
        drawLine(ind.ma20, "#EC4899", 1.4);
        drawLine(ind.ma50, "#059669", 1.15);
        drawLine(ind.ma150, "#7C3AED", 1.3);
        drawLine(ind.ma200, "#EA580C", 1.3);
      }

      // 6) 매수·손절·목표가 타점선 (일봉 기준)
      if (this.showLevels && this.tradePlan && this.timeframe === "day") {
        const tp = this.tradePlan;
        const levels = [
          [tp.target2, "#047857", [2, 3], "2차"],
          [tp.target1, "#059669", [4, 3], "1차"],
          [tp.entryPrice, "#D97706", [5, 2], "진입"],
          [tp.stopLoss, "#E11D48", [4, 3], "손절"]
        ];
        for (const [val, clr, dash, tag] of levels) {
          if (val < yMin || val > yMax) continue;
          const y = yPrice(val);
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.05;
          ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "rgba(255,255,255,0.9)";
          ctx.fillRect(padL + plotW - 30, y - 10, 28, 10);
          ctx.fillStyle = clr;
          ctx.font = "bold 9px sans-serif";
          ctx.textAlign = "right";
          ctx.fillText(tag, padL + plotW - 3, y - 2);
        }
      }

      // 7) 화면 내 최고가 / 최저가 표시 (사진 스타일)
      const hiX = xOf(visHiIdx), hiY = yPrice(visHi);
      const loX = xOf(visLoIdx), loY = yPrice(visLo);
      ctx.font = "bold 9.5px sans-serif";
      const hiTxt = `최고 ${Math.round(visHi).toLocaleString()} (${rows[visHiIdx].date.slice(-5)})`;
      ctx.textAlign = hiX > padL + plotW * 0.65 ? "right" : "left";
      ctx.fillStyle = "#E11D48";
      ctx.fillText(hiTxt, hiX + (ctx.textAlign === "right" ? -4 : 4), Math.max(padT + 9, hiY - 4));

      const loTxt = `최저 ${Math.round(visLo).toLocaleString()} (${rows[visLoIdx].date.slice(-5)})`;
      ctx.textAlign = loX > padL + plotW * 0.65 ? "right" : "left";
      ctx.fillStyle = "#2563EB";
      ctx.fillText(loTxt, loX + (ctx.textAlign === "right" ? -4 : 4), Math.min(padT + priceH - 3, loY + 11));

      // 8) 우측 Y축 현재가 리본 태그 (사진처럼 파랑/빨강 화살표 태그!)
      const lastRow = rows[end];
      const prevRow = rows[Math.max(0, end - 1)];
      const curChg = prevRow.close > 0 ? ((lastRow.close / prevRow.close) - 1) * 100 : 0;
      const curPriceY = Math.max(padT + 12, Math.min(padT + priceH - 12, yPrice(lastRow.close)));
      const curColor = curChg >= 0 ? "#E11D48" : "#2563EB";
      this._drawAxisRibbon(
        ctx, padL + plotW, curPriceY, padR - 2, 24, curColor,
        Math.round(lastRow.close).toLocaleString(),
        `${curChg >= 0 ? "+" : ""}${curChg.toFixed(2)}%`
      );

      // 9) 거래량 서브플롯 + 우측 리본 태그
      ctx.strokeStyle = "#E2E8F0";
      ctx.beginPath(); ctx.moveTo(padL, volTop - 3); ctx.lineTo(padL + plotW + padR, volTop - 3); ctx.stroke();
      let vMax = 1;
      for (let i = start; i <= end; i++) if (rows[i].volume > vMax) vMax = rows[i].volume;
      for (let i = start; i <= end; i++) {
        const r = rows[i];
        const x = xOf(i);
        const h = (r.volume / vMax) * volH;
        ctx.fillStyle = r.close >= r.open ? "rgba(225,29,72,0.58)" : "rgba(37,99,235,0.58)";
        ctx.fillRect(x - barW / 2, volTop + volH - h, barW, h);
      }
      ctx.fillStyle = "#475569"; ctx.font = "bold 9.5px sans-serif"; ctx.textAlign = "left";
      ctx.fillText("거래량", padL + 3, volTop + 9);
      this._drawAxisRibbon(ctx, padL + plotW, volTop + volH / 2, padR - 2, 16, "#334155", this._fmtVol(lastRow.volume));

      // 10) 하단 RSI / MACD 서브플롯 + 우측 리본 태그
      ctx.strokeStyle = "#E2E8F0";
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
      } else {
        let mAbs = 1e-6;
        for (let i = start; i <= end; i++) {
          mAbs = Math.max(mAbs, Math.abs(ind.macd[i] || 0), Math.abs(ind.macdSig[i] || 0));
        }
        const yM = (v) => oscTop + oscH / 2 - (v / (mAbs * 1.15)) * (oscH / 2);
        ctx.strokeStyle = "#CBD5E1";
        ctx.beginPath(); ctx.moveTo(padL, yM(0)); ctx.lineTo(padL + plotW, yM(0)); ctx.stroke();
        for (let i = start; i <= end; i++) {
          const hVal = ind.macdHist[i] || 0;
          const y0 = yM(0), yh = yM(hVal);
          ctx.fillStyle = hVal >= 0 ? "rgba(225,29,72,0.45)" : "rgba(37,99,235,0.45)";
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
        drawOscLine(ind.macd, "#D97706");
        drawOscLine(ind.macdSig, "#EC4899");
        ctx.fillStyle = "#334155"; ctx.font = "bold 9.5px sans-serif"; ctx.textAlign = "left";
        ctx.fillText("MACD(12,26,9)", padL + 3, oscTop + 9);
        const curM = ind.macd[end] || 0;
        this._drawAxisRibbon(ctx, padL + plotW, oscTop + oscH / 2, padR - 2, 17, "#1E293B", Math.round(curM).toLocaleString());
      }

      // 11) X축 날짜/시간 눈금
      ctx.fillStyle = "#64748B";
      ctx.font = "9.5px sans-serif";
      ctx.textAlign = "center";
      for (let t = 0; t < 4; t++) {
        const idx = start + Math.floor((t / 3) * (actualCount - 1));
        const dTxt = this.timeframe.endsWith("m") ? rows[idx].date : rows[idx].date.slice(2);
        ctx.fillText(dTxt, xOf(idx), cssH - 5);
      }

      // 12) 터치 십자선 + 가로선 정확한 가격 우측 리본 + 플로팅 고가/저가 카드
      const dispIdx = this.crossIdx >= start && this.crossIdx <= end ? this.crossIdx : end;
      if (this.crossIdx >= start && this.crossIdx <= end) {
        const hx = xOf(dispIdx);
        const selRow = rows[dispIdx];
        const hy = (this.crossY >= padT && this.crossY <= padT + priceH) ? this.crossY : yPrice(selRow.close);
        const linePrice = priceOfY(hy);

        ctx.strokeStyle = "rgba(15, 23, 42, 0.55)";
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 2]);
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, oscTop + oscH); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(padL, hy); ctx.lineTo(padL + plotW, hy); ctx.stroke();
        ctx.setLineDash([]);

        // 가로선 위치의 정확한 가격을 우측 Y축 검은 리본으로 표시!
        this._drawAxisRibbon(ctx, padL + plotW, hy, padR - 2, 18, "#0F172A", Math.round(linePrice).toLocaleString());

        // 그날(봉) 시/고/저/종 플로팅 말풍선
        const prevS = rows[Math.max(0, dispIdx - 1)];
        const dChg = prevS.close > 0 ? ((selRow.close / prevS.close) - 1) * 100 : 0;
        const boxW = 136, boxH = 74;
        const bx = hx > padL + plotW * 0.5 ? padL + 6 : padL + plotW - boxW - 6;
        const by = padT + 4;
        ctx.fillStyle = "rgba(255, 255, 255, 0.95)";
        ctx.strokeStyle = "#CBD5E1";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(bx, by, boxW, boxH, 7) : ctx.rect(bx, by, boxW, boxH);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = "left";
        ctx.fillStyle = "#0F172A";
        ctx.font = "bold 9.5px sans-serif";
        ctx.fillText(`${selRow.date} (${dChg >= 0 ? "+" : ""}${dChg.toFixed(2)}%)`, bx + 7, by + 14);
        ctx.font = "9.5px sans-serif";
        ctx.fillStyle = "#475569";
        ctx.fillText(`시가: ${Math.round(selRow.open).toLocaleString()}`, bx + 7, by + 28);
        ctx.fillStyle = "#E11D48";
        ctx.fillText(`고가: ${Math.round(selRow.high).toLocaleString()}`, bx + 7, by + 41);
        ctx.fillStyle = "#2563EB";
        ctx.fillText(`저가: ${Math.round(selRow.low).toLocaleString()}`, bx + 7, by + 54);
        ctx.fillStyle = "#0F172A";
        ctx.fillText(`종가: ${Math.round(selRow.close).toLocaleString()}`, bx + 7, by + 67);
      }

      if (this.hudEl) {
        const r = rows[dispIdx];
        const m20 = ind.ma20[dispIdx] ? Math.round(ind.ma20[dispIdx]).toLocaleString() : "-";
        const rs = ind.rsi14[dispIdx] ? ind.rsi14[dispIdx].toFixed(1) : "-";
        this.hudEl.textContent = `${r.date} | 시 ${Math.round(r.open).toLocaleString()} 고 ${Math.round(r.high).toLocaleString()} 저 ${Math.round(r.low).toLocaleString()} 종 ${Math.round(r.close).toLocaleString()} | 20MA ${m20} | RSI ${rs}`;
      }
    }
  }

  window.MobileCandlestickChart = MobileCandlestickChart;
})();
