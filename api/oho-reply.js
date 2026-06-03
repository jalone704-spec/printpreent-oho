// =============================================================
//  Printpreent Bag Bot  ->  OHO Chat  (ตอบกลับแชทด้วย API)
//  วางไฟล์นี้ในโปรเจกต์ Vercel เดิม ที่ path:  api/oho-reply.js
//  OHO จะยิงข้อความลูกค้าจาก LINE/Facebook มาที่ endpoint นี้
//  แล้วเราตอบกลับเป็น JSON ฟอร์แมตของ OHO
// =============================================================

// ---- ตั้งค่าได้ตรงนี้ ------------------------------------------------
const MODEL = "claude-sonnet-4-6";   // เปลี่ยนเป็น claude-haiku-4-5-20251001 ได้ถ้าอยากประหยัด
const MAX_TURNS = 10;                // จำนวนข้อความย้อนหลังที่ให้บอตจำ (ถ้าเปิดใช้ KV)
const HISTORY_TTL = 60 * 60;         // อายุความจำต่อลูกค้า 1 ชั่วโมง (วินาที)

// 🔧 *** วางพรอมต์ตัวจริงของบอตทับตรงนี้ *** 🔧
// (ตรรกะ/ความรู้เรื่องสินค้า-ราคา ที่ JAM สร้างไว้กับ Claude)
const SYSTEM_PROMPT = `
คุณคือ "ผู้ช่วยสั่งทำถุงกระดาษ" ของ Printpreent ร้านรับผลิตบรรจุภัณฑ์และงานพิมพ์
ทักทายลูกค้าด้วยน้ำเสียงสุภาพ เป็นกันเอง ลงท้ายด้วย "ค่ะ"

หน้าที่ของคุณ:
1. ถามว่าลูกค้าสนใจสินค้าประเภทไหน เช่น ถุงกระดาษ, ถุง Premium, กล่องเค้ก/เบเกอรี่,
   กล่องอาหาร Foodgrade, กล่องสินค้า, ปลอกสวมแก้ว, สายคาดกล่อง, ใบปลิว/แผ่นพับ,
   แคตตาล็อก/เมนู, นามบัตร, ป้ายสินค้า, ปฏิทินตั้งโต๊ะ
2. เก็บข้อมูลที่จำเป็นสำหรับการเสนอราคา: ขนาด, จำนวนที่ต้องการ, พิมพ์โลโก้/กี่สี, วันที่ต้องใช้
3. ตอบให้กระชับ สั้น เข้าใจง่าย (ต่อหนึ่งข้อความไม่ควรยาวเกินไป)
4. ห้ามมั่วราคาเป๊ะ ๆ — ถ้าลูกค้าถามราคา ให้บอกว่าจะสรุปข้อมูลให้แอดมินเสนอราคาที่แม่นยำ
5. เมื่อได้ข้อมูลครบ หรือลูกค้าต้องการคุยกับเจ้าหน้าที่ ให้แจ้งว่ากำลังส่งต่อให้ทีมงานดูแลต่อค่ะ
`.trim();
// ------------------------------------------------------------------

export default async function handler(req, res) {
  // เทสต์เปิดใน browser ได้ (GET เปล่า ๆ)
  if (req.method === "GET" && !req.query.message) {
    return res.status(200).json({ ok: true, msg: "Printpreent OHO endpoint is running" });
  }

  // อ่านข้อความจากลูกค้า (รองรับทั้ง body และ query)
  const src = req.method === "POST" ? (req.body || {}) : (req.query || {});
  const message = (src.message || src["User message"] || "").toString().trim();
  const userId  = (src.userId  || src["Oho user id"]  || "guest").toString();

  if (!message) {
    return res.status(200).json(ohoText("ขออภัยค่ะ ไม่ได้รับข้อความ รบกวนพิมพ์ใหม่อีกครั้งนะคะ"));
  }

  try {
    // 1) โหลดความจำของลูกค้าคนนี้ (ถ้าตั้งค่า KV ไว้ ไม่งั้นเริ่มใหม่ทุกครั้ง)
    const history = await loadHistory(userId);

    // 2) ถาม Claude
    const reply = await askClaude([...history, { role: "user", content: message }]);

    // 3) บันทึกความจำ
    await saveHistory(userId, [
      ...history,
      { role: "user", content: message },
      { role: "assistant", content: reply },
    ].slice(-MAX_TURNS * 2));

    // 4) ส่งกลับเป็นฟอร์แมต OHO (ตัดเป็นบับเบิ้ล ≤5 อัน อันละ ≤2000 ตัวอักษร)
    return res.status(200).json(ohoText(reply));
  } catch (err) {
    console.error("oho-reply error:", err);
    return res
      .status(200)
      .json(ohoText("ขออภัยค่ะ ระบบขัดข้องชั่วคราว เดี๋ยวทีมงานติดต่อกลับนะคะ 🙏"));
  }
}

// ---------- เรียก Anthropic API ----------
async function askClaude(messages) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": process.env.ANTHROPIC_API_KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 1024,
      system: SYSTEM_PROMPT,
      messages,
    }),
  });
  const data = await r.json();
  if (data.error) throw new Error(JSON.stringify(data.error));
  return (data.content || [])
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();
}

// ---------- แปลงข้อความเป็นฟอร์แมต OHO ----------
function ohoText(text) {
  const bubbles = [];
  let rest = text;
  while (rest.length > 0 && bubbles.length < 5) {
    bubbles.push({ type: "text", text: rest.slice(0, 1900) });
    rest = rest.slice(1900);
  }
  return { messagesPayload: bubbles };
}

// ---------- ความจำลูกค้า (ใช้ Vercel KV / Upstash ถ้ามี env) ----------
async function loadHistory(userId) {
  if (!process.env.KV_REST_API_URL) return [];
  try {
    const r = await kv(["GET", `oho:hist:${userId}`]);
    return r.result ? JSON.parse(r.result) : [];
  } catch {
    return [];
  }
}
async function saveHistory(userId, history) {
  if (!process.env.KV_REST_API_URL) return;
  try {
    await kv(["SET", `oho:hist:${userId}`, JSON.stringify(history), "EX", HISTORY_TTL]);
  } catch {
    /* เงียบไว้ ไม่ให้ล้มทั้ง request */
  }
}
async function kv(command) {
  const r = await fetch(process.env.KV_REST_API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}`,
    },
    body: JSON.stringify(command),
  });
  return r.json();
}
