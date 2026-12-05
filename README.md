# Just Try to Survive

離線手機喪屍生存模擬。兵用 Utility AI 自己生存，你做指揮官。設計俾坐飛機時玩：完全離線、自動存檔、慳電。

完整規格：Claude project 入面嘅 `claude/zombie-survival-spec.md`。

## 而家去到邊（第 2 層）

- 兵行埋一齊（10 格內）會自動組成小隊，最多 4 人；隊長揀殺敵多、生命高嘅
- 共用黑板：隊員寫低見到嘅平民、喪屍群、求救；隊長睇黑板分工：支援求救隊友、搜物資、救人、守衛
- 角色只係加分，唔係命令：危急時兵仍然會自己決定
- 隊員企埋一齊會分彈藥、食物、醫療包；冇嘢做就跟住隊長巡邏
- 記錄有組隊、新隊長、求救、派人支援、分物資；debug 模式撳兵見到黑板內容

### 第 1 層

- 開局撳地圖揀第一個兵嘅落點
- 兵用 Utility AI 自己決定：戰鬥、撤退、搜物資、救平民、醫療、休息、去集合點、巡邏
- 喪屍用 flow field 追人；開槍同飛機聲會引喪屍；每晚 8 點有屍潮；第 2 日開始有跑得快嘅喪屍，第 4 日開始要打兩槍
- 平民：見到喪屍會走，兵經過或者去救就會加入，跟住兵行；畀咬死會變喪屍
- 錢：殺喪屍、救平民、每個鐘都有；撳地圖空地空投新兵（越買越貴）、彈藥箱、醫療箱、食物箱，或者設集合點
- 優先次序掣：平衡 / 先救人 / 先搜物資 / 先防守
- 撳兵睇佢做緊咩、點解、生命 / 彈藥 / 食物；可以「跟住佢」
- 📜 事件記錄：重要 / 全部，撳一條鏡頭會跳過去，可以匯出 txt
- 冇兵 3 個鐘冇空降就輸；結算畫面
- 選單：點樣玩、30/60 fps、AI 分數 debug（撳兵見到每個行動嘅分數）
- 第 0 層嘅嘢照舊：離線、自動存檔、加速、慳電

## 開發

```bash
npm install
npm run dev       # 手機同電腦同一個 Wi-Fi，開 terminal 顯示嘅 Network 網址
npm run build     # 出 dist/
npm run preview   # 試 build 出嚟嘅版本（包括 service worker）
npm run sim -- 20 12        # 唔開畫面跑 20 局（每局最多 12 日），睇平衡
npm run sim -- 20 12 idle   # 同上，但玩家乜都唔做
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
  sim/      遊戲邏輯（唔掂畫面）：rng、地圖、nav（BFS + flow field）、ai（Utility AI）、world（每個 tick）、log
  render/   Canvas 2D 畫面
  ui/       鏡頭控制、HUD、選單
  save/     IndexedDB 存檔同設定
  main.ts   主循環：固定 tick（每秒 10 次 × 速度）+ 限 fps 畫面，冇嘢郁就唔重畫
```
