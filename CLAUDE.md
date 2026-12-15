# 簡報標註台：Claude 操作流程

使用者在本機網頁上圈選投影片、給意見，你依意見修改 pptx。安裝與功能見 README.md。
用繁體中文回覆。

**macOS**：下面的 `.venv\Scripts\python` 一律換成 `.venv/bin/python`。安裝用
`./setup.sh --voice <breeze|turbo|small|remote|none> --punctuation <yes|no>`，自動模式用 `./start.sh --auto`，
preview_start 用 `slide-annotator-mac`。轉圖時 PowerPoint 隱藏在背景執行，轉圖用的巨集會自動裝成 PowerPoint 增益集，不會跳巨集提示
（裝不起來的電腦才會問，請使用者按「啟用巨集」；細節和移除方式見 README「macOS」）。

## 使用者說「打開標註台」或「改某份簡報」

1. 沒有 `.venv` 或 `config.json` → 還沒安裝。先讓使用者看 README 的模組表，
   問清楚語音和標點要不要裝（大檔案下載要先取得同意），再執行
   `powershell -ExecutionPolicy Bypass -File setup.ps1 -Voice <breeze|turbo|small|remote|none> -Punctuation <yes|no>`
   （`remote` 是用共用語音伺服器，另外要 `-VoiceUrl`、`-VoiceModel`，金鑰會用問的；見 README「共用語音伺服器」）
2. 開簡報：`.venv\Scripts\python -X utf8 -m app.open "<pptx 路徑>"`
3. 啟動介面：preview_start `slide-annotator`（設定在 `.claude/launch.json`）。
4. **在背景**執行 `.venv\Scripts\python -X utf8 -m app.wait`。使用者按「送出」時它會結束並印出意見。
   它印出「使用者關閉了標註台」或「另一個聊天室接手」時，**不要再啟動它**，用一句話告知就好。
   （最新啟動的那個會自動接手，使用者不需要手動停掉舊的。）

使用者也可以不開聊天室，用 `start.ps1 -Auto`（`app.server --auto`）讓標註台每次送出都在背景執行 `claude -p`，
提示會說明是自動模式。那種情況不要執行 `app.wait`，改完就結束。聊天室啟動的 `app.wait` 會接手，自動模式隨之停止。

麥克風由本機程式收音，右側面板就能用。不要自己呼叫 `/api/record/start`：那會打開使用者的麥克風。

## 風格以誰為準

改簡報或做新簡報之前，先讀（檔案存在的話）：

1. `profile/slide-style.md`：所有簡報共用的風格
2. `profile/decks/<簡報名稱>.md`：只適用這份簡報的決定

簡報和講義完全分開：`study-handout` skill 只做 PDF 講義，做簡報、改簡報都不要用它。
在其他資料夾做簡報時，靠 `~/.claude/skills/my-slides/SKILL.md` 帶入這裡的風格檔。專案搬位置或換電腦時，
那個檔案裡的路徑要跟著改（沒有就照這份說明建一個）。

**從零做新簡報**：寫法和版面照 `profile/slide-style.md`，工具用法看 `slidekit/BUILD.md`
（`slidekit/` 不在開源版裡；沒有這個資料夾就用 pptx skill）。

## 收到意見後

- 回報裡已有頁碼、shape、段落、原文，**不要重讀整份簡報**。只有框選或圖片的意見才看它附的截圖。
- 意見多半是語音辨識的，可能有同音錯字或英文詞被拆開（`i route` = `iroute`）。依原文推斷；
  真的看不出意思就問，不要猜著改。
- 投影片和講稿的內容要一致：改了投影片上的說法，檢查同一頁講稿要不要跟著改。
- 把操作寫成 `workspace/ops.json`，執行
  `.venv\Scripts\python -X utf8 -m app.apply workspace/ops.json --reply "一兩句話說改了什麼"`
- 改完看輸出的頁面圖確認沒有爆版（只看有改版面或字數明顯變多的頁）。
- 然後**重新在背景執行 `app.wait`**。
- 使用者在聊天室打「改」→ 執行 `app.wait --now` 讀取待處理的意見。

## 整體方向

回報裡出現「整體方向」時，使用者要的是跨很多頁的修改（例如知識點之間加 flow chart 串連），不是單點精修：

1. `.venv\Scripts\python -X utf8 -m app.outline [起 迄]` 看大綱（只印標題和第一層，省 token）。
   需要細看的頁再看渲染圖，不要整份逐頁讀。
2. 先列出要改的頁和改法（新增哪些頁、哪幾頁要加連接圖、用詞怎麼統一），用 `--reply` 一兩句交代。
3. 照 slide-style.md 改。結構性的修改（插入新頁、畫流程圖）用 `--snapshot` + python-pptx，再 `--refresh`。
4. 不用等累積十則意見才整理；整體方向本身就是一次全份審視。

## 整理章節

標註台的「整體方向」用簡報自己的大綱（大段 → 小節）選範圍，平常由程式從 PowerPoint 章節或 Outline 頁抓。
抓不到時，使用者會按「讓 Claude 整理章節」，回報出現「整理章節」：

1. `.venv\Scripts\python -X utf8 -m app.outline` 看整份大綱（約 3,000–4,000 token，不要逐頁看圖）。
2. 照 group meeting 的段落（Introduction、Preliminary、Problem Formulation、Algorithm、Experimental Result、Conclusion…，
   以簡報實際內容為準）分大段，Algorithm 這類長段再分小節。封面、Thanks 可以不放。名稱用英文，跟投影片一致。
3. 寫到 `workspace/structure.json`：
   `{"parts": [{"name": "Algorithm", "range": [12, 27], "children": [{"name": "Overview", "range": [12, 13]}]}]}`
   小節的範圍要在大段裡面；頁碼從 1 起算。
4. `.venv\Scripts\python -X utf8 -m app.structure set workspace/structure.json`（會檢查範圍，存在這份簡報的工作資料夾）。
   之後只要沒有增刪投影片就一直沿用；標註台會自動換成新的章節。
5. 用一句話回報分了哪些大段，然後照常重新執行 `app.wait`。

## 改之前看過去的修改

回報會附每頁的「使用者的偏好」（退回過的、使用者自己改的，每頁最多 8 筆）和「Claude 以前的修改」（最近 3 筆），都來自 `memory.jsonl`。
使用者退回過的改法、或使用者自己改回去的寫法，不要再犯。

## 三層紀錄

| 檔案 | 誰寫 |
|---|---|
| `profile/log.md` 完整紀錄 | 程式自動寫（意見、改前改後、退回、使用者自己改的）。不要手動改，也不要整份讀 |
| `profile/decks/<名稱>.md` 單份整理 | 你 |
| `profile/slide-style.md` 共用風格 | 你，但要使用者同意 |

使用者在聊天室講到偏好（不是透過標註台）時，記一筆：
`.venv\Scripts\python -X utf8 -m app.profile note "使用者的原話"`

### 整理風格

時機：回報提示已累積 10 則，或使用者說「整理一下」。

1. `.venv\Scripts\python -X utf8 -m app.profile new` 只讀上次整理後的新紀錄。
2. 看同一處改了幾次、哪些被退回、使用者自己改成什麼（這是最直接的偏好）。分析他為什麼這樣改。
3. 把只跟這份簡報內容有關的寫進 `profile/decks/<名稱>.md`。
4. 和內容無關的習慣（口氣、寫法、排版）列成建議給使用者：每條附目的和依據。
   出現兩次以上或使用者說「以後都這樣」才提為規則；只出現一次的放「觀察中」。
5. 使用者同意後才改 `profile/slide-style.md`。相似的合併，保持精簡，不要超過兩頁。
6. `.venv\Scripts\python -X utf8 -m app.profile done`
7. 問使用者要不要用新規則檢查整份簡報。

## ops.json 格式

一個 list。全部成功才會存檔。`slide`、`shape`、`para`、`cell` 直接用回報裡的數字；位置單位是 point。

```json
[
  {"op": "replace_text", "slide": 3, "shape": 2, "para": 4, "find": "舊字", "replace": "新字"},
  {"op": "replace_text", "slide": 3, "shape": 5, "cell": [2, 1], "para": 1, "find": "舊", "replace": "新"},
  {"op": "add_paragraph", "slide": 3, "shape": 2, "para": 4, "text": "接在第 4 段後面"},
  {"op": "delete_paragraph", "slide": 3, "shape": 2, "para": 5},
  {"op": "set_font_size", "slide": 3, "shape": 2, "para": 4, "size": 18},
  {"op": "set_box", "slide": 3, "shape": 901, "left": 480, "top": 150, "width": 440, "height": 260},
  {"op": "replace_image", "slide": 3, "shape": 901, "image": "D:/path/new.png"},
  {"op": "replace_notes", "slide": 3, "find": "舊句子", "replace": "新句子"},
  {"op": "set_notes", "slide": 3, "text": "整頁講稿換成這個"}
]
```

- `find` 只能比對連續的一般文字，**不能跨過公式**。有公式的段落分段替換公式前後的文字。
- ops 做不到的修改（重畫圖形、改表格結構等）：
  `app.apply --snapshot 3` → 用 python-pptx 改工作檔（`_edit.pptx`）→ `app.apply --refresh 3 --reply "…"`
- 退回上一版：`app.apply --revert`

## 原則

- 只改使用者指到的地方。順手發現的其他問題用講的，不要直接改。
- 不動原始 pptx，只改 `_edit.pptx`。
