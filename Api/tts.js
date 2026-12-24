const { MsEdgeTTS, OUTPUT_FORMAT } = require("msedge-tts");

module.exports = async (req, res) => {
  const text = String(req.query.text || "").slice(0, 200);
  if (!text) { res.status(400).send("no text"); return; }
  try {
    const tts = new MsEdgeTTS();
    await tts.setMetadata("ar-SA-HamedNeural", OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const r = tts.toStream(text);
    const stream = r.audioStream || r;
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000");
    res.status(200).send(Buffer.concat(chunks));
  } catch (e) {
    res.status(500).send(String(e));
  }
};
