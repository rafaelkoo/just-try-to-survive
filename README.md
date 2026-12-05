# Just Try to Survive

離線手機喪屍生存模擬。兵用 Utility AI 自己生存，你做指揮官。設計俾坐飛機時玩：完全離線、自動存檔、慳電。

完整規格：Claude project 入面嘅 `claude/zombie-survival-spec.md`。

## 而家去到邊（第 0 層）

- 離線 PWA：所有檔案預先 cache，開飛航模式都開到
- 觸控鏡頭：一隻手指拖，兩隻手指縮放（電腦用滑鼠拖 + 滾輪）
- 時間控制：暫停 / 1x / 2x / 4x
- 自動存檔（IndexedDB）：每 30 秒、切走 app、關 app 時都會存
- 切走 app 自動暫停；限 30 fps（選單可以轉 60）
- 地圖由 seed 生成；黃點係測試用嘅「行人」，第 1 層會換做兵、平民同喪屍

## 開發

```bash
npm install
npm run dev       # 手機同電腦同一個 Wi-Fi，開 terminal 顯示嘅 Network 網址
npm run build     # 出 dist/
npm run preview   # 試 build 出嚟嘅版本（包括 service worker）
```

## 放上 GitHub Pages

1. 開 repo `just-try-to-survive`，push 去 `main`
2. GitHub → Settings → Pages → Source 揀 **GitHub Actions**
3. 之後每次 push 去 `main` 都會自動 build 同部署（`.github/workflows/deploy.yml`）

## 上機前

1. 有網嘅時候用手機開 GitHub Pages 網址，等到見到「✅ 已可離線玩」
2. 加到主畫面（iPhone：Safari 分享 → 加入主畫面；Android：Chrome 選單 → 安裝應用程式）
3. 開飛航模式，由主畫面開一次試吓

## 結構

```
src/
  sim/      遊戲邏輯（唔掂畫面）：rng、地圖生成、世界狀態、每個 tick
  render/   Canvas 2D 畫面
  ui/       鏡頭控制、HUD、選單
  save/     IndexedDB 存檔同設定
  main.ts   主循環：固定 tick（每秒 10 次 × 速度）+ 限 fps 畫面，冇嘢郁就唔重畫
```
