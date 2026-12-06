"""German Sd.Kfz. 251 halftrack.

Open-topped troop compartment, front engine hood, tracked rear with
road wheels, small gun shield with an MG barrel on the compartment front.
Size ~1.1 long (X) x 0.44 wide (Y) x 0.37 high (Z). +X front, +Z up.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403

reset_scene()
root = empty('halftrack')

grey = mat('german_grey', (0.29, 0.31, 0.32))
rubber = mat('rubber', (0.06, 0.06, 0.06))
steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)

parts = []

# Lower hull with sloped front and rear armor plates.
parts.append(sloped_box('lower_hull', 0.95, 0.36, 0.14, 0.15, 0.05,
                        (-0.05, 0.0, 0.15), grey))

# Engine hood at the front, sloped top.
parts.append(sloped_box('engine_hood', 0.30, 0.26, 0.10, 0.12, 0.0,
                        (0.40, 0.0, 0.20), grey))

# Open-topped troop compartment: four thin walls, 0.55 x 0.36 footprint.
for wx in (-0.425, 0.125):
    parts.append(box('comp_wall', (0.015, 0.36, 0.09), (wx, 0.0, 0.26), grey))
for side in (-1, 1):
    parts.append(box('comp_wall', (0.55, 0.015, 0.09),
                     (-0.15, side * 0.18, 0.26), grey))

# Front wheels.
for side in (-1, 1):
    parts.append(cylinder('front_wheel', 0.065, 0.04,
                          (0.40, side * 0.17, 0.065), rubber, axis='Y'))

# Tracks, each with 6 road wheels on its outer face.
for side in (-1, 1):
    parts.append(box('track', (0.62, 0.06, 0.10),
                     (-0.18, side * 0.17, 0.06), rubber))
    for i in range(6):
        parts.append(cylinder('road_wheel', 0.045, 0.02,
                              (-0.43 + i * 0.10, side * 0.21, 0.045),
                              steel, axis='Y'))

hull = join(parts, 'hull')
parent(hull, root)

# Gun shield on the compartment front; the MG barrel is its child.
turret = box('turret', (0.01, 0.12, 0.07), (0.12, 0.0, 0.33), grey)
parent(turret, root)
barrel = cylinder('barrel', 0.006, 0.14, (0.18, 0.0, 0.335), steel, axis='X')
parent(barrel, turret)

check_bounds()
export_glb('halftrack')