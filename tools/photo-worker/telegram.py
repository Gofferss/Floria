"""Telegram для обработчика: скачать снимок, отправить готовое. Ключ бота нигде не печатается."""
import io, json, time, urllib.error, urllib.parse, urllib.request, uuid

RELAY = "https://qgogldtdzhyqiarvpgwk.supabase.co/functions/v1/telegram-relay"
DIRECT = "https://api.telegram.org"


class TelegramError(Exception):
    pass


class Telegram:
    """Сначала посредник, как у сайта; не вышло — напрямую: у дома и сервера связь пропадает по-разному."""

    def __init__(self, token, log=print):
        self.token, self.log = token, log

    def _once(self, base, method, body, kind, timeout):
        req = urllib.request.Request(f"{base}/bot{self.token}/{method}", data=body, headers={"Content-Type": kind})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                answer = json.load(r)
        except urllib.error.HTTPError as e:
            try:
                answer = json.loads(e.read())
            except ValueError:
                raise ConnectionError(f"{method}: HTTP {e.code}") from None
            if "ok" not in answer:
                raise ConnectionError(f"{method}: HTTP {e.code}") from None
        if not answer.get("ok"):
            wait = (answer.get("parameters") or {}).get("retry_after")
            if wait:
                time.sleep(min(int(wait) + 1, 60))
                raise ConnectionError(f"{method}: просит подождать")
            raise TelegramError(str(answer.get("description", "ошибка"))[:200])
        return answer["result"]

    def call(self, method, params, files=None, timeout=90):
        if files:
            mark, parts = uuid.uuid4().hex, []
            for name, value in params.items():
                value = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
                parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode())
            for field, (filename, data) in files.items():
                parts.append(f'--{mark}\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\nContent-Type: image/jpeg\r\n\r\n'.encode() + data + b"\r\n")
            body, kind = b"".join(parts) + f"--{mark}--\r\n".encode(), f"multipart/form-data; boundary={mark}"
        else:
            body, kind = json.dumps(params).encode(), "application/json"
        last = None
        for base in (RELAY, DIRECT, RELAY, DIRECT):
            try:
                return self._once(base, method, body, kind, timeout)
            except (OSError, ValueError) as e:  # сюда входят обрыв, таймаут и ConnectionError
                last = e
                self.log(f"{method} через {'посредника' if base == RELAY else 'прямую связь'}: {type(e).__name__}")
                time.sleep(2)
        raise ConnectionError(f"нет связи с Telegram ({type(last).__name__})")

    def download(self, file_id):
        path = urllib.parse.quote(self.call("getFile", {"file_id": file_id})["file_path"])
        # Файлы посредник не отдаёт (404), поэтому только напрямую.
        for wait in (2, 5, 10, 0):
            try:
                with urllib.request.urlopen(f"{DIRECT}/file/bot{self.token}/{path}", timeout=90) as r:
                    return r.read()
            except OSError as e:
                self.log(f"файл из Telegram: {type(e).__name__}")
                time.sleep(wait)
        raise ConnectionError("не удалось скачать фото из Telegram")

    def album(self, chat, images, caption):
        """images: [(имя, байты)] — от двух до десяти."""
        media = [{"type": "photo", "media": f"attach://p{i}", **({"caption": caption} if i == 0 else {})} for i in range(len(images))]
        return self.call("sendMediaGroup", {"chat_id": str(chat), "media": media}, {f"p{i}": (f"p{i}.jpg", data) for i, (_, data) in enumerate(images)})

    def photo(self, chat, data, caption, keyboard=None):
        params = {"chat_id": str(chat), "caption": caption, **({"reply_markup": keyboard} if keyboard else {})}
        return self.call("sendPhoto", params, {"photo": ("photo.jpg", data)})

    def documents(self, chat, files):
        for name, data in files:
            self.call("sendDocument", {"chat_id": str(chat), "disable_content_type_detection": "true"}, {"document": (name, data)})

    def text(self, chat, text, keyboard=None):
        return self.call("sendMessage", {"chat_id": chat, "text": text, **({"reply_markup": keyboard} if keyboard else {})})
