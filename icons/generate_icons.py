import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
import os

OUT = r"C:\Users\凌汪子君\Documents\deepseek-harness\default-workspace\pocket-ledger\icons"
S = 1024

# 渐变背景
yy, xx = np.mgrid[0:S, 0:S]
t = (xx + yy) / (2 * (S - 1))
c0 = np.array([15, 118, 110], dtype=float)
c1 = np.array([20, 184, 166], dtype=float)
arr = (c0[None, None, :] * (1 - t[..., None]) + c1[None, None, :] * t[..., None]).astype(np.uint8)
img = Image.fromarray(arr, "RGB").convert("RGBA")

# 装饰圆
overlay = Image.new("RGBA", (S, S), (0, 0, 0, 0))
od = ImageDraw.Draw(overlay)
od.ellipse((824 - 520, 172 - 520, 824 + 520, 172 + 520), fill=(255, 255, 255, 26))
od.ellipse((160 - 600, 904 - 600, 160 + 600, 904 + 600), fill=(255, 255, 255, 18))
img = Image.alpha_composite(img, overlay)

# 卡片阴影
shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
sd = ImageDraw.Draw(shadow)
sd.rounded_rectangle((256, 254, 768, 816), radius=128, fill=(6, 60, 52, 110))
shadow = shadow.filter(ImageFilter.GaussianBlur(28))
img = Image.alpha_composite(img, shadow)

# 白色账本卡片
card = Image.new("RGBA", (S, S), (0, 0, 0, 0))
cd = ImageDraw.Draw(card)
cd.rounded_rectangle((256, 224, 768, 784), radius=128, fill=(250, 255, 253, 255))
# 卡片内渐变高光
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((256, 224, 768, 784), radius=128, fill=255)
gradient = Image.new("RGBA", (S, S))
gpix = gradient.load()
for y in range(S):
    yf = max(0.0, min(1.0, (y - 224) / 560))
    r = int(255 * (1 - yf) + 228 * yf)
    g = int(255 * (1 - yf) + 250 * yf)
    b = int(255 * (1 - yf) + 245 * yf)
    for x in range(S):
        gpix[x, y] = (r, g, b, 255)
card = Image.composite(gradient, Image.new("RGBA", (S, S), (0, 0, 0, 0)), mask)
img = Image.alpha_composite(img, card)

d = ImageDraw.Draw(img)
# 顶部小横线
d.rounded_rectangle((320, 280, 704, 320), radius=20, fill=(15, 118, 110, 44))
# 底部小横条
d.rounded_rectangle((384, 704, 640, 732), radius=14, fill=(20, 184, 166, 160))

# 人民币符号
font_path = r"C:\Windows\Fonts\segoeuib.ttf"
if not os.path.exists(font_path):
    font_path = r"C:\Windows\Fonts\arialbd.ttf"
font = ImageFont.truetype(font_path, 350)
d.text((512, 512), "¥", font=font, fill=(15, 118, 110, 255), anchor="mm")

# 完整方形（maskable / apple）
full = img

# 圆角图标：透明圆角
mask_full = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask_full).rounded_rectangle((0, 0, S - 1, S - 1), radius=224, fill=255)
rounded = full.copy()
rounded.putalpha(mask_full)

rounded.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, "icon-512.png"))
rounded.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, "icon-192.png"))
full.resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, "icon-maskable-512.png"))
full.resize((180, 180), Image.LANCZOS).save(os.path.join(OUT, "apple-touch-icon.png"))
print("icons generated")
