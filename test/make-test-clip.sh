#!/bin/sh
# Makes the local clip that test mode returns (4 s, 640x360, with a tone). Run once from the project folder.
ffmpeg -hide_banner -loglevel error -y -f lavfi -i "testsrc2=size=640x360:rate=24:duration=4" -f lavfi -i "sine=frequency=440:duration=4" \
  -vf "drawtext=text='TEST - nothing bought':fontcolor=white:fontsize=36:x=(w-tw)/2:y=40:box=1:boxcolor=black@0.6" \
  -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest -movflags +faststart test/fixtures/test-clip.mp4
