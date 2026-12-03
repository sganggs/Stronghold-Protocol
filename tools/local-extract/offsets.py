"""Top bar offsets for the official 卫戍协议 themes.

[ASSUMED] These values are eyeballed from the official mode's screenshots, not measured from a
theme layout (`layout.json`). They are therefore not official theme offsets: keep them here,
outside the extractor's hardcoded data, until the official layout can supply the numbers. The
values move a top bar group by rem: `center` is the countdown band and `right` the ready / clock
cluster. A theme missing from the table keeps the stock top bar.
"""

THEME_OFFSETS = {
    'ac_n_iron': {'right': {'x': .3, 'y': -.2}},
    'ac_s_closur': {
        'center': {'y': -0.2},
        'right': {'x': 0.36, 'y': -0.6},
    },
}
