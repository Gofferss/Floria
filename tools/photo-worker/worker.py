"""Обработчик фото букетов на компьютере владельца.

Спрашивает у сайта задания (/api/telegram/photo-jobs), рисует на видеокарте,
собирает карточки и присылает их в чат. Настройки — config.json рядом,
пример и порядок установки — README.md.
"""
import hashlib, hmac, io, json, logging, logging.handlers, os, random, re, socket, sys, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageOps

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import cards, desktop
from ai import AiError, Comfy
from cards import CardError
from frame import Framer, clean_floor, cut_off, side_by_side, story_and_square
from telegram import Telegram, TelegramError

Image.MAX_IMAGE_PIXELS = 120_000_000
POLL, POLL_IDLE = 5, 15  # секунд между вопросами сайту: в работе и когда давно тихо
# Столько ИИ ждёт следующее фото, потом освобождает память. Раньше отдавать нельзя:
# модель читается с диска заново, и это лишние две минуты. Игра его не ждёт — перед
# ней ИИ останавливается сразу.
STOP_AFTER = 300


def load_config():
    with open(os.path.join(HERE, "config.json"), encoding="utf8") as f:
        c = json.load(f)
    # Ключ бота берём из настроек сайта на этом же компьютере, копии не держим.
    token = os.environ.get("FLORIA_BOT_TOKEN")
    if not token:
        with open(c["env_file"], encoding="utf8") as f:
            found = re.search(r'^TELEGRAM_BOT_TOKEN=["\']?([^"\'\r\n]+)', f.read(), re.M)
        if not found:
            sys.exit("В файле настроек сайта нет TELEGRAM_BOT_TOKEN")
        token = found[1].strip()
    c["token"] = token
    c["key"] = hmac.new(os.environ.get("FLORIA_KEY_TOKEN", token).encode(), b"floria-photo-worker-v1", hashlib.sha256).hexdigest()
    c["site"] = os.environ.get("FLORIA_SITE", c["site"]).rstrip("/")
    return c


def make_log(folder, token):
    log = logging.getLogger("floria")
    log.setLevel(logging.INFO)

    class Hide(logging.Formatter):
        def format(self, record):
            return super().format(record).replace(token, "***")

    handlers = [logging.handlers.RotatingFileHandler(os.path.join(folder, "worker.log"), maxBytes=1_000_000, backupCount=3, encoding="utf8")]
    if sys.stdout:  # у pythonw консоли нет
        handlers.append(logging.StreamHandler(sys.stdout))
    for h in handlers:
        h.setFormatter(Hide("%(asctime)s %(message)s", "%d.%m %H:%M:%S"))
        log.addHandler(h)
    return log


def jpeg(image, quality=94):
    buf = io.BytesIO()
    image.save(buf, "JPEG", quality=quality)
    return buf.getvalue()


def read(path):
    with open(path, "rb") as f:
        return f.read()


class Worker:
    def __init__(self, config, log):
        self.c, self.log = config, log
        self.jobs = os.path.join(config["data"], "jobs")
        os.makedirs(self.jobs, exist_ok=True)
        self.comfy = Comfy(config["comfy"], log=log.info)
        self.framer = Framer(config["cutout"])
        self.tg = Telegram(config["token"], log=log.info)

    # ---------- сайт ----------

    def site(self, body, timeout=30):
        req = urllib.request.Request(self.c["site"] + "/api/telegram/photo-jobs", data=json.dumps(body).encode(),
                                     headers={"Content-Type": "application/json", "x-photo-worker-key": self.c["key"], "User-Agent": "floria-photo-worker"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.load(r)

    def finish(self, job, error=None):
        """Сайт обязан узнать об исходе, иначе через 15 минут отдаст задание снова и фото придёт дважды."""
        for wait in (2, 5, 10, 20, 40, 60, 120, 180):
            try:
                return self.site({"do": "finish", "id": job["id"], "ok": error is None, "error": error})
            except (OSError, ValueError) as e:
                self.log.info("не отметил задание, повторю через %s с (%s)", wait, type(e).__name__)
                time.sleep(wait)
        self.log.info("сайт так и не ответил, задание %s вернётся в очередь", job["id"][:8])

    # ---------- одно задание ----------

    def folder(self, job_id):
        if not re.fullmatch(r"[0-9a-f-]{36}", job_id):
            raise ValueError("странный номер задания")
        path = os.path.join(self.jobs, job_id)
        os.makedirs(path, exist_ok=True)
        return path

    def source(self, job, folder):
        path = os.path.join(folder, "source.jpg")
        if not os.path.exists(path):
            try:
                image = ImageOps.exif_transpose(Image.open(io.BytesIO(self.tg.download(job["file_id"])))).convert("RGB")
            except (OSError, SyntaxError, Image.DecompressionBombError) as e:
                if isinstance(e, ConnectionError):
                    raise
                raise AiError("не удалось открыть этот снимок, пришлите его как обычное фото.") from None
            image.thumbnail((2400, 2400), Image.LANCZOS)
            image.save(path, quality=95)
        with Image.open(path) as im:
            return im.convert("RGB")

    def draw(self, job, folder):
        source, best = self.source(job, folder), None
        for seed in (job["seed"], random.randint(2, 2_000_000_000)):
            started = time.time()
            image = self.comfy.redraw(source, seed)
            box, mask = self.framer.find(np.asarray(image))
            self.log.info("нарисовал за %d с%s", time.time() - started, "" if box else ", букета не видно")
            if box and (best is None or not cut_off(box, image.width)):
                best = (image, box, mask)
            if box and not cut_off(box, image.width):
                break
        if best is None:
            raise AiError("на снимке не нашёлся букет. Пришлите фото, где он виден целиком.")
        image, box, mask = best
        image.save(os.path.join(folder, "ai.png"))
        image = clean_floor(image, box, mask)
        story, square = story_and_square(image, box)
        story.save(os.path.join(folder, "story_clean.jpg"), quality=95)
        square.save(os.path.join(folder, "site.jpg"), quality=94)
        side_by_side(source, lower_part(image)).save(os.path.join(folder, "compare.jpg"), quality=90)

    def make_cards(self, job, folder):
        path = lambda name: os.path.join(folder, name)
        if not os.path.exists(path("story_clean.jpg")):
            raise AiError("готового кадра на компьютере нет, нажмите «Попробовать ещё раз».")
        festive = cards.new_year()
        todo = {"story.jpg": cards.story(path("story_clean.jpg"), job["noun"], job["title"], job["price"], festive)}
        if job["price"]:
            todo["post.jpg"] = cards.post(path("site.jpg"), job["price"])
        elif os.path.exists(path("post.jpg")):
            os.remove(path("post.jpg"))
        with ThreadPoolExecutor(2) as pool:
            list(pool.map(lambda kv: cards.render(kv[1], path(kv[0]), self.c["edge"], os.path.join(self.c["data"], "render", kv[0][:-4])), todo.items()))

    def ready_files(self, job, folder):
        names = {"story.jpg": "сторис", "post.jpg": "пост", "site.jpg": "для сайта", "collage.jpg": "коллаж"}
        title = re.sub(r'[\\/:*?"<>|]', "", job["title"] or job["noun"])
        return [(f"{title} - {label}.jpg" if job["kind"] == "photo" else "Коллаж.jpg", read(os.path.join(folder, name)))
                for name, label in names.items() if os.path.exists(os.path.join(folder, name))]

    def photo(self, job, folder):
        if job["action"] == "full":
            self.draw(job, folder)
        self.make_cards(job, folder)
        price = f"{job['price']:,} ₽".replace(",", " ") if job["price"] else None
        what = ", ".join(x for x in (f"«{job['title']}»" if job["title"] else None, price) if x)
        images = self.ready_files(job, folder)
        if job["action"] == "full":
            images.append(("сверка.jpg", read(os.path.join(folder, "compare.jpg"))))
        self.tg.album(job["chat_id"], images, f"Готово: {job['noun']}{' ' + what if what else ''}")
        b = lambda text, do: {"text": text, "callback_data": f"photo:{do}:{job['id']}"}
        self.tg.text(job["chat_id"],
                     "Последний кадр — ваше фото рядом с результатом. Сверьте цветы: ИИ иногда добавляет или теряет мелочи."
                     if job["action"] == "full" else "Подписи обновил, фото то же.",
                     {"inline_keyboard": [[b("🔄 Переделать", "redo"), b("✏️ Название и цена", "edit")], [b("📎 Файлами без сжатия", "files")]]})

    def collage(self, job, folder):
        tiles = [os.path.join(self.folder(i), "site.jpg") for i in job["items"]]
        if not all(os.path.exists(t) for t in tiles):
            raise AiError("для коллажа не хватает готовых кадров на компьютере.")
        cards.render(cards.collage(tiles, cards.new_year()), os.path.join(folder, "collage.jpg"), self.c["edge"], os.path.join(self.c["data"], "render", "collage"))
        self.tg.photo(job["chat_id"], read(os.path.join(folder, "collage.jpg")), "Коллаж для сторис",
                      {"inline_keyboard": [[{"text": "📎 Файлом без сжатия", "callback_data": f"photo:files:{job['id']}"}]]})

    def handle(self, job):
        started, folder = time.time(), self.folder(job["id"])
        self.log.info("задание %s: %s, %s", job["id"][:8], job["kind"], job["action"])
        try:
            if job["action"] == "files":
                files = self.ready_files(job, folder)
                if not files:
                    raise AiError("готовых файлов на компьютере нет.")
                self.tg.documents(job["chat_id"], files)
            elif job["kind"] == "collage":
                self.collage(job, folder)
            else:
                self.photo(job, folder)
        except (AiError, CardError) as e:
            self.log.info("не вышло: %s", e)
            return self.finish(job, str(e))
        except ConnectionError as e:
            self.log.info("нет связи: %s", e)
            return self.finish(job, "нет связи с Telegram у компьютера.")
        except TelegramError as e:
            self.log.info("Telegram отказал: %s", e)
            return self.finish(job, "Telegram не принял готовые фото.")
        except Exception as e:  # noqa: BLE001 — любая неожиданность должна дойти до владельца
            self.log.exception("ошибка")
            return self.finish(job, f"ошибка в обработчике ({type(e).__name__}).")
        self.finish(job)
        self.log.info("готово за %d с", time.time() - started)

    # ---------- круглосуточно ----------

    def run(self, once=False):
        restarted, last_job, was_busy, silent = True, time.time(), None, False
        while True:
            busy = desktop.busy_reason(self.c.get("games", []), None if self.comfy.loaded else self.c.get("need_mb", 6500))
            if busy != was_busy and (busy is None or was_busy is None):
                self.log.info("рисовать нельзя: %s" % busy if busy else "видеокарта свободна")
            was_busy = busy
            if busy:
                self.comfy.stop() if self.comfy.proc else None
            job = None
            try:
                job = self.site({"do": "next", "state": "busy" if busy else "ready", "restarted": restarted})["job"]
                restarted = False
                if silent:
                    self.log.info("сайт снова на связи")
                silent = False
            except (OSError, ValueError, KeyError) as e:
                if not silent:
                    self.log.info("сайт не отвечает (%s %s), пробую дальше", type(e).__name__, getattr(e, "code", ""))
                silent = True
            if job:
                self.handle(job)
                last_job = time.time()
                continue
            if once:
                return
            quiet = time.time() - last_job
            if quiet > STOP_AFTER and self.comfy.proc:
                self.comfy.stop()
            time.sleep(POLL_IDLE if silent or quiet > STOP_AFTER else POLL)


def lower_part(image):
    """Для сверки хватает нижних двух третей кадра: сверху пустая стена."""
    return image.crop((0, image.height // 6, image.width, image.height))


def main():
    config = load_config()
    os.makedirs(config["data"], exist_ok=True)
    # Второй обработчик рисовал бы то же самое на той же видеокарте.
    lock = socket.socket()
    try:
        lock.bind(("127.0.0.1", 47811))
    except OSError:
        sys.exit("Обработчик уже запущен")
    log = make_log(config["data"], config["token"])
    log.info("обработчик запущен, сайт %s", config["site"])
    worker = Worker(config, log)
    try:
        while True:
            try:
                worker.run(once="--once" in sys.argv)
                break
            except Exception:  # noqa: BLE001 — запускать его заново некому: окна у него нет
                log.exception("сбой, продолжу через минуту")
                time.sleep(60)
    except KeyboardInterrupt:
        pass
    finally:
        worker.comfy.stop()
        log.info("обработчик остановлен")


if __name__ == "__main__":
    main()
