/**
 * 数据层本地化：工具 / 分类 / 产品 / 产品分类的英文文案映射。
 * 数据文件（src/data/*.ts）保持中文为唯一事实源，英文覆盖集中在此处，
 * 便于维护且不会把数据与展示耦合。
 */
import type { Locale } from "./index";
import { getDict, translate } from "./index";
import { usesEnglishCopy } from "@/i18n";

/* ---------------- 工具描述 / 说明 ---------------- */

export const toolDescEn: Record<string, string> = {
  "json-formatter": "Format, minify and validate JSON, with exact parse-error locations.",
  "text-counter": "Real-time character, word and paragraph counts for Chinese and English.",
  "url-codec": "URL encode / decode with one click and clear feedback on bad input.",
  "base64-codec": "Base64 encode / decode with full UTF-8 (Chinese) and special-char support.",
  "uuid-generator": "Batch-generate UUID v4 with the Web Crypto API.",
  "password-generator": "Configurable strong-password generator that runs entirely on your device.",
  "timestamp-converter": "Convert Unix timestamps to dates and back, seconds or milliseconds, timezone-aware.",
  "utm-builder": "Build UTM tracking links that merge cleanly with existing query params.",
  "qr-generator": "Generate QR codes from text or URLs, resize and download as PNG.",
  "image-compressor": "Compress images locally in the browser with live size and ratio feedback.",
  "aspect-ratio-calculator": "Derive missing dimensions from width, height or ratio, with common presets.",
  "color-converter": "Convert between HEX, RGB and HSL with a live preview and one-click copy.",
  "robots-generator": "Build common robots.txt rules and copy the result.",
  "llms-generator": "Generate a clean llms.txt so LLMs can understand your site.",
  "jsonld-generator": "Generate JSON-LD for Organization, WebSite, SoftwareApplication and more.",
  "markdown-editor": "Split-pane Markdown editor with live preview, copy and download.",
};

export const toolNoteEn: Record<string, string> = {
  "json-formatter": "Everything runs locally in your browser — input is never uploaded.",
  "text-counter": "Word-count rules: English splits on spaces; Chinese counts consecutive characters. See the page notes.",
  "url-codec": "Uses encodeURIComponent / decodeURIComponent, covering UTF-8 Chinese and common special characters.",
  "base64-codec": "Non-ASCII text (e.g. Chinese) is UTF-8 encoded first; invalid input shows a clear error.",
  "uuid-generator": "Uses crypto.randomUUID() — no server involved.",
  "password-generator": "Uses the browser's native crypto.getRandomValues(). Passwords are never saved to the page, console or any server.",
  "timestamp-converter": "Times are shown in your local timezone with the offset; invalid input shows an error.",
  "utm-builder": "Existing query params on the target URL are merged, never overwritten.",
  "qr-generator": "Generated locally with a proven QR library — your image is never uploaded.",
  "image-compressor": "Images are processed entirely on-device. PNG transparency is flattened to a background color when exporting JPEG.",
  "aspect-ratio-calculator": "Leave either width or height blank to derive it from the ratio. All math is local.",
  "color-converter": "Invalid colors show a clear message. HEX accepts 3/6-digit and 8-digit (alpha) formats.",
  "robots-generator": "This generator only outputs the robots.txt text; search engines vary in which directives they honor.",
  "llms-generator": "llms.txt is a community-proposed format, not a search-engine standard — use it with judgment.",
  "jsonld-generator": "Results are validated as JSON right on the page; actual indexing depends on the search engine.",
  "markdown-editor": "Preview output is sanitized (DOMPurify) — untrusted scripts never execute.",
};

/* ---------------- 工具分类 ---------------- */

export const categoryDescEn: Record<string, string> = {
  "developer-tools": "Daily efficiency tools for developers: JSON, code, encoding and generators.",
  "seo-web": "Web and search-engine tools: URL, robots and structured data.",
  "text-content": "Text counting and content-processing tools.",
  images: "Image utilities: compression, QR codes and more.",
  "converters-calculators": "Converters & calculators: timestamps, colors, ratios.",
  "growth-marketing": "Growth and marketing tools, e.g. UTM link builder.",
};

/* ---------------- 产品分类 ---------------- */

export const productCatEn: Record<string, { name: string; description: string }> = {
  /* 二级分类（2026-12-10 两级改造后的现行键） */
  "ai-chat": { name: "AI Chat & Search", description: "Ask, search the web, or compute — open and go." },
  "ai-tools": { name: "AI efficiency & prompts", description: "Prompts, image analysis and general AI helpers." },
  "ai-agent": { name: "AI Agents", description: "Let AI carry out tasks: a cloud box, a workflow, or a readiness check for your site." },
  "ai-create": { name: "AI Generation", description: "Generate games, interfaces or assets from one sentence." },
  "design-inspiration": { name: "Inspiration", description: "Galleries of real sites, interfaces and footers — for finding a direction." },
  "design-ui": { name: "Components & Templates", description: "Component libraries, site templates and page sections you can ship with." },
  "design-assets": { name: "Assets & Icons", description: "Photos, icons, backgrounds, gradients and typefaces." },
  "design-motion": { name: "Motion & Shaders", description: "Scroll effects, WebGL shaders and frame-by-frame interaction references." },
  "design-tool": { name: "Design Tools", description: "Make graphics, pick palettes, cut backgrounds, check shortcuts." },
  "create-video": { name: "Video & Image", description: "Editing, motion clips, store screenshots and camera settings." },
  "create-audio": { name: "Audio & Music", description: "Samplers, tones, practice and synths." },
  "create-practice": { name: "Practice & Reference", description: "Reference material and simulators for deliberate practice." },
  "dev-env": { name: "Env & Hosting", description: "Code hosting, browser runtimes, domains and deploys." },
  "dev-code": { name: "Code & Quality", description: "Regex, shell, code impact analysis and data querying." },
  "work-docs": { name: "Docs & Files", description: "Compress, convert, sign and diff the files you handle every day." },
  "work-write": { name: "Writing & Translation", description: "Translation, grammar, tightening and writing help." },
  "work-flow": { name: "Workflow", description: "Notes, boards, whiteboards and systems for running work or life." },
  "util-net": { name: "Network & Security", description: "Speed tests, breach checks, malware scans, outage trackers, temp mail." },
  "util-calc": { name: "Calculators", description: "Conversions and estimates for a specific job." },
  "util-social": { name: "Social Tools", description: "Export, clean up or bulk-delete your own social content." },
  "fun-explore": { name: "Explore", description: "Earth, Mars, old web pages and other people's windows." },
  "fun-play": { name: "Games", description: "Games and toys you can play right away." },
  "fun-test": { name: "Quizzes", description: "Personality, psychology and self-assessment." },
  "personal-site": { name: "Personal Sites", description: "Personal digital spaces, portfolios and manifestos." },
  "personal-growth": { name: "Growth", description: "Account analytics, market intel and investor material." },

  /* 旧键保留：本地数据或历史链接里可能还有旧 slug，别让它们掉成原始英文 */
  "creator-space": { name: "Personal Digital Space", description: "Personal sites, portfolios and digital archives." },
  services: { name: "Design & Services", description: "Web building, branding and business collaboration services." },
  productivity: { name: "Productivity", description: "Products that help you get work done more efficiently." },
  "creator-tools": { name: "Creator Tools", description: "Tools for photo, video and design creators." },
  "fun-tools": { name: "Fun Tools", description: "Tests, entertainment and light interactive products." },
  "growth-marketing": { name: "Growth & Marketing", description: "Acquisition, promotion and growth products." },
  "design-tools": { name: "Design Tools", description: "Visual and design products." },
  "ui-galleries": { name: "UI Galleries", description: "Curated collections of real interfaces, CTAs and footers." },
  "motion-effects": { name: "Motion & Shaders", description: "Scroll effects, WebGL shaders and reusable dynamic assets." },
  "ai-design": { name: "AI Design Assets", description: "References, prompts and spec files made for AI." },
  "ui-kits": { name: "Templates & Components", description: "Reusable website templates, React components and page sections." },
  "dev-tools": { name: "Dev Tools", description: "Code hosting, browser IDEs and debugging tools." },
  "web-utilities": { name: "Web Utilities", description: "Speed, security, temporary email and text-sharing utilities." },
  "web-archives": { name: "Web Archives", description: "Sites for archiving and revisiting the history of the web." },
};/* ---------------- 产品 ---------------- */

export const productShortEn: Record<string, string> = {
  solyoung: "A person who turns ideas into work — an ever-updated personal digital space.",
  myos: "A local-first workspace for independent creators: capture → think → create → ship → archive.",
  verity: "Personality, psychological and behavior tests in one place — pick one and start.",
  camsim: "Camera simulator: reverse-engineer aperture, shutter and ISO from the look you want.",
  lunasol: "AI packaging design studio — from a rough idea to print-ready files in one place.",
  "noises-sampler": "Turn any two-second sound into a playable, shareable keyboard.",
  "sidehustle-check": "A five-question check to find a side-hustle direction worth testing.",
  "dogesms-freesms": "Browse free public SMS inboxes by country — no signup required.",
};

export const productDescEn: Record<string, string> = {
  solyoung:
    "SolYoung is the personal site of independent developer Song Yang (Sol Young): a digital-archive layout hosting a portfolio, an on-now timeline, essays and product entries. It's the home base of his personal brand, covering image work, AI practice and lightweight product development — continuously updated.",
  myos:
    "My.OS is an online personal creation system: records, inspiration, projects, now and archives in one entry point, reducing the anxiety of scattered ideas. Free to use.",
  verity:
    "Verity is an online collection of personality, psychological and behavior tests behind one consistent entry point, with new tests added over time and instant results. Free to use — for people who want to understand themselves quickly.",
  camsim:
    "CamSim is an interactive tool for photography beginners: tell it the look you want, get a reference set of aperture / shutter / ISO values. Free to use.",
  lunasol:
    "LunaSol is an end-to-end AI packaging design studio: no design experience needed. Tell Luna, your AI designer, what you have in mind and she will shape the brief, suggest palettes and structures, then take you through layout, dielines for common box styles (tuck-end, rigid, mailer, stand-up pouch) and pre-press checks such as bleed and barcode validation, all the way to print-ready files. Style presets and AI-generated mockups are included.",
  "noises-sampler":
    "NOISES Sampler is a browser-based sampler: record up to two seconds of a voice, a guitar string or a spoon hitting a glass, then play it across one octave with on-screen keys or your computer keyboard. A built-in glass chime lets you try it before opening a microphone. Share a link so a friend can play the same sound, or perform together in the NOISES live room. Built by NOISES and curated by SolHub editors.",
  "sidehustle-check":
    "A free Chinese-language web tool that maps your time, budget, skills, customer access and goals to three side-hustle directions worth researching, with a concrete first validation step for each. No sign-up, no income projections. Optional third-party membership referrals do not affect the result. Curated by SolHub editors; the submitter asked that their contact email not be published.",
  "dogesms-freesms":
    "DogeSMS Free Public SMS Inbox lets you browse available numbers and recent messages by country, right in the browser with no sign-up. Public inboxes — including verification codes — are visible to everyone, so use a number you control for important accounts. Delivery varies by sender and number. Built by DogeSMS and curated by SolHub editors.",
};

/* 以下由线上数据生成：社区提交产品的英文简介（模型翻译，编辑抽查）。
   上面那批是手写稿，两者冲突时手写优先。 */
export const productShortEnAuto: Record<string, string> = {
  "10minutemail": "Disposable email address that expires after 10 minutes, for sign-ups and trials.",
  "3dicons": "1,500+ handcrafted 3D icons, with an open-source free set for commercial use without attribution.",
  "60fps-design": "A frame-by-frame library of 2000+ smooth interactions and animations from apps like Airbnb, Duolingo and Revolut.",
  "access-mars": "A 360° Mars tour built on real Curiosity rover scans, with ambient sound and scientist commentary.",
  "active-theory": "The site of a Los Angeles interactive studio, turning its work into playable WebGL pages.",
  "agentsready": "A free check of how well a website works for AI agents such as ChatGPT, Claude and Perplexity, with fixes.",
  "ai-game-makers-mxbpzpd4": "An AI tool that turns one sentence into a playable Roblox game, exporting an .rbxlx file in about 35 minutes.",
  "aileak-free": "A collection of free AI alternatives, with 66 entries sorted by the job they do.",
  "ancient-earth": "Drag a timeline back 750 million years to watch continents drift and see what lived where.",
  "and2ble-songs": "Pick between two AND2BLE songs at a time and build a full ranking as you go.",
  "archive-org": "A digital library for revisiting old web pages, software and media that have vanished or been redesigned.",
  "archive95": "An independent early-web archive of 268,000 pages rescued from CD-ROMs and browser caches around 1995.",
  "archlang": "Write floor plans as code in a small language that compiles to professional SVG plans, with live preview and export.",
  "arrumo": "A free open-source AI video editor where an agent writes scripts, voices and edits, with approval at each of six steps.",
  "awwwards-sites-of-the-month": "A monthly collection of the best websites chosen by Awwwards' global jury, all on one page.",
  "backgrounds-supply": "53 collections and 1,983 handcrafted and AI backgrounds and motion wallpapers, plus the free Gradient Lab.",
  "bongo-cat": "A classic time-waster where your keyboard makes a cat play drums, piano, shakers, and cowbell.",
  "camsim": "An interactive camera settings tool that suggests aperture, shutter speed, and ISO for the shot you want.",
  "canva": "A template-based online design tool for posters and covers without Photoshop skills.",
  "carbon": "Turn code snippets into polished syntax-highlighted images for sharing.",
  "chatgpt": "A general-purpose AI chat assistant for answers, writing, code and thinking things through.",
  "coderot": "Visualizes how AI changes your codebase by tracking complexity and duplication on every push.",
  "coolors": "Generate color palettes fast, lock the colors you like, and keep refining.",
  "cosmos": "A visual inspiration space for saving and organizing web finds, searching by color, and collaborating on boards.",
  "cta-gallery": "A gallery that breaks down calls to action across the web, filterable by type, industry, and pattern.",
  "deepl": "An online translation tool known for high translation quality, supporting text and documents.",
  "designbookmark-motion": "A bookmark page of animated UI components, each with a prompt to paste into Claude or Codex.",
  "devault-design": "An inspiration library of real product interfaces, exclusive UI concepts, flows and visual systems, with a Figma plugin.",
  "djectstudio": "A design asset store with human-made Framer and Figma templates, UI kits, code components, pitch decks, brand guidelines, and mockups.",
  "dogesms-freesms": "Browse free public SMS inboxes by country — no signup required.",
  "downdetector": "Check whether a site or service is down and see what others report.",
  "drawdy": "A free online whiteboard where people and MCP apps like Claude and ChatGPT draw together, with no sign-up.",
  "excalideo": "A free browser video editor with no account, no watermark, 1080p export, and AI agents that can edit your timeline.",
  "explainshell": "Breaks a command line into arguments and explains each one against its help docs.",
  "fast": "A minimal speed test from Netflix that shows download speed in seconds.",
  "flaticon": "A large icon and sticker library with SVG / PNG downloads and online recoloring.",
  "fonts-in-use": "An independent archive of real typography in use, indexed by typeface, format, and topic.",
  "fontshare": "A free professional type library from Indian Type Foundry with 100 typefaces for personal and commercial use.",
  "footer-design": "A gallery of website footers for inspiration, sorted by typographic, illustrative, grid, and animated styles.",
  "github": "The largest code hosting platform, home to open-source projects and developer communities.",
  "godly-website": "Godly.website now redirects to Recent.design, a daily-updated feed of design, illustration, branding and web inspiration.",
  "google-fonts": "An open-source font library for online preview, download, or direct web embedding.",
  "grainient-supply": "1,000+ gradient and AI backgrounds with grain, smooth blends, motion gradients and a real-time shader tool.",
  "grammarly": "Checks grammar, spelling, and tone as you write, and can generate or rewrite text directly.",
  "guitarist-tools": "A free, open-source guitar practice workbench with stem separation, smart metronome, tab playback and NAM amp models.",
  "haveibeenpwned": "Enter your email to check whether it appears in known data breaches.",
  "hemingway-editor": "Highlights long, complex sentences so you can make your writing clearer.",
  "human-md": "A living-human manifesto by designer Briana May on what people should keep doing in the AI era.",
  "ihateimg": "A browser-based toolbox for images, PDFs, video and audio that never uploads your files.",
  "ilovepdf": "Free merging, splitting, and compressing of PDFs, plus Office-to-PDF and PDF conversion.",
  "inspora-design": "A design inspiration site for browsing creative work by web, branding, product and illustration, and following creators.",
  "justpaste": "Paste text and images without logging in and get a share link instantly.",
  "kanly": "Learn kanji by breaking them into components, with all 2,136 jōyō characters free and spaced repetition.",
  "libraries-dev": "UI effect libraries and on-device models for AI interfaces, ready for React, SwiftUI, and React Native.",
  "lifex": "A local, single-player life operating system that turns tasks, goals, skills, finances, and health into a game.",
  "little-alchemy-2": "A classic crafting puzzle game that starts with water, fire, earth, and air and combines them into life and the universe, free in the browser.",
  "logosystem": "A library of 1,600+ logos and animated logos, filterable by wordmark, symbol, motion, and more.",
  "my-90s-tv": "A retro 90s television in your browser with static, channel knobs, and looping old shows.",
  "myos": "A local workspace for independent creators covering notes, ideas, projects, and archives.",
  "naksa": "A local-first workspace combining notes, a 240Hz whiteboard, knowledge graph and PDF signing, free for individuals.",
  "namecheap": "Domain registration and hosting services, usually at fairly affordable prices.",
  "neal-fun": "A collection of interactive experiments by Neal Agarwal, from the size of the universe to password games.",
  "neat-icons": "1,400 icons in four styles on one 24px grid, available for Figma and React.",
  "noises-sampler": "Turn any two-second sound into a playable, shareable keyboard.",
  "nosignups": "An open-source directory of no-signup tools that run in your browser, no account needed.",
  "notion": "Notes, knowledge bases, databases and team collaboration in one workspace.",
  "offlaneai": "50 free browser-based AI tools running on WebGPU, with files kept local and models downloadable for offline use.",
  "on-design": "A community-ranked gallery of design work spanning branding, illustration, UI, 3D and type experiments.",
  "orkas-mxb19aoh": "A desktop AI team that turns release requests, feedback and progress notes into reviewable team deliverables.",
  "ourworldcanvas": "An interactive world map collecting everyday stories and drawings from ordinary people, open to your own city.",
  "oversight-supply-components": "300 interactive React + TypeScript components for SaaS dashboards and AI products, previewable and copyable as .tsx.",
  "oversight-supply-sections": "70 interactive page sections such as hero, portfolio opener, scroll story, pricing and 404, with 41 free to copy.",
  "oversight-supply-templates": "196 website templates for Webflow, Framer, HTML, or Claude prompts, plus 70 interactive blocks.",
  "parmetertech": "A free calculator that turns PPFD and daily light hours into DLI and compares it with 60 plant targets.",
  "perlerbeadmaker": "Turns a photo or image link into a perler bead pattern with adjustable grid and colors, bead counts and PNG export.",
  "perplexity": "An AI search engine with cited sources, built for research you can trace back.",
  "pet-the-cat": "A browser toy where you pet a cat, with detailed hand motion and fur, swappable colors and a horse mode.",
  "pexels": "A free stock library of photos and video clips ready to download and use.",
  "radio-garden": "Spin a 3D globe to listen to over 40,000 online radio stations from cities worldwide.",
  "reckon": "A natural-language calculator for unit, currency, date, and AI memory calculations, free and open source.",
  "reckoner": "A plain-text notepad that solves math lines automatically, running fully offline and locally.",
  "refero-styles": "A library of real website styles, each with an AI-readable DESIGN.md for setting visual direction.",
  "refine-tools": "Ten free job-search AI tools with no signup, covering resumes, cover letters, salary scripts, and interview practice.",
  "regex101": "Test and debug regular expressions online with a live explanation of each match.",
  "remove-bg": "Automatically removes image backgrounds in one click, producing a transparent PNG in seconds.",
  "replit": "An online IDE for writing, running, and deploying code in the browser without local setup.",
  "savee": "An inspiration bookmarking site for designers with one-click saving, boards, team sharing, and an editor-curated feed.",
  "scrollshaders": "Looping WebGL shader backgrounds as copyable React/HTML code or downloadable MP4 files.",
  "scrolltide": "A cinematic scroll-website template library with AI prompts you paste into a coding agent to build the site.",
  "scrolltide-components": "Copy-paste AI prompts for single UI components such as animated buttons, 3D globes and interactive keys.",
  "scrolltide-shaders": "Looping WebGL shader backgrounds such as gradients, auroras, liquid metal, halftone and fire, available as video or code.",
  "shipframe": "Turns raw screenshots into App Store and Google Play images in the browser, exporting every size as a ZIP.",
  "shortcuts-design": "A single-page cheat sheet of keyboard shortcuts for common design software.",
  "shotreel": "Turns screenshots into seamless looping promo videos with 146 motion templates in the browser.",
  "sidehustle-check": "A five-question check to find a side-hustle direction worth testing.",
  "similarsites": "Enter a website to find alternative sites with similar features and positioning.",
  "simular-box": "A cloud Linux desktop for AI agents, connected to Claude Code, Codex, or Cursor with one line of config.",
  "sketchdaily": "A reference-image generator that draws random figure, hand, animal and other themed photos for sketching practice.",
  "skribbl": "A no-signup online drawing and guessing game with public rooms or private links.",
  "slidshift": "A gallery of real business decks from Figma, Shopify, Lyft and others, updated daily.",
  "smallpdf": "Handles common PDF tasks like conversion, editing, compression, and signing in the browser.",
  "snuggly": "A free macOS clipboard manager that stores encrypted copy history locally and pastes saved snippets with ⇧⌘V.",
  "solhub-mxbh9cwm": "A discovery platform for indie maker products and free online tools.",
  "solyoung": "Independent creator Sol Young's personal site for portfolio, timeline, writing, and products.",
  "spherex-space": "Explore NASA SPHEREx infrared survey images to spot nearby moving objects and help vet Planet X candidates.",
  "squat-best": "Do some squats and push your startup up the leaderboard, fitness and marketing in one.",
  "squoosh": "Compress images in the browser and compare encoding formats side by side.",
  "stick-it-up": "An open-source sticker library with 65+ interactive stickers featuring 3D vinyl hover and peel physics for React and Next.js.",
  "stringers-appdb": "Market intelligence for App Store and Google Play: estimated revenue, growth, ratings, and AI help.",
  "superintendent": "A local-first SQL workbench for querying 40GB CSVs and joining them with Postgres, ClickHouse and other databases.",
  "synth-patch-hero": "A browser game that teaches analog synthesis by patching modules to match a client's target sound.",
  "text-match-cuts": "A browser tool that turns one keyword into a newspaper-clipping text match cut video, free and watermark-free.",
  "the-true-size": "Drag countries onto other landmasses to compare true area and see through map projection distortion.",
  "the-useless-web": "One button that jumps you to a strange, pointless website, a lucky dip for idle moments.",
  "tinypng": "Lossy compression for PNG, JPEG, WebP, and other images that noticeably shrinks file size.",
  "trello": "Kanban boards for tasks and projects, where dragging cards keeps everything clear.",
  "uizze": "Real app UI references, fonts and icons for AI coding agents, so output stops looking like a template.",
  "unsplash": "A high-quality photography library with mostly free images for personal or commercial projects.",
  "verity": "A single site collecting personality, psychology, and behavior tests you can start right away.",
  "virustotal": "Scan files or URLs with dozens of antivirus engines at once.",
  "visualci": "Visual regression and snapshot testing for PDFs, screenshots, and snapshots, open source and self-hostable.",
  "wafflenote": "A free AI meeting notes app that listens to any call locally and writes notes, decisions and action items.",
  "window-swap": "Window-view videos from homes around the world: open a random window and see someone else's city or sea.",
  "wolfram-alpha": "Ask in natural language and get structured computed results across math, science, geography and more.",
  "xinsight": "A data health check for X accounts with local CSV import, transparent metrics, and explainable analysis.",
  "zoom-earth": "A zoomable satellite map with live clouds, storm tracks, wildfires and dust layers.",
};

export const productDescEnAuto: Record<string, string> = {
  "10minutemail": "10MinuteMail gives you a temporary email address that lasts only 10 minutes; verification mail can be read right away, and the inbox disappears once it expires. It suits one-off sign-ups and avoiding marketing email, but not important accounts.",
  "3dicons": "Made by Overlayz Studio, 3Dicons offers over 1,500 handcrafted 3D icon renders; the open-source free set can be used personally or commercially without attribution. Colors and angles can be adjusted and downloaded right on the site, and a paid premium icon pack is also available. A time-saver for landing pages, decks and app empty states.",
  "60fps-design": "60fps is a continuously updated reference library of app motion, with 2150 clips listed on the homepage: transitions, loading states, card morphs, notification onboarding, wheel pickers, hero animations and more, browsable by app and interaction name. For iOS or web motion work, it is faster for finding timing, rhythm and detail than scrubbing through full case-study videos.",
  "access-mars": "Access Mars is an immersive experience from Google Arts & Culture Lab and NASA: built on real scan data from the Curiosity rover, it lets users roam Gale Crater in 360°, hear simulated ambient sound and view commentary from scientists. For anyone who wants to experience Mars exploration up close.",
  "active-theory": "Active Theory is the website of a Los Angeles interactive creative studio that turns its own case studies into playable, immersive pages built with WebGL, shaders and sound, with responses to scrolling and mouse movement. Useful for interaction inspiration and for designers and developers curious about the limits of web motion.",
  "agentsready": "Entering a URL checks page structure, robots policy and machine-readable information, then gives a score from 0 to 100 showing whether AI crawlers can reach key content and what blocks them. The site reports 1,846 sites scanned with an average score of 41. Aimed at AEO and GEO work and anyone who wants their product surfaced by AI search.",
  "ai-game-makers-mxbpzpd4": "AI Game Makers is a Roblox AI game generator: describe the game you want in one sentence, and the AI writes the map, scripts and interface without any coding. You can play the result in 3D right away, then export an .rbxlx file in about 35 minutes and continue editing and publishing in Roblox Studio. It suits creators, students and teachers who want a playable prototype fast, and a free trial is available.",
  "aileak-free": "Takes the jobs paid AI products handle and lists free tiers or open-source tools that can cover each one, across chat, coding, image generation, voice, music, video, writing, search and notes. Filter by category, VRAM, or whether it runs locally; aimed at people with zero budget who still need the work done.",
  "ancient-earth": "Ancient Earth is an interactive globe from Dinosaur Pictures: drag the timeline back 750 million years to watch continents drift and reassemble, and click any spot on the map to see what creatures lived there at the time. Aimed at readers interested in geology and paleontology.",
  "and2ble-songs": "The page does one thing: shows two songs side by side and asks which you prefer. Wins and losses gradually produce an overall ranking, with the current round and progress shown at the top. No signup or instructions, just a way to sort out your preferences while listening.",
  "archive-org": "Internet Archive is a non-profit digital library preserving web snapshots through the Wayback Machine along with books, audio, video, software and games. To find a page that has gone offline or been redesigned, enter its URL in the Wayback Machine and browse past versions along the timeline.",
  "archive95": "Archive95 is an independent web archive focused on the early internet around 1995, maintained by developer WumboSpasm. It rescues 268,000 pages and media from CD-ROMs, browser caches and corners mainstream archives overlooked, drawn from 37 sources such as exonet, lynx, HotWired, GeoCities and early W3 sites. Search by title, body text, URL or media type, or wander at random. Free, no account, open source on GitHub, with datasets downloadable via the Internet Archive.",
  "archlang": "ArchLang is a small language that compiles text code into professional architectural floor plans, and the Playground is its online editor: CodeMirror 6 highlighting, inline lint hints, and a few lines of code produce SVG plans with dimensions, title blocks, scale bars, furniture and material fills. It ships with 40+ examples (cabin, courtyard, café, museum, accessible home) and supports parameters, script loops, and export to SVG, PNG, PDF, DXF, TXT and GLB. MIT-licensed and free to use online.",
  "arrumo": "Arrumo is a free, open-source (AGPL-3.0) desktop AI video editor for Windows, macOS and Linux, built by the small Portuguese team DEVS AI. Give it a brief and an AI agent works through six steps: script, assets and animation, video preview, titles and thumbnails, final render, and distribution, pausing for your approval at each one. Connect your own Claude Code / Codex and services such as ElevenLabs, OpenAI and Gemini; files stay on your machine. MCP, A2A, a CLI and a plugin SDK let developers and agents drive it. The app is free, while connected services bill separately.",
  "awwwards-sites-of-the-month": "Awwwards is a global web design award, and this page gathers its Sites of the Month, organized by month with each entry linking straight to the live site. It is a concentrated reference for layout, motion and interaction, and a useful portfolio benchmark for seeing how others tell a story above the fold.",
  "backgrounds-supply": "Backgrounds Supply is a browsable, filterable background library: 53 collections holding 1,983 images and videos covering gradients, auroras, smoke, grids, ASCII and motion backgrounds, with favorites and full-resolution PNG/MP4 downloads. A free Gradient Lab also generates animated gradients online and exports them as images or video, free and watermark-free up to 1080p.",
  "bongo-cat": "Bongo Cat is the web version of the famous drumming-cat meme: type on your keyboard and the cat plays along. Letter keys trigger the bongo, number keys switch to piano, marimba, shakers, cowbell and more, spacebar makes it meow, and on mobile you can just tap the screen. No goals, pure stress relief. Art by @StrayRogue, meme by @DitzyFlama, site by Eric Huber.",
  "camsim": "CamSim is an interactive tool for photography beginners. Describe the look you want, and it returns a reference set of aperture, shutter, and ISO values. It is free to use.",
  "canva": "Canva offers a huge library of templates and drag-and-drop editing for social media graphics, posters, slides, covers, video and documents, with built-in fonts, icons, photos and brand kits. The free tier covers everyday use; premium assets require Pro.",
  "carbon": "Carbon turns code into an image suited to social media, with selectable themes, fonts, backgrounds, window styles, and export sizes, plus one-click pasting of code selected in your editor. It is a common choice for tutorial covers and technical posts.",
  "chatgpt": "ChatGPT is OpenAI's general conversational AI, covering Q&A, writing, translation, code, brainstorming and file analysis. It works in the browser and on mobile, and there is also an API for developers.",
  "coderot": "Coderot shows what AI is doing to your codebase over time. It analyzes complexity and duplication trends in any public GitHub repository up to 1GB, pinpoints the PRs that introduced changes, and supports C#, TypeScript/JavaScript, Python, Go, and Rust. Public repos can be tested from the landing page without signing in; private repos run analysis through a GitHub Action, keeping source code in local CI and reporting only numbers, file paths, and function names. It is free during beta.",
  "coolors": "Coolors is a palette generator: press the spacebar for a new five-color scheme, lock individual colors, adjust lightness and saturation, check contrast, and export as PNG, PDF, SVG, or a link. Palettes can also be pulled from images.",
  "cosmos": "Cosmos is an inspiration tool for designers and creative teams. Images and web pages can be saved with one click while browsing, organized into boards by project or theme, and searched by color or similar image. AI-generated images can be shown, blurred, or hidden, and others can be invited to maintain shared boards. The current version also includes a feed of brand products, so saves can lead straight to shopping.",
  "cta-gallery": "A gallery dedicated to CTA design, covering buttons, buy now, download, forms, popups, navigation, subscribe, and pricing, with filters for industry and presentation. A reference point when you want to improve conversion without guessing at copy and styling.",
  "deepl": "DeepL uses neural machine translation across many language pairs, and typically handles long sentences and context more naturally than general-purpose machine translation. Paste text on the web or upload Word / PDF / PowerPoint documents with layout preserved; an API and desktop app are also available.",
  "designbookmark-motion": "DesignBookmark is a design resource bookmark site, and its Motion category collects interface components that move on their own: autoplaying animations, loaders and transitions. Each comes with a prompt that can be copied to Claude or Codex so a coding agent can add it to a project. The site also covers design, AI, development, no-code and marketing.",
  "devault-design": "Devault brings together real product interfaces, exclusive design concepts, UI evolution timelines, gradients and hero visuals, browsable by page type (Landing, Dashboard, Detail, Docs and more) and by industry. A Figma plugin converts websites, emails and HTML files into editable Figma designs. Browsing is free; the full library requires membership.",
  "djectstudio": "DjectStudio is a design asset store built on human-made rather than AI-generated work. It offers website templates for Framer and Figma, UI kits, code components, fundraising decks, brand guidelines, icons, and mockups, available individually or through a site-wide subscription. It suits independent developers who want a site that doesn't look like a template.",
  "dogesms-freesms": "DogeSMS Free Public SMS Inbox lets you browse available numbers and recent messages by country, right in the browser with no sign-up. Public inboxes — including verification codes — are visible to everyone, so use a number you control for important accounts. Delivery varies by sender and number. Built by DogeSMS and curated by SolHub editors.",
  "downdetector": "Downdetector aggregates user-submitted outage reports and shows whether a site or service is seeing a surge of errors and which features are affected. When you are unsure whether the problem is your connection or the server, this is the quickest place to check.",
  "drawdy": "Drawdy is a browser whiteboard built by a small team in Bangkok on a custom engine, focused on performance and scalability so large canvases stay smooth. Open a link to create a board without an account. Its main feature is human-AI collaboration on the same board: connect your own Claude, ChatGPT or any MCP app and let it draw and edit directly on the canvas. It is a free alternative to tools like Excalidraw and tldraw, with the full whiteboard available free and no built-in AI, since you bring your own model.",
  "excalideo": "Excalideo is a browser-based video editor by independent developer Tahirou LM, built for people and for AI agents alike. Edit on a real timeline: split clips, add text, transitions, music, stock media and auto-generated subtitles, then export watermark-free 1080p MP4 with no account, files staying on your device. An MCP connector lets Claude, ChatGPT or Grok operate the editor in your browser tab, with live planning, separate cursors, and take-over or undo at any time. Free is €0 forever, no card, no trial, no watermark.",
  "explainshell": "explainshell splits a shell command into its arguments, pulls the matching man pages, and explains each part. When you see a complex command and don't know what each flag does, paste it in and the meaning becomes clear.",
  "fast": "FAST.com is a speed test page from Netflix. Open it and click once to measure download speed, with almost nothing else on the screen. It is handy for quickly checking whether your bandwidth is being throttled.",
  "flaticon": "Flaticon organizes icons by theme, style, and format, and each icon pack usually includes SVG, PNG, and EPS files, with online recoloring and export. Free use requires crediting the author, or a paid license removes attribution.",
  "fonts-in-use": "Fonts In Use is an archive of where typefaces actually appear, gathering real examples from print, signage, packaging, and websites. Entries are indexed by the typeface used, the medium, and the topic, making it the most direct place to see how a font performs in practice when choosing one. The site is maintained by editors and contributors and runs independently.",
  "fontshare": "Fontshare is a free font service run by Indian Type Foundry (ITF), offering 100 professional typefaces, including popular families such as Satoshi, filterable by trending, newest, alphabetical order and pairings. All fonts are free for personal and commercial projects across print, web, mobile and broadcast, with no regional or size limits. Licensed under the SIL Open Font License or an official EULA, they can be used via CSS embed, offline download or desktop install, suiting independent developers and designers who need proper licensing without fees.",
  "footer-design": "Billed as the only footer gallery on earth, it collects footers from well-designed sites as standalone screenshots. Filter by typographic, small type, illustrative, grid, animated, flat, and cards styles. Useful when the last section of a landing page deserves more than an afterthought.",
  "github": "GitHub manages code with Git and offers repositories, Issues, Pull Requests, Actions automation, and Pages static hosting. Beyond writing code, many people use it for documentation, notes, and open-source collaboration.",
  "godly-website": "Godly.website now redirects to Recent.design (with ?ref=godly). The new site is a daily-scrolling inspiration feed covering design, websites, logos, illustration, 3D, type and motion, each entry linking to its creator and source. A design jobs board is also included, making it a good ten-minute daily habit for keeping your eye sharp.",
  "google-fonts": "Google Fonts offers a large collection of open-source typefaces, filterable by language, style, weight, and variable fonts. Copy a CSS snippet to use a font on a webpage, or download the files for design work. Coverage for Chinese, Japanese, and other scripts is solid.",
  "grainient-supply": "Grainient brings together grainy gradients (387), smooth gradients (511), motion gradients (90) and AI-generated backgrounds (556), with 4K–12K assets and a real-time shader tool for customizing color, angle and noise. Licensed for commercial use, with all assets unlocked through a paid lifetime or annual plan.",
  "grammarly": "Grammarly is an AI writing assistant that flags grammar, spelling, clarity, and tone issues in real time across browsers and editors. The paid version adds style guides, rewriting, and generative writing features. It is widely used for English emails and reports.",
  "guitarist-tools": "guitarist.tools is a workbench its author built for daily practice, described plainly as a hobby project rather than a startup. The web version opens straight into tab editing, Neural Amp cabinet simulation, practice and tools, while the desktop version unlocks local song stem separation and low-latency audio. Features include local AI splitting songs into vocals, drums, bass and guitar, a smart metronome that follows tempo changes, speed control and looping, multi-track tab writing and playback, and NAM amp models. Free, open source, local-first, no account, cloud or subscription, in 11 languages.",
  "haveibeenpwned": "Have I Been Pwned (HIBP), maintained by security researcher Troy Hunt, holds billions of breach records. Enter an email or phone number to check whether it appears in known breaches, and subscribe to alerts for new ones. Changing your password promptly after a breach is worthwhile.",
  "hemingway-editor": "Hemingway Editor color-codes long sentences, hard-to-read passages, adverbs, passive voice and complex words. Yellow means shorten it, red means the reader will struggle, and blue marks weaker words you can replace. Paste in a draft to see instantly what needs work, which makes it useful for tightening English prose.",
  "human-md": "HUMAN.md is a living-human manifesto by designer Briana (Mazzio) May: ten short notes on what people should still do in an age when AI can generate anything — break rules on purpose, seek inspiration in strange places, design for emotional resonance, iterate with models rather than watch from the sidelines. Written in plain text, it's a few-minute read before getting back to work.",
  "ihateimg": "ihateimg.cv bundles common file tools in one place: photo format conversion (HEIC, WebP, JPG, PNG, AVIF and more), PDF merging, compression and signing, plus video and audio conversion. Everything runs locally in the browser, so files never touch a server, which means no privacy worries and no upload size limits. Suited to handling a file or two without installing software.",
  "ilovepdf": "iLovePDF is a collection of PDF tools focused on high-frequency tasks such as merging, splitting, compressing, rotating, page numbering, Office-to-PDF, and PDF-to-JPG conversion. Files are uploaded by drag and drop, the core tools are free, and advanced features require a subscription.",
  "inspora-design": "Inspora collects websites, logos, app icons, illustration, motion, 3D and print work, with browsing by category and by recent or featured. Each entry links to its creator, so you can follow an author's profile for more references. The site focuses on discovering creative work, meeting creators and saving references, and browsing is free.",
  "justpaste": "JustPaste.it is a lightweight text-sharing page: paste in text or images and get a short link, with optional expiry time and password, and files can be uploaded and imported too. It is handy for sending someone a log or config snippet on the fly.",
  "kanly": "Kanly is a kanji learning tool by independent developer Piotr Migdał (p.migdal.pl) built around understanding components rather than rote memorization: characters are split into radicals and components, paired with etymology mnemonics and reinforced through spaced repetition. It covers all 2,136 jōyō kanji, first testing your level and skipping characters you already know. All kanji are free with no account required, and the page's structured data marks it as free to access.",
  "libraries-dev": "Libraries.dev is an open-source collection of libraries and on-device models for next-generation interfaces, created by designer Jakub Antalik. The five libraries cover Beam borders, Orb thinking indicators, Gooey blending, Metal liquid effects, and image generation; all are MIT-licensed and published on npm, with over 20 million installs stated on the site. On-device ML models handle thinking indicators, voice visualization, and image generation. Each library ships with a prompt you can paste into Claude Code, Cursor, or Codex so a coding agent installs and wires it into your project. The whole set is about 83KB gzipped, with only the image library requiring three as an extra dependency. Pro and Studio are paid layers for deeper customization and presets; the free parts are enough to get started.",
  "lifex": "LifeX is a local, single-player life operating system that treats life as a game. Daily routines and tasks, long-term goals broken into stages, skills across learning, creating, and health, real finances alongside game coins, achievements, and limited-time events all share one rhythm: small wins earn experience and levels, goals become actionable stage tasks, and daily suggestions, stalled-goal reminders, and weekly reviews or monthly growth reports keep things moving (AI suggestions require your own API key). Data stays on your machine, no account is needed, and it is free.",
  "little-alchemy-2": "Little Alchemy 2 is an element-combining puzzle game by Recloak. It starts with only water, fire, earth, and air; drag two elements together to create something new, working from mud and metal all the way to life, time, and the universe across hundreds of elements, each with a witty description. It is free to play in the browser with progress saved locally, and also available on iOS and Android.",
  "logosystem": "Logosystem collects more than 1,600 logo examples into a filterable library covering wordmarks, symbols, combination marks, and animated logos, filtered by industry and form, with each entry linking to its original source. For brand identity proposals it is more focused than scrolling an image feed, and it shows how graphic language divides within a single category.",
  "my-90s-tv": "MY 90s TV brings a vintage CRT television into the browser: static, a channel knob, and looping clips of 90s programming are all recreated, and tapping the screen switches channels. There are no tasks or goals, making it good for nostalgia or as a background for streams.",
  "myos": "My.OS is a personal creation system available online that brings notes, ideas, works, projects, current status, and archives together in one place. It is designed to ease the anxiety of scattered thoughts and is free to use.",
  "naksa": "Naksa is a local-first all-in-one workspace from four independent developers, bringing scattered tabs together: hierarchical notes and books with slash lists and embedded C4 diagrams, a 240Hz collaborative whiteboard with vector ink, obstacle-avoiding connectors and Mermaid/draw.io import, a semantic knowledge graph, and AES-256/PAdES-B PDF signing and encryption. Built on local SQLite and CRDT, it works offline with sub-4ms response across web, macOS, Windows, iPadOS and Android, plus Docker self-hosting. Personal Studio is $0 forever with unlimited notes, whiteboards, flowcharts and watermark-free export; only Teams is paid.",
  "namecheap": "Namecheap provides domain registration, DNS management, shared hosting, SSL certificates, and email services, often with low first-year domain promotions. It covers domain purchases and basic site building.",
  "neal-fun": "Neal.fun is a collection of interactive experiments by Neal Agarwal, spanning Earth reviews, the scale of the universe, password games, a space elevator and an internet road trip. Every page is a playable, clickable idea. For anyone hunting for novel web toys, one click can fill half an hour.",
  "neat-icons": "Neat Icons is a hand-drawn icon library of 1,400 icons, split into line and solid sets, each with rounded and sharp corners. All sit on the same 24px grid, so mixing them keeps sizes consistent. Figma files, SVGs and React components are provided, along with less common needs such as Riyal and Dirham symbols and Hijri dates.",
  "noises-sampler": "NOISES Sampler is a browser-based sampler: record up to two seconds of a voice, a guitar string or a spoon hitting a glass, then play it across one octave with on-screen keys or your computer keyboard. A built-in glass chime lets you try it before opening a microphone. Share a link so a friend can play the same sound, or perform together in the NOISES live room. Built by NOISES and curated by SolHub editors.",
  "nosignups": "A curated directory of open-source tools that work without registration and run locally in the browser, organized by use case so you can click in and start right away. Built for people tired of signing in before they can look, and a useful starting point for finding self-hosted alternatives.",
  "notion": "Notion builds pages from blocks you can combine freely: notes, to-dos, tables, kanban boards and databases. Individuals use it to manage knowledge and daily life, while teams use it for documents and project collaboration. The template ecosystem is large, so you can build almost anything.",
  "offlaneai": "OfflaneAI offers 50 free AI tools for images, video, audio and PDFs, including background removal, subtitle generation, speech-to-text, video compression, format conversion, OCR, text-to-speech and image upscaling. Everything runs on your own GPU or CPU via WebGPU: files are never uploaded, no account is needed, and each model is downloaded once so tools work fully offline (some are limited by phone hardware). It was built by an independent developer who works on ocean-going cargo ships and made it to solve his own slow-connection problems.",
  "on-design": "on.design is a design community where work is ranked by the community itself, sorted by popularity and covering brand experiments, iPad drawings, dashboards, crypto wallets, Framer templates, 3D and typography. Each piece links straight to the creator's profile, making it a good place to browse when you want to see what everyone is making right now.",
  "orkas-mxb19aoh": "When preparing a product launch, hand Orkas your existing release notes, feedback sheets and launch plan. A Commander coordinates research, writing and spreadsheet assistants to compile key changes, items needing verification and owners into an editable launch brief. Teams can still check the source material before anything goes out. Orkas is an open-source, local-first desktop app with macOS and Windows installers; the core app is free, with optional hosted or supported model services that may charge for calls.",
  "ourworldcanvas": "Clicking different regions opens life snippets and illustrations submitted by locals — not travel guides, but what happened here today. After registering you can upload your own stories and drawings, filed by location. Good for browsing or for showing children the world.",
  "oversight-supply-components": "A library of 300 interactive React + TypeScript components built for SaaS dashboards, AI products and developer tools. Every component has a live preview, and 30 .tsx files can be copied for free; the rest come with Sections + Templates or the Lifetime bundle. Components are meant to be dropped into existing projects and restyled.",
  "oversight-supply-sections": "Seventy interactive sections that break full pages into ready-to-use blocks, covering portfolio heroes, scroll stories, pricing, FAQ, 404 pages and more. Each includes a live preview plus prompt and source code; 41 can be copied for free, and Pro unlocks all source. Useful for giving Claude Code, Cursor or v0 a concrete visual direction.",
  "oversight-supply-templates": "Oversight Supply is a template library from Oversight Studio: 196 templates covering Webflow, Framer, and HTML/CSS, along with prompts you can paste into Claude, Cursor, or v0. The site also hosts 70 interactive blocks with live previews, 41 free to copy. Templates are sorted by industry and use, and paid plans unlock source code and three new templates each month.",
  "parmetertech": "Par Meter Tech DLI Calculator is a free online conversion tool: enter canopy PPFD (µmol/m²/s) and daily light hours to get the daily light integral (mol/m²/day), with a low, on-target or high verdict against the selected plant's range. It includes target values for 60 plant species rather than broad light tiers, and the same page shows how extending or shortening light hours at constant PPFD changes the result, useful for greenhouses, indoor growing and horticulture courses. No account or installation needed.",
  "perlerbeadmaker": "Uploading an image (or pasting an HTTPS link) pixelates it into a perler bead grid; you can change the grid size, limit the palette, see live counts of beads needed per color, and export a watermarked preview PNG. No registration, and images are processed entirely in the browser.",
  "perplexity": "Perplexity combines a search engine with a large-model conversation: ask a question and get a summarized answer with source links for each part, then keep asking follow-ups. For checking facts, doing research or hunting down material, it saves time compared with opening search results one by one.",
  "pet-the-cat": "A cat lies on a beige cushion, and a hand follows the cursor to stroke it, with fur and fabric textures detailed enough to feel like an ASMR video. A row of swatches at the bottom changes the coat, and the lower right corner offers sound, fullscreen and a Cat / Horse switch. No login, no tutorial, all front-end.",
  "pexels": "Pexels offers free-to-use photos and video footage, with search and filters by color and size. Most videos are short clips suited to social media covers, backgrounds, and presentation motion. Licensing details are listed on the site.",
  "radio-garden": "Radio Garden plots more than 40,000 online radio stations on a 3D globe: spin the globe and tap a lit city to hear its live local station, from New York streets to remote towns, as if you were there. Started in 2016 and now independently run by Jonathan Puckey's team, it's a way to travel the world by ear.",
  "reckon": "Reckon lets you write calculations the way you think: unit conversions, currency rates, dates and time zones, statistics and charts, and AI/GPU parameter and VRAM conversions, with answers shown live beside each line. The Rust calculation engine has zero third-party dependencies, and native apps ship for macOS, Windows, Linux, iOS, and Android alongside a terminal CLI. It is MIT open source, free, and requires no account.",
  "reckoner": "Reckoner is a plain-text notepad where the math answers itself: write freely, and any line that parses as a calculation shows its result live in the answer column, covering bills with tips, unit conversions, time arithmetic, rate calculations, and sum/avg totals, with click-to-copy answers. There is no backend, no account, and no network request; data stays in local storage with autosave. It supports PWA offline use and sharing a whole sheet compressed into a URL, and is free under AGPL-3.0.",
  "refero-styles": "Collects website styles from real products, listing screenshots, colors, fonts, and spacing for each, plus a structured DESIGN.md that can be handed to AI as a design spec. Useful for comparing directions before starting work or having AI generate pages in a given style.",
  "refine-tools": "Refine.tools is a set of ten free job-search tools that run entirely in the browser, including resume optimization, cover letter generation, job description analysis, salary negotiation scripts, and a voice interview coach. No registration is required and no data is stored; AI requests exist only to generate the current output. The developer built them for a personal job search and opened them up gradually, with privacy first and resumes never saved.",
  "regex101": "regex101 supports PCRE2, JavaScript, Python, Java, Go, and other regex flavors. Enter an expression and test text to see matches highlighted instantly, with syntax explained piece by piece on the right. It can also generate code and shareable links.",
  "remove-bg": "Remove.bg uses AI to detect the subject and cut out the background from photos of people, products, animals, and objects. Upload an image and download a transparent PNG within seconds, or swap in a solid color background. A small free quota is available; batch processing and high resolution require payment.",
  "replit": "Replit is a browser-based IDE supporting Python, JavaScript, C++, and other common languages. Create a project and hit run to see results. It also includes an AI assistant and simple hosting, suited to practice, prototyping, or running a quick script.",
  "savee": "Savee is a visual inspiration tool widely used by designers. Images and links can be saved with one click while browsing and filed into boards, and users can follow others, browse an editor-curated feed, and share collections with a team. It turns scattered references into a reusable library, with paid tiers adding team collaboration and more storage.",
  "scrollshaders": "A collection of looping shader backgrounds and components in styles such as mesh, grain, dithering, liquid metal, and glass. Each one comes with copyable React component code, plain HTML, and an MP4 video, so you can add a moving background without writing shaders yourself.",
  "scrolltide": "Scrolltide is a template library for cinematic websites, built around two things: complete scroll-driven animated pages (sections, shaders, components) and paste-ready AI prompts. Drop a prompt into Claude or Cursor and the coding agent builds the site from the template. It suits teams that want launch-grade landing pages without writing motion code from scratch. The site currently offers a one-time-purchase early access at $299, plus modules for components, shaders, and MCP entries.",
  "scrolltide-components": "Scrolltide Components is Scrolltide's prompt section for UI parts, with copy-paste prompts that generate individual components such as animated buttons, 3D globes and interactive keys. Coding agents can use them to add components to a project instead of writing everything from scratch. The site notes this module is part of Scrolltide's paid Yearly and Lifetime plans, not a free public resource, so it suits subscribed teams filling in interface details quickly.",
  "scrolltide-shaders": "Scrolltide Shaders is Scrolltide's shader background section, featuring seamlessly looping WebGL effects such as gradients, auroras, liquid metal, halftone dots and fire. Each comes as an MP4 video, a still image or React component code, so you can pick the format your project needs. The site notes this module is part of Scrolltide's paid Yearly and Lifetime plans rather than a free public resource, and it is a different site from scrollshaders.com.",
  "shipframe": "Shipframe streamlines App Store screenshot design: 22 hand-tuned themes with three colorways each, 16 fonts, and eight store sizes for iPhone, iPhone Duo, iPad, and Android. Editable 3D or flat device frames, rating badges, and gradient or grain backgrounds are included, and one export produces a ZIP of RGB PNGs ready for App Store Connect. Rendering happens locally in the browser, so unreleased screenshots are never uploaded. Pro is a one-time $19.",
  "shortcuts-design": "Shortcuts.design collects keyboard shortcuts for Figma, Sketch, Adobe apps, Windows, macOS and more, with filtering by software and search. When you forget a combination like Cmd+Shift+?, open the page and look it up.",
  "shotreel": "Shotreel answers the question of how to turn app screenshots into a moving promo: drop in a few screenshots or clips, pick one of 146 motion templates, and render a seamless looping MP4 or WebM right in the browser, no editing software needed. The free tier exports at 720p, suited to App Store previews, portfolios and social clips.",
  "sidehustle-check": "A free Chinese-language web tool that maps your time, budget, skills, customer access and goals to three side-hustle directions worth researching, with a concrete first validation step for each. No sign-up, no income projections. Optional third-party membership referrals do not affect the result. Curated by SolHub editors; the submitter asked that their contact email not be published.",
  "similarsites": "SimilarSites helps you discover sites like the one you already use: enter a URL and get a list of alternatives with similar positioning, plus a browser extension. It is a starting point when you need a replacement or a competitor for a tool, and the results are yours to judge.",
  "simular-box": "box is a cloud Linux desktop from Simular built for coding agents. Connected via MCP, agents like Claude Code, Codex, and Cursor can open browsers, install dependencies, and run apps inside an isolated cloud desktop instead of only editing files. Adding it to a project takes one line of configuration, which suits workflows where the agent should verify its own results.",
  "sketchdaily": "SketchDaily is a reference generator for artists: it pulls random images by theme such as figures, hands, animals, landscapes and clothing, and includes a timer for timed sketching sessions. A practical way to keep a daily drawing habit going when you don't know what to draw.",
  "skribbl": "Skribbl.io is a no-signup online drawing and guessing game: the host sets the number of words and round length, players take turns drawing a word while others guess, and faster guesses earn more points. Public rooms and private links are supported, and you can draw on mobile. Good for gatherings or remote icebreakers.",
  "slidshift": "Slidshift collects real companies' public presentations: investor days, earnings decks and trend reports from the likes of Figma, Shopify, Lyft, TikTok and monday.com. One deck is added each day, each with a link to the original. For pitch decks, fundraising materials or annual reviews, it shows how others structure arguments and data slides.",
  "smallpdf": "Smallpdf brings common PDF tasks together on one web page: converting between PDF and Word / Excel / PPT / JPG, merging, splitting, compressing, rotating, adding watermarks, and e-signing. The free version has usage limits, suiting people who handle documents only occasionally.",
  "snuggly": "Snuggly is a free clipboard manager for macOS that keeps your copy history encrypted on your own machine rather than in the cloud. Save frequently used text as snippets and paste them anytime with ⇧⌘V. It is lightweight and privacy-focused, made and offered free by the small team at UIKraft (uikraft.com), an independent web development studio.",
  "solhub-mxbh9cwm": "SolHub is an indie product discovery platform and online toolbox. Browse recently notable products from independent developers, sorted by verification priority and clicks, and use simple, practical free online tools. Submitting a website link gets it automatically listed.",
  "solyoung": "SolYoung is the personal website of independent creator Sol Young, built around a digital-archive layout that holds a portfolio, a timeline of current work, essays, and product entries. It serves as the home base for a personal brand spanning video work, AI practice, and lightweight product development, and is updated continuously.",
  "spherex-space": "SPHEREx Space turns NASA's all-sky infrared survey into a browsable site: pick any region of the sky and it pulls each pass exposure from the NASA archive, cleans, aligns and stacks them into a short movie where background stars stay fixed while nearby objects drift. Open any object for a profile and live-measured spectrum, or help manually check over 100 Planet X candidates (no ninth planet has been found yet, and the site says so). Free and open source under Apache-2.0, no account needed.",
  "squat-best": "A joke product that pairs fitness with startup marketing: do squats at your own pace, then put your company on the leaderboard and see who squats more. Made for self-deprecating promotion on social media; take it seriously at your own risk.",
  "squoosh": "Squoosh is an image optimization tool from Google that converts images to WebP, AVIF, JPEG XL, and other formats locally, with a live side-by-side view of quality and file size before and after compression. Images are not uploaded, so it suits private pictures.",
  "stick-it-up": "Stick It Up is an open-source sticker library for React and Next.js, offering more than 65 interactive stickers with 3D vinyl-style hover and peel physics, plus metal and other material styles. It adds playfulness to product pages, empty states, or easter eggs without hand-writing physics animations. Created by Samiran De, the site provides npm install instructions and the code is open source.",
  "stringers-appdb": "Lists live apps by category with estimated monthly revenue, growth trends and ratings; open one to see other apps from the same developer and similar-sized competitors. A chat assistant takes a request and suggests promising niches with angles to enter, useful for indie developers hunting for ideas.",
  "superintendent": "Superintendent is a desktop SQL workbench that runs entirely on your machine (macOS and Windows, with Linux planned). Import CSVs up to 40GB with automatic column-name and type cleanup, then join them in pure SQL with tables in Postgres, MySQL, SQLite, ClickHouse and Snowflake. The grid scrolls smoothly through millions of rows and supports in-place cell editing, and workspaces can be saved and re-run after migration. No account, data stays local, and you can connect your own Claude Code / Codex CLI or any MCP agent inside the app. Free and open source under MIT.",
  "synth-patch-hero": "Synth Patch Hero is a browser-based synthesizer teaching game by independent developer swarkentin. You play someone just kicked out of a band who takes sound-design jobs: each job gives a reference timbre, and you patch modules and turn knobs on a rack, matching by ear or with oscilloscope and spectrum views. Reach 90% similarity to get paid, then upgrade your gear. Each level teaches one synthesis concept, and all levels are open from the start. It runs entirely in the frontend, is free, needs no account, and works on desktop and mobile.",
  "text-match-cuts": "Text Match Cuts is a browser-based generator for the text match cut effect, where a highlighted word stays fixed at the center of the frame while newspaper pages flicker around it. Enter a word, choose paper style, font, color and speed, preview it, then record and download in HD, 2K or 4K. No account, no watermark, unlimited renders, and all processing happens locally, so text and video are never uploaded. Suited to quick intros, transitions and title cards.",
  "the-true-size": "The True Size lets you drag countries from the map onto other landmasses to compare their true area: place Greenland over China or France over Africa, and the distortion caused by map projection becomes obvious at a glance. Suited to geography enthusiasts and classroom demonstrations.",
  "the-useless-web": "The Useless Web has just one button: press it and you land on a random strange, funny or entirely pointless website, from old-school prank pages to oddly soothing little animations. A lucky dip for idle moments, showing another side of the internet.",
  "tinypng": "TinyPNG applies smart lossy compression to reduce image file sizes, supporting PNG, JPEG, WebP, AVIF, and JPEG XL. Drag and drop batches directly in the browser, or use the API and Photoshop / Sketch plugins. Quality is nearly indistinguishable to the eye, making it useful for speeding up website load times.",
  "trello": "Trello is Atlassian's kanban tool: lists represent stages, cards represent tasks, and dragging a card updates its status. It supports labels, due dates, attachments, automation rules and calendar or timeline views. Lightweight project management that is quick to pick up.",
  "uizze": "A UI taste library for tools like Claude Code, Codex and Cursor: hand-picked interface screenshots, font pairings and icon resources from real products, fed to AI as references. The result looks designed rather than like a generic admin page.",
  "unsplash": "Unsplash hosts high-resolution photos shared by photographers worldwide, searchable by topic, color, and size, with direct downloads. It is commonly used for covers, backgrounds, and presentation visuals. Check each image's license terms before use.",
  "verity": "Verity is an online collection of tests with a unified structure for personality, psychology, and behavior assessments. New tests are added over time, results are generated instantly, and access is free. It suits anyone who wants to understand themselves quickly.",
  "virustotal": "VirusTotal runs files, URLs, and domains through dozens of security engines and collects the results along with community comments. Scan a suspicious installer or link before opening it to get an extra layer of judgment.",
  "visualci": "VisualCI is a visual regression and snapshot testing service from the founder of DocSpring. It covers PDFs with per-page rendering and diff highlighting, browser and mobile screenshots, and JSON, text, and React component snapshots, with an MCP Server and CLI for AI coding agents. It is open source under Apache-2.0 and self-hostable; the hosted free tier includes 25,000 credits per month, open source projects get 1M credits monthly, and the Team plan is $29/month beyond that.",
  "wafflenote": "Wafflenote is a free AI notes app for Windows and Mac that listens to any meeting or call on your computer and automatically produces notes, decisions and a to-do list. No bot joins the meeting, and the other party is unaware. The site lists it as free for Windows and Mac, making it useful for remote workers and anyone in frequent meetings who needs recaps and action-item tracking.",
  "window-swap": "WindowSwap collects ten-minute clips recorded by users from their own windows around the world: a Paris street corner, a rainy Tokyo night, a seaside balcony. Open a random window or pick by city. A good way to change the scenery during a work break, or preview a destination before you go.",
  "wolfram-alpha": "Wolfram|Alpha is a computational knowledge engine rather than an ordinary search box. Enter an equation, a unit conversion, statistics or a question such as a country's population, and it returns computed results, charts and sourced knowledge entries. Students and professionals often use it to check calculations and look up data.",
  "xinsight": "X Account Insight is a data health check tool for X (Twitter) operators. Import your account data as a CSV and it calculates key operating metrics transparently, returning explainable results. All processing happens locally in the browser, with no server uploads and no account permissions required.",
  "zoom-earth": "Zoom Earth is a zoomable satellite map: live cloud imagery, tropical cyclone tracks, wildfires and dust can all be layered on, and historical imagery can be reviewed. To follow a typhoon's path or check current weather somewhere, it is more direct than an ordinary map.",
};

/* ---------------- 本地化取数函数 ---------------- */

export function toolDescription(slug: string, desc: string, locale: Locale): string {
  if (usesEnglishCopy(locale)) return toolDescEn[slug] ?? desc;
  return desc;
}

export function toolNote(slug: string, note: string | undefined, locale: Locale): string {
  if (usesEnglishCopy(locale) && note) return toolNoteEn[slug] ?? note;
  return note ?? "";
}

export function categoryDescription(slug: string, desc: string, locale: Locale): string {
  if (usesEnglishCopy(locale)) return categoryDescEn[slug] ?? desc;
  return desc;
}


/* ===== 分类名的日 / 韩 / 繁中文（2026-12-11 加五语时补） =====
   分类只有 24 个，是固定集合，逐条给名字成本可控；
   而产品描述有 188 条 × 4 字段，暂时按语言回退，不做逐条翻译。
   描述仍未翻译时：日韩取英文、繁体取简体（见 productCategoryDescriptionLocalized）。 */
export const productCatJa: Record<string, string> = {
  "ai-chat": "AI チャット・検索",
  "ai-agent": "AI エージェント",
  "ai-create": "AI 生成",
  "design-inspiration": "インスピレーション",
  "design-ui": "コンポーネント・テンプレート",
  "design-assets": "素材・アイコン",
  "design-motion": "モーション・シェーダー",
  "design-tool": "デザインツール",
  "ai-tools": "AI 効率・プロンプト",
  "create-video": "動画・画像",
  "create-audio": "音声・音楽",
  "create-practice": "練習・リファレンス",
  "dev-env": "環境・ホスティング",
  "dev-code": "コード・品質",
  "work-docs": "ドキュメント・ファイル",
  "work-write": "執筆・翻訳",
  "work-flow": "ワークフロー",
  "util-net": "ネットワーク・セキュリティ",
  "util-calc": "計算ツール",
  "util-social": "SNS ツール",
  "fun-explore": "探索・マップ",
  "fun-play": "ゲーム・インタラクティブ",
  "fun-test": "診断・テスト",
  "personal-site": "個人サイト",
  "personal-growth": "グロース",
};

export const productCatKo: Record<string, string> = {
  "ai-chat": "AI 채팅·검색",
  "ai-agent": "AI 에이전트",
  "ai-create": "AI 생성",
  "design-inspiration": "영감·갤러리",
  "design-ui": "컴포넌트·템플릿",
  "design-assets": "소재·아이콘",
  "design-motion": "모션·셰이더",
  "design-tool": "디자인 도구",
  "ai-tools": "AI 효율·프롬프트",
  "create-video": "영상·이미지",
  "create-audio": "오디오·음악",
  "create-practice": "연습·레퍼런스",
  "dev-env": "환경·호스팅",
  "dev-code": "코드·품질",
  "work-docs": "문서·파일",
  "work-write": "글쓰기·번역",
  "work-flow": "워크플로",
  "util-net": "네트워크·보안",
  "util-calc": "계산기",
  "util-social": "SNS 도구",
  "fun-explore": "탐험·지도",
  "fun-play": "게임·인터랙티브",
  "fun-test": "진단·테스트",
  "personal-site": "개인 사이트",
  "personal-growth": "그로스",
};

export const productCatTw: Record<string, string> = {
  "ai-chat": "AI 對話與搜尋",
  "ai-agent": "AI 智慧代理",
  "ai-create": "AI 生成",
  "design-inspiration": "靈感與畫廊",
  "design-ui": "元件與範本",
  "design-assets": "素材與圖示",
  "design-motion": "動效與著色器",
  "design-tool": "設計工具",
  "ai-tools": "AI 效率與提示詞",
  "create-video": "影片與影像",
  "create-audio": "音訊與音樂",
  "create-practice": "練習與參考",
  "dev-env": "環境與代管",
  "dev-code": "程式碼與品質",
  "work-docs": "文件與檔案",
  "work-write": "寫作與翻譯",
  "work-flow": "協作與個人管理",
  "util-net": "網路與安全",
  "util-calc": "計算器",
  "util-social": "社群帳號工具",
  "fun-explore": "趣味探索",
  "fun-play": "遊戲與互動",
  "fun-test": "測驗與評量",
  "personal-site": "個人首頁",
  "personal-growth": "成長與行銷",
};

export function productCategoryNameLocalized(slug: string, zhName: string, locale: Locale): string {
  if (locale === "ja") return productCatJa[slug] ?? productCatEn[slug]?.name ?? zhName;
  if (locale === "ko") return productCatKo[slug] ?? productCatEn[slug]?.name ?? zhName;
  if (locale === "zh-tw") return productCatTw[slug] ?? zhName;
  if (locale === "en") return productCatEn[slug]?.name ?? zhName;
  return zhName;
}

export function productCategoryDescriptionLocalized(slug: string, zhDesc: string, locale: Locale): string {
  if (usesEnglishCopy(locale)) return productCatEn[slug]?.description ?? zhDesc;
  return zhDesc;
}

/**
 * 中文站取产品简介。
 *
 * 第四参 zhFallback 是给「英文作者提交、原文只有英文」的产品用的：
 * 后端补过 shortDescriptionZh / descriptionZh 时用那份译文，
 * 否则中文站会直接把英文原文显示出来（2026-12-09 列表页实测 6 条）。
 * 传 undefined 时行为与以前完全一致，不影响原有调用点。
 *
 * 第五参 enFallback 是反方向：产品记录自身带的 shortDescriptionEn / descriptionEn。
 * 编辑部收录与作者投稿的条目（2026-12 起）英文文案都写在数据里而不是这张字典，
 * 不传就会被判成「没有英文」而回落中文——英文站整段中文就是这么来的。
 */
/* 存量英文投稿补中文一句话简介（优先首页前排；按 slug 覆盖，不改数据源） */
const zhShortOverrides: Record<string, string> = {
  "pancake-moji-simulator-mxho02m4": "在煎饼上画巧克力、草莓或枫糖浆图案，并保存为 PNG。",
  "word-relay-mxho1amt": "每次改一个字母，在每日单词阶梯里拼到目标单词。",
  "signal-survey-mxho1zh1": "用常见或反常答案模式回答六道趣味题，可无限练习或重玩往期。",
  "trench-signal-mxho22g7": "在七道每日趣味题中找冷门答案，也可挑战主题活动。",
  "virtue-compass-mxho25fx": "回答日常情境题，查看 14 或 28 题测评里的七项美德分数。",
  "voltreflex-mxkhwzh5": "测试 5 / 10 / 20 轮反应速度（毫秒），对比最快与平均反应。",
  "mediatourl-mxkqrfii": "在浏览器里查看图片、截图和 PDF，再生成可分享链接。",
  "email-validation-org-mxnt24q5": "发送前校验邮箱：网页检查、批量上传、REST API 与托管 MCP 服务。",
  "translator-max-mxo3lvj2": "保留原始排版的 AI 文档翻译。",
  "2tul-image-converter-mxskt1i5": "将 PNG 或 WebP 转成 JPEG，并预览透明区域会变成什么颜色。",
  "web2labs-studio-mxtg289h": "把访谈剪成带字幕短片，对比金句与完整对话后再选择分享内容。",
  "missed-call-revenue-calculator-mxvns0ka": "对比两种预约率，估算服务业多回拨未接来电可挽回的收入。",
  "nano-banana-3-online-mxwemctb": "生成和编辑 1K / 2K 图片，支持多张参考图，在线体验 Nano Banana 系列模型。",
  "gif-background-remover-mxwfn7fd": "免注册、无水印的在线 GIF 去背景工具，逐帧抠除背景并导出 GIF / WebP / APNG。",
  "happywan-model-mxwfx6v8": "HappyWan AI 视频生成器，生成 2–45 秒带原生音频的 480p / 720p / 1080p 短片。",
  "imagivid-mxwgn60s": "照片转视频 AI：把任意照片生成 5 或 10 秒带环境音的 MP4。",
  "famix-instagram-carousel-maker-mxy7xa8e": "把一张宽幅设计切成 2–10 张带编号的 Instagram 轮播图。",
  "anime-ai-studio-mxzipnp3": "在无限画布上，从想法生成 AI 动漫短剧与视频。",
  "bakeprice-mxzk78qq": "面向家庭烘焙者和小型烘焙店的免费蛋糕定价计算器。",
};

export function productShortDescription(
  slug: string,
  zh: string,
  locale: Locale,
  zhFallback?: string,
  enFallback?: string,
): string {
  /* 手写稿优先（语气统一），其次模型译稿，再其次记录自带的英文，最后才是兜底 */
  if (usesEnglishCopy(locale)) {
    return productShortEn[slug] ?? productShortEnAuto[slug] ?? (enFallback?.trim() ? enFallback : zh);
  }
  if (!/[\u4e00-\u9fff]/.test(zh)) return zhFallback || zhShortOverrides[slug] || zh;
  return zh;
}

export function productDescription(
  slug: string,
  zh: string,
  locale: Locale,
  zhFallback?: string,
  enFallback?: string,
): string {
  if (usesEnglishCopy(locale)) {
    return productDescEn[slug] ?? productDescEnAuto[slug] ?? (enFallback?.trim() ? enFallback : zh);
  }
  if (zhFallback && !/[\u4e00-\u9fff]/.test(zh)) return zhFallback;
  return zh;
}

/** 翻译辅助：从 i18n 字典取词（页面组件统一入口） */
export function t(locale: Locale, key: string, vars?: Record<string, string | number>): string {
  return translate(getDict(locale), key, vars);
}

/* ---------------- 纯逻辑错误信息本地化 ---------------- */
/* 工具纯逻辑（src/lib/tools/*.ts）返回中文错误，英文版在展示层映射为英文。 */

const errMapEn: Record<string, string> = {
  "解码失败：输入包含非法的百分号编码（如不完整的 % 转义序列）。": "Decode failed: invalid percent-encoding (e.g. an incomplete % escape).",
  "密码长度需在 4–128 之间。": "Password length must be between 4 and 128.",
  "输入为空，请输入需要解码的 Base64 内容。": "Empty input — enter Base64 to decode.",
  "无法识别的颜色格式。支持 HEX、rgb(r,g,b)、hsl(h,s%,l%) 与常见颜色名。": "Unrecognized color. Supported: HEX, rgb(r,g,b), hsl(h,s%,l%) and common color names.",
  "网址需以 http:// 或 https:// 开头。": "URL must start with http:// or https://.",
  "网站网址需以 http:// 或 https:// 开头。": "Site URL must start with http:// or https://.",
  "生成的 JSON-LD 无法通过 JSON 解析。": "Generated JSON-LD is not valid JSON.",
  "无法序列化 JSON-LD（可能存在循环引用）。": "Could not serialize JSON-LD (possible circular reference).",
  "解析结果早于 Unix 纪元（1970-01-01），无法表示为时间戳。": "The date is before the Unix epoch (1970-01-01) and cannot be a timestamp.",
  "网站网址不是有效的 URL（需包含协议，如 https://example.com）。": "Site URL is not valid (needs a protocol, e.g. https://example.com).",
  "目标网址不是有效的 URL（需包含协议，例如 https://example.com/page）。": "Target URL is not valid (needs a protocol, e.g. https://example.com/page).",
  "网址不是有效的 URL。": "URL is not valid.",
  "宽度数值过大。": "Width is too large.",
  "尺寸必须为正数。": "Dimensions must be positive numbers.",
  "输入不是有效数字。": "Input is not a valid number.",
  "无法解析为有效日期。": "Could not parse as a valid date.",
  "至少选择一种字符类型。": "Select at least one character type.",
  "网站名称与网址为必填项。": "Site name and URL are required.",
  "请至少输入宽度、高度或比例中的一项。": "Enter at least one of width, height or ratio.",
  "已知条件不足：比例必须与宽度或高度中的至少一项同时给出。": "Not enough input: ratio must be paired with width or height.",
  "非法输入：Base64 只包含字母、数字、+、/ 与末尾的 = 填充符。": "Invalid input: Base64 only contains letters, digits, +, / and trailing = padding.",
  "HEX 需为 3、4、6 或 8 位十六进制（如 #E87028）。": "HEX must be 3, 4, 6 or 8 hex digits (e.g. #E87028).",
  "HSL 范围：H 0–360，S/L 0–100。": "HSL range: H 0–360, S/L 0–100.",
  "HSL 格式：hsl(24, 79%, 53%)。": "HSL format: hsl(24, 79%, 53%).",
  "RGB 数值需在 0–255 之间。": "RGB values must be 0–255.",
  "RGB 格式：rgb(232, 112, 40)，数值 0–255。": "RGB format: rgb(232, 112, 40), values 0–255.",
  "Source、Medium、Campaign 为必填项。": "Source, Medium and Campaign are required.",
  "请输入目标网址。": "Enter the target URL.",
  "无法解析日期。支持格式：YYYY-MM-DD HH:mm:ss、YYYY-MM-DD、ISO 8601（如 2026-10-16T12:00:00Z）。": "Could not parse the date. Supported: YYYY-MM-DD HH:mm:ss, YYYY-MM-DD, ISO 8601 (e.g. 2026-10-16T12:00:00Z).",
  "请输入时间戳。": "Enter a timestamp.",
  "名称不能为空。": "Name cannot be empty.",
  "网址不能为空。": "URL cannot be empty.",
};

/** 展示层本地化纯逻辑错误文案（zh 原样返回，en 查映射，未知则原样） */
export function localizeError(locale: Locale, message: string): string {
  if (locale === "zh") return message;
  return errMapEn[message] ?? message;
}
