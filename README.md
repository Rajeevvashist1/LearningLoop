# Learning Loop

Understand any code repository like a book, then change it and build your own.

## What you get
One 3D map of the repository, and three steps on it:
1. **Understand:** what it does, one example and the words to learn first, one card at a time.
2. **Map:** click a building. What the file does, when it runs, what breaks without it, what you can add, and its code piece by piece.
3. **Follow:** one user action through the real files. Guess the next file before you see it.

## Install (Windows)
1. Open the **Releases** page of this repository and download `LearningLoop-Setup-x.y.z.exe`.
2. Run it. Windows may say "unknown publisher" because the app is not code-signed: press **More info**, then **Run anyway**.
3. Open **AI settings**, paste a key, press **Connect**.
4. Paste a GitHub link or choose a ZIP. Follow steps 1, 2 and 3.

The app looks for a new version every time it starts and asks you to restart.

| AI | Key from |
|---|---|
| Google Gemini | https://aistudio.google.com/apikey |
| Groq | https://console.groq.com/keys |
| OpenRouter | https://openrouter.ai/keys |
| Ollama | no key, install from https://ollama.com |

When one AI hits its limit, the next one takes over. If all are at their limit, the app tells you, and finished chapters stay saved.
Free limits are set by each company and can change. A key from a paid account can cost money.

### Ollama
Install it, pull a model, and allow this website to reach it by setting the environment variable
`OLLAMA_ORIGINS=app://learning-loop` before starting Ollama.

## Publish a new version
1. Upload your changed files to this repository.
2. Raise `"version"` in `package.json` (for example 2.0.1) and commit.
3. **Actions** builds the installer and puts it under **Releases**. Installed apps update themselves.

## Run from source
```
npm install
npm start
npm test
```

## Privacy and safety
- Code you open is sent to the AI services you connect. Free tiers may use it for training. Do not load private or company code.
- `.env` and key files are never read, but secrets written inside normal code files are sent.
- Keys are stored on your computer inside the app's data, not encrypted. Press Remove in AI settings on a shared computer.
- The app never runs the code of a repository you open.

## Limits
- Up to 600 text files, 200 KB each, about 8 MB in total.
- Import links are detected for JavaScript, TypeScript, Python, Java, C and C++. Other languages are explained, with fewer arrows.
- AI can be wrong. The app shows the real code next to every explanation: compare them.
