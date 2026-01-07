import TelegramBot from 'node-telegram-bot-api';
import { initializeApp } from "firebase/app";
import { getFirestore, doc, getDoc, setDoc, updateDoc, collection, addDoc, query, where, getDocs, increment } from "firebase/firestore";
import sharp from 'sharp';
import http from 'http';
import fetch from 'node-fetch'; 

// --- 1. SERVER KEEP-ALIVE (Ho an'ny Render) ---
const server = http.createServer((req, res) => {
    res.writeHead(200);
    res.end('TaskPay Bot is running live!');
});

const port = process.env.PORT || 8080;
server.listen(port, '0.0.0.0', () => {
    console.log(`Server is running on port ${port}`);
});


// --- 2. CONFIGURATION ---
const token = '8214996499:AAF3I_lmoKTF6044JAuUnK70FO9rksHyhTw';

// *** ZAVA-DEHIBE: Efa nampidirina eto ny ID-nao ***
// Ho voaray eto ny Preuve rehetra nalefan'ny olona
const ADMIN_ID = '8207051152'; 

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

// User States & Temp Storage
const userStates = {}; 
const tempProofData = {}; 

// --- 3. MENU (FRANÇAIS) ---
const mainMenu = {
    reply_markup: {
        keyboard: [
            ['➡️ Solde', '➡️ Tâches'],
            ['➡️ Retrait', '➡️ En attente'],
            ['➡️ FAQ', '➡️ Parrainage']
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
        bot.sendMessage(chatId, `Bonjour ${msg.from.first_name}! Bienvenue sur TaskPay.`, mainMenu);
    } catch (e) {
        console.error("Error start:", e);
    }
});

// --- 5. MESSAGE HANDLER ---
bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;
    const userId = msg.from.id.toString();

    // Gestion des Photos (Workflow misy dingana 2)
    if (msg.photo) {
        if (userStates[userId] === 'WAITING_PROOF_PROFILE') {
            handleProofStep1(msg, chatId, userId);
            return;
        } else if (userStates[userId] === 'WAITING_PROOF_DATE') {
            handleProofStep2(msg, chatId, userId);
            return;
        }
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
        case '➡️ Solde':
            showBalance(chatId, userId);
            break;
        case '➡️ Tâches':
            showTasks(chatId, userId);
            break;
        case '➡️ Retrait':
            initiateWithdrawal(chatId, userId);
            break;
        case '➡️ En attente':
            showPendingProofs(chatId, userId);
            break;
        case '➡️ FAQ':
            showFAQ(chatId);
            break;
        case '➡️ Parrainage':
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
        bot.sendMessage(chatId, `💰 **Votre Solde:**\n\n💵 Balance: $${data.balance.toFixed(4)}\n👥 Invités: ${data.totalReferrals}`, { parse_mode: 'Markdown' });
    } else {
        bot.sendMessage(chatId, "Veuillez commencer par /start.");
    }
}

async function showTasks(chatId, userId) {
    const message = `📋 **NOUVELLE TÂCHE DISPONIBLE:**\n\n` +
                    `1️⃣ **Tâche :** Créer un compte Instagram selon les instructions.\n` +
                    `2️⃣ **Récompense :** $${TASK_REWARD} / tâche.\n\n` +
                    `⚠️ **IMPORTANT - PREUVES REQUISES :**\n` +
                    `Pour être payé, vous devez fournir des preuves réelles :\n` +
                    `- Une capture d'écran du **Profil** (avec nom d'utilisateur visible).\n` +
                    `- Une capture d'écran de la **Date de création** du compte.\n\n` +
                    `👇 Cliquez sur "Démarrer" pour commencer, puis revenez ici pour envoyer les preuves.`;
    
    bot.sendMessage(chatId, message, {
        reply_markup: { 
            inline_keyboard: [
                [{ text: '🚀 Démarrer la tâche', url: 'https://www.instagram.com/' }],
                [{ text: '📸 Envoyer la preuve', callback_data: 'start_proof_flow' }]
            ] 
        },
        parse_mode: 'Markdown'
    });
}

// Dingana 1 : Mandray ny sary voalohany (Profil)
async function handleProofStep1(msg, chatId, userId) {
    try {
        const fileId = msg.photo[msg.photo.length - 1].file_id;
        
        // Tehirizina vonjimaika
        tempProofData[userId] = {
            profileImageId: fileId,
            timestamp: new Date()
        };

        userStates[userId] = 'WAITING_PROOF_DATE';
        bot.sendMessage(chatId, "✅ Image Profil reçue.\n\nMaintenant, envoyez la capture d'écran montrant la **Date de création** du compte.");
    } catch (e) {
        console.log(e);
        bot.sendMessage(chatId, "❌ Erreur. Veuillez renvoyer la photo.");
    }
}

// Dingana 2 : Mandray sary faharoa + Enregistrement + Envoi Admin
async function handleProofStep2(msg, chatId, userId) {
    bot.sendMessage(chatId, "⏳ Traitement des preuves...");
    try {
        const dateFileId = msg.photo[msg.photo.length - 1].file_id;
        const profileFileId = tempProofData[userId]?.profileImageId;

        if (!profileFileId) {
            userStates[userId] = 'WAITING_PROOF_PROFILE';
            bot.sendMessage(chatId, "❌ Erreur de session. Veuillez renvoyer la première image (Profil).");
            return;
        }

        // 1. Alefa any amin'ny Admin (Ilay ID 8207051152)
        if (ADMIN_ID) {
            const adminMsg = `🔔 **Nouvelle Preuve Soumise**\n👤 UserID: ${userId}\n💰 Gain: $${TASK_REWARD}`;
            
            // Mandefa hafatra aloha
            await bot.sendMessage(ADMIN_ID, adminMsg);
            
            // Mandefa ny sary 1
            await bot.sendPhoto(ADMIN_ID, profileFileId, { caption: "Preuve 1: Profil / Username" });
            
            // Mandefa ny sary 2
            await bot.sendPhoto(ADMIN_ID, dateFileId, { caption: "Preuve 2: Date de création" });
        }

        // 2. Enregistrement Base de données
        await addDoc(collection(db, "tasks"), {
            userId: userId,
            status: "pending",
            reward: TASK_REWARD,
            proofType: "multi_image",
            createdAt: new Date().toISOString(),
            description: "Création compte Instagram (En attente de validation admin)"
        });

        // Reset States
        userStates[userId] = null;
        delete tempProofData[userId];

        bot.sendMessage(chatId, "✅ **Preuves envoyées avec succès !**\nElles ont été transmises à l'administrateur pour vérification.\nVous recevrez une confirmation bientôt.");

    } catch (error) {
        console.error("Erreur Proof:", error);
        bot.sendMessage(chatId, "❌ Une erreur s'est produite. Veuillez réessayer.");
        userStates[userId] = null;
    }
}

async function showPendingProofs(chatId, userId) {
    const q = query(collection(db, "tasks"), where("userId", "==", userId), where("status", "==", "pending"));
    const snapshot = await getDocs(q);

    if (snapshot.empty) {
        bot.sendMessage(chatId, "📂 Aucune tâche en attente de validation.");
    } else {
        let msg = "📂 **Tâches en Attente:**\n\n";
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
        bot.sendMessage(chatId, `⚠️ **Solde Insuffisant!**\nMinimum: $${MIN_WITHDRAWAL}\nVotre Solde: $${balance.toFixed(4)}`);
    } else {
        bot.sendMessage(chatId, `💰 Combien voulez-vous retirer? (Minimum: $${MIN_WITHDRAWAL})`);
        userStates[userId] = 'WAITING_WITHDRAWAL_AMOUNT';
    }
}

async function handleWithdrawalAmount(msg, chatId, userId) {
    const amount = parseFloat(msg.text);
    if (isNaN(amount) || amount < MIN_WITHDRAWAL) {
        bot.sendMessage(chatId, `⚠️ Montant invalide ou trop bas. Minimum: $${MIN_WITHDRAWAL}`);
        return;
    }

    const userRef = doc(db, "users", userId);
    const snap = await getDoc(userRef);
    if (amount > snap.data().balance) {
        bot.sendMessage(chatId, `⚠️ **Solde Insuffisant!**`);
        userStates[userId] = null;
        return;
    }

    const netAmount = amount - WITHDRAWAL_FEE;
    
    const opts = {
        reply_markup: {
            inline_keyboard: [
                [{ text: '✅ Confirmer', callback_data: `confirm_withdraw_${amount}` }],
                [{ text: '❌ Annuler', callback_data: 'cancel_withdraw' }]
            ]
        },
        parse_mode: 'Markdown'
    };

    bot.sendMessage(chatId, `🧾 **Résumé Retrait:**\n\nMontant: $${amount}\nFrais: $${WITHDRAWAL_FEE}\n👉 **À recevoir: $${netAmount.toFixed(4)}**\n\nVoulez-vous continuer?`, opts);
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
    bot.sendMessage(chatId, `✅ **Demande reçue!**\nEn attente de confirmation (5min - 24h).`, mainMenu);
}

function showFAQ(chatId) {
    const faqMessage = 
        "1️⃣ **Plateforme longue terme**\n" +
        "Taskpay_bot est une plateforme sérieuse et à long terme.\n" +
        "Elle a été conçue pour durer dans le temps, avec un fonctionnement stable, transparent et fiable. L’objectif est d’offrir un service continu et sécurisé aux utilisateurs, sans disparition soudaine.\n\n" +
        
        "2️⃣ **Minimum de retrait : 0,3 $**\n" +
        "Le minimum de retrait est fixé à 0,3 $, un montant très accessible. Cela permet aux utilisateurs de retirer rapidement leurs gains et de tester facilement la fiabilité de la plateforme sans attendre longtemps.\n\n" +
        
        "3️⃣ **Parrainage – 10 %**\n" +
        "Le système de parrainage permet de gagner 10 % des gains des personnes invitées.\n" +
        "Ce bonus est automatique et n’enlève rien aux gains du filleul. Plus vos filleuls gagnent, plus vous gagnez aussi, de manière passive.\n\n" +
        
        "4️⃣ **Tasks**\n" +
        "Les tâches sur Taskpay_bot sont simples : il s’agit uniquement de créer des comptes Instagram selon les instructions fournies.\n" +
        "Aucune compétence particulière n’est nécessaire, et les tâches sont faciles et rapides à réaliser.";

    bot.sendMessage(chatId, faqMessage, { parse_mode: 'Markdown' });
}

function showReferral(chatId, userId) {
    bot.getMe().then(me => {
        const refLink = `https://t.me/${me.username}?start=${userId}`;
        bot.sendMessage(chatId, `🤝 **Parrainage (10%)**\n\nInvitez des amis et gagnez des bonus!\nLien: \`${refLink}\``, { parse_mode: 'Markdown' });
    });
}

// --- 7. CALLBACKS ---
bot.on('callback_query', async (query) => {
    const chatId = query.message.chat.id;
    const userId = query.from.id.toString();
    const data = query.data;

    if (data === 'start_proof_flow') {
        userStates[userId] = 'WAITING_PROOF_PROFILE';
        bot.sendMessage(chatId, "📸 **Étape 1/2 :**\nVeuillez envoyer la capture d'écran de votre **Profil** (Le nom d'utilisateur doit être visible).");
    } else if (data.startsWith('confirm_withdraw_')) {
        const amount = data.split('_')[2];
        userStates[userId] = `WAITING_USDT_ADDRESS:${amount}`;
        bot.sendMessage(chatId, "📝 Entrez votre adresse **USDT BEP20**:");
    } else if (data === 'cancel_withdraw') {
        userStates[userId] = null;
        bot.sendMessage(chatId, "❌ Annulé.");
    }
    bot.answerCallbackQuery(query.id);
});

console.log("TaskPay Bot is starting...");
