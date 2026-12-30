# The Final Countdown: New Year's Eve 2026

A multiplayer game show for one TV, one organizer and up to 12 phones. Node.js, Socket.IO and Three.js, with no build step.

## Party night

1. On the laptop that will drive the TV, open the site and choose **Host New Game**. Enter the organizer PIN.
2. Press **Open TV screen**, drag that window to the television and **Raise the curtain**. The click turns on sound and fullscreen.
3. Everyone scans the QR code, picks their photo and taps **I'm ready**.
4. Press **Start the show**. Keep the organizer page open for the whole game; it also holds the backup.

The organizer can play too, on their own phone. Answers on the organizer page stay hidden until tapped.

Halfway through the boards, Nico stops the game once for a New Year party, then play resumes. The organizer's **Countdown from 10** button runs it at any moment. **Play an animation** on the organizer screen has six quick Nico bits for between questions. The real midnight countdown is optional, under Game settings.

## Environment variables

| Name | Purpose |
|---|---|
| `HOST_PIN` | Unlocks hosting and the Question Studio |
| `PACK_KEY` | Decrypts `content/pack.enc` (questions, answers, portraits) |
| `PUBLIC_URL` | Optional. The address to put in QR codes. Render sets its own automatically |
| `DATA_DIR` | Optional. Where games are saved. Point it at a persistent disk if you add one |

## Private content

This repository contains no readable questions, answers or photos. They are encrypted with AES-256-GCM in `content/pack.enc`. The originals live in `private/`, which git ignores. To rebuild the pack from `private/`: `PACK_KEY=<64 hex characters> npm run pack`.

## Run it on local Wi-Fi

Needs Node 20 or newer. The key and PIN are in Render under Environment.

    npm install
    PACK_KEY=... HOST_PIN=1234 npm start

Open `http://localhost:3000` on the laptop. The QR code uses the laptop's network address, so phones on the same Wi-Fi can join. Allow Node through the firewall if asked.

## Tests

    npm test

Runs the rules engine, then a real server with eight clients: buzzer races, dropped phones, a crash and a wiped server.

## Saving

Every change is written to disk. Render's free plan clears its disk when it restarts, so the organizer's browser also keeps a signed backup and restores the game by itself.
