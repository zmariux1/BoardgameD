// =====================================================================
// WEAPON ACTIONS (charSheet.ejs -> .actions-card)
// =====================================================================
// Weapons held in Main Hand / Secondary Hand / Both Hands become actions with the same
// shape as the class features of abilitiesSlotsMiddleware.js (name, description, rangeLabel,
// damageNotation) plus the attack roll (attackNotation, attackLabel, abilityKey).
//
// Rules (SRD 5e):
// - Ability: melee -> STR, ranged -> DEX, finesse -> the higher of STR / DEX.
//   Monk (Martial Arts): monk weapons -> the higher of STR / DEX, and the Martial Arts die when
//   it is bigger than the weapon die (no armor and no shield).
// - Attack roll: 1d20 + ability modifier + proficiency bonus (when proficient) + magic bonus.
//   Proficiency: first class (all proficiencies) + other classes (multiclass proficiencies)
//   + racial traits (Dwarven Combat Training, Elf Weapon Training).
// - Damage: weapon die (versatile in Both Hands -> two-handed die) + ability modifier + magic bonus.
// - Secondary Hand with a weapon in the Main Hand: bonus action (two-weapon fighting), no positive
//   ability modifier on damage unless the character has the Two-Weapon Fighting style.
// - Fighting styles: Archery (+2 attack, ranged), Dueling (+2 damage, one melee weapon in one hand),
//   Great Weapon Fighting (reroll 1 and 2: only written in the description).
// - Unarmed Strike: always in Actions, 1d4 + STR damage, 1d20 + STR + proficiency to hit.
// - Classes that attack with CHA / WIS (e.g. Hexblade) are not configured yet.
// - Custom items (customItemsModel): the base weapon is the SRD item with the same index,
//   magic_item.damage_modifier is the magic bonus (attack and damage).
// =====================================================================

const {
  loadClassesFromJson,
  loadLevelsFromJson,
  loadTraitsFromJson
} = require("../jsonLoaders/JsonPathMiddleware");

const HAND_SLOTS = ['Main Hand', 'Secondary Hand', 'Both Hands'];
const ABILITY_NAMES = { STR: 'Strength', DEX: 'Dexterity' };

const norm = (value) => String(value || '').trim().toLowerCase();
const signed = (value) => (value >= 0 ? `+${value}` : `${value}`);
const propertyIndexes = (weapon) => (Array.isArray(weapon?.properties) ? weapon.properties : []).map((property) => norm(property.index));
const isWeapon = (item) => norm(item?.equipment_category?.index) === 'weapon' && !!item?.damage?.damage_dice;
const isShield = (item) => norm(item?.armor_category) === 'shield' || norm(item?.equipment_category?.index) === 'shields';
const isArmor = (item) => norm(item?.equipment_category?.index) === 'armor' && !isShield(item);

// "1d8" -> { count: 1, sides: 8 }
const parseDie = (dice) => {
  const match = String(dice || '').trim().match(/^(\d+)d(\d+)$/i);
  return match ? { count: Number(match[1]), sides: Number(match[2]) } : null;
};

const damageNotation = (dice, bonus) => `${dice}${bonus ? signed(bonus) : ''}`;

// "longsword" -> "longswords", "crossbow-light" -> "crossbows-light" (proficiency indexes)
const proficiencyNamesFor = (weapon) => {
  const index = norm(weapon.index);
  const [first, ...rest] = index.split('-');
  return new Set([
    index,
    `${index}s`,
    [`${first}s`, ...rest].join('-'),
    `${norm(weapon.weapon_category)}-weapons`
  ]);
};

// Weapon proficiencies of the character (indexes like "simple-weapons", "longswords").
const getWeaponProficiencies = (character, classCatalog, traitsCatalog) => {
  const proficiencies = new Set();
  (Array.isArray(character.classes) ? character.classes : []).forEach((characterClass, position) => {
    const classData = classCatalog.find((item) => item.index === characterClass?.index);
    const list = position === 0 ? classData?.proficiencies : classData?.multi_classing?.proficiencies;
    (list || []).forEach((proficiency) => proficiencies.add(norm(proficiency.index)));
  });

  const race = norm(character.race?.index);
  const subrace = norm(character.race?.subRace);
  traitsCatalog
    .filter((trait) =>
      (trait.races || []).some((item) => norm(item.index) === race) ||
      (subrace && (trait.subraces || []).some((item) => norm(item.index) === subrace)))
    .forEach((trait) => (trait.proficiencies || []).forEach((proficiency) => proficiencies.add(norm(proficiency.index))));

  return proficiencies;
};

// Chosen class options (fighting styles are saved as class abilities: optionIndex).
const getFightingStyles = (character) => {
  const options = (Array.isArray(character.classes) ? character.classes : [])
    .flatMap((characterClass) => (Array.isArray(characterClass.abilities) ? characterClass.abilities : []))
    .flatMap((ability) => [norm(ability.optionIndex), norm(ability.index)]);
  const has = (style) => options.some((option) => option.includes('fighting-style') && option.endsWith(style));
  return {
    archery: has('-archery'),
    dueling: has('-dueling'),
    twoWeapon: has('-two-weapon-fighting'),
    greatWeapon: has('-great-weapon-fighting')
  };
};

// Monk level + Martial Arts die (levels.json -> class_specific.martial_arts).
const getMartialArts = (character, levelsCatalog) => {
  const monk = (Array.isArray(character.classes) ? character.classes : []).find((item) => norm(item?.index) === 'monk');
  const level = Number(monk?.level) || 0;
  if (level < 1) return null;
  const levelData = levelsCatalog.find((item) =>
    norm(item.class?.index) === 'monk' && Number(item.level) === level && item.class_specific?.martial_arts);
  const martialArts = levelData?.class_specific?.martial_arts;
  return martialArts ? { count: Number(martialArts.dice_count) || 1, sides: Number(martialArts.dice_value) || 4 } : { count: 1, sides: 4 };
};

const rangeLabelFor = (weapon, properties) => {
  if (norm(weapon.weapon_range) === 'ranged') {
    const range = weapon.range || {};
    return range.long ? `${range.normal}/${range.long} ft.` : `${range.normal || 0} ft.`;
  }
  const reach = properties.includes('reach') ? 10 : 5;
  const thrown = weapon.throw_range;
  return properties.includes('thrown') && thrown?.normal
    ? `${reach} ft. (${thrown.normal}/${thrown.long || thrown.normal})`
    : `${reach} ft.`;
};

// Equipped hand weapons: SRD equipment + custom items built on an SRD weapon.
const getHandWeapons = (equipment, customItems) => {
  const inHand = (item) => item?.inventory?.equiped === true && HAND_SLOTS.includes(String(item.inventory.whereEquiped || ''));
  return [
    ...(equipment || []).filter((item) => inHand(item) && isWeapon(item)).map((item) => ({
      weapon: item,
      name: item.name,
      slot: item.inventory.whereEquiped,
      magicBonus: 0,
      key: `srd-${item.index}`
    })),
    ...(customItems || []).filter((item) => inHand(item) && isWeapon(item.baseEquipment)).map((item) => ({
      weapon: item.baseEquipment,
      name: item.magic_item?.name || item.baseEquipment.name,
      slot: item.inventory.whereEquiped,
      magicBonus: Number(item.magic_item?.damage_modifier) || 0,
      key: `custom-${item.index}`
    }))
  ];
};

/**
 * @returns {{ action: object[], bonus_action: object[] }} actions for the ACTION_GROUPS of abilitiesSlotsMiddleware.js
 */
const buildWeaponActions = ({ character, equipment, customItems, abilityModifiers, proficiencyBonus }) => {
  const result = { action: [], bonus_action: [] };
  const handWeapons = getHandWeapons(equipment, customItems);

  const modifiers = { STR: Number(abilityModifiers?.STR) || 0, DEX: Number(abilityModifiers?.DEX) || 0 };
  const proficiencies = getWeaponProficiencies(character, loadClassesFromJson(), loadTraitsFromJson());
  const styles = getFightingStyles(character);
  const martialArts = getMartialArts(character, loadLevelsFromJson());
  const wearsArmorOrShield = [...(equipment || []), ...(customItems || []).map((item) => ({ ...(item.baseEquipment || {}), inventory: item.inventory }))]
    .some((item) => item?.inventory?.equiped === true && (isArmor(item) || isShield(item)));
  const hasMainWeapon = handWeapons.some((item) => item.slot === 'Main Hand');
  const pb = Number(proficiencyBonus) || 0;

  handWeapons.forEach(({ weapon, name, slot, magicBonus, key }) => {
    const properties = propertyIndexes(weapon);
    const isRanged = norm(weapon.weapon_range) === 'ranged';
    const isMonkWeapon = !!martialArts && !wearsArmorOrShield && properties.includes('monk') && !isRanged;
    const notes = [];

    // ----- ability -----
    let abilityKey = 'STR';
    if (isRanged) abilityKey = 'DEX';
    else if (properties.includes('finesse') || isMonkWeapon) abilityKey = modifiers.DEX > modifiers.STR ? 'DEX' : 'STR';
    const abilityModifier = modifiers[abilityKey];

    // ----- attack -----
    const proficient = [...proficiencyNamesFor(weapon)].some((item) => proficiencies.has(item));
    const archery = styles.archery && isRanged ? 2 : 0;
    const attackBonus = abilityModifier + (proficient ? pb : 0) + magicBonus + archery;
    if (!proficient) notes.push('Not proficient: no proficiency bonus on the attack roll.');
    if (archery) notes.push('Archery: +2 to the attack roll.');

    // ----- damage die -----
    let dice = weapon.damage.damage_dice;
    let damageType = weapon.damage.damage_type?.name || '';
    if (slot === 'Both Hands' && properties.includes('versatile') && weapon.two_handed_damage?.damage_dice) {
      dice = weapon.two_handed_damage.damage_dice;
      damageType = weapon.two_handed_damage.damage_type?.name || damageType;
      notes.push('Versatile: used with both hands.');
    }
    if (isMonkWeapon) {
      const die = parseDie(dice);
      if (die && martialArts.count * martialArts.sides > die.count * die.sides) {
        dice = `${martialArts.count}d${martialArts.sides}`;
        notes.push(`Martial Arts: ${dice} instead of the weapon die.`);
      }
    }

    // ----- damage bonus -----
    const isOffHand = slot === 'Secondary Hand' && hasMainWeapon;
    let damageBonus = abilityModifier;
    if (isOffHand && !styles.twoWeapon && abilityModifier > 0) damageBonus = 0;
    damageBonus += magicBonus;
    const dueling = styles.dueling && !isRanged && slot !== 'Both Hands' && handWeapons.length === 1 && !properties.includes('two-handed');
    if (dueling) {
      damageBonus += 2;
      notes.push('Dueling: +2 damage.');
    }
    if (styles.greatWeapon && !isRanged && slot === 'Both Hands' && (properties.includes('two-handed') || properties.includes('versatile'))) {
      notes.push('Great Weapon Fighting: reroll a 1 or 2 on a damage die (keep the new roll).');
    }
    if (isOffHand) {
      notes.unshift(styles.twoWeapon
        ? 'Bonus action after you attack with your main-hand weapon. Two-Weapon Fighting: your ability modifier is added to the damage.'
        : 'Bonus action after you attack with your main-hand weapon. Your ability modifier is not added to the damage (unless it is negative).');
      if (!properties.includes('light')) notes.push('Two-weapon fighting needs light weapons in both hands.');
    }
    if (magicBonus) notes.push(`Magic weapon: ${signed(magicBonus)} to attack and damage.`);

    const description = [
      `${weapon.category_range || weapon.weapon_category || 'Weapon'} · ${slot}`,
      `Attack: 1d20 ${signed(attackBonus)} (${ABILITY_NAMES[abilityKey]}${proficient ? ' + proficiency' : ''}). Damage: ${damageNotation(dice, damageBonus)}${damageType ? ` ${damageType.toLowerCase()}` : ''}.`,
      properties.length ? `Properties: ${(weapon.properties || []).map((property) => property.name).join(', ')}.` : '',
      ...notes
    ].filter(Boolean).join(' ');

    result[isOffHand ? 'bonus_action' : 'action'].push({
      index: `weapon-${key}-${norm(slot).replace(/\s+/g, '-')}`,
      name: `${name}${isOffHand ? ' (off-hand)' : ''}`,
      description,
      isWeapon: true,
      level: 0,
      rangeLabel: rangeLabelFor(weapon, properties),
      abilityKey,
      attackBonus,
      attackNotation: `1d20${signed(attackBonus)}`,
      attackLabel: signed(attackBonus),
      damageNotation: damageNotation(dice, damageBonus),
      damageType,
      resourceCount: null,
      resourceUnlimited: false
    });
  });

  // ----- Unarmed Strike: always available, after the weapons -----
  // 1d4 + STR damage; attack 1d20 + STR + proficiency (every character is proficient with unarmed strikes).
  const unarmedAttack = modifiers.STR + pb;
  result.action.push({
    index: 'weapon-unarmed-strike',
    name: 'Unarmed Strike',
    description: `Punch, kick, head-butt or a similar forceful blow. Attack: 1d20 ${signed(unarmedAttack)} (Strength + proficiency). Damage: ${damageNotation('1d4', modifiers.STR)} bludgeoning.`,
    isWeapon: true,
    level: 0,
    rangeLabel: '5 ft.',
    abilityKey: 'STR',
    attackBonus: unarmedAttack,
    attackNotation: `1d20${signed(unarmedAttack)}`,
    attackLabel: signed(unarmedAttack),
    damageNotation: damageNotation('1d4', modifiers.STR),
    damageType: 'Bludgeoning',
    resourceCount: null,
    resourceUnlimited: false
  });

  return result;
};

// Weapon actions go first in their groups (Actions / Bonus Actions).
const mergeWeaponActions = (actionGroups, weaponActions) => (Array.isArray(actionGroups) ? actionGroups : []).map((group) => {
  const weapons = weaponActions?.[group.actionType] || [];
  return weapons.length ? { ...group, features: [...weapons, ...(group.features || [])] } : group;
});

module.exports = {
  buildWeaponActions,
  mergeWeaponActions,
  getWeaponProficiencies,
  getFightingStyles
};
