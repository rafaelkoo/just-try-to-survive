// Event log: stores data only. ui/logText.ts turns it into words, so wording
// (or a second language) can change without touching the simulation.

export type LogLevel = 'major' | 'minor' | 'debug';

export type LogType =
  | 'strike' // an air strike was called in
  | 'incoming' // the scouts' report on tonight's horde
  | 'elite' // a soldier is re-equipped as the heavy version of his class
  | 'boon' // a field upgrade taken
  | 'doctrine' // the base's doctrine chosen
  | 'skill' // the doctrine's active skill used
  | 'fusion' // a top-level field upgrade merged with a worn piece of equipment
  | 'tier' // a tougher kind of zombie turns up for the first time
  | 'siege' // the base holds the whole district: the fortress phase begins
  | 'pile' // the dead are heaped high enough against a wall piece to climb it
  | 'special' // a fortress special was bought with defence points
  | 'landed' // soldier airdropped in
  | 'airdrop' // supply crate landed
  | 'rescued'
  | 'died'
  | 'turned' // died and rose as a zombie
  | 'wave'
  | 'research' // the lab finished a tech
  | 'vaccine' // the vaccine is done: the run is won
  | 'expedition' // expedition squad: left, radio report, back
  | 'cleared' // soldiers cleared the infected out of a building
  | 'breakin' // the dead broke into a building with people sheltering in it
  | 'floorclear' // soldiers cleared a storey of an owned building
  | 'kills' // kill milestone
  | 'found' // took supplies
  | 'flee'
  | 'heal'
  | 'action' // debug: action change with scores
  | 'squad' // squad formed / members joined
  | 'leader' // new squad leader
  | 'help' // soldier calls for help
  | 'cover' // leader sends someone to help
  | 'share' // supplies handed over
  | 'role' // debug: role change
  | 'base' // stronghold built
  | 'breach' // a barricade broke
  | 'blast' // bomber exploded
  | 'brute' // big zombie killed
  | 'treat' // medic healed someone
  | 'founding' // a soldier starts fortifying a building
  | 'plan' // base picked its next project
  | 'built' // base project finished
  | 'materials' // soldier brought materials home
  | 'job' // debug: civilian job change
  | 'survivors' // a group of survivors turned up
  | 'arrived' // a survivor found the base on their own
  | 'scrap' // spare materials sold
  | 'tower' // soldier sent up a tower
  | 'auto' // auto commander ordered an airdrop
  | 'wallbuilt' // debug: one wall piece finished
  | 'closed' // the whole wall line is up
  | 'train' // a civilian starts militia training
  | 'trained' // a civilian became a soldier
  | 'recruit' // the base spends food to take in a survivor
  | 'recruited' // a survivor taken in arrives
  | 'alarm' // a tower lookout spots zombies coming in
  | 'defend' // a wall is hit: soldiers called (defence perk)
  | 'turretdown' // zombies wrecked a turret
  | 'deliver' // an ammo runner handed over ammo
  | 'nosoldier' // last soldier died: airdrop one soon or lose
  | 'radio' // a call from another group, or its outcome
  | 'liberated' // the base holds the whole district
  | 'endless' // carried on after the vaccine
  | 'over';

export interface LogEvent {
  t: number; // tick
  type: LogType;
  level: LogLevel;
  who?: string; // name
  where?: string; // place name
  x?: number; // world position, for "jump to"
  y?: number;
  data?: Record<string, string | number>;
}

const MAX_LOG = 3000;

export function pushLog(log: LogEvent[], e: LogEvent) {
  log.push(e);
  if (log.length <= MAX_LOG) return;
  // drop debug first, then minor; major lines are always kept
  for (const level of ['debug', 'minor'] as const) {
    const i = log.findIndex((l) => l.level === level);
    if (i >= 0) {
      log.splice(i, 1);
      return;
    }
  }
  log.shift();
}
