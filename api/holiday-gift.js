// Mainstreet Advisory: 2026 holiday gift picker (Vercel serverless, Resend)
// Same pattern as api/contact.js: origin check, honeypot, time trap.
// Notifies Matt with the person's choice; sends the person a short confirmation.
// Gift cards are bought and sent by hand afterwards (nothing is purchased here).

function isAllowedOrigin(req) {
    const check = (val) => {
        if (!val) return false;
        try {
            const host = new URL(val).hostname;
            return host === 'mainstreetfirm.com' || host.endsWith('.mainstreetfirm.com') || host.endsWith('.vercel.app');
        } catch (e) {
            return false;
        }
    };
    return check(req.headers.origin) || check(req.headers.referer);
}

const GIFTS = {
    starbucks: 'Starbucks ($20)',
    timhortons: 'Tim Hortons ($20 CAD)',
    amazon: 'Amazon ($20)',
    doordash: 'DoorDash ($20)',
    kidsport: 'Donate $20 to KidSport on my behalf'
};

// Backup log: every view and gift pick is also written to a Google Sheet (Apps Script web app
// owned by calnanteam@gmail.com), so a failed email can never lose a pick.
const SHEET_URL = 'https://script.google.com/macros/s/AKfycbwC71L90AzRX-ILnr9IhOgx0dIpfax_FKzv5sk2-rZ1N1TeAOiPXyVp21T1CBF23ijn0g/exec';
const logSheet = async (row) => {
    try {
        await fetch(SHEET_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(row), redirect: 'follow' });
    } catch (e) { console.error('Holiday sheet log error', e); }
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = async function handler(req, res) {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    if (!isAllowedOrigin(req)) return res.status(403).json({ error: 'Forbidden' });

    const b = req.body || {};
    const r = String(b.r || '').replace(/[^a-z0-9]/gi, '').slice(0, 16);
    const src = String(b.src || '').trim().slice(0, 80);

    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) return res.status(500).json({ error: 'Missing RESEND_API_KEY' });
    const send = (payload) => fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
    });

    // Click tracking: the page reports its first view per visit. Logged by email (durable record
    // in the hello@mainstreetfirm.com mailbox) with the recipient's link code, so clicks map to a person.
    if (b.event === 'view') {
        await logSheet({ event: 'view', code: r, src: src });
        try {
            await send({
                from: 'Mainstreet Advisory <notifications@mail.mainstreetfirm.com>',
                to: ['hello@mainstreetfirm.com'],
                subject: `[HOLIDAY-VIEW] ${r || 'no-code'}`,
                html: `<p>Holiday page opened. Code: <b>${esc(r || 'none')}</b>. Source: ${esc(src || 'none')}. Time (UTC): ${new Date().toISOString()}</p>`
            });
        } catch (e) { console.error('Holiday view log error', e); }
        return res.status(200).json({ success: true });
    }

    if (String(b.website || '').trim()) return res.status(200).json({ success: true });
    const elapsed = Number(b.elapsed);
    if (b.elapsed !== undefined && isFinite(elapsed) && elapsed >= 0 && elapsed < 3000) return res.status(200).json({ success: true });

    const name = String(b.name || '').trim().replace(/[\r\n]+/g, ' ').slice(0, 120);
    const email = String(b.email || '').trim().slice(0, 200);
    const gift = String(b.gift || '');
    const note = String(b.note || '').trim().slice(0, 500);
    if (!name || !email || !GIFTS[gift]) return res.status(400).json({ error: 'Missing required fields' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'Invalid email' });
    if (/(https?:\/\/|www\.)/i.test(name) || /[\u0400-\u04FF]/.test(name + note)) return res.status(200).json({ success: true });

    await logSheet({ event: 'gift', code: r, name: name, email: email, gift: GIFTS[gift], src: src, note: note });

    try {
        const resp = await send({
            from: 'Mainstreet Advisory <notifications@mail.mainstreetfirm.com>',
            to: ['matt@calnan.co'],
            cc: ['hello@mainstreetfirm.com', 'jane@calnan.co'],
            reply_to: email,
            subject: `[HOLIDAY-GIFT] ${name} - ${GIFTS[gift]} (code ${r || 'none'})`,
            html: `<p><b>${esc(name)}</b> (${esc(email)}) picked: <b>${esc(GIFTS[gift])}</b></p>` +
                  (note ? `<p>Note: ${esc(note)}</p>` : '') +
                  `<p>Link code: ${esc(r || 'none')}${src ? ' | Source: ' + esc(src) : ''} | Time (UTC): ${new Date().toISOString()}</p>` +
                  `<p>Send the $20 gift from the gift card account, then log it in Marketing/Holiday-Card-2026/Holiday_Gift_Tracker.</p>`
        });
        if (!resp.ok) throw new Error("notify failed " + resp.status);
        await send({
            from: 'Matt Calnan, CPA <notifications@mail.mainstreetfirm.com>',
            to: [email],
            reply_to: 'matt@mainstreetfirm.com',
            subject: 'Your holiday treat from Mainstreet is on its way',
            html: `<p>Hi ${esc(name.split(' ')[0])},</p><p>Thanks for picking your treat: <b>${esc(GIFTS[gift])}</b>. We'll send all the treats out together in the next week or so.</p><p>Merry Christmas, and here's to a clean 2027.</p><p>Matt<br>Matt Calnan, CPA, CMA | Mainstreet Advisory</p>`
        });
        return res.status(200).json({ success: true });
    } catch (e) {
        console.error('Holiday gift error', e);
        return res.status(500).json({ error: 'Could not send' });
    }
};
