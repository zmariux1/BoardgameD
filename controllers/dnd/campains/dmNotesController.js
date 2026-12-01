// =====================================================================
// DM NOTES (Campaign.charNotes)
// =====================================================================
// DM (dmOverview.ejs -> #privateNotesPopup, public/js/dnd/DM/dmOverview/dmNotes.js):
//   POST /dnd/dmOverview/:campaignId/notes                    create   (multipart)
//   POST /dnd/dmOverview/:campaignId/notes/:noteId            update   (multipart)
//   POST /dnd/dmOverview/:campaignId/notes/:noteId/delete     delete
//   POST /dnd/dmOverview/:campaignId/notes/:noteId/share      share / release   { charId, mode: next | all }
//   Every DM call answers JSON { success, notes } (the whole list, newest first).
// Player (charSheet.ejs -> Other Details -> DM PM, public/js/dnd/char/charSheet/dmMessages.js):
//   POST /:userId/dnd/char/:characterId/dm-notes/:campaignId/:noteId/respond   { decision, message }
//
// A note is private until shared. Not sequential: sharing shows all its parts.
// Sequential: each release shows one more part to that character; it stays one note.
// The player is told with the notification bell; his answer goes back to the DM
// (bell) and is kept in the note (responses).
//
// Writes use updateOne on charNotes only: the rest of the campaign document is
// not validated or touched.
// =====================================================================

const fs = require("fs");
const path = require("path");
const mongoose = require("mongoose");
const multer = require("multer");
const Campaign = require("../../../models/dnd/campainOverview");
const DnD_CharBuilder = require("../../../models/dnd/charBuilderModel");
const { createNotification } = require("../../../middleware/notifications/notificationMiddleware");

const MAX_NOTES = 300;
const MAX_PARTS = 12;
const MAX_TITLE = 120;
const MAX_TEXT = 4000;
const MAX_REPLY = 1000;
const MAX_RESPONSES_PER_CHAR = 50;

const IMAGE_DIRECTORY = path.join(__dirname, "../../../public/img/user/dmNotes");
const IMAGE_PUBLIC_PATH = "/img/user/dmNotes/";
const IMAGE_TYPES = {
  ".png": { mimetype: "image/png", ext: "png" },
  ".jpg": { mimetype: "image/jpeg", ext: "jpg" },
  ".jpeg": { mimetype: "image/jpeg", ext: "jpg" },
  ".webp": { mimetype: "image/webp", ext: "webp" }
};
const getImageType = (file) => {
  const type = IMAGE_TYPES[path.extname(file.originalname || "").toLowerCase()];
  return type && type.mimetype === file.mimetype ? type : null;
};

// One optional image per part: fields image_0 .. image_11
const noteUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => {
      fs.mkdirSync(IMAGE_DIRECTORY, { recursive: true });
      callback(null, IMAGE_DIRECTORY);
    },
    filename: (req, file, callback) => {
      callback(null, `${new mongoose.Types.ObjectId()}.${getImageType(file).ext}`);
    }
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: MAX_PARTS, fields: 20 },
  fileFilter: (req, file, callback) => (
    /^image_\d{1,2}$/.test(file.fieldname) && getImageType(file)
      ? callback(null, true)
      : callback(new Error("type"))
  )
}).any();

const text = (value, max) => String(value ?? "").trim().slice(0, max);
const sameId = (a, b) => String(a || "") === String(b || "");
const imageUrl = (image) => (image?.image_name && image?.image_ext
  ? `${IMAGE_PUBLIC_PATH}${image.image_name}.${image.image_ext}`
  : "");
const removeImage = (image) => {
  if (!image?.image_name || !/^[a-f0-9]{24}$/.test(image.image_name)) return;
  fs.promises.unlink(path.join(IMAGE_DIRECTORY, `${image.image_name}.${image.image_ext}`)).catch(() => {});
};
const removeUploadedFiles = (files) => (files || []).forEach((file) => {
  fs.promises.unlink(file.path).catch(() => {});
});

// Parts a character may see.
const visiblePartsCount = (note, share) => {
  const total = (note.parts || []).length;
  if (!share) return 0;
  return note.sequential ? Math.min(total, Number(share.releasedParts) || 0) : total;
};


// =====================================================================
// SERIALIZE
// =====================================================================

const sortNewestFirst = (notes) => [...notes].sort(
  (a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0)
);

// DM view: everything.
const serializeNotesForDm = (notes) => sortNewestFirst(notes || []).map((note) => ({
  id: String(note._id),
  title: note.title || "",
  townId: note.town?.townId ? String(note.town.townId) : "",
  townName: note.town?.name || "",
  sequential: Boolean(note.sequential),
  createdAt: note.createdAt,
  updatedAt: note.updatedAt,
  parts: (note.parts || []).map((part) => ({
    id: String(part._id),
    text: part.text || "",
    image: imageUrl(part.image)
  })),
  shares: (note.shares || []).map((share) => ({
    charId: String(share.charID),
    releasedParts: visiblePartsCount(note, share),
    firstSharedAt: share.firstSharedAt,
    lastReleasedAt: share.lastReleasedAt
  })),
  responses: (note.responses || []).map((response) => ({
    charId: String(response.charID),
    decision: response.decision,
    message: response.message || "",
    createdAt: response.createdAt
  }))
}));

// Player view: only the notes shared with this character, only the released parts.
const serializeNotesForCharacter = (campaigns, characterId) => {
  const rows = [];
  (campaigns || []).forEach((campaign) => {
    (campaign.charNotes || []).forEach((note) => {
      const share = (note.shares || []).find((entry) => sameId(entry.charID, characterId));
      const count = visiblePartsCount(note, share);
      if (!count) return;
      const parts = (note.parts || []).slice(0, count).map((part) => ({
        text: part.text || "",
        image: imageUrl(part.image)
      }));
      rows.push({
        id: String(note._id),
        campaignId: String(campaign._id),
        campaignName: campaign.name || "Campaign",
        title: note.title || "DM Message",
        townName: note.town?.name || "",
        parts,
        // sequential and not everything released yet: the player knows more may come
        moreToCome: Boolean(note.sequential) && count < (note.parts || []).length,
        releasedAt: share.lastReleasedAt || share.firstSharedAt || note.createdAt,
        responses: (note.responses || [])
          .filter((response) => sameId(response.charID, characterId))
          .map((response) => ({
            decision: response.decision,
            message: response.message || "",
            createdAt: response.createdAt
          }))
      });
    });
  });
  return rows.sort((a, b) => new Date(b.releasedAt || 0) - new Date(a.releasedAt || 0));
};

// Towns of the campaign, for the note's town select and filter.
const getCampaignTowns = (campaign) => (campaign?.continents || []).flatMap((continent) =>
  (continent.towns || []).map((town) => ({
    id: String(town._id),
    name: town.name || "Unknown",
    continent: continent.name || ""
  }))
);


// =====================================================================
// DM: shared helpers
// =====================================================================

const loadDmCampaign = (campaignId, userId) => Campaign.findOne({ _id: campaignId, userID: userId })
  .select("name userID participants continents charNotes")
  .lean();

const saveNotes = (campaignId, userId, charNotes) =>
  Campaign.updateOne({ _id: campaignId, userID: userId }, { $set: { charNotes } });

const checkDmRequest = (req, res) => {
  const userId = req.session?.user_id;
  const { campaignId, noteId } = req.params;
  if (!userId) {
    res.status(401).json({ success: false, error: "Log in again." });
    return null;
  }
  if (!mongoose.Types.ObjectId.isValid(campaignId) || (noteId && !mongoose.Types.ObjectId.isValid(noteId))) {
    res.status(400).json({ success: false, error: "Invalid id." });
    return null;
  }
  return { userId, campaignId, noteId };
};

// parts field: JSON [{ id?, text, removeImage?, file? }]; "file" = index of image_<n>
const readParts = (body, files, previousParts) => {
  let rows;
  try {
    rows = JSON.parse(body.parts || "[]");
  } catch (error) {
    return { error: "The note parts could not be read." };
  }
  if (!Array.isArray(rows)) return { error: "The note parts could not be read." };
  rows = rows.slice(0, MAX_PARTS);

  const filesByField = new Map((files || []).map((file) => [file.fieldname, file]));
  const previousById = new Map((previousParts || []).map((part) => [String(part._id), part]));
  const usedPreviousIds = new Set();
  const replacedImages = [];

  const parts = rows.map((row) => {
    const previous = previousById.get(String(row?.id || ""));
    if (previous) usedPreviousIds.add(String(previous._id));
    const file = Number.isInteger(row?.file) ? filesByField.get(`image_${row.file}`) : null;
    let image = previous?.image?.image_name ? { ...previous.image } : { image_name: "", image_ext: "" };

    if (file) {
      if (image.image_name) replacedImages.push(image);
      image = { image_name: path.parse(file.filename).name, image_ext: getImageType(file).ext };
    } else if (row?.removeImage && image.image_name) {
      replacedImages.push(image);
      image = { image_name: "", image_ext: "" };
    }

    return {
      _id: previous?._id || new mongoose.Types.ObjectId(),
      text: text(row?.text, MAX_TEXT),
      image
    };
  }).filter((part) => part.text || part.image.image_name);

  // parts the DM removed: their images go too
  (previousParts || []).forEach((part) => {
    if (!usedPreviousIds.has(String(part._id)) && part.image?.image_name) replacedImages.push(part.image);
  });

  return { parts, replacedImages };
};

const readTown = (body, campaign) => {
  const townId = String(body.townId || "");
  if (!townId) return { townId: null, name: "" };
  const town = getCampaignTowns(campaign).find((entry) => entry.id === townId);
  return town ? { townId: new mongoose.Types.ObjectId(town.id), name: town.name } : null;
};


// =====================================================================
// DM: create / update
// =====================================================================

const saveNoteUp = (req, res) => {
  const ids = checkDmRequest(req, res);
  if (!ids) return;
  const { userId, campaignId, noteId } = ids;

  noteUpload(req, res, async (uploadError) => {
    if (uploadError) {
      removeUploadedFiles(req.files);
      return res.status(400).json({
        success: false,
        error: uploadError.code === "LIMIT_FILE_SIZE"
          ? "An image is larger than 5 MB."
          : "Images must be PNG, JPG or WEBP."
      });
    }

    const fail = (status, error) => {
      removeUploadedFiles(req.files);
      return res.status(status).json({ success: false, error });
    };

    try {
      const campaign = await loadDmCampaign(campaignId, userId);
      if (!campaign) return fail(403, "Only the DM of this campaign can write notes.");

      const notes = campaign.charNotes || [];
      const existing = noteId ? notes.find((note) => sameId(note._id, noteId)) : null;
      if (noteId && !existing) return fail(404, "The note was not found.");
      if (!noteId && notes.length >= MAX_NOTES) return fail(400, `A campaign can hold ${MAX_NOTES} notes.`);

      const title = text(req.body.title, MAX_TITLE);
      if (!title) return fail(400, "The note needs a title.");
      const town = readTown(req.body, campaign);
      if (!town) return fail(400, "The town was not found in this campaign.");

      const { parts, replacedImages, error } = readParts(req.body, req.files, existing?.parts);
      if (error) return fail(400, error);
      if (!parts.length) return fail(400, "Write the note text or add an image.");

      const sequential = req.body.sequential === "on" || req.body.sequential === "true";
      const now = new Date();
      const note = {
        ...(existing || { _id: new mongoose.Types.ObjectId(), shares: [], responses: [], createdAt: now }),
        title,
        town,
        sequential,
        parts,
        updatedAt: now
      };
      // fewer parts than released: keep the counter inside the note
      note.shares = (note.shares || []).map((share) => ({
        ...share,
        releasedParts: Math.min(Number(share.releasedParts) || 0, parts.length)
      }));

      const nextNotes = existing
        ? notes.map((entry) => (sameId(entry._id, noteId) ? note : entry))
        : [...notes, note];
      await saveNotes(campaignId, userId, nextNotes);
      replacedImages.forEach(removeImage);

      return res.json({ success: true, noteId: String(note._id), notes: serializeNotesForDm(nextNotes) });
    } catch (saveError) {
      console.error("[DM NOTES] save error:", saveError);
      return fail(500, "The note could not be saved.");
    }
  });
};


// =====================================================================
// DM: delete
// =====================================================================

const deleteNoteUp = async (req, res) => {
  const ids = checkDmRequest(req, res);
  if (!ids) return;
  const { userId, campaignId, noteId } = ids;

  try {
    const campaign = await loadDmCampaign(campaignId, userId);
    if (!campaign) return res.status(403).json({ success: false, error: "Only the DM can delete notes." });
    const note = (campaign.charNotes || []).find((entry) => sameId(entry._id, noteId));
    if (!note) return res.status(404).json({ success: false, error: "The note was not found." });

    const nextNotes = (campaign.charNotes || []).filter((entry) => !sameId(entry._id, noteId));
    await saveNotes(campaignId, userId, nextNotes);
    (note.parts || []).forEach((part) => removeImage(part.image));
    return res.json({ success: true, notes: serializeNotesForDm(nextNotes) });
  } catch (error) {
    console.error("[DM NOTES] delete error:", error);
    return res.status(500).json({ success: false, error: "The note could not be deleted." });
  }
};


// =====================================================================
// DM: share / release to a character
// =====================================================================

const shareNoteUp = async (req, res) => {
  const ids = checkDmRequest(req, res);
  if (!ids) return;
  const { userId, campaignId, noteId } = ids;
  const charId = String(req.body?.charId || "");
  const mode = req.body?.mode === "all" ? "all" : "next";

  try {
    if (!mongoose.Types.ObjectId.isValid(charId)) {
      return res.status(400).json({ success: false, error: "Choose a character." });
    }
    const campaign = await loadDmCampaign(campaignId, userId);
    if (!campaign) return res.status(403).json({ success: false, error: "Only the DM can share notes." });

    const participant = (campaign.participants || []).find((entry) => sameId(entry.charID, charId));
    if (!participant?.userID) {
      return res.status(400).json({ success: false, error: "This character is not in the campaign." });
    }
    const notes = campaign.charNotes || [];
    const note = notes.find((entry) => sameId(entry._id, noteId));
    if (!note) return res.status(404).json({ success: false, error: "The note was not found." });

    const total = (note.parts || []).length;
    const share = (note.shares || []).find((entry) => sameId(entry.charID, charId));
    const already = visiblePartsCount(note, share);
    if (already >= total) {
      return res.status(409).json({ success: false, error: "This character already knows the whole note." });
    }

    const released = note.sequential && mode === "next" ? already + 1 : total;
    const now = new Date();
    const nextShare = {
      ...(share || { charID: new mongoose.Types.ObjectId(charId), userID: participant.userID, firstSharedAt: now }),
      releasedParts: released,
      lastReleasedAt: now
    };
    note.shares = share
      ? note.shares.map((entry) => (sameId(entry.charID, charId) ? nextShare : entry))
      : [...(note.shares || []), nextShare];
    note.updatedAt = now;

    await saveNotes(campaignId, userId, notes);

    await createNotification({
      recipientID: participant.userID,
      senderID: userId,
      campaignID: campaign._id,
      charID: participant.charID,
      type: "dm-note",
      title: "New message from your DM",
      message: `${note.title}${note.sequential && total > 1 ? ` (part ${released})` : ""}. Open your character sheet: Other Details, DM PM.`
        .slice(0, 500)
    }).catch((error) => console.error("[DM NOTES] notification error:", error.message));

    return res.json({ success: true, notes: serializeNotesForDm(notes) });
  } catch (error) {
    console.error("[DM NOTES] share error:", error);
    return res.status(500).json({ success: false, error: "The note could not be shared." });
  }
};


// =====================================================================
// PLAYER: approve / reject / reply
// =====================================================================

const DECISION_TITLES = {
  approved: "approved your note",
  rejected: "rejected your note",
  reply: "replied to your note"
};

const respondToNoteUp = async (req, res) => {
  const { userId, characterId, campaignId, noteId } = req.params;
  const decision = { approve: "approved", reject: "rejected", reply: "reply" }[req.body?.decision];
  const message = text(req.body?.message, MAX_REPLY);
  const fail = (status, error) => res.status(status).json({ success: false, error });

  try {
    if (!req.session?.user_id) return fail(401, "Log in again.");
    if (String(req.session.user_id) !== String(userId)) return fail(403, "Unauthorized");
    if (![characterId, campaignId, noteId].every((id) => mongoose.Types.ObjectId.isValid(id))) {
      return fail(400, "Invalid id.");
    }
    if (!decision) return fail(400, "Choose approve, reject or reply.");
    if (decision === "reply" && !message) return fail(400, "Write your reply.");

    const character = await DnD_CharBuilder.findOne({ _id: characterId, userLink: userId }).select("charName").lean();
    if (!character) return fail(404, "Character not found.");

    const campaign = await Campaign.findOne({
      _id: campaignId,
      participants: { $elemMatch: { charID: characterId, userID: userId } }
    }).select("name userID charNotes._id charNotes.title charNotes.sequential charNotes.parts._id charNotes.shares charNotes.responses.charID").lean();
    if (!campaign) return fail(404, "Campaign not found.");

    const note = (campaign.charNotes || []).find((entry) => sameId(entry._id, noteId));
    const share = note && (note.shares || []).find((entry) => sameId(entry.charID, characterId));
    if (!note || !visiblePartsCount(note, share)) return fail(404, "This message was not found.");
    const answered = (note.responses || []).filter((entry) => sameId(entry.charID, characterId)).length;
    if (answered >= MAX_RESPONSES_PER_CHAR) return fail(400, "You answered this message too many times.");

    const response = {
      _id: new mongoose.Types.ObjectId(),
      charID: new mongoose.Types.ObjectId(characterId),
      userID: new mongoose.Types.ObjectId(userId),
      decision,
      // approve / reject may carry a short message too
      message,
      createdAt: new Date()
    };
    await Campaign.updateOne(
      { _id: campaignId },
      { $push: { "charNotes.$[note].responses": response } },
      { arrayFilters: [{ "note._id": new mongoose.Types.ObjectId(noteId) }] }
    );

    if (campaign.userID) {
      await createNotification({
        recipientID: campaign.userID,
        senderID: userId,
        campaignID: campaign._id,
        charID: characterId,
        type: "dm-note-response",
        title: `${character.charName || "A player"} ${DECISION_TITLES[decision]}`.slice(0, 120),
        message: `“${note.title}”${message ? `: ${message}` : ""}`.slice(0, 500)
      }).catch((error) => console.error("[DM NOTES] notification error:", error.message));
    }

    return res.json({
      success: true,
      response: { decision, message, createdAt: response.createdAt }
    });
  } catch (error) {
    console.error("[DM NOTES] respond error:", error);
    return fail(500, "Your answer could not be sent.");
  }
};


module.exports = {
  saveNoteUp,
  deleteNoteUp,
  shareNoteUp,
  respondToNoteUp,
  serializeNotesForDm,
  serializeNotesForCharacter,
  getCampaignTowns
};
