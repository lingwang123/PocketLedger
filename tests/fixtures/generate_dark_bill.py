from PIL import Image, ImageDraw, ImageFont
import os
OUT = r"C:\Users\凌汪子君\Documents\deepseek-harness\default-workspace\pocket-ledger\tests\fixtures"
font_path = r"C:\Windows\Fonts\msyh.ttc"
bold_path = r"C:\Windows\Fonts\msyhbd.ttc"
title_font = ImageFont.truetype(bold_path, 46)
label_font = ImageFont.truetype(font_path, 34)
amount_font = ImageFont.truetype(bold_path, 64)
img = Image.new("RGB", (900, 760), (18, 22, 28))
d = ImageDraw.Draw(img)
lines = [
    ("微信支付", title_font, (64, 211, 160)),
    ("支付成功", label_font, (220, 226, 232)),
    ("付款金额  ¥25.50", amount_font, (240, 244, 248)),
    ("商户：食堂", label_font, (200, 208, 216)),
    ("2026-12-26 12:30:00", label_font, (150, 160, 172)),
]
y = 60
for text, font, color in lines:
    d.text((70, y), text, font=font, fill=color)
    y += int(font.size * 1.7)
path = os.path.join(OUT, "bill-wechat-dark.png")
img.save(path)
print(path)
