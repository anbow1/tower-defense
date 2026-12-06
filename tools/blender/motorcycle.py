"""BMW R75 motorcycle with sidecar.

Sidecar tub with a gunner and an MG 34, rider on the bike, small
spoked-look wheels and hubs. Size ~0.46 long (X) x 0.33 wide (Y)
x 0.22 high (Z) for the machine. +X front, +Z up.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403

reset_scene()
root = empty('motorcycle')

grey = mat('german_grey', (0.29, 0.31, 0.32))
rubber = mat('rubber', (0.06, 0.06, 0.06))
steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
uniform = mat('field_grey', (0.36, 0.38, 0.32))
skin = mat('skin', (0.78, 0.63, 0.48))
helmet = mat('helm_grey', (0.29, 0.31, 0.32))

parts = []

# Bike wheels with hubs.
for wx in (0.16, -0.16):
    parts.append(cylinder('wheel', 0.05, 0.025, (wx, -0.06, 0.05),
                          rubber, axis='Y'))
    parts.append(cylinder('hub', 0.025, 0.03, (wx, -0.06, 0.05),
                          grey, axis='Y'))

# Frame, fuel tank, seat, boxer engine and handlebar.
parts.append(box('frame', (0.30, 0.03, 0.03), (0, -0.06, 0.09), grey))
parts.append(box('tank', (0.10, 0.05, 0.04), (0.04, -0.06, 0.12), grey))
parts.append(box('seat', (0.06, 0.04, 0.015), (-0.04, -0.06, 0.13), rubber))
parts.append(cylinder('engine', 0.018, 0.12, (0.05, -0.06, 0.07),
                      steel, axis='Y'))
parts.append(cylinder('handlebar', 0.004, 0.09, (0.13, -0.06, 0.15),
                      steel, axis='Y'))

# Sidecar tub with wheel, and the MG 34 on its front.
parts.append(box('sidecar_tub', (0.22, 0.10, 0.07), (0.0, 0.10, 0.09),
                 grey, bevel=0.01))
parts.append(cylinder('sidecar_wheel', 0.045, 0.02, (0.0, 0.16, 0.045),
                      rubber, axis='Y'))
parts.append(cylinder('mg34', 0.004, 0.10, (0.10, 0.10, 0.15),
                      steel, axis='X'))


def add_crew(x, y, torso_z, head_z, helmet_z):
    """Torso, head and squashed helmet sphere for one crew member."""
    parts.append(box('torso', (0.04, 0.06, 0.07), (x, y, torso_z), uniform))
    parts.append(sphere('head', 0.016, (x, y, head_z), skin))
    helm = sphere('helmet', 0.021, (x, y, helmet_z), helmet)
    helm.scale = (1.0, 1.0, 0.55)


# Rider on the bike, gunner in the sidecar.
add_crew(-0.03, -0.06, 0.18, 0.235, 0.242)
add_crew(-0.03, 0.10, 0.15, 0.205, 0.212)

body = join(parts, 'body')
parent(body, root)

check_bounds()
export_glb('motorcycle')