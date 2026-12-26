"""Rebuilds every icon file of the app from the shapes below: python docs/logo/build.py
Writes toucan.svg, toucan-mono.svg and the Android vectors. The two PNGs come from toucan.svg, rendered at 192 and 512."""
import pathlib

HERE = pathlib.Path(__file__).parent
RES = HERE.parent.parent / 'android/app/src/main/res/drawable'
BG = '#FFD035'

def circle(x, y, r):
    return f'M{x-r} {y}A{r} {r} 0 1 1 {x+r} {y}A{r} {r} 0 1 1 {x-r} {y}Z'

BAMBOO = ('M79 128H95A7 7 0 0 1 102 135V164A7 7 0 0 1 95 171H79A7 7 0 0 1 72 164V135A7 7 0 0 1 79 128Z'
          'M79 177H95A7 7 0 0 1 102 184V213A7 7 0 0 1 95 220H79A7 7 0 0 1 72 213V184A7 7 0 0 1 79 177Z')
BEAK = 'M150 56C112 40 60 52 43 98C39 108 46 114 56 110C86 99 116 104 142 106C160 106 172 92 170 76C168 66 160 60 150 56Z'
COLOR = [
    ('#17151F', 'M132 54C180 42 212 68 212 108C212 154 178 168 164 214C161 222 149 222 146 214C134 182 124 158 130 122Z'),
    ('#FFFFFF', 'M138 98C136 124 152 138 168 128C186 116 184 80 164 70Z'),
    ('#F4502A', BEAK),
    ('#17151F', 'M43 98C49 81 60 69 73 61C80 74 79 92 72 105.5C66 107 61 108.5 56 110C46 114 39 108 43 98Z'),
    ('#19B5C9', circle(170, 82, 14)),
    ('#17151F', circle(170, 82, 7)),
    ('#0D7D5A', BAMBOO),
]
# One colour: the beak and the body are parted by a gap, and the eye is a hole.
MONO = [('#000000', BEAK + BAMBOO +
         'M153 47C190 47 212 74 212 108C212 154 178 168 164 214C161 222 149 222 146 214C134 182 124 158 130 122L131 115H142'
         'C166 115 182 97 179 75C177 62 168 53 153 47Z' + circle(194, 88, 8))]

def place(size, scale):  # the drawing's own centre is (127, 134)
    return scale, round(size / 2 - 127 * scale, 3), round(size / 2 - 134 * scale, 3)

def svg(name, paths, bg):
    s, x, y = place(256, .94)
    body = ''.join(f'<path fill="{c}" fill-rule="evenodd" d="{d}"/>\n' for c, d in paths)
    rect = f'<rect width="256" height="256" fill="{bg}"/>\n' if bg else ''
    (HERE / name).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">\n<title>Kanibar</title>\n{rect}'
                             f'<g transform="translate({x} {y}) scale({s})">\n{body}</g>\n</svg>\n', encoding='utf-8', newline='\n')

def vector(name, paths, size, scale, note, fill=None):
    s, x, y = place(size, scale)
    body = ''.join(f'        <path android:fillColor="{fill or c}" android:fillType="evenOdd" android:pathData="{d}" />\n' for c, d in paths)
    (RES / name).write_text(f'''<?xml version="1.0" encoding="utf-8"?>
<!-- {note} Made by docs/logo/build.py. -->
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="{size}dp" android:height="{size}dp" android:viewportWidth="{size}" android:viewportHeight="{size}">
    <group android:scaleX="{s}" android:scaleY="{s}" android:translateX="{x}" android:translateY="{y}">
{body}    </group>
</vector>
''', encoding='utf-8', newline='\n')

svg('toucan.svg', COLOR, BG)
svg('toucan-mono.svg', MONO, None)
fit = round(.94 * 72 / 256, 4)  # the launcher shows the middle 72 of 108
vector('ic_launcher_foreground.xml', COLOR, 108, fit, 'The toucan that is the letter ק.')
vector('ic_launcher_monochrome.xml', MONO, 108, fit, 'The toucan in one colour, for themed icons.')
vector('ic_notification.xml', MONO, 24, .122, 'The toucan in one colour, as notifications want.', '#FFFFFF')
