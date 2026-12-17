<p align="center">
  <img src="desktop/build/icon.png" width="96" alt="">
</p>

<h1 align="center">簡報精修台 SlidePolish</h1>

<p align="center">
  在投影片上點一下、框一塊，說哪裡不好，Claude 直接幫你改 pptx。
</p>

<p align="center">
  <a href="https://github.com/divest0111/slide-annotator/releases/latest"><img src="https://img.shields.io/github/v/release/divest0111/slide-annotator?label=%E4%B8%8B%E8%BC%89" alt="下載最新版"></a>
  <img src="https://img.shields.io/badge/macOS-Apple%20%E6%99%B6%E7%89%87-111?logo=apple" alt="macOS（Apple 晶片）">
  <img src="https://img.shields.io/badge/Windows-10%20%7C%2011-0078D6" alt="Windows 10 和 11">
</p>

<p align="center">
  <img src="docs/images/main.webp" width="900" alt="簡報精修台的主畫面：左邊是投影片，右邊是意見清單">
</p>

簡報精修台用來**精修已經做好的簡報**，不負責從零生成。你不用再打「第三頁第二點那一句……」，直接在投影片上指給 Claude 看，
說哪裡要改，Claude 就改那個地方。（原名「簡報標註台」）

## 功能

- **指哪改哪**：點一段文字、一張圖，拖一個框，或點講稿裡的一句。
- **打字或用講的**：語音可以在自己的電腦上辨識，也可以用共用的語音伺服器。
- **省 token**：Claude 只收到「第幾頁、哪個物件、原文、你的意見」，不用每次讀整份簡報。
- **改完馬上看到**：畫面自動更新，可以看修改前的樣子，不滿意就整輪退回。
- **原始檔不會被動**：修改存在旁邊的 `檔名_latest.pptx`，每次送出前的版本都會留著。
- **記得你的習慣**：每份簡報有自己的紀錄；你同意的寫法，之後的簡報也會照做。
- **兩種用法**：開著 Claude 對話一起改，或打開自動模式，按「送出」就在背景改好。
- **Mac 和 Windows 都能用**：用你電腦上的 Microsoft PowerPoint 轉圖，看到的就是 PowerPoint 畫出來的樣子。

## 下載安裝

到 [Releases](https://github.com/divest0111/slide-annotator/releases/latest) 下載最新版：

| 系統 | 下載這個檔案 |
|---|---|
| macOS（Apple 晶片） | `SlidePolish-<版本>-mac-arm64.dmg` |
| Windows 10 / 11（64 位元） | `SlidePolish-<版本>-win-x64.exe` |

**需要**：Microsoft PowerPoint（桌面版），以及 [Claude 桌面 App](https://claude.ai/download) 或 Claude Code（用你自己的訂閱額度，不用 API 金鑰）。
Python 不用自己裝，App 第一次打開時會裝一份自己用的，不影響電腦上其他的 Python。

- **Mac**：打開 dmg，把「簡報精修台」拖到「應用程式」。第一次打開會被 macOS 擋下（App 還沒有 Apple 的開發者簽章）：
  到「系統設定 › 隱私權與安全性」往下找到「簡報精修台」，按「強制打開」。
- **Windows**：按兩下安裝檔，照步驟按「下一步」「安裝」，不需要系統管理員權限。
  如果出現「Windows 已保護您的電腦」，按「其他資訊」，再按「仍要執行」。

第一次打開，App 會一步一步帶你設定：**程式環境**（必要，約 110 MB）、**PowerPoint**、**語音**（選填）、**連接 Claude**。

> [!NOTE]
> **Mac 更新到新版後**，要到「系統設定 › 隱私權與安全性 › 檔案與檔案夾 › 簡報精修台」重新打開兩個開關，再按「重新檢查」。
> macOS 把每一版當成新的 App，App 會自己打開那一頁提醒你。

## 快速開始

1. **選簡報**：打開 App，點「最近開過」的一份，或按「從 Finder 選擇…」（Windows：「從檔案總管選擇…」），也可以把 pptx 拖進視窗。
2. **連接 Claude**：按右上角的 ?，按「拷貝提示」。在簡報所在的資料夾開一個新的 Claude 對話
   （桌面 App 切到「Code」選這個資料夾，或在終端機 `cd` 過去執行 `claude`），貼上送出；Claude 問能不能執行指令時按允許。
   右上角變成「Claude 在線」就可以了。
3. **給意見**：在投影片上點或框起來，寫下要怎麼改，按「加入意見」。一次可以加很多則。
4. **送出**：Claude 改完，畫面自動更新。不滿意就按「退回上一版」。

不想開著對話？到設定（⚙）的「Claude」分頁選**自動模式**，之後按「送出」就在背景修改。

<p align="center">
  <img src="docs/images/start.webp" width="560" alt="開始頁：列出最近開過的簡報">
</p>

## 操作方式

| 想做的事 | 怎麼做 |
|---|---|
| 指某段文字、一張圖 | 點它 |
| 指一個版面區域 | 拖一個框 |
| 指講稿的某句 | 點那一句（或反白幾個字再點） |
| 對整頁給意見 | 什麼都不選，直接打字 |
| 用講的 | 按「說話」或 `Ctrl + M`，說完再按一次 |
| 加入清單 | ⌘↩（Windows：`Ctrl + Enter`） |
| 換頁 | ← → 或 ↑ ↓ |
| 自己改講稿（不花 token） | 講稿右邊的「直接修改」，邊打邊自動儲存 |
| 講稿要看多一點 | 把投影片下面那條線往上拖（雙擊恢復） |
| 在 PowerPoint 改過檔案後 | 存檔、關閉，再按「重新讀取」 |
| 換一份簡報 | 「開啟簡報」，或把 pptx 拖進視窗（Mac 也可以拖到 Dock 圖示，或用選單「檔案 › 最近開啟」） |
| 改簡報的名字 | 按左上角的簡報名稱，打新名字按 Return（原始檔、`_latest`、紀錄、舊版本一起改） |
| 退回 | 「退回上一版」：整輪一起退 |

## 它會在你的資料夾裡放什麼

簡報所在的資料夾就是它的專案資料夾。參考資料（例如論文原文）放在同一個資料夾，Claude 改的時候會參考。
簡報精修台只會在簡報旁邊多加三樣東西：

```
你的專案資料夾/
├─ 簡報.pptx            ← 你做好的簡報（原始檔，不會被動）
├─ 簡報_latest.pptx     ← 最新的修改版（較早開始的簡報是 簡報_edit.pptx，照用）
├─ old_versions/        ← 修改前的版本：最近 10 輪全留，更早的每天留一份、留 30 天
└─ .slide-annotator/    ← 這份簡報的紀錄
```

不同專案各開各的 Claude 對話，不會互相干擾。App 和 Claude 靠這些檔案溝通，不用 API 金鑰。

## 常見問題

**存檔失敗？** `_latest.pptx` 正開在 PowerPoint 裡，關掉再試。

**轉圖失敗？** 到設定的「PowerPoint」分頁按「試轉一頁」，照它說的修。

**Mac 顯示不能控制 PowerPoint？** 系統設定 › 隱私權與安全性 › 自動化，在「簡報精修台」底下打開 Microsoft PowerPoint。

**Mac 顯示「取用其他 App 的資料」被擋？** 系統設定 › 隱私權與安全性 › 檔案與檔案夾 › 簡報精修台，打開底下兩個開關
（「Microsoft PowerPoint」和「由 Microsoft 錯誤報告及其附屬 App 共享的資料」），再回 App 按「重新檢查」。

**錄不到聲音？** Mac 在「系統設定 › 隱私權與安全性 › 麥克風」允許簡報精修台；Windows 在「隱私權與安全性 › 麥克風」允許傳統型應用程式。

<details>
<summary><b>語音有哪些選擇？聲音會送去哪裡？</b></summary>

| 選項 | 要下載 | 適合 |
|---|---|---|
| 共用語音伺服器 | 不用 | 任何連得到伺服器的電腦。網址已經填好，金鑰向實驗室拿；伺服器怎麼架見 [server/asr](server/asr/README.md) |
| 這台電腦跑模型 | 1–3 GB | 16 GB 以上記憶體，或 6 GB 以上的 NVIDIA 顯卡 |
| 不用語音 | — | 打字，或用系統聽寫（Mac 按兩下 Fn／🌐，Windows 按 Win + H） |

- 只在按下「說話」到「說完了」之間收音，最長 3 分鐘。用共用伺服器時，只有那一段聲音會送去辨識，辨識完就丟掉。
- 伺服器的網址、金鑰和模型存在這台電腦的 `config.json`，不會上傳 GitHub。

</details>

<details>
<summary><b>自動模式怎麼運作？安全嗎？</b></summary>

- 自動模式用命令列的 Claude Code（`claude -p`），要另外登入一次（和桌面 App 的登入是分開的，選有訂閱的帳號）。
- 每次送出是一個新的 Claude 對話，靠 `CLAUDE.md`、風格檔和修改紀錄接續。
- 背景沒有人能按「允許」，所以只放行讀檔、寫 `workspace/` 和執行程式資料夾裡的 Python（`app/auto.py` 的 `ALLOWED_TOOLS`）。
  能執行 Python 就等於能執行任意程式：這只是限制 Claude 會用的工具，不是沙盒。
- 看不懂的意見不會猜著改，會在畫面上說明需要你補充什麼。執行紀錄在 `workspace/auto.log`。
- 有 Claude 對話正在等意見時，交給對話處理，自動模式暫停。

</details>

<details>
<summary><b>它怎麼記得我的習慣？會不會影響其他簡報？</b></summary>

| 層 | 放在哪 | 內容 |
|---|---|---|
| 公版（選填） | 程式資料夾的 `profile/lab/`（`rules.md`、`template.pptx`） | 實驗室或團隊共用的簡報規則和範本 |
| 個人風格 | 程式資料夾的 `profile/slide-style.md` | 你每份簡報都適用的寫法、排版、講稿口氣。Claude 提議，你同意才加 |
| 這份簡報 | 簡報旁邊的 `.slide-annotator/<簡報名稱>/` | 這份簡報的決定、每次的意見、改前改後、退回 |
| 舊版本 | 簡報旁邊的 `old_versions/` | 每次送出前的版本（保留幾輪可以在設定改） |

一份簡報的修改只寫進它自己的紀錄。只有你明確同意（例如說「以後都這樣」），Claude 才會寫進個人風格，
所以不會因為一份簡報的修改，讓之後的簡報跑掉。紀錄累積 10 則時，Claude 會提議整理；也可以隨時說「整理一下」。

</details>

<details>
<summary><b>Mac：PowerPoint 在背景執行</b></summary>

PowerPoint for Mac 沒有「不開視窗」的模式，所以簡報精修台讓 PowerPoint **隱藏起來執行**（等於幫它按 ⌘H），
轉圖時畫面上什麼都不會出現，也不會搶走你正在用的視窗。

- **不會跳「啟用巨集」**：轉圖程式是一段巨集（`app/mac/SlideAnnotator.bas`），第一次轉圖時自動裝成 PowerPoint 的增益集
  `SlideAnnotator.ppam`，放在 Office 的啟動資料夾，PowerPoint 啟動時自己載入。**Office 的巨集安全性設定不用改**，
  其他簡報裡的巨集照樣會先問你。要移除，在設定的「PowerPoint」分頁按「移除」。
- 增益集裝不起來的電腦會改用巨集檔：PowerPoint 每次啟動後第一次轉圖會問「此簡報包含巨集」，按「啟用巨集」。
- 轉完 PowerPoint 會**留在背景**（Dock 上看得到圖示），下次轉圖就不用再等它啟動。隨時可以 ⌘Q 結束。
- 你自己正開著別的簡報時，簡報精修台不會把 PowerPoint 藏起來，只把轉圖用的視窗縮到 Dock。
- **存檔保護**：Mac 的 PowerPoint 不會鎖住開著的檔案，所以存檔前會檢查 PowerPoint 有沒有開著 `_latest.pptx`，開著就不存。
- 速度（M1）：PowerPoint 已在背景時，單頁約 1 秒，50 頁約 8 秒；第一次要加上 PowerPoint 啟動的時間。
- 已知差異：縮放過的群組裡「自動調整大小」的文字框，PowerPoint for Mac 回報的段落方框可能和畫出來的字對不上。

</details>

## 目前的限制

- 畫面是靜態圖片，不顯示動畫。
- 跨過公式的文字替換需要分段處理，公式本身不會被改。
- 用「直接修改」改講稿時，講稿裡的字型格式會重設。
- 安裝檔還沒有程式碼簽章；沒有 Intel Mac 版。
- Windows 版只在 Windows 10 測過；Windows 11、真的麥克風錄音、登入 Claude 後的自動模式還沒測過。

## 開發

```sh
./setup.sh                         # 第一次：在這個資料夾裝 .venv（Windows：setup.ps1）
npm --prefix desktop install       # 第一次
npm --prefix desktop start         # 開發：直接跑這個資料夾的程式，改了重新載入就生效
npm --prefix desktop run dist:mac  # 打包成 desktop/dist/SlidePolish-<版本>-mac-arm64.dmg（Windows：dist:win）
```

改介面或程式之前，先讀 [desktop/DESIGN.md](desktop/DESIGN.md)（設計規範）。
專案結構、程式怎麼放進 App、要注意的事，見 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 用到的開源專案

- [Breeze ASR 25](https://huggingface.co/MediaTek-Research/Breeze-ASR-25)（MediaTek Research）：語音辨識
- [CT-Transformer 標點模型](https://github.com/k2-fsa/sherpa-onnx/releases/tag/punctuation-models)（透過 sherpa-onnx 執行）：自動加標點
- [Electron](https://www.electronjs.org/)、[uv](https://docs.astral.sh/uv/)、[python-pptx](https://python-pptx.readthedocs.io/)

模型不包含在本專案內，安裝時才下載，授權依各模型頁面。
