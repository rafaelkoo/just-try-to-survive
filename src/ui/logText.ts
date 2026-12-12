// Turns stored log data into Cantonese sentences.
import { LogEvent } from '../sim/log';
import { gameClock } from '../sim/world';
import { NEED_LABEL } from '../sim/ai';
import { ROLE_LABEL, Role } from '../sim/squads';
import { CLASSES, ELITE, SoldierClass } from '../sim/classes';
import { boonOf, FUSIONS } from '../sim/boons';
import { doctrineOf } from '../sim/doctrine';
import { PROJECTS, Project, JOB_LABEL, Job } from '../sim/base';
import { SPECIALS } from '../sim/fortress';
import { SKILL_LABEL, Skill } from '../sim/skills';

const ACTION_LABEL: Record<string, string> = {
  alarm: '🚨 去警報位置',
  idle: '巡邏',
  fight: '戰鬥',
  flee: '撤退',
  scavenge: '搜物資',
  rescue: '救人',
  heal: '醫療',
  rest: '休息',
  order: '去集合點',
  support: '支援隊友',
  treat: '醫治隊友',
  repair: '修路障',
  found: '起據點',
  man: '守哨塔',
  clear: '🧟 入大廈清怪',
};

export function logTime(e: LogEvent) {
  const c = gameClock(e.t);
  return `第${c.day}日 ${c.hh}:${c.mm}`;
}

export function logText(e: LogEvent): string {
  const at = e.where ? `喺${e.where}附近` : '';
  const d = e.data ?? {};
  switch (e.type) {
    case 'landed':
      return `🪂 ${d.cls && d.cls !== 'rifle' ? CLASSES[d.cls as SoldierClass].label : ''}${e.who} 空降落地${e.where ? `（${e.where}附近）` : ''}`;
    case 'airdrop':
      return `📦 ${NEED_LABEL[d.need as keyof typeof NEED_LABEL]}空投箱落地${at ? `（${e.where}附近）` : ''}`;
    case 'rescued':
      return `🆘 ${d.by} ${at}救咗 ${e.who}`;
    case 'died':
      if (d.cause === 'starved') return `💀 ${e.who} 餓死咗`;
      return d.kind === 'soldier'
        ? `💀 ${e.who} ${at}畀喪屍咬死（殺咗 ${d.kills} 隻），變咗喪屍`
        : `💀 平民 ${e.who} ${at}畀喪屍咬死，變咗喪屍`;
    case 'cleared':
      if (d.owned === 2) return `🏢 ${e.who}清空咗${d.place}地下，可以入去住同起工作間；上面嘅層要再逐層清`;
      return d.owned ? `✅ ${e.who}清走咗衝入${d.place}嘅喪屍` : `🏚 ${e.who}清空咗${d.place}，可以入去搜`;
    case 'breakin':
      return `🚨 ${d.n} 隻喪屍衝入咗${d.place}！入面有 ${d.people} 個人`;
    case 'research':
      return `🔬 實驗室研究完成：${d.label}（${d.desc}）`;
    case 'vaccine':
      if (d.what === 'held') return `🚩 守足 ${d.days} 日：呢個站係你嘅喇！`;
      if (d.what === 'hold') return `🧬 ${d.label}：開始培養，要守住實驗室 ${d.hours} 個鐘；氣味會不斷引喪屍嚟`;
      if (d.what === 'paused') return '🚨 喪屍衝入咗實驗室嗰座大廈！疫苗培養停咗，快啲清走佢哋';
      if (d.what === 'resumed') return '🧬 實驗室安全，疫苗培養繼續';
      if (d.what === 'pack') return `🧟 疫苗培養嘅氣味引咗 ${d.n} 隻喪屍嚟`;
      return '🧬 疫苗完成！人類有救喇';
    case 'expedition': {
      if (d.what === 'leave') return `🚙 遠征隊（${d.names}）出發，去地圖外面搜刮，一日後返嚟`;
      if (d.what === 'lost') return `📻 遠征隊：${d.names} 冇咗訊號…`;
      if (d.what === 'ambush') return `📻 遠征隊：遇到伏擊，${d.names} 受傷`;
      if (d.what === 'sample') return '📻 遠征隊：搵到一個病毒樣本 🧪';
      if (d.what === 'survivors') return '📻 遠征隊：搵到躲埋嘅倖存者，會帶返嚟';
      if (d.what === 'loot') return `📻 遠征隊：搜到 🪵${d.wood} 🔩${d.metal} 🧱${d.brick}`;
      return `🚙 遠征隊（${d.names}）返嚟：🪵${d.wood} 🔩${d.metal} 🧱${d.brick} 🧪${d.samples}${d.survivors ? ` 🙋${d.survivors}` : ''}`;
    }
    case 'floorclear': {
      const loot = { food: '1 份糧', ammo: '1 份彈藥', med: '1 份藥' }[d.loot as string] ?? '';
      const ppl = d.found ? `，仲救出 ${d.found} 個躲喺入面嘅倖存者 🙋（帶埋 ${d.found} 份糧）` : '';
      return d.floor >= d.floors
        ? `🏢 ${e.who}清晒${d.place}（${d.floors} 層），全座可以用嚟起工作間${ppl}`
        : `🧟 ${e.who}清咗${d.place}第 ${d.floor} 層（${d.zombies} 隻），搵到 2 份木、1 份磚${d.metal ? '、1 份金屬' : ''}同${loot}${ppl}`;
    }
    case 'incoming':
      if (d.side2) return `📡 攻防戰第 ${d.night} 晚・大攻勢！約 ${d.n} 隻喪屍分兩路，由${d.side}面同${d.side2}面夾攻，${d.hours} 個鐘後到`;
      return `📡 ${Number(d.night) > 0 ? `攻防戰第 ${d.night} 晚：` : '偵察報告：'}${d.side ? `${d.side}面` : '四面八方'}有約 ${d.n} 隻喪屍集結緊，${d.hours} 個鐘後到`;
    case 'elite':
      return `🎖 ${e.who} 換裝做${ELITE[d.cls as SoldierClass].label}`;
    case 'boon': {
      const b = boonOf(String(d.id));
      return b ? `⬆ 戰場強化：${b.label}${b.max ? ` Lv ${d.lv}（${b.stat(Number(d.lv))}）` : ''}` : '⬆ 戰場強化';
    }
    case 'doctrine': {
      const dc = doctrineOf(String(d.id));
      return dc ? `🏳 據點流派：${dc.label}——${dc.modeLabel}` : '🏳 據點流派';
    }
    case 'skill': {
      const dc = doctrineOf(String(d.id));
      return dc ? `${dc.skill.label}！${dc.skill.desc}` : '主動技';
    }
    case 'fusion': {
      const f = FUSIONS.find((x) => x.id === d.id);
      return f ? `✨ 融合！${f.label}：${f.desc}` : '✨ 融合';
    }
    case 'tier':
      return d.kind === 'charger' ? '⚠️ 新品種：衝鋒屍！跑得快、血厚、打牆重手' : '⚠️ 新品種：裝甲屍！要幾槍先打得死，之後會愈嚟愈多';
    case 'siege':
      return `🏯 佔晒成區（${d.n} 座大廈）！攻防戰開始：打退喪屍有防守點數，可以起城牆、買要塞升級（據點詳情 → ⭐ 要塞）`;
    case 'pile':
      return `🧟 屍堆疊到同牆一樣高，喪屍踩住爬入嚟！派人清走（建築工會去）`;
    case 'wave':
      if (d.dawn) return `🌘 天光前第二波！${d.n} 隻喪屍${d.side ? `由${d.side}面` : ''}殺到`;
      if (d.side2) return `🌙 ${d.w ? `第 ${d.w} 波・` : ''}大攻勢！${d.n} 隻喪屍由${d.side}面同${d.side2}面兩路殺到${Number(d.brutes) > 0 ? `（包括 ${d.brutes} 隻大隻佬${Number(d.titans) > 0 ? `、${d.titans} 隻攻城巨屍` : ''}）` : ''}`;
      return `🌙 ${d.w ? `第 ${d.w} 波` : ''}屍潮來襲！${d.n} 隻喪屍${d.side ? `由${d.side}面` : ''}湧入城市${Number(d.brutes) > 0 ? `（包括 ${d.brutes} 隻大隻佬）` : ''}`;
    case 'kills':
      return `🎯 ${e.who} 殺咗第 ${d.n} 隻喪屍`;
    case 'found':
      return `🎒 ${e.who} 喺${d.place}搵到${NEED_LABEL[d.need as keyof typeof NEED_LABEL]}`;
    case 'flee':
      return `🏃 ${e.who} 撤退：${d.reason}`;
    case 'heal':
      return `✚ ${e.who} 用咗醫療包`;
    case 'action':
      return `· ${e.who}：${ACTION_LABEL[d.from as string] ?? d.from} → ${ACTION_LABEL[d.to as string] ?? d.to}（${d.reason}）`;
    case 'squad':
      return d.isNew ? `🤝 ${d.names} 組成小隊，隊長：${e.who}` : `🤝 ${d.joined} 加入 ${e.who} 嘅小隊`;
    case 'leader':
      return `⭐ ${e.who} 做咗新隊長`;
    case 'help':
      return `📢 ${e.who} 求救`;
    case 'cover':
      return `🛡 隊長派 ${e.who} 去支援 ${d.target}`;
    case 'share':
      return `🤲 ${e.who} 分咗${NEED_LABEL[d.need as keyof typeof NEED_LABEL]}畀 ${d.to}`;
    case 'role':
      return `· ${e.who} 角色：${ROLE_LABEL[d.role as Role] ?? d.role}`;
    case 'base':
      return e.who ? `🏠 ${e.who} 喺${d.place}起好據點，${d.walls} 個路障` : `🏠 ${d.place} 變咗據點，${d.walls} 個路障`;
    case 'founding':
      return `🔨 ${e.who} 決定喺${d.place}起據點，開始搬嘢封路`;
    case 'special':
      if (d.id === 'air') return '🚁 一架武裝直升機到位：會自己飛去最多喪屍嘅地方由上面掃射';
      if (d.id === 'reinforce') return '🪖 用防守點數叫咗援軍：一個步兵空降緊去主門口';
      if (d.id === 'rampartDone') return `🏯 城牆起好：${d.n} 段，士兵可以企喺牆邊守`;
      if (d.id === 'rampart') return `🏯 落單起城牆：${d.n} 段路障改建（每段 🪵6 🧱4）`;
      return `⭐ 特殊升級：${SPECIALS.find((x) => x.id === d.id)?.label ?? d.id}`;
    case 'strike':
      return `💥 空襲！（仲有 ${d.left} 次）`;
    case 'plan':
      if (d.project === 'park') return `🌳 ${d.player ? '你' : '指揮官'}收咗一個公園做地盤：可以喺上面起樓，或者擺哨塔炮台`;
      if (d.project === 'block') return `🏗 ${d.player ? '你' : '指揮官'}喺公園開工起一座 ${d.floors} 層嘅樓，建築工會去起`;
      if (d.project === 'blockAhead') return `📋 預訂咗一座 ${d.floors} 層嘅樓：平民會優先儲夠料，儲齊就開工`;
      if (d.project === 'blockFunded') return `🏗 預訂嗰座 ${d.floors} 層嘅樓儲齊料，建築工開工`;
      if (d.project === 'blockDone') return `🏢 ${d.name}（${d.floors} 層）起好咗！入面乾淨，即刻用得`;
      if (d.project === 'raise') return `🏗 ${d.player ? '你' : '指揮官'}喺${d.name}加建 ${d.floors} 層，建築工會去起`;
      if (d.project === 'raiseDone') return `🏢 ${d.name}加建完成：而家 ${d.floors} 層`;
      if (d.project === 'moveTurret') return `🚚 ${d.player ? '你叫人' : '指揮官'}將一座炮台搬去前面，工程兵會過去裝返`;
      if (d.project === 'siteBlueprint') return `📐 ${d.player ? '你' : '據點'}畫咗${d.kind === 'turret' ? '🔫 自動炮台' : d.kind === 'tent' ? '⛺ 醫療帳篷' : d.kind === 'depot' ? '📦 彈藥補給站' : d.kind === 'nest' ? '🎯 天台狙擊點' : d.kind === 'armory' ? '🛡 軍械庫' : d.kind === 'tower' ? '🗼 哨塔' : PROJECTS[d.kind as Project]?.label ?? d.kind}藍圖，平民會去起`;
      if (d.project === 'towerSite') return `📋 據點畫咗哨塔藍圖，平民起好要 ${d.cost} 建材`;
      if (d.project === 'annex') return `📋 據點儲緊建材買隔籬嘅${d.target}（要 ${d.cost} 建材）`;
      return `📋 據點下一個工程：${PROJECTS[d.project as Project]?.label ?? d.project}（要 ${d.cost} 建材）`;
    case 'built':
      if (d.project === 'annex') return `🏘 據點買埋隔籬嘅${d.name}（${d.bonus}），清好嘅層有床位（而家 ${d.cap} 張床）`;
      if (d.project === 'expand') return `🏗 據點擴建咗，而家可以容納 ${d.cap} 個平民做嘢`;
      if (d.project === 'tower') return `🗼 起好第 ${d.n} 座哨塔，隊長會派人上去`;
      if (d.project === 'turret') return `🔫 ${e.who ?? '工程兵'}起好一座自動炮台`;
      if (d.project === 'fort') return `🏗 加固工事做好（第 ${d.level} 次）：路障血再 +10%`;
      if (d.project === 'plate') return `🦾 裝甲強化做好（第 ${d.level} 次）：兵受傷再少啲（越疊越冇咁有效）`;
      if (d.project === 'arms') return `🔫 發咗一批重武器（第 ${d.level} 次）：所有兵命中再 +2%`;
      if (d.project === 'tent') return `⛺ ${e.who ?? '醫護兵'}起好一個野戰醫療帳篷`;
      if (d.project === 'nest') return `🎯 ${e.who ?? '狙擊手'}喺天台起好狙擊點`;
      if (d.project === 'armory') return `🛡 ${e.who ?? '平民'}起好軍械庫，可以研究步兵裝備`;
      if (d.project === 'farm' || d.project === 'workshop' || d.project === 'clinic' || d.project === 'yard' || d.project === 'forge' || d.project === 'kiln' || d.project === 'refinery' || d.project === 'core') return `🏗 ${e.who ?? '平民'}起好${PROJECTS[d.project as Project].label}，缺嘢或者有閒人就會派人去做`;
      return `✅ 據點完成：${PROJECTS[d.project as Project].label}——${PROJECTS[d.project as Project].desc}`;
    case 'materials':
      return d.metal ? `🔩 ${e.who} 喺${d.place}執到金屬帶返據點` : `🪵 ${e.who} 喺${d.place}執到木料帶返據點`;
    case 'survivors':
      return `📻 收到求救訊號：${d.n} 個倖存者${e.where ? `喺${e.where}附近` : ''}出現`;
    case 'arrived':
      return `🚶 ${e.who} 自己搵到據點，加入咗`;
    case 'scrap':
      return `💰 據點起晒所有工程，賣咗 10 份多餘建材，賺 $${d.money}`;
    case 'auto': {
      const what = d.what === 'soldier' ? CLASSES[d.cls as SoldierClass].label : d.what === 'base' ? '據點' : `${NEED_LABEL[d.what as keyof typeof NEED_LABEL]}箱`;
      return `🤖 自動指揮：空投${what}（${d.why}）`;
    }
    case 'tower':
      return `🗼 ${e.who} 上咗哨塔`;
    case 'job':
      return `· ${e.who} 轉做 ${JOB_LABEL[d.job as Job]}`;
    case 'breach':
      return `🧱 據點路障被打爛咗！`;
    case 'blast':
      return d.hurt ? `💥 爆炸屍自爆，炸傷 ${d.hurt} 個人` : `💥 爆炸屍爆咗`;
    case 'brute':
      return `🦍 ${e.who} 殺咗一隻大隻佬`;
    case 'treat':
      return `⛑ ${e.who} 幫 ${d.to} 包紮`;
    case 'nosoldier':
      return `⚠️ 冇兵喇！${d.hours} 個鐘內空降新兵，否則全軍覆沒`;
    case 'radio': {
      const w = d.who;
      if (d.pick === -1) return `📻 ${w}搵你：${{ trade: '商隊想同你換嘢', refugees: '有人想加入據點', distress: '求救訊號', tribute: '勒索你交物資', airdrop: '軍方可以掟補給', scientist: '有個研究員想搬嚟', merc: '有個老兵搵工' }[d.kind as string] ?? ''}`;
      switch (d.kind) {
        case 'trade': return d.pick === 3 ? `📻 冇同${w}做生意` : `📻 同${w}換咗貨：${['彈藥', '藥', '金屬'][d.pick as number]}`;
        case 'refugees': return d.n ? `📻 收留咗${w}嘅 ${d.n} 個人${d.bitten ? `…🚨 入面有人畀咬過，${d.bitten} 個喺主樓入面變咗喪屍！` : ''}` : `📻 冇收留${w}嘅人，佢哋好唔高興`;
        case 'distress': return d.pick === 0 ? `📻 救咗${w}：帶返 ${d.n} 個人${d.sample ? '同一個病毒樣本 🧪' : ''}${d.hurt ? `，${d.hurt} 受咗傷` : ''}` : `📻 冇理${w}嘅求救`;
        case 'tribute': return d.pick === 0 ? `📻 交咗保護費畀${w}` : `📻 拒絕咗${w}嘅勒索：今晚小心`;
        case 'raid': return `💥 ${w}夜襲！炸開咗 ${d.walls} 段路障，引咗 ${d.n} 隻喪屍過嚟`;
        case 'airdrop': return `📻 ${w}掟咗一箱${['彈藥', '藥', '糧'][d.pick as number]}落嚟`;
        case 'scientist': return d.pick === 0 ? `📻 研究員搬咗嚟：研究 +6${d.sample ? '，仲帶咗一個樣本 🧪' : ''}` : '📻 冇請個研究員';
        case 'merc': return d.pick === 0 ? `📻 請咗${w}介紹嘅老兵` : '📻 冇請個老兵';
        case 'gift': return `📻 ${w}送咗彈藥、藥同糧過嚟`;
      }
      return '';
    }
    case 'liberated':
      if (d.what === 'hold') return `🏙 夠晒大廈、全部清乾淨！守住 ${d.hours} 個鐘冇喪屍入屋，呢區就解放`;
      return `🏙 成區解放！據點已經控制 ${d.n} 座大廈`;
    case 'endless':
      return '♾️ 無盡模式開始：疫苗有咗，但喪屍一日比一日多，睇你守得幾耐';
    case 'over':
      return `☠️ 全軍覆沒，撐到第 ${d.day} 日`;
    case 'wallbuilt':
      return `· ${e.who ?? '有人'} 起好一個路障`;
    case 'closed':
      return `🧱 所有街口封好晒（${d.walls} 個路障），據點圍起咗`;
    case 'train':
      return `🪖 ${e.who}（${SKILL_LABEL[d.skill as Skill]}）開始受訓做民兵${d.player ? '（你落嘅單）' : ''}`;
    case 'alarm':
      return `🚨 ${e.who}喺哨塔見到 ${d.n} 隻喪屍${d.inside ? `已經入咗據點（${d.dir}面）` : `由${d.dir}面埋緊嚟`}，通知晒下面`;
    case 'turretdown':
      return d.what === 'tent' ? `💥 一個醫療帳篷畀喪屍打爛咗，要醫護兵去整` : `💥 一座自動炮台畀喪屍打爛咗，要工程兵去整`;
    case 'defend':
      return `📣 ${d.dir}面路障被打${d.n ? `（${d.n} 隻）` : ''}，叫 ${d.send} 個兵去頂住`;
    case 'recruit':
      return `📻 據點用 ${d.food} 份糧收留緊一個倖存者${d.player ? '（你落嘅單）' : ''}，4 個鐘後到`;
    case 'recruited':
      return `🙋 ${e.who}（${SKILL_LABEL[d.skill as Skill] ?? '平民'}）嚟到據點，加入做嘢`;
    case 'trained':
      return `🎖 ${e.who} 受訓完成，做咗${CLASSES[d.cls as SoldierClass].label}（民兵）`;
    default:
      return e.type;
  }
}

export { ACTION_LABEL };
