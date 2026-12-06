"""German 10.5 cm leFH 18 towed howitzer.

Spoked wheels on an axle, split trail with ground spades, gun shield and
a barrel with recoil cylinder under a rotatable upper carriage.
Size ~1.0 long (X) x 0.40 wide (Y) x 0.30 high (Z). +X front, +Z up.
"""

import os
import sys
from math import pi

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403

reset_scene()
root = empty('artillery')

grey = mat('german_grey', (0.29, 0.31, 0.32))
rubber = mat('rubber', (0.06, 0.06, 0.06))
steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)

parts = []

# Spoked wheels and axle.
for side in (-1, 1):
    parts.append(cylinder('wheel', 0.13, 0.03, (0.0, side * 0.17, 0.13),
                          rubber, axis='Y'))
    parts.append(cylinder('hub', 0.03, 0.04, (0.0, side * 0.17, 0.13),
                          grey, axis='Y'))
    for i in range(8):
        parts.append(box('spoke', (0.01, 0.008, 0.22),
                         (0.0, side * 0.17, 0.13), grey,
                         rotation=(0, i * pi / 8, 0)))
parts.append(cylinder('axle', 0.015, 0.34, (0, 0, 0.13), steel, axis='Y'))

# Split trail spreading backwards and sloping down, with spades.
for side in (-1, 1):
    parts.append(box('trail', (0.55, 0.04, 0.04), (-0.28, side * 0.08, 0.08),
                     grey, rotation=(0, -0.12, -side * 0.18)))
    parts.append(box('spade', (0.02, 0.08, 0.06),
                     (-0.55, side * 0.13, 0.03), steel))

carriage = join(parts, 'carriage')
parent(carriage, root)

# Upper carriage: body box plus tilted gun shield, origin at the pivot.
shield = box('shield', (0.02, 0.36, 0.16), (0.07, 0, 0.24), grey,
             rotation=(0, -0.15, 0))
turret = join([box('turret', (0.16, 0.12, 0.06), (0.0, 0, 0.17), grey),
               shield], 'turret')
bpy.context.scene.cursor.location = (0, 0, 0.17)
bpy.ops.object.select_all(action='DESELECT')
turret.select_set(True)
bpy.context.view_layer.objects.active = turret
bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
parent(turret, root)

# Barrel with recoil cylinder; child of the turret so it can elevate.
barrel = cylinder('barrel', 0.022, 0.55, (0.22, 0, 0.21), steel, axis='X')
recoil = cylinder('recoil', 0.018, 0.30, (0.08, 0, 0.245), grey, axis='X')
barrel = join([barrel, recoil], 'barrel')
parent(barrel, turret)

check_bounds()
export_glb('artillery')