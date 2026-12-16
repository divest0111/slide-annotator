# 簡報精修台 SlidePolish

（原名「簡報標註台」）

在投影片上**點一下或框起來，打字或用講的說哪裡不好**，讓 Claude 直接幫你改。
簡報精修台用來精修已經做好的簡報，不負責從零生成。
不用再打「第幾頁第幾行的那個描述」。

- 點一段文字、點圖片、拖一個框、點講稿裡的一句
- 送出後 Claude 只收到「第幾頁、哪個物件、原文、你的意見」，省 token
- 改完畫面自動更新，可以看修改前、退回上一版
- 原始 pptx 不會被動到，修改存在同一個資料夾的 `檔名_latest.pptx`（較早開始的簡報是 `檔名_edit.pptx`，照用）
- 語音可以在自己的電腦上辨識，也可以用實驗室的共用語音伺服器

## 需要什麼

| 項目 | 必要？ |
|---|---|
| macOS（Apple 晶片）或 Windows 10 / 11 | 必要 |
| Microsoft PowerPoint（桌面版） | 必要，投影片轉圖靠它 |
| Claude 桌面 App 或 Claude Code（命令列） | 必要，實際修改由 Claude 做；用你的訂閱額度 |

Python 不用自己裝：App 第一次打開時會裝一份自己用的。

## 安裝

1. 從 GitHub 的 Releases 下載：Mac 是 `SlidePolish-<版本>-mac-arm64.dmg`，打開後把「簡報精修台」拖到「應用程式」；
   Windows 是 `SlidePolish-<版本>-win-x64.exe`。
2. **Mac 第一次打開會被擋下**（App 還沒有 Apple 的開發者簽章）：出現「無法確認開發者」就按「完成」，
   到「系統設定 › 隱私權與安全性」往下找到「簡報精修台」，按「強制打開」。之後就不會再問。
3. 第一次打開會先看到歡迎頁，按「開始設定」後一步一步帶你設定：
   - **程式環境**：按「安裝」。App 會下載一份自己的 Python 3.12 和套件（約 110 MB，一兩分鐘），
     放在 `~/Library/Application Support/slide-annotator`（Windows：`%APPDATA%\slide-annotator`），不影響電腦上其他的 Python。
   - **允許使用 PowerPoint**：按「試轉一頁」，macOS 問能不能控制 Microsoft PowerPoint 時按「好」。
     如果顯示「取用其他 App 的資料」被擋，按「打開系統設定」，在「檔案與檔案夾 › 簡報精修台」
     **打開底下兩個開關**（「Microsoft PowerPoint」和「由 Microsoft 錯誤報告及其附屬 App 共享的資料」），再回來按「重新檢查」。
   - **語音輸入**（選填）：共用語音伺服器的網址已經填好，**金鑰向實驗室拿**，填好按「測試連線」再按「套用」。
   - **連接 Claude**：選「搭配聊天室」或「自動模式」。
4. 之後隨時按右上角的 ⚙（或 ⌘,）改設定；按右上角的 ? 看怎麼連接 Claude。
5. **Mac 更新到新版後**，App 會自己打開設定的 PowerPoint 頁：照上面再打開一次那兩個開關，按「重新檢查」。
   （macOS 把每一版當成新的 App，舊版允許過的不算數；App 會先把舊記錄清掉，開關才開得住。）

## 連接 Claude

1. **簡報所在的資料夾就是它的專案資料夾**：照原本的放法；參考資料（例如論文原文）放在同一個資料夾，Claude 改的時候會參考。
   簡報精修台只會在簡報旁邊多加三樣東西：

   ```
   你的專案資料夾/
   ├─ 簡報.pptx                ← 你做好的簡報（原始檔，不會被動）
   ├─ 簡報_latest.pptx         ← 最新編輯版
   ├─ old_versions/            ← 修改前的版本：每次送出一版，最近 10 輪全留，更早的每天一份
   └─ .slide-annotator/        ← 這份簡報的紀錄
   ```

2. **拷貝提示**：按右上角的 ?（設定的「Claude」分頁）按「拷貝提示」，或用選單「說明 › 拷貝給 Claude 的提示」（⌘⇧K）。
   提示只有一行，告訴 Claude 簡報精修台的說明在哪，每份簡報都貼同一段。
3. **在專案資料夾開 Claude 新對話，貼上送出**：Claude 桌面 App 切到「Code」選這個資料夾，或在終端機 `cd` 過去執行 `claude`。
   Claude 問能不能執行指令時按允許。右上角變成「Claude 在線」，就能圈選、送出。

不同專案各用各的對話，不會互相干擾。兩邊靠同一批檔案溝通，不用 API 金鑰。

### 自動模式：不用開聊天室

設定的「Claude」分頁選「自動模式」，登入命令列的 Claude Code（和桌面 App 的登入是分開的，選有訂閱的帳號）。
之後按「送出」，簡報精修台就在背景執行 `claude -p` 修改，改完畫面自動更新。

- 每次送出是一個新的 Claude 對話，靠 `CLAUDE.md`、風格檔和修改紀錄接續，用的是你的訂閱額度。
- 背景沒有人能按「允許」，所以只放行讀檔、寫 `workspace/` 和執行程式資料夾裡的 Python（`app/auto.py` 的 `ALLOWED_TOOLS`）。
  能執行 Python 就等於能執行任意程式，這只是限制 Claude 會用的工具，不是沙盒。
- 看不懂的意見不會猜著改，會在畫面上說明需要你補充什麼。執行紀錄在 `workspace/auto.log`。
- 聊天室裡的 Claude 在等意見時，交給聊天室，自動模式暫停。

## 操作方式

| 想做的事 | 怎麼做 |
|---|---|
| 選要改的簡報 | 每次打開 App 先選：點「最近開過」的一份，或按「從 Finder 選擇…」（Windows：「從檔案總管選擇…」） |
| 指某段文字、一張圖 | 點它 |
| 指一個版面區域 | 拖一個框 |
| 指講稿的某句 | 點那一句（或反白幾個字再點） |
| 對整頁給意見 | 什麼都不選，直接打字 |
| 用講的 | 按「說話」或 `Ctrl + M`，說完再按一次 |
| 加到清單 | ⌘↩（Windows：`Ctrl + Enter`） |
| 換頁 | ← → 或 ↑ ↓ |
| 自己改講稿（不花 token） | 講稿右邊的「直接修改」：邊打邊自動儲存，換頁也不會丟 |
| 講稿要看多一點 | 把投影片下面那條線往上拖（雙擊恢復） |
| 在 PowerPoint 改過檔案後 | 存檔、關閉，再按「重新讀取」 |
| 換一份簡報 | 「開啟簡報」、把 pptx 拖進視窗或 Dock 圖示，或選單「檔案 › 最近開啟」 |
| 改簡報的名字 | 按標題列的簡報名稱，打新名字按 Return（原始檔、`_latest`、紀錄、舊版本一起改） |
| 退回 | 「退回上一版」：整輪一起退 |

## 語音

| 選項 | 下載 | 適合 |
|---|---|---|
| 共用語音伺服器 | 不用 | 任何電腦（要連得到伺服器）；伺服器怎麼架見 [server/asr](server/asr/README.md) |
| 這台電腦跑模型 | 1–3 GB | 16 GB 以上記憶體，或 6 GB 以上的 NVIDIA 顯卡 |
| 不用語音 | — | 打字，或用系統聽寫（Mac 按兩下 Fn／🌐，Windows 按 Win + H） |

- **錄音在你的電腦上錄**，只在按下「說話」到「說完了」之間收音，最長 3 分鐘。用共用伺服器時，只有那一段聲音會送去辨識，辨識完就丟掉。
- 共用伺服器的網址、金鑰和模型存在這台電腦的 `config.json`，不會上傳 GitHub。
- 語音還沒設定好時，「說話」按鈕是淡色的；滑過去會說原因，按下去會打開設定的「語音」分頁。

## 紀錄分層，不會混

| 層 | 放在哪 | 內容 | 誰寫 |
|---|---|---|---|
| 公版（選填） | 程式資料夾的 `profile/lab/`（`rules.md`、`template.pptx`） | 實驗室或團隊共用的簡報規則；範本是插入新投影片時參考的版面 | 實驗室或團隊提供（設定可選範本） |
| 個人風格 | 程式資料夾的 `profile/slide-style.md` | 你每份簡報都適用的寫法、排版、講稿口氣 | Claude 提議，你同意才加 |
| 這份簡報 | 簡報旁邊的 `.slide-annotator/<簡報名稱>/` | `notes.md` 這份簡報的決定；`log.md`、`memory.jsonl` 每次的意見、改前改後、退回、你自己改的 | `notes.md` 由 Claude 寫，其他程式自動 |
| 舊版本 | 簡報旁邊的 `old_versions/` | 每次送出一版；最近 10 輪全留（設定可改），更早的每天留一份、留 30 天 | 程式自動 |

一份簡報的精修只會寫進那份簡報自己的紀錄。只有你明確同意（例如「以後都這樣」），Claude 才會把習慣寫進個人風格，
所以不會因為一份簡報的修改，讓之後的簡報跑掉。這份簡報累積 10 則新紀錄時，Claude 會提議整理；也可以隨時說「整理一下」。

## Mac：PowerPoint 在背景執行

PowerPoint for Mac 沒有「不開視窗」的模式，所以簡報精修台讓 PowerPoint **隱藏起來執行**（等於幫它按 ⌘H），
轉圖時畫面上什麼都不會出現，也不會搶走你正在用的視窗。

- **不會跳「啟用巨集」**：轉圖程式是一段巨集（`app/mac/SlideAnnotator.bas`），第一次轉圖時自動裝成 PowerPoint 的增益集
  `SlideAnnotator.ppam`，放在 Office 的啟動資料夾。PowerPoint 啟動時自己載入，不會詢問；**Office 的巨集安全性設定不用改**，
  其他簡報裡的巨集照樣會先問你。增益集只有簡報精修台呼叫時才會動作；要移除，在設定的「PowerPoint」分頁按「移除」。
- 增益集裝不起來的電腦會改用巨集檔：PowerPoint 每次啟動後第一次轉圖會問「此簡報包含巨集」，按「啟用巨集」。
- 轉完 PowerPoint 會**留在背景**（Dock 上看得到圖示），下次轉圖就不用再等它啟動。隨時可以 ⌘Q 結束。
- 你自己正開著別的簡報在用 PowerPoint 時，簡報精修台不會把它藏起來，只把轉圖用的視窗縮到 Dock。
- **存檔保護**：Mac 的 PowerPoint 不會鎖住開著的檔案，所以存檔前會檢查 PowerPoint 有沒有開著 `_latest.pptx`，開著就不存，請先關掉。
- 速度（M1）：PowerPoint 已在背景時，單頁約 1 秒，50 頁約 8 秒；第一次要加上 PowerPoint 啟動的時間。
- 已知差異：縮放過的群組裡「自動調整大小」的文字框，PowerPoint for Mac 回報的段落方框可能和畫出來的字對不上。

## 常見問題

- **存檔失敗**：`_latest.pptx` 正開在 PowerPoint 裡，關掉再試。
- **轉圖失敗**：設定的「PowerPoint」分頁按「試轉一頁」，照它說的修。
- **Mac 顯示不能控制 PowerPoint**：系統設定 › 隱私權與安全性 › 自動化，在「簡報精修台」打開 Microsoft PowerPoint。
- **錄不到聲音**：Mac 在「系統設定 › 隱私權與安全性 › 麥克風」允許簡報精修台；Windows 在「隱私權與安全性 › 麥克風」允許傳統型應用程式。

## 目前的限制

- 畫面是靜態圖片，不顯示動畫。
- 跨過公式的文字替換需要分段處理，公式本身不會被改。
- 用「直接修改」改講稿時，講稿裡的字型格式會重設。
- Windows 版在 Windows 10 測過；Windows 11、真的麥克風錄音、登入 Claude 後的自動模式還沒測過。Intel Mac 還沒測過。

## 開發

```sh
./setup.sh                         # 第一次：在這個資料夾裝 .venv（Windows：setup.ps1）
npm --prefix desktop install       # 第一次
npm --prefix desktop start         # 開發：直接跑這個資料夾的程式，改了重新載入就生效，不用打包
npm --prefix desktop run dist:mac  # 打包成 desktop/dist/SlidePolish-<版本>-mac-arm64.dmg（Windows：dist:win）
```

- **改介面或程式之前，先讀 [desktop/DESIGN.md](desktop/DESIGN.md)（設計規範）**：圓角、顏色、公版元件、動態、文字，以及寫程式的「要／不要」。
  每個元件長什麼樣、怎麼建立，看 `desktop/kit.html`。用 AI 幫忙改的話，也請它先讀這份。
- 開發時用 `npm start`，不要每改一次就打包：打包版每次的簽名都不同，macOS 會把它當成新的 App，權限要重新允許。
- App 只有一條路到程式：Electron 把畫面的請求經過管線交給 `app.bridge`，不開任何連接埠。
- App 的名字只寫在 `app/brand.json`，程式、畫面和打包設定都從它讀。改名時改它，再搜尋 README.md 和 CLAUDE.md。
- 實驗室預設值放在 `desktop/lab.json`（語音伺服器網址和模型）。**不要放金鑰**：App 放在 GitHub 上誰都能下載。

### 三個地方，各放各的

| 地方 | 誰用 | 裡面有什麼 | AI 在這裡讀到什麼 |
|---|---|---|---|
| **專案**（從 GitHub clone） | 要改 App 的開發者 | 全部原始碼、`desktop/`、設計規範 | 根目錄的 `CLAUDE.md`，含最後一節「要改的是 App 本身」→ `desktop/DESIGN.md` |
| **App 的資料夾**（`~/Library/Application Support/slide-annotator`、`%APPDATA%\slide-annotator`） | App 自己管理 | App 放的：`CLAUDE.md`、`README.md`、`app/`、`requirements/`。設定時建立：`.venv`、`config.json`。使用時產生：`workspace/`、`profile/` | `CLAUDE.md`，只有改簡報的流程。沒有設計規範，也沒有 `desktop/` |
| **使用者的專案資料夾** | 改簡報的使用者 | 簡報、參考資料、`<檔名>_latest.pptx`、`old_versions/`、`.slide-annotator/` | 對話開在這裡；提示叫它去讀 App 資料夾的 `CLAUDE.md` |

- 專案是唯一的來源。打包前 `desktop/scripts/stage.mjs` 把 `app/`、`requirements/`、`CLAUDE.md`、`README.md` 和 [uv](https://docs.astral.sh/uv/)
  放進 App，並拿掉 `CLAUDE.md` 裡給開發者的那一節（`<!-- developers -->` 之間）。
- App 第一次啟動時把程式複製到 App 的資料夾，之後每次出新版覆蓋 `app/` 和 `requirements/`；`.venv`、`config.json`、`workspace/`、`profile/` 不動。
- 給開發者的東西放在 `desktop/` 或那一節裡，就不會出現在使用者那邊。不要在 App 的資料夾裡改程式，更新時會被覆蓋。

### 專案結構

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
server/asr/          共用語音伺服器（選配，架在有 GPU 的機器上）
setup.sh / setup.ps1 開發用：在這個資料夾裝 .venv
```

要加新模組：在 `app/plugins/` 加一個檔案，在 `plugins/__init__.py` 載入它，並在 `setup_wizard.py` 加安裝步驟。

## 用到的開源模型

- [Breeze ASR 25](https://huggingface.co/MediaTek-Research/Breeze-ASR-25)（MediaTek Research）
- [CT-Transformer 標點模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/punctuation-models)（透過 sherpa-onnx 執行）

模型不包含在本專案內，安裝時才下載，授權依各模型頁面。
