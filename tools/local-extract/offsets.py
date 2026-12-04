"""Top bar offsets for the official 卫戍协议 themes.

[ASSUMED] These values are eyeballed from the official mode's screenshots, not measured from a
theme layout (`layout.json`). They are therefore not official theme offsets: keep them outside
the extractor's hardcoded data. Thevalues move a top bar group by rem: `center` is the top band
and `right` the ready button and the clock.
"""

THEME_OFFSETS = {
    'ac_n_iron': {'right': {'x': .3, 'y': -.2}},
    'ac_s_closur': {
        'center': {'y': -0.2},
        'right': {'x': 0.36, 'y': -0.6},
    },
}
