const mongoose = require("mongoose");
const DnD_CarBuilder = require("../../../models/dnd/charBuilderModel");
const {
  loadFeaturesFromJson,
  loadLevelsFromJson
} = require("../jsonLoaders/JsonPathMiddleware");

const ACTION_GROUPS = [
  { actionType: "action", title: "Actions" },
  { actionType: "free_action", title: "Free Actions" },
  { actionType: "bonus_action", title: "Bonus Actions" },
  { actionType: "reaction", title: "Reactions" },
  { actionType: "passive", title: "Passives" },
  { actionType: "choice", title: "Choices" }
];

const normalizeIndex = (value) =>
  String(value || "").trim().toLowerCase().replace(/[_-]+/g, "-");

const getSelectedSubclassIndexes = (characterClass, classIndex, features) => {
  const abilities = Array.isArray(characterClass.abilities) ? characterClass.abilities : [];

  return new Set(
    abilities
      .filter((ability) => String(ability.conditionId || "") !== "feat")
      .filter((ability) => {
        const choiceFeature = features.find((feature) =>
          normalizeIndex(feature?.index) === normalizeIndex(ability.index) &&
          normalizeIndex(feature?.class?.index) === classIndex &&
          feature.choice?.type === "subclass"
        );
        const availableIndexes = Array.isArray(choiceFeature?.choice?.from?.options)
          ? choiceFeature.choice.from.options
            .map((option) => normalizeIndex(option?.item?.index))
            .filter(Boolean)
          : [];

        return availableIndexes.includes(normalizeIndex(ability.optionIndex));
      })
      .map((ability) => normalizeIndex(ability.optionIndex))
  );
};

// usedSlots entries of the class features: { reference: "feature", index, consumed }
const FEATURE_USE_REFERENCE = "feature";

const getFeatureUsesByIndex = (character) => {
  const usesByIndex = new Map();
  (Array.isArray(character?.usedSlots) ? character.usedSlots : []).forEach((slot) => {
    if (String(slot?.reference || "") !== FEATURE_USE_REFERENCE) return;
    const index = normalizeIndex(slot.index);
    const consumed = Math.floor(Number(slot.consumed));
    if (index && Number.isFinite(consumed) && consumed > 0) {
      usesByIndex.set(index, (usesByIndex.get(index) || 0) + consumed);
    }
  });
  return usesByIndex;
};

const getCharacterActionGroups = (character, featuresCatalog, levelsCatalog) => {
  const groupsByActionType = new Map(ACTION_GROUPS.map(({ actionType }) => [actionType, []]));
  const selectedClasses = Array.isArray(character.classes) ? character.classes : [];
  const featureUsesByIndex = getFeatureUsesByIndex(character);

  selectedClasses.forEach((characterClass) => {
    const classIndex = normalizeIndex(characterClass?.index);
    const classLevel = Number(characterClass?.level || 0);

    if (!classIndex || !Number.isFinite(classLevel) || classLevel <= 0) {
      return;
    }

    const classAbilities = Array.isArray(characterClass.abilities) ? characterClass.abilities : [];
    const selectedSubclassIndexes = getSelectedSubclassIndexes(
      characterClass,
      classIndex,
      featuresCatalog
    );
    const eligibleFeatureIndexes = new Set(
      levelsCatalog
        .filter((levelData) =>
          normalizeIndex(levelData?.class?.index) === classIndex &&
          Number(levelData.level) <= classLevel
        )
        .flatMap((levelData) =>
          Array.isArray(levelData.features)
            ? levelData.features.map((feature) => normalizeIndex(feature?.index))
            : []
        )
        .filter(Boolean)
    );

    featuresCatalog.forEach((feature) => {
      const featureIndex = normalizeIndex(feature?.index);
      const actionType = String(feature?.action_type || "");
      const subclassIndex = normalizeIndex(feature?.subclass?.index);
      const isSubclassFeature = Boolean(subclassIndex);
      const isSelectedSubclassFeature = isSubclassFeature &&
        selectedSubclassIndexes.has(subclassIndex);
      const featureLevel = Number(feature?.level);
      const parentIndex = normalizeIndex(feature?.parent?.index);

      // Sub-abilitățile cu "parent" apar doar dacă userul le-a ales:
      // abilities -> index === parent.index și abilities -> optionIndex === feature.index.
      const isSelectedParentOption = Boolean(parentIndex) && classAbilities.some((ability) =>
        String(ability.conditionId || "") !== "feat" &&
        normalizeIndex(ability.index) === parentIndex &&
        normalizeIndex(ability.optionIndex) === featureIndex
      );

      if (parentIndex && !isSelectedParentOption) {
        return;
      }

      const isLevelEligibleChoice = (isSelectedSubclassFeature || isSelectedParentOption) &&
        Number.isFinite(featureLevel) &&
        featureLevel <= classLevel;

      if (
        !featureIndex ||
        normalizeIndex(feature?.class?.index) !== classIndex ||
        (isSubclassFeature && !isSelectedSubclassFeature) ||
        (!eligibleFeatureIndexes.has(featureIndex) && !isLevelEligibleChoice) ||
        !groupsByActionType.has(actionType)
      ) {
        return;
      }

      if (feature.subclass?.subchoice) {
        const subchoiceIsSelected = classAbilities.some((ability) =>
          String(ability.conditionId || "") !== "feat" &&
          normalizeIndex(ability.index) === normalizeIndex(feature.subclass.subchoice) &&
          normalizeIndex(ability.optionIndex) === featureIndex
        );

        if (!subchoiceIsSelected) {
          return;
        }
      }

      const descriptions = Array.isArray(feature.desc) ? feature.desc : [feature.desc];
      groupsByActionType.get(actionType).push({
        ...feature,
        description: descriptions.filter(Boolean).join(" "),
        specificValues: null,
        resourceCount: null,
        resourceUnlimited: false,
        resourceUsed: 0, // usedSlots -> consumed (0..resourceCount)
        usageIndex: featureIndex, // usedSlots -> index
        rangeLabel: "",
        damageNotation: ""
      });
    });

    const classFeatures = Array.from(groupsByActionType.values()).flat().filter(
      (feature) => normalizeIndex(feature.class?.index) === classIndex
    );
    const featureIndexes = new Set(classFeatures.map((feature) => normalizeIndex(feature.index)));
    // A class_specific key names the feature exactly ("rage", "portent") or is the
    // base of numbered variants ("action-surge" -> "action-surge-2-uses",
    // "channel_divinity" -> "channel-divinity-1-rest"). The uses follow the key,
    // so they survive a level up that swaps the variant.
    const matchingFeatureIndexes = (specificKey) => {
      if (featureIndexes.has(specificKey)) return [specificKey];
      const numbered = new RegExp(`^${specificKey.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}-\\d+-(uses?|rests?)$`);
      return Array.from(featureIndexes).filter((index) => numbered.test(index));
    };
    const resourceKeyByFeature = new Map();
    const specificValuesByFeature = new Map();
    const applicableLevelData = levelsCatalog
      .filter((levelData) =>
        normalizeIndex(levelData?.class?.index) === classIndex &&
        Number(levelData.level) <= classLevel &&
        (
          !levelData.subclass?.index ||
          selectedSubclassIndexes.has(normalizeIndex(levelData.subclass.index))
        )
      )
      .sort((first, second) => Number(first.level) - Number(second.level));

    applicableLevelData.forEach((levelData) => {
      ["class_specific", "subclass_specific"].forEach((specificField) => {
        const specificData = levelData[specificField];
        if (!specificData || typeof specificData !== "object" || Array.isArray(specificData)) {
          return;
        }

        Object.entries(specificData).forEach(([specificIndex, value]) => {
          const normalizedSpecificIndex = normalizeIndex(specificIndex);
          matchingFeatureIndexes(normalizedSpecificIndex).forEach((featureIndex) => {
            const featureSpecificValues = specificValuesByFeature.get(featureIndex) || {};
            if (value && typeof value === "object" && !Array.isArray(value)) {
              Object.assign(featureSpecificValues, value);
            } else {
              featureSpecificValues.value = value;
            }
            specificValuesByFeature.set(featureIndex, featureSpecificValues);
            resourceKeyByFeature.set(featureIndex, normalizedSpecificIndex);
          });
        });
      });
    });

    // several variants of one resource can be listed (action-surge-1-use and
    // action-surge-2-uses at fighter 17): the boxes go on the highest level one
    const resourceOwnerByKey = new Map();
    classFeatures.forEach((feature) => {
      const resourceKey = resourceKeyByFeature.get(normalizeIndex(feature.index));
      if (!resourceKey) return;
      const owner = resourceOwnerByKey.get(resourceKey);
      if (!owner || Number(feature.level || 0) > Number(owner.level || 0)) {
        resourceOwnerByKey.set(resourceKey, feature);
      }
    });

    classFeatures.forEach((feature) => {
      const specificValues = specificValuesByFeature.get(normalizeIndex(feature.index));
      if (!specificValues) {
        return;
      }
      const resourceKey = resourceKeyByFeature.get(normalizeIndex(feature.index));
      const ownsResource = resourceOwnerByKey.get(resourceKey) === feature;
      feature.usageIndex = resourceKey || feature.usageIndex;

      feature.specificValues = specificValues;

      // 5e-SRD-Levels.json -> class_specific / subclass_specific (valorile nivelului curent)
      // range: picioare -> "30 ft."
      const range = Number(specificValues.range);
      if (Number.isFinite(range) && range > 0) {
        feature.rangeLabel = `${range} ft.`;
      }

      // dice_count + dice_value -> notatie de zar "XdY" (acelasi format ca damageAmount la spell-uri)
      const diceCount = Number(specificValues.dice_count);
      const diceValue = Number(specificValues.dice_value);
      if (
        Number.isInteger(diceCount) && diceCount > 0 &&
        Number.isInteger(diceValue) && diceValue > 0
      ) {
        feature.damageNotation = `${diceCount}d${diceValue}`;
      }

      // count_slots = how many times the feature can be used (9999 = unlimited).
      // Plain "count" is not read: it also means other things (extra-attack = attacks).
      const hasUseCount = specificValues.count_slots !== undefined && specificValues.count_slots !== null;
      const count = Number(specificValues.count_slots);
      if (ownsResource && hasUseCount && Number.isInteger(count) && count >= 0) {
        if (count === 9999) {
          feature.resourceUnlimited = true;
        } else {
          feature.resourceCount = count;
          feature.resourceUsed = Math.min(count, featureUsesByIndex.get(feature.usageIndex) || 0);
        }
      }
    });
  });

  return ACTION_GROUPS.map(({ actionType, title }) => ({
    actionType,
    title,
    features: groupsByActionType.get(actionType).sort(
      (firstFeature, secondFeature) => Number(firstFeature.level || 0) - Number(secondFeature.level || 0)
    )
  }));
};

const abilitiesSlotsMiddleware = async (req, res, next) => {
  const { characterId, userId } = req.params;

  if (
    !characterId ||
    !mongoose.Types.ObjectId.isValid(characterId) ||
    !req.session?.user_id ||
    String(req.session.user_id) !== String(userId)
  ) {
    return next();
  }

  try {
    const character = await DnD_CarBuilder.findOne({
      _id: characterId,
      userLink: userId
    });

    if (!character) {
      return next();
    }

    const featuresCatalog = loadFeaturesFromJson();
    const levelsCatalog = loadLevelsFromJson();

    req.characterForSheet = character;
    req.characterActionGroups = getCharacterActionGroups(
      character,
      featuresCatalog,
      levelsCatalog
    );

    return next();
  } catch (error) {
    return next(error);
  }
};

// Spend (+1) or restore (-1) one use of a class feature with a limited count.
// The feature must be one of the character's action features right now.
// Returns { valid, changed, used, total }.
const adjustCharacterFeatureUses = (
  character,
  featureIndex,
  delta,
  { featuresCatalog = loadFeaturesFromJson(), levelsCatalog = loadLevelsFromJson() } = {}
) => {
  const index = normalizeIndex(featureIndex);
  if (!index || ![-1, 1].includes(delta)) {
    return { valid: false, changed: false };
  }

  const feature = getCharacterActionGroups(character, featuresCatalog, levelsCatalog)
    .flatMap((group) => group.features)
    .find((entry) =>
      normalizeIndex(entry.usageIndex) === index &&
      Number.isInteger(entry.resourceCount) &&
      entry.resourceCount > 0
    );
  if (!feature) {
    return { valid: false, changed: false };
  }

  const total = feature.resourceCount;
  const used = feature.resourceUsed;
  const nextUsed = Math.max(0, Math.min(total, used + delta));
  const otherSlots = (Array.isArray(character.usedSlots) ? character.usedSlots : []).filter(
    (slot) => !(
      String(slot?.reference || "") === FEATURE_USE_REFERENCE &&
      normalizeIndex(slot.index) === index
    )
  );

  character.usedSlots = [
    ...otherSlots,
    ...(nextUsed > 0
      ? [{ reference: FEATURE_USE_REFERENCE, index: String(feature.usageIndex), consumed: nextUsed }]
      : [])
  ];

  return { valid: true, changed: nextUsed !== used, used: nextUsed, total };
};

module.exports = {
  abilitiesSlotsMiddleware,
  adjustCharacterFeatureUses,
  getCharacterActionGroups
};
