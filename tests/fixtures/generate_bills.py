from PIL import Image, ImageDraw, ImageFont
import os
OUT = r"C:\Users\凌汪子君\Documents\deepseek-harness\default-workspace\pocket-ledger\tests\fixtures"
font_path = r"C:\Windows\Fonts\msyh.ttc"
bold_path = r"C:\Windows\Fonts\msyhbd.ttc"
title_font = ImageFont.truetype(bold_path, 46)
label_font = ImageFont.truetype(font_path, 34)
amount_font = ImageFont.truetype(bold_path, 64)

def make_white(name, lines):
    img = Image.new("RGB", (900, 760), "white")
    d = ImageDraw.Draw(img)
    y = 60
    for text, font, color in lines:
        d.text((70, y), text, font=font, fill=color)
        y += int(font.size * 1.7)
    path = os.path.join(OUT, name)
    img.save(path)
    print(path)

make_white("bill-wechat.png", [
    ("微信支付", title_font, (7, 150, 70)),
    ("支付成功", label_font, (30, 30, 30)),
    ("付款金额  ¥25.50", amount_font, (20, 20, 20)),
    ("商户：食堂", label_font, (50, 50, 50)),
    ("2026-12-26 12:30:00", label_font, (90, 90, 90)),
])
make_white("bill-alipay-income.png", [
    ("支付宝", title_font, (20, 90, 200)),
    ("收款成功", label_font, (30, 30, 30)),
    ("收款金额  ¥1,234.50", amount_font, (20, 20, 20)),
    ("付款方：张三", label_font, (50, 50, 50)),
    ("2026年12月25日", label_font, (90, 90, 90)),
])
