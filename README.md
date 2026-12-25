# Learning Loop

Understand any code repository like a book, then change it and build your own.

## What you get
- **Project chapter:** what it is, how to run it, how it works, how to rebuild it.
- **3D map:** every file is a building. Arrows show which file uses which.
- **Chapters:** important files first, explained block by block next to the real code.
- **Libraries:** each one, what it is, and which files import it.
- **Practice:** change tasks for each file, checked by AI.
- **Progress and book export.**

## Use it
1. Open the app link: `https://YOUR-USERNAME.github.io/learning-loop/`
2. To install it: in Chrome or Edge, click the install icon in the address bar.
3. Open **AI settings**, paste a key, press **Connect**.
4. Paste a GitHub link, or choose a ZIP.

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
`OLLAMA_ORIGINS=https://YOUR-USERNAME.github.io` before starting Ollama. Your browser may also ask for permission to reach local devices.

## Put it on GitHub
1. Sign in at github.com and press **New repository**. Name: `learning-loop`. Choose **Public**. Create it.
2. Press **uploading an existing file**.
3. Unzip the project. Open the folder, select everything **inside** it, and drag it into the page. Press **Commit changes**.
4. Go to **Settings > Pages**. Source: **Deploy from a branch**. Branch: `main`, folder `/ (root)`. **Save**.
5. Wait a few minutes. The same page shows your app link.

## Update it
Upload the changed file to the same repository and commit. Users get the new version the next time they open the app.

## Run on your computer
```
npm start      # then open http://localhost:8000
npm test
```
Opening `index.html` by double click does not work. Use the command above.

## Privacy and safety
- Code you open is sent to the AI services you connect. Free tiers may use it for training. Do not load private or company code.
- `.env` and key files are never read, but secrets written inside normal code files are sent.
- Keys are stored in your browser. All `YOUR-USERNAME.github.io` sites share that storage, so host only code you trust there.
- The app never runs the code of a repository you open.

## Limits
- Up to 600 text files, 200 KB each, about 8 MB in total.
- Import links are detected for JavaScript, TypeScript, Python, Java, C and C++. Other languages are explained, with fewer arrows.
- AI can be wrong. The app shows the real code next to every explanation: compare them.
