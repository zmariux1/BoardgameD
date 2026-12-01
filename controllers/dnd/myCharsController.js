const moment = require("moment");
const mongoose = require("mongoose");
const User = require("../../models/userModel");
const UserPlus = require("../../models/userPlusDataModel");
const bcrypt = require("bcrypt");
const axios = require('axios');
const { parseString } = require('xml2js'); 
const dotenv = require("dotenv").config();

const nodemailer = require("nodemailer");

// const config = require("../../config/config");

const randomString = require("randomstring");
const { loadBackgroundsFromJson } = require("../../middleware/dnd/jsonLoaders/JsonPathMiddleware");
const { getCharacterBuilderRedirect } = require("../../middleware/dnd/charSheet/charCompletionMiddleware");


// DND begins here ________________________________________________
const DnD_CharBuilder = require("../../models/dnd/charBuilderModel");
const fs = require("fs");
const path = require("path");
const multer = require("multer");

// XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX





// const fs = require("fs");
// const path = require("path");

// const classesJsonPath = path.join(__dirname, "../../data/2014/en/5e-SRD-Classes.json");

// const loadClassesFromJson = () => {
//   try {
//     const raw = fs.readFileSync(classesJsonPath, "utf8");
//     const parsed = JSON.parse(raw);
//     return Array.isArray(parsed) ? parsed : [];
//   } catch (error) {
//     console.error("Eroare la citirea Classes.json pentru D&D:", error);
//     return [];
//   }
// };


const myCharsLoad = async (req, res) => {
  try {
    const userId = req.params.userId;
    console.log("[MY CHARS] entering myCharsLoad");
    console.log("[MY CHARS] userId:", userId);

    if (!req.session.user_id) {
      return res.redirect("/login");
    }

    if (req.session.user_id.toString() !== userId.toString()) {
      return res.status(403).send("Unauthorized");
    }

    // Încarc toate caracterele pentru user
    const characters = await DnD_CharBuilder.find({ userLink: userId });
    const backgroundCatalog = loadBackgroundsFromJson();

    console.log("[MY CHARS] loaded characters count:", characters.length);

    // Procesez caracterele pentru a calcula nivelul total
    const processedCharacters = characters.map(char => {
      // Calculez nivelul total din toate clasele
      const totalLevel = char.classes && Array.isArray(char.classes)
        ? char.classes.reduce((sum, cls) => sum + Number(cls.level || 0), 0)
        : 0;

      // Iau prima clasă
      const primaryClass = char.classes && Array.isArray(char.classes) && char.classes.length > 0
        ? char.classes[0]
        : { index: "", level: "0" };
      const selectedBackgroundIndex = String(char.background?.index || "").trim().toLowerCase();
      const selectedBackground = backgroundCatalog.find(
        background => String(background.index || "").trim().toLowerCase() === selectedBackgroundIndex
      ) || null;

      // Personaj incomplet -> cardul duce in builder la primul pas lipsa, nu in charSheet
      const builderRedirect = getCharacterBuilderRedirect(userId, char);
      const sheetHref = builderRedirect || `/${userId}/dnd/char/${char._id}`;

      return {
        sheetHref,
        isComplete: !builderRedirect,
        _id: char._id,
        charName: char.charName || "Unnamed Character",
        charAvatar: char.charAvatar || "/images/characters/default-avatar.jpg",
        selectedBackground,
        race: char.race,
        classes: char.classes || [],
        totalLevel: totalLevel,
        primaryClass: primaryClass,
        isPlayable: char.isPlayable
      };
    });

    // Get user data again for session user_id
    const userDataSession = await User.findById(req.session.user_id);

    return res.render("userAccess/dnd/char/myChars", {
      userId,
      userDataSession,
      characters: processedCharacters,
      pageTitle: "My Characters"
    }, (err, html) => {
      if (err) {
        console.error("[MY CHARS] render error:", err);
        return res.status(500).send("Eroare la renderizarea paginii.");
      }

      console.log("[MY CHARS] render success; html length:", html.length);
      return res.send(html);
    });
  } catch (error) {
    console.error("[MY CHARS] myCharsLoad error:", error);
    return res.status(500).send("Eroare la încărcarea caracterelor.");
  }
};








// ==========================================
// ANIME CHARACTER NAMES
// ==========================================

const ANIME_CHARACTER_NAMES = [
    "Goku",
    "Gohan",
    "Piccolo",
    "Trunks",
    "Naruto",
    "Sasuke",
    "Sakura",
    "Kakashi",
    "Luffy",
    "Zoro",
    "Nami",
    "Sanji",
    "Ace",
    "Pikachu",
    "Ash",
    "Misty",
    "Gojo",
    "Megumi",
    "Nobara",
    "Eren",
    "Levi",
    "Armin",
    "Ichigo",
    "Rukia",
    "Aizen",
    "Saitama",
    "Genos",
    "Deku",
    "All Might",
    "Edward",
    "Roy",
    "Spike",
    "Faye",
    "Rei",
    "Joseph",
    "Natsu",
    "Lucy",
    "Asuna",
    "Anya",
    "Loid",
    "Yor",
    "Frieren",
    "Rem",
    "Emilia",
    "Subaru",
    "Conan",
    "Vash",
    "Alucard",
    "Guts",
    "Astro"
];


// ==========================================
// CREATE CHARACTER
// ==========================================

const createCharacterUP = async (req, res) => {

  try {

    // ==========================================
    // USER ID
    // ==========================================

    const userId = req.params.userId;


    // ==========================================
    // VERIFY SESSION
    // ==========================================

    if (!req.session.user_id) {
      return res.redirect("/login");
    }


    // ==========================================
    // VERIFY THAT THE REQUEST BELONGS
    // TO THE CURRENT USER
    // ==========================================

    if (
      req.session.user_id.toString() !==
      userId.toString()
    ) {
      return res.status(403).send("Unauthorized");
    }


    // ==========================================
    // GENERATE RANDOM CHARACTER NAME
    // ==========================================

    const randomIndex = Math.floor(
      Math.random() * ANIME_CHARACTER_NAMES.length
    );

    const randomCharacterName =
      ANIME_CHARACTER_NAMES[randomIndex];


    // ==========================================
    // CREATE EMPTY CHARACTER
    // ==========================================

    const newCharacter = await DnD_CharBuilder.create({

      userLink: userId,

      charName: randomCharacterName,

      charAvatar: "",

      isPlayable: false,

      race: {
          index: ""
      },

      classes: [],

      subclass: {
          index: "",
          level: "",
          abilities: []
      },

      abilityScores: [],

      background: {
        index: "",
        choices: []
      }

    });


    // ==========================================
    // REDIRECT TO CHARACTER BUILDER
    // ==========================================

    return res.redirect(
        `/${userId}/dnd/builder/${newCharacter._id}/species/choose`
    );


  } catch (error) {

    console.error(
      "Error creating character:",
      error
    );

    return res.status(500).render("error", {
      error: "Nu s-a putut crea personajul."
    });

  }

};




const charNameUP = async (req, res) => {
  try {
    const userId = req.params.userId;
    const characterId = req.params.characterId;
    const charName = req.body && req.body.charName !== undefined
      ? String(req.body.charName).trim()
      : '';

    if (!req.session.user_id) {
      return res.redirect('/login');
    }

    if (req.session.user_id.toString() !== userId.toString()) {
      return res.status(403).send('Unauthorized');
    }

    if (!characterId || !mongoose.Types.ObjectId.isValid(characterId)) {
      return res.status(400).send('characterId invalid.');
    }

    if (!charName) {
      return res.status(400).send('Numele personajului nu poate fi gol.');
    }

    const character = await DnD_CharBuilder.findOne({
      _id: characterId,
      userLink: userId
    });

    if (!character) {
      return res.status(404).send('Characterul nu a fost găsit.');
    }

    character.charName = charName;
    await character.save();

    return res.redirect(`/${userId}/dnd/builder/${characterId}/background`);
  } catch (error) {
    console.error('charNameUP error:', error);
    return res.status(500).json({
      success: false,
      message: 'Eroare la salvarea numelui personajului.'
    });
  }
};






// =====================================================================
// CHARACTER AVATAR (background.ejs -> .character-avatar)
// POST /:userId/dnd/builder/:characterId/avatar   (multipart, field "charAvatar")
// Saved in public/img/user/characters/<id>.<ext>; Character.charAvatar = public path.
// The previous uploaded avatar is deleted.
// =====================================================================

const AVATAR_DIRECTORY = path.join(__dirname, "../../public/img/user/characters");
const AVATAR_PUBLIC_PATH = "/img/user/characters/";
const AVATAR_TYPES = {
  ".png": { mimetype: "image/png", ext: "png" },
  ".jpg": { mimetype: "image/jpeg", ext: "jpg" },
  ".jpeg": { mimetype: "image/jpeg", ext: "jpg" },
  ".webp": { mimetype: "image/webp", ext: "webp" }
};
const getAvatarType = (file) => {
  const type = AVATAR_TYPES[path.extname(file.originalname || "").toLowerCase()];
  return type && type.mimetype === file.mimetype ? type : null;
};

const avatarUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => {
      fs.mkdirSync(AVATAR_DIRECTORY, { recursive: true });
      callback(null, AVATAR_DIRECTORY);
    },
    filename: (req, file, callback) => {
      callback(null, `${new mongoose.Types.ObjectId()}.${getAvatarType(file).ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => (getAvatarType(file) ? callback(null, true) : callback(new Error("type")))
}).single("charAvatar");

const removeAvatarFile = (publicPath) => {
  if (!String(publicPath || "").startsWith(AVATAR_PUBLIC_PATH)) return;
  const fileName = path.basename(publicPath);
  fs.promises.unlink(path.join(AVATAR_DIRECTORY, fileName)).catch(() => {});
};

const charAvatarUP = (req, res) => {
  const { userId, characterId } = req.params;
  const back = (query) => res.redirect(`/${userId}/dnd/builder/${characterId}/background?${query}#character-avatar`);

  if (!req.session.user_id) return res.redirect('/login');
  if (String(req.session.user_id) !== String(userId)) return res.status(403).send('Unauthorized');
  if (!mongoose.Types.ObjectId.isValid(characterId)) return res.status(400).send('characterId invalid.');

  avatarUpload(req, res, async (uploadError) => {
    if (uploadError) {
      return back(`avatar=${uploadError.code === 'LIMIT_FILE_SIZE' ? 'too-big' : 'type'}`);
    }
    if (!req.file) return back('avatar=missing');

    try {
      const character = await DnD_CharBuilder.findOne({ _id: characterId, userLink: userId });
      if (!character) {
        removeAvatarFile(`${AVATAR_PUBLIC_PATH}${req.file.filename}`);
        return res.status(404).send('Characterul nu a fost găsit.');
      }

      const previousAvatar = character.charAvatar;
      character.charAvatar = `${AVATAR_PUBLIC_PATH}${req.file.filename}`;
      await character.save();
      removeAvatarFile(previousAvatar);
      return back('avatar=saved');
    } catch (error) {
      console.error('charAvatarUP error:', error);
      removeAvatarFile(`${AVATAR_PUBLIC_PATH}${req.file.filename}`);
      return back('avatar=error');
    }
  });
};

module.exports = {
  myCharsLoad,
  createCharacterUP,
  charNameUP,
  charAvatarUP
};
