"""Infantry: a 3-soldier German infantry squad in a wedge formation.

Height per soldier ~0.35 units (= ~1.84 m real at 0.19 units per meter).
Front soldier at x=+0.25, two behind at x=-0.15, y=+-0.25.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403

FIELD_GREY = (0.36, 0.38, 0.32)
HELM_GREY = (0.29, 0.31, 0.32)
SKIN = (0.78, 0.63, 0.48)
WOOD = (0.42, 0.29, 0.17)
STEEL = (0.22, 0.22, 0.23)
BLACK = (0.04, 0.04, 0.04)
BELT = (0.10, 0.08, 0.06)


def soldier(x, y):
    """Build one soldier around the origin, join it, place and parent it."""
    field = mat('field_grey', FIELD_GREY)
    helm = mat('helm_grey', HELM_GREY)
    skin = mat('skin', SKIN)
    wood = mat('rifle_wood', WOOD)
    steel = mat('rifle_steel', STEEL, roughness=0.45, metallic=0.7)
    black = mat('boot_black', BLACK)
    belt = mat('belt_dark', BELT)

    parts = []
    for side in (-1, 1):
        parts.append(box('boot', (0.06, 0.036, 0.035),
                         (0.008, side * 0.028, 0.0175), black))
        parts.append(box('leg', (0.036, 0.032, 0.13),
                         (0.0, side * 0.028, 0.10), field))
    parts.append(box('torso', (0.075, 0.115, 0.12), (0.0, 0.0, 0.225), field))
    parts.append(box('belt', (0.079, 0.119, 0.014), (0.0, 0.0, 0.172), belt))
    for side in (-1, 1):
        parts.append(box('arm', (0.03, 0.03, 0.11),
                         (0.02, side * 0.075, 0.215), field,
                         rotation=(0.0, 0.45, 0.0)))
    parts.append(sphere('head', 0.028, (0.004, 0.0, 0.315), skin))

    # M35 Stahlhelm: flattened dome plus a slightly wider flat rim.
    dome = sphere('helm_dome', 0.037, (0.0, 0.0, 0.322), helm)
    dome.scale = (1.05, 1.0, 0.55)
    parts.append(dome)
    parts.append(cylinder('helm_rim', 0.045, 0.007, (0.0, 0.0, 0.313), helm))

    # Rifle held diagonally in front: wood stock + thin steel barrel.
    stock = box('stock', (0.105, 0.02, 0.03), (-0.015, 0.0, 0.0), wood)
    barrel = cylinder('barrel', 0.0045, 0.10, (0.075, 0.0, 0.008),
                      steel, axis='X')
    rifle = join([stock, barrel], 'rifle')
    rifle.rotation_euler = (0.15, -0.7, 0.25)
    rifle.location = (0.055, -0.01, 0.21)
    parts.append(rifle)

    obj = join(parts, 'soldier')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    obj.location = (x, y, 0.0)
    parent(obj, ROOT)
    return obj


reset_scene()
ROOT = empty('infantry')

soldier(0.25, 0.0)     # front of the wedge
soldier(-0.15, 0.25)   # rear left
soldier(-0.15, -0.25)  # rear right

check_bounds()
export_glb('infantry')