# 說明頁匯出與宿主（GameHelper）職責分工

匯出的說明頁（html + `styles.css` + `script.js` + `_assets`）會被兩個地方使用：

- **美術預覽**：直接開匯出的 html（或 plugin 的下載預覽）
- **宿主**：GameHelper 魚機說明頁（`FishHelpPageComponent`），把 html 注入自己的頁面

兩邊必須跑**同一份 `script.js`**，所以原則是：**匯出內容自己管**。互動、分頁、頁碼、swiper 初始化都寫在 runtime（`packages/backend/src/interactions/interactionRuntime.ts`），宿主不另外實作。

## 本套件負責

- 互動 runtime：翻頁、prototype reaction、swiper、頁碼（`_HELP_PAGINATION`，依實際 slide 數計算）
  - 用 Navigate 在多個 frame 間翻頁的說明頁（例如 P4-1 → P4-2 → P4-3）不是 swiper：匯出時把頁序寫在 `_HELP_PAGINATION` 的 `data-fig-help-page-sequence`（以空白分隔的 frame id），runtime 依目前所在 frame 算頁碼；宿主刪掉的頁（template 不在了）不計入總頁數。只看 `_HELP_PAGINATION` 所在元件內的上一頁 / 下一頁（或拖曳），分頁籤的跳頁不算
  - 只有一頁也會顯示頁碼（`01 / 01`）：該分頁籤沒有其他頁可翻，或輪播被宿主刪到只剩一張，都一樣
  - 換頁一律帶過渡動畫（固定 420ms 左右滑動），不讀 Figma prototype 的轉場設定，設成 Instant 或沒設也一樣（Navigate 換頁、CHANGE_TO、swiper 都是）
  - Navigate 換頁只滑內容區：美術把要滑動的圖層命名為 `_HELP_CONTENT`（每個 frame 一個，有多個時取第一個），換頁時只有它左右滑，其餘（頁籤、外框、關閉鈕、頁碼、左右鈕）直接換成新頁的、沒有動畫。兩頁有一頁沒標就整頁一起滑。注意 `_HELP_CONTENT` 裡的 `<img>` 出檔時會保持內嵌，不拆到 `_assets`
  - 上一頁 / 下一頁鈕命名為 `_HELP_NAV_PREV` / `_HELP_NAV_NEXT`。沒有可以去的頁（沒接互動、連回自己這一頁、目的頁被宿主刪掉）就淡到 30% 且不能點；swiper 輪播則是第一張 / 最後一張時淡掉
  - 頁籤列命名為 `_HELP_TABS`：點裡面的圖層換頁時不滑動，直接切換成新頁
  - swiper 輪播裡每一張各有一份、不跟著滑的說明（例如加押倍數的 RTP 提示）命名為 `_HELP_SLIDE_INFO`：放在每個 variant 裡、跟 `_HELP_CONTENT` 同一層（直接子圖層）。runtime 把每一張的那一份都放進輪播根節點疊在原位，只顯示目前那一張的（其餘 `display: none`），換張時直接切換。每一份都是 DOM 裡各自的節點，宿主要替換裡面的內容（例如 `rtp_number`）時每一份都要處理；宿主刪掉某一張，它的那一份就不會再顯示
  - 換頁方向：點 `_HELP_NAV_PREV` / `_HELP_NAV_NEXT` 就照它；同一串說明頁看頁序；都沒有就看 frame 在 Figma 畫布上的位置（由左到右、由上到下）
- 匯出結構：每一頁是 `<template data-fig-template>`，節點的 `data-layer` 為 Figma 原稿圖層名稱（slide 根節點與內文節點都是）
- 獨立 html 的啟動：head 的 inline init（含 px2vw）；背景是黑色，寫在 `<body>` 的 style 上，宿主不取 `<body>` 標籤本身所以不受影響
- 獨立 html 的字型：head 以絕對網址載入字型 CDN（`https://img.3yjt.com/fonts/css/<語系>.css`，font-cdn 專案），直接點開 html（`file://`）也載得到，但需要連網。語系取自 frame 名稱（`21008_cn` → `cn.css`），沒有專屬字型的語系用 `default.css`；頁面另外用到的 CDN 字型會補上對應的 CSS。宿主只載相對路徑的 css / js，這些 link 不會被載入，字型由宿主自己依語系載

## 提供給宿主的接口（契約）

| 項目 | 規則 |
|---|---|
| 入口 | `window.figmaHelp.mount(model?)`；model 不傳時讀 `#figma-interaction-model` |
| 自動執行 | 拆出的 `script.js` **不自動執行**（`apps/plugin/plugin-src/code.ts` 的 `deferImmediateScript` 會去掉 `runFigmaInteractionInit`），由獨立 html 的 inline init 或宿主的 `mount` 啟動 |
| 重複 mount | 必須可以重複呼叫，不能沿用上一次的 model / 監聽 |
| 刪頁 / 刪內文 | 宿主會在注入前刪掉指定 `data-layer` 的節點：是 slide 根節點就刪整個 template，在內文就只刪該節點；runtime 要能接受頁面缺號與內文缺少，頁碼依實際頁數 |
| 外部依賴 | Swiper 由宿主全域提供（`window.Swiper`）；其他需要的 css / js 必須以相對路徑寫在 html `<head>`，宿主會照順序載入 |
| px2vw | 只在獨立 html 的 inline init 執行；`mount` 不改 `--px2vw-ratio`（宿主用自己的縮放） |

## 宿主只做的事（不要期待宿主幫忙補）

1. 依 closeList 刪掉對應 `data-layer` 的整頁 template 或內文節點（例如 `extra_bet` → `_HELP_EXTRA_BET`）
2. 轉 `_assets/` 路徑、注入 body、載入 head 中相對路徑的 css / js
3. 呼叫 `figmaHelp.mount(model)`
4. 關閉鈕 `_HELP_CLOSE_MODAL` 通知外層、外層縮放置中

## 修改規則

- 改 runtime 行為：改本套件 → 重新出檔，宿主不需要跟著改
- 改上方接口（名稱、參數、自動執行與否）：屬於破壞性變更，需同時改 GameHelper 並更新兩邊文件（GameHelper 的 `CLAUDE.md`「魚機說明頁（figma 匯出）職責分工」）
- 不要讓 runtime 依賴宿主的 DOM、class 或全域變數（Swiper 除外）
