export const PUBG_MAP_LABELS: Record<string, string> = {
  Baltic_Main: '艾伦格',
  Erangel_Main: '艾伦格',
  Desert_Main: '米拉玛',
  Tiger_Main: '泰戈',
  Neon_Main: '荣都',
  DihorOtok_Main: '维寒迪',
  Kiki_Main: '帝斯顿',
  Savage_Main: '萨诺',
  Summerland_Main: '卡拉金',
  Chimera_Main: '帕拉莫',
  Heaven_Main: '褐湾',
  Range_Main: '训练场',
  Boardwalk_Main: '游乐场',
  Hacienda_M_Main: '豪宅',
  Paradise_M_Main: '天堂度假村',
  Italy_TDM_Main: '意大利广场',
};

export function getMapLabel(mapName: string): string {
  return PUBG_MAP_LABELS[mapName] ?? (mapName || '未知地图');
}

export function getModeLabel(mode: string): string {
  const map: Record<string, string> = {
    'squad-fpp': '四排 FPP',
    squad: '四排 TPP',
    'duo-fpp': '双排 FPP',
    duo: '双排 TPP',
    'solo-fpp': '单排 FPP',
    solo: '单排 TPP',
    'normal-squad-fpp': '常规四排 FPP',
    'normal-squad': '常规四排 TPP',
    tdm: '团队淘汰',
    ibr: '极速模式',
    mordor: '爆破模式',
    'mordor-fpp': '爆破 FPP',
    bbr: '蓝圈爆破',
    'bbr-fpp': '蓝圈爆破 FPP',
  };
  return map[(mode || '').toLowerCase()] ?? (mode || '未知模式');
}

/**
 * Convert an ISO timestamp to YYYY-MM-DD in Asia/Shanghai (UTC+8)
 * so daily heatmaps and trends align with Chinese clan schedules.
 */
export function toShanghaiDateString(isoOrMs: string | number | Date): string {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : new Date(isoOrMs).getTime();
  const shanghaiMs = ms + 8 * 3600 * 1000;
  return new Date(shanghaiMs).toISOString().slice(0, 10);
}

export function getRecentShanghaiDates(days: number, nowMs = Date.now()): string[] {
  const result: string[] = [];
  const DAY = 24 * 3600 * 1000;
  for (let i = days - 1; i >= 0; i--) {
    result.push(toShanghaiDateString(nowMs - i * DAY));
  }
  return result;
}
