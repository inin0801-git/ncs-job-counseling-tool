"""설치 때 한 번(setup.bat이 부름): 분석에 쓰는 큰 파일 두 개를 준비한다.

  1. 임베딩 모델 KURE-v2 — Hugging Face(nlpai-lab/KURE-v2)에서 정해진 판을 받아 models/KURE-v2/에 둠
  2. NCS 능력단위 색인 — data/ncs_index/의 조각(units_kure2.npz.partNN)을 합쳐 units_kure2.npz를 만듦

이미 있고 sha256이 맞으면 건너뛴다. 받거나 합친 파일도 sha256으로 확인한다.
"""
import glob
import hashlib
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MODEL_DIR = os.path.join(ROOT, "models", "KURE-v2")
MODEL_REPO = "nlpai-lab/KURE-v2"
MODEL_REV = "3431f86d399d666083890dbb882aced6708873bc"
MODEL_FILES = {   # 파일 → sha256
    "README.md": "58201ffb52b9518fc11f78baf073a119a20e746767f75f0b3664704fa2680991",
    "config.json": "e219db7acc6e54cf537f286c41a8a50435c9497326f69020fbc778e3291b3726",
    "config_sentence_transformers.json": "0b7a4739bce11ef90a647f16e9d71e0e5a2c1465854d0a35cb2412a651e59868",
    "modules.json": "48c40af6b8d1105cefe7174e2c840281cbf14d677e28977327db0791d7de7bbc",
    "sentence_bert_config.json": "21374f4b717c54b33aeba37851c0b1146d4c26bdcb2413cd3dc594f2af3e6bcc",
    "tokenizer.json": "46005ff7d723e929ecfb6752dd06129d5eedefa23b54051c73e9263fee0dca19",
    "tokenizer_config.json": "767d1da2bd1fee0e8a123a4f2552bb79bff29f2d0e8eadaa4ebf96da0f06468e",
    "model.safetensors": "04b9098271e5613293cd4123c25e566a58d100a8a73b4ce2bd6d6035083b3eb0",
    "1_Dense/config.json": "95ab26aeb95fc3d7cc1694d7a860150d70a952dcaad0b84a698594b83834ee20",
    "1_Dense/model.safetensors": "5dec1ca097a657771e445cadcab3b85f9d82679e60e6455a704ef5a70bc36387",
    "2_Dense/config.json": "5bc031962f62ec27de4a2a6b586ba0658dfff3749fd318c3332c69b0c8e928d2",
    "2_Dense/model.safetensors": "4582295a4b3d6cc66a992889c2d66987bc7d30aced65882af15c3521d4a42ee1",
    "3_Dense/config.json": "501861dc63acde2428c2ee3a862978c3cb81f2bf289504d533a5d3d4039cc115",
    "3_Dense/model.safetensors": "d3b76be65ee8a7fbe57840590600fa7ebfeec1367686d81c933863894ba8d748",
}
INDEX = os.path.join(ROOT, "data", "ncs_index", "units_kure2.npz")
INDEX_SHA256 = "db231271925ec8ba63f1c194126ef1686335fd33968fd0e5f14c24be2927a4ba"
PART_SIZE = 48_000_000   # 조각 크기(바이트)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def model_bad():
    """맞지 않는(없거나 sha256이 다른) 모델 파일 목록."""
    return [f for f, h in MODEL_FILES.items()
            if not os.path.isfile(os.path.join(MODEL_DIR, f)) or sha256(os.path.join(MODEL_DIR, f)) != h]


def prepare_model():
    if not model_bad():
        print("[모델] 이미 있음 — 건너뜀")
        return True
    os.environ.setdefault("HF_HUB_DISABLE_TELEMETRY", "1")
    from huggingface_hub import snapshot_download
    print(f"[모델] {MODEL_REPO} 받는 중 (약 300MB) ...", flush=True)
    try:
        snapshot_download(MODEL_REPO, revision=MODEL_REV, local_dir=MODEL_DIR, allow_patterns=list(MODEL_FILES))
    except Exception as e:   # 연결 실패·방화벽 등
        print(f"[모델] 받지 못함: {type(e).__name__}: {e}\n       인터넷(huggingface.co 접속)을 확인한 뒤 setup.bat을 다시 실행하세요.")
        return False
    bad = model_bad()
    if bad:
        print("[모델] 받은 파일이 맞지 않음: " + ", ".join(bad))
        return False
    print("[모델] 완료")
    return True


def prepare_index():
    if os.path.isfile(INDEX) and sha256(INDEX) == INDEX_SHA256:
        print("[색인] 이미 있음 — 건너뜀")
        return True
    parts = sorted(glob.glob(INDEX + ".part*"))
    if not parts:
        print("[색인] 조각 파일(units_kure2.npz.partNN)이 없음")
        return False
    tmp = INDEX + ".tmp"
    with open(tmp, "wb") as out:
        for p in parts:
            with open(p, "rb") as f:
                out.write(f.read())
    if sha256(tmp) != INDEX_SHA256:
        os.remove(tmp)
        print("[색인] 합친 파일이 맞지 않음 — 조각 파일을 다시 받으세요")
        return False
    os.replace(tmp, INDEX)
    print(f"[색인] 조각 {len(parts)}개를 합침 — 완료")
    return True


def main():
    ok = prepare_index()
    ok = prepare_model() and ok
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
