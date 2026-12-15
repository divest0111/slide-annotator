"""Choose, install and download the optional modules. Called by setup.ps1 (setup.sh on macOS)."""
import argparse
import os
import platform
import shutil
import subprocess
import sys
import tarfile
import urllib.request

from . import config

# name -> (Hugging Face repo, description)
VOICE_MODELS = {
    "breeze": ("MediaTek-Research/Breeze-ASR-25",
               "聯發科 Breeze ASR 25：台灣華語＋中英混講。下載約 3.1 GB，建議 NVIDIA 顯卡 6 GB 以上"),
    "turbo": ("openai/whisper-large-v3-turbo",
              "Whisper large-v3-turbo：較小較快。下載約 1.6 GB，建議 NVIDIA 顯卡 4 GB 以上"),
    "small": ("openai/whisper-small",
              "Whisper small：最輕量。下載約 1 GB，沒有顯卡也能跑，但較不準"),
    "remote": (None, "用共用的語音伺服器辨識（見 server/asr）：不下載模型，這台電腦只負責錄音。需要伺服器網址和金鑰"),
    "none": (None, "不安裝語音模型（打字，或用 Windows 內建的 Win+H）"),
}
MAC = sys.platform == "darwin"
if MAC:
    VOICE_MODELS = {
        "breeze": (VOICE_MODELS["breeze"][0],
                   "聯發科 Breeze ASR 25：台灣華語＋中英混講。下載約 3.1 GB，Apple 晶片用 MPS 跑，建議記憶體 16 GB 以上"),
        "turbo": (VOICE_MODELS["turbo"][0],
                  "Whisper large-v3-turbo：較小較快。下載約 1.6 GB，建議記憶體 16 GB 以上"),
        "small": (VOICE_MODELS["small"][0],
                  "Whisper small：最輕量。下載約 1 GB，但較不準"),
        "remote": (None, "用共用的語音伺服器辨識（見 server/asr）：不下載模型，這台電腦只負責錄音。需要伺服器網址和金鑰"),
        "none": (None, "不安裝語音模型（打字，或用 macOS 內建的聽寫：按兩下 Fn／🌐 鍵）"),
    }
SETUP_SCRIPT = "setup.sh" if MAC else "setup.ps1"

PUNCT_NAME = "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12-int8"
PUNCT_URL = ("https://github.com/k2-fsa/sherpa-onnx/releases/download/"
             f"punctuation-models/{PUNCT_NAME}.tar.bz2")

TORCH_CUDA_INDEX = "https://download.pytorch.org/whl/cu128"


def detect_apple_silicon():
    """Return (chip name, unified memory in GB) on an Apple silicon Mac, or None."""
    if not MAC or platform.machine() != "arm64":
        return None
    try:
        chip = subprocess.check_output(["sysctl", "-n", "machdep.cpu.brand_string"], text=True).strip()
        memory = int(subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True)) / 1024 ** 3
        return chip, memory
    except (subprocess.SubprocessError, ValueError, OSError):
        return None


def detect_gpu():
    """Return (name, vram_in_GB) for the first NVIDIA GPU, or None."""
    if MAC or not shutil.which("nvidia-smi"):
        return None
    try:
        out = subprocess.check_output(
            ["nvidia-smi", "--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            text=True, timeout=30)
        name, mib = out.strip().splitlines()[0].rsplit(",", 1)
        return name.strip(), float(mib) / 1024
    except (subprocess.SubprocessError, ValueError, IndexError):
        return None


def recommend(gpu):
    if MAC:
        # Speech models on MPS are not measured yet: suggest the light one with enough memory.
        chip = detect_apple_silicon()
        return ("small", "yes") if chip and chip[1] >= 16 else ("none", "yes")
    if gpu and gpu[1] >= 5.5:
        return "breeze", "yes"
    if gpu and gpu[1] >= 3.5:
        return "turbo", "yes"
    return "none", "yes"


def ask(question, choices, default):
    while True:
        answer = input(f"{question} [{'/'.join(choices)}]（直接按 Enter = {default}）: ").strip().lower()
        if not answer:
            return default
        if answer in choices:
            return answer
        print("請輸入其中一個選項。")


def ask_text(question):
    while True:
        answer = input(f"{question}: ").strip()
        if answer:
            return answer


def pip(*args):
    subprocess.check_call([sys.executable, "-m", "pip", "install", *args])


def install_remote(url, key, model):
    """Use a shared speech server: only the recording packages are installed here."""
    print("\n[語音] 安裝錄音用的套件...")
    pip("-r", str(config.ROOT / "requirements" / "voice-remote.txt"))
    from .plugins.remote_voice import RemoteVoice
    server = RemoteVoice(url, key, model)
    if not server.reachable():
        print("注意：現在連不上語音伺服器（可能要先連上它所在的網路或 VPN）。")
        print(f"      設定已經存好，連得上的時候{config.APP}會自動出現「說話」按鈕。")
    else:
        try:
            server.check()
            print("語音伺服器連線正常，金鑰正確。")
        except RuntimeError as error:
            print(f"注意：語音伺服器拒絕連線：{error}")
    return {"enabled": True, "name": "remote", "model_dir": None, "url": url, "key": key, "model": model}


def install_voice(name, gpu):
    repo, _ = VOICE_MODELS[name]
    print("\n[語音] 安裝 PyTorch（檔案很大，需要幾分鐘）...")
    if gpu:
        pip("torch", "--index-url", TORCH_CUDA_INDEX)
    else:
        pip("torch")            # on Apple silicon the default build includes MPS
    pip("-r", str(config.ROOT / "requirements" / "voice.txt"))
    print(f"\n[語音] 下載模型 {repo} ...")
    from huggingface_hub import snapshot_download
    target = config.MODELS / "voice" / name
    # Only the files needed to run it: the repo also holds training checkpoints.
    snapshot_download(repo_id=repo, local_dir=str(target),
                      allow_patterns=["*.json", "*.txt", "model.safetensors", "LICENSE"],
                      ignore_patterns=["whisper-github/*"])
    return {"enabled": True, "name": name, "model_dir": target.relative_to(config.ROOT).as_posix()}


def install_punctuation():
    print("\n[標點] 安裝套件...")
    pip("-r", str(config.ROOT / "requirements" / "punctuation.txt"))
    folder = config.MODELS / "punctuation"
    model = folder / PUNCT_NAME / "model.int8.onnx"
    if not model.exists():
        folder.mkdir(parents=True, exist_ok=True)
        archive = folder / f"{PUNCT_NAME}.tar.bz2"
        print("[標點] 下載模型（約 62 MB）...")
        urllib.request.urlretrieve(PUNCT_URL, archive)
        with tarfile.open(archive, "r:bz2") as tar:
            root = folder.resolve()
            for member in tar.getmembers():
                dest = (folder / member.name).resolve()
                if root not in dest.parents or not (member.isfile() or member.isdir()):
                    raise RuntimeError(f"unexpected entry in archive: {member.name}")
            tar.extractall(folder)
        archive.unlink()
    if not model.exists():
        raise RuntimeError(f"punctuation model not found after download: {model}")
    return {"enabled": True, "model": model.relative_to(config.ROOT).as_posix()}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", choices=list(VOICE_MODELS))
    parser.add_argument("--punctuation", choices=["yes", "no"])
    # For --voice remote. The key can also come from the environment, which keeps it out of
    # the command line: SLIDE_ANNOTATOR_VOICE_KEY.
    parser.add_argument("--voice-url")
    parser.add_argument("--voice-key", default=os.environ.get("SLIDE_ANNOTATOR_VOICE_KEY"))
    parser.add_argument("--voice-model", choices=["qwen", "breeze"])
    args = parser.parse_args()

    gpu = detect_gpu()
    rec_voice, rec_punct = recommend(gpu)
    print("\n=== 評估這台電腦 ===")
    if MAC:
        chip = detect_apple_silicon()
        print(f"Apple 晶片：{chip[0]}（記憶體 {chip[1]:.0f} GB，語音模型用 MPS）" if chip
              else "Apple 晶片：沒有偵測到（語音模型會用 CPU，很慢）")
    else:
        print(f"NVIDIA 顯卡：{gpu[0]}（{gpu[1]:.0f} GB）" if gpu else "NVIDIA 顯卡：沒有偵測到")
    print(f"建議：語音 = {rec_voice}，標點 = {rec_punct}")

    voice = args.voice
    if voice is None:
        print("\n語音輸入模組（選配）：")
        for key, (_, text) in VOICE_MODELS.items():
            print(f"  {key:7} {text}")
        voice = ask("要裝哪一個？", list(VOICE_MODELS), rec_voice)
    remote = None
    if voice == "remote":
        remote = (args.voice_url or ask_text("語音伺服器的網址（例如 https://example.edu/asr）"),
                  args.voice_key or ask_text("金鑰"),
                  args.voice_model or ask("用哪個模型？qwen 最完整、有標點；breeze 是台灣華語、沒有標點",
                                          ["qwen", "breeze"], "qwen"))
    punct = args.punctuation
    if punct is None:
        if voice == "none" or (remote and remote[2] == "qwen"):
            punct = "no"
        else:
            print("\n標點模組（選配）：幫語音辨識結果加上標點。約 62 MB，用 CPU 跑。")
            punct = ask("要安裝嗎？", ["yes", "no"], rec_punct)

    cfg = config.load()
    if voice == "none":
        cfg["voice"] = config.DEFAULT["voice"]
    elif remote:
        cfg["voice"] = install_remote(*remote)
    else:
        cfg["voice"] = install_voice(voice, gpu)
    config.save(cfg)
    cfg["punctuation"] = config.DEFAULT["punctuation"] if punct == "no" else install_punctuation()
    config.save(cfg)

    print("\n=== 安裝完成 ===")
    print(f"語音：{cfg['voice']['name']}，標點：{'開' if cfg['punctuation']['enabled'] else '關'}")
    print(f"想更換模組，再執行一次 {SETUP_SCRIPT} 即可。")


if __name__ == "__main__":
    main()
