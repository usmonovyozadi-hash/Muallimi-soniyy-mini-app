const APP_URL = `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;

const BTN = {
  guide: '📖 Qo‘llanma',
  invite: '👥 Do‘stni taklif qilish',
  lesson: '🎓 Darsni boshlash',
  admin: '👨‍💼 Admin bilan bog‘lanish',
  rating: '🏆 Reyting',
  panel: '🛠 Admin panel',
  stat: '📊 Statistika',
  activity: '📈 Faollik hisoboti',
  back: '⬅️ Orqaga',
  send: '📢 Xabar yuborish',
  yes: '✅ Yuborish',
  no: '❌ Bekor qilish',
};

const mainKeyboard = (isAdmin) => ({
  keyboard: [
    [{ text: BTN.lesson }],
    [{ text: BTN.rating }, { text: BTN.guide }],
    [{ text: BTN.invite }, { text: BTN.admin }],
    ...(isAdmin ? [[{ text: BTN.panel }]] : []),
  ],
  resize_keyboard: true,
  is_persistent: true,
});

const panelKeyboard = {
  keyboard: [
    [{ text: BTN.stat }, { text: BTN.activity }],
    [{ text: BTN.send }],
    [{ text: BTN.back }],
  ],
  resize_keyboard: true,
};

const GUIDE = `📖 Botdan foydalanish:

1️⃣ «🎓 Darsni boshlash» tugmasini bosing.
2️⃣ Darajangizni tanlang: A1, A2, B1 yoki Nahv.
3️⃣ Darsni oching, 🔊 tugmasi bilan talaffuzni eshiting.
4️⃣ «Testni boshlash» orqali bilimingizni tekshiring.

💡 Har kuni bitta dars qiling!`;

async function tg(method, body) {
  const res = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });
  return res.json();
}

async function db(commands) {
  if (!commands.length) return [];
  const res = await fetch(`${process.env.KV_REST_API_URL}/pipeline`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.KV_REST_API_TOKEN}` },
    body: JSON.stringify(commands),
  });
  if (!res.ok) throw new Error(`Baza xatosi: ${res.status}`);
  return res.json();
}

// Toshkent vaqti bo‘yicha sana (daysAgo = necha kun oldin)
const day = (daysAgo = 0) =>
  new Date(Date.now() + 5 * 3600 * 1000 - daysAgo * 86400 * 1000).toISOString().slice(0, 10);

export const config = { maxDuration: 60 };

// Ko‘p odamga yuborish: sekundiga 25 tadan (Telegram cheklovi)
export async function sendAll(method, payload, skipSets = []) {
  const [ids] = await db([['SDIFF', 'users', 'blocked', ...skipSets]]);
  let ok = 0;
  for (let i = 0; i < ids.result.length; i += 25) {
    const started = Date.now();
    await Promise.all(ids.result.slice(i, i + 25).map(async (id) => {
      try {
        let r = await tg(method, { ...payload, chat_id: id });
        if (r.error_code === 429) {
          await new Promise((f) => setTimeout(f, (r.parameters?.retry_after || 1) * 1000));
          r = await tg(method, { ...payload, chat_id: id });
        }
        if (r.ok) ok++;
        else if (r.error_code === 403) await db([['SADD', 'blocked', id]]);
      } catch (e) {
        console.error(e);
      }
    }));
    await new Promise((f) => setTimeout(f, Math.max(0, 1050 - (Date.now() - started))));
  }
  return { ok, total: ids.result.length };
}

export async function saveUser(from) {
  const id = String(from.id);
  const today = day();
  await db([
    ['SADD', 'users', id],
    ['SREM', 'blocked', id],
    ['HSET', `user:${id}`, 'name', from.first_name || '', 'username', from.username || '', 'seen', today],
    ['HSETNX', `user:${id}`, 'joined', today],
    ['SADD', `active:${today}`, id],
    ['EXPIRE', `active:${today}`, 60 * 24 * 3600],
  ]);
}

async function statText() {
  const [total, today, yesterday] = await db([
    ['SCARD', 'users'],
    ['SCARD', `active:${day()}`],
    ['SCARD', `active:${day(1)}`],
  ]);
  return `📊 Statistika\n\n👥 Jami foydalanuvchi: ${total.result}\n🔥 Bugun faol: ${today.result}\n🕓 Kecha faol: ${yesterday.result}`;
}

async function activityText() {
  const days = [0, 1, 2, 3, 4, 5, 6].map(day);
  const counts = await db(days.map((d) => ['SCARD', `active:${d}`]));
  const lines = days.map((d, i) => `${d}: ${counts[i].result} kishi`);

  const [members] = await db([['SMEMBERS', `active:${day()}`]]);
  const users = await db(members.result.slice(0, 20).map((id) => ['HMGET', `user:${id}`, 'name', 'username']));
  const names = users.map((u, i) => {
    const [name, username] = u.result;
    return `${i + 1}. ${name || 'Nomsiz'}${username ? ` (@${username})` : ''}`;
  });

  return `📈 Oxirgi 7 kun\n\n${lines.join('\n')}\n\n👤 Bugun faol (20 tagacha):\n${names.join('\n') || 'Hozircha yo‘q'}`;
}

async function ratingText(myId) {
  const [top, mine, rank] = await db([
    ['ZREVRANGE', 'scores', 0, 9, 'WITHSCORES'],
    ['ZSCORE', 'scores', myId],
    ['ZREVRANK', 'scores', myId],
  ]);
  const list = top.result;
  if (!list.length) return '🏆 Reyting hozircha bo‘sh. Ballar tez orada hisoblana boshlaydi!';

  const ids = list.filter((_, i) => i % 2 === 0);
  const names = await db(ids.map((id) => ['HGET', `user:${id}`, 'name']));
  const medals = ['👑', '🥈', '🥉'];
  const lines = ids.map(
    (id, i) => `${medals[i] || `${i + 1}.`} ${names[i].result || 'Nomsiz'}: ${list[i * 2 + 1]} ball`
  );
  const me = mine.result === null ? '' : `\n\nSiz: ${rank.result + 1}-o‘rin, ${mine.result} ball`;
  return `🏆 Eng yaxshi o‘quvchilar\n\n${lines.join('\n')}${me}`;
}

export default async function handler(req, res) {
  const secret = (process.env.WEBHOOK_SECRET || '').trim();

  if (req.method !== 'POST') {
    const result = await tg('setWebhook', {
      url: `${APP_URL}/api/bot`,
      secret_token: secret,
    });
    return res.status(200).json(result);
  }
  if (req.headers['x-telegram-bot-api-secret-token'] !== secret) {
    return res.status(401).send('Ruxsat yo‘q');
  }

  const msg = req.body && req.body.message;
  if (!msg || msg.chat.type !== 'private') return res.status(200).send('ok');

  const chat_id = msg.chat.id;
  const text = msg.text || '';
  const admin = (process.env.ADMIN_USERNAME || '').replace('@', '').trim();
  const isAdmin = String(msg.from.id) === (process.env.ADMIN_ID || '').trim();
  const send = (message, reply_markup = mainKeyboard(isAdmin)) =>
    tg('sendMessage', { chat_id, text: message, reply_markup });
  const adminButton = admin
    ? { inline_keyboard: [[{ text: '✍️ Adminga yozish', url: `https://t.me/${admin}` }]] }
    : undefined;

  try {
    await saveUser(msg.from);
  } catch (e) {
    console.error(e);
  }

  // Faqat inline tugma foydalanuvchi ma'lumotini beradi (reyting uchun kerak)
  const openApp = () =>
    send('Darsni boshlash uchun bosing 👇', {
      inline_keyboard: [[{ text: '🎓 Darsni ochish', web_app: { url: APP_URL } }]],
    });

  try {
    if (isAdmin) {
      const [state] = await db([['GET', 'bc:state']]);
      if (text === BTN.send) {
        await db([['SET', 'bc:state', 'wait', 'EX', 600], ['DEL', 'bc:msg']]);
        await send('Hammaga yuboriladigan xabarni yozing (rasm yoki video ham bo‘ladi) 👇', {
          keyboard: [[{ text: BTN.no }]],
          resize_keyboard: true,
        });
        return res.status(200).send('ok');
      }
      if (text === BTN.no) {
        await db([['DEL', 'bc:state', 'bc:msg']]);
        await send('Bekor qilindi.', panelKeyboard);
        return res.status(200).send('ok');
      }
      if (text === BTN.yes) {
        // GETDEL: Telegram qayta so‘rov yuborsa ham xabar ikki marta ketmaydi
        const [saved] = await db([['GETDEL', 'bc:msg']]);
        if (saved.result) {
          await db([['DEL', 'bc:state']]);
          const r = await sendAll('copyMessage', { from_chat_id: chat_id, message_id: Number(saved.result) });
          await send(`✅ Yuborildi: ${r.ok} / ${r.total}`, panelKeyboard);
        }
        return res.status(200).send('ok');
      }
      if (state.result === 'wait' && !text.startsWith('/')) {
        await db([['SET', 'bc:msg', msg.message_id, 'EX', 600], ['DEL', 'bc:state']]);
        await send('Shu xabar hammaga yuborilsinmi?', {
          keyboard: [[{ text: BTN.yes }, { text: BTN.no }]],
          resize_keyboard: true,
        });
        return res.status(200).send('ok');
      }
    }
    if (!text) return res.status(200).send('ok');

    if (text === '/off') {
      await db([['SADD', 'muted', String(msg.from.id)]]);
      await send('🔕 Kunlik iqtiboslar o‘chirildi. Qayta yoqish: /on');
    } else if (text === '/on') {
      await db([['SREM', 'muted', String(msg.from.id)]]);
      await send('🔔 Kunlik iqtiboslar yoqildi.');
    } else if (text.startsWith('/start')) {
      await send(`Salom, ${msg.from.first_name}! 👋\nMuallimi Soniy'ga xush kelibsiz.\n\n${GUIDE}`);
      await openApp();
    } else if (text === BTN.lesson) {
      await openApp();
    } else if (text === '/id') {
      await send(`Sizning ID: ${msg.from.id}`);
    } else if (isAdmin && (text === BTN.panel || text === '/admin')) {
      await send('🛠 Admin panel', panelKeyboard);
    } else if (isAdmin && (text === BTN.stat || text === '/stat')) {
      await send(await statText(), panelKeyboard);
    } else if (isAdmin && text === BTN.activity) {
      await send(await activityText(), panelKeyboard);
    } else if (text === BTN.back) {
      await send('Bosh menyu 👇');
    } else if (text === BTN.rating) {
      await send(await ratingText(String(msg.from.id)));
    } else if (text === BTN.guide || text === '/help') {
      await send(GUIDE);
    } else if (text === BTN.invite) {
      const me = await tg('getMe');
      const link = `https://t.me/${me.result.username}`;
      const share = 'Muallimi Soniy bilan arab tilini o‘rganamiz!';
      await send('Do‘stingizga ulashing 👇', {
        inline_keyboard: [[{
          text: '📤 Ulashish',
          url: `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent(share)}`,
        }]],
      });
    } else if (text === BTN.admin) {
      await send('Savol yoki taklifingiz bo‘lsa, adminga yozing 👇', adminButton);
    } else {
      await send('Pastdagi tugmalardan birini tanlang 👇');
    }
  } catch (e) {
    console.error(e);
    await send('Xatolik yuz berdi, birozdan keyin urinib ko‘ring.');
  }

  return res.status(200).send('ok');
}
