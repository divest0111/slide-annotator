# 開發簡報精修台

給要改這個 App 的人。怎麼安裝、怎麼用，見 [README.md](README.md)。

## 執行和打包

```sh
./setup.sh                         # 第一次：在這個資料夾裝 .venv（Windows：setup.ps1）
npm --prefix desktop install       # 第一次
npm --prefix desktop start         # 開發：直接跑這個資料夾的程式，改了重新載入就生效，不用打包
npm --prefix desktop run dist:mac  # 打包成 desktop/dist/SlidePolish-<版本>-mac-arm64.dmg（Windows：dist:win）
```

## 改之前先知道

- **改介面或程式之前，先讀 [desktop/DESIGN.md](desktop/DESIGN.md)（設計規範）**：圓角、顏色、公版元件、動態、文字，以及寫程式的「要／不要」。
  每個元件長什麼樣、怎麼建立，看 `desktop/kit.html`。用 AI 幫忙改的話，也請它先讀這份。
- 開發時用 `npm start`，不要每改一次就打包：打包版每次的簽名都不同，macOS 會把它當成新的 App，權限要重新允許。
- App 只有一條路到程式：Electron 把畫面的請求經過管線交給 `app.bridge`，不開任何連接埠。
- App 的名字只寫在 `app/brand.json`，程式、畫面和打包設定都從它讀。改名時改它，再搜尋 README.md、CONTRIBUTING.md 和 CLAUDE.md。
- 實驗室預設值放在 `desktop/lab.json`（語音伺服器網址和模型）。**不要放金鑰**：App 放在 GitHub 上誰都能下載。
- README.md 是寫給使用者看的：功能、安裝、操作。給開發者的東西寫在這裡或 `desktop/DESIGN.md`。

## 三個地方，各放各的

| 地方 | 誰用 | 裡面有什麼 | AI 在這裡讀到什麼 |
|---|---|---|---|
| **專案**（從 GitHub clone） | 要改 App 的開發者 | 全部原始碼、`desktop/`、設計規範 | 根目錄的 `CLAUDE.md`，含最後一節「要改的是 App 本身」→ `desktop/DESIGN.md` |
| **App 的資料夾**（`~/Library/Application Support/slide-annotator`、`%APPDATA%\slide-annotator`） | App 自己管理 | App 放的：`CLAUDE.md`、`README.md`、`app/`、`requirements/`。設定時建立：`.venv`、`config.json`。使用時產生：`workspace/`、`profile/` | `CLAUDE.md`，只有改簡報的流程。沒有設計規範，也沒有 `desktop/` |
| **使用者的專案資料夾** | 改簡報的使用者 | 簡報、參考資料、`<檔名>_latest.pptx`、`old_versions/`、`.slide-annotator/` | 對話開在這裡；提示叫它去讀 App 資料夾的 `CLAUDE.md` |

- 專案是唯一的來源。打包前 `desktop/scripts/stage.mjs` 把 `app/`、`requirements/`、`CLAUDE.md`、`README.md` 和 [uv](https://docs.astral.sh/uv/)
  放進 App，並拿掉 `CLAUDE.md` 裡給開發者的那一節（`<!-- developers -->` 之間）。
- App 第一次啟動時把程式複製到 App 的資料夾，之後每次出新版覆蓋 `app/` 和 `requirements/`；`.venv`、`config.json`、`workspace/`、`profile/` 不動。
- 給開發者的東西放在 `desktop/`、這份文件或 `CLAUDE.md` 的那一節裡，就不會出現在使用者那邊。不要在 App 的資料夾裡改程式，更新時會被覆蓋。

## 專案結構

```
desktop/             桌面 App（Electron）：main.js 啟動程式並轉送畫面的請求、setup.html 設定、
                     DESIGN.md 設計規範、kit.html 元件總覽
CLAUDE.md            給 Claude 看的操作流程
app/
  api.py             畫面能做的每件事（讀狀態、送出、修改、退回、改名…）
  bridge.py          App 和程式之間的管線
  web/               畫面（base.css 共用樣式、glass.css/js 玻璃效果、kit.js 公版元件、icons.js 圖示、
                     style.css 和 app.js 主畫面）
  render.ps1         用 PowerPoint 轉圖並抓每段文字的位置（Windows）
  mac/               macOS 版的轉圖：powerpoint.py 控制隱藏的 PowerPoint，SlideAnnotator.bas 是巨集
  edit.py            修改 pptx、舊版本
  deck.py            一份簡報的檔案、紀錄、改名
  wait.py            把你的意見整理給 Claude
  doctor.py          設定用的檢查和試轉、試錄
  profile.py         三層紀錄
  plugins/           選配模組：voice.py、remote_voice.py（共用伺服器）、recorder.py（收音）、punctuation.py
requirements/        每個模組各自的套件清單
docs/images/         README 的截圖
setup.sh / setup.ps1 開發用：在這個資料夾裝 .venv
```

要加新模組：在 `app/plugins/` 加一個檔案，在 `plugins/__init__.py` 載入它，並在 `setup_wizard.py` 加安裝步驟。

## 發布新版

Mac 和 Windows 一起發：同一個版本號、同一個 commit。

1. 改版本號：`npm --prefix desktop version X.Y.Z --no-git-tag-version`，commit「版本 X.Y.Z」，併進 `main`。
2. 打包：Mac 用 `npm --prefix desktop run dist:mac`，Windows 用 `dist:win`。Windows 要從 `core.autocrlf=false` 取出的程式打包，兩邊的程式標記（`program/.bundle`）才會一樣。
3. 檢查安裝檔：簽章、版本號、裡面的程式跟原始碼一致，沒有 `config.json`、pptx、`.venv`、`workspace/`。
4. 建草稿 release：標籤 `vX.Y.Z` 指向 `main`，上傳兩個安裝檔，照下面的格式寫說明，最後補上兩個檔的 SHA-256。
5. 使用者看過說可以，才發布並設成最新版。舊版本留著當歷史紀錄，不刪。

### 更新說明怎麼寫

照 [Keep a Changelog](https://keepachangelog.com/zh-TW/1.1.0/)：寫給使用者看，不是貼 commit 紀錄。

- 只列這一版的改動，分成「新增、變更、修正、移除」，沒有的分類就不寫。
- 一項一行，用使用者看得懂的話說現在會怎樣（「改名後，還沒送出的意見不會再從清單消失。」），不寫程式裡的名字。
- 接著依序寫：安裝（Mac、Windows 各一行，加上從舊版更新要注意的事）、已知問題、完整的變更（跟上一版的比較連結）、兩個檔的 SHA-256。
- 範例：[v0.1.3 的說明](https://github.com/divest0111/slide-annotator/releases/tag/v0.1.3)。
