import TelegramBot from 'node-telegram-bot-api';
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, addDoc, query, where, getDocs, increment } from "firebase/firestore";
import sharp from 'sharp';
import http from 'http';

// --- 1. SERVER KEEP-ALIVE (Manokana ho an'ny Render) ---
// Ity no ampahany nanamboarana ilay olana "Exited with status 1"
// Render dia manome Port dynamika, ka tsy maintsy raisina ilay izy.
const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('TaskPay Bot is running live!');
});

const port = process.env.PORT || 8080;
server.listen(port, '0.0.0.0', () => {
    console.log(`Server is running on port ${port}`);
});


// --- 2. CONFIGURATION ---
// Token Test (Aza adino soloina ity rehefa tena mamoaka ny bot)
const token = '8214996499:AAF3I_lmoKTF6044JAuUnK70FO9rksHyhTw';

const firebaseConfig = {
    apiKey: "AIzaSyBqE5CKzZ4k7_gVICN0KpRIa9dJcoqaPuo",
    authDomain: "axiom-invest.firebaseapp.com",
    databaseURL: "https://axiom-invest-default-rtdb.firebaseio.com",
    projectId: "axiom-invest",
    storageBucket: "axiom-invest.firebasestorage.app",
    messagingSenderId: "1027219828712",
    appId: "1:1027219828712:web:65570b565c1f7cd4bc3e5d",
    measurementId: "G-4TXXD8ZEVK"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// Initialize Bot
const bot = new TelegramBot(token, { polling: true });

// Constants
const TASK_REWARD = 0.009;
const MIN_WITHDRAWAL = 0.3;
const WITHDRAWAL_FEE = 0.03;

// User States
const userStates = {}; 

// --- 3. MENU ---
const mainMenu = {
    reply_markup: {
        keyboard: [
            ['➡️ Balance', '➡️ Tasks'],
            ['➡️ Retrait', '➡️ Preuve en attente'],
            ['➡️ FAQ', '➡️ RÉFÉRAL']
        ],
        resize_keyboard: true
    }
};

// --- 4. START & REFERRAL ---
bot.onText(/\/start(?: (.+))?/, async (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from.id.toString();
    const referralCode = match[1];

    try {
        const userRef = doc(db, "users", userId);
        const userSnap = await getDoc(userRef);

        if (!userSnap.exists()) {
            let referrerId = null;
            if (referralCode && referralCode !== userId) {
                referrerId = referralCode;
            }

            await setDoc(userRef, {
                username: msg.from.username || "Anonymous",
                firstName: msg.from.first_name || "User",
                balance: 0,
                referredBy: referrerId,
                totalReferrals: 0,
                joinedAt: new Date().toISOString()
            });

            if (referrerId) {
                const refUser = doc(db, "users", referrerId);
                await updateDoc(refUser, { totalReferrals: increment(1) });
            }
        }
        bot.sendMessage(chatId, `Salama ${msg.from.first_name}! Tonga soa ao amin'ny TaskPay.`, mainMenu);
    } catch (e) {
        console.error("Error start:", e);
    }
});

// --- 5. MESSAGE HANDLER ---
bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;
    const userId = msg.from.id.toString();

    // Sary (Preuve)
    if (msg.photo && userStates[userId] === 'WAITING_PROOF') {
        handlePhotoUpload(msg, chatId, userId);
        return;
    }

    // Montant Retrait
    if (userStates[userId] === 'WAITING_WITHDRAWAL_AMOUNT') {
        handleWithdrawalAmount(msg, chatId, userId);
        return;
    }

    // Adresse USDT
    if (userStates[userId] && userStates[userId].startsWith('WAITING_USDT_ADDRESS')) {
        handleWithdrawalAddress(msg, chatId, userId);
        return;
    }

    if (!text) return;

    switch (text) {
        case '➡️ Balance':
            showBalance(chatId, userId);
            break;
        case '➡️ Tasks':
            showTasks(chatId, userId);
            break;
        case '➡️ Retrait':
            initiateWithdrawal(chatId, userId);
            break;
        case '➡️ Preuve en attente':
            showPendingProofs(chatId, userId);
            break;
        case '➡️ FAQ':
            showFAQ(chatId);
            break;
        case '➡️ RÉFÉRAL':
            showReferral(chatId, userId);
            break;
    }
});

// --- 6. LOGIC FUNCTIONS ---

async function showBalance(chatId, userId) {
    const userRef = doc(db, "users", userId);
    const snap = await getDoc(userRef);
    if (snap.exists()) {
        const data = snap.data();
        bot.sendMessage(chatId, `💰 **Ny Balance-nao:**\n\n💵 Solde: $${data.balance.toFixed(4)}\n👥 Referrals: ${data.totalReferrals}`, { parse_mode: 'Markdown' });
    } else {
        bot.sendMessage(chatId, "Manomboka amin'ny /start aloha.");
    }
}

async function showTasks(chatId, userId) {
    const message = `📋 **ASA VAOVAO:**\n\n` +
                    `1️⃣ Mamorona compte Instagram.\n` +
                    `2️⃣ Karama: **$${TASK_REWARD}** / asa.\n\n` +
                    `👇 Tsindrio ny bokotra handefasana Preuve.`;
    
    bot.sendMessage(chatId, message, {
        reply_markup: { inline_keyboard: [[{ text: '📸 Alefa ny Preuve', callback_data: 'send_proof' }]] },
        parse_mode: 'Markdown'
    });
}

async function handlePhotoUpload(msg, chatId, userId) {
    bot.sendMessage(chatId, "⏳ Eo am-panodinana ny sary...");
    try {
        const fileId = msg.photo[msg.photo.length - 1].file_id;
        const fileLink = await bot.getFileLink(fileId);
        
        // Fetch image
        const response = await fetch(fileLink);
        const arrayBuffer = await response.arrayBuffer();
        const buffer = Buffer.from(arrayBuffer);

        // Compress image & Convert to Base64
        const compressedBuffer = await sharp(buffer)
            .resize(800)
            .jpeg({ quality: 60 })
            .toBuffer();
        
        const base64Image = compressedBuffer.toString('base64');

        // Save to Firestore
        await addDoc(collection(db, "tasks"), {
            userId: userId,
            status: "pending",
            reward: TASK_REWARD,
            imageBase64: base64Image,
            createdAt: new Date().toISOString(),
            description: "Création compte Instagram"
        });

        userStates[userId] = null;
        bot.sendMessage(chatId, "✅ Voaray ny porofo! Efa ao amin'ny 'Preuve En attente' izy io izao.");
    } catch (error) {
        console.error(error);
        bot.sendMessage(chatId, "❌ Nisy olana. Avereno azafady.");
    }
}

async function showPendingProofs(chatId, userId) {
    const q = query(collection(db, "tasks"), where("userId", "==", userId), where("status", "==", "pending"));
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
        bot.sendMessage(chatId, "📂 Tsy misy asa miandry validation.");
    } else {
        let msg = "📂 **Preuve En Attente:**\n\n";
        snapshot.forEach((doc) => {
            const data = doc.data();
            msg += `- ${data.description} ($${data.reward})\n`;
        });
        bot.sendMessage(chatId, msg, { parse_mode: 'Markdown' });
    }
}

async function initiateWithdrawal(chatId, userId) {
    const userRef = doc(db, "users", userId);
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    
    const balance = snap.data().balance;

    if (balance < MIN_WITHDRAWAL) {
        bot.sendMessage(chatId, `⚠️ **Balance Insuffisant!**\nMinimum: $${MIN_WITHDRAWAL}\nBalance: $${balance.toFixed(4)}`);
    } else {
        bot.sendMessage(chatId, `💰 Ohatrinona ny vola tianao halaina? (Minimum: $${MIN_WITHDRAWAL})`);
        userStates[userId] = 'WAITING_WITHDRAWAL_AMOUNT';
    }
}

async function handleWithdrawalAmount(msg, chatId, userId) {
    const amount = parseFloat(msg.text);
    if (isNaN(amount) || amount < MIN_WITHDRAWAL) {
        bot.sendMessage(chatId, `⚠️ Isa tsy mety na kely loatra. Minimum: $${MIN_WITHDRAWAL}`);
        return;
    }

    const userRef = doc(db, "users", userId);
    const snap = await getDoc(userRef);
    if (amount > snap.data().balance) {
        bot.sendMessage(chatId, `⚠️ **Balance Insuffisant!**`);
        userStates[userId] = null;
        return;
    }

    const netAmount = amount - WITHDRAWAL_FEE;
    
    const opts = {
        reply_markup: {
            inline_keyboard: [
                [{ text: '✅ Continuer', callback_data: `confirm_withdraw_${amount}` }],
                [{ text: '❌ Annuler', callback_data: 'cancel_withdraw' }]
            ]
        },
        parse_mode: 'Markdown'
    };

    bot.sendMessage(chatId, `🧾 **Résumé Retrait:**\n\nMontant: $${amount}\nFrais: $${WITHDRAWAL_FEE}\n👉 **Ho raisina: $${netAmount.toFixed(4)}**\n\nTe hanohy ve ianao?`, opts);
    userStates[userId] = null;
}

async function handleWithdrawalAddress(msg, chatId, userId) {
    const address = msg.text;
    const amount = parseFloat(userStates[userId].split(':')[1]);

    await addDoc(collection(db, "withdrawals"), {
        userId: userId,
        amount: amount,
        fee: WITHDRAWAL_FEE,
        netAmount: amount - WITHDRAWAL_FEE,
        address: address,
        status: "pending",
        createdAt: new Date().toISOString()
    });
    
    userStates[userId] = null;
    bot.sendMessage(chatId, `✅ **Demande voaray!**\nMiandrasa confirmation (5min - 24h).`, mainMenu);
}

function showFAQ(chatId) {
    bot.sendMessage(chatId, `📚 **FAQ**\n\nTask: $${TASK_REWARD}\nMin Retrait: $${MIN_WITHDRAWAL}\nPaiement: USDT BEP20\nDélai: 24h max.`);
}

function showReferral(chatId, userId) {
    bot.getMe().then(me => {
        const refLink = `https://t.me/${me.username}?start=${userId}`;
        bot.sendMessage(chatId, `🤝 **Parrainage (10%)**\n\nLien: \`${refLink}\``, { parse_mode: 'Markdown' });
    });
}

// --- 7. CALLBACKS ---
bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const userId = query.from.id.toString();
    const data = query.data;

    if (data === 'send_proof') {
        userStates[userId] = 'WAITING_PROOF';
        bot.sendMessage(chatId, "📸 Alefaso ny sary (Capture d'écran).");
    } else if (data.startsWith('confirm_withdraw_')) {
        const amount = data.split('_')[2];
        userStates[userId] = `WAITING_USDT_ADDRESS:${amount}`;
        bot.sendMessage(chatId, "📝 Sorato ny adresse **USDT BEP20**:");
    } else if (data === 'cancel_withdraw') {
        userStates[userId] = null;
        bot.sendMessage(chatId, "❌ Nofoanana.");
    }
    bot.answerCallbackQuery(query.id);
});

console.log("TaskPay Bot is starting...");
