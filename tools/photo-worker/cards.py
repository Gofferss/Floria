"""Карточки по макетам студии: сторис и коллаж 2:3, пост 1:1. Рисует Edge без окна."""
import datetime, html, os, subprocess, time
from PIL import Image

PURPLE = "#7b60af"
HERE = os.path.dirname(os.path.abspath(__file__))
FONTS = ["600 70px 'Open Sans'", "400 98px 'Bebas Neue'", "700 82px Caveat"]
CSS = f"""@import url('https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Caveat:wght@700&family=Open+Sans:wght@600&display=block');
*{{margin:0;box-sizing:border-box}} body{{width:1080px;overflow:hidden;position:relative;background:#eee}}
.bg{{position:absolute;left:0;top:0;width:1080px;object-fit:cover}}
.p{{position:absolute;background:{PURPLE};color:#fff;display:flex;align-items:center;justify-content:center;white-space:nowrap}}
.logo{{left:50%;transform:translateX(-50%);width:482px;height:151px;border-radius:34px;overflow:hidden}} .logo img{{width:404px;position:relative}}
.head{{left:50%;transform:translateX(-50%);height:86px;border-radius:30px;padding:0 46px;font:600 71px/1 'Open Sans';letter-spacing:-.2px}} .head span{{position:relative;top:-5px}}
.head.s{{height:66px;border-radius:24px;padding:0 30px;font-size:58px}}
.price{{height:105px;min-width:235px;border-radius:38px;padding:0 40px;font:400 98px/1 'Bebas Neue';letter-spacing:1px}} .price span{{position:relative;top:5px}}
.price.big{{height:132px;min-width:298px;border-radius:46px;font-size:124px}}
.name{{position:absolute;left:0;right:0;text-align:center;font:700 82px/1 Caveat;color:{PURPLE};white-space:nowrap}} .name span{{-webkit-text-stroke:10px #fff;paint-order:stroke fill}}
.v,.h{{position:absolute;background:#a01c21}} .v{{left:23%;width:4.6%;top:0;bottom:0}} .h{{top:64%;height:14%;left:0;right:0}}
.hat{{position:absolute;width:78px;left:718px;transform:rotate(14deg)}} #ok{{position:absolute;left:0;width:1080px;height:8px;background:#f00}}"""
HAT = '<svg viewBox="0 0 48 40"><path d="M6 30C8 14 18 4 31 5c8 .6 12.5 7 13 17-3-5.5-6.5-8-10-8 3 4 4.5 9 4.5 15Z" fill="#A51D24"/><path d="M31 5c8 .6 12.5 7 13 17-3-5.5-6.5-8-10-8-1.5-3.5-3-6.5-3-9Z" fill="#7F1219"/><rect x="2" y="27" width="40" height="9.5" rx="4.75" fill="#fff"/><circle cx="43" cy="24" r="4.6" fill="#fff"/></svg>'
# Длинное название уменьшаем, чтобы влезло. Зелёная полоска под карточкой —
# знак, что шрифты загрузились: без интернета Edge молча подставит другие.
SCRIPT = """Promise.all(%s.map(f=>document.fonts.load(f,'Фл0'))).then(r=>{const n=document.querySelector('.name span');
if(n){let s=82;while(n.offsetWidth>960&&s>40)n.parentNode.style.fontSize=--s+'px'} if(r.every(x=>x.length))document.getElementById('ok').style.background='#0f0'})"""


class CardError(Exception):
    """Текст этой ошибки увидит владелец."""


def new_year(day=None):
    day = day or datetime.date.today()
    return day.month == 12 or (day.month == 1 and day.day <= 14)


def uri(path):
    return "file:///" + os.path.abspath(path).replace("\\", "/")


def _logo(top, festive):
    plate = f'<div class="p logo" style="top:{top}px">{"<i class=v></i><i class=h></i>" if festive else ""}<img src="{uri(os.path.join(HERE, "logo.png"))}"></div>'
    return plate + (f'<div class="hat" style="top:{top - 50}px">{HAT}</div>' if festive else "")


def story(photo, noun, title, price, festive):
    small = noun == "композиция"
    name = f'<div class="name" style="top:{422 if small else 440}px"><span>«{html.escape(title)}»</span></div>' if title else ""
    cost = f'<div class="p price" style="right:59px;top:1420px"><span>{price}</span></div>' if price else ""
    return 1620, f'<img class="bg" style="height:1620px" src="{uri(photo)}">{_logo(87, festive)}<div class="p head{" s" if small else ""}" style="top:343px"><span>{noun} в наличии</span></div>{name}{cost}'


def post(photo, price):
    return 1080, f'<img class="bg" style="height:1080px" src="{uri(photo)}"><div class="p price big" style="right:52px;top:790px"><span>{price}</span></div>'


def collage(photos, festive):
    tiles = "".join(f'<img src="{uri(f)}" style="position:absolute;width:540px;height:540px;left:{i % 2 * 540}px;top:{i // 2 * 540}px">' for i, f in enumerate(photos))
    return 1620, tiles + _logo(1030, festive)


def render(card, out, edge, work):
    """Снимок карточки. Две попытки: шрифты грузятся из интернета."""
    height, body = card
    os.makedirs(work, exist_ok=True)
    page, shot = os.path.join(work, "card.html"), os.path.join(work, "card.png")
    with open(page, "w", encoding="utf8") as f:
        f.write(f'<!doctype html><meta charset=utf8><style>{CSS} body{{height:{height + 8}px}}</style>{body}<div id="ok" style="top:{height}px"></div><script>{SCRIPT % FONTS}</script>')
    for _ in range(2):
        if os.path.exists(shot):
            os.remove(shot)
        subprocess.run([edge, "--headless=new", "--disable-gpu", "--no-first-run", "--hide-scrollbars", f"--user-data-dir={os.path.join(work, 'edge')}",
                        "--force-device-scale-factor=1", f"--window-size=1080,{height + 8}", "--virtual-time-budget=9000", f"--screenshot={shot}", uri(page)],
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90, creationflags=subprocess.CREATE_NO_WINDOW)
        # Edge возвращает управление раньше, чем допишет файл.
        for _ in range(60):
            try:
                with Image.open(shot) as im:
                    image = im.convert("RGB")
                break
            except (OSError, SyntaxError):
                time.sleep(.5)
        else:
            continue
        if image.size == (1080, height + 8) and image.getpixel((540, height + 4))[1] > 200 > image.getpixel((540, height + 4))[0]:
            image.crop((0, 0, 1080, height)).save(out, quality=94)
            return out
    raise CardError("не загрузились шрифты для карточки, проверьте интернет.")
