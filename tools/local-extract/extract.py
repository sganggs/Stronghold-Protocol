#!/usr/bin/env python3
"""Extract autochess art from a locally installed Arknights client (optional, host-side).

The official CN client ships Unity AssetBundles compressed with a custom LZ4 variant ("LZ4AK");
aklz4.py registers a decoder for it. This script pulls the art the web sources lack:
  - map_autochess / map_autochesssand textures (the real board tile atlas)
  - every Sprite of the three autochess UI bundles (HUD frames, badges, banners, icons)
  - the shop's 91 item (equip) icons of [uc]autochesscommon (arts/shopitemicon/trap_*), padded to each sprite's m_Rect
    (160×160: the tight art at m_RD.textureRectOffset on a transparent canvas) → item/. The shop card's equip node is a
    93×93 Image with m_PreserveAspect 0 that draws the sprite rect, so the trimmed file would be stretched (+18 %
    horizontally on a 137×157 icon); the padded file is what that node draws (render/shop stage, UV 0..1)
  - the 6 in-match emoticon themes of 盟约 (activity_table autoChessData.enabledEmoticonThemeIdList; only the
    *_battle sprites, keyed by display_meta_table picId: emoticon/<dir>/<picId>.png, see data/emotes.json)
  - the autochess guidebook pages and battle projectile sprites
  (the emotes and the guidebook pages are on the public mirror too: tools/fetch-assets.mjs downloads them, and the
  client uses these local copies first — GitHub issue #42)
  - the enemy battle Spine models no community dump carries (ENEMY_SPINES: 灼热源石虫 / 炽焰源石虫), from the enemy art
    bundles (refs/arts/enm_art_*.ab) → spine/enemy/<enemyId>/<stem>.skel|.atlas + page PNGs with the [alpha] texture
    merged in (straight RGBA, no `pma`: the atlas gets `size:` like the fetched ones); the client draws them instead of
    the web alias once this manifest lists them (data/assets.json enemies[id].spineLocal, docs/ASSETS.md
    "Enemy aliases")
  - the token (summon) battle Spine models no community dump carries (TOKEN_SPINES: most 自选 summons, 凯瑟琳's
    爬行号·防护单元, 凛御银灰's 风雪之眼), from the battle token prefabs (pkgrps/btl_pfb_tokens_*.ab: the skeleton
    the prefab's Front / only Spine renderer draws) → spine/token/<tokenId>/<stem>.skel|.atlas + merged page PNGs, the
    same format; drawn instead of the avatar diamond once this manifest lists them (data/assets.json
    tokens[id].spineLocal)
  - for the official 3D board (DESIGN §15): the map theme's Material parameters (map/<theme>/materials.json; shader
    names resolved through the shaders/*.ab bundles), the background / device meshes as Wavefront OBJ
    (mesh/<bundle>/<mesh>.obj; UnityPy's exporter, X mirrored into a right-handed frame) and their GameObject
    placement (mesh/<bundle>/prefab.json); of the 卫戍协议 device bundle (arts/maps/common/trap/trap_110.ab) only the
    射击台 (trap_1106_achplat) and 阻隔工事 (trap_1105_accrate): mesh, texture, material → mesh/trap_110, which the
    board draws in place of the 射击台's slab and of the crate's box (GitHub #663)
  - the standard gate / objective effects of every battle map (arts/effects/[pack]map.ab → map/fx: the [opt]start_box /
    [opt]end_box / [opt]start_fly meshes, their merged additive textures, materials and prefab), the blower's texture
    (arts/maps/common/res.ab → map/common: TX_wind_device of the s_wind_device mesh) and the shared water / noise
    textures (arts/maps/effect.ab → map/water) used for deep-sea / mire / smog tiles
  - derived PBR maps for three.js (DERIVED): Unity stores the theme's normal map as two channels (BC5: RG = XY, B = 0;
    DXT5nm in an older bundle: AG = XY, R = 1) and metallic/gloss with the smoothness in A; the board renderer needs
    an RGB normal map (Z rebuilt) and a roughness map in G (1 − smoothness; metalness B = 0), written next to the
    source as <name>_rgb.png / _rough.png
  - WebP copies of the board textures every player downloads with the 3D board (WEBP) and of the 19 guidebook pages
    (GUIDE_WEBP_*), written next to their PNGs; the manifest lists the copy
  - the official battlefield scenes (scenes.py SCENES: one prebuilt scene per 卫戍协议 battlefield) → scene/<stageId>/
    scene.json + scene.bin + lightmap pages and scene/tex/ (the materials' albedo textures). The scene bundles ship
    only while the season runs: they are read from the client when it has them, else from --scenes <dir> (default
    .cache/official-scenes/*, filled by tools/local-extract/fetch_scenes.py)
  - optional PC PRTS cursor → ui/cursor (--only ui/cursor); not required on mobile
  - 规程's ten battlefields (regulation_scenes.REGULATION_IDS). Their art is three piece prefabs, not the logic
    scene bundle; the same --only scene / --scenes <dir> run writes scene/<stageId>/ with the rows layouts.mjs
    borrows. Each stage's materials come from regulation_scenes.STAGE_DEPS (sand, Syracuse metro, icewild or
    ltny2). Those groups are not in expected_local_groups, so a client without them keeps the metal board
  - the official battle effects (特效) of the mode's operators, enemies and tokens (fx.py, DESIGN §33)
    → fx/index.json, fx/textures.json, fx/prefabs/*.json, fx/tex/**.webp (or .png), fx/mesh/*.json, listed in their own
    data/local-fx.json (next to --manifest; data/local-assets.json has no fx group);
    only with an explicit --only fx (a plain run leaves them out): the Phase 1a sample by default, --fx-set used for
    every effect the units reference, --fx-keys <k1,k2> for named prefabs, --fx-units <id1,id2> to crawl named units
    again into the current set (their records replace the earlier ones; only the prefabs the set lacks are exported);
    textures are WebP quality 90 by default, --fx-texture-format png selects lossless PNG
  - the three pinned official font faces the canvas shop's texts ask for (fonts.py FONT_SPECS)
    → public/assets/local/fonts/ + manifest groups.fonts. Optional like the cursor: a plain run still attempts them,
    but a missing install directory / face or a pinned-bytes mismatch only logs a skip, and --only font runs that
    job alone. The bytes are never packaged
  - the three official 卫戍协议 in-match UI themes (autochess_themes.py: ac_n_initial 卫戍协议终端, ac_n_iron 乌萨斯齐心团,
    ac_s_closur 「全能的」可露希尔) → themes/<id>/theme.json (spTheme 1), layout.json, sprites/*.webp, voice/*.mp3.
    Opt-in like fx: --only theme or --only theme/<id>, read from --themes <backup or AB root>. Not in
    expected_local_groups. The packaging flow installs them into the local extraction
    (--out public/assets/local --manifest data/local-assets.json); a scratch --out / --manifest is for review only
  - the shop/card documents of the recovered 0.4.0 producer (autochess_themes.py's shopdocs=True path,
    tools/local-extract/SHOPDOCS.md): --only shopdocs (all three themes) or --only shopdocs/<id> writes
    prefabs.json, card.json and shop.json under the same themes/<id> groups, read from --themes. The documents are
    the base producer's output: the mask fields are written with the base document (card_prefab.py's PNode /
    autochess_themes.py), and only the pathId / particle fields come from the separate enrichment steps, which only
    warn when they fail, so a produced card.json / shop.json may lack them and is not claimed to be byte-identical
    to any earlier product file. The packaging flow installs them into the local extraction
    (--out public/assets/local --manifest data/local-assets.json); a scratch root is for review only, and a plain
    extract never runs it. Not in expected_local_groups
  - 规程·序列Ⅰ's opening (season_entry.py): the season screen's entry (activity/[uc]act3autochess.ab prefab
    panel_act3autochess_on_entry, clips autochess_entry_season_on and autochess_season_on_entry_loop) without the
    screen's own controls → ui/season/act3autochess/entry/prefabs.json + sprites/*.webp, which the title screen plays
    before a 规程 start (public/js/ui/regulationFilm.js)
  - official outfits (时装), the summons (召唤物) their outfits dress, and the operator picture gallery (skins.py; ported
    from PR #776 by @xcdoge, DESIGN §37.331): opt-in like fx and theme, never in a plain run and never listed in
    data/local-assets.json. --only skins[/<charId>] → skins/local-skins/ (and local-skins-2 … past one plugin's
    ceilings): cosmetic plugin source folders (plugin.json, skins.json with chars[<charId>].skins[<skinId>] and
    tokens[<tokenId>].skins[<owner skinId>] from the official skin_table.json, --skin-table; avatar, portrait, 立绘 and
    the Front / Back battle models of every alternative outfit, picture-only when its battleSkin keeps the operator's
    own model, and the summon outfits its tokenSkinMap maps: the model of the summon's own pack
    (skinpack/<tokenId>.ab), its 180×180 avatar, and no voice — a summon says nothing), packed with
    `node tools/plugin.mjs pack`; the operators and summons of the installation's data/assets.json unless named.
    --only library[/opillust|opportrait|opavatar] → library/<kind>/ + library/index.json: every 立绘, 半身像 and 头像 of
    the client, each kind deduplicated on its own. --limit N samples N outfits (N pictures per kind), and the summons of
    those N outfits only. Both write under --out when given, else under out/local-extract/ (git ignores it; the server
    does not serve it, unlike public/assets/). Copy the part folders into plugins/ to use them; official art stays on
    this machine

Usage:
  python3 -m venv .venv && .venv/bin/pip install -r tools/local-extract/requirements.txt
  .venv/bin/python tools/local-extract/extract.py [--game <install dir or AB root>] [--out public/assets/local] [--only <subdir prefix>]
  python3 tools/local-extract/extract.py --print-jobs     (the job table as JSON, including expectedGroups; needs no dependencies)
  python3 tools/local-extract/extract.py --webp           (only the WebP copies of the board textures and the guide
                                                          pages, from the PNGs already extracted — e.g. the local art
                                                          copied from a release bundle; needs Pillow)
  .venv/bin/python tools/local-extract/extract.py --only scene [--scenes <dir of in-season bundles>]
  .venv/bin/python tools/local-extract/extract.py --only fx [--fx-set sample|used] [--fx-keys k1,k2] [--fx-jobs N]
                                                        [--fx-add-only | --fx-units id1,id2] [--fx-texture-format webp|png]
  .venv/bin/python tools/local-extract/extract.py --only plugin-art [--plugin-root <installation>]
  .venv/bin/python tools/local-extract/extract.py --only theme [--themes <backup or AB root>] [--only theme/<id>]
                                                        --out public/assets/local --manifest data/local-assets.json
  .venv/bin/python tools/local-extract/extract.py --only shopdocs [--only shopdocs/<id>] [--themes <backup or AB root>]
                                                       --out public/assets/local --manifest data/local-assets.json
  .venv/bin/python tools/local-extract/extract.py --only skins [--only skins/<charId>] [--skin-table <skin_table.json>]
                                                       [--limit N] [--out <dir>] (writes <out>/skins/local-skins*;
                                                       <out> is out/local-extract without --out)
  .venv/bin/python tools/local-extract/extract.py --only library [--only library/<kind>] [--limit N] [--out <dir>]

Writes <out>/**.png|.webp|.skel|.atlas and data/local-assets.json (manifest of what was extracted). With --only, only
the jobs whose output subdir one of the prefixes names run (`enemy` selects `spine/enemy` as `spine/enemy` does), and
their groups replace those of the existing manifest; every other group is kept as is (previous_groups). A full run
also attempts the optional groups.fonts (like ui/cursor, its absence is not a failed extraction) and an earlier
fonts group survives either way.
Everything is (c) Hypergryph; for private, non-commercial fan use only.
"""
import argparse
import json
import os
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import scenes  # noqa: E402  (the battlefield scene table and exporter; imports UnityPy only when it runs)
import regulation_scenes  # noqa: E402  (规程 piece prefabs → the same scene/ group; no UnityPy at import)
import fx  # noqa: E402  (the official battle effects, DESIGN §33; imports UnityPy only when it runs)
import operators  # noqa: E402 (installed plugin operators' optional official art, §34.28)
import cursor  # optional Windows-client PRTS hand
import versions  # noqa: E402 (the official-version roster's missing presentation art)
import autochess_themes  # noqa: E402 (official in-match UI themes; UnityPy only when a theme run executes)
import fonts  # noqa: E402 (local-only Font bytes -> public/assets/local/fonts; ignored by git)
import season_entry  # noqa: E402 (规程's opening for the title screen; UnityPy only when it runs)
import skins  # noqa: E402 (official outfits and the picture gallery, opt-in; UnityPy only when they run)
import bundle_paths  # noqa: E402 (plain and .<6 hex>.ab bundle names)
from bundles import client_bundles  # noqa: E402 (Windows hot updates over the packaged client)

ROOT = Path(__file__).resolve().parents[2]
HOME = Path.home()
# The same list tools/setup.mjs reads (client-candidates.json). Do not keep a second copy here.
SPEC = json.loads((Path(__file__).resolve().parent / 'client-candidates.json').read_text('utf-8'))


def _abs(raw):
    return Path(os.path.abspath(os.path.expanduser(str(raw))))


def _is_ab_root(p):
    return (p / 'ui' / 'autochess').exists() or (p / 'arts' / 'maps' / 'map_autochess').exists()


def _ends_with_ab_tail(p):
    norm = str(p).replace('\\', '/').rstrip('/')
    return norm.endswith('/'.join(SPEC['abTail']))


def _has_install_marker(p):
    return (p / 'Arknights.exe').exists() or (p / 'Arknights_Data').exists()


def _named_install(directory):
    for game in SPEC['gameFolders']:
        child = directory / game
        if _has_install_marker(child):
            return child
    return None


def _find_install_root(start):
    """[ASSUMED] One level of children, then at most 8 ancestors. See tools/setup.mjs findInstallRoot."""
    if _has_install_marker(start):
        return start
    named = _named_install(start)
    if named is not None:
        return named
    try:
        children = list(start.iterdir()) if start.is_dir() else []
    except OSError:
        children = []
    for child in children:
        if child.name in SPEC['gameFolders']:
            continue
        if _has_install_marker(child):
            return child
    cur = start
    for _ in range(8):
        parent = cur.parent
        if parent == cur:
            break
        cur = parent
        if _has_install_marker(cur):
            return cur
    return None


def _playcover_bundles(directory):
    text = str(directory)
    sep = os.sep
    playcover = (sep + 'com.hypergryph.arknights' + sep) in text or text.endswith(sep + 'com.hypergryph.arknights')
    for rel in SPEC['playcoverBundleRels']:
        bundles = directory.joinpath(*rel)
        if _is_ab_root(bundles):
            return bundles
        if playcover and bundles.exists():
            return bundles
    return None


def resolve_game_dir(raw):
    """AB root for --game. Install directory, AB root, or PlayCover container. None if it is not a client."""
    if not raw:
        return None
    abs_path = _abs(raw)
    if not abs_path.exists():
        return None
    if _is_ab_root(abs_path) or _ends_with_ab_tail(abs_path):
        return abs_path
    bundles = _playcover_bundles(abs_path)
    if bundles is not None:
        return bundles
    install = _find_install_root(abs_path)
    if install is None:
        return None
    return install.joinpath(*SPEC['abTail'])


def windows_candidate_suffixes():
    out = []
    for base in SPEC['windowsBases']:
        for game in SPEC['gameFolders']:
            out.append('/'.join(list(base) + [game] + list(SPEC['abTail'])))
    return out


def build_candidates(home=None, win=None):
    home = Path(home) if home else HOME
    if win is None:
        win = os.name == 'nt'
    out = []
    seen = set()

    def add(p):
        key = str(p)
        if key not in seen:
            seen.add(key)
            out.append(Path(p))

    bottle = SPEC['defaultCrossoverBottle']
    bottles_root = home.joinpath(*SPEC['crossoverBottles'])
    names = []
    if bottles_root.is_dir():
        try:
            names = sorted((p.name for p in bottles_root.iterdir() if p.is_dir()), key=lambda n: (n != bottle, n))
        except OSError:
            names = []
    if bottle not in names:
        names.insert(0, bottle)
    ab = SPEC['abTail']
    for n in names:
        for pf in SPEC['crossoverProgramFiles']:
            for game in SPEC['gameFolders']:
                add(bottles_root / n / 'drive_c' / pf / Path(*SPEC['crossoverGameTail']) / game / Path(*ab))
    add(home.joinpath(*SPEC['playcoverTail']))
    if not win:
        for prefix in SPEC['winePrefixes']:
            for game in SPEC['gameFolders']:
                add(home / prefix / 'drive_c' / 'Program Files' / Path(*SPEC['crossoverGameTail']) / game / Path(*ab))
    for drive in SPEC['windowsDrives']:
        for base in SPEC['windowsBases']:
            for game in SPEC['gameFolders']:
                add(Path(drive + ':/').joinpath(*(list(base) + [game] + list(ab))))
    return out


def locate_client(explicit=None):
    """Resolved --game path, else the first candidate that holds the mode, else the first that exists."""
    if explicit:
        return resolve_game_dir(explicit)
    for p in CANDIDATES:
        if _is_ab_root(p):
            return p
    for p in CANDIDATES:
        if p.exists():
            return p
    return None


CANDIDATES = build_candidates()

# In-match emote themes (display_meta_table emoticonData, scene AUTOCHESS_BATTLE), in the order of
# activity_table autoChessData.enabledEmoticonThemeIdList: (themeId, output dir under emoticon/). The dirs are the
# ones of shared/constants.js EMOTE_THEMES / data/emotes.json. Only the *_battle sprites are exported: the bundles also
# hold room / pick pics of other modes (and the autochess room pics are not in the local client at all).
EMOTE_THEMES = [
    ('emoticon_autochess_basic', 'basic'),
    ('emoticon_originium_slug', 'slug'),
    ('emoticon_autochess_basic_2', 'basic_2'),
    ('emoticon_foolsday_doctor', 'fooldoctor'),
    ('emoticon_foolsday_amiya', 'foolamiya'),
    ('emoticon_foolsday_wisdel', 'foolwisdel'),
]
BATTLE_EMOTE = r'^pic_.+_battle$'

# Meshes of the official board scene (DESIGN §15): (bundle, output name under mesh/).
MESH_BUNDLES = [
    ('arts/maps/map_autochess/bkg_mesh.ab', 'map_autochess_bkg'),
    ('arts/maps/common/meshes/s_background_common.ab', 's_background_common'),
    ('arts/maps/common/meshes/s_common_box_01.ab', 's_common_box_01'),
    ('arts/maps/common/meshes/s_wind_device.ab', 's_wind_device'),
]

# (bundle path relative to the AB root, output subdir, which object types to export[, name regex to keep])
JOBS = [
    ('arts/maps/map_autochess/res.ab', 'map/autochess', {'Texture2D', 'Material'}),
    ('arts/maps/map_autochesssand/res.ab', 'map/autochesssand', {'Texture2D', 'Material'}),
    ('ui/autochess/[uc]autochesscommon.ab', 'ui/common', {'Sprite'}),
    # the 91 shop item (equip) icons of the same bundle: the card's 93×93 Image draws the sprite rect with UV 0..1,
    # so export each padded to its m_Rect (padded_sprite); the trimmed file would be stretched across that quad
    ('ui/autochess/[uc]autochesscommon.ab', 'item', {'Sprite'}, r'^trap_', {'padRect': True}),
    ('ui/autochess/[uc]autochessbattle.ab', 'ui/battle', {'Sprite', 'TextAsset'}),
    ('ui/autochess/[uc]autochessouter.ab', 'ui/outer', {'Sprite'}),
    # 规程·序列Ⅰ's season art for the lobby's 规程 look (act3autochess): the red season ground and the skyline in front of
    # it, the season emblem (plain and scan-lined), its wordmark texts, the key-art banner and the entry backgrounds
    ('activity/[uc]act3autochess.ab', 'ui/season/act3autochess', {'Sprite'},
     r'^(bkg_season_on|bg_front_season_on|bg_season_on|entry_bg_on|entry_bkg_0[12]|group_season_background'
     r'|entry_anim_season_logo(_2)?|entry_anim_season_logo_text(_2)?|common_title)$'),
    *[(f'ui/emoticon/theme/[uc]{theme}.ab', f'emoticon/{sub}', {'Sprite'}, BATTLE_EMOTE) for theme, sub in EMOTE_THEMES],
    ('arts/guidebookpages/[pack]autochess.ab', 'guide', {'Sprite', 'Texture2D'}),
    ('battle/prefabs/[uc]projectiles.ab', 'projectiles', {'Sprite', 'Texture2D'}),
    # official module (uniequip) type icons, keyed by lower-case type name (e.g. 'mar-x')
    ('spritepack/ui_equip_type_hub_h2_0.ab', 'module', {'Sprite'}),
    *[(rel, f'mesh/{sub}', {'Mesh', 'GameObject', 'Material', 'Texture2D'}) for rel, sub in MESH_BUNDLES],
    # the official 射击台 model (GitHub round 40: 战场#03's raised tiles by the blue gate were our flat grey slab): the
    # bundle holds every 卫戍协议 device model; keep 射击台 and 阻隔工事 (trap_1105_accrate, #663)
    ('arts/maps/common/trap/trap_110.ab', 'mesh/trap_110', {'Mesh', 'GameObject', 'Material', 'Texture2D'},
     r'^((MT|TX)_)?(trap_1106_achplat|trap_1105_accrate)$'),
    ('arts/effects/[pack]map.ab', 'map/fx', {'Mesh', 'GameObject', 'Material', 'Texture2D'}),
    ('arts/maps/common/res.ab', 'map/common', {'Material', 'Texture2D'}, r'^(TX|MT)_wind_device$'),
    ('arts/maps/effect.ab', 'map/water', {'Texture2D'}, r'water_normal|Caustics|WaterNoise|noise_clouds|Water_Foam|SmoothWaves'),
]

# Local enemy battle Spine models: six earlier-season enemies, plus two no community dump carries
# (isHarryh/Ark-Models lists them with an empty assetList, so
# tools/fetch-assets.mjs aliases them to another enemy's skeleton — the web model): every enemy of data/enemies.json whose
# official battle prefab draws a skeleton of its own that is missing upstream (audited against the client's prefabs, user
# feedback after 0.1.0 report D3: 灼热源石虫 / 炽焰源石虫 — the ELEMENT faction's slugs — were drawn as the plain 源石虫).
# Read from the enemy art bundles: Assets/Torappu/Arts/Enemies/Spines/<…>/<id>_SkeletonData.asset → its skeleton
# TextAsset, the atlas TextAsset of its atlas asset and every page texture of the atlas materials (_MainTex, with its
# _AlphaTex merged in as A). Output: spine/enemy/<id>/ (manifest group spine/enemy/<id>); the client draws the model
# when the group lists every file of data/assets.json enemies[id].spineLocal (whose metadata
# tools/assets/local-enemy-spines.json keeps: `node tools/fetch-assets.mjs --local-spines` after a game update).
ENEMY_SPINES = ['enemy_1201_sfzhi', 'enemy_1249_lysdb', 'enemy_1254_lypa', 'enemy_1275_dwlock',
                'enemy_1305_mhslim', 'enemy_1305_mhslim_2', 'enemy_1373_ltnhor_2', 'enemy_1376_ltndru']
ENEMY_ART = 'refs/arts/enm_art_*.ab'
ENEMY_SPINE_SUB = 'spine/enemy'

# Token (summon) battle Spine models that no community dump carries: fexli/ArknightsResource has most of the 自选
# summons (data/backups.json `tokens`) only as skin variants or not at all, so tools/fetch-assets.mjs reports "missing
# skel" for them and the client drew the avatar diamond. Every token of data/tokens.json and data/backups.json whose
# battle prefab draws a Spine model and that has no web model (audited 2026-10-06 against both local installs). Read from
# the battle token packs (dyn/battle/prefabs/[uc]tokens/<id>.prefab): the SkeletonDataAsset of the prefab's Spine
# renderer — of a directional token (FaceSwitcher with Front / Back / Down renderers, each its own skeleton under the
# same name) the Front one, the model the fetched tokens use too (plan.mjs: Spine/ or Front/) — with its skeleton,
# atlas and page textures as in ENEMY_SPINES. The Windows build carries every one (pkgrps/btl_pfb_tokens_0/4/5.ab; the
# iOS build lacks btl_pfb_tokens_0, and its pages are ASTC rather than BC7). Output: spine/token/<id>/ (manifest group
# spine/token/<id>); the client draws the model when the group lists every file of data/assets.json
# tokens[id].spineLocal (metadata in tools/assets/local-token-spines.json, `node tools/fetch-assets.mjs --local-spines`).
# Not here: the tokens whose prefab draws nothing (an EmptyAnimator in place of the Spine renderer, displayType HIDDEN
# or an effect only, and no avatar in either install's asset index) — 乌尔比安's 从不混淆的方向, 圣聆初雪's frozen
# protection point, 酒神's 迷狂牢笼, 贝洛内's 牵绊, 予愿安洁莉娜's “一会儿见！” (token_10039 / 10058 / 10055 / 10065 / 10071).
TOKEN_SPINES = [
    'token_10002_kalts_mon3tr', 'token_10003_cgbird_bird', 'token_10005_mgllan_drone1', 'token_10005_mgllan_drone2',
    'token_10005_mgllan_drone3', 'token_10007_phatom_twin', 'token_10008_cqbw_box', 'token_10009_weedy_cannon',
    'token_10020_ling_soul1', 'token_10020_ling_soul2', 'token_10020_ling_soul3', 'token_10024_ebnhlz_rcube',
    'token_10025_doroth_recttp', 'token_10026_bgsnow_subbow', 'token_10027_ironmn_pile1', 'token_10027_ironmn_pile2',
    'token_10027_ironmn_pile3', 'token_10029_slent2_protrb', 'token_10031_swire2_gdtrap', 'token_10032_jesca2_jckshd', 'token_10034_ray_sndbst',
    'token_10035_wisdel_wward', 'token_10041_cathy_catsld', 'token_10043_necras_skeltn', 'token_10050_monstr_prosts',
    'token_10051_radian_tower1', 'token_10052_radian_tower2', 'token_10053_radian_tower3', 'token_10054_phatm2_encdool',
    'token_10057_svash2_eagle1', 'token_10057_svash2_eagle2', 'token_10057_svash2_eagle3', 'token_10059_nasti_nstdef',
    'token_10060_nasti_nstchr', 'token_10061_nasti_nstbld', 'token_10064_wang_stone1', 'token_10066_closur_ourbase',
    'token_10068_kalts2_mtship', 'token_10069_mcnist_mcgraf', 'token_10070_aphris_pc',
]
TOKEN_PACKS = 'pkgrps/btl_pfb_tokens_*.ab'
TOKEN_SPINE_SUB = 'spine/token'

# card.json and shop.json come from autochess_themes.export_themes(shopdocs=True), through card_prefab.py /
# shop_prefab.py and the two enrichment steps (SHOPDOCS.md). It is not a JOBS entry (those copy bundle objects);
# --only shopdocs calls that producer directly. Shopdocs is an --only prefix only; its output groups are themes/<id>.
SHOPDOCS_SUB = 'shopdocs'
SHOPDOC_FILES = ('prefabs.json', 'card.json', 'shop.json')

# Derived three.js maps: (output subdir, source texture, kind, output name). 'normal_rg' rebuilds Z of a two-channel
# (BC5 or DXT5nm) normal map into an RGB tangent-space map; 'rough_from_gloss' turns Unity's metallic/gloss map
# (smoothness in A) into a roughness (G) / metalness (B) map. Written after the job that exported the source texture.
DERIVED = [
    ('map/autochess', 'TX_autochessi_N', 'normal_rg', 'TX_autochessi_N_rgb'),
    ('map/autochess', 'TX_autochessi_M', 'rough_from_gloss', 'TX_autochessi_M_rough'),
]

# The board textures every player downloads when a match shows the 3D board (public/js/render/board3d/load.js
# PACK_IMAGES; D / common_D / BG also feed the 2D board art, render/boardArt.js): (output subdir, name, mode). A WebP
# copy is written next to the PNG and the manifest lists the copy instead (≈ 6.7 MB → 2.0 MB per cold start); the PNG
# stays for tools/crop-board-atlas.mjs and setup's check. 'lossy' = colour maps at quality 95 with the alpha lossless
# and the RGB under transparent texels kept (`exact`: the board material is opaque and samples it); 'lossless' =
# normal and data maps, whose channels hold independent values that lossy WebP's chroma subsampling would mix (a
# normal map ends up tens of degrees off). A Pillow without WebP support keeps the PNG.
WEBP = [
    ('map/autochess', 'TX_autochessi_D', 'lossy'),
    ('map/autochess', 'TX_autochessi_BG', 'lossy'),
    ('map/autochess', 'TX_autochessi_common_D', 'lossy'),
    ('map/autochess', 'TX_autochessi_N_rgb', 'lossless'),
    ('map/autochess', 'TX_autochessi_M_rough', 'lossless'),
    ('map/autochess', 'TX_autochessi_E', 'lossless'),
    ('map/autochess', 'TX_autochessi_common_E', 'lossless'),
    ('map/common', 'TX_wind_device', 'lossy'),
    ('map/fx', '[opt]merged_textures', 'lossless'),
    ('map/water', '[ucp]TX_water_normal', 'lossless'),
    ('map/water', 'TX_Caustics256', 'lossy'),
    ('map/water', 'T_noise_clouds_01', 'lossless'),
    ('mesh/trap_110', 'TX_trap_1106_achplat', 'lossy'),
    ('mesh/trap_110', 'TX_trap_1105_accrate', 'lossy'),
]
WEBP_OPTIONS = {
    'lossy': {'quality': 95, 'method': 6, 'alpha_quality': 100, 'exact': True},
    'lossless': {'lossless': True, 'quality': 100, 'method': 6, 'exact': True},
}

# The 19 玩法说明 pages (output subdir guide: 1024², opaque) get a WebP copy too — every page PNG of the group, each a
# 1.2–1.5 MB download whenever a player opens the guide (public/js/ui/guide.js shows the local page first and preloads
# the next one). Lossy quality 90, the maintainer's choice of 2026-10-12 after a side-by-side comparison at 2× (DESIGN
# §31.1, docs/history/0.2.6.md): 25.6 MB of PNG → 4.2 MB on the CN client's pages (lossless would be 17.4 MB);
# `extract.py --webp` rewrites the copies when GUIDE_WEBP_MODE changes. Method 4: method 6 spends about 8 s
# a page for 0.4 % less.
GUIDE_WEBP_SUB = 'guide'
GUIDE_WEBP_MODE = 'lossy'
GUIDE_WEBP_OPTIONS = {
    'lossless': {'lossless': True, 'quality': 100, 'method': 4, 'exact': True},
    'lossy': {'quality': 90, 'method': 4, 'alpha_quality': 100},
}

# Shader bundles loaded beside every job that exports Materials, only so that the materials' shader references
# (external CABs) resolve to a name in materials.json (e.g. Torappu/Scene/StandardDirectional); nothing is exported
# from them.
SHADER_DEPS = 'shaders/*.ab'
# the root shader bundle ([uc]shaders.ab) holds the Torappu particle shaders of the map effects (map/fx)
SHADER_DEPS_ROOT = '[uc]shaders.ab'

SAFE = re.compile(r'[^A-Za-z0-9_.\-\[\]]+')


def safe_name(name):
    name = SAFE.sub('_', name).strip('._') or 'unnamed'
    return name[:120]


def job_parts(job):
    """(rel, sub, kinds, keep, opts) of a JOBS entry; keep is a compiled name filter or None, opts its export flags:
    `padRect` writes a Sprite padded to its m_Rect instead of to its trimmed pixels (padded_sprite)."""
    rel, sub, kinds = job[:3]
    keep = re.compile(job[3]) if len(job) > 3 and job[3] else None
    opts = job[4] if len(job) > 4 and job[4] else {}
    return rel, sub, kinds, keep, opts


def only_prefix(prefix):
    """Only the two documented Spine categories and the font group have short aliases."""
    prefix = prefix.rstrip('/')
    head, sep, rest = prefix.partition('/')
    if head == 'font':
        return 'fonts' + sep + rest
    return {'enemy': 'spine/enemy', 'token': 'spine/token'}.get(prefix, prefix)


def names_sub(only, sub):
    """A prefix names this output directory or one of its parents."""
    return any(sub == only_prefix(p) or sub.startswith(only_prefix(p) + '/') for p in only)


def wants_sub(only, sub):
    """Include parent jobs when selecting an individual model below them."""
    return not only or names_sub(only, sub) or any(only_prefix(p).startswith(sub + '/') for p in only)


def font_faces(only):
    """The pinned face names `--only` asks for: `font/<face>` and `fonts/<face>` (the alias normalised).

    Empty when the prefix names the job alone (`--only font`, `--only fonts`), which selects every pinned face.
    An unknown face name is the caller's error, not a reason to silently extract all of them.
    """
    faces = []
    for raw in only:
        prefix = only_prefix(str(raw).strip())
        if not prefix.startswith(fonts.SUB + '/'):
            continue
        name = prefix[len(fonts.SUB) + 1:].split('/')[0]
        if name and name not in faces:
            faces.append(name)
    return faces


def unknown_font_faces(faces):
    """The requested face names that are not in `fonts.FONT_SPECS` (sorted; empty when all are pinned)."""
    pinned = {spec['name'] for spec in fonts.FONT_SPECS}
    return sorted(name for name in faces if name not in pinned)


def select_jobs(only):
    """Select explicit directories and the two documented Spine aliases."""
    return [j for j in JOBS if wants_sub(only, j[1])]


def enemy_spine_id(container, wanted):
    """The enemy id of an enemy SkeletonData container path (Assets/Torappu/Arts/Enemies/Spines/<dir>[/<n>]/<id>_
    SkeletonData.asset) when it is one of `wanted`, else None."""
    m = re.search(r'/Enemies/Spines/(?:[^/]+/)+([^/]+)_SkeletonData\.asset$', container or '', re.I)
    return m.group(1) if m and m.group(1) in wanted else None


def token_prefab_id(container, wanted):
    """The token id of a battle token prefab container path (dyn/battle/prefabs/[uc]tokens/<id>.prefab) when it is one
    of `wanted`, else None (a skin's prefab lives under battle/prefabs/skins/character/…)."""
    m = re.search(r'(?:^|/)battle/prefabs/(?:\[uc\])?tokens/([^/]+)\.prefab$', container or '', re.I)
    return m.group(1) if m and m.group(1) in wanted else None


def spine_ids(only, sub, ids):
    """The ids of a Spine model list (ENEMY_SPINES / TOKEN_SPINES, written to `<sub>/<id>`) that run under --only: all of
    them with no prefix, `sub` or the short form of it (`enemy` / `token`) or a parent of it; else those whose output dir
    is a prefix or below one."""
    if not wants_sub(only, sub):
        return []
    if not only or names_sub(only, sub):
        return list(ids)
    return [i for i in ids if any(f'{sub}/{i}' == p.rstrip('/') or f'{sub}/{i}'.startswith(p.rstrip('/') + '/')
                                  for p in only)]


def prefab_spine_nodes(root, objects):
    """The Spine renderers of a prefab, depth first: [(GameObject name, active, skeletonDataAsset PPtr)] for every
    MonoBehaviour holding a `skeletonDataAsset` (Spine's SkeletonAnimation). `root` is the root GameObject's type tree,
    `objects` the bundle's {path id: object}; references into other bundles are skipped."""
    out = []

    def local(pptr):
        return objects.get(pptr.get('m_PathID')) if pptr and not pptr.get('m_FileID') else None

    def walk(go, active, depth):
        tr, refs = None, []
        for c in go.get('m_Component') or []:
            o = local(c.get('component'))
            if o is None:
                continue
            try:
                if o.type.name == 'Transform':
                    tr = o.read_typetree()
                elif o.type.name == 'MonoBehaviour':
                    sda = o.read_typetree().get('skeletonDataAsset')
                    if sda and sda.get('m_PathID'):
                        refs.append(sda)
            except Exception:  # a script without a readable type tree is no Spine renderer we could use
                continue
        active = active and bool(go.get('m_IsActive', 1))
        out.extend((go.get('m_Name') or '', active, ref) for ref in refs)
        if tr is None or depth >= 12:
            return
        for ch in tr.get('m_Children') or []:
            t = local(ch)
            g = local(t.read_typetree().get('m_GameObject')) if t is not None else None
            if g is not None:
                walk(g.read_typetree(), active, depth + 1)

    walk(root, True, 0)
    return out


def pick_spine_node(nodes):
    """The renderer the remake draws among prefab_spine_nodes: of a directional token (a FaceSwitcher with Front / Back /
    Down renderers) the Front one, else one named Spine, else the first — active renderers first; None when empty."""
    live = [n for n in nodes if n[1]] or list(nodes)
    for want in ('Front', 'Spine'):
        hit = next((n for n in live if n[0] == want), None)
        if hit:
            return hit
    return live[0] if live else None


def _num(v, nd=6):
    """JSON-safe rounded float (NaN / inf → 0)."""
    try:
        f = float(v)
    except (TypeError, ValueError):
        return 0
    return round(f, nd) + 0.0 if f == f and abs(f) != float('inf') else 0  # + 0.0: no '-0.0'


def vec(v, keys='xyz'):
    """[x, y, z(, w)] of a UnityPy vector / quaternion (missing components → 0)."""
    return [_num(getattr(v, k, 0)) for k in keys]


def _pptr_name(pptr):
    """Name of the object a PPtr points to, or None (null pointer or an unloaded external bundle)."""
    try:
        if not getattr(pptr, 'm_PathID', 0):
            return None
        return getattr(pptr.read(), 'm_Name', None) or None
    except Exception:  # external dependency not loaded, unsupported type, …
        return None


def material_info(mat):
    """JSON summary of a Material: shader, keywords, textures (by name, with tiling), floats and colours."""
    shader = None
    try:
        sh = mat.m_Shader.read()
        shader = getattr(getattr(sh, 'm_ParsedForm', None), 'm_Name', None) or getattr(sh, 'm_Name', None)
    except Exception:
        shader = None
    props = getattr(mat, 'm_SavedProperties', None)
    textures, floats, colors = {}, {}, {}
    for k, env in (getattr(props, 'm_TexEnvs', None) or []):
        name = _pptr_name(env.m_Texture)
        if name:
            textures[k] = {'texture': name, 'scale': vec(env.m_Scale, 'xy'), 'offset': vec(env.m_Offset, 'xy')}
    for k, v in (getattr(props, 'm_Floats', None) or []):
        floats[k] = _num(v)
    for k, c in (getattr(props, 'm_Colors', None) or []):
        colors[k] = vec(c, 'rgba')
    kw = getattr(mat, 'm_ValidKeywords', None) or getattr(mat, 'm_ShaderKeywords', None) or []
    if isinstance(kw, str):
        kw = kw.split()
    return {'shader': shader, 'keywords': sorted(kw), 'textures': dict(sorted(textures.items())),
            'floats': dict(sorted(floats.items())), 'colors': dict(sorted(colors.items()))}


def prefab_node(go, mesh_keys=None):
    """JSON summary of a GameObject: local transform (Unity space), parent, mesh and material names. `mesh_keys`
    ({mesh path id: manifest key}) names the exported OBJ when two meshes of a bundle share a name."""
    node = {'name': getattr(go, 'm_Name', '') or '', 'parent': None, 'pos': [0, 0, 0], 'rot': [0, 0, 0, 1],
            'scale': [1, 1, 1], 'mesh': None, 'materials': []}
    for c in getattr(go, 'm_Component', None) or []:
        pptr = getattr(c, 'component', c)
        try:
            comp = pptr.read()
        except Exception:
            continue
        kind = type(comp).__name__
        if kind in ('Transform', 'RectTransform'):
            node['pos'] = vec(comp.m_LocalPosition)
            node['rot'] = vec(comp.m_LocalRotation, 'xyzw')
            node['scale'] = vec(comp.m_LocalScale)
            try:
                father = comp.m_Father.read() if getattr(comp.m_Father, 'm_PathID', 0) else None
                node['parent'] = father.m_GameObject.read().m_Name if father else None
            except Exception:
                node['parent'] = None
        elif kind == 'MeshFilter':
            node['mesh'] = _pptr_name(comp.m_Mesh)
            pid = getattr(comp.m_Mesh, 'm_PathID', 0)
            if mesh_keys and pid in mesh_keys and not getattr(comp.m_Mesh, 'm_FileID', 0):
                node['mesh'] = mesh_keys[pid]
        elif kind in ('MeshRenderer', 'SkinnedMeshRenderer'):
            node['materials'] = [_pptr_name(m) for m in getattr(comp, 'm_Materials', None) or []]
    return node


def dep_bundles(ab_root, kinds):
    """Bundles to load next to a job so its references resolve: the shader bundles when it exports Materials."""
    if 'Material' not in kinds:
        return []
    root = Path(ab_root)
    extra = bundle_paths.resolve(root, SHADER_DEPS_ROOT)
    shaders = bundle_paths.glob_bundles(root, SHADER_DEPS)
    return shaders + ([extra] if extra is not None else [])


_NORMAL_Z = None


def _normal_z_table():
    """Z byte of a unit normal for every (x byte, y byte) pair: 128 + 127·sqrt(max(0, 1 − x² − y²))."""
    global _NORMAL_Z
    if _NORMAL_Z is None:
        t = bytearray(65536)
        for xb in range(256):
            x = xb / 127.5 - 1.0
            for yb in range(256):
                y = yb / 127.5 - 1.0
                z = max(0.0, 1.0 - x * x - y * y) ** 0.5
                t[(xb << 8) | yb] = min(255, int(round(127.5 + 127.5 * z)))
        _NORMAL_Z = bytes(t)
    return _NORMAL_Z


def derive_normal_rg(img):
    """RGB tangent-space normal map from Unity's two-channel one: Z rebuilt per pixel. X and Y are read the way Unity's
    shaders unpack them (UnityCG.cginc UnpackNormalmapRGorAG: x = R · A, y = G), which covers both layouts a client
    build holds: BC5 (R = X, G = Y, B unused, no alpha → A = 1) and DXT5nm (R = 1, G = Y, A = X — the map_autochess
    bundle before the client update of 2026-10)."""
    from PIL import Image, ImageChops
    r, g, _, a = img.convert('RGBA').split()
    x = ImageChops.multiply(r, a)  # exact when either factor is 255
    table = _normal_z_table()
    z = bytes(table[(xb << 8) | yb] for xb, yb in zip(x.tobytes(), g.tobytes()))
    return Image.merge('RGB', (x, g, Image.frombytes('L', img.size, z)))


def derive_rough_from_gloss(img):
    """three.js roughness / metalness map (G = 1 − smoothness from Unity's A, B = metalness 0, R = 1) from a
    Unity metallic/gloss map."""
    from PIL import Image
    rgba = img.convert('RGBA')
    rough = rgba.getchannel('A').point(lambda v: 255 - v)
    return Image.merge('RGB', (Image.new('L', rgba.size, 255), rough, Image.new('L', rgba.size, 0)))


DERIVERS = {'normal_rg': derive_normal_rg, 'rough_from_gloss': derive_rough_from_gloss}


def run_derived(out_root, sub, manifest, log):
    """Write the DERIVED maps of output subdir `sub` (from its exported PNGs) and record them in the manifest."""
    from PIL import Image
    n = 0
    for dsub, src, kind, name in DERIVED:
        if dsub != sub:
            continue
        path = Path(out_root) / sub / f'{src}.png'
        if not path.exists():
            log(f'  derived {name}: source {src} missing')
            continue
        try:
            img = DERIVERS[kind](Image.open(path))
            img.save(Path(out_root) / sub / f'{name}.png')
        except Exception as e:  # a broken source only drops the derived map (the renderer falls back)
            log(f'  warn derived {name}: {e}')
            continue
        manifest.setdefault(sub, {})[name] = {'path': f'/assets/local/{sub}/{name}.png', 'w': img.width, 'h': img.height,
                                              'kind': 'Derived', 'from': src, 'derive': kind}
        n += 1
    return n


def webp_targets(sub, manifest):
    """(name, mode, Pillow options) of every WebP copy output subdir `sub` gets: its WEBP rows and, for the guide, each
    page of the group (an image entry: its path ends in .png, or in .webp after an earlier run)."""
    out = [(name, mode, WEBP_OPTIONS[mode]) for wsub, name, mode in WEBP if wsub == sub]
    if sub == GUIDE_WEBP_SUB:
        out += [(name, GUIDE_WEBP_MODE, GUIDE_WEBP_OPTIONS[GUIDE_WEBP_MODE])
                for name, entry in sorted(manifest.get(sub, {}).items())
                if isinstance(entry, dict) and str(entry.get('path', '')).endswith(('.png', '.webp'))]
    return out


def run_webp(out_root, sub, manifest, log):
    """Write the WebP copies of output subdir `sub` from its PNGs and point their manifest entries at them."""
    n = 0
    for name, mode, options in webp_targets(sub, manifest):
        entry = manifest.get(sub, {}).get(name)
        png = Path(out_root) / sub / f'{name}.png'
        if not entry or not png.exists():
            continue
        dst = png.with_name(f'{name}.webp')
        try:
            from PIL import Image
            with Image.open(png) as img:
                img.save(dst, 'WEBP', **options)
        except Exception as e:  # no WebP support in this Pillow, or a broken PNG: the entry keeps the PNG
            log(f'  warn webp {name}: {e}')
            continue
        entry.update(path=f'/assets/local/{sub}/{dst.name}', webp=mode)
        n += 1
    return n


def webp_only(out_root, manifest_path, log):
    """--webp: the WEBP copies of an existing extraction (e.g. the local art copied from a release bundle)."""
    try:
        doc = json.loads(Path(manifest_path).read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        print(f'No readable manifest at {manifest_path} ({e}). Extract the local art first.', file=sys.stderr)
        return 2
    groups = doc.get('groups') if isinstance(doc, dict) else None
    if not isinstance(groups, dict):
        print(f'{manifest_path} has no groups. Extract the local art first.', file=sys.stderr)
        return 2
    n = sum(run_webp(out_root, sub, groups, log) for sub in dict.fromkeys([*(s for s, _, _ in WEBP), GUIDE_WEBP_SUB]))
    Path(manifest_path).write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    log(f'done: {n} WebP copies, manifest {manifest_path}')
    return 0 if n else 1


def ran_groups(old_groups, new_groups, fx_ran=False):
    """The groups a run replaces: the ones it wrote, and after an fx run the fx / fx/* groups an earlier fx run left in
    the manifest (the fx files have their own list, data/local-fx.json, since 0.3.0's Phase 1b — DESIGN §33.1)."""
    ran = set(new_groups)
    if fx_ran:
        ran |= {g for g in (old_groups or {}) if g == fx.FX_SUB or g.startswith(fx.FX_SUB + '/')}
    return ran


def previous_groups(old_groups, only):
    """Groups of the previous manifest a run keeps before the merge.

    After --only every earlier group is kept (only the ones that re-ran are replaced). A full run writes the expected
    groups, so it keeps the groups it does not write: the partial char packs merged below (`char/`, `spine/char/`),
    the optional `fonts` group this run may not have written, and `cursor.SUB` (the optional Windows-client cursor
    job). merge_manifest then drops only the subdirectories that re-ran.
    """
    if only:
        return old_groups
    return {g: v for g, v in old_groups.items() if g in ('fonts', cursor.SUB) or g.startswith(('char/', 'spine/char/'))}


def merge_manifest(old_groups, new_groups, ran_subs):
    """Groups of the previous manifest minus the subdirs that were re-extracted, plus the new ones (sorted keys)."""
    out = {g: v for g, v in (old_groups or {}).items() if g not in ran_subs}
    out.update(new_groups)
    return {g: dict(sorted(out[g].items())) for g in sorted(out)}


def padded_sprite(obj, image, log=None):
    """`image` (the sprite's trimmed pixels) on a transparent canvas of the sprite's m_Rect, with the tight art pasted at
    m_RD.textureRectOffset. Unity draws a sprite into its rect (m_Rect is the quad, the texture region is the trimmed
    part), so a file trimmed to its opaque pixels loses that padding: the shop item icons are 160×160 rects whose ink is
    e.g. 137×157, and the card's 93×93 equip node would stretch them. None when the sprite has no usable rect, when it is
    already at rect size (nothing to pad), or when the trim does not fit the rect (a shifted or cropped file is wrong —
    never write one silently).
    m_RD.textureRectOffset is measured from the rect's bottom-left (Unity) while PIL pastes from the top-left, so the
    row is `top = height - oy - image.height`."""
    from PIL import Image
    log = log or (lambda *_args, **_kwargs: None)
    tree = obj.read_typetree()
    rect = tree.get('m_Rect') or {}
    width = int(round(rect.get('width') or 0))
    height = int(round(rect.get('height') or 0))
    if width <= 0 or height <= 0:
        log(f'  warn sprite #{obj.path_id}: no usable m_Rect')
        return None
    if image.size == (width, height):  # UnityPy already returned the padded rect: pasting again would shift the art
        return image
    offset = (tree.get('m_RD') or {}).get('textureRectOffset') or {}
    ox = int(round(offset.get('x') or 0))
    oy = int(round(offset.get('y') or 0))
    top = height - oy - image.height
    if ox < 0 or top < 0 or ox + image.width > width or top + image.height > height:
        log(f'  warn sprite #{obj.path_id}: rect {width}x{height} cannot hold the {image.width}x{image.height} art '
            f'at ({ox}, {top})')
        return None
    canvas = Image.new('RGBA', (width, height), (0, 0, 0, 0))
    canvas.paste(image, (ox, top), image if image.mode == 'RGBA' else None)
    return canvas


def export_bundle(ab_root, job, out_root, manifest, log):
    import aklz4  # noqa: F401  (registers the LZ4AK decoder)
    import UnityPy
    rel, sub, kinds, keep, opts = job_parts(job)
    src = bundle_paths.resolve(ab_root, rel)
    if src is None:
        log(f'skip (missing) {rel}')
        return 0
    try:
        env = UnityPy.load(str(src))
    except Exception as e:  # corrupt or unsupported bundle: report and continue
        log(f'FAIL load {rel}: {e}')
        return 0
    objects = list(env.objects)  # the job's own objects, listed before any dependency joins the environment
    for dep in dep_bundles(ab_root, kinds):
        try:
            env.load_file(str(dep))
        except Exception as e:  # a missing shader only leaves that material's shader name null
            log(f'  warn dependency {dep.name}: {e}')
    out_dir = out_root / sub
    out_dir.mkdir(parents=True, exist_ok=True)
    seen, n = set(), 0
    materials, prefab, gos, mesh_keys = {}, [], [], {}
    for obj in objects:
        t = obj.type.name
        if t not in kinds:
            continue
        try:
            data = obj.read()
            raw_name = getattr(data, 'm_Name', '') or ''
            if keep is not None and not keep.search(raw_name):
                continue
            name = safe_name(raw_name or f'obj_{obj.path_id}')
            if t in ('Sprite', 'Texture2D'):
                img = data.image
                if img is None or img.width < 2 or img.height < 2:
                    continue
                if t == 'Sprite' and opts.get('padRect'):
                    img = padded_sprite(obj, img, log)
                    if img is None:  # no usable rect / the trim does not fit it: a trimmed file is wrong here, skip
                        continue
                fname = name + '.png'
                if fname in seen:  # same name twice: a Sprite (true aspect) beats its padded Texture2D
                    if t == 'Texture2D' or manifest.get(sub, {}).get(name, {}).get('kind') == 'Sprite':
                        continue
                img.save(out_dir / fname)
                seen.add(fname)
                manifest.setdefault(sub, {})[name] = {
                    'path': f'/assets/local/{sub}/{fname}', 'w': img.width, 'h': img.height, 'kind': t}
                n += 1
            elif t == 'TextAsset':
                raw = data.m_Script
                blob = raw.encode('utf-8', 'surrogateescape') if isinstance(raw, str) else bytes(raw)
                if name.endswith('.atlas') or name.endswith('.skel'):
                    fname = name
                elif blob[:1] in (b'\n', b'') or b'size:' in blob[:200]:
                    fname = name + '.atlas'
                else:
                    fname = name + '.skel'
                (out_dir / fname).write_bytes(blob)
                manifest.setdefault(sub, {})[fname] = {'path': f'/assets/local/{sub}/{fname}', 'kind': t}
                n += 1
            elif t == 'Mesh':
                text = data.export()
                if not text or 'v ' not in text:
                    continue
                fname = name + '.obj'
                if fname in seen:
                    name, fname = f'{name}_{obj.path_id}', f'{name}_{obj.path_id}.obj'
                (out_dir / fname).write_text(text, encoding='utf-8')
                seen.add(fname)
                verts = sum(1 for line in text.splitlines() if line.startswith('v '))
                manifest.setdefault(sub, {})[name] = {'path': f'/assets/local/{sub}/{fname}', 'kind': 'Mesh', 'verts': verts}
                mesh_keys[obj.path_id] = name
                n += 1
            elif t == 'Material':
                materials[raw_name or name] = material_info(data)
            elif t == 'GameObject':
                gos.append(data)  # summarised after every mesh got its manifest key
        except Exception as e:
            log(f'  warn {rel} #{obj.path_id}: {e}')
    for go in gos:
        try:
            prefab.append(prefab_node(go, mesh_keys))
        except Exception as e:
            log(f'  warn {rel} GameObject: {e}')
    for key, fname, payload in (('materials', 'materials.json', materials), ('prefab', 'prefab.json', prefab)):
        if not payload:
            continue
        if isinstance(payload, list):
            payload = sorted(payload, key=lambda nd: (nd['parent'] or '', nd['name']))
        else:
            payload = dict(sorted(payload.items()))
        (out_dir / fname).write_text(json.dumps(payload, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        manifest.setdefault(sub, {})[key] = {'path': f'/assets/local/{sub}/{fname}', 'kind': key.capitalize(), 'count': len(payload)}
        n += 1
    n += run_derived(out_root, sub, manifest, log)
    log(f'{rel}: {n} files -> {sub}')
    k = run_webp(out_root, sub, manifest, log)
    if k:
        log(f'  {k} WebP copies -> {sub}')
    return n


def _text_bytes(text_asset):
    raw = text_asset.m_Script
    return raw.encode('utf-8', 'surrogateescape') if isinstance(raw, str) else bytes(raw)


def merge_alpha(rgb, alpha):
    """Straight RGBA page: the main texture's RGB unchanged, A from its [alpha] texture (the split pages:
    _UseAlphaTex 1), else the main texture's own alpha (the newer RGBA pages: _UseAlphaTex 0). The client's Spine pages
    are straight: the local-client skin pages (char_249_mlyss_ambienceSynesthesia_6: 16.3% of the semi-transparent
    pixels have max(RGB) > A, which premultiplied data cannot) and the two enemy pages (119/116 of ~10.7k); the
    downloaded pages are straight too. The extractor writes them as they are and the atlas carries no `pma`: PIXI
    premultiplies once on upload. A page that really were premultiplied would need RGB / (A / 255) here when A > 0
    (unpremultiply; RGB × A is the straight-to-premultiplied direction), or `pma: true` in the atlas — the old
    extractor's `min(RGB, A)` clamp did neither, which darkened the semi-transparent art."""
    from PIL import Image
    r, g, b = rgb.convert('RGB').split()
    if alpha is not None:
        a = alpha.convert('L').resize(rgb.size)
    elif rgb.mode in ('RGBA', 'LA', 'PA') or 'transparency' in rgb.info:
        a = rgb.convert('RGBA').getchannel('A')
    else:
        a = Image.new('L', rgb.size, 255)
    return Image.merge('RGBA', (r, g, b, a))


def _is_page_line(lines, i):
    """Whether line i of a Spine atlas starts a page: a page name is an unindented line without ':' that comes first
    or after a blank line (a region name follows its page's or the previous region's fields)."""
    line = lines[i]
    return bool(line.strip()) and ':' not in line and not line[:1].isspace() and (i == 0 or not lines[i - 1].strip())


def atlas_pages(text):
    """The page names (image files) of a Spine atlas text, in order."""
    lines = text.replace('\r\n', '\n').replace('\r', '\n').lstrip('\ufeff').split('\n')
    return [lines[i].strip() for i in range(len(lines)) if _is_page_line(lines, i)]


def rename_atlas_pages(text, rename):
    """Spine atlas text with every page name replaced by rename(page name); everything else is kept."""
    lines = text.replace('\r\n', '\n').replace('\r', '\n').lstrip('\ufeff').split('\n')
    return '\n'.join(rename(lines[i].strip()) if _is_page_line(lines, i) else lines[i] for i in range(len(lines)))


def normalize_atlas(text, sizes):
    """Spine atlas text with every page header carrying its real `size: w,h` (`sizes`: page name → (w, h)) and no
    `pma`: merge_alpha writes straight pages, and a literal `pma: true` would stop pixi-spine from premultiplying them.
    Page fields are the unindented `key: value` lines right after a page name (a line after a blank line, or the first
    line); everything else is kept."""
    lines = text.replace('\r\n', '\n').replace('\r', '\n').lstrip('\ufeff').split('\n')
    out, i, n = [], 0, len(lines)
    while i < n:
        line = lines[i]
        if not _is_page_line(lines, i):
            out.append(line)
            i += 1
            continue
        name = line.strip()
        fields, j = [], i + 1
        while j < n and lines[j].strip() and not lines[j][:1].isspace() and ':' in lines[j]:
            fields.append(lines[j])
            j += 1
        fields = [f for f in fields if f.split(':', 1)[0].strip() != 'pma']
        keys = [f.split(':', 1)[0].strip() for f in fields]
        size = sizes.get(name)
        if size:
            sz = f'size: {size[0]},{size[1]}'
            if 'size' in keys:
                fields[keys.index('size')] = sz
            else:
                fields.insert(0, sz)
        out.append(line)
        out.extend(fields)
        i = j
    return '\n'.join(out)


def write_spine(objects, sda, sub, name, out_root, manifest, log, rename=None):
    """Write one Spine model of a SkeletonDataAsset type tree — its skeleton TextAsset, its atlas TextAsset(s) (straight
    pages, no `pma`: normalize_atlas) and the page textures of the atlas materials (_MainTex with its _AlphaTex merged
    in: merge_alpha) — to <out_root>/<sub>/ as <stem>.skel, <stem>.atlas (one stem: pixi-spine finds the atlas by the
    skeleton's name) and <page>.png, and list them in the manifest group `sub`. Returns the file count; 0 when a part is
    missing or the textures do not match the atlas pages (nothing is written then). `name` labels the log lines and
    names a skeleton without a name.

    `rename` (optional) names the files instead of safe_name: rename('skel', skeleton name) is the stem of the .skel
    and the .atlas, rename('page', page name) the stem of a page image (the same name must give the same stem), and the
    atlas's page lines are rewritten to those files — the outfits of skins.py, whose official names carry `#`, which a
    plugin file name may not (docs/PLUGINS.md §5), and whose Front / Back models share one name."""
    get = lambda pptr: objects.get(pptr['m_PathID']) if pptr and not pptr.get('m_FileID') else None  # noqa: E731
    skel = get(sda.get('skeletonJSON'))
    if skel is None:
        log(f'  warn {name}: skeleton TextAsset not in this bundle')
        return 0
    ta = skel.read()
    if rename is None:
        raw_name = safe_name(getattr(ta, 'm_Name', '') or name)
        # str.removesuffix is 3.9; the default spine path still has to run on 3.8.
        stem = raw_name[:-5] if raw_name.endswith('.skel') else raw_name
    else:
        raw = str(getattr(ta, 'm_Name', '') or name)
        stem = rename('skel', raw[:-5] if raw.endswith('.skel') else raw)
    texts, pages = [], {}
    for aref in sda.get('atlasAssets') or []:
        aa = get(aref)
        if aa is None:
            continue
        at = aa.read_typetree()
        af = get(at.get('atlasFile'))
        if af is not None:
            texts.append(_text_bytes(af.read()).decode('utf-8', 'replace'))
        for mref in at.get('materials') or []:
            mo = get(mref)
            if mo is None:
                continue
            props = mo.read_typetree()['m_SavedProperties']
            texs = dict(props['m_TexEnvs'])
            main, alpha = get(texs.get('_MainTex', {}).get('m_Texture')), get(texs.get('_AlphaTex', {}).get('m_Texture'))
            if main is None:
                continue
            mt = main.read()
            page = safe_name(mt.m_Name) if rename is None else rename('page', mt.m_Name)
            pages[page + '.png'] = merge_alpha(mt.image, alpha.read().image if alpha is not None else None)
    if not texts or not pages:
        log(f'  warn {name}: atlas or page textures missing')
        return 0
    atlas = texts[0] if len(texts) == 1 else '\n\n'.join(t.strip('\n') for t in texts) + '\n'
    if rename is not None:
        atlas = rename_atlas_pages(atlas, lambda page: rename('page', page[:-4] if page.lower().endswith('.png') else page) + '.png')
    names = atlas_pages(atlas)
    if set(names) != set(pages):
        if len(names) != 1 or len(pages) != 1:
            log(f'  warn {name}: atlas pages {names} do not match the textures {sorted(pages)}')
            return 0
        pages = {names[0]: next(iter(pages.values()))}  # one page under another name: saved as the atlas names it
    files = {f'{stem}.skel': _text_bytes(ta),
             f'{stem}.atlas': normalize_atlas(atlas, {p: img.size for p, img in pages.items()}).encode('utf-8')}
    out_dir = Path(out_root) / sub
    out_dir.mkdir(parents=True, exist_ok=True)
    for fname, blob in files.items():
        (out_dir / fname).write_bytes(blob)
        manifest.setdefault(sub, {})[fname] = {'path': f'/assets/local/{sub}/{fname}', 'kind': 'TextAsset'}
    for fname, img in pages.items():
        img.save(out_dir / fname)
        manifest.setdefault(sub, {})[fname] = {'path': f'/assets/local/{sub}/{fname}', 'w': img.width, 'h': img.height,
                                               'kind': 'Texture2D'}
    return len(files) + len(pages)


def fx_selected(only):
    """Whether the fx run (fx.py) runs: only when an --only prefix names fx (or a path under it) — a plain run, with no
    prefix, leaves the effects out (minutes of work and ~100 MB for the full set)."""
    return any(p.rstrip('/') == fx.FX_SUB or p.startswith(fx.FX_SUB + '/') for p in only)


def scene_ids(only):
    """The stage ids of scenes.SCENES that run under --only (all with no prefix, `scene` or a parent of it)."""
    return spine_ids(only, scenes.SCENE_SUB, [sid for sid, _deps in scenes.SCENES])


def regulation_ids(only):
    """规程 stages selected like scene_ids, from regulation_scenes.REGULATION_IDS rather than scenes.SCENES.

    Kept out of expected_local_groups: setup must not require them, and a missing group stays the metal board.
    """
    return spine_ids(only, scenes.SCENE_SUB, regulation_scenes.REGULATION_IDS)


def shopdocs_ids(only):
    """Theme ids of the shop/card producer selected by --only: `shopdocs` selects all three, `shopdocs/<id>` one.

    Any other prefix selects none, like autochess_themes.selected_ids, so a plain extract never runs the shopdocs
    producer. Kept out of expected_local_groups (its themes/<id> output is opt-in, as --only theme's is).
    """
    chosen = []
    for raw in only:
        prefix = str(raw).strip().strip('/').lower()
        if prefix == SHOPDOCS_SUB:
            return list(autochess_themes.THEME_IDS)
        head = SHOPDOCS_SUB + '/'
        if prefix.startswith(head):
            theme_id = prefix[len(head):].split('/')[0]
            if theme_id in autochess_themes.THEME_IDS and theme_id not in chosen:
                chosen.append(theme_id)
    return chosen


def export_shopdocs(ab_root, out_root, manifest, log, ids, themes_dirs, game_data=None):
    """--only shopdocs: the producer's prefabs.json / card.json / shop.json for `ids` (themes/<id> groups).

    Calls autochess_themes.export_themes with `shopdocs=True`: the theme pack plus the card / shop documents and their
    warn-only enrichment (SHOPDOCS.md). The enrichment steps read the installed client, so they get the resolved
    Arknights_Data; a missing game_data falls back to ab_root (the producer tries PersistentData first, then
    StreamingAssets/AB/Windows, then that root). A theme whose three documents are not all registered is named per id:
    the theme pack alone is still a successful extraction (the exit code stays warn-only), but the canvas shop needs
    all three documents and does not mount without them.
    """
    total = autochess_themes.export_themes(
        themes_dirs, out_root, manifest, log, ids, ROOT, game_root=game_data or ab_root, shopdocs=True)
    written = [f'{autochess_themes.THEME_SUB}/{theme_id}/{rel}' for theme_id in ids for rel in SHOPDOC_FILES
               if rel in manifest.get(f'{autochess_themes.THEME_SUB}/{theme_id}', {})]
    for rel in written:
        log(f'shopdocs: {rel}')
    for theme_id in ids:
        group = f'{autochess_themes.THEME_SUB}/{theme_id}'
        entries = manifest.get(group) or {}
        missing = [rel for rel in SHOPDOC_FILES if rel not in entries]
        if missing:
            log(f'shopdocs: {group} lacks {", ".join(missing)} (the canvas shop needs prefabs.json + card.json + '
                f'shop.json; the theme pack alone is not enough)')
    if not written:
        log('shopdocs: no prefabs.json / card.json / shop.json was registered (check --themes and the theme bundles)')
    return total


# Theme files a producer writes whose extension is not a document or an audio clip: sprites and text metadata.
THEME_FILE_KINDS = {'.png': 'Sprite', '.webp': 'Sprite', '.jpg': 'Sprite', '.json': 'TextAsset',
                    '.skel': 'TextAsset', '.atlas': 'TextAsset', '.mp3': 'AudioClip'}
# Intermediate files of the producer's enrichment steps: theme_particles writes _particles.json (a dump naming the
# client's absolute bundle paths) and .particle-backup/; a failed step can leave them behind, and neither is theme data.
THEME_INTERMEDIATE_FILES = frozenset({'_particles.json'})


def list_theme_files(out_root, manifest, log, theme_ids, shopdocs=False):
    """Register every file of a theme directory that its producer wrote but did not list.

    The client resolves a prefab's `sprites/<name>.webp` only through the theme group of data/local-assets.json
    (docs/ASSETS.md: listed files only, a URL is never guessed; an entry's `path` must be `/assets/local/<group>/<rel>`
    — the client validates that prefix in shared/uiTheme.js officialAssetUrl and returns null otherwise). The archived shop/card producer writes extra
    files beside the three documents it registers — the external plates (`sprites/ext_cost_free.webp`, the
    free-refresh plate the refresh button shows) and the material textures (`sprites/tex_*.webp`) — so without
    them the prefab still loads and draws an untextured quad. Listing the leftovers keeps the group a superset
    of the directory. A file the producer already listed keeps its entry (path, kind, w, h).

    `shopdocs` is False on a `--only theme` run: card.json / shop.json are then left out even when an earlier
    `--only shopdocs` left them in the directory, so a theme pack written without the shop documents does not carry a
    stale pair. The enrichment intermediates (a dot-named directory, `_particles.json`) are never listed.
    """
    for theme_id in theme_ids:
        group = f'{autochess_themes.THEME_SUB}/{theme_id}'
        dest = Path(out_root) / autochess_themes.THEME_SUB / theme_id
        if not dest.is_dir():
            continue
        listed = manifest.setdefault(group, {})
        left_out = []
        for path in sorted(dest.rglob('*')):
            if not path.is_file():
                continue
            rel = path.relative_to(dest).as_posix()
            if rel in listed:
                continue
            if any(part.startswith('.') for part in rel.split('/')):
                continue
            if path.name in THEME_INTERMEDIATE_FILES:
                continue
            if not shopdocs and rel in SHOPDOC_FILES:
                left_out.append(rel)
                continue
            # A shader porting page from an older extraction is a developer note, not theme data: never list it
            # (card_prefab no longer writes one; this keeps a stale copy out of data/local-assets.json).
            if path.suffix.lower() == '.md':
                continue
            kind = THEME_FILE_KINDS.get(path.suffix.lower(), 'TextAsset')
            entry = {'path': f'/assets/local/{group}/{rel}', 'kind': kind}
            if kind == 'Sprite':
                try:
                    from PIL import Image
                    with Image.open(path) as image:
                        entry['w'], entry['h'] = image.size
                except Exception:
                    pass
            listed[rel] = entry
            log(f'themes: listed {group}/{rel} (the producer left it out)')
        if left_out:
            log(f'themes: {group}: {", ".join(sorted(left_out))} left out of the group (--only theme); '
                f'run --only shopdocs to register them again')


# Output groups a full extract attempts but does not require: a client without the install's Arknights_Data and its
# pinned faces writes no `fonts` key, and the `item` job's key only appears when at least one shop icon sprite matched.
# Their absence must not make an extraction stale (setup's assessLocal); cursor.SUB is the same and has no JOBS entry.
OPTIONAL_LOCAL_GROUPS = frozenset({fonts.SUB, 'item'})


def expected_local_groups():
    """Group keys a full extract writes into data/local-assets.json (no --only; fx stays out — fx.py FX_GROUPS).

    One key per JOBS output subdir except the optional ones (OPTIONAL_LOCAL_GROUPS), plus spine/enemy/<id>,
    spine/token/<id>, scene/<stageId>, scene/tex and 规程's opening (season_entry.SUB). The pinned official font
    faces are optional too (attempted by a full extract, never required; §37.240). Derived maps and WebP copies are
    files inside those groups, not new keys. Sorted. setup's tools/local-extract/expected.mjs is this list;
    test/setup-local-freshness.test.js keeps the copy honest. `extract.py --print-jobs` prints it and needs no game
    client.
    """
    keys = [job[1] for job in JOBS if job[1] not in OPTIONAL_LOCAL_GROUPS]
    keys += [f'{ENEMY_SPINE_SUB}/{i}' for i in ENEMY_SPINES]
    keys += [f'{TOKEN_SPINE_SUB}/{i}' for i in TOKEN_SPINES]
    keys += [f'{scenes.SCENE_SUB}/{sid}' for sid, _deps in scenes.SCENES]
    keys.append(scenes.TEX_SUB)
    keys.append(season_entry.SUB)
    if len(keys) != len(set(keys)):
        raise RuntimeError('expected local groups are not unique')
    return sorted(keys)


def scene_roots(ab_root, extra):
    """AB roots searched for the scene bundles, in order: the client, --scenes dirs, then every version kept under
    .cache/official-scenes (newest name first)."""
    kept = ROOT / '.cache' / 'official-scenes'
    cached = sorted((p for p in kept.iterdir() if p.is_dir()), reverse=True) if kept.is_dir() else []
    return [Path(ab_root), *[Path(p) for p in extra], *cached]


def export_scenes(ab_root, out_root, manifest, log, ids, roots):
    """scenes.SCENES (the ids in `ids`) → scene/<stageId>/ (scenes.export_scene); a stage without a scene bundle in
    any root is skipped."""
    root = Path(ab_root)
    shader_deps = dep_bundles(root, {'Material'})
    n = 0
    for sid, deps in scenes.SCENES:
        if sid not in ids:
            continue
        src = scenes.find_scene(sid, roots)
        if src is None:
            log(f'skip (no scene bundle: off-season client, see --scenes) {scenes.scene_bundle(sid)}')
            continue
        try:
            n += scenes.export_scene(sid, deps, src, root, out_root, manifest, log, material_info, shader_deps)
        except Exception as e:  # one broken scene must not stop the others
            log(f'FAIL scene {sid}: {e}')
    return n


def export_enemy_spines(ab_root, out_root, manifest, log, ids=None):
    """ENEMY_SPINES (or `ids`) from the enemy art bundles (each bundle loaded on its own; stops once every model was
    found)."""
    import aklz4  # noqa: F401  (registers the LZ4AK decoder)
    import UnityPy
    wanted, n = set(ENEMY_SPINES if ids is None else ids), 0
    for f in bundle_paths.glob_bundles(ab_root, ENEMY_ART):
        if not wanted:
            break
        try:
            env = UnityPy.load(str(f))
        except Exception as e:  # corrupt or unsupported bundle: report and continue
            log(f'FAIL load {f.name}: {e}')
            continue
        objects = {o.path_id: o for o in env.objects}
        for name, ref in env.container.items():
            eid = enemy_spine_id(name, wanted)
            if not eid:
                continue
            try:
                k = write_spine(objects, ref.read_typetree(), f'{ENEMY_SPINE_SUB}/{eid}', eid, out_root, manifest, log)
            except Exception as e:
                log(f'  warn {eid}: {e}')
                continue
            if k:
                wanted.discard(eid)
                n += k
                log(f'{f.relative_to(ab_root).as_posix()}: {eid} -> {ENEMY_SPINE_SUB}/{eid} ({k} files)')
    if wanted:
        # Variant prefabs may use another identity's SkeletonDataAsset (e.g. acfnc_2 and aceel_2).
        # Follow the official PPtr, never infer a model alias from the id's suffix.
        env = fx.AssetEnv(ab_root, fx.scan_cabs(ab_root, dirs=('refs/arts',)))
        for bundle in bundle_paths.glob_bundles(ab_root, fx.ENEMY_GLOB):
            if not wanted:
                break
            rel = bundle.relative_to(ab_root).as_posix()
            try:
                prefabs = env.prefabs(rel)
            except Exception as err:
                log(f'FAIL load {rel}: {err}')
                continue
            for name, obj in prefabs.items():
                if name not in wanted:
                    continue
                try:
                    nodes = prefab_spine_nodes(obj.read_typetree(), obj.assets_file.objects)
                    node = pick_spine_node(nodes)
                    sf, sda = env.resolve(obj.assets_file, node[2]) if node else (None, None)
                    if sda is None:
                        continue
                    k = write_spine(sf.objects, sda.read_typetree(), f'{ENEMY_SPINE_SUB}/{name}', name,
                                    out_root, manifest, log)
                except Exception as err:
                    log(f'  warn {name}: {err}')
                    continue
                if k:
                    wanted.discard(name)
                    n += k
                    log(f'{rel}: {name} -> {ENEMY_SPINE_SUB}/{name} ({k} files, prefab reference)')
    for eid in sorted(wanted):
        log(f'skip (not found) enemy Spine {eid}')
    return n


def export_token_spines(ab_root, out_root, manifest, log, ids=None):
    """TOKEN_SPINES (or `ids`) from the battle token packs: each token's prefab → the SkeletonDataAsset its Front / only
    Spine renderer draws (pick_spine_node) → write_spine. Each pack is loaded on its own; stops once every model was
    found."""
    import aklz4  # noqa: F401  (registers the LZ4AK decoder)
    import UnityPy
    wanted, n = set(TOKEN_SPINES if ids is None else ids), 0
    for f in bundle_paths.glob_bundles(ab_root, TOKEN_PACKS):
        if not wanted:
            break
        try:
            env = UnityPy.load(str(f))
        except Exception as e:  # corrupt or unsupported bundle: report and continue
            log(f'FAIL load {f.name}: {e}')
            continue
        objects = {o.path_id: o for o in env.objects}
        for name, ref in env.container.items():
            tid = token_prefab_id(name, wanted)
            if not tid:
                continue
            sub = f'{TOKEN_SPINE_SUB}/{tid}'
            try:
                node = pick_spine_node(prefab_spine_nodes(ref.read_typetree(), objects))
                sda = objects.get(node[2]['m_PathID']) if node and not node[2].get('m_FileID') else None
                if sda is None:
                    log(f'  warn {tid}: its prefab has no Spine renderer in this bundle')
                    continue
                k = write_spine(objects, sda.read_typetree(), sub, tid, out_root, manifest, log)
            except Exception as e:
                log(f'  warn {tid}: {e}')
                continue
            if k:
                wanted.discard(tid)
                n += k
                log(f'{f.relative_to(ab_root).as_posix()}: {tid} ({node[0]}) -> {sub} ({k} files)')
    for tid in sorted(wanted):
        log(f'skip (not found) token Spine {tid}')
    return n


def skin_jobs(only, table_path, plugin_root):
    """--only skins: (the outfit jobs of skins.plan, the operators of the installation's data/assets.json, the summon
    outfit jobs of skins.token_plan, the summons of data/assets.json), or None when the official skin_table.json is not
    there. A plain `skins` takes the outfits of the installation's operators and the summons those outfits dress: the
    operators' records are `assets.override`, while a summon the installation has no `tokens` entry for is an
    `assets.add` of the plugin (docs/PLUGINS.md §9). `skins/<charId>` names any operator of the table, and the summons
    its outfits dress. The summons are read from data/assets.json's `tokens` too."""
    try:
        table = json.loads(Path(table_path).read_text(encoding='utf-8'))
    except (OSError, ValueError) as e:
        print(f'--only skins needs the official skin_table.json ({e}): pass --skin-table <file> (Kengxxiao/'
              'ArknightsGameData zh_CN gamedata/excel/skin_table.json)', file=sys.stderr)
        return None
    try:
        assets = json.loads((Path(plugin_root) / 'data' / 'assets.json').read_text(encoding='utf-8'))
        installed, installed_tokens = sorted(assets.get('chars') or {}), sorted(assets.get('tokens') or {})
    except (OSError, ValueError, AttributeError):
        installed, installed_tokens = [], []
    owners = skins.table_owners(table)
    named = {c for c in owners if any(p.rstrip('/') == f'{skins.SUB}/{c}' for p in only)}
    plain = set(owners) & set(installed) if names_sub(only, skins.SUB) else set()
    chosen = plain | named
    return skins.plan(table, chosen), installed, skins.token_plan(table, chosen, print), installed_tokens


def app_version():
    """package.json's version ('' when unreadable)."""
    try:
        return str(json.loads((ROOT / 'package.json').read_text(encoding='utf-8')).get('version') or '')
    except (OSError, ValueError):
        return ''


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--game', help='install directory or AssetBundle root (…/AB/Windows or PlayCover …/Documents/Bundles)')
    ap.add_argument('--out', default=None,
                    help='output root (default public/assets/local; for --only skins / library '
                         f'{skins.DEFAULT_OUT}, a scratch folder the server does not serve)')
    ap.add_argument('--manifest', default=str(ROOT / 'data/local-assets.json'))
    ap.add_argument('--plugin-root', default=str(ROOT), help='installation whose plugin JSON and roster are scanned')
    ap.add_argument('--plugin-art', action='store_true', help='explicitly include referenced official operator art in a full run')
    ap.add_argument('--only', action='append', default=[], metavar='SUBDIR',
                    help='only run the jobs whose output subdir this prefix names (repeatable), e.g. emoticon, enemy, '
                         'spine/token or font; `shopdocs` runs the shop/card producer, whose card.json / '
                         'shop.json are base documents (mask included) that can lack the enrichment pathId / '
                         'particle fields')
    ap.add_argument('--scenes', action='append', default=[], metavar='DIR',
                    help='an AB root holding the battlefield scene bundles of an in-season version (repeatable; '
                         'searched after --game and before .cache/official-scenes/*)')
    ap.add_argument('--print-jobs', action='store_true', help='print the job table as JSON and exit')
    ap.add_argument('--fx-set', choices=('sample', 'used'), default='sample',
                    help='with --only fx: the Phase 1a sample (default) or every effect the mode\'s units reference')
    ap.add_argument('--fx-keys', default='', metavar='K1,K2',
                    help='with --only fx: export only these effect prefabs (comma-separated keys)')
    ap.add_argument('--fx-jobs', type=int, default=0, metavar='N', help='with --only fx: worker processes (default up to 8)')
    ap.add_argument('--fx-add-only', action='store_true',
                    help='extract only units/prefabs missing from the current fx index; preserve the existing set')
    ap.add_argument('--fx-units', default='', metavar='ID1,ID2',
                    help='with --only fx: crawl these units (operator / enemy / token ids) again into the current fx '
                         'index: their unit, skill and skin records replace the earlier ones, new projectiles join, '
                         'and only the effect prefabs the set lacks are exported (the rest stays, as --fx-add-only)')
    ap.add_argument('--fx-texture-format', choices=('webp', 'png'), default='webp',
                    help='with --only fx: WebP quality 90 textures (default) or lossless PNG')
    ap.add_argument('--webp', action='store_true',
                    help='only write the WebP copies of the board textures and the guide pages from the PNGs already '
                         'under --out and list them in the manifest (needs Pillow, not the client)')
    ap.add_argument('--skin-table', default=str(ROOT / '.cache/gamedata/excel/skin_table.json'), metavar='FILE',
                    help='with --only skins: the official skin_table.json (Kengxxiao/ArknightsGameData zh_CN '
                         'gamedata/excel/skin_table.json)')
    ap.add_argument('--limit', type=int, default=0, metavar='N',
                    help='with --only skins / library: at most N outfits / N pictures per kind (a sample); the summons '
                         'kept with --only skins are those of the N sampled outfits (no count of their own)')
    ap.add_argument('--themes', action='append', default=[], metavar='DIR',
                    help='AB root of the official in-match UI themes (repeatable). Used only with --only theme or '
                         '--only shopdocs. Searched before --game')
    args = ap.parse_args()
    # §37.331: the outfits and the gallery are staging for the server's owner, not art the game loads: without --out
    # they go to a scratch folder git ignores (out/), not public/assets/, which the server serves to every player and
    # hashes in the background (server/http/assetIndex.js)
    args.art_out = args.out or str(ROOT / skins.DEFAULT_OUT)
    args.out = args.out or str(ROOT / 'public/assets/local')

    if args.print_jobs:
        jobs = [{'bundle': rel, 'sub': sub, 'kinds': sorted(kinds), 'keep': keep.pattern if keep else None,
                 'padRect': bool(opts.get('padRect'))}
                for rel, sub, kinds, keep, opts in map(job_parts, JOBS)]
        derived = [{'sub': sub, 'from': src, 'derive': kind, 'name': name} for sub, src, kind, name in DERIVED]
        webp = [{'sub': sub, 'name': name, 'mode': mode} for sub, name, mode in WEBP]
        print(json.dumps({'emoteThemes': [{'themeId': t, 'dir': d} for t, d in EMOTE_THEMES], 'jobs': jobs,
                          'derived': derived, 'webp': webp,
                          'guideWebp': {'sub': GUIDE_WEBP_SUB, 'mode': GUIDE_WEBP_MODE,
                                        'options': GUIDE_WEBP_OPTIONS[GUIDE_WEBP_MODE]},
                          'enemySpines': {'bundles': ENEMY_ART, 'sub': ENEMY_SPINE_SUB, 'ids': ENEMY_SPINES},
                          'tokenSpines': {'bundles': TOKEN_PACKS, 'sub': TOKEN_SPINE_SUB, 'ids': TOKEN_SPINES},
                          'cursor': {'sub': cursor.SUB, 'optional': True, 'prefab': cursor.PREFAB, 'poses': cursor.POSES},
                          'fonts': {'sub': fonts.SUB, 'optional': True, 'install': 'Arknights_Data',
                                    'faces': [s['name'] for s in fonts.FONT_SPECS]},
                          'expectedGroups': expected_local_groups(),
                          'fx': {'sub': fx.FX_SUB, 'groups': list(fx.FX_GROUPS), 'version': fx.FORMAT_VERSION,
                                 'indexVersion': fx.INDEX_VERSION, 'meshVersion': fx.MESH_VERSION,
                                 'manifestVersion': fx.MANIFEST_VERSION, 'optIn': True,
                                 'textureFormat': args.fx_texture_format, 'textureFormats': ['webp', 'png'],
                                 'sample': {'keys': fx.FX_SAMPLE_KEYS, 'units': fx.FX_SAMPLE_UNITS,
                                            'coverage': fx.FX_COVERAGE_KEYS}},
                          'scenes': {'sub': scenes.SCENE_SUB, 'tex': scenes.TEX_SUB,
                                     'version': scenes.SCENE_EXTRACT_VERSION,
                                     'stages': [{'id': sid, 'bundle': scenes.scene_bundle(sid), 'deps': deps}
                                                for sid, deps in scenes.SCENES]},
                          'regulationScenes': {'sub': scenes.SCENE_SUB, 'tex': scenes.TEX_SUB,
                                               'stages': [{'id': sid,
                                                           'prefabs': [regulation_scenes.prefab_rel(sid, p) for p in (1, 2, 3)],
                                                           'deps': list(regulation_scenes.STAGE_DEPS[sid])}
                                                          for sid in regulation_scenes.REGULATION_IDS]},
                          'themes': {'sub': autochess_themes.THEME_SUB, 'optIn': True, 'spTheme': autochess_themes.SP_THEME,
                                     'version': autochess_themes.DATA_VERSION,
                                     'ids': list(autochess_themes.THEME_IDS)},
                          'shopdocs': {'only': SHOPDOCS_SUB, 'files': list(SHOPDOC_FILES), 'optIn': True,
                                       'sub': autochess_themes.THEME_SUB,
                                       'producer': 'autochess_themes.export_themes(shopdocs=True)'},
                          'seasonEntry': {'sub': season_entry.SUB, 'bundle': season_entry.BUNDLE,
                                          'prefab': season_entry.PREFAB, 'clips': list(season_entry.CLIPS),
                                          'format': season_entry.FORMAT},
                          'skins': {'sub': skins.SUB, 'optIn': True, 'plugin': skins.PLUGIN_FILE,
                                    'defaultOut': skins.DEFAULT_OUT,
                                    'bundles': [skins.SKIN_PACK.format('<charId>'), skins.AVATARS, skins.PORTRAITS]},
                          'library': {'sub': skins.LIB_SUB, 'optIn': True, 'kinds': list(skins.LIB_KINDS),
                                      'index': skins.LIB_INDEX, 'defaultOut': skins.DEFAULT_OUT}},
                         ensure_ascii=False))
        return 0
    if args.webp:
        return webp_only(Path(args.out), Path(args.manifest), print)

    ab_root = locate_client(args.game)
    theme_ids = autochess_themes.selected_ids(args.only)
    shopdoc_ids = shopdocs_ids(args.only)
    # --only theme / shopdocs read their bundles from --themes, so a backup root without a client install still runs.
    if (not ab_root or not ab_root.exists()) and args.themes and (theme_ids or shopdoc_ids):
        return extract(args, None, args.game)
    if not ab_root or not ab_root.exists():
        print('No Arknights install found. Pass --game <install directory or AssetBundle root>.', file=sys.stderr)
        return 2
    # Resolve Arknights_Data from --game / the located install here: client_bundles yields a temporary hot-update AB
    # root with no Arknights_Data beside it, and --only font must not take that root for the install directory.
    game_data = fonts.locate_game_data(args.game, ab_root)
    args.cursor_client = cursor.client_data(ab_root)
    with client_bundles(ab_root) as active_root:
        return extract(args, active_root, args.game, game_data)


def extract(args, ab_root, game_arg=None, game_data=None):
    theme_ids = autochess_themes.selected_ids(args.only)
    shopdoc_ids = shopdocs_ids(args.only)
    font_face_ids = font_faces(args.only)
    client = ab_root is not None
    jobs = select_jobs(args.only) if client else []
    enemy_ids = spine_ids(args.only, ENEMY_SPINE_SUB, ENEMY_SPINES) if client else []
    token_ids = spine_ids(args.only, TOKEN_SPINE_SUB, TOKEN_SPINES) if client else []
    stage_ids = scene_ids(args.only) if client else []
    reg_ids = regulation_ids(args.only) if client else []
    fx_on = fx_selected(args.only) if client else False
    # §34.28: a normal full run is not consent for optional plugin art. --only plugin-art is explicit too.
    art_on = client and wants_sub(args.only, operators.SUB) and (bool(args.only) or args.plugin_art)
    art_ids = spine_ids(args.only, operators.SUB, operators.references(Path(args.plugin_root))) if art_on else []
    cursor_on = wants_sub(args.only, cursor.SUB)
    versions_on = client and (not args.only or 'versions' in args.only)
    entry_on = client and wants_sub(args.only, season_entry.SUB)
    font_on = client and wants_sub(args.only, fonts.SUB)
    # §37.331: opt-in only, like fx and theme, and never listed in the manifest (skins.py)
    skins_on = client and bool(args.only) and wants_sub(args.only, skins.SUB)
    library_kinds = spine_ids(args.only, skins.LIB_SUB, skins.LIB_KINDS) if client and args.only else []
    listed = any((jobs, enemy_ids, token_ids, stage_ids, reg_ids, fx_on, art_on, versions_on, theme_ids, entry_on,
                  cursor_on, font_on, shopdoc_ids))
    if not listed and not skins_on and not library_kinds:
        print(f'--only {args.only}: no job matches', file=sys.stderr)
        return 2
    if theme_ids and not args.themes:
        print('--only theme needs --themes <backup or AssetBundle root>', file=sys.stderr)
        return 2
    if shopdoc_ids and not args.themes:
        print('--only shopdocs needs --themes <backup or AssetBundle root>', file=sys.stderr)
        return 2
    unknown_faces = unknown_font_faces(font_face_ids)
    if unknown_faces:
        print(f'--only font: no pinned face named {", ".join(unknown_faces)} '
              f'(pinned: {", ".join(spec["name"] for spec in fonts.FONT_SPECS)})', file=sys.stderr)
        return 2
    outfits = skin_jobs(args.only, args.skin_table, args.plugin_root) if skins_on else None
    if skins_on and outfits is None:
        return 2
    out_root = Path(args.out)
    if listed:
        out_root.mkdir(parents=True, exist_ok=True)
    art_root = Path(getattr(args, 'art_out', None) or args.out)
    manifest, total = {}, 0
    chars = {}
    if cursor_on:
        total += cursor.export(getattr(args, 'cursor_client', None), out_root, manifest, print)
    if versions_on:
        total += versions.export(ab_root, out_root, manifest, print, ROOT)
    if art_ids:
        chars, n = operators.export(ab_root, out_root, manifest, print, art_ids)
        total += n
    if client:
        print(f'AB root: {ab_root}')
    for job in jobs:
        total += export_bundle(ab_root, job, out_root, manifest, print)
    if entry_on:
        total += season_entry.export(ab_root, out_root, manifest, print, ROOT)
    if enemy_ids:
        total += export_enemy_spines(ab_root, out_root, manifest, print, enemy_ids)
    if token_ids:
        total += export_token_spines(ab_root, out_root, manifest, print, token_ids)
    if fx_on:
        keys = [k.strip().lower() for k in args.fx_keys.split(',') if k.strip()]
        fx_units = [u.strip() for u in args.fx_units.split(',') if u.strip()]
        total += fx.export_fx(ab_root, out_root, manifest, print, selection=args.fx_set, keys=keys or None,
                              jobs=args.fx_jobs or None, root=ROOT,
                              fx_manifest=Path(args.manifest).with_name(fx.FX_MANIFEST), texture_format=args.fx_texture_format,
                              add_only=args.fx_add_only, units=fx_units or None)
    if stage_ids or reg_ids:
        roots = scene_roots(ab_root, args.scenes)
        if stage_ids:
            total += export_scenes(ab_root, out_root, manifest, print, stage_ids, roots)
        if reg_ids:
            total += regulation_scenes.export_regulation(
                ab_root, out_root, manifest, print, reg_ids, roots, material_info, dep_bundles(ab_root, {'Material'}))
    if theme_ids:
        total += autochess_themes.export_themes(
            args.themes, out_root, manifest, print, theme_ids, ROOT, game_root=ab_root)
        list_theme_files(out_root, manifest, print, theme_ids)
    if shopdoc_ids:
        total += export_shopdocs(ab_root, out_root, manifest, print, shopdoc_ids, args.themes, game_data)
        list_theme_files(out_root, manifest, print, shopdoc_ids, shopdocs=True)
    if font_on:
        # main() resolves this before client_bundles yields the hot-update tree; the fallback keeps a direct
        # extract() call (no game_data) working from --game.
        font_game = game_data if game_data is not None else fonts.locate_game_data(game_arg, ab_root)
        if font_game is None:
            # Optional group like cursor.SUB: a hidden install (PlayCover, or a bare AB root) has no Arknights_Data
            # and the local font fallback stays active; a run that extracted anything else still exits 0.
            print('skip fonts: no Arknights_Data directory (local font fallback stays active)', file=sys.stderr)
        else:
            # The face count is not the group: fonts.export_fonts lists every pinned face whose local bytes match the
            # pinned size and SHA-256, so a `--only fonts/<face>` run or a face the install no longer carries a source
            # for does not drop the faces an earlier run verified (fonts.py keeps them, iterating every FONT_SPECS row).
            total += fonts.export_fonts(font_game, out_root, manifest, print, only=font_face_ids or None)
            if not manifest.get('fonts'):
                print('warn fonts: none of the pinned official faces was listed (the client is missing them or '
                      'their bytes failed the pinned SHA-256); the local font fallback stays active',
                      file=sys.stderr)
    if outfits is not None:
        total += skins.export(ab_root, art_root, print, outfits[0], outfits[1], app_version(), args.limit,
                              Path(args.plugin_root), tokens=outfits[2], installed_tokens=outfits[3])
    if library_kinds:
        total += skins.export_library(ab_root, art_root, print, library_kinds, args.limit)
    if not listed:  # only skins / library ran: nothing of theirs goes into data/local-assets.json
        print(f'done: {total} files extracted (outfits / gallery; {args.manifest} unchanged)')
        return 0 if total else 1
    old, old_chars = {}, {}
    if Path(args.manifest).exists():
        try:
            previous = json.loads(Path(args.manifest).read_text(encoding='utf-8'))
            old_chars = previous.get('chars') or {}
            old = previous_groups(previous.get('groups') or {}, args.only)
        except (OSError, ValueError) as e:
            print(f'warn: previous manifest unreadable ({e}); writing only the re-extracted groups', file=sys.stderr)
    # Partial sprite packs keep previously extracted pictures, just as merge_chars keeps their URLs.
    for group in manifest:
        if group.startswith('char/'):
            manifest[group] = {**old.get(group, {}), **manifest[group]}
    groups = merge_manifest(old, manifest, ran_groups(old, manifest, fx_on))  # a missing bundle keeps its previous group
    count = sum(len(v) for v in groups.values())
    doc = {'version': 1, 'source': 'local-client', 'count': count, 'groups': groups}
    if old_chars or chars:
        doc['chars'] = operators.merge_chars(old_chars, chars)
    Path(args.manifest).write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    # A run succeeded when it wrote a file or listed a group (fonts.py also lists the faces it keeps as they are).
    # A font skip never turns that into a failure: fonts and item are optional groups (OPTIONAL_LOCAL_GROUPS).
    ok = bool(total) or bool(manifest)
    print(f'done: {total} files extracted, manifest {args.manifest} ({count} entries)')
    if not ok:
        print('nothing was extracted: no file was written and no group was listed (check --only, --game and the '
              'bundle roots; existing local files were left untouched)', file=sys.stderr)
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
