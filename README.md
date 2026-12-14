# 簡報標註台

在投影片上**點一下或框起來，打字或用講的說哪裡不好**，讓 Claude 直接幫你改。
不用再打「第幾頁第幾行的那個描述」。

- 點一段文字、點圖片、拖一個框、點講稿裡的一句
- 送出後 Claude 只收到「第幾頁、哪個物件、原文、你的意見」，省 token
- 改完畫面自動更新，可以看修改前、退回上一版
- 原始 pptx 不會被動到，修改存在同一個資料夾的 `檔名_edit.pptx`
- 語音辨識在你自己的電腦上跑，聲音不上傳

## 需要什麼

| 項目 | 必要？ |
|---|---|
| Windows 10 / 11 | 必要 |
| Microsoft PowerPoint（桌面版） | 必要，投影片轉圖靠它 |
| Python 3.10 – 3.12 | 必要 |
| Claude Code 或 Claude 桌面 App | 必要，實際修改由 Claude 做 |
| NVIDIA 顯卡 | 只有想用本機語音模型時才需要 |

## 安裝前：先評估你的電腦要裝哪些模組

標註台本體很小。語音和標點是**像積木一樣的選配模組**，裝不裝都能用。

| 模組 | 選項 | 佔用空間（含套件） | 建議硬體 | 效果 |
|---|---|---|---|---|
| 本體 | （一定裝） | 約 50 MB | 任何能跑 PowerPoint 的電腦 | 點選、框選、打字給意見 |
| 語音 | `breeze` | 約 7.4 GB | NVIDIA 顯卡 6 GB 以上（實測用掉 3.4 GB） | 聯發科 Breeze ASR 25，台灣華語＋中英混講 |
| 語音 | `turbo` | 約 6 GB | NVIDIA 顯卡 4 GB 以上 | Whisper large-v3-turbo |
| 語音 | `small` | 約 2 GB 起 | 沒有顯卡也能跑 | Whisper small，較不準 |
| 語音 | `none` | 0 | — | 改用 Windows 內建語音輸入（Win + H） |
| 標點 | `yes` / `no` | 約 100 MB | 只用 CPU | 幫辨識出的文字加標點 |

只有 `breeze` 的大小和顯示記憶體是實測值，其他是估計值；`turbo` 和 `small` 還沒實際跑過。

怎麼選：

- 有 6 GB 以上的 NVIDIA 顯卡 → `breeze` ＋ 標點
- 筆電、顯卡小或沒有顯卡 → `none`（用 Win + H），最省

## 安裝

在這個資料夾開 PowerShell：

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

它會偵測你的顯卡、給建議，再問你要裝哪些模組。也可以直接指定：

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1 -Voice breeze -Punctuation yes
```

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1 -Voice none -Punctuation no
```

套件裝在資料夾裡的 `.venv`，模型下載到 `models`，不會影響電腦上其他 Python 專案。
想換模組就再執行一次。

## 使用

### 搭配 Claude（主要用法）

1. 用 Claude Code / Claude 桌面 App 打開這個資料夾
2. 跟它說：「打開標註台，改 `D:\...\我的簡報.pptx`」
3. 在標註台上圈選、給意見，可以累積很多則
4. 按「送出」。Claude 收到後修改，畫面自動更新
5. 看結果，不滿意就按「退回上一版」或再圈一次

右上角顯示「● Claude 正在等你的意見」時，按送出它就會自動開始。
如果沒有顯示，送出後到聊天室打「改」。

**用完按右上角的「關閉標註台」**（按兩下確認）。忘了按也沒關係：你在別的聊天室打開標註台時，
新的那個會自動接手，不用回去停掉舊的。

### 自動模式：不用開聊天室

```powershell
powershell -ExecutionPolicy Bypass -File start.ps1 -Auto
```

按「送出」後，標註台會自己在背景執行 `claude -p` 修改簡報，改完畫面自動更新，不用開聊天室。

- Claude 桌面 App 的登入和命令列的 `claude` 是分開的。第一次啟動時如果還沒登入，標註台會自己在**無痕視窗**開登入頁（不會沿用瀏覽器裡已登入的其他帳號），
  選和 Claude 桌面 App 同一個、有付費方案的帳號，再把頁面給的代碼貼回標註台的視窗即可，不用手動打指令。
- 每次送出都是一個新的 Claude Code 對話，只靠 `CLAUDE.md`、風格檔和修改紀錄接續，費用算在你的 Claude 用量裡。
  單次花費上限預設 2 美元，可用 `app.server --auto-budget` 調整，`--auto-model sonnet` 可換較省的模型。
- 背景沒有人能按「允許」，所以只放行讀檔、寫 `workspace/` 和執行 `.venv` 的 Python（`app/auto.py` 的 `ALLOWED_TOOLS`）。
  能執行 Python 就等於能執行任意程式，這只是限制 Claude 會用的工具，不是沙盒。
- 看不懂的意見不會猜著改，會在畫面上說明需要你補充什麼。執行紀錄在 `workspace/auto.log`。
- 同時在聊天室說「打開標註台」的話，聊天室會接手接收意見，自動模式就停止。

### 只開介面

```powershell
powershell -ExecutionPolicy Bypass -File start.ps1 "D:\path\slides.pptx"
```

## 操作方式

| 想做的事 | 怎麼做 |
|---|---|
| 指某段文字 | 點它 |
| 指一張圖 | 點它 |
| 指一個版面區域 | 拖一個框 |
| 指講稿的某句 | 點那一句（或反白幾個字再點） |
| 對整頁給意見 | 什麼都不選，直接打字 |
| 用講的 | 按「說話」或 `Ctrl + M`，說完再按一次 |
| 加到清單 | `Ctrl + Enter` |
| 自己改講稿（不花 token） | 講稿右邊的「直接修改」 |
| 在 PowerPoint 改過檔案後 | 存檔、關閉，再按「重新讀取」 |
| 換一份簡報 | 右上角「開啟簡報」：貼上路徑、按「瀏覽…」選檔，或點最近開過的 |

## 越改越懂你：三層紀錄

| 層 | 檔案 | 內容 | 誰寫 |
|---|---|---|---|
| 1. 完整紀錄 | `profile/log.md` | 每次的意見、改前、改後、退回、你自己改的地方，附時間 | 程式自動 |
| 2. 單份整理 | `profile/decks/<簡報名稱>.md` | 只適用某一份簡報的決定 | Claude |
| 3. 共用風格 | `profile/slide-style.md` | 每次報告都適用的寫法、排版、講稿口氣 | Claude 提議，你同意才加 |

累積 10 則新紀錄，Claude 會自動提議整理；也可以隨時說「整理一下」。
同一個地方改第二次以上，紀錄裡會標出來。

`profile/` 是你個人的資料，不會上傳 GitHub。換電腦時想沿用風格，把這個資料夾複製過去。

## 麥克風注意事項

按「說話」後是**電腦上的程式直接收音**，不是瀏覽器收音，所以 Claude 桌面 App 的右側面板、
Chrome、Edge 都能用，也不會跳出瀏覽器的麥克風授權。

- 用的是 Windows 的**預設麥克風**。要換裝置：設定 → 系統 → 音效 → 輸入。
- 錄不到聲音：設定 → 隱私權與安全性 → 麥克風，開啟「讓傳統型應用程式存取您的麥克風」。
- 只有在你按下「說話」到「說完了」之間收音，最長 3 分鐘會自動停止。聲音只留在記憶體，辨識完就丟掉。

## 常見問題

- **存檔失敗**：`_edit.pptx` 正開在 PowerPoint 裡，關掉再試。
- **轉圖失敗**：確認 PowerPoint 能正常打開，沒有跳出啟用或登入視窗。
- **語音模型載入失敗**：重新執行 `setup.ps1`；顯示記憶體不夠就改選 `small` 或 `none`。
- **改掉連接埠**：改 `config.json` 的 `port`（同時改 `.claude/launch.json`）。

## 目前的限制

- 只支援 Windows。
- 畫面是靜態圖片，不顯示動畫。
- 跨過公式的文字替換需要分段處理，公式本身不會被改。
- 用「直接修改」存講稿時，講稿裡的字型格式會重設。
- 會議錄音逐字稿還沒做。

## 專案結構

```
setup.ps1            安裝（選模組）
start.ps1            只開介面
CLAUDE.md            給 Claude 看的操作流程
app/
  server.py          本機網頁伺服器（只接受本機連線）
  web/               介面
  render.ps1         用 PowerPoint 轉圖並抓每段文字的位置
  edit.py            修改 pptx
  wait.py            把你的意見整理給 Claude
  profile.py         三層紀錄
  plugins/           選配模組：voice.py、recorder.py（收音）、punctuation.py
requirements/        每個模組各自的套件清單
```

要加新模組：在 `app/plugins/` 加一個檔案，在 `plugins/__init__.py` 載入它，
並在 `setup_wizard.py` 加安裝步驟。

## 用到的開源模型

- [Breeze ASR 25](https://huggingface.co/MediaTek-Research/Breeze-ASR-25)（MediaTek Research）
- [CT-Transformer 標點模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/punctuation-models)（透過 sherpa-onnx 執行）

模型不包含在本專案內，安裝時才下載，授權依各模型頁面。
