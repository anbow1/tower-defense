"""German tank models: light, medium, heavy and super-heavy.

Panzer II, Panzer IV, Tiger I, Tiger II and Maus, all built by the shared
parametric builder in common_tank.py. Sizes are real meters * 0.19.
+X front, +Z up, origin on the ground at the hull center.
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common_tank import build_tank  # noqa: E402

GREY, DG = 'grey', 'dunkelgelb'

SPECS = {
    # Panzer II: light tank, small one-man turret, no brake or skirts.
    'lightTank': dict(L=0.91, W=0.42, H=0.38, color=GREY, glacis=0.10,
                      tl=0.30, tw=0.26, th=0.12, tx=0.02, tinset=0.04,
                      bl=0.20, br=0.010, brake='none', coax=False,
                      wheels=5, interleaved=False, skirts=False, camo=False),

    # Panzer IV: the workhorse, longer 75 mm gun, track skirts.
    'mediumTank': dict(L=1.12, W=0.55, H=0.51, color=GREY, glacis=0.08,
                       tl=0.40, tw=0.34, th=0.16, tx=0.0, tinset=0.05,
                       bl=0.45, br=0.014, brake='single', coax=False,
                       wheels=8, interleaved=False, skirts=True, camo=False),

    # Tiger I: wide interleaved road wheels, 88 mm with a double brake.
    'tiger': dict(L=1.20, W=0.68, H=0.57, color=DG, glacis=0.04,
                  tl=0.45, tw=0.40, th=0.17, tx=0.0, tinset=0.0,
                  bl=0.65, br=0.018, brake='double', coax=False,
                  wheels=8, interleaved=True, skirts=False, camo=False),

    # Tiger II: heavily sloped hull, long 88 mm, camo stripes.
    'kingTiger': dict(L=1.40, W=0.71, H=0.59, color=DG, glacis=0.28,
                      tl=0.55, tw=0.40, th=0.17, tx=-0.05, tinset=0.10,
                      bl=0.80, br=0.019, brake='double', coax=False,
                      wheels=9, interleaved=True, skirts=False, camo=True),

    # Maus: the largest, heavy hull skirts, camo stripes and a coaxial MG.
    'maus': dict(L=1.71, W=0.70, H=0.68, color=DG, glacis=0.20,
                 tl=0.65, tw=0.52, th=0.22, tx=-0.25, tinset=0.08,
                 bl=0.75, br=0.026, brake='single', coax=True,
                 wheels=12, interleaved=False, skirts=True, camo=True),
}

for kind in SPECS:
    build_tank(kind, SPECS[kind])