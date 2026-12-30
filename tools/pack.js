// Encrypts private/ (questions, answers, portraits) into content/pack.enc.  PACK_KEY=<64 hex> node tools/pack.js
const fs = require('fs'), path = require('path'), crypto = require('crypto'); const P = path.join(__dirname, '..');
const key = Buffer.from(process.env.PACK_KEY || '', 'hex'); if (key.length !== 32) { console.error('PACK_KEY must be 64 hex characters'); process.exit(1); }
const j = { bank: JSON.parse(fs.readFileSync(P + '/private/bank.json')), portraits: Object.fromEntries(fs.readdirSync(P + '/private/portraits').map(f => [f.replace('.webp', ''), fs.readFileSync(P + '/private/portraits/' + f).toString('base64')])) };
const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv), e = Buffer.concat([c.update(JSON.stringify(j)), c.final()]);
fs.mkdirSync(P + '/content', { recursive: true }); fs.writeFileSync(P + '/content/pack.enc', Buffer.concat([iv, c.getAuthTag(), e])); console.log('packed', j.bank.questions.length, 'questions,', Object.keys(j.portraits).length, 'portraits');
