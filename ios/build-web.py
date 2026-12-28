#!/usr/bin/env python3
"""Кладёт игру внутрь приложения: ios/web. Запускать после каждой правки игры: python3 ios/build-web.py"""
import re, shutil
from pathlib import Path

ios = Path(__file__).resolve().parent
game, web = ios.parent, ios / 'web'
shutil.rmtree(web, ignore_errors=True)
web.mkdir()
for f in [*game.glob('*.js'), game / 'style.css', *(ios / 'libs').iterdir()]:
    shutil.copy(f, web)

page = (game / 'index.html').read_text('utf-8')


def swap(pattern, new):
    global page
    page, n = re.subn(pattern, new, page, flags=re.S)
    assert n == 1, f'в index.html не нашлось: {pattern}'


swap(r'https://cdn\.jsdelivr\.net/[^"]*three\.min\.js', 'three.min.js')
swap(r'https://fonts\.googleapis\.com/[^"]*', 'font.css')
swap(r'<meta name="claude:search"[^>]*>\n', '')
swap(r'<claude-share.*?</claude-share>', '')
swap(r'viewport-fit=cover', 'viewport-fit=cover,maximum-scale=1,user-scalable=no')
(web / 'index.html').write_text(page, 'utf-8')
print('Готово:', web)
