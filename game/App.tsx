// tslint:disable
/* eslint-disable */
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Clock,
  Heart,
  HelpCircle,
  Home,
  Menu,
  Play,
  RotateCw,
  Settings,
  Shield,
  Sparkles,
  Star,
  Trophy,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import {
  ASSET_ARMOR,
  ASSET_ASSAULT_RIFLE,
  ASSET_BOOTS,
  ASSET_CLIPBOARD,
  ASSET_DEATH_LOGO,
  ASSET_GENERAL_PORTRAIT,
  ASSET_HELICOPTER,
  ASSET_LEVEL3_BRIDGE,
  ASSET_LEVEL4_SHEET,
  ASSET_MAGNET,
  ASSET_MORTAR,
  ASSET_PLAY_BUTTON,
  ASSET_PLAYER_HUNTER,
  ASSET_RAY_GUN,
  ASSET_SHOTGUN,
  ASSET_TOXIC_ACID,
  BOSS1_SPRITES,
  BOSS3_SPRITES,
  DUKE_SPRITES,
  getConfig,
  JEN_SPRITES,
  LEVEL4_SPRITE_SLICES,
  ZOMBIE_SPRITES,
} from './constants';
import BackgroundMusic from './utils/BackgroundMusic';
import {
  createFixedStepper,
  drawAsset,
  drawBackground,
  formatTime,
  gameAudio,
  GameState,
  MenuOverlay,
  Overlay,
  prepareCanvas,
  useAssets,
  useAutoFocus,
  useInput,
  useIsMobile,
} from './utils/helper';
import {
  usePlayground,
  usePlaygroundGameLifecycle,
  useRpc,
} from './utils/usePlayground';

const BACKGROUND_MUSIC_URL = 'assets/audio/bgm_combat_loop.mp3';
const INTRO_VIDEO_URL =
  'https://github.com/LuciferPDX/zombiehunterpdx/releases/download/v1.0/intro_cinamatic.mp4';
const BRIDGE_WIDTH = 500;
const BRIDGE_START_Y = 4800;
const BRIDGE_END_Y = 520;
const ROADBLOCK_Y = 400; // Northern barricade roadblock line

// Level 4: Subway Transit Hub Constants
const LEVEL4_WORLD_WIDTH = 2400;
const LEVEL4_WORLD_HEIGHT = 1800;
const BARRICADE_SCRAP_COST = 40;
const TURRET_SCRAP_COST = 75;

// Reusable offscreen canvas for artifact-free sprite damage tinting
const offscreenTintCanvas =
  typeof document !== 'undefined' ? document.createElement('canvas') : null;
const offscreenTintCtx = offscreenTintCanvas?.getContext('2d') ?? null;

// Reusable offscreen canvas for Level 4 Darkness & Flashlight Sight Mask
const darknessMaskCanvas =
  typeof document !== 'undefined' ? document.createElement('canvas') : null;
const darknessMaskCtx = darknessMaskCanvas?.getContext('2d') ?? null;

// Immediate standalone Level 4 sprite atlas cache with multi-path fallback resolution
const directLevel4SheetImg = typeof Image !== 'undefined' ? new Image() : null;
if (directLevel4SheetImg) {
  const fallbackPaths = [
    ASSET_LEVEL4_SHEET,
    'assets/images/ASSESTS_level04.jpeg',
    'ASSESTS_level04.jpeg',
  ];
  let pathIdx = 0;
  directLevel4SheetImg.onerror = () => {
    pathIdx++;
    if (pathIdx < fallbackPaths.length && directLevel4SheetImg) {
      directLevel4SheetImg.src = fallbackPaths[pathIdx];
    }
  };
  directLevel4SheetImg.src = fallbackPaths[0];
}

// Immediate standalone helicopter image cache to eliminate any async preloading race condition
const directHelicopterImg = typeof Image !== 'undefined' ? new Image() : null;
if (directHelicopterImg) {
  directHelicopterImg.src = ASSET_HELICOPTER;
}

// Immediate standalone Level 1 boss image caches to eliminate any async preloading delays
const directBoss1Images: Record<string, HTMLImageElement> = {};
if (typeof Image !== 'undefined') {
  const b1Keys: Record<string, string> = {
    boss1_idle: BOSS1_SPRITES.idle,
    boss1_walk: BOSS1_SPRITES.walk,
    boss1_run: BOSS1_SPRITES.run,
    boss1_attack: BOSS1_SPRITES.attack,
    boss1_hurt: BOSS1_SPRITES.hurt,
    boss1_death: BOSS1_SPRITES.death,
    boss1_jump: BOSS1_SPRITES.jump,
    boss1_composite: BOSS1_SPRITES.composite,
  };
  for (const [k, src] of Object.entries(b1Keys)) {
    const img = new Image();
    img.src = src;
    directBoss1Images[k] = img;
  }
}

/**
 * Helper to draw a slice from `assets/ASSESTS_level04.jpeg` with proportional coordinate scaling
 * and a procedural fallback if the sprite sheet is not yet loaded.
 */
function drawLevel4Slice(
  ctx: CanvasRenderingContext2D,
  sheetImg: HTMLImageElement | null | undefined,
  slice: { sx: number; sy: number; sw: number; sh: number },
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fallbackFn?: (c: CanvasRenderingContext2D) => void,
) {
  const img =
    sheetImg && sheetImg.complete && sheetImg.naturalWidth > 0
      ? sheetImg
      : directLevel4SheetImg &&
        directLevel4SheetImg.complete &&
        directLevel4SheetImg.naturalWidth > 0
      ? directLevel4SheetImg
      : null;

  if (img) {
    const scaleX = img.naturalWidth / LEVEL4_SPRITE_SLICES.baseWidth;
    const scaleY = img.naturalHeight / LEVEL4_SPRITE_SLICES.baseHeight;
    ctx.drawImage(
      img,
      slice.sx * scaleX,
      slice.sy * scaleY,
      slice.sw * scaleX,
      slice.sh * scaleY,
      dx,
      dy,
      dw,
      dh,
    );
  } else if (fallbackFn) {
    fallbackFn(ctx);
  }
}

/**
 * Axis-Aligned Bounding Box (AABB) vs Circle collision resolution.
 * Pushes a circle of radius `r` at `(cx, cy)` out of rectangle `(rx - rw/2, ry - rh/2, rw, rh)`.
 */
function resolveCircleRectCollision(
  cx: number,
  cy: number,
  r: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
): { x: number; y: number; collided: boolean } {
  const halfW = rw / 2;
  const halfH = rh / 2;
  const closestX = Math.max(rx - halfW, Math.min(cx, rx + halfW));
  const closestY = Math.max(ry - halfH, Math.min(cy, ry + halfH));
  const dx = cx - closestX;
  const dy = cy - closestY;
  const distSq = dx * dx + dy * dy;

  if (distSq < r * r) {
    const dist = Math.sqrt(distSq);
    if (dist > 0.0001) {
      const overlap = r - dist;
      return {
        x: cx + (dx / dist) * overlap,
        y: cy + (dy / dist) * overlap,
        collided: true,
      };
    } else {
      // Center is inside rectangle: push out along nearest edge
      const leftPen = Math.abs(cx - (rx - halfW));
      const rightPen = Math.abs(rx + halfW - cx);
      const topPen = Math.abs(cy - (ry - halfH));
      const botPen = Math.abs(ry + halfH - cy);
      const minPen = Math.min(leftPen, rightPen, topPen, botPen);
      if (minPen === leftPen) return { x: rx - halfW - r, y: cy, collided: true };
      if (minPen === rightPen) return { x: rx + halfW + r, y: cy, collided: true };
      if (minPen === topPen) return { x: cx, y: ry - halfH - r, collided: true };
      return { x: cx, y: ry + halfH + r, collided: true };
    }
  }
  return { x: cx, y: cy, collided: false };
}

/**
 * Draws an image frame tinted with a solid color ONLY onto opaque pixels,
 * preventing any rectangular bounding box or outer fill artifacts on the main canvas.
 */
function drawTintedSprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  tintColor: string,
) {
  if (!offscreenTintCanvas || !offscreenTintCtx) {
    ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
    return;
  }
  if (offscreenTintCanvas.width !== sw || offscreenTintCanvas.height !== sh) {
    offscreenTintCanvas.width = sw;
    offscreenTintCanvas.height = sh;
  }
  offscreenTintCtx.imageSmoothingEnabled = true;
  offscreenTintCtx.imageSmoothingQuality = 'high';
  offscreenTintCtx.clearRect(0, 0, sw, sh);
  offscreenTintCtx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
  offscreenTintCtx.globalCompositeOperation = 'source-atop';
  offscreenTintCtx.fillStyle = tintColor;
  offscreenTintCtx.fillRect(0, 0, sw, sh);
  offscreenTintCtx.globalCompositeOperation = 'source-over';
  ctx.drawImage(offscreenTintCanvas, dx, dy, dw, dh);
}

const ASSETS_MANIFEST: Record<string, string> = {
  general_portrait: ASSET_GENERAL_PORTRAIT,
  helicopter: ASSET_HELICOPTER,
  new_asset_1793336106909: ASSET_HELICOPTER,
  play_button: ASSET_PLAY_BUTTON,
  new_asset_1793262208687: ASSET_PLAY_BUTTON,
  arena_background: 'assets/images/arena_background.png',
  arena_sewer_background: 'assets/images/arena_sewer_background.png',
  arena_mall_background: 'assets/images/arena_mall_background.png',
  level3_bridge: ASSET_LEVEL3_BRIDGE,
  new_asset_1793256386553: ASSET_LEVEL3_BRIDGE,
  level4_sheet: ASSET_LEVEL4_SHEET,
  player_hunter: ASSET_PLAYER_HUNTER,
  death_logo: ASSET_DEATH_LOGO,
  new_asset_1793252098091: ASSET_DEATH_LOGO,
  zombie_walker: 'assets/images/zombie_walker.png',
  zombie_sprinter: 'assets/images/zombie_sprinter.png',
  zombie_tank: 'assets/images/zombie_tank.png',
  obstacle_sandbags: 'assets/images/obstacle_sandbags.png',
  obstacle_wrecked_car: 'assets/images/obstacle_wrecked_car.png',
  pickup_medkit: 'assets/images/pickup_medkit.png',
  pickup_nuke: 'assets/images/pickup_nuke.png',
  pickup_rapid_fire: 'assets/images/pickup_rapid_fire.png',
  pickup_speed_boost: 'assets/images/pickup_speed_boost.png',
  pickup_xp_gem: 'assets/images/pickup_xp_gem.png',
  pickup_bio_shard: 'assets/images/pickup_bio_shard.png',
  item_grenade: 'assets/images/item_grenade.png',
  sentry_turret: 'assets/images/sentry_turret.png',
  sub_sawblade: 'assets/images/sub_sawblade.png',
  fx_explosion: 'assets/images/fx_explosion.png',
  fx_smoke: 'assets/images/fx_smoke.png',
  game_over_cop_car: 'assets/images/game_over_cop_car.png',
  new_asset_1793149996337_walk: 'assets/images/new_asset_1793149996337_walk.png',
  new_asset_1793149996337_idle: 'assets/images/new_asset_1793149996337_idle.png',
  new_asset_1793149996337_run: 'assets/images/new_asset_1793149996337_run.png',
  new_asset_1793149996337_jump: 'assets/images/new_asset_1793149996337_jump.png',
  new_asset_1793150802401_walk: 'assets/images/new_asset_1793150802401_walk.png',
  new_asset_1793150802401_idle: 'assets/images/new_asset_1793150802401_idle.png',
  new_asset_1793150802401_run: 'assets/images/new_asset_1793150802401_run.png',
  new_asset_1793150802401_jump: 'assets/images/new_asset_1793150802401_jump.png',
  assault_rifle: ASSET_ASSAULT_RIFLE,
  shotgun: ASSET_SHOTGUN,
  ray_gun: ASSET_RAY_GUN,
  armor: ASSET_ARMOR,
  magnet: ASSET_MAGNET,
  boots: ASSET_BOOTS,
  toxic_acid: ASSET_TOXIC_ACID,
  mortar: ASSET_MORTAR,
  clipboard: ASSET_CLIPBOARD,
  new_asset_1793246372043: ASSET_ASSAULT_RIFLE,
  new_asset_1793246110633: ASSET_SHOTGUN,
  new_asset_1793246548489: ASSET_RAY_GUN,
  new_asset_1793246911512: ASSET_ARMOR,
  new_asset_1793247948476: ASSET_MAGNET,
  new_asset_1793248307429: ASSET_BOOTS,
  new_asset_1793249229279: ASSET_TOXIC_ACID,
  new_asset_1793250582645: ASSET_MORTAR,
  new_asset_1793249505737: ASSET_CLIPBOARD,
  new_asset_1793257875045_idle: BOSS3_SPRITES.idle,
  new_asset_1793257875045_walk: BOSS3_SPRITES.walk,
  new_asset_1793257875045_run: BOSS3_SPRITES.run,
  new_asset_1793257875045_attack: BOSS3_SPRITES.attack,
  new_asset_1793257875045_hurt: BOSS3_SPRITES.hurt,
  new_asset_1793257875045_death: BOSS3_SPRITES.death,
  new_asset_1793257875045: 'assets/images/new_asset_1793257875045.png',
  level3_boss: 'assets/images/new_asset_1793257875045.png',
  boss3_idle: BOSS3_SPRITES.idle,
  boss3_walk: BOSS3_SPRITES.walk,
  boss3_run: BOSS3_SPRITES.run,
  boss3_attack: BOSS3_SPRITES.attack,
  boss3_hurt: BOSS3_SPRITES.hurt,
  boss3_death: BOSS3_SPRITES.death,
  new_asset_1793577209358_idle: BOSS1_SPRITES.idle,
  new_asset_1793577209358_walk: BOSS1_SPRITES.walk,
  new_asset_1793577209358_run: BOSS1_SPRITES.run,
  new_asset_1793577209358_attack: BOSS1_SPRITES.attack,
  new_asset_1793577209358_hurt: BOSS1_SPRITES.hurt,
  new_asset_1793577209358_death: BOSS1_SPRITES.death,
  new_asset_1793577209358_jump: BOSS1_SPRITES.jump,
  new_asset_1793577209358: BOSS1_SPRITES.composite,
  boss1_idle: BOSS1_SPRITES.idle,
  boss1_walk: BOSS1_SPRITES.walk,
  boss1_run: BOSS1_SPRITES.run,
  boss1_attack: BOSS1_SPRITES.attack,
  boss1_hurt: BOSS1_SPRITES.hurt,
  boss1_death: BOSS1_SPRITES.death,
  boss1_jump: BOSS1_SPRITES.jump,
  boss1_composite: BOSS1_SPRITES.composite,
  level1_boss: BOSS1_SPRITES.composite,
  jen_idle: JEN_SPRITES.idle,
  jen_walk: JEN_SPRITES.walk,
  jen_run: JEN_SPRITES.run,
  jen_jump: JEN_SPRITES.jump,
  player_jen: JEN_SPRITES.composite,
  new_asset_1793340604925_idle: JEN_SPRITES.idle,
  new_asset_1793340604925_walk: JEN_SPRITES.walk,
  new_asset_1793340604925_run: JEN_SPRITES.run,
  new_asset_1793340604925_jump: JEN_SPRITES.jump,
  new_asset_1793340604925: JEN_SPRITES.composite,
  duke_idle: DUKE_SPRITES.idle,
  duke_walk: DUKE_SPRITES.walk,
  duke_run: DUKE_SPRITES.run,
  duke_jump: DUKE_SPRITES.jump,
  player_duke: DUKE_SPRITES.composite,
  new_asset_1793341979147_idle: DUKE_SPRITES.idle,
  new_asset_1793341979147_walk: DUKE_SPRITES.walk,
  new_asset_1793341979147_run: DUKE_SPRITES.run,
  new_asset_1793341979147_jump: DUKE_SPRITES.jump,
  new_asset_1793341979147: DUKE_SPRITES.composite,
};

type WeaponType = 'rifle' | 'shotgun' | 'laser';
type EvolutionType = 'storm_gatling' | 'flak_cannon' | 'prismatic_deathray';
type SubWeaponType = 'sawblades' | 'mortar' | 'turret';
type PassiveType = 'swift_boots' | 'magnetic_coil' | 'nanite_armor';

type ZombieType = 'walker' | 'sprinter' | 'tank' | 'spitter' | 'leaper' | 'riot';

interface UpgradeCard {
  id: string;
  iconId: string;
  title: string;
  subtitle: string;
  type: 'weapon' | 'subweapon' | 'passive' | 'evolution';
  rarity: 'common' | 'rare' | 'epic' | 'legendary';
  currentLevelLabel: string;
  nextLevelPreview: string;
  description: string;
  action: () => void;
}

const SAVE_STORAGE_KEY = 'outbreak_hunter_save_v1';

export type AttributeKey = 'power' | 'health' | 'armor' | 'aid' | 'learning';

export interface CoreAttributes {
  power: number;
  health: number;
  armor: number;
  aid: number;
  learning: number;
}

export interface SurvivalMilestones {
  s1_3min: boolean;
  s1_8min: boolean;
  s1_complete: boolean;
  s2_3min: boolean;
  s2_8min: boolean;
  s2_complete: boolean;
  s3_3min: boolean;
  s3_8min: boolean;
  s3_complete: boolean;
  s4_3min: boolean;
  s4_8min: boolean;
  s4_complete: boolean;
}

export interface DailyMission {
  id: string;
  title: string;
  description: string;
  target: number;
  current: number;
  rewardShards: number;
  claimed: boolean;
}

const DEFAULT_DAILY_MISSIONS: DailyMission[] = [
  {
    id: 'mission_kills',
    title: 'Eliminate 150 Mutants',
    description: 'Slay 150 zombies in combat operations across any sector.',
    target: 150,
    current: 0,
    rewardShards: 60,
    claimed: false,
  },
  {
    id: 'mission_survival',
    title: 'Survive for 3 Minutes',
    description: 'Withstand mutant assault waves for 180 seconds in combat.',
    target: 180,
    current: 0,
    rewardShards: 40,
    claimed: false,
  },
  {
    id: 'mission_weapons',
    title: 'Munitions Mastery',
    description: 'Fire equipped kinetic, energy weapons, or deploy grenades 250 times.',
    target: 250,
    current: 0,
    rewardShards: 50,
    claimed: false,
  },
  {
    id: 'mission_boss',
    title: 'Eliminate Sector Boss',
    description: 'Defeat a sector Gate Boss (Goliath Brute, Chem-Behemoth, or Bridge Abomination).',
    target: 1,
    current: 0,
    rewardShards: 100,
    claimed: false,
  },
];

interface MetaSaveData {
  bioShards: number;
  attributes: CoreAttributes;
  highestStageReached: number;
  totalCareerKills: number;
  highestWaveReached: number;
  survivalMilestones: SurvivalMilestones;
  bestSurvivalTime: {
    stage1: number;
    stage2: number;
    stage3: number;
    stage4: number;
  };
  dailyMissions: DailyMission[];
}

interface DeathSummary {
  stage: number;
  wave: number;
  kills: number;
  xp: number;
  shards: number;
}

const ATTRIBUTE_UPGRADE_COSTS = [40, 80, 150, 300, 500, 800, 1200, 1800, 2600, 3600];

function loadMetaSave(): MetaSaveData {
  try {
    const raw = localStorage.getItem(SAVE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const savedMissions: DailyMission[] = Array.isArray(parsed.dailyMissions)
        ? DEFAULT_DAILY_MISSIONS.map((dm) => {
            const match = parsed.dailyMissions.find((m: any) => m?.id === dm.id);
            return match
              ? {
                  ...dm,
                  current: Math.min(dm.target, Math.max(0, Number(match.current) || 0)),
                  claimed: Boolean(match.claimed),
                }
              : dm;
          })
        : DEFAULT_DAILY_MISSIONS;

      return {
        bioShards: Math.max(0, Number(parsed.bioShards) || 0),
        attributes: {
          power: Math.min(10, Math.max(0, Number(parsed.attributes?.power) || 0)),
          health: Math.min(10, Math.max(0, Number(parsed.attributes?.health) || 0)),
          armor: Math.min(10, Math.max(0, Number(parsed.attributes?.armor) || 0)),
          aid: Math.min(10, Math.max(0, Number(parsed.attributes?.aid) || 0)),
          learning: Math.min(10, Math.max(0, Number(parsed.attributes?.learning) || 0)),
        },
        highestStageReached: Math.max(1, Math.min(4, Number(parsed.highestStageReached) || 1)),
        totalCareerKills: Math.max(0, Number(parsed.totalCareerKills) || 0),
        highestWaveReached: Math.max(1, Number(parsed.highestWaveReached) || 1),
        survivalMilestones: {
          s1_3min: Boolean(parsed.survivalMilestones?.s1_3min),
          s1_8min: Boolean(parsed.survivalMilestones?.s1_8min),
          s1_complete: Boolean(parsed.survivalMilestones?.s1_complete),
          s2_3min: Boolean(parsed.survivalMilestones?.s2_3min),
          s2_8min: Boolean(parsed.survivalMilestones?.s2_8min),
          s2_complete: Boolean(parsed.survivalMilestones?.s2_complete),
          s3_3min: Boolean(parsed.survivalMilestones?.s3_3min),
          s3_8min: Boolean(parsed.survivalMilestones?.s3_8min),
          s3_complete: Boolean(parsed.survivalMilestones?.s3_complete),
          s4_3min: Boolean(parsed.survivalMilestones?.s4_3min),
          s4_8min: Boolean(parsed.survivalMilestones?.s4_8min),
          s4_complete: Boolean(parsed.survivalMilestones?.s4_complete),
        },
        bestSurvivalTime: {
          stage1: Math.max(0, Number(parsed.bestSurvivalTime?.stage1) || 0),
          stage2: Math.max(0, Number(parsed.bestSurvivalTime?.stage2) || 0),
          stage3: Math.max(0, Number(parsed.bestSurvivalTime?.stage3) || 0),
          stage4: Math.max(0, Number(parsed.bestSurvivalTime?.stage4) || 0),
        },
        dailyMissions: savedMissions,
      };
    }
  } catch (e) {
    console.warn('Failed to load outbreak save:', e);
  }
  return {
    bioShards: 0,
    attributes: { power: 0, health: 0, armor: 0, aid: 0, learning: 0 },
    highestStageReached: 1,
    totalCareerKills: 0,
    highestWaveReached: 1,
    survivalMilestones: {
      s1_3min: false,
      s1_8min: false,
      s1_complete: false,
      s2_3min: false,
      s2_8min: false,
      s2_complete: false,
      s3_3min: false,
      s3_8min: false,
      s3_complete: false,
      s4_3min: false,
      s4_8min: false,
      s4_complete: false,
    },
    bestSurvivalTime: {
      stage1: 0,
      stage2: 0,
      stage3: 0,
      stage4: 0,
    },
    dailyMissions: DEFAULT_DAILY_MISSIONS,
  };
}

function saveMetaSave(data: MetaSaveData) {
  try {
    localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(data));
  } catch (e) {
    console.warn('Failed to persist outbreak save:', e);
  }
}

interface Obstacle {
  id: string;
  type:
    | 'car'
    | 'kiosk'
    | 'planter'
    | 'cart'
    | 'sandbag'
    | 'roadblock'
    | 'train_bent'
    | 'train_horiz'
    | 'train_front'
    | 'subway_stairs'
    | 'subway_bench';
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  isAABB?: boolean;
}

// Level 4 Interactable Power Terminal Entity
export interface PowerTerminal {
  id: string;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  stage: 1 | 2 | 3; // 1 = Off, 2 = Active/Connected (flickering wiring), 3 = Powered On (bright green)
  hackProgress: number; // 0 to 3.0 seconds
  maxHackTime: number; // 3.0 seconds
  flickerTimer: number;
}

// Level 4 Deployable Barricade Entity (Destructible Chokepoint Obstacle)
export interface DeployableBarricade {
  id: number;
  variant: 'sandbag_wire' | 'sandbag_planks' | 'wood_fence' | 'scrap_metal';
  x: number;
  y: number;
  w: number;
  h: number;
  radius: number;
  hp: number;
  maxHp: number;
  hitFlash: number;
}

// Level 4 Deployable Auto-Turret Entity
export interface DeployableAutoTurret {
  id: number;
  x: number;
  y: number;
  radius: number;
  angle: number;
  range: number; // 300px radius
  fireCooldown: number;
  shootAnimTimer: number;
  frameIndex: number;
  hp: number;
  maxHp: number;
}

interface Zombie {
  id: number;
  type: ZombieType;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  speed: number;
  damage: number;
  radius: number;
  hitFlash: number;
  animTimer?: number;
  isElite?: boolean;
  attackCooldown?: number;
  isAttacking?: boolean;
  attackAnimTimer?: number;
  attackDuration?: number;
  attackAngle?: number;
  hasDealtAttackDamage?: boolean;
  leapState?: 'stalk' | 'telegraph' | 'leaping' | 'recovery';
  leapTimer?: number;
  leapTargetX?: number;
  leapTargetY?: number;
  leapStartX?: number;
  leapStartY?: number;
  shieldHp?: number;
  maxShieldHp?: number;
  hasShield?: boolean;
  attackingBarricadeId?: number | null;
}

interface Boss {
  id: number;
  name: string;
  level: number;
  wave: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  hp: number;
  maxHp: number;
  radius: number;
  hitFlash: number;
  speed: number;
  state:
    | 'chase'
    | 'telegraph'
    | 'charge'
    | 'pound'
    | 'spit'
    | 'summon'
    | 'mortar_barrage'
    | 'stun'
    | 'melee_windup'
    | 'melee_eating'
    | 'parasite_strike'
    | 'death';
  stateTimer: number;
  attackCooldown: number;
  chargeStartX: number;
  chargeStartY: number;
  chargeTargetX: number;
  chargeTargetY: number;
  chargeAngle: number;
  colorTheme: string;
  // Animated Spritesheet & Combat States
  animState?: 'idle' | 'walk' | 'run' | 'attack' | 'hurt' | 'death';
  animTimer?: number;
  hurtTimer?: number;
  isDying?: boolean;
  deathTimer?: number;
  isMeleeAttacking?: boolean;
  meleeAnimTimer?: number;
  meleeDuration?: number;
  hasDealtMeleeDamage?: boolean;
  specialCooldown?: number;
  entranceTimer?: number;
  facingLeft?: boolean;
  // Level 1 Boss Parasite Strike & Melee Brain Eat
  parasiteTether?: {
    active: boolean;
    phase: 'extend' | 'retract';
    timer: number;
    maxDuration: number;
    targetX: number;
    targetY: number;
    tipX: number;
    tipY: number;
    hasHitPlayer: boolean;
  };
  windupTimer?: number;
}

interface Corpse {
  x: number;
  y: number;
  facingLeft: boolean;
  level: number;
  frameIndex: number;
}

interface Shockwave {
  id: number;
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  speed: number;
  damage: number;
  hasHitPlayer: boolean;
  color: string;
}

interface EnemyProjectile {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  color: string;
  life: number;
  isSpit?: boolean;
  isMortar?: boolean;
}

interface AcidPool {
  id: number;
  x: number;
  y: number;
  radius: number;
  life: number;
  maxLife: number;
  damageCooldown: number;
}

interface BulletTrailNode {
  x: number;
  y: number;
  alpha: number;
}

interface Bullet {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  penetration: number;
  rangeLeft: number;
  color: string;
  radius: number;
  weaponType?: 'rifle' | 'shotgun' | 'laser';
  isFlak?: boolean;
  isLightning?: boolean;
  trail?: BulletTrailNode[];
}

interface MuzzleFlash {
  id: number;
  x: number;
  y: number;
  angle: number;
  type: 'rifle' | 'shotgun' | 'ray';
  life: number;
  maxLife: number;
}

interface SparkParticle {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  color: string;
  life: number;
  maxLife: number;
  radius: number;
  isElectric?: boolean;
}

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
  size: number;
  type?: 'dot' | 'explosion' | 'smoke' | 'slash';
  rotation?: number;
  scale?: number;
  isSmokeSignal?: boolean;
}

interface BloodDroplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  life: number;
  maxLife: number;
  color: string;
}

interface FloatingText {
  id: number;
  text: string;
  x: number;
  y: number;
  color: string;
  life: number;
  maxLife: number;
}

interface Pickup {
  id: number;
  type: 'xp' | 'medkit' | 'speed_boost' | 'rapid_fire' | 'nuke' | 'bio_shard';
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  xpValue?: number;
  isLarge?: boolean;
  isEliteGem?: boolean;
}

interface LevelVictorySummary {
  level: number;
  kills: number;
  xpEarned: number;
  survivalTime: number;
  bioShardsHarvested: number;
  nextSectorReady: boolean;
}

interface Grenade {
  id: number;
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  x: number;
  y: number;
  fuseTimer: number;
  maxFuse: number;
  exploded: boolean;
}

interface Turret {
  x: number;
  targetY: number;
  currentY: number;
  fallVy: number;
  grounded: boolean;
  angle: number;
  fireCooldown: number;
  duration: number;
  muzzleFlash?: number;
}

interface MortarShell {
  startX: number;
  startY: number;
  targetX: number;
  targetY: number;
  x: number;
  y: number;
  timer: number;
  duration: number;
}

// Cinematic Level Transition Controller
interface TransitionController {
  active: boolean;
  stage: 'slowmo' | 'apc_breach' | 'fade_black' | 'fade_in';
  timer: number;
  apcX: number;
  apcY: number;
  fadeAlpha: number;
  bannerText: string;
  subText: string;
  debris: Array<{x: number; y: number; vx: number; vy: number; rot: number; size: number; color: string}>;
}

// Military Extraction Helicopter Flight Controller
interface HelicopterFlight {
  active: boolean;
  phase: 'intro' | 'outro';
  subState: 'fly_in' | 'hover_action' | 'fly_away';
  timer: number;
  x: number;
  y: number;
  groundX: number;
  groundY: number;
  altitude: number; // 0 (ground level) to 1.0 (sky high)
  bankAngle: number;
  rotorAngle: number;
  playerBoarded: boolean;
  playerHoistProgress: number; // 0 to 1
  flareTimer: number;
  pendingSummary: LevelVictorySummary | null;
}

// ============================================================================
// BIO-SHARD SPRITE ICON (AUTHENTIC SPRITE DISPLAY COMPONENT)
// ============================================================================
function BioShardIcon({
  className = 'w-4 h-6',
  alt = 'Bio-Shard',
}: {
  className?: string;
  alt?: string;
}) {
  return (
    <img
      src="assets/images/pickup_bio_shard.png"
      alt={alt}
      className={`object-contain drop-shadow-[0_0_8px_rgba(192,132,252,0.85)] inline-block select-none pointer-events-none ${className}`}
      loading="eager"
    />
  );
}

// Tactical High-Tech Combat Armor Icon using newly added armor asset
function ArmorUpgradeIcon({
  className = 'w-6 h-6',
}: {
  className?: string;
}) {
  return (
    <img
      src={ASSET_ARMOR}
      alt="Armor Upgrades"
      className={`object-contain filter drop-shadow-[0_2px_8px_rgba(234,179,8,0.4)] select-none pointer-events-none inline-block ${className}`}
      loading="eager"
    />
  );
}

const MilitaryVestUpgradeIcon = ArmorUpgradeIcon;

// ============================================================================
// CRT MONITOR LEVEL DISPLAY & SURVIVOR DIORAMA (SCREENSHOT1 TITLE SCREEN)
// ============================================================================
function StageDiorama({
  stage,
  assets,
  selectedOperator = 'duke',
}: {
  stage: 1 | 2 | 3 | 4;
  assets: Record<string, HTMLImageElement | null>;
  selectedOperator?: 'jen' | 'duke';
}) {
  const stageBgSrc =
    stage === 1
      ? (assets['arena_background']?.src || 'assets/images/arena_background.png')
      : stage === 2
      ? (assets['arena_mall_background']?.src || 'assets/images/arena_mall_background.png')
      : stage === 3
      ? (assets['level3_bridge']?.src || assets['new_asset_1793256386553']?.src || 'assets/images/new_asset_1793256386553.png')
      : (assets['level4_sheet']?.src || ASSET_LEVEL4_SHEET);

  const stageTitle =
    stage === 1
      ? 'STAGE 1: RUINED CROSSROADS'
      : stage === 2
      ? 'STAGE 2: OVERRUN SHOPPING MALL'
      : stage === 3
      ? 'STAGE 3: HIGHWAY BRIDGE GAUNTLET'
      : 'STAGE 4: SUBWAY TRANSIT HUB';

  return (
    <div className="relative w-full h-56 sm:h-64 flex items-center justify-center overflow-hidden select-none bg-black">
      {/* 1. Detailed Stage Artwork Background Picture - Expands edge-to-edge */}
      <img
        key={`stage-bg-${stage}`}
        src={stageBgSrc}
        alt={stageTitle}
        className="absolute inset-0 w-full h-full object-cover transition-opacity duration-300 opacity-90 filter brightness-[0.88] contrast-115 rounded-md block"
      />

      {/* 2. Tactical Gradient & Vignette Overlays */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-black/60 pointer-events-none" />
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,transparent_30%,rgba(0,0,0,0.8)_100%)] pointer-events-none" />

      {/* 3. Viewfinder Corner Overlays & Reticle */}
      <div className="absolute inset-2 pointer-events-none border border-white/10 rounded-lg">
        <div className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-emerald-400" />
        <div className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-emerald-400" />
        <div className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-emerald-400" />
        <div className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-emerald-400" />
      </div>

      {/* 6. Ground Tactical Holographic Footing Platform */}
      <div className="absolute inset-x-8 bottom-3 h-12 pointer-events-none flex items-center justify-center">
        <svg viewBox="0 0 400 60" className="w-full h-full opacity-60">
          <defs>
            <linearGradient id="hologramGrid" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="transparent" />
              <stop offset="20%" stopColor="#10b981" />
              <stop offset="50%" stopColor="#06b6d4" />
              <stop offset="80%" stopColor="#10b981" />
              <stop offset="100%" stopColor="transparent" />
            </linearGradient>
          </defs>
          <ellipse cx="200" cy="30" rx="180" ry="22" fill="rgba(0,0,0,0.6)" stroke="url(#hologramGrid)" strokeWidth="1.5" />
          <ellipse cx="200" cy="30" rx="140" ry="16" fill="rgba(16,185,129,0.06)" stroke="rgba(16,185,129,0.3)" strokeWidth="1" strokeDasharray="6,4" />
          <line x1="80" y1="30" x2="320" y2="30" stroke="rgba(56,189,248,0.35)" strokeWidth="1" strokeDasharray="8,4" />
        </svg>
      </div>

      {/* 7. Foreground Diorama: Survivor Hunter & Allies / Lurking Mutants */}
      <div className="absolute inset-x-0 bottom-2 flex items-end justify-center pointer-events-none z-10 px-4">
        {/* Left: Autonomous Sentry Turret */}
        <div className="relative mb-2 -mr-3 z-10 flex flex-col items-center">
          <div className="w-12 h-12 sm:w-14 sm:h-14 drop-shadow-[0_10px_14px_rgba(0,0,0,0.95)]">
            {assets['sentry_turret'] ? (
              <img
                src={assets['sentry_turret'].src}
                alt="Sentry Turret"
                className="w-full h-full object-contain"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-emerald-600 border border-emerald-400" />
            )}
          </div>
          <div className="w-11 h-2.5 bg-black/75 rounded-full blur-[1px] -mt-1" />
        </div>

        {/* Center: Selected Operative (Jen or Duke) with Breathing Idle Animation */}
        <div className="relative z-20 flex flex-col items-center mx-3 animate-heroIdle">
          <div className="w-20 h-28 sm:w-24 sm:h-32 drop-shadow-[0_14px_24px_rgba(0,0,0,0.98)] flex items-end justify-center">
            {selectedOperator === 'duke' ? (
              assets['duke_idle'] || assets['new_asset_1793341979147_idle'] ? (
                <div className="w-20 h-20 sm:w-24 sm:h-24 overflow-hidden relative flex items-center justify-center">
                  <img
                    src={(assets['duke_idle'] || assets['new_asset_1793341979147_idle'])!.src}
                    alt="Duke Vance"
                    className="absolute left-0 top-0 h-full max-w-none"
                    style={{ width: '400%' }}
                  />
                </div>
              ) : assets['player_hunter'] ? (
                <img
                  src={assets['player_hunter'].src}
                  alt="Duke Vance"
                  className="w-full h-full object-contain filter contrast-115 drop-shadow-[0_4px_10px_rgba(0,0,0,0.9)]"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-cyan-600 border-2 border-white" />
              )
            ) : (
              assets['jen_idle'] || assets['new_asset_1793340604925_idle'] ? (
                <div className="w-20 h-20 sm:w-24 sm:h-24 overflow-hidden relative flex items-center justify-center">
                  <img
                    src={(assets['jen_idle'] || assets['new_asset_1793340604925_idle'])!.src}
                    alt="Jen Cross"
                    className="absolute left-0 top-0 h-full max-w-none"
                    style={{ width: '400%' }}
                  />
                </div>
              ) : assets['player_hunter'] ? (
                <img
                  src={assets['player_hunter'].src}
                  alt="Jen Cross"
                  className="w-full h-full object-contain filter contrast-115 drop-shadow-[0_4px_10px_rgba(0,0,0,0.9)]"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-emerald-500 border-2 border-white" />
              )
            )}
          </div>
          <div className="w-16 h-3 bg-black/85 rounded-full blur-[2px] -mt-1" />
          <span className="text-[9px] font-mono font-black text-amber-300 bg-slate-950/90 border border-amber-500/80 px-2 py-0.5 rounded-full mt-0.5">
            {selectedOperator === 'duke' ? 'DUKE' : 'JEN'}
          </span>
        </div>

        {/* Right: Lurking Mutant / Zombie Walker */}
        <div className="relative mb-2 -ml-3 z-10 flex flex-col items-center">
          <div className="w-14 h-16 sm:w-16 sm:h-18 drop-shadow-[0_10px_14px_rgba(0,0,0,0.95)]">
            {stage === 3 && assets['new_asset_1793257875045_idle'] ? (
              <img
                src={assets['new_asset_1793257875045_idle'].src}
                alt="Mutant"
                className="w-full h-full object-contain scale-x-[-1]"
              />
            ) : assets['zombie_walker'] ? (
              <img
                src={assets['zombie_walker'].src}
                alt="Zombie Walker"
                className="w-full h-full object-contain scale-x-[-1]"
              />
            ) : (
              <div className="w-10 h-10 rounded-full bg-lime-600" />
            )}
          </div>
          <div className="w-12 h-2.5 bg-black/75 rounded-full blur-[1px] -mt-1" />
        </div>
      </div>
    </div>
  );
}
function UpgradeCardIcon({iconId}: {iconId: string}) {
  switch (iconId) {
    case 'rifle':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_ASSAULT_RIFLE}
            alt="Assault Rifle"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'shotgun':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_SHOTGUN}
            alt="Combat Shotgun"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'laser':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_RAY_GUN}
            alt="Energy Ray-Gun"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'boots':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_BOOTS}
            alt="Swift Boots"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_12px_rgba(16,185,129,0.7)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'acid':
    case 'toxic_acid':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_TOXIC_ACID}
            alt="Toxic Acid"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_12px_rgba(34,197,94,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'magnet':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_MAGNET}
            alt="Magnetic Coil"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_12px_rgba(56,189,248,0.7)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'armor':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_ARMOR}
            alt="Tactical Nanite Armor"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_10px_rgba(0,0,0,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'sawblade':
      return (
        <div className="w-24 h-24 flex items-center justify-center p-1">
          <img
            src="assets/images/sub_sawblade.png"
            alt="Orbital Sawblade"
            className="w-full h-full object-contain filter drop-shadow-[0_6px_12px_rgba(0,0,0,0.85)] select-none pointer-events-none animate-spin"
            style={{ animationDuration: '4s' }}
          />
        </div>
      );
    case 'mortar':
      return (
        <div className="w-24 h-20 flex items-center justify-center p-1">
          <img
            src={ASSET_MORTAR}
            alt="Auto-Mortar"
            className="w-full h-full object-contain filter drop-shadow-[0_4px_12px_rgba(249,115,22,0.8)] select-none pointer-events-none"
            loading="eager"
          />
        </div>
      );
    case 'turret':
      return (
        <div className="w-24 h-24 flex items-center justify-center p-1">
          <img
            src="assets/images/sentry_turret.png"
            alt="Sentry Turret"
            className="w-full h-full object-contain filter drop-shadow-[0_6px_12px_rgba(0,0,0,0.85)] select-none pointer-events-none"
          />
        </div>
      );
    case 'evo_gatling':
      return (
        <svg viewBox="0 0 80 60" className="w-20 h-16 drop-shadow-md">
          {/* Rotary barrels */}
          <rect x="20" y="24" width="46" height="14" fill="#0f172a" stroke="#38bdf8" strokeWidth="2" />
          <circle cx="20" cy="31" r="12" fill="#0284c7" stroke="#bae6fd" strokeWidth="2" />
          {/* Lightning Arcs */}
          <path d="M38 12 L44 26 L38 28 L48 48" fill="none" stroke="#facc15" strokeWidth="2.5" />
        </svg>
      );
    case 'evo_flak':
      return (
        <svg viewBox="0 0 80 60" className="w-20 h-16 drop-shadow-md">
          {/* Heavy Cannon */}
          <path d="M16 40 L28 20 L58 20 L76 26 L76 36 L52 38 L24 48 Z" fill="#b45309" stroke="#f59e0b" strokeWidth="2" />
          {/* Detonation Burst */}
          <polygon points="76,20 86,28 82,34 94,36 82,42 86,50 76,44" fill="#ef4444" stroke="#facc15" strokeWidth="1.5" />
        </svg>
      );
    case 'evo_deathray':
      return (
        <svg viewBox="0 0 80 60" className="w-20 h-16 drop-shadow-md">
          {/* Refractive Prism */}
          <polygon points="36,14 62,30 36,46" fill="#7e22ce" stroke="#c084fc" strokeWidth="2" />
          <line x1="62" y1="30" x2="80" y2="18" stroke="#f43f5e" strokeWidth="3" />
          <line x1="62" y1="30" x2="86" y2="30" stroke="#a855f7" strokeWidth="4" />
          <line x1="62" y1="30" x2="80" y2="42" stroke="#06b6d4" strokeWidth="3" />
        </svg>
      );
    case 'emergency':
    default:
      return (
        <svg viewBox="0 0 80 60" className="w-20 h-16 drop-shadow-md">
          <rect x="18" y="16" width="44" height="32" rx="4" fill="#15803d" stroke="#4ade80" strokeWidth="2" />
          <rect x="36" y="22" width="8" height="20" fill="#ffffff" />
          <rect x="30" y="28" width="20" height="8" fill="#ffffff" />
          <circle cx="56" cy="38" r="4" fill="#f59e0b" />
        </svg>
      );
  }
}

// ============================================================================
// ANIMATED END-OF-LEVEL PROGRESSION GUI (TICKING ROLL-UP STATS)
// ============================================================================
function EndOfLevelSummaryModal({
  summary,
  bankedShards,
  onProceed,
  onOpenArmory,
  onReturnToMenu,
}: {
  summary: LevelVictorySummary;
  bankedShards: number;
  onProceed: () => void;
  onOpenArmory: () => void;
  onReturnToMenu?: () => void;
}) {
  const [animatedKills, setAnimatedKills] = useState(0);
  const [animatedXp, setAnimatedXp] = useState(0);
  const [animatedTime, setAnimatedTime] = useState(0);
  const [animatedShards, setAnimatedShards] = useState(0);
  const [countingDone, setCountingDone] = useState(false);

  useEffect(() => {
    const startTime = performance.now();
    const duration = 1400; // 1.4s roll-up

    let reqId = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - progress, 3);

      setAnimatedKills(Math.round(summary.kills * ease));
      setAnimatedXp(Math.round(summary.xpEarned * ease));
      setAnimatedTime(Math.round(summary.survivalTime * ease));
      setAnimatedShards(Math.round(summary.bioShardsHarvested * ease));

      if (progress < 1) {
        reqId = requestAnimationFrame(tick);
      } else {
        setCountingDone(true);
      }
    };

    reqId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(reqId);
  }, [summary]);

  const isSector1 = summary.level === 1;
  const isSector2 = summary.level === 2;
  const isSector3 = summary.level === 3;

  return (
    <MenuOverlay tone="victory" zIndex={60}>
      <div className="w-full max-w-lg bg-gradient-to-b from-slate-900 via-slate-950 to-slate-950 border-2 border-emerald-500 rounded-3xl p-6 shadow-2xl text-center flex flex-col items-center">
        {/* Sector Clear Badge */}
        <div className="flex items-center gap-2 bg-emerald-950 border border-emerald-500 px-4 py-1.5 rounded-full mb-3 shadow-lg">
          <Sparkles className="text-emerald-400 animate-spin" size={18} />
          <span className="text-xs font-mono font-black text-emerald-300 uppercase tracking-widest">
            MISSION COMPLETE
          </span>
        </div>

        <h2 className="text-3xl font-black font-mono text-white mb-1">
          {isSector1
            ? 'GOLIATH BRUTE NEUTRALIZED'
            : isSector2
            ? 'CHEM-BEHEMOTH PURGED'
            : isSector3
            ? 'BRIDGE ABOMINATION PURGED'
            : 'SUBWAY TRANSIT HUB SECURED'}
        </h2>
        <p className="text-xs text-slate-400 mb-5">
          Combat operation victory assessment & bio-hazard sample retrieval
        </p>

        {/* Ticking Slot-Machine Statistics Grid */}
        <div className="grid grid-cols-2 gap-3 w-full mb-5">
          <div className="bg-slate-900/90 border border-slate-800 p-3.5 rounded-2xl flex flex-col items-center shadow-inner">
            <span className="text-[11px] font-mono text-slate-400 uppercase font-bold mb-1">
              Zombies Eliminated
            </span>
            <span className="text-2xl font-black font-mono text-emerald-400">
              {animatedKills.toLocaleString()}
            </span>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 p-3.5 rounded-2xl flex flex-col items-center shadow-inner">
            <span className="text-[11px] font-mono text-slate-400 uppercase font-bold mb-1 flex items-center gap-1.5">
              <img src="assets/images/pickup_xp_gem.png" className="w-4 h-4 object-contain inline-block" alt="XP" />
              <span>Combat XP Harvested</span>
            </span>
            <span className="text-2xl font-black font-mono text-cyan-400">
              +{animatedXp.toLocaleString()}
            </span>
          </div>

          <div className="bg-slate-900/90 border border-slate-800 p-3.5 rounded-2xl flex flex-col items-center shadow-inner">
            <span className="text-[11px] font-mono text-slate-400 uppercase font-bold mb-1">
              Survival Time
            </span>
            <span className="text-2xl font-black font-mono text-amber-400">
              {formatTime(animatedTime)}
            </span>
          </div>

          <div className="bg-purple-950/40 border border-purple-600/70 p-3.5 rounded-2xl flex flex-col items-center shadow-inner">
            <span className="text-[11px] font-mono text-purple-300 uppercase font-bold mb-1 flex items-center gap-1.5">
              <BioShardIcon className="w-3.5 h-5" />
              <span>Bio-Shards Harvested</span>
            </span>
            <div className="flex items-center gap-1.5">
              <span className="text-2xl font-black font-mono text-purple-300">
                +{animatedShards}
              </span>
              <BioShardIcon className="w-5 h-7" />
            </div>
          </div>
        </div>

        {/* Total Banked Bio-Shards Badge */}
        <div className="w-full bg-slate-900/80 border border-slate-800 rounded-xl px-4 py-2 flex items-center justify-between mb-5">
          <span className="text-xs font-mono text-slate-300 font-bold flex items-center gap-1.5">
            <BioShardIcon className="w-3.5 h-5" />
            <span>Total Banked Bio-Shards:</span>
          </span>
          <span className="text-sm font-mono font-black text-purple-400 flex items-center gap-1.5">
            <span>{bankedShards}</span>
            <BioShardIcon className="w-4 h-6" />
          </span>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col gap-2.5 w-full">
          <div className="flex flex-col sm:flex-row gap-3 w-full">
            <button
              onClick={() => onOpenArmory?.()}
              className="flex-1 py-3 px-4 rounded-xl bg-purple-900/80 hover:bg-purple-800 border-2 border-purple-500 text-purple-100 font-mono font-black text-xs sm:text-sm tracking-wider shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2">
              <MilitaryVestUpgradeIcon className="w-5 h-5 text-emerald-400" />
              <span>UPGRADE STATION</span>
            </button>

            <button
              onClick={() => onProceed?.()}
              className="flex-1 py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-mono font-black text-xs sm:text-sm tracking-wider shadow-lg transition-all active:scale-95 flex items-center justify-center gap-2">
              <span>
                {isSector1
                  ? 'PROCEED TO SECTOR 2 (MALL)'
                  : isSector2
                  ? 'PROCEED TO SECTOR 3 (BRIDGE)'
                  : isSector3
                  ? 'PROCEED TO SECTOR 4 (SUBWAY HUB)'
                  : 'COMPLETE CAMPAIGN VICTORY'}
              </span>
            </button>
          </div>

          <button
            onClick={() => onReturnToMenu?.()}
            className="w-full py-2.5 px-4 rounded-xl bg-slate-900/90 hover:bg-slate-800 border-2 border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white font-mono font-bold text-xs sm:text-sm tracking-wider transition-all active:scale-95 flex items-center justify-center gap-2 shadow">
            <Home size={16} className="text-amber-400" />
            <span>RETURN TO OPERATIONS HUB</span>
          </button>
        </div>
      </div>
    </MenuOverlay>
  );
}

// ============================================================================
// ATTRIBUTE BADGE ICONS (FIST, HEART, SHIELD, MEDICAL CROSS, GRADUATION CAP)
// ============================================================================
function AttributeBadgeIcon({ type }: { type: AttributeKey }) {
  switch (type) {
    case 'power':
      return (
        /* Fist for POWER */
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-amber-400 fill-amber-400 drop-shadow">
          <path d="M12 2a3 3 0 0 0-3 3v1.2A3 3 0 0 0 7 9v1.2A3 3 0 0 0 5 13v2a6 6 0 0 0 6 6h2a6 6 0 0 0 6-6V9a3 3 0 0 0-3-3h-1V5a3 3 0 0 0-3-3zm-1 4a1 1 0 0 1 2 0v2h-2V6zm-2 3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1V13H9V9.5zM7 13.5a1 1 0 0 1 1-1h1v2.5H7v-1.5z" />
        </svg>
      );
    case 'health':
      return (
        /* Heart for HEALTH */
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-rose-500 fill-rose-500 drop-shadow">
          <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
        </svg>
      );
    case 'armor':
      return (
        <img
          src={ASSET_ARMOR}
          alt="Armor"
          className="w-8 h-8 object-contain filter drop-shadow-[0_2px_8px_rgba(234,179,8,0.5)] select-none pointer-events-none"
          loading="eager"
        />
      );
    case 'aid':
      return (
        /* Medical Cross for AID */
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-emerald-400 fill-emerald-400 drop-shadow">
          <path d="M19 10.5h-5.5V5c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v5.5H5c-.83 0-1.5.67-1.5 1.5s.67 1.5 1.5 1.5h5.5V19c0 .83.67 1.5 1.5 1.5s1.5-.67 1.5-1.5v-5.5H19c.83 0 1.5-.67 1.5-1.5s-.67-1.5-1.5-1.5z" />
        </svg>
      );
    case 'learning':
      return (
        /* Graduation Cap for LEARNING */
        <svg viewBox="0 0 24 24" className="w-7 h-7 text-purple-400 fill-purple-400 drop-shadow">
          <path d="M12 3L1 9l11 6 9-4.91V17h2V9L12 3zm0 13.5L5 12.68v4.82c0 2.21 3.13 4 7 4s7-1.79 7-4v-4.82L12 16.5z" />
        </svg>
      );
  }
}

// ============================================================================
// PERSISTENT CORE ATTRIBUTES SHOP MODAL (BIO-SHARD META-PROGRESSION)
// ============================================================================
function ArmoryModal({
  metaSave,
  setMetaSave,
  onAttributeUpgraded,
  onClose,
}: {
  metaSave: MetaSaveData;
  setMetaSave: React.Dispatch<React.SetStateAction<MetaSaveData>>;
  onAttributeUpgraded?: (attr: AttributeKey, newLevel: number) => void;
  onClose: () => void;
}) {
  const handleUpgrade = (attr: AttributeKey) => {
    const curTier = metaSave.attributes[attr];
    if (curTier >= 10) return;
    const cost = ATTRIBUTE_UPGRADE_COSTS[curTier] ?? 9999;
    if (metaSave.bioShards < cost) {
      gameAudio.playShieldBlock();
      return;
    }

    gameAudio.playPowerupChime();
    const newTier = curTier + 1;
    setMetaSave((prev) => {
      const updated: MetaSaveData = {
        ...prev,
        bioShards: prev.bioShards - cost,
        attributes: {
          ...prev.attributes,
          [attr]: newTier,
        },
      };
      saveMetaSave(updated);
      return updated;
    });

    if (onAttributeUpgraded) {
      onAttributeUpgraded(attr, newTier);
    }
  };

  const attributesList: Array<{
    key: AttributeKey;
    name: string;
    description: string;
    themeBorder: string;
    themeBg: string;
    getBonusText: (lvl: number) => string;
    getNextBonusText: (lvl: number) => string;
  }> = [
    {
      key: 'power',
      name: 'POWER',
      description: 'Increases total damage output across all equipped weapons & abilities by +10% per level.',
      themeBorder: 'border-amber-600/70',
      themeBg: 'bg-amber-950/30',
      getBonusText: (lvl) => `+${lvl * 10}% Damage`,
      getNextBonusText: (lvl) => `+${(lvl + 1) * 10}% (+10%)`,
    },
    {
      key: 'health',
      name: 'HEALTH',
      description: 'Increases operative maximum health ceiling by +20 HP per tier.',
      themeBorder: 'border-rose-600/70',
      themeBg: 'bg-rose-950/30',
      getBonusText: (lvl) => `+${lvl * 20} Max HP`,
      getNextBonusText: (lvl) => `+${(lvl + 1) * 20} (+20)`,
    },
    {
      key: 'armor',
      name: 'ARMOR',
      description: 'Reduces incoming mutant melee and projectile damage by -5% per tier (max -50%).',
      themeBorder: 'border-cyan-600/70',
      themeBg: 'bg-cyan-950/30',
      getBonusText: (lvl) => `-${lvl * 5}% Damage Taken`,
      getNextBonusText: (lvl) => `-${Math.min(50, (lvl + 1) * 5)}% (-5%)`,
    },
    {
      key: 'aid',
      name: 'AID',
      description: 'Increases healing received from medkits and nanite regeneration by +15% per tier.',
      themeBorder: 'border-emerald-600/70',
      themeBg: 'bg-emerald-950/30',
      getBonusText: (lvl) => `+${lvl * 15}% Healing`,
      getNextBonusText: (lvl) => `+${(lvl + 1) * 15}% (+15%)`,
    },
    {
      key: 'learning',
      name: 'LEARNING',
      description: 'Increases combat XP gained from crystals and gems by +10% per tier for faster levels.',
      themeBorder: 'border-purple-600/70',
      themeBg: 'bg-purple-950/30',
      getBonusText: (lvl) => `+${lvl * 10}% XP Gain`,
      getNextBonusText: (lvl) => `+${(lvl + 1) * 10}% (+10%)`,
    },
  ];

  return (
    <MenuOverlay tone="neutral" zIndex={70} maxWidth="w-[96vw] max-w-[1440px]">
      <div className="w-full max-w-[1440px] bg-slate-900/98 border-2 border-purple-500 rounded-3xl p-5 sm:p-6 shadow-2xl flex flex-col max-h-[92vh] overflow-y-auto">
        {/* Terminal Header Row: Prominent Animated UPGRADE STATION Header Logo */}
        <div className="flex flex-wrap items-center justify-between gap-4 w-full mb-4 pb-3 border-b border-purple-900/70">
          <div className="flex items-center gap-3">
            <div className="relative flex items-center gap-3 px-5 py-2.5 rounded-2xl bg-gradient-to-r from-purple-950/90 via-slate-900/90 to-purple-950/90 border-2 border-purple-400/90 shadow-[0_0_30px_rgba(168,85,247,0.55)] animate-pulse">
              <Sparkles className="w-7 h-7 text-purple-300 animate-spin" />
              <h2 className="text-2xl sm:text-4xl font-black font-mono tracking-widest uppercase text-transparent bg-clip-text bg-gradient-to-r from-purple-200 via-pink-300 to-indigo-200 drop-shadow-[0_0_20px_rgba(192,132,252,0.9)]">
                UPGRADE STATION
              </h2>
              <Sparkles className="w-7 h-7 text-purple-300 animate-spin" />
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Banked Bio-Shard Balance */}
            <div className="bg-slate-950 border-2 border-purple-500/80 rounded-2xl px-4 py-2 flex items-center gap-3 shadow-[0_0_15px_rgba(168,85,247,0.3)]">
              <BioShardIcon className="w-6 h-8" />
              <div className="flex flex-col">
                <span className="text-[10px] sm:text-xs font-mono text-purple-300 font-bold uppercase tracking-wider">
                  BANKED BALANCE
                </span>
                <span className="text-lg sm:text-2xl font-mono font-black text-white leading-tight">
                  {metaSave.bioShards.toLocaleString()} Shards
                </span>
              </div>
            </div>

            <button
              onClick={() => onClose()}
              className="text-slate-400 hover:text-white p-2 rounded-xl bg-slate-800 hover:bg-slate-700 transition-colors"
              title="Close Upgrades">
              <X size={24} />
            </button>
          </div>
        </div>

        {/* 5 Core Attributes Grid with Enhanced Readability & Font Scaling */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4 flex-1 items-stretch mb-4">
          {attributesList.map((attr) => {
            const tier = metaSave.attributes[attr.key] || 0;
            const isMax = tier >= 10;
            const cost = ATTRIBUTE_UPGRADE_COSTS[tier] ?? 9999;
            const canAfford = metaSave.bioShards >= cost && !isMax;

            return (
              <div
                key={attr.key}
                className={`bg-slate-950 border-2 ${attr.themeBorder} ${attr.themeBg} rounded-2xl p-4 flex flex-col justify-between shadow-xl relative overflow-hidden transition-all hover:border-purple-400 group`}>
                {/* Card Top: Badge Icon + Name + Tier Badge */}
                <div className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between">
                    <div className="w-13 h-13 bg-slate-900 border border-slate-700 rounded-xl p-2 flex items-center justify-center shadow-inner group-hover:scale-105 transition-transform">
                      <AttributeBadgeIcon type={attr.key} />
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs sm:text-sm font-mono font-black bg-purple-950 border border-purple-500 text-purple-200 px-2.5 py-1 rounded shadow-sm">
                        TIER {tier}/10
                      </span>
                      {isMax && (
                        <span className="text-xs font-mono font-black bg-amber-950 border border-amber-500 text-amber-300 px-2 py-0.5 rounded">
                          MAX
                        </span>
                      )}
                    </div>
                  </div>

                  <div>
                    <h4 className="font-mono font-black text-white text-lg sm:text-xl tracking-wider mb-1">
                      {attr.name}
                    </h4>
                    <p className="text-xs sm:text-sm text-slate-200 leading-snug min-h-[44px]">
                      {attr.description}
                    </p>
                  </div>

                  {/* 10-Tier Progress Meter */}
                  <div className="w-full bg-slate-900/95 rounded-lg p-1.5 border border-slate-800">
                    <div className="grid grid-cols-10 gap-1 w-full h-3">
                      {Array.from({length: 10}).map((_, idx) => (
                        <div
                          key={idx}
                          className={`rounded-[2px] h-full transition-all ${
                            idx < tier
                              ? isMax
                                ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.9)]'
                                : 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.9)]'
                              : 'bg-slate-800'
                          }`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Stat Breakdown */}
                  <div className="bg-slate-900/80 rounded-xl p-2.5 border border-slate-800 flex flex-col gap-1.5">
                    <div className="text-xs sm:text-sm text-emerald-300 font-mono font-black leading-tight flex items-center gap-1.5">
                      <span className="text-[10px] sm:text-xs text-slate-400 uppercase font-sans font-bold">Active:</span>
                      <span>{attr.getBonusText(tier)}</span>
                    </div>
                    <div className="text-xs text-slate-300 font-mono leading-tight font-semibold">
                      {isMax ? '• MAX TIER REACHED' : `Next: ${attr.getNextBonusText(tier)}`}
                    </div>
                  </div>
                </div>

                {/* Upgrade Button */}
                <button
                  disabled={!canAfford}
                  onClick={() => handleUpgrade(attr.key)}
                  className={`mt-4 py-3 px-3 rounded-xl font-mono font-black text-sm sm:text-base flex items-center justify-center gap-2 transition-all w-full min-h-[48px] ${
                    isMax
                      ? 'bg-slate-800 text-slate-500 cursor-not-allowed border border-slate-700'
                      : canAfford
                      ? 'bg-gradient-to-r from-purple-600 via-indigo-600 to-purple-600 hover:from-purple-500 hover:to-indigo-500 text-white shadow-xl shadow-purple-950/80 active:scale-95 border-2 border-purple-400'
                      : 'bg-slate-800/80 text-slate-400 border border-slate-700 cursor-not-allowed opacity-60'
                  }`}>
                  {isMax ? (
                    <span>MAX LEVEL</span>
                  ) : (
                    <span className="flex items-center gap-1.5">
                      <span>UPGRADE ({cost}</span>
                      <BioShardIcon className="w-4 h-6" />
                      <span>)</span>
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>

        {/* Return / Close Bar */}
        <div className="flex items-center justify-between gap-3 pt-3 border-t border-purple-900/60">
          <span className="text-xs sm:text-sm font-mono text-slate-300 hidden sm:inline">
            Operative DNA enhancements apply instantly across all sectors and combat runs.
          </span>
          <button
            onClick={() => onClose()}
            className="w-full sm:w-auto px-8 bg-slate-800 hover:bg-slate-700 text-white font-mono font-bold py-2.5 rounded-xl text-sm transition-colors border border-slate-700">
            RETURN TO OPERATIONS
          </button>
        </div>
      </div>
    </MenuOverlay>
  );
}

/**
 * Draws the dynamic ground shadow and marked Landing Zone (LZ) for the extraction helicopter.
 */
function drawHelicopterGroundShadowAndLZ(
  ctx: CanvasRenderingContext2D,
  chopper: HelicopterFlight,
) {
  if (!chopper.active) return;

  // 1. Dynamic Ground Shadow (Shrinks / darkens at low altitude, expands / diffuses at high altitude)
  ctx.save();
  const rx = 90 * (1 + chopper.altitude * 0.45);
  const ry = 36 * (1 + chopper.altitude * 0.45);
  const shadowAlpha = Math.max(0.12, 0.62 - chopper.altitude * 0.4);

  ctx.fillStyle = `rgba(0, 0, 0, ${shadowAlpha})`;
  ctx.beginPath();
  // Shadow follows helicopter's ground projection coordinates (chopper.x, chopper.y)
  ctx.ellipse(chopper.x, chopper.y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // 2. Marked Prominent Large Landing Zone (LZ) for Exfiltration Pick-Up (~108px radius)
  if (chopper.phase === 'outro') {
    ctx.save();
    ctx.translate(chopper.groundX, chopper.groundY);

    const now = Date.now();
    const pulse = 1 + Math.sin(now / 180) * 0.08;
    const pulseRing = ((now / 900) % 1); // 0 to 1 expanding ripple
    const lzRadius = 108; // Prominent large LZ zone radius (~90-120px)

    // Base Helipad Tarmac Disc
    ctx.beginPath();
    ctx.arc(0, 0, lzRadius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.fill();

    // Soft Ambient Green Beacon Glow Aura
    const glowGrad = ctx.createRadialGradient(0, 0, 30, 0, 0, lzRadius * 1.25);
    glowGrad.addColorStop(0, 'rgba(16, 185, 129, 0.28)');
    glowGrad.addColorStop(0.7, 'rgba(16, 185, 129, 0.12)');
    glowGrad.addColorStop(1, 'rgba(16, 185, 129, 0)');
    ctx.fillStyle = glowGrad;
    ctx.beginPath();
    ctx.arc(0, 0, lzRadius * 1.25, 0, Math.PI * 2);
    ctx.fill();

    // Dynamic Expanding Concentric Radar Pulse Wave
    ctx.beginPath();
    ctx.arc(0, 0, (lzRadius * 0.35) + pulseRing * (lzRadius * 0.75), 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(52, 211, 153, ${Math.max(0, 0.75 - pulseRing * 0.75)})`;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Outer Primary Glowing Hazard Green Ring
    ctx.beginPath();
    ctx.arc(0, 0, lzRadius * pulse, 0, Math.PI * 2);
    ctx.strokeStyle = '#10b981';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Perimeter Hazard Tick-Marks / Corner Brackets
    ctx.save();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      const rInner = lzRadius - 8;
      const rOuter = lzRadius + 8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * rInner, Math.sin(a) * rInner);
      ctx.lineTo(Math.cos(a) * rOuter, Math.sin(a) * rOuter);
      ctx.stroke();
    }
    ctx.restore();

    // Middle Concentric Dashed Guidance Ring (r = 74px)
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, Math.PI * 2);
    ctx.strokeStyle = '#6ee7b7';
    ctx.lineWidth = 2;
    ctx.setLineDash([10, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Inner Helipad Circle (r = 44px)
    ctx.beginPath();
    ctx.arc(0, 0, 44, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(16, 185, 129, 0.9)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Rotating Inbound Flight Alignment Chevrons
    ctx.save();
    ctx.rotate(now / 700);
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.5;
    for (let c = 0; c < 4; c++) {
      ctx.rotate(Math.PI / 2);
      ctx.beginPath();
      ctx.moveTo(56, -10);
      ctx.lineTo(67, 0);
      ctx.lineTo(56, 10);
      ctx.stroke();
    }
    ctx.restore();

    // Large Military Stencil Painted "H" (Helipad Marking)
    ctx.save();
    // Shadow under "H"
    ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
    ctx.font = '900 44px Impact, "Arial Black", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('H', 2, 2);

    // Bright Neon Green Helipad "H"
    ctx.fillStyle = '#34d399';
    ctx.fillText('H', 0, 0);

    // Stencil Cutouts (top and bottom horizontal divider lines)
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(-18, -2, 36, 4);
    ctx.restore();

    // Tactical Helipad Label Text
    ctx.fillStyle = '#6ee7b7';
    ctx.font = '900 11px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('TACTICAL LZ // EXTRACTION', 0, 88);

    // Military Emergency Extraction Smoke Canister on the Ground (at offset x: 62, y: -35)
    const flareX = 62;
    const flareY = -35;

    // Canister Drop Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)';
    ctx.beginPath();
    ctx.ellipse(flareX, flareY + 7, 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cylindrical Canister Body
    ctx.fillStyle = '#1e3a2f'; // Olive drab military metal
    ctx.fillRect(flareX - 5, flareY - 9, 10, 15);
    ctx.strokeStyle = '#064e3b';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(flareX - 5, flareY - 9, 10, 15);

    // Tactical Hazard Yellow Stripes on Canister
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(flareX - 4, flareY - 5, 8, 2.5);
    ctx.fillRect(flareX - 4, flareY + 1, 8, 2.5);

    // Ignition Cap & Nozzle
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(flareX - 3, flareY - 12, 6, 3);

    // Blazing Flare Core & Sparks
    const flareFlicker = 1 + Math.sin(now / 40) * 0.35;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(flareX, flareY - 11, 4 * flareFlicker, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.arc(flareX, flareY - 11, 8 * flareFlicker, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }
}

/**
 * Draws the military extraction helicopter with spinning rotor blur, tail rotor, searchlight, and navigation strobes.
 */
function drawHelicopter(
  ctx: CanvasRenderingContext2D,
  chopper: HelicopterFlight,
  helicopterImg: HTMLImageElement | null | undefined,
) {
  if (!chopper.active) return;

  const chopperW = 220;
  const chopperH = Math.round(chopperW * (733 / 898)); // ~180px, preserving aspect ratio of 898x733
  const elev = chopper.altitude * 220;

  ctx.save();
  ctx.translate(chopper.x, chopper.y - elev);
  ctx.rotate(chopper.bankAngle);

  // 0. Forward Downward Tactical Searchlight Cone during descent and hover
  if (chopper.altitude < 0.95) {
    ctx.save();
    const searchlightAlpha = Math.max(0, 0.22 - chopper.altitude * 0.12);
    const searchlightGrad = ctx.createRadialGradient(35, 20, 10, 110, 95, 140);
    searchlightGrad.addColorStop(0, `rgba(224, 242, 254, ${searchlightAlpha * 1.6})`);
    searchlightGrad.addColorStop(1, 'rgba(224, 242, 254, 0)');
    ctx.fillStyle = searchlightGrad;
    ctx.beginPath();
    ctx.moveTo(30, 15);
    ctx.lineTo(150, 145);
    ctx.lineTo(185, 110);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // 1. Helicopter Fuselage (new_asset_1793336106909)
  const isImgValid =
    helicopterImg && helicopterImg.complete && helicopterImg.naturalWidth > 0;

  if (isImgValid) {
    ctx.drawImage(helicopterImg, -chopperW / 2, -chopperH / 2, chopperW, chopperH);
  } else {
    // Crisp fallback procedural military helicopter
    ctx.save();
    // Tail boom extending northwest
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.moveTo(-15, -15);
    ctx.lineTo(-95, -60);
    ctx.lineTo(-90, -70);
    ctx.lineTo(-10, -28);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Tail fin
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(-92, -65);
    ctx.lineTo(-102, -88);
    ctx.lineTo(-84, -75);
    ctx.closePath();
    ctx.fill();

    // Main cabin fuselage
    ctx.fillStyle = '#2d3748';
    ctx.beginPath();
    ctx.ellipse(10, 5, 68, 38, 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Cockpit canopy tinted glass
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.ellipse(45, 25, 26, 16, 0.42, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Glass glare
    ctx.fillStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.beginPath();
    ctx.ellipse(42, 22, 16, 8, 0.42, 0, Math.PI * 2);
    ctx.fill();

    // Landing skids
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-35, 38);
    ctx.lineTo(45, 52);
    ctx.moveTo(-20, 22);
    ctx.lineTo(55, 35);
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = 'bold 9px monospace';
    ctx.fillText('EVAC-01', -25, 2);
    ctx.restore();
  }

  // 2. Spinning Main Rotor Blades & Motion Blur Disc (at rotor mast: x: -10, y: -20)
  ctx.save();
  ctx.translate(-10, -20);

  // Translucent motion blur disc
  ctx.beginPath();
  ctx.ellipse(0, 0, 110, 42, -0.15, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.32)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Spinning 4-blade rotor lines
  for (let b = 0; b < 4; b++) {
    const ba = chopper.rotorAngle + (b * Math.PI) / 2;
    const bx = Math.cos(ba) * 105;
    const by = Math.sin(ba) * 38; // 3D perspective foreshortening
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(bx, by);
    ctx.strokeStyle = 'rgba(30, 41, 59, 0.88)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // High-visibility yellow blade tips
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(bx * 0.82, by * 0.82);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // Mast cap
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(0, 0, 8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // 3. Tail Rotor (at top-left tail boom: x: -90, y: -63)
  ctx.save();
  ctx.translate(-90, -63);
  ctx.rotate(chopper.rotorAngle * 2.8);
  ctx.beginPath();
  ctx.ellipse(0, 0, 20, 20, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(148, 163, 184, 0.28)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.88)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(-20, 0);
  ctx.lineTo(20, 0);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(0, -20);
  ctx.lineTo(0, 20);
  ctx.stroke();
  ctx.restore();

  // 4. Strobe