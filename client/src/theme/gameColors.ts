import { FightStat } from '@labrute/core';

export const gameModeColors = {
  light: {
    primary: { main: '#dbbf95' },
    secondary: { main: '#733d2c' },
    error: {
      main: '#d32f2f',
      light: '#ef5350',
      dark: '#c62828',
    },
    info: {
      main: '#0288d1',
      light: '#03a9f4',
      dark: '#01579b',
    },
    success: {
      main: '#2e7d32',
      light: '#4caf50',
      dark: '#1b5e20',
    },
    warning: {
      main: '#ed6c02',
      light: '#ff9800',
      dark: '#e65100',
    },
    divider: '#733d2c',
    background: {
      default: 'rgb(235,173,112)',
      light: 'rgba(247,225,183,1)',
      paper: '#fbf2af',
      paperLight: '#fbf7c0',
      paperDark: '#F8ED8F',
      paperAccent: '#fffcb0',
    },
    text: {
      primary: '#b06b4f',
      secondary: 'rgba(176, 107, 79, 0.7)',
      disabled: 'rgba(176, 107, 79, 0.3)',
    },
    border: {
      shadow: '#bc7b4a',
      outer: '#725254',
      main: '#f6ee90',
      inner: '#dec37f',
    },
    logs: {
      success: {
        main: '#a9d346',
        light: '#c9e57f',
      },
      error: {
        main: '#ff8889',
        light: '#fea3a3',
      },
    },
    activity: ['#ebedf0', '#9be9a8', '#40c463', '#30a14e', '#216e39'],
  },
  dark: {
    primary: { main: '#3399FF' },
    secondary: { main: '#AEBACB' },
    error: {
      main: '#f44336',
      light: '#e57373',
      dark: '#d32f2f',
    },
    info: {
      main: '#29b6f6',
      light: '#4fc3f7',
      dark: '#0288d1',
    },
    success: {
      main: '#66bb6a',
      light: '#81c784',
      dark: '#388e3c',
    },
    warning: {
      main: '#ffa726',
      light: '#ffb74d',
      dark: '#f57c00',
    },
    divider: 'rgba(0, 0, 0, 0.5)',
    background: {
      paper: 'rgb(15, 25, 36)',
      paperLight: 'rgb(20, 30, 41)',
      paperDark: 'rgb(10, 20, 31)',
      paperAccent: 'rgb(15, 25, 36)',
      default: '#101418',
      light: '#1c1f24',
    },
    border: {
      shadow: '#283593',
      outer: '#3f51b5',
      main: '#7986cb',
      inner: '#9fa8da',
    },
    logs: {
      success: {
        main: '#1c3f0b',
        light: '#206e00',
      },
      error: {
        main: '#5d0000',
        light: '#920000',
      },
    },
    activity: ['#161b22', '#0e4429', '#006d32', '#26a641', '#39d353'],
  },
};

export const sharedPaletteColors = {
  scrollbar: {
    main: 'rgba(0,0,0,.3)',
    hover: 'rgba(0,0,0,.5)',
  },
  level: '#d0f832',
  hpBar: {
    main: '#ffff00',
    dark: '#ff7100',
  },
  topbar: {
    background: '#111317',
    backgroundLight: '#1d2028',
    divider: '#3b4151',
    color: '#B7B9C6',
    colorLight: '#FFF',
    colorDark: '#6C7188',
    contrast: '#fe7d00',
    contrastLight: '#feb500',
    contrastShadow: '#bd3d00',
  },
  heat: [
    null, '#cccc00', '#ffcc00', '#ff9900', '#ff6600', '#ff3300', '#ff0000',
    '#cc0000', '#990000', '#660000', '#330000', '#000000', '#00ccff', '#0099ff',
    '#0066ff', '#0033ff', '#0000ff', '#0000cc', '#000099', '#000066', '#000033',
    '#000000', '#ccffcc', '#99ff99', '#66ff66', '#33ff33', '#00ff00', '#00cc00',
    '#009900', '#006600', '#003300', '#000000', null,
  ],
};

export const achievementColors = {
  common: '#dbbf95',
  uncommon: '#a9d346',
  rare: '#4d94ff',
  epic: '#b866ff',
  legendary: '#ffcd00',
};

export const gameFeatureColors = {
  stats: {
    [FightStat.REVERSAL]: '#8fbc8f',
    [FightStat.COUNTER]: '#8a4520',
    [FightStat.EVASION]: '#8686ff',
    [FightStat.DEXTERITY]: '#ffb6c1',
    [FightStat.BLOCK]: '#808080',
    [FightStat.ACCURACY]: '#8686ff',
    [FightStat.DISARM]: '#ff70ff',
    [FightStat.SABOTAGE]: '#ff4500',
    [FightStat.COMBO]: '#8686ff',
    [FightStat.DEFLECT]: '#ff4500',
    [FightStat.ARMOR]: '#008080',
    [FightStat.HIT_SPEED]: '#800080',
    [FightStat.INITIATIVE]: '#f08080',
    [FightStat.STRENGTH]: '#ff0000',
    [FightStat.AGILITY]: '#8686ff',
    [FightStat.SPEED]: '#eb9800',
    [FightStat.HP]: '#17a717',
    [FightStat.DAMAGE]: '#ff0000',
    [FightStat.CRITICAL_CHANCE]: '#ff0000',
    [FightStat.CRITICAL_DAMAGE]: '#ff0000',
    [FightStat.REGENERATION]: '#17a717',
    [FightStat.WEAPON_GRIP]: '#ff70ff',
    [FightStat.SIZE]: '#17a717',
  },
  perks: {
    Random: '#8686ff',
    Ascended: '#ff9400',
  },
  tiers: {
    1: '#cccc00',
    2: '#ff9400',
    3: '#e21c1c',
  } as Record<number, string>,
  fight: {
    canvas: '#fbf7c0',
    damage: '#ffffff',
    critical: '#ff0000',
    healing: '#00ff00',
    labels: '#ffffff',
    bossLabel: '#7cff9b',
    shadow: '#000000',
    controlOverlay: '#ffffff',
    poison: '#006400',
    hypnosis: '#ad3c8f',
    hypnosisSpiral: '#ffffff',
  },
  effects: {
    buttonShadow: '#000000',
    iconShadow: '#000000',
    tooltipOutline: '#000000',
    modalBackdrop: '#000000',
    selectedBrute: '#ff00ff',
    destinyLine: '#000000',
    tournamentWinner: '#006cd1',
    selectedOption: '#ffa500',
    tierStarFill: '#ffffff',
    tierStarOutline: '#6c4031',
  },
};

export const gameColorGroups = {
  appearance: {
    page: ['background.default', 'Page background'],
    panel: ['background.paper', 'Panel background'],
    primary: ['primary.main', 'Primary accent'],
    secondary: ['secondary.main', 'Secondary accent'],
    text: ['text.primary', 'Text'],
    frame: ['border.main', 'Panel frame'],
    'background.light': ['background.light', 'Page gradient'],
    'background.paperLight': ['background.paperLight', 'Light panel'],
    'background.paperDark': ['background.paperDark', 'Dark panel'],
    'background.paperAccent': ['background.paperAccent', 'Panel accent'],
    'text.secondary': ['text.secondary', 'Secondary text'],
    'text.disabled': ['text.disabled', 'Disabled text'],
    'border.inner': ['border.inner', 'Inner frame'],
    'border.outer': ['border.outer', 'Outer frame'],
    'border.shadow': ['border.shadow', 'Frame shadow'],
    divider: ['divider', 'Divider'],
    'game.effects.buttonShadow': ['game.effects.buttonShadow', 'Button and input shadow'],
    'game.effects.iconShadow': ['game.effects.iconShadow', 'Item and skill icon shadow'],
    'game.effects.tooltipOutline': ['game.effects.tooltipOutline', 'Tooltip outline'],
    'game.effects.modalBackdrop': ['game.effects.modalBackdrop', 'Dialog backdrop'],
  },
  navigation: {
    navigation: ['topbar.background', 'Navigation background'],
    navigationAccent: ['topbar.contrast', 'Navigation accent'],
    'topbar.backgroundLight': ['topbar.backgroundLight', 'Drawer background'],
    'topbar.divider': ['topbar.divider', 'Navigation divider'],
    'topbar.color': ['topbar.color', 'Navigation text'],
    'topbar.colorLight': ['topbar.colorLight', 'Bright navigation text'],
    'topbar.colorDark': ['topbar.colorDark', 'Muted navigation text'],
    'topbar.contrastLight': ['topbar.contrastLight', 'Bright navigation accent'],
    'topbar.contrastShadow': ['topbar.contrastShadow', 'Navigation accent shadow'],
    'game.effects.selectedOption': ['game.effects.selectedOption', 'Selected sorting option'],
  },
  feedback: {
    'success.main': ['success.main', 'Success'],
    'error.main': ['error.main', 'Error'],
    'warning.main': ['warning.main', 'Warning'],
    'info.main': ['info.main', 'Information'],
    'logs.success.main': ['logs.success.main', 'Successful log entry'],
    'logs.success.light': ['logs.success.light', 'Successful log highlight'],
    'logs.error.main': ['logs.error.main', 'Failed log entry'],
    'logs.error.light': ['logs.error.light', 'Failed log highlight'],
  },
  progression: {
    level: ['level', 'Level highlight'],
    'achievements.common.main': ['achievements.common.main', 'Common achievement'],
    'achievements.uncommon.main': ['achievements.uncommon.main', 'Uncommon achievement'],
    'achievements.rare.main': ['achievements.rare.main', 'Rare achievement'],
    'achievements.epic.main': ['achievements.epic.main', 'Epic achievement'],
    'achievements.legendary.main': ['achievements.legendary.main', 'Legendary achievement'],
    'game.perks.Random': ['game.perks.Random', 'Random perk'],
    'game.perks.Ascended': ['game.perks.Ascended', 'Ascended perk'],
    'game.tiers.1': ['game.tiers.1', 'Tier 1 perk'],
    'game.tiers.2': ['game.tiers.2', 'Tier 2 perk'],
    'game.tiers.3': ['game.tiers.3', 'Tier 3 perk'],
    'game.effects.tierStarFill': ['game.effects.tierStarFill', 'Tier star fill'],
    'game.effects.tierStarOutline': ['game.effects.tierStarOutline', 'Tier star outline'],
    'game.effects.selectedBrute': ['game.effects.selectedBrute', 'Selected brute'],
    'game.effects.destinyLine': ['game.effects.destinyLine', 'Destiny path'],
    'game.effects.tournamentWinner': ['game.effects.tournamentWinner', 'Tournament winner'],
  },
  combat: {
    'hpBar.main': ['hpBar.main', 'Health bar'],
    'hpBar.dark': ['hpBar.dark', 'Health bar end'],
    'game.fight.canvas': ['game.fight.canvas', 'Fight and dojo canvas'],
    'game.fight.damage': ['game.fight.damage', 'Damage text'],
    'game.fight.critical': ['game.fight.critical', 'Critical hit text'],
    'game.fight.healing': ['game.fight.healing', 'Healing text'],
    'game.fight.labels': ['game.fight.labels', 'Fight labels'],
    'game.fight.bossLabel': ['game.fight.bossLabel', 'Boss label'],
    'game.fight.shadow': ['game.fight.shadow', 'Fight shadows'],
    'game.fight.controlOverlay': ['game.fight.controlOverlay', 'Replay controls'],
    'game.fight.poison': ['game.fight.poison', 'Poison effect'],
    'game.fight.hypnosis': ['game.fight.hypnosis', 'Hypnosis effect'],
    'game.fight.hypnosisSpiral': ['game.fight.hypnosisSpiral', 'Hypnosis spiral'],
  },
  stats: Object.fromEntries(Object.keys(gameFeatureColors.stats).map((stat) => [
    `game.stats.${stat}`, [`game.stats.${stat}`, stat],
  ])),
  charts: Object.fromEntries([
    ...gameModeColors.light.activity.map((_, index) => [
      `activity.${index}`, [`activity.${index}`, `Activity chart level ${index}`],
    ]),
    ...sharedPaletteColors.heat.flatMap((color, index) => (color ? [
      [`heat.${index}`, [`heat.${index}`, `Arena stat bar at ${index * 10}`]],
    ] : [])),
  ]),
} satisfies Record<string, Record<string, [string, string]>>;

export const gameColorEntries: Record<string, [string, string]> = Object.assign(
  {},
  ...Object.values(gameColorGroups),
);

export const getGameColorStyles = ({
  stats, perks, tiers, effects,
}: typeof gameFeatureColors) => (
  Object.fromEntries([
    ...Object.entries(stats).map(([key, color]) => [`--game-stat-${key}`, color]),
    ...Object.entries(perks).map(([key, color]) => [`--game-perk-${key}`, color]),
    ...Object.entries(tiers).map(([key, color]) => [`--game-tier-${key}`, color]),
    ...Object.entries(effects).map(([key, color]) => [`--game-effect-${key}`, color]),
  ])
);

export const gameEffectColor = (key: keyof typeof gameFeatureColors.effects) => (
  `var(--game-effect-${key}, ${gameFeatureColors.effects[key]})`
);

export const gameIconShadow = `drop-shadow(1px 1px 1px ${gameEffectColor('iconShadow')})`;
