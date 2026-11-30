// A theme pack's import failure in words: shared by 设置 → 界面主题 (ui/themeSettings.js) and the 更换主题 screen's own
// 导入主题包 tile (screens/themeScreen.js, the owner's request of 2026-11-30). Packs stay on this device either way.

import { t } from '../../../shared/i18n.js';
import { THEME_LIMITS } from '../../../shared/uiTheme.js';

/** @param {string|undefined} code importThemeZip / importThemeFiles result.code */
export function packFailText(code) {
  switch (code) {
    case 'too-big': return t('主题包太大');
    case 'too-many-files': return t('文件过多');
    case 'too-many-packs': return t('主题太多（最多 {n} 个）', { n: THEME_LIMITS.packs });
    case 'bad-path': return t('路径不允许');
    case 'official-installed': return t('这台服务器已经带有这个官方主题，直接在下面选用即可。');
    case 'name':
    case 'bad-id':
    case 'reserved-id': return t('主题信息不完整');
    default: return t('不是界面主题包');
  }
}
