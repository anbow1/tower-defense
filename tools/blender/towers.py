"""Allied defensive towers (mg, mortar, atGun, howitzer), levels 0-2 each."""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403
from common_tower import *  # noqa: E402,F401,F403

OLIVE = (0.22, 0.24, 0.12)


def build_mg(root, level):
    k = 1 + 0.08 * level
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    parts = emplacement(level, 0.35)
    for rot in ((0.5, 0, 0), (-0.5, 0, 0), (0, 0.5, 0)):
        leg = cylinder('tripod', 0.006, 0.16, (0.03, 0, 0.06), steel)
        leg.rotation_euler = rot
        parts.append(leg)
    turret_parts = [box('receiver', (0.10, 0.035, 0.04), (0, 0, 0.14), steel)]
    if level == 2:
        turret_parts.append(box('shield', (0.01, 0.14, 0.09),
                                (0.05, 0, 0.16), steel))
    turret = join_world(turret_parts, 'turret')
    jacket = cylinder('jacket', 0.011, 0.10 * k, (0.10, 0, 0.14),
                      steel, axis='X')
    tube = cylinder('tube', 0.006, 0.18 * k, (0.14, 0, 0.14), steel, axis='X')
    barrel = join_world([jacket, tube], 'barrel')
    finish(root, parts, turret, barrel, 0.14)


def build_mortar(root, level):
    k = 1 + 0.08 * level
    olive = mat('olive_drab', OLIVE, 0.8)
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    parts = emplacement(level, 0.35)
    parts.append(cylinder('pit', 0.30, 0.01, (0, 0, 0.005),
                          mat('rubber', (0.06, 0.06, 0.06), 0.9)))
    turret_parts = [box('baseplate', (0.10, 0.10, 0.015), (0, 0, 0.01), olive)]
    for side in (-1, 1):
        turret_parts.append(cylinder('bipod', 0.006, 0.14,
                                     (0.08, side * 0.04, 0.07), steel))
    turret = join_world(turret_parts, 'turret')
    tube = cylinder('barrel', 0.018, 0.24 * k, (0.07, 0, 0.09),
                    steel, axis='X')
    elevate(tube, -0.8, (0.07 - 0.12 * k, 0, 0.09))
    finish(root, parts, turret, tube, 0.01)


def build_atGun(root, level):
    k = 1 + 0.08 * level
    olive = mat('olive_drab', OLIVE, 0.8)
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    rubber = mat('rubber', (0.06, 0.06, 0.06), 0.9)
    parts = emplacement(level, 0.50, gap_back=True)
    for side in (-1, 1):
        parts.append(cylinder('wheel', 0.08, 0.04, (0, side * 0.16, 0.08),
                              rubber, axis='Y'))
        parts.append(box('trail', (0.40, 0.03, 0.03), (-0.22, side * 0.07, 0.05),
                         olive, rotation=(0, -0.1, -0.15 * side)))
    turret = join_world([
        box('shield', (0.015, 0.30, 0.15), (0.06, 0, 0.16), olive,
            rotation=(0, -0.2, 0)),
        box('cradle', (0.14, 0.06, 0.05), (0.02, 0, 0.11), olive),
    ], 'turret')
    tube = cylinder('tube', 0.013, 0.55 * k, (0.08 + 0.275 * k, 0, 0.12),
                    steel, axis='X')
    brake = cylinder('brake', 0.022, 0.03, (0.08 + 0.55 * k - 0.015, 0, 0.12),
                     steel, axis='X')
    barrel = join_world([tube, brake], 'barrel')
    finish(root, parts, turret, barrel, 0.08)


def build_howitzer(root, level):
    k = 1 + 0.08 * level
    olive = mat('olive_drab', OLIVE, 0.8)
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    rubber = mat('rubber', (0.06, 0.06, 0.06), 0.9)
    parts = emplacement(level, 0.60, gap_back=True)
    for side in (-1, 1):
        parts.append(cylinder('wheel', 0.12, 0.05, (0, side * 0.22, 0.12),
                              rubber, axis='Y'))
        parts.append(box('trail', (0.55, 0.04, 0.04), (-0.30, side * 0.09, 0.07),
                         olive, rotation=(0, -0.12, -0.15 * side)))
    turret = join_world([
        box('shield', (0.02, 0.40, 0.18), (0.08, 0, 0.21), olive,
            rotation=(0, -0.2, 0)),
        box('cradle', (0.20, 0.08, 0.07), (0.03, 0, 0.17), olive),
    ], 'turret')
    tube = cylinder('tube', 0.024, 0.62 * k, (0.10 + 0.31 * k, 0, 0.19),
                    steel, axis='X')
    recoil = cylinder('recoil', 0.02, 0.32, (0.08, 0, 0.23), olive, axis='X')
    barrel = join_world([tube, recoil], 'barrel')
    elevate(barrel, -0.2, (0.10, 0, 0.19))
    finish(root, parts, turret, barrel, 0.12)


BUILDERS = {'mg': build_mg, 'mortar': build_mortar, 'atGun': build_atGun,
            'howitzer': build_howitzer}

if __name__ == '__main__':
    for kind, builder in BUILDERS.items():
        for level in (0, 1, 2):
            reset_scene()
            root = empty(f'{kind}_{level}')
            builder(root, level)
            export_glb(f'{kind}_{level}')