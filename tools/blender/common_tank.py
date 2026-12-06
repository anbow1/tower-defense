"""Parametric builder for the German tank models: tracks and road wheels, a
sloped hull, a turret whose origin sits on the ring, and a barrel child with
an optional muzzle brake and coaxial MG.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403

GREY = (0.29, 0.31, 0.32)
DUNKELGELB = (0.71, 0.60, 0.36)


def build_tank(kind, s):
    """Build the tank `kind` from spec `s` and export public/models/<kind>.glb."""
    L, W, H = s['L'], s['W'], s['H']
    trackH, trackW, hullH = 0.33 * H, 0.22 * W, 0.33 * H
    hullZ = trackH * 0.8 + hullH / 2
    hullTop = trackH * 0.8 + hullH
    tl, tw, th, tx = s['tl'], s['tw'], s['th'], s['tx']
    bl, br = s['bl'], s['br']

    reset_scene()
    root = empty(kind)
    paint = mat('paint_' + s['color'],
                GREY if s['color'] == 'grey' else DUNKELGELB, 0.75, 0.1)
    track = mat('track', (0.06, 0.06, 0.06), 0.9)
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    camo = mat('camo_green', (0.25, 0.30, 0.16), 0.8)

    # Tracks, road wheels, drive sprocket and idler on both sides.
    parts = []
    n = s['wheels']
    spacing = L * 0.8 / (n - 1)
    for side in (-1, 1):
        parts.append(box('track', (L * 0.95, trackW, trackH),
                         (0, side * (W / 2 - trackW / 2), trackH / 2),
                         track, bevel=0.01))
        for i in range(n):
            x_i = -L * 0.4 + i * spacing
            parts.append(cylinder('road_wheel', trackH * 0.38, 0.02,
                                  (x_i, side * (W / 2 + 0.005), trackH * 0.42),
                                  steel, axis='Y'))
            if s['interleaved'] and i < n - 1:
                parts.append(cylinder('road_wheel_inner', trackH * 0.38, 0.02,
                                      (x_i + spacing / 2,
                                       side * (W / 2 - 0.01), trackH * 0.42),
                                      steel, axis='Y'))
        for x in (-L * 0.45, L * 0.45):
            parts.append(cylinder('sprocket', trackH * 0.45, 0.03,
                                  (x, side * (W / 2 + 0.005), trackH * 0.6),
                                  steel, axis='Y'))
        if s['skirts']:
            parts.append(box('skirt', (L * 0.8, 0.008, trackH * 0.7),
                             (0, side * (W / 2 + 0.02), trackH * 0.6), paint))

    # Lower hull with a sloped glacis plate, plus camouflage stripes.
    parts.append(sloped_box('hull', L, W * 0.92, hullH, s['glacis'], 0.03,
                            (0, 0, hullZ), paint))
    if s['camo']:
        for x in (-L * 0.25, 0.0, L * 0.2):
            parts.append(box('camo', (0.05, W * 0.93, 0.004),
                             (x, 0, hullTop + 0.002), camo,
                             rotation=(0, 0, 0.5)))
    parent(join(parts, 'body'), root)
    # Turret: shell, mantlet, cupola, origin on the ring so it can rotate.
    turret_parts = [
        sloped_box('turret_shell', tl, tw, th, s['tinset'], 0.02,
                   (tx, 0, hullTop + th / 2), paint),
        box('mantlet', (0.04, tw * 0.45, th * 0.6),
            (tx + tl / 2 + 0.01, 0, hullTop + th * 0.5), paint),
        cylinder('cupola', tw * 0.12, th * 0.3,
                 (tx - tl * 0.25, tw * 0.22, hullTop + th + th * 0.15),
                 paint, axis='Z'),
    ]
    if s['camo']:
        turret_parts.append(box('camo', (0.05, tw * 1.02, th * 0.6),
                                (tx, 0, hullTop + th * 0.5), camo,
                                rotation=(0, 0, 0.5)))
    turret = join(turret_parts, 'turret')
    bpy.context.scene.cursor.location = (tx, 0, hullTop)
    bpy.ops.object.select_all(action='DESELECT')
    turret.select_set(True)
    bpy.context.view_layer.objects.active = turret
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    parent(turret, root)
    # Main gun with an optional muzzle brake and coaxial MG, child of turret.
    z = hullTop + th * 0.5
    start = tx + tl / 2 + 0.02
    barrel_parts = [cylinder('barrel', br, bl, (start + bl / 2, 0, z),
                             steel, axis='X')]
    brakes = [] if s['brake'] == 'none' else [start + bl - bl * 0.03]
    if s['brake'] == 'double':
        brakes.append(brakes[0] - bl * 0.09)
    for x in brakes:
        barrel_parts.append(cylinder('brake', br * 1.9, bl * 0.06,
                                     (x, 0, z), steel, axis='X'))
    if s['coax']:
        barrel_parts.append(cylinder('coax', br * 0.45, bl * 0.5,
                                     (start + bl * 0.25, tw * 0.18, z),
                                     steel, axis='X'))
    barrel = barrel_parts[0]
    if len(barrel_parts) > 1:
        barrel = join(barrel_parts, 'barrel')
    parent(barrel, turret)

    check_bounds(max_x=1.95)
    export_glb(kind)