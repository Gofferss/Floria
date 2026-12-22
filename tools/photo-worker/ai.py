"""Рисующий ИИ: запуск ComfyUI, одна правка фото, освобождение видеокарты."""
import io, json, os, subprocess, time, urllib.error, urllib.request, uuid
from PIL import Image, ImageOps

from desktop import process_path

W, H, STEPS = 1024, 1536, 8
# Ничего не перечислять («ягоды, шишки, хлопок»): названное ИИ дорисовывает.
PROMPT = """Turn this photo into a clean studio product photo of the same flower arrangement.
Keep the arrangement exactly the same: the same elements in the same number, type, colour, size and position as in the photo. Everything visible in the photo stays visible. Do not add anything that is not in the photo, do not remove, replace or restyle anything in the arrangement. The wrapping paper, box or basket keeps its colour, material and shape, but is plain, without any printed text, logo, sticker or label.
Remove the person, hands, clothes, phone, furniture and everything behind. Show only the arrangement, complete, standing upright on a seamless very light grey, almost white studio surface with only a faint, blurred contact shadow right under it.
The arrangement is large: it fills about 78 percent of the frame width, with clear empty margins on the left and right so no leaf or branch touches the frame edge, and it stands in the lower part of a vertical frame, with empty plain very light grey wall above it.
Even soft diffused studio light, no direct sunlight, no patterned or hard shadows on the floor or wall, neutral white balance, true natural colours. Photorealistic, sharp, fine detail."""


class AiError(Exception):
    """Текст этой ошибки увидит владелец."""


class Comfy:
    def __init__(self, folder, port=8188, log=print):
        self.folder, self.base, self.port, self.log = folder, f"http://127.0.0.1:{port}", port, log
        self.exe = os.path.join(folder, "python_embeded", "python.exe")
        self.pid_file = os.path.join(folder, "floria.pid")
        self.proc, self.loaded = None, False

    def _get(self, path, timeout=30):
        with urllib.request.urlopen(self.base + path, timeout=timeout) as r:
            return r.read()

    def _post(self, path, data, kind="application/json", timeout=60):
        req = urllib.request.Request(self.base + path, data=data, headers={"Content-Type": kind})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            body = r.read()
        return json.loads(body) if body.strip() else None

    def alive(self):
        try:
            self._get("/system_stats", 3)
            return True
        except (OSError, urllib.error.URLError):
            return False

    def start(self):
        if self.alive():
            return
        self.stop()
        self.log("запускаю ComfyUI")
        out = open(os.path.join(self.folder, "floria.log"), "w", encoding="utf8", errors="replace")
        self.proc = subprocess.Popen(
            [self.exe, "-s", "ComfyUI/main.py", "--windows-standalone-build", "--listen", "127.0.0.1", "--port", str(self.port),
             "--disable-auto-launch", "--disable-api-nodes", "--disable-all-custom-nodes"],
            cwd=self.folder, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW)
        with open(self.pid_file, "w") as f:
            f.write(str(self.proc.pid))
        # С обычного жёсткого диска первый запуск занимает до двух минут.
        until = time.time() + 300
        while time.time() < until:
            if self.alive():
                return
            if self.proc.poll() is not None:
                raise AiError("программа рисования не запустилась.")
            time.sleep(2)
        self.stop()
        raise AiError("программа рисования не запустилась за пять минут.")

    def release(self):
        """Отдать видеопамять, оставив модель в обычной: следующий раз быстрее."""
        if self.loaded:
            try:
                self._post("/free", json.dumps({"unload_models": True, "free_memory": False}).encode(), timeout=20)
            except (OSError, urllib.error.URLError):
                pass
            self.loaded = False

    def stop(self):
        """Останавливаем только свою программу: ту, что запустили сами."""
        pid = self.proc.pid if self.proc and self.proc.poll() is None else self._orphan()
        if pid:
            self.log("останавливаю ComfyUI")
            subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True, creationflags=subprocess.CREATE_NO_WINDOW)
            until = time.time() + 15
            while self._same(pid) and time.time() < until:
                time.sleep(.5)
            if self._same(pid):
                # Номер не забываем: попробуем остановить в следующий раз.
                self.log(f"ComfyUI не остановился, процесс {pid}")
                return
        self.proc, self.loaded = None, False
        if os.path.exists(self.pid_file):
            os.remove(self.pid_file)

    def _orphan(self):
        """Осталась от прошлого запуска? Номер мог достаться чужой программе — сверяем путь."""
        try:
            with open(self.pid_file) as f:
                pid = int(f.read())
        except (OSError, ValueError):
            return None
        return pid if self._same(pid) else None

    def _same(self, pid):
        path = process_path(pid)
        return bool(path) and os.path.normcase(os.path.abspath(path)) == os.path.normcase(os.path.abspath(self.exe))

    def _upload(self, im):
        im = im.copy()
        im.thumbnail((1600, 1600), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "PNG")
        mark, name = uuid.uuid4().hex, uuid.uuid4().hex[:12] + ".png"
        body = (f'--{mark}\r\nContent-Disposition: form-data; name="image"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n').encode() \
            + buf.getvalue() + f"\r\n--{mark}--\r\n".encode()
        return self._post("/upload/image", body, "multipart/form-data; boundary=" + mark)["name"]

    @staticmethod
    def _flow(name, seed):
        n = lambda kind, **inputs: {"class_type": kind, "inputs": inputs}
        return {
            "1": n("UNETLoader", unet_name="qwen_image_edit_2511_fp8mixed.safetensors", weight_dtype="default"),
            "2": n("CLIPLoader", clip_name="qwen_2.5_vl_7b_fp8_scaled.safetensors", type="qwen_image", device="default"),
            "3": n("VAELoader", vae_name="qwen_image_vae.safetensors"),
            "4": n("LoraLoaderModelOnly", model=["1", 0], lora_name="Qwen-Image-Edit-2511-Lightning-8steps-V1.0-bf16.safetensors", strength_model=1.0),
            "5": n("ModelSamplingAuraFlow", model=["4", 0], shift=3.1),
            "6": n("CFGNorm", model=["5", 0], strength=1.0),
            "7": n("LoadImage", image=name),
            "8": n("FluxKontextImageScale", image=["7", 0]),
            "9": n("TextEncodeQwenImageEditPlus", clip=["2", 0], vae=["3", 0], image1=["8", 0], prompt=PROMPT),
            "10": n("TextEncodeQwenImageEditPlus", clip=["2", 0], vae=["3", 0], image1=["8", 0], prompt=""),
            "11": n("FluxKontextMultiReferenceLatentMethod", conditioning=["9", 0], reference_latents_method="index_timestep_zero"),
            "12": n("FluxKontextMultiReferenceLatentMethod", conditioning=["10", 0], reference_latents_method="index_timestep_zero"),
            "13": n("EmptySD3LatentImage", width=W, height=H, batch_size=1),
            "14": n("KSampler", model=["6", 0], positive=["11", 0], negative=["12", 0], latent_image=["13", 0], seed=seed, steps=STEPS, cfg=1.0,
                    sampler_name="euler", scheduler="simple", denoise=1.0),
            "15": n("VAEDecode", samples=["14", 0], vae=["3", 0]),
            "16": n("SaveImage", images=["15", 0], filename_prefix="floria"),
        }

    def redraw(self, source, seed):
        """Фото → тот же букет на ровном светлом фоне, вертикальный кадр."""
        self.start()
        name = self._upload(ImageOps.exif_transpose(source).convert("RGB"))
        job = self._post("/prompt", json.dumps({"prompt": self._flow(name, seed)}).encode())["prompt_id"]
        self.loaded = True
        until = time.time() + 420
        while True:
            seen = json.loads(self._get(f"/history/{job}")).get(job)
            if seen and (seen["status"].get("completed") or seen["status"].get("status_str") == "error"):
                break
            if time.time() > until:
                self.stop()
                raise AiError("рисование заняло больше семи минут, я его остановил.")
            time.sleep(1)
        images = [i for out in seen["outputs"].values() for i in out.get("images", [])]
        if not images:
            text = json.dumps(seen["status"], ensure_ascii=False)
            self.log("ComfyUI: " + text[-600:])
            self.stop()
            raise AiError("видеокарте не хватило памяти." if "memory" in text.lower() else "программа рисования выдала ошибку.")
        i = images[0]
        data = self._get(f"/view?filename={i['filename']}&subfolder={i['subfolder']}&type={i['type']}", 60)
        return Image.open(io.BytesIO(data)).convert("RGB")
