# 簡報標註台

在投影片上**點一下或框起來，打字或用講的說哪裡不好**，讓 Claude 直接幫你改。
不用再打「第幾頁第幾行的那個描述」。

- 點一段文字、點圖片、拖一個框、點講稿裡的一句
- 送出後 Claude 只收到「第幾頁、哪個物件、原文、你的意見」，省 token
- 改完畫面自動更新，可以看修改前、退回上一版
- 原始 pptx 不會被動到，修改存在同一個資料夾的 `檔名_edit.pptx`
- 語音辨識在你自己的電腦上跑，聲音不上傳（電腦跑不動模型時，也可以改用你們自己架的共用伺服器，見「共用語音伺服器」）

## 需要什麼

| 項目 | 必要？ |
|---|---|
| Windows 10 / 11，或 macOS | 必要（Mac 版見下方「macOS」） |
| Microsoft PowerPoint（桌面版） | 必要，投影片轉圖靠它（Mac 用 PowerPoint for Mac） |
| Python 3.10 – 3.12 | 必要（Mac 也可以只裝 [uv](https://docs.astral.sh/uv/)，安裝程式會用它取得 Python） |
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
| 語音 | `remote` | 約 30 MB | 任何電腦（要連得到伺服器） | 錄音在本機，辨識交給共用伺服器，見「共用語音伺服器」 |
| 語音 | `none` | 0 | — | 改用 Windows 內建語音輸入（Win + H） |
| 標點 | `yes` / `no` | 約 100 MB | 只用 CPU | 幫辨識出的文字加標點 |

只有 `breeze` 的大小和顯示記憶體是實測值，其他是估計值；`turbo` 和 `small` 還沒實際跑過。

怎麼選：

- 有 6 GB 以上的 NVIDIA 顯卡 → `breeze` ＋ 標點
- 筆電、顯卡小或沒有顯卡 → `none`（用 Win + H），最省
- 實驗室有架共用語音伺服器 → `remote`，任何電腦都能用「說話」

## 安裝

Mac 請看下方「macOS」。Windows 在這個資料夾開 PowerShell：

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

### 共用語音伺服器

沒有顯示卡的電腦（例如 8 GB 的 Mac）跑不動語音模型，可以讓一台有 GPU 的伺服器幫大家辨識。
伺服器怎麼架見 [server/asr](server/asr/README.md)；架好後每台電腦這樣設定（Mac 把指令換成 `./setup.sh --voice remote …`）：

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1 -Voice remote -VoiceUrl https://你的伺服器/asr -VoiceModel qwen
```

它會問金鑰（向架伺服器的人拿）。網址、金鑰和模型存在這台電腦的 `config.json`，這個檔不會上傳 GitHub。

- **錄音仍然在你的電腦上錄**，只有按下「說完了」之後那一段聲音會送到伺服器；伺服器辨識完就丟掉，不存檔。
- **模型可選**：`qwen`（Qwen3-ASR，內容最完整、自帶標點）或 `breeze`（Breeze ASR 25，台灣華語、不留語助詞）。
  想換就改 `config.json` 裡 `voice.model`，或重跑一次安裝。
- **連不上伺服器時**「說話」按鈕會先藏起來，改用系統內建的聽寫；連上後按鈕會自己回來。
- 打開標註台和開始錄音時都會通知伺服器先載入模型，所以說完通常一兩秒就有結果。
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

## macOS

Mac 版一樣由 **PowerPoint for Mac** 轉圖、抓每段文字的位置，畫面和 Windows 版相同。
實測環境：Apple M1、macOS 27、PowerPoint for Mac 16.78。Intel Mac 還沒測過。

### 安裝與啟動

在這個資料夾開「終端機」：

```sh
./setup.sh                                    # 偵測 Apple 晶片和記憶體、給建議，再問要裝哪些模組
./setup.sh --voice none --punctuation no      # 直接指定（也接受 setup.ps1 的 -Voice / -Punctuation 寫法）
./start.sh ~/Documents/slides.pptx            # 只開介面
./start.sh --auto                             # 自動模式
```

給 Claude 的指令把 `.venv\Scripts\python` 換成 `.venv/bin/python`；Claude 桌面 App 的預覽設定用 `slide-annotator-mac`。

### PowerPoint 在背景執行

PowerPoint for Mac 沒有「不開視窗」的模式，所以標註台讓 PowerPoint **隱藏起來執行**（等於幫它按 ⌘H），
轉圖時畫面上什麼都不會出現，也不會搶走你正在用的視窗。

- **第一次會問的事**，都按允許：
  1. macOS 問「終端機想要控制 Microsoft PowerPoint」→ 允許（之後在「系統設定 > 隱私權與安全性 > 自動化」可以改）。
  2. macOS 可能問終端機能不能「取用其他 App 的資料」→ 允許（標註台要把增益集放進 Office 的資料夾）。
  3. 用語音時，macOS 會問終端機能不能用麥克風。
- **不會跳「啟用巨集」**。標註台的轉圖程式是一段巨集（`app/mac/SlideAnnotator.bas`），第一次轉圖時會自動裝成
  PowerPoint 的增益集 `SlideAnnotator.ppam`，放在 Office 的啟動資料夾
  （`~/Library/Group Containers/UBF8T346G9.Office/User Content.localized/Startup.localized/PowerPoint/`）。
  PowerPoint 每次啟動會自己載入這個資料夾裡的增益集，不會詢問；**Office 的巨集安全性設定不用改**，
  Word、Excel 和其他簡報裡的巨集照樣會先問你。這個增益集只有標註台呼叫時才會動作。
- 轉完 PowerPoint 會**留在背景**（Dock 上看得到圖示），下次轉圖就不用再等它啟動。隨時可以 ⌘Q 結束，
  下次會自動以隱藏狀態重開。
- **移除增益集**：執行 `.venv/bin/python -m app.mac.powerpoint remove-addin`。不要直接刪檔案：PowerPoint 會記得載入過的增益集，
  檔案不見了它每次啟動都會說「無法載入增益集」（真的遇到時，把檔案裝回去再用上面的指令移除：
  `.venv/bin/python -m app.mac.powerpoint install-addin`）。
- 增益集裝不起來的電腦（沒有啟動資料夾，或 PowerPoint 不肯載入）會改用巨集檔：PowerPoint 每次啟動後第一次轉圖
  會問「此簡報包含巨集」，按「啟用巨集」，它會短暫出現讓你按，按完再藏起來。
- 如果你自己正開著別的簡報在用 PowerPoint，標註台不會把它藏起來，只把轉圖用的視窗縮到 Dock。
- PowerPoint 有沙盒限制，轉圖時會先把簡報複製到 `~/Library/Containers/com.microsoft.Powerpoint/Data/slide-annotator/`，轉完刪掉。
- 速度（M1）：PowerPoint 已在背景時，單頁約 1 秒，50 頁約 8 秒；第一次要加上 PowerPoint 啟動的時間。

### 跟 Windows 版不同的地方

- **存檔保護**：Mac 的 PowerPoint 不會鎖住開著的檔案，所以標註台存檔前會問 PowerPoint 有沒有開著 `_edit.pptx`，
  開著就不存，請你先關掉（不然 PowerPoint 之後存檔會蓋掉 Claude 的修改）。
- **語音輸入**：沒裝語音模組時，用 macOS 內建的聽寫（按兩下 Fn／🌐 鍵）。語音模組在 Apple 晶片上用 MPS 跑；
  8 GB 記憶體的 Mac 建議 `remote`（有共用語音伺服器的話）、`none` 或 `small`，Breeze 在 MPS 上的速度還沒實測。
- **麥克風**：用「系統設定 > 聲音 > 輸入」選的裝置。錄不到聲音時，到「系統設定 > 隱私權與安全性 > 麥克風」允許終端機。
- **表格**：PowerPoint for Mac 回報的表格文字位置是相對於儲存格的，巨集會用 PowerPoint 給的儲存格位置、邊距和對齊方式換算成投影片座標。
- **已知差異**：縮放過的群組裡「自動調整大小」的文字框，PowerPoint for Mac 回報的段落方框可能和畫出來的字對不上。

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
  Mac 上用 `.venv/bin/python -m app.mac.powerpoint status` 看增益集有沒有裝好；PowerPoint 有問巨集的話按「啟用巨集」。
- **Mac 顯示「macOS 不允許控制 PowerPoint」**：系統設定 > 隱私權與安全性 > 自動化，允許終端機控制 Microsoft PowerPoint。
- **語音模型載入失敗**：重新執行 `setup.ps1`（Mac 是 `./setup.sh`）；記憶體不夠就改選 `small` 或 `none`。
- **改掉連接埠**：改 `config.json` 的 `port`（同時改 `.claude/launch.json`）。

## 目前的限制

- 支援 Windows 和 macOS（Mac 版的差異見上方「macOS」）。
- 畫面是靜態圖片，不顯示動畫。
- 跨過公式的文字替換需要分段處理，公式本身不會被改。
- 用「直接修改」存講稿時，講稿裡的字型格式會重設。
- 會議錄音逐字稿還沒做。

## 專案結構

```
setup.ps1 / setup.sh 安裝（選模組；.sh 是 macOS 版）
start.ps1 / start.sh 只開介面
CLAUDE.md            給 Claude 看的操作流程
app/
  server.py          本機網頁伺服器（只接受本機連線）
  web/               介面
  render.ps1         用 PowerPoint 轉圖並抓每段文字的位置（Windows）
  mac/               macOS 版的轉圖：powerpoint.py 控制隱藏的 PowerPoint，
                     SlideAnnotator.bas 是在 PowerPoint 裡執行的巨集，vbaproject.py 把它包成增益集（.ppam）
  edit.py            修改 pptx
  wait.py            把你的意見整理給 Claude
  profile.py         三層紀錄
  plugins/           選配模組：voice.py、remote_voice.py（共用伺服器）、recorder.py（收音）、punctuation.py
requirements/        每個模組各自的套件清單
server/asr/          共用語音伺服器（選配，架在有 GPU 的機器上）
```

要加新模組：在 `app/plugins/` 加一個檔案，在 `plugins/__init__.py` 載入它，
並在 `setup_wizard.py` 加安裝步驟。

## 用到的開源模型

- [Breeze ASR 25](https://huggingface.co/MediaTek-Research/Breeze-ASR-25)（MediaTek Research）
- [CT-Transformer 標點模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/punctuation-models)（透過 sherpa-onnx 執行）

模型不包含在本專案內，安裝時才下載，授權依各模型頁面。
