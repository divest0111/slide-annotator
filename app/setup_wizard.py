"""Choose, install and download the optional modules. Called by setup.ps1."""
import argparse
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
    "none": (None, "不安裝語音模型（打字，或用 Windows 內建的 Win+H）"),
}

PUNCT_NAME = "sherpa-onnx-punct-ct-transformer-zh-en-vocab272727-2024-04-12-int8"
PUNCT_URL = ("https://github.com/k2-fsa/sherpa-onnx/releases/download/"
             f"punctuation-models/{PUNCT_NAME}.tar.bz2")

TORCH_CUDA_INDEX = "https://download.pytorch.org/whl/cu128"


def detect_gpu():
    """Return (name, vram_in_GB) for the first NVIDIA GPU, or None."""
    if not shutil.which("nvidia-smi"):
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


def pip(*args):
    subprocess.check_call([sys.executable, "-m", "pip", "install", *args])


def install_voice(name, gpu):
    repo, _ = VOICE_MODELS[name]
    print("\n[語音] 安裝 PyTorch（檔案很大，需要幾分鐘）...")
    if gpu:
        pip("torch", "--index-url", TORCH_CUDA_INDEX)
    else:
        pip("torch")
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
    args = parser.parse_args()

    gpu = detect_gpu()
    rec_voice, rec_punct = recommend(gpu)
    print("\n=== 評估這台電腦 ===")
    print(f"NVIDIA 顯卡：{gpu[0]}（{gpu[1]:.0f} GB）" if gpu else "NVIDIA 顯卡：沒有偵測到")
    print(f"建議：語音 = {rec_voice}，標點 = {rec_punct}")

    voice = args.voice
    if voice is None:
        print("\n語音輸入模組（選配）：")
        for key, (_, text) in VOICE_MODELS.items():
            print(f"  {key:7} {text}")
        voice = ask("要裝哪一個？", list(VOICE_MODELS), rec_voice)
    punct = args.punctuation
    if punct is None:
        if voice == "none":
            punct = "no"
        else:
            print("\n標點模組（選配）：幫語音辨識結果加上標點。約 62 MB，用 CPU 跑。")
            punct = ask("要安裝嗎？", ["yes", "no"], rec_punct)

    cfg = config.load()
    cfg["voice"] = config.DEFAULT["voice"] if voice == "none" else install_voice(voice, gpu)
    config.save(cfg)
    cfg["punctuation"] = config.DEFAULT["punctuation"] if punct == "no" else install_punctuation()
    config.save(cfg)

    print("\n=== 安裝完成 ===")
    print(f"語音：{cfg['voice']['name']}，標點：{'開' if cfg['punctuation']['enabled'] else '關'}")
    print("想更換模組，再執行一次 setup.ps1 即可。")


if __name__ == "__main__":
    main()
