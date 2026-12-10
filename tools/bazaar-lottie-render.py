#!/usr/bin/env python3
# Bizarre Bazaar fork: draws one Lottie animation (a Discord sticker) into an
# animated WebP. Used by tools/bazaar-discord-stickers.js; see there.
#
#   python3 tools/bazaar-lottie-render.py <in.json> <out.webp> [size] [fps] [quality]
#
# Needs the rlottie-python and Pillow packages. They need not be installed
# for the whole system: `pip install --target <dir> rlottie-python Pillow`
# and PYTHONPATH=<dir> is enough.
import sys

from PIL import Image  # noqa: F401  (Pillow saves the WebP)
from rlottie_python import LottieAnimation


def main():
    if len(sys.argv) < 3:
        sys.exit('usage: bazaar-lottie-render.py in.json out.webp [size] [fps] [quality]')
    src, out = sys.argv[1], sys.argv[2]
    size = int(sys.argv[3]) if len(sys.argv) > 3 else 180      # Haven draws stickers at most 180 px
    fps = float(sys.argv[4]) if len(sys.argv) > 4 else 30     # Discord's are 60; 30 halves the file
    quality = int(sys.argv[5]) if len(sys.argv) > 5 else 80
    anim = LottieAnimation.from_file(src)
    total = anim.lottie_animation_get_totalframe()
    step = max(1.0, anim.lottie_animation_get_framerate() / fps)
    frames, i = [], 0.0
    while int(i) < total:
        frames.append(anim.render_pillow_frame(frame_num=int(i), width=size, height=size))
        i += step
    if not frames:
        sys.exit('no frames')
    ms = int(round(1000 * step / anim.lottie_animation_get_framerate()))
    frames[0].save(out, format='WEBP', save_all=True, append_images=frames[1:], duration=ms, loop=0,
                   quality=quality, alpha_quality=quality, method=4, minimize_size=True, allow_mixed=True)


if __name__ == '__main__':
    main()
