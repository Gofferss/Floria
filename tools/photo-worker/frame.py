"""Кадр ИИ → ровный фон и букет нужного размера: сторис 2:3 и квадрат."""
import cv2, numpy as np
from PIL import Image

STORY, SQUARE = (1080, 1620), (1200, 1200)


class Framer:
    def __init__(self, cutout_model):
        self.path, self.session = cutout_model, None

    def box(self, rgb):
        """Границы букета. Простой порог не годится: светлая упаковка на светлой стене сливается с фоном."""
        if self.session is None:
            import onnxruntime as ort
            o = ort.SessionOptions()
            o.intra_op_num_threads, o.log_severity_level = 12, 3
            self.session = ort.InferenceSession(self.path, o, providers=["CPUExecutionProvider"])
        x = cv2.resize(rgb, (1024, 1024), interpolation=cv2.INTER_AREA).astype(np.float32) / 255
        x = ((x - (.485, .456, .406)) / (.229, .224, .225)).astype(np.float32).transpose(2, 0, 1)[None]
        mask = (self.session.run(None, {self.session.get_inputs()[0].name: x})[-1].squeeze() > 0).astype(np.uint8)
        count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
        if count < 2 or stats[1:, 4].max() < 1024 * 1024 * .03:
            return None
        keep = [i for i in range(1, count) if stats[i, 4] > stats[1:, 4].max() * .02]
        ys, xs = np.where(np.isin(labels, keep))
        h, w = rgb.shape[:2]
        return int(xs.min() * w / 1024), int(ys.min() * h / 1024), int((xs.max() + 1) * w / 1024), int((ys.max() + 1) * h / 1024)


def cut_off(box, width):
    """Букет упёрся в край кадра — веточку или лист обрезало."""
    return box[0] <= width * .006 or box[2] >= width * .994


def even_light(image):
    """Стена вверху кадра должна быть светло-серой: правим яркость и оттенок всего кадра."""
    a = np.asarray(image.convert("RGB")).astype(np.float32)
    wall = np.median(a[:a.shape[0] // 8].reshape(-1, 3), 0)
    gain = (236 / np.maximum(wall, 1)).clip(.85, 1.35)
    gain = gain.mean() * (1 + .85 * (gain / gain.mean() - 1))
    return (a * gain).clip(0, 255).astype(np.uint8)


def fit(a, box, size, width, top, bottom):
    """Букет по ширине не больше width, между top и bottom; недостающий фон продолжается ровной стеной."""
    (W, H), (x0, y0, x1, y1) = size, box
    s = min(W * width / (x1 - x0), (bottom - top) * H / (y1 - y0))
    h, w = a.shape[:2]
    r = cv2.resize(a, (round(w * s), round(h * s)), interpolation=cv2.INTER_CUBIC if s > 1 else cv2.INTER_AREA)
    X, Y = round(W / 2 - (x0 + x1) / 2 * s), round(bottom * H - y1 * s)
    out = cv2.warpAffine(r, np.float32([[1, 0, X], [0, 1, Y]]), (W, H), borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    inside = np.zeros((H, W), np.float32)
    inside[max(0, Y):max(0, Y + r.shape[0]), max(0, X):max(0, X + r.shape[1])] = 1
    if (inside < 1).any():
        # Растянутый край даёт полосы — размываем его, плавно переходя к кадру.
        soft = np.where(inside > 0, np.clip(cv2.GaussianBlur(inside, (0, 0), 24) * 2 - 1, 0, 1), 0)[..., None]
        out = out * soft + cv2.GaussianBlur(out, (0, 0), 40) * (1 - soft)
    # Лёгкое зерно прячет ступеньки на ровном фоне.
    out += np.random.default_rng(1).normal(0, .8, (H, W, 1))
    return Image.fromarray(out.clip(0, 255).astype(np.uint8))


def story_and_square(image, box):
    a = even_light(image)
    return fit(a, box, STORY, .86, .345, .93), fit(a, box, SQUARE, .86, .05, .93)


def side_by_side(source, result, height=1080):
    """Ваш снимок и результат рядом — чтобы сверить цветы."""
    pair = [i.convert("RGB").resize((round(i.width * height / i.height), height), Image.LANCZOS) for i in (source, result)]
    out = Image.new("RGB", (pair[0].width + pair[1].width + 12, height), "white")
    out.paste(pair[0], (0, 0))
    out.paste(pair[1], (pair[0].width + 12, 0))
    return out
