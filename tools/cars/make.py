"""Запуск: python3 make.py ПАПКА [имена] — собирает кузова в ПАПКА/body-<имя>.js. Нужны numpy, scipy, shapely, scikit-image, meshoptimizer"""
import sys, os
from kit import build, export
from cars import CARS
out = sys.argv[1]; os.makedirs(out, exist_ok=True)
for n in sys.argv[2:] or list(CARS): S = CARS[n](); print(n, *export(build(n, S), S, f'{out}/body-{n}.js', n), flush=True)
