/**
 * SwingPro KR 모바일 터치 인터랙티브 캔들차트 (화이트 프리미엄 라이트 테마)
 * - 한국형 양봉 크림슨 빨강 / 음봉 로열 블루
 * - 이동평균선(5/20/50/150/200), 볼린저밴드, 일목균형표 구름대, 진입·손절·목표가 라인
 * - 거래량 + RSI(14) / MACD(12,26,9) 서브플롯
 * - 손가락 터치/드래그 십자선 및 실시간 OHLCV HUD
 */

(function () {
  class MobileCandlestickChart {
    constructor(canvas, hudEl) {
      this.canvas = canvas;
      this.hudEl = hudEl;
      this.analysis = null;
      this.bars = 90;
      this.oscMode = "RSI";
      this.showMa = true;
      this.showBb = true;
      this.showCloud = true;
      this.showLevels = true;
      this.hoverIdx = -1;

      this._bindEvents();
    }

    _bindEvents() {
      const getIdx = (clientX) => {
        if (!this.analysis || !this._layout) return -1;
        const rect = this.canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const { plotLeft, plotW, start, count } = this._layout;
        if (x < plotLeft || x > plotLeft + plotW) return -1;
        const rel = (x - plotLeft) / plotW;
        return Math.max(start, Math.min(start + count - 1, start + Math.floor(rel * count)));
      };

      const onMove = (clientX) => {
        const idx = getIdx(clientX);
        if (idx >= 0 && idx !== this.hoverIdx) {
          this.hoverIdx = idx;
          this.draw();
        }
      };

      this.canvas.addEventListener("touchstart", (e) => {
        if (e.touches.length === 1) onMove(e.touches[0].clientX);
      }, { passive: true });
      this.canvas.addEventListener("touchmove", (e) => {
        if (e.touches.length === 1) onMove(e.touches[0].clientX);
      }, { passive: true });
      this.canvas.addEventListener("touchend", () => {
        this.hoverIdx = -1;
        this.draw();
      });
      this.canvas.addEventListener("mousemove", (e) => onMove(e.clientX));
      this.canvas.addEventListener("mouseleave", () => {
        this.hoverIdx = -1;
        this.draw();
      });
    }

    setAnalysis(a) {
      this.analysis = a;
      this.hoverIdx = -1;
      this.draw();
    }

    draw() {
      const canvas = this.canvas;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const cssW = canvas.clientWidth || 340;
      const cssH = canvas.clientHeight || 365;
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
      const ctx = canvas.getContext("2d");
      ctx.scale(dpr, dpr);

      // 순백 프리미엄 차트 배경
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, cssW, cssH);

      if (!this.analysis || !this.analysis.rows.length) {
        ctx.fillStyle = "#94A3B8";
        ctx.font = "13px sans-serif";
        ctx.textAlign = "center";
        ctx.fillText("추천 리스트에서 종목을 선택하세요", cssW / 2, cssH / 2);
        return;
      }

      const { rows, ind, tradePlan } = this.analysis;
      const n = rows.length;
      const count = Math.min(n, this.bars);
      const start = n - count;
      const end = n - 1;

      const padL = 8, padR = 56, padT = 12, padB = 20;
      const plotW = cssW - padL - padR;
      const totalH = cssH - padT - padB;
      const priceH = totalH * 0.58;
      const volTop = padT + priceH + 8;
      const volH = totalH * 0.16;
      const oscTop = volTop + volH + 8;
      const oscH = totalH - priceH - volH - 16;

      this._layout = { plotLeft: padL, plotW, start, count };
      const xOf = (idx) => padL + ((idx - start + 0.5) / count) * plotW;

      let yMin = Infinity, yMax = -Infinity;
      for (let i = start; i <= end; i++) {
        if (rows[i].low < yMin) yMin = rows[i].low;
        if (rows[i].high > yMax) yMax = rows[i].high;
        if (this.showBb) {
          if (ind.bbLower[i] && ind.bbLower[i] < yMin) yMin = ind.bbLower[i];
          if (ind.bbUpper[i] && ind.bbUpper[i] > yMax) yMax = ind.bbUpper[i];
        }
      }
      if (this.showLevels && tradePlan) {
        yMin = Math.min(yMin, tradePlan.stopLoss * 0.99);
        yMax = Math.max(yMax, tradePlan.target1 * 1.015);
      }
      const yPad = Math.max((yMax - yMin) * 0.06, 1);
      yMin -= yPad; yMax += yPad;
      const yPrice = (v) => padT + (1 - (v - yMin) / (yMax - yMin)) * priceH;

      // 은은한 헤어라인 그리드 & 우측 가격 눈금
      ctx.strokeStyle = "#F1F5F9";
      ctx.lineWidth = 1;
      ctx.fillStyle = "#64748B";
      ctx.font = "10px sans-serif";
      ctx.textAlign = "left";
      for (let g = 0; g <= 4; g++) {
        const y = padT + (g / 4) * priceH;
        const val = yMax - (g / 4) * (yMax - yMin);
        ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
        ctx.fillText(Math.round(val).toLocaleString(), padL + plotW + 5, y + 3);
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

      // 2) 볼린저밴드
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

      // 3) 캔들스틱
      const barW = Math.max(1.8, (plotW / count) * 0.65);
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
        const top = Math.min(yO, yC);
        const h = Math.max(1.2, Math.abs(yC - yO));
        ctx.fillRect(x - barW / 2, top, barW, h);
      }

      // 4) 이동평균선 (화이트 배경 고대비 컬러)
      if (this.showMa) {
        drawLine(ind.ma5, "#D97706", 1.1);
        drawLine(ind.ma20, "#EC4899", 1.4);
        drawLine(ind.ma50, "#059669", 1.15);
        drawLine(ind.ma150, "#7C3AED", 1.3);
        drawLine(ind.ma200, "#EA580C", 1.3);
      }

      // 5) 진입/손절/목표가 수평선
      if (this.showLevels && tradePlan) {
        const levels = [
          [tradePlan.target2, "#047857", [2, 3], "2차"],
          [tradePlan.target1, "#059669", [4, 3], "1차"],
          [tradePlan.entryPrice, "#D97706", [5, 2], "진입"],
          [tradePlan.stopLoss, "#E11D48", [4, 3], "손절"]
        ];
        for (const [val, clr, dash, tag] of levels) {
          if (val < yMin || val > yMax) continue;
          const y = yPrice(val);
          ctx.strokeStyle = clr;
          ctx.lineWidth = 1.1;
          ctx.setLineDash(dash);
          ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(padL + plotW, y); ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = "rgba(255,255,255,0.88)";
          ctx.fillRect(padL + 1, y - 11, 24, 11);
          ctx.fillStyle = clr;
          ctx.font = "bold 9.5px sans-serif";
          ctx.fillText(tag, padL + 3, y - 2);
        }
      }

      // 6) 거래량
      ctx.strokeStyle = "#E2E8F0";
      ctx.beginPath(); ctx.moveTo(padL, volTop - 2); ctx.lineTo(padL + plotW, volTop - 2); ctx.stroke();
      let vMax = 1;
      for (let i = start; i <= end; i++) if (rows[i].volume > vMax) vMax = rows[i].volume;
      for (let i = start; i <= end; i++) {
        const r = rows[i];
        const x = xOf(i);
        const h = (r.volume / vMax) * volH;
        ctx.fillStyle = r.close >= r.open ? "rgba(225,29,72,0.55)" : "rgba(37,99,235,0.55)";
        ctx.fillRect(x - barW / 2, volTop + volH - h, barW, h);
      }
      ctx.fillStyle = "#64748B";
      ctx.font = "9.5px sans-serif";
      ctx.fillText("거래량", padL + plotW + 5, volTop + 10);

      // 7) 하단 RSI / MACD
      ctx.strokeStyle = "#E2E8F0";
      ctx.beginPath(); ctx.moveTo(padL, oscTop); ctx.lineTo(padL + plotW, oscTop); ctx.stroke();

      if (this.oscMode === "RSI") {
        const yR = (v) => oscTop + (1 - Math.max(0, Math.min(100, v)) / 100) * oscH;
        for (const [lv, clr] of [[70, "rgba(225,29,72,0.4)"], [30, "rgba(5,150,105,0.4)"]]) {
          ctx.strokeStyle = clr; ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(padL, yR(lv)); ctx.lineTo(padL + plotW, yR(lv)); ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.strokeStyle = "#2563EB"; ctx.lineWidth = 1.4; ctx.beginPath();
        let st = false;
        for (let i = start; i <= end; i++) {
          if (ind.rsi14[i] == null) continue;
          const x = xOf(i), y = yR(ind.rsi14[i]);
          if (!st) { ctx.moveTo(x, y); st = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.fillStyle = "#64748B"; ctx.font = "9.5px sans-serif";
        ctx.fillText("RSI(14)", padL + plotW + 5, oscTop + 11);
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
          ctx.strokeStyle = clr; ctx.lineWidth = 1.2; ctx.beginPath();
          for (let i = start; i <= end; i++) {
            const x = xOf(i), y = yM(arr[i] || 0);
            if (i === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        };
        drawOscLine(ind.macd, "#D97706");
        drawOscLine(ind.macdSig, "#EC4899");
        ctx.fillStyle = "#64748B"; ctx.font = "9.5px sans-serif";
        ctx.fillText("MACD", padL + plotW + 5, oscTop + 11);
      }

      // X축 날짜 4개 표시
      ctx.fillStyle = "#64748B";
      ctx.font = "9.5px sans-serif";
      ctx.textAlign = "center";
      for (let t = 0; t < 4; t++) {
        const idx = start + Math.floor((t / 3) * (count - 1));
        ctx.fillText(rows[idx].date.slice(2), xOf(idx), cssH - 5);
      }

      // 터치 십자선
      const dispIdx = this.hoverIdx >= start && this.hoverIdx <= end ? this.hoverIdx : end;
      if (this.hoverIdx >= start) {
        const hx = xOf(dispIdx);
        ctx.strokeStyle = "rgba(100,116,139,0.55)";
        ctx.setLineDash([2, 2]);
        ctx.beginPath(); ctx.moveTo(hx, padT); ctx.lineTo(hx, oscTop + oscH); ctx.stroke();
        ctx.setLineDash([]);
      }

      if (this.hudEl) {
        const r = rows[dispIdx];
        const m20 = ind.ma20[dispIdx] ? Math.round(ind.ma20[dispIdx]).toLocaleString() : "-";
        const rs = ind.rsi14[dispIdx] ? ind.rsi14[dispIdx].toFixed(1) : "-";
        this.hudEl.textContent = `${r.date} | 시 ${r.open.toLocaleString()} 고 ${r.high.toLocaleString()} 저 ${r.low.toLocaleString()} 종 ${r.close.toLocaleString()} | 20MA ${m20} | RSI ${rs}`;
      }
    }
  }

  window.MobileCandlestickChart = MobileCandlestickChart;
})();
