// Civilian skills: every survivor did something before the outbreak. The base's work
// assignment (base.ts assignJobs) prefers to put people on the job they're good at, and
// the training rule turns the right people into militia: a former guard learns fastest,
// a nurse becomes a medic, a mechanic an engineer (if those classes are unlocked).
import type { Human } from './world';
import type { Job } from './base';
import type { SoldierClass } from './classes';

export type Skill = 'farmer' | 'mechanic' | 'builder' | 'nurse' | 'guard';

export const SKILLS: Skill[] = ['farmer', 'mechanic', 'builder', 'nurse', 'guard'];

export const SKILL_LABEL: Record<Skill, string> = {
  farmer: '🌾 農夫',
  mechanic: '🔧 技工',
  builder: '🧱 地盤佬',
  nurse: '💉 護士',
  guard: '🛡 前保安',
};

/** The work each skill is good at ('train' = learns to fight fast). */
export const SKILL_JOB: Record<Skill, Job> = {
  farmer: 'farm',
  mechanic: 'ammo',
  builder: 'build',
  nurse: 'med',
  guard: 'train',
};

/** Output on their own trade. */
export const SKILL_BONUS = 1.5;

/** Militia training: 18 hours (a guard: 9), paid up front from the base. */
export const TRAIN_TICKS = 1080;
export const TRAIN_TICKS_GUARD = 540;
export const TRAIN_COST = { ammo: 4, materials: 8 };
/** Militia shoot worse than airdropped soldiers. */
export const MILITIA_HIT_PENALTY = 0.12;

/** What a trainee becomes, if that class is unlocked; otherwise a rifleman. */
export const SKILL_CLASS: Partial<Record<Skill, SoldierClass>> = { nurse: 'medic', mechanic: 'engineer' };

/** Older saves have no skill: derive a stable one from the id. */
export function skillOf(h: Human): Skill {
  if (!h.skill) h.skill = SKILLS[((h.id * 2654435761) >>> 0) % SKILLS.length];
  return h.skill;
}
