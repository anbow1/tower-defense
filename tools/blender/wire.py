"""Barbed wire obstacle: X-shaped wooden posts, three strand wires and a
concertina coil, spanning along Y across the path. Exported as wire.glb.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa: E402,F401,F403
from common_tower import join_world  # noqa: E402


def build_wire():
    reset_scene()
    root = empty('wire')
    wood = mat('wood', (0.42, 0.29, 0.17))
    steel = mat('steel', (0.22, 0.22, 0.23), 0.45, 0.7)
    parts = []
    # Two crossed planks per post form an X when seen from the front.
    for y in (-0.75, 0.75):
        for tilt in (0.6, -0.6):
            parts.append(box('post', (0.03, 0.03, 0.40), (0, y, 0.17), wood,
                             rotation=(tilt, 0, 0)))
    # Strand wires run along the span.
    for z in (0.10, 0.20, 0.30):
        parts.append(cylinder('strand', 0.004, 1.5, (0, 0, z), steel,
                              axis='Y'))
    # Concertina coil: rings stacked along the span.
    for i in range(14):
        y = -0.70 + i * (1.4 / 13)
        bpy.ops.mesh.primitive_torus_add(
            major_radius=0.10, minor_radius=0.005, major_segments=16,
            minor_segments=4, location=(0, y, 0.10), rotation=(1.5708, 0, 0))
        ring = bpy.context.active_object
        ring.name = 'coil'
        ring.data.materials.append(steel)
        parts.append(ring)
    parent(join_world(parts, 'wire_mesh'), root)
    # The tilted end posts reach past y = +-0.75, so allow the 1.9 tile.
    check_bounds(max_x=1.9, max_y=1.9, max_z=1.4)
    export_glb('wire')


if __name__ == '__main__':
    build_wire()