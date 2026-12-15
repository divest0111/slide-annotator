# 共用語音辨識服務（seda-asr）

讓沒有顯示卡的電腦（例如 8 GB 的 Mac）也能用簡報精修台的「說話」：錄音在自己電腦上錄，
送到實驗室有 GPU 的伺服器辨識，回傳文字。兩個模型可選：

| 模型 | 特性 |
|---|---|
| `qwen`（預設）Qwen3-ASR-1.7B | 內容最完整，英文術語保留最多，有標點；原生輸出簡體，服務會轉成繁體（只轉字，不改用詞）。不使用術語提示 |
| `breeze` Breeze-ASR-25 | 聯發科的台灣華語模型，直接輸出繁體、不留語助詞、沒有標點；跟簡報精修台本機語音模組是同一套程式 |

## 設計

- **全部在一個資料夾**：`/opt/seda-asr`（獨立的 Python、套件、模型、程式、設定），不放在 NAS 上。
- **專用帳號執行**：systemd 以沒有登入權限的 `sedaasr` 帳號跑，root 只用來安裝。
- **只聽內網網卡**，而且每個請求都要帶金鑰。這台伺服器本身沒有防火牆，所以不能聽所有網卡。
- **不長期佔 GPU**：模型第一次被用到（或簡報精修台開啟時預先暖機）才載入，挑當下最空的那張卡；
  閒置 `SEDA_ASR_IDLE_SECONDS`（預設 30 分鐘）就結束那個模型的程序，顯存歸零。
  卡上空間不夠時回報忙碌，不硬擠。
- **不存聲音**：錄音只在記憶體裡。紀錄每個請求一行：來源位址、模型、錄音長度、花費時間；不記辨識出的文字。
- 限制：單次錄音最長 180 秒；每個來源每分鐘 30 次；同一來源 10 分鐘內金鑰錯 10 次就鎖到時間過去。

```
server.py   收請求、檢查金鑰與頻率、管理模型程序（只用標準函式庫）
worker.py   一個模型一個程序，把模型放在 GPU 上
```

## 日常操作（在伺服器上，root）

```sh
systemctl status seda-asr          # 狀態
journalctl -u seda-asr -f          # 即時紀錄
systemctl restart seda-asr         # 改設定後重啟
```

設定在 `/opt/seda-asr/etc/seda-asr.conf`（範例見 `seda-asr.conf.example`）。

### 金鑰

- 放在 `/opt/seda-asr/etc/keys`，一行一把，只有 root 和服務帳號讀得到。全實驗室共用一把，平常不用換。
- **外流時才換**：把檔案裡那一行換成新的（不用重啟，服務會自己重新讀），再更新成員頁面上顯示的字串。
  想讓大家有時間換，可以新舊兩行並存幾天，再刪掉舊的。
- 產生新金鑰：

```sh
/opt/seda-asr/venv/bin/python -c "import secrets,string; print('seda-asr-' + ''.join(secrets.choice(string.ascii_letters+string.digits) for _ in range(32)))"
```

## 介面

除了 `/health`，都要帶 `Authorization: Bearer <金鑰>`。

| 方法 | 路徑 | 說明 |
|---|---|---|
| GET | `/health` | `{"ok": true}` |
| GET | `/v1/status` | 每個模型的狀態（stopped／loading／ready）、在哪張卡、閒置多久 |
| POST | `/v1/warmup?model=qwen` | 開始載入模型，立刻回應 |
| POST | `/v1/transcribe?model=qwen` | 內容是 16 kHz、單聲道、16-bit 的 WAV；可加 `X-Hint` 標頭（URL 編碼的術語提示） |

回應：`{"text": "...", "model": "qwen", "audio_seconds": 12.0, "seconds": 1.7, "load_seconds": 0}`。

## 讓校外也能用：經由對外的網站轉發

服務只聽內網，所以要對外的話，讓一台本來就對外的網站伺服器（有 HTTPS）轉發，例如 nginx：

```nginx
location ^~ /asr/ {
    limit_except GET POST { deny all; }
    proxy_pass http://192.0.2.10:8642/;      # 語音伺服器的內網位址；結尾的 / 會把 /asr 去掉
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header X-Real-IP $remote_addr;
    proxy_connect_timeout 5s;
    proxy_read_timeout 300s;                 # 模型剛載入時，第一句要等它載完
    client_max_body_size 8m;                 # 3 分鐘的錄音約 5.8 MB
    proxy_request_buffering off;             # 聲音直接串流過去，不暫存在這台的硬碟
    proxy_buffering off;
}
```

- 把這台網站伺服器的內網位址填進語音伺服器的 `SEDA_ASR_TRUSTED_PROXIES`，紀錄和頻率限制才會用真正的來源位址。
- 簡報精修台的伺服器網址就填 `https://你的網站/asr`。
- 金鑰放在只有成員看得到的頁面，讓大家自己去拿。

## 在舊系統上安裝的重點

這台是 CentOS 7（glibc 2.17、顯示卡驅動只支援到 CUDA 12.4），新版 PyTorch 已經不支援。可行的組合：

- [uv](https://docs.astral.sh/uv/) 的靜態執行檔，加上它下載的獨立 Python 3.12（兩者都能在 glibc 2.17 上跑）。
- 安裝時加 `--only-binary :all:`，讓它往回挑有現成套件的版本，不要自己從原始碼編譯。
- `torch==2.5.1`，從 `https://download.pytorch.org/whl/cu124` 抓（官方最後能裝在 glibc 2.17 的是 2.6.0）。
- `transformers==5.13.0`：第一個原生支援 Qwen3-ASR 的版本，模型用 `Qwen/Qwen3-ASR-1.7B-hf` 這個格式。
  （舊的 `qwen-asr` 套件多拉 50 幾個套件，而且超過 8 秒的錄音辨識結果跟原生版不同。）
- Breeze 用原始權重 `MediaTek-Research/Breeze-ASR-25`，跟簡報精修台本機語音模組同一套程式。
- 實際裝了哪些版本記在 `/opt/seda-asr/requirements.lock`，重裝時照它裝，結果會一樣。

## 移除

```sh
bash /opt/seda-asr/uninstall.sh
```

會停掉服務、移除 systemd 設定、刪除 `sedaasr` 帳號和 `/opt/seda-asr`，最後檢查有沒有殘留。
安裝時建立的所有東西列在 `/opt/seda-asr/MANIFEST.txt`。
