# -*- coding: utf-8 -*-
"""Generate 6 gradient (方案B style) icons for the CNC mini program.

Replaces single-character text icons in the index quick-menu and orders
quick-action cards. Output: src/miniprogram/images/icons/*.png
"""
import os
from PIL import Image, ImageDraw, ImageFont

S = 12  # supersample scale
UNITS = 100
CANVAS = UNITS * S
TILE_PX = 240

BLUE = (43, 111, 235, 255)
BLUE2 = (122, 169, 255, 255)
GREEN = (7, 193, 96, 255)
GREEN2 = (52, 211, 153, 255)
GREEN_DARK = (0, 148, 84, 255)
CYAN = (0, 172, 193, 255)
CYAN2 = (77, 208, 225, 255)
RED = (229, 57, 53, 255)
RED2 = (239, 154, 154, 255)
RED_DARK = (183, 28, 28, 255)
ORANGE = (255, 159, 10, 255)
ORANGE2 = (255, 122, 89, 255)
WHITE = (255, 255, 255, 255)
TILE = (238, 241, 245, 255)
LABEL = (66, 76, 94, 255)

PROJ = r"D:\workspace\projects\project-004-cnc-tool-manager"
OUT_DIR = os.path.join(PROJ, "src", "miniprogram", "images", "icons")
PREVIEW_DIR = os.path.join(PROJ, "docs", "icon-preview")


def u(x):
    return int(round(x * S))


def rounded(d, box, r, fill=None, outline=None, width=0):
    d.rounded_rectangle([u(box[0]), u(box[1]), u(box[2]), u(box[3])],
                        radius=u(r), fill=fill, outline=outline, width=u(width))


def ellipse(d, box, fill=None, outline=None, width=0):
    d.ellipse([u(box[0]), u(box[1]), u(box[2]), u(box[3])],
              fill=fill, outline=outline, width=u(width))


def line(d, pts, color, width, joint='curve'):
    d.line([(u(x), u(y)) for x, y in pts], fill=color,
           width=max(1, u(width)), joint=joint)


def poly(d, pts, fill=None):
    d.polygon([(u(x), u(y)) for x, y in pts], fill=fill)


def arrowhead(d, tip, base_a, base_b, color):
    poly(d, [tip, base_a, base_b], fill=color)


def plus(d, cx, cy, arm, w, color):
    line(d, [(cx - arm, cy), (cx + arm, cy)], color, w)
    line(d, [(cx, cy - arm), (cx, cy + arm)], color, w)


def roundcap(d, x, y, r, color):
    ellipse(d, (x - r, y - r, x + r, y + r), fill=color)


# ---------------- glyphs (mode='flat', glyph=WHITE, accent=accent color) ----
def glyph_new(d, mode, c, accent, tile):
    rounded(d, (26, 16, 74, 84), 8, fill=c)
    for yy in (40, 52, 64):
        line(d, [(34, yy), (66, yy)], tile, 2.6)
    ellipse(d, (58, 10, 90, 42), fill=accent)
    plus(d, 74, 26, 8, 2.4, c)


def glyph_approve(d, mode, c, accent, tile):
    pts = [(50, 10), (86, 20), (86, 56), (50, 88), (14, 56), (14, 20)]
    poly(d, pts, fill=c)
    line(d, [(34, 50), (46, 62), (66, 38)], accent, 4.6)
    for (px, py) in [(34, 50), (46, 62), (66, 38)]:
        roundcap(d, px, py, 2.3, accent)


def glyph_record(d, mode, c, accent, tile):
    rounded(d, (28, 18, 72, 84), 8, fill=c)
    rounded(d, (40, 10, 60, 20), 4, fill=c)
    line(d, [(36, 40), (64, 40)], tile, 2.6)
    line(d, [(36, 52), (64, 52)], tile, 2.6)
    line(d, [(36, 66), (46, 76), (64, 58)], accent, 4.2)
    for (px, py) in [(36, 66), (46, 76), (64, 58)]:
        roundcap(d, px, py, 2.1, accent)


def glyph_history(d, mode, c, accent, tile):
    ellipse(d, (18, 18, 82, 82), fill=None, outline=c, width=5.0)
    line(d, [(50, 50), (50, 32)], accent, 4.2)
    line(d, [(50, 50), (63, 57)], accent, 4.2)
    ellipse(d, (27, 27, 73, 73), fill=None, outline=accent, width=2.8)
    arrowhead(d, (73, 32), (63, 27), (70, 39), accent)


def glyph_claim(d, mode, c, accent, tile):
    rounded(d, (14, 52, 86, 86), 9, fill=c)
    line(d, [(16, 38), (44, 38)], accent, 3.6)
    arrowhead(d, (56, 38), (46, 27), (46, 49), accent)


def glyph_toolbox(d, mode, c, accent, tile):
    rounded(d, (14, 42, 86, 80), 9, fill=c)
    rounded(d, (38, 26, 62, 48), 6, fill=c)
    line(d, [(32, 68), (48, 52)], accent, 3.2)
    line(d, [(68, 68), (52, 52)], accent, 3.2)
    roundcap(d, 32, 68, 3.0, accent)
    roundcap(d, 48, 52, 3.0, accent)
    roundcap(d, 68, 68, 3.0, accent)
    roundcap(d, 52, 52, 3.0, accent)


# (filename, 中文名, glyph_fn, (top, bottom, accent))
ICONS = [
    ("record.png", "工作记录", glyph_record, (BLUE, BLUE2, GREEN)),
    ("claim.png", "申领刀具", glyph_claim, (GREEN, GREEN2, GREEN_DARK)),
    ("history.png", "我的记录", glyph_history, (CYAN, CYAN2, BLUE)),
    ("new-order.png", "创建订单", glyph_new, (BLUE, BLUE2, GREEN)),
    ("approve.png", "审核管理", glyph_approve, (RED, RED2, RED_DARK)),
    ("inventory.png", "库存盘点", glyph_toolbox, (ORANGE, ORANGE2, BLUE)),
]


def gradient_tile(top, bottom):
    img = Image.new('RGBA', (CANVAS, CANVAS))
    px = img.load()
    for y in range(CANVAS):
        t = y / max(1, CANVAS - 1)
        col = tuple(int(top[i] + (bottom[i] - top[i]) * t) for i in range(3)) + (255,)
        for x in range(CANVAS):
            px[x, y] = col
    mask = Image.new('L', (CANVAS, CANVAS), 0)
    md = ImageDraw.Draw(mask)
    md.rounded_rectangle([0, 0, CANVAS - 1, CANVAS - 1], radius=u(22), fill=255)
    out = Image.new('RGBA', (CANVAS, CANVAS), (0, 0, 0, 0))
    out.paste(img, (0, 0), mask)
    return out


def render_icon(glyph_fn, colors):
    canvas = gradient_tile(colors[0], colors[1])
    d = ImageDraw.Draw(canvas)
    glyph_fn(d, 'flat', WHITE, colors[2], TILE)
    return canvas.resize((TILE_PX, TILE_PX), Image.LANCZOS)


def build_preview():
    gap = 30
    margin = 26
    label_h = 48
    header_h = 56
    cols = 3
    rows = 2
    w = margin * 2 + cols * TILE_PX + (cols - 1) * gap
    h = margin + header_h + rows * (TILE_PX + label_h) + (rows - 1) * gap + margin
    sheet = Image.new('RGB', (w, h), (247, 249, 252, 255))
    d = ImageDraw.Draw(sheet)

    font_path = None
    for cand in (r"C:\Windows\Fonts\msyh.ttc", r"C:\Windows\Fonts\msyhbd.ttc",
                 r"C:\Windows\Fonts\simhei.ttf", r"C:\Windows\Fonts\simsun.ttc"):
        if os.path.exists(cand):
            font_path = cand
            break
    font_title = ImageFont.truetype(font_path, 30) if font_path else ImageFont.load_default()
    font_label = ImageFont.truetype(font_path, 24) if font_path else ImageFont.load_default()

    d.text((margin, 12), "方案B · 渐变图标（最终版，透明底）", font=font_title, fill=(35, 45, 60, 255))

    for idx, (fname, name, glyph_fn, colors) in enumerate(ICONS):
        r, c = divmod(idx, cols)
        x = margin + c * (TILE_PX + gap)
        y = margin + header_h + r * (TILE_PX + label_h + gap)
        icon = render_icon(glyph_fn, colors)
        sheet.paste(icon, (x, y), icon)
        cx = x + TILE_PX // 2
        d.text((cx, y + TILE_PX + label_h // 2), name, font=font_label,
               fill=LABEL, anchor='mm')

    out = os.path.join(PREVIEW_DIR, "icon-final-gradient.png")
    sheet.save(out)
    print(out, sheet.size)


if __name__ == '__main__':
    os.makedirs(OUT_DIR, exist_ok=True)
    os.makedirs(PREVIEW_DIR, exist_ok=True)
    for fname, name, glyph_fn, colors in ICONS:
        icon = render_icon(glyph_fn, colors)
        out = os.path.join(OUT_DIR, fname)
        icon.save(out)
        print("saved:", out, icon.size)
    build_preview()
