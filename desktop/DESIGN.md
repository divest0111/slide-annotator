# 簡報精修台設計規範

改介面的人和 AI 都照這份做。名稱只寫在 `app/brand.json`，這裡用「App」代稱。

- 每個元件的樣子和建立它的程式：`desktop/kit.html`（先在 `desktop/` 跑 `node scripts/ui.mjs`，再用 Chromium 開）。
- 規則裡的數字是怎麼量出來的、哪裡還沒做到：`desktop/DESIGN-notes.md`。

## 依據

規則照官方規範定。每條規則後面的〔 〕寫它照的是哪份規範的哪一節，點了就到那一節。

- **先查再寫。** 這份沒寫到、或拿不準的，先讀官方的那一節，再動手；不要憑感覺寫。定下來後，把規則和出處補進這份。
- **〔我們的決定〕不要改。** 標這個的，是使用者看過、刻意這樣做的；跟官方不同的列在第 12 節，寫了官方怎麼說、我們為什麼不一樣。要改先問使用者。
- **中文照 macOS 自己的字。** 在 Mac 上可以直接查系統的字串，例如文件和對話框：
  `plutil -convert json -o - /System/Library/Frameworks/AppKit.framework/Resources/Document.loctable`，
  在 `zh_TW` 裡找對應的英文（Don’t Save →「不儲存」、Delete and Quit →「刪除並結束」、The document could not be saved →「無法儲存文件「…」。」）。
- 第 1 節和第 9 節是寫程式的規則，是我們自己定的。

| 規範 | 管什麼 |
|---|---|
| [Apple Human Interface Guidelines][hig]（HIG） | 所有介面，先從這裡找 |
| [Apple Style Guide][style] | 用字 |
| [Vercel Web Interface Guidelines][vercel] | 網頁的細節：焦點、鍵盤、表單、載入、捲動 |
| [Anthropic frontend-design][anthropic] | 整體的品質、介面上的文字 |

## 1. 原則

1. **只用公版元件。** 新畫面用第 4 節的元件來組。不夠用就加進公版，不在頁面裡另寫一份。
2. **三層分工，頁面不接線。** 長相在 `base.css`、`glass.css`；動態在 `glass.js`；建立與狀態在 `kit.js`。三層只認 class。
3. **一個事實只寫一個地方。** 數字是 `base.css` 的變數。規則錯了就改原本那條，不加新的去蓋。
4. **改一處只動那一處。** 改完把整個 App（主畫面、設定每個分頁，淺色和深色）看過，才給人看。

## 2. 版面

- 內容（投影片、講稿）在底層；控制項浮在上面，是玻璃。〔[HIG Layout › Visual hierarchy][hig-layout-hierarchy]〕〔[HIG Materials › Liquid Glass][hig-materials-glass]〕面板（卡片）也是玻璃〔我們的決定，見第 12 節〕。
- 工具列沒有底色：標題放在頁面上，按鈕依功能分組放進膠囊，最多三組。〔[HIG Toolbars › Best practices][hig-toolbars-best]〕〔[HIG Toolbars › Item groupings][hig-toolbars-groups]〕
- 一個畫面只有一顆主要動作（實心藍，顏色加在按鈕底色）。〔[HIG Buttons › Style][hig-buttons-style]〕〔[HIG Color › Liquid Glass color][hig-color-glass]〕不能按時是霧面配淡字，不是變淡的藍。〔我們的決定〕
- 最多兩個視窗：主視窗和設定。〔[HIG Windows › Best practices][hig-windows-best]〕說明放在它說明的那件事旁邊，不另開視窗。〔[Vercel：Inline help first][v-inline-help]〕

## 3. 圓角與顏色

圓角只有三種，都是變數：

| 種類 | 變數 | 值 | 用在哪 |
|---|---|---|---|
| 面板 | `--radius` | 26 | 卡片、設定的群組、對話框 |
| 面板裡的框 | `--radius-in` | `--radius − --pad`（26 − 14 = 12） | 輸入框、清單的一列、選項卡、分支的轉角 |
| 控制項 | `--radius-control` | 全圓 | 按鈕、欄位、標籤、膠囊、分段選擇 |

- 同心：裡面的圓角 = 外面的圓角 − 兩層之間的內距。〔[Vercel：Nested radii][v-nested-radii]〕內距不是 14 的面板自己設 `--pad`，並重寫 `--radius-in: calc(var(--radius) - var(--pad))`。
- 例外只有內容本身：投影片畫面 12、縮圖 7、畫在內容上的小標記。
- 顏色全部用 `base.css` 開頭的變數，變數照用途命名（`--text`、`--muted`、`--faint`、`--accent`、`--accent-ink`、`--accent-soft`、`--line-strong`、`--track`…），不拿來做別的用途。〔[HIG Color › System colors][hig-color-system]〕
- 深色只改變數的值，兩種外觀都要好看。〔[HIG Dark Mode › Best practices][hig-dark-best]〕工具列有外觀切換：跟隨系統、淺色、深色，所有視窗一起變（`window.appearance`）。〔我們的決定，見第 12 節〕

## 4. 公版元件

| 元件 | 什麼時候用 | 建立 | class |
|---|---|---|---|
| 按鈕 | 做一件事 | `Kit.button({ label, icon, kind, title, onClick })` | `button` |
| 膠囊 | 一組相關的按鈕 | `Kit.capsule([按鈕…], { glass })` | `capsule` |
| 分段選擇 | 幾選一 | `Kit.segmented({ options, value, onChoose, even, tabs, glass })` | `seg` |
| 分支 | 屬於上面那一項的東西 | `Kit.branches([項目…])`，放在那一項正後面 | `branches` |
| 會捲動的清單 | 內容比框高 | 在元素上加 class | `scrolls` |
| 滑過的說明 | 按鈕、圖示的名稱或原因 | 在元素上寫 `title`（之後用程式改也行） | `tip`（`kit.js` 建立） |

直接寫 HTML 也是同一個元件：`<div class="seg"><button data-value="a" class="on">A</button>…</div>`。

**按鈕** `kind`：不寫（一般）、`primary`（主要動作，最可能按的那顆，不能是會丟資料的）、`ghost`（安靜）、`ghost danger`（危險）、`icon`（只有圖示，一定要有名稱）、`small`。圖示從 `icons.js` 拿。〔[HIG Buttons › Role][hig-buttons-role]〕〔[Vercel：Icon-only buttons are named][v-icon-named]〕

**分段選擇**〔[HIG Segmented controls][hig-segmented]〕
- 每格用 `data-value` 表示值。選中狀態由元件管（class `on`），選了會送出 `choose` 事件（`event.detail.value`）。
- 程式改選中的值用 `Kit.choose(元件, 值)`；讀用 `Kit.chosen(元件)`；提醒用 `Kit.flag(元件, 值, "說明")`；要等的工作用 `Kit.busy(按鈕, 工作, "等待時的字")`。
- 變體：`even` 等寬填滿；`tabs` 分頁列（圖示在字上面）；`glass` 放在玻璃上。變體只設 `--seg-r`、`--seg-pad`、`--seg-ink`、`--on-ink`。
- 滑動的亮塊和按住的透鏡自動都有。

**分支**：一條線從上面那一項往下，用圓弧（`--radius-in`）轉進每個分支，一個分支一行。線是半透明的，同一段只畫一次。〔我們的決定〕

**會捲動的清單**：還有內容的那一邊往邊緣淡出（`--scroll-fade` 16px，頭尾都緩的平滑曲線）；捲到頂或底，那一邊不淡。〔我們的決定，見第 12 節〕

**滑過的說明**：系統的說明要等一秒多，所以用自己的：滑過 0.4 秒出現在元素下面（下面放不下就放上面），在同一排之間移動立刻換；按下、捲動、打字就收起。〔[Vercel：Tooltip timing][v-tooltip]〕內容簡短（60 字以內），不重複按鈕上已經寫的名字。〔[HIG Offering help › macOS][hig-help-mac]〕`title` 一出現就改成 `data-tip`，系統的不會再跳；只有圖示的按鈕拿它當名稱。

**蓋在畫面上的面板**（例如簡報開著時的「開啟簡報」），照控制中心：後面的畫面留著，但糊到只剩輪廓和顏色、加飽和，再蓋一層半透明的 App 彩色（淺色用淺的底、深色用深的底，`--over-*`）。〔[HIG Materials › Liquid Glass][hig-materials-glass]：字多的元件用 regular，把背景糊掉、調亮度〕玻璃透出來的是顏色，不是灰；字也不會被後面的字干擾。深色時面板上的次要字用半透明白。〔[HIG Materials › Standard materials][hig-materials-standard]：材質上的字用 vibrant 色〕不要只刷白或刷黑：後面是白色投影片時，透出來一定是灰的。面積要在 20 萬像素內，邊緣才有折射。

**加新元件**：先查 HIG 有沒有對應的元件，照它的用法。長相進 `base.css`、動態進 `glass.js`、建立函式進 `kit.js`，在 `kit.demo.js` 加一列，再回來補這張表和出處。

## 5. 玻璃

- `lg` 是面板的玻璃（較霧，字多的地方用）；`lg lg-clear` 是小控制項的玻璃（較清澈）。〔[HIG Materials › Liquid Glass][hig-materials-glass]：regular 和 clear 兩種〕
- 邊：亮線只在上緣和下緣，兩側是一條暗細線。不是整圈白邊。（量自 iOS 26，見 `DESIGN-notes.md`）
- 內容會捲到底下的玻璃（設定的分頁列）：標籤用實心色，加壓暗 `--lg-dim: var(--bar-dim)`。
- 超過約 20 萬像素的玻璃只做霧面，不做邊緣折射。〔我們的決定：效能〕
- 系統的「減少透明度」「增加對比」「減少動態效果」都照做。〔[HIG Materials › Liquid Glass][hig-materials-glass]〕〔[HIG Accessibility › Vision][hig-a11y-vision]〕〔[HIG Accessibility › Cognitive][hig-a11y-cognitive]〕

## 6. 動態與互動

**按下**：玻璃按鈕微微變大（`--press-scale`），按的位置發亮；一般按鈕微微縮小。〔[HIG Motion › Providing feedback][hig-motion-feedback]：回饋短而準〕

**分段選擇的透鏡**（按住時選取塊變成玻璃透鏡；照 iOS 26 量的，見 `DESIGN-notes.md`）〔[HIG Motion › Providing feedback][hig-motion-feedback]：動作跟著手勢走〕〔[Vercel：Interruptible][v-interruptible]〕
- 按下：透鏡在原本選中的那格浮起，飛到按下的那格，落在正中央。按在格子邊緣也一樣。
- 拖動：指標移多少，透鏡移多少。中心不超出第一格和最後一格的中心。
- 放開：立刻選定；透鏡飛到那格正中央，沉回選取塊。
- 蓋到中心的格子變成選中的樣子並放大 `--lens-zoom`（1.15）。由格子自己放大，不用濾鏡放大。
- 大小：高 = 列高 × 1.2；寬 = 最寬那一格 + 列高 × 0.36；圓角跟列同心。
- 折射邊 18px：上下最多佔高度的 1/4，左右兩端最多 1/2，而且不壓到最寬的標籤。色散只在邊上。
- 彈簧：`LENS_PULL` 480、`LENS_DRAG` 33（約 70 毫秒到一半、170 毫秒到位）。越快越長越扁，最多長兩成。
- 彈簧一律用 1/240 秒的小步計算（`LENS_STEP`）。
- 「減少動態效果」時不飛、不彈。〔[HIG Motion › Best practices][hig-motion-best]〕〔[Vercel：Honor prefers-reduced-motion][v-reduced-motion]〕

**鍵盤**
- ←↑ 上一頁、→↓ 下一頁；⌘↩ 加入意見；Ctrl+M 說話；Esc 取消；⌘, 設定。不蓋掉系統的快捷鍵。〔[HIG Keyboards › Best practices][hig-keyboards]〕〔[HIG Settings › Best practices][hig-settings-best]〕
- 鍵盤焦點用外框 `--focus-ring`，只在用鍵盤時出現。〔[Vercel：Clear focus][v-focus]〕縮圖列例外：選取框就代表鍵盤在哪，不另外畫焦點框。〔[HIG Focus and selection › Best practices][hig-focus]：清單用整列反白，不用焦點框〕

**縮圖列**：每格大小固定，只用 `transform` 放大（滑過的最大、目前這頁 1.22 倍）。切換後自動捲到看得到，並留 24px 給選取框（`scroll-margin`）。〔我們的決定〕

**不能用的控制項**：還看得到，滑過說原因並帶去修（`button.unavailable`），例如還沒設定語音的「說話」。不要藏起來。〔[HIG The menu bar › Best practices][hig-menubar]：不能用的停用，不要藏〕〔[HIG Writing › Best practices][hig-writing-best]：要使用者去改設定時，給直接的按鈕〕

## 7. 文字

- 一行說一件事，字越少越好。〔[HIG Writing › Getting started][hig-writing-start]：Be clear〕說明用編號步驟，只有真的有先後才編號。〔[Anthropic › Design principles][a-principles]〕
- 按鈕用動詞，說按下去會怎樣（「拷貝提示」「試轉一頁」）；同一個動作從頭到尾同一個名字（「送出」→「已送出」）。〔[HIG Writing › Best practices][hig-writing-best]：Be action oriented〕〔[Anthropic › More on writing in design][a-writing]〕〔[Vercel：Avoid ambiguity][v-ambiguity]〕
- 會接著問、或要等的，字後面加「…」（「從 Finder 選擇…」「儲存中…」），用一個字元的「…」。〔[Vercel：Ellipsis][v-ellipsis-states]〕〔[Vercel：Use the ellipsis character][v-ellipsis]〕
- 出錯時，在出錯的地方說一句原因和修法，給直接的按鈕；技術細節收在「詳細資訊」。〔[HIG Writing › Best practices][hig-writing-best]：Write clear error messages〕〔[Vercel：Error placement][v-error-place]〕〔[Vercel：Error messages guide the exit][v-error-exit]〕
- 錯誤照 macOS 的寫法：先說做不到什麼，再說怎麼修，檔名用「」（「無法儲存講稿。請先在 PowerPoint 關閉「X」。」）。不寫「哎呀」，不道歉。〔[Apple Style Guide][style]〕〔[HIG Writing › Best practices][hig-writing-best]〕〔[Anthropic › More on writing in design][a-writing]〕
- 對話框：〔[HIG Alerts][hig-alerts]〕
  - 能不問就不問，自己能處理的就處理掉（例如改設定要重新啟動時，沒存好的講稿跟著帶過去）。〔[HIG Alerts › Best practices][hig-alerts-best]〕
  - 標題說發生什麼，內文只寫怎麼修，不解釋按鈕。〔[HIG Alerts › Content][hig-alerts-content]〕
  - 按鈕用一兩個詞說按下去的結果，像 macOS 的「刪除並結束」（我們的「捨棄並結束」），不寫看不出後果的「仍要套用」。另一顆一律是「取消」，取消就是什麼都沒變。〔[HIG Alerts › Buttons][hig-alerts-buttons]〕
  - 會丟資料時不設預設按鈕（按 Return 不會誤觸，Esc 是取消），讓人先讀；使用者自己選的動作（「退回上一版？」的「退回」）才當預設。〔[HIG Alerts › Buttons][hig-alerts-buttons]〕〔[HIG Buttons › Role][hig-buttons-role]〕
  - Windows 用一般按鈕（Electron `noLink`），不用大的選項。
- 視窗標題：主視窗是「簡報名稱 — App 名稱」，沒開簡報時是 App 名稱〔我們的決定，見第 12 節〕；設定視窗是分頁名稱〔[HIG Settings › macOS][hig-settings-mac]〕。文字寫給所有使用者，不寫某個人的情況。
- 介面上不出現「伺服器」這類系統內部的說法，用使用者懂的話。〔[Anthropic › More on writing in design][a-writing]〕〔[HIG Writing › Getting started][hig-writing-start]：Write for everyone〕

## 8. 視窗與流程

- 主視窗：工具列右側是外觀（按一下換一種）、?（連接 Claude）、⚙（設定）。關掉視窗就是結束。〔我們的決定〕標題按一下可以改名。〔[HIG Toolbars › Item groupings][hig-toolbars-groups]：標題旁放改名這類整份文件的指令〕
- 選單列（螢幕最上面那一列）：工具列上的每個功能在選單列也找得到。「開啟簡報…」「重新讀取」在「檔案」，「外觀」（跟隨系統、淺色、深色，勾著目前的）在「顯示方式」，「連接 Claude…」在「說明」，「設定…」在 App 的選單（Windows 在「檔案」）。〔[HIG Toolbars › macOS][hig-toolbars-mac]〕現在不能用的停用，不藏起來（沒開簡報時「重新讀取」是灰的）。〔[HIG The menu bar › Best practices][hig-menubar]〕加工具列按鈕時，選單列也要一起加。
- 開始：每次打開 App 都沒有開著的簡報。〔我們的決定，見第 12 節〕畫面中間是 App 的圖示和名稱，下面一個玻璃面板：最近開過的（名稱、資料夾、上次用的時間，新的在上）和「從 Finder 選擇…」（Windows 寫檔案總管；在系統的視窗選了就開）。〔[HIG Writing › Best practices][hig-writing-best]：空畫面要給下一步〕〔[Vercel：All states designed][v-states]〕工具列只留外觀、?、⚙：跟簡報有關的（名稱、Claude 狀態、開啟、重新讀取）整個拿掉，不留空位；鍵盤快捷鍵也不作用。選了、用 App 開 .pptx、或 Claude 開了簡報，才出現投影片。已經有簡報時，同一個面板（加上標題和關閉鈕）蓋在畫面上（見第 4 節）。
- 設定：獨立視窗，⌘, 打開；分頁「一般、PowerPoint、語音、Claude」放在視窗的工具列；沒有縮小和放大鈕。〔[HIG Settings › macOS][hig-settings-mac]〕改了立刻生效，沒有「完成」鈕；記得上次的分頁；檢查跑完前先顯示分頁和「檢查中…」。〔我們的決定〕
- 第一次使用：先一頁歡迎（這是什麼、要設定哪幾件、一顆「開始設定」），再跟設定同樣的內容，一步一頁；只有「程式環境」是必要的。〔[HIG Onboarding › Best practices][hig-onboarding]：短、可略過〕
- Mac 的權限：macOS 把每一版（簽章）當成新的 App。簽章變了，App 啟動時清掉 macOS 的舊記錄、打開設定的 PowerPoint 頁；那一頁只放「打開系統設定」和「重新檢查」，不放會重設權限或重開 App 的按鈕。〔我們的決定〕
- 版本：每次「送出」算一輪、存一版；「退回上一版」退掉整輪，退之前先問。〔[Vercel：Confirm destructive actions][v-confirm]〕使用者自己打的講稿，同一頁連續打也只算一版。
- 打字的內容自動儲存，不用按「儲存」：停 2 秒就存，換頁、按「完成」、送出、關 App 時立刻存；存完留在原地，不跳頁、不跳提示。〔[HIG File management › Saving work][hig-saving]〕存不進去時一直重試（只提示一次），改設定重新啟動也帶著；換簡報、改名、退回、送出會先停下來說怎麼修，關 App 才問要不要捨棄；問的時候講稿在背景存好了，框就自己關掉、照常結束。〔[Vercel：Unsaved changes][v-unsaved]〕
- 分隔線：拖曳調整，最小的大小也要看得到分隔線；雙擊恢復〔我們的決定〕；投影片下面那條往上拖，講稿就多一點。大小記在 `localStorage.layout`。〔[HIG Split views › macOS][hig-split-mac]〕

## 9. 寫程式的規範

| 要 | 不要 |
|---|---|
| 用 `Kit.*` 或公版的 class 建立控制項 | 在頁面裡自己拼一個按鈕組、幾選一、樹狀線 |
| 樣式只用變數；變體只設變數 | 在元件裡寫死顏色、圓角、間距 |
| 規則錯了改原本那條 | 加一條權重更高的規則蓋過去；用 `!important` 去贏（它只留給系統設定和全域狀態，例如 `[hidden]`、減少透明度） |
| 深色只改變數的值 | 在元件裡寫 `html.dark …` |
| 聽 `choose` 事件、用 `Kit.choose` | 自己加減 class `on` |
| 要捲動就加 `scrolls` | 自己寫 `overflow: auto` |
| 要等的按鈕用 `Kit.busy(按鈕, 工作, 等待時的字)`：等的時候不能再按〔[Vercel：Submission rule][v-submission]〕 | 自己設 `disabled` 或另寫一套；讓按鈕在處理中還能再按一次 |
| 使用者打的字用 `autosaver` 自動儲存，旁邊顯示「儲存中…／已儲存」 | 放「儲存」「取消」要使用者記得按；換頁就丟掉還沒存的字 |
| 新的分隔線加進 `initResizers` 的 `dividers`（一筆設定） | 為某一條分隔線另寫一套拖曳 |
| 標示（編號、標籤）放在它標的東西旁邊的空白處；沒位置才退回角落 | 把標示壓在它標的內容上，蓋住字 |
| 一列裝不下就換行，或用「…」截短（完整的字放 `title`） | 讓標籤超出自己那一列、壓到旁邊的按鈕 |
| 頁面的 CSS 只排版（位置、間距） | 在頁面的 CSS 重新定義元件的長相 |
| 玻璃的元件直接放在頁面上 | 把玻璃放進玻璃面板裡（會變灰） |
| 取 class 名稱前先搜尋 | 跟公版撞名（`seg`、`tabs`、`even`、`capsule`、`branches`、`scrolls`、`lg`） |
| 動畫用固定小步計算，並處理「減少動態效果」 | 用整格的時間差直接積分（掉幀時會發散） |
| 數字給名字、寫單位和來源（例如 `LENS_PULL`） | 在邏輯中間寫沒有名字的數字 |
| 註解用英文，說這段做什麼、為什麼 | 註解寫修改過程或除錯經過 |
| 一個函式做一件事，名字就是它做的事 | 為了某一頁在共用函式裡加特例 |

- 檔案：共用的在 `app/web`（`base.css`、`glass.css`、`glass.js`、`kit.js`、`icons.js`）；主畫面排版在 `app/web/style.css`；設定等視窗的排版在 `desktop/pages.css`。
- `desktop/ui/` 是 `scripts/ui.mjs` 從 `app/web` 複製的，不要直接改。`app/web` 新增共用檔案時，加進 `scripts/ui.mjs` 的清單和 `app/api.py` 的 `STATIC`。
- 頁面有內容安全政策：不能用行內 `<script>`、`eval`、`new Function`；設定等視窗連行內 `style` 也不行。
- 在 glass 面板裡，按鈕的 `::after` 已經被按下的光用掉；要加裝飾就包一層元素。
- 保留 Windows 的程式（`sys.platform` 分支）。原始 pptx 不動，測試用副本。

## 10. 試過、不要再做

- 透鏡用靜態玻璃那種很陡的邊：邊上會出現內容的鏡像，細線條和字被折成碎片。
- 用濾鏡放大透鏡裡的內容：位移濾鏡不內插，字的筆畫會粗細不一。
- 按下時把透鏡直接放到指標底下：按在格子邊緣時，透鏡會先停在偏的位置，放開才滑過去。
- 透鏡飛行時壓得比列還矮：邊會壓到文字標籤。
- 在玻璃裡放一層比它大的取樣層去折射外面的內容：玻璃自己的內光也被折進去，出現灰邊和青線。
- 把工具列改成不透明的玻璃：後面沒有內容，只是失去透明感。
- 整圈一樣亮的白邊：iOS 只有上下緣亮。
- 捲動邊緣用 24px 線性淡出（太霧）或 14px 以下（接近硬切）。
- 把 `scrolls` 加在裝著玻璃面板的容器上：遮罩會讓裡面的玻璃看不到後面的背景。
- 一次重寫整套玻璃引擎。
- 對話框按鈕寫「仍要套用」：看不出按下去會怎樣。改設定時講稿存不進去，不必問，帶著講稿重新啟動就好。

## 11. 改完要檢查

1. 新的規則或文字，每一條都找得到出處（第「依據」節的規範，或〔我們的決定〕）。
2. `desktop/kit.html` 淺色、深色都看：每個元件都還對。
3. 主畫面和設定每個分頁，淺色、深色都截圖，跟改之前並排對照。
4. 幾選一的地方實際操作：點一下、按在格子邊緣、拖過去、快速連點。右側欄拉到最窄（260px）和預設（330px）都看：沒有東西超出自己那一列。三條分隔線都拖一次、雙擊一次。
5. 新加的東西：圓角是三種的哪一種？有沒有用變數？有沒有用公版元件？
6. 主控台沒有錯誤。
7. 開發用 `npm start`，不要每次都打包。改了 `app/web` 的檔案要重開 App 才會生效。

## 12. 跟官方規範不同、刻意這樣做的

這些是使用者看過、定下來的。不要改回官方的做法；要改先問使用者。

| 我們的做法 | 官方怎麼說 | 為什麼這樣做 |
|---|---|---|
| 工具列有外觀切換（跟隨系統、淺色、深色），預設跟隨系統 | 不要在 App 裡另做外觀設定〔[HIG Dark Mode › Best practices][hig-dark-best]〕 | 使用者定稿時要的（D2）：想在 App 裡直接換 |
| 每次打開 App 先選簡報，不自動開上次那份 | App 重開時回到上次的狀態〔[HIG Launching › Best practices][hig-launching]〕 | 使用者要的：先確定要改哪一份，不會改錯 |
| 卡片（精修、待送出、講稿）也是玻璃 | 內容層不要用 Liquid Glass，只用在控制項〔[HIG Materials › Liquid Glass][hig-materials-glass]〕 | 使用者要整個 App 都有 Liquid Glass 的質感 |
| 會捲動的清單，邊緣往外淡出 | 捲動邊緣效果只用在有東西浮在捲動內容上面時，不是裝飾〔[HIG Scroll views › Scroll edge effects][hig-scroll-edge]〕 | 使用者要柔和的邊緣，不要硬切 |
| 視窗標題帶 App 名稱（「簡報名稱 — App 名稱」） | 視窗標題不要放 App 名稱〔[HIG Toolbars › Titles][hig-toolbars-titles]〕 | 使用者特意要的：標題只有「乙」或「開啟簡報」，看不出在說什麼、是哪個 App |
| 要等的按鈕換成等待時的字（「開啟中…」） | 留著原本的字，旁邊加載入中的提示〔[Vercel：Loading buttons][v-loading-buttons]〕 | 直接說在等什麼 |

[hig]: https://developer.apple.com/design/human-interface-guidelines
[style]: https://support.apple.com/zh-tw/guide/applestyleguide/welcome/web
[vercel]: https://vercel.com/design/guidelines
[anthropic]: https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md
[hig-layout-hierarchy]: https://developer.apple.com/design/human-interface-guidelines/layout#Visual-hierarchy
[hig-materials-glass]: https://developer.apple.com/design/human-interface-guidelines/materials#Liquid-Glass
[hig-materials-standard]: https://developer.apple.com/design/human-interface-guidelines/materials#Standard-materials
[hig-toolbars-best]: https://developer.apple.com/design/human-interface-guidelines/toolbars#Best-practices
[hig-toolbars-groups]: https://developer.apple.com/design/human-interface-guidelines/toolbars#Item-groupings
[hig-toolbars-titles]: https://developer.apple.com/design/human-interface-guidelines/toolbars#Titles
[hig-toolbars-mac]: https://developer.apple.com/design/human-interface-guidelines/toolbars#macOS
[hig-buttons-style]: https://developer.apple.com/design/human-interface-guidelines/buttons#Style
[hig-buttons-role]: https://developer.apple.com/design/human-interface-guidelines/buttons#Role
[hig-color-glass]: https://developer.apple.com/design/human-interface-guidelines/color#Liquid-Glass-color
[hig-color-system]: https://developer.apple.com/design/human-interface-guidelines/color#System-colors
[hig-dark-best]: https://developer.apple.com/design/human-interface-guidelines/dark-mode#Best-practices
[hig-windows-best]: https://developer.apple.com/design/human-interface-guidelines/windows#Best-practices
[hig-segmented]: https://developer.apple.com/design/human-interface-guidelines/segmented-controls
[hig-help-mac]: https://developer.apple.com/design/human-interface-guidelines/offering-help#macOS-visionOS
[hig-a11y-vision]: https://developer.apple.com/design/human-interface-guidelines/accessibility#Vision
[hig-a11y-cognitive]: https://developer.apple.com/design/human-interface-guidelines/accessibility#Cognitive
[hig-motion-best]: https://developer.apple.com/design/human-interface-guidelines/motion#Best-practices
[hig-motion-feedback]: https://developer.apple.com/design/human-interface-guidelines/motion#Providing-feedback
[hig-keyboards]: https://developer.apple.com/design/human-interface-guidelines/keyboards#Best-practices
[hig-settings-best]: https://developer.apple.com/design/human-interface-guidelines/settings#Best-practices
[hig-settings-mac]: https://developer.apple.com/design/human-interface-guidelines/settings#macOS
[hig-focus]: https://developer.apple.com/design/human-interface-guidelines/focus-and-selection#Best-practices
[hig-menubar]: https://developer.apple.com/design/human-interface-guidelines/the-menu-bar#Best-practices
[hig-writing-start]: https://developer.apple.com/design/human-interface-guidelines/writing#Getting-started
[hig-writing-best]: https://developer.apple.com/design/human-interface-guidelines/writing#Best-practices
[hig-alerts]: https://developer.apple.com/design/human-interface-guidelines/alerts
[hig-alerts-best]: https://developer.apple.com/design/human-interface-guidelines/alerts#Best-practices
[hig-alerts-content]: https://developer.apple.com/design/human-interface-guidelines/alerts#Content
[hig-alerts-buttons]: https://developer.apple.com/design/human-interface-guidelines/alerts#Buttons
[hig-onboarding]: https://developer.apple.com/design/human-interface-guidelines/onboarding#Best-practices
[hig-launching]: https://developer.apple.com/design/human-interface-guidelines/launching#Best-practices
[hig-saving]: https://developer.apple.com/design/human-interface-guidelines/file-management#Saving-work
[hig-split-mac]: https://developer.apple.com/design/human-interface-guidelines/split-views#macOS
[hig-scroll-edge]: https://developer.apple.com/design/human-interface-guidelines/scroll-views#Scroll-edge-effects
[v-inline-help]: https://vercel.com/design/guidelines#inline-help-first
[v-nested-radii]: https://vercel.com/design/guidelines#nested-radii
[v-icon-named]: https://vercel.com/design/guidelines#icon-only-buttons-are-named
[v-tooltip]: https://vercel.com/design/guidelines#tooltip-timing
[v-interruptible]: https://vercel.com/design/guidelines#interruptible
[v-reduced-motion]: https://vercel.com/design/guidelines#honor-prefers-reduced-motion
[v-focus]: https://vercel.com/design/guidelines#clear-focus
[v-ambiguity]: https://vercel.com/design/guidelines#avoid-ambiguity
[v-ellipsis-states]: https://vercel.com/design/guidelines#ellipsis-for-further-input-loading-states
[v-ellipsis]: https://vercel.com/design/guidelines#use-the-ellipsis-character
[v-error-place]: https://vercel.com/design/guidelines#error-placement
[v-error-exit]: https://vercel.com/design/guidelines#error-messages-guide-the-exit
[v-states]: https://vercel.com/design/guidelines#all-states-designed
[v-confirm]: https://vercel.com/design/guidelines#confirm-destructive-actions
[v-unsaved]: https://vercel.com/design/guidelines#unsaved-changes
[v-submission]: https://vercel.com/design/guidelines#submission-rule
[v-loading-buttons]: https://vercel.com/design/guidelines#loading-buttons
[a-principles]: https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md#design-principles
[a-writing]: https://github.com/anthropics/skills/blob/main/skills/frontend-design/SKILL.md#more-on-writing-in-design
