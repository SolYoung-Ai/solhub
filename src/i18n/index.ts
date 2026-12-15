/**
 * SolHub 全局 i18n 字典（zh / en）。
 * 所有页面与组件文案统一从这里取词，保证「全局翻译、无遗漏」。
 * 命名规范：命名空间.键名（nav.*、footer.*、common.*、search.*、home.*、launches.*、tools.*、
 * submit.*、about.*、privacy.*、page404.*、product.*、toolui.*、以及 tools.<slug>.*）。
 */

export type Locale = "zh" | "zh-tw" | "en" | "ja" | "ko";

export interface Dict {
  [key: string]: string;
}

/**
 * 语言元数据：一处定义「这个语言的所有外部表现」。
 * ================================================
 *
 * 以前这些值散在五个地方各写一遍（p() 判断 en、stripBase 判断 en、
 * BaseLayout 的 htmlLang / ogLocale / hreflang 各一个三元），加第三种语言时
 * 漏掉任何一处都会出现「页面是日文但 <html lang="zh-CN">」这种脏数据。
 * 现在统一从这里取，加语言只改这张表。
 */
export interface LocaleMeta {
  /** 语言码，也是 URL 前缀（zh 为默认语言，无前缀） */
  code: Locale;
  /** URL 前缀，默认语言为空串 */
  prefix: string;
  /** 语言自称，切换菜单里显示（用户认得自己的文字） */
  native: string;
  /** 英文名，给 aria-label 与 hreflang 调试用 */
  english: string;
  /** <html lang=""> */
  htmlLang: string;
  /** og:locale */
  ogLocale: string;
  /** hreflang 取值 */
  hreflang: string;
  /** 搜索引擎与用户认知里的常见写法，用于切换菜单副标题 */
  short: string;
}

/** 顺序即切换菜单里的顺序：中文 → 繁体 → English → 日本語 → 한국어 */
export const LOCALES: LocaleMeta[] = [
  { code: "zh", prefix: "", native: "简体中文", english: "Chinese (Simplified)", htmlLang: "zh-CN", ogLocale: "zh_CN", hreflang: "zh-CN", short: "简中" },
  { code: "zh-tw", prefix: "zh-tw", native: "繁體中文", english: "Chinese (Traditional)", htmlLang: "zh-Hant", ogLocale: "zh_TW", hreflang: "zh-Hant", short: "繁中" },
  { code: "en", prefix: "en", native: "English", english: "English", htmlLang: "en", ogLocale: "en_US", hreflang: "en", short: "EN" },
  { code: "ja", prefix: "ja", native: "日本語", english: "Japanese", htmlLang: "ja", ogLocale: "ja_JP", hreflang: "ja", short: "日本語" },
  { code: "ko", prefix: "ko", native: "한국어", english: "Korean", htmlLang: "ko", ogLocale: "ko_KR", hreflang: "ko", short: "한국어" },
];

export const LOCALE_CODES: Locale[] = LOCALES.map((l) => l.code);

export function localeMeta(locale: Locale): LocaleMeta {
  return LOCALES.find((l) => l.code === locale) || LOCALES[0];
}

/** 是否是需要 URL 前缀的非默认语言 */
export function hasPrefix(locale: Locale): boolean {
  return localeMeta(locale).prefix !== "";
}

/**
 * 页面正文该用英文写的那段文案吗？
 * ============================
 *
 * 站内大量页面与组件写的是 `en ? "English" : "中文"` 的两分支。加入日 / 韩后，
 * 这些地方没有第三种分支 —— 如果直接按 `locale === "en"` 判断，日韩用户会看到
 * **中文正文配日文导航**，混排比全英文更糟。
 *
 * 所以这里先做一个明确、可逐步拆除的过渡层：
 *   - en / ja / ko → 用英文文案（日韩整页英文，至少统一）；
 *   - zh / zh-tw  → 用中文文案（繁体用户看简体，比看英文省力）。
 *
 * 随着页面逐条改写成 `tr(locale, 中, 英, 日, 韩, 繁)`，这里的判断会被替换掉。
 * **不要**把它当成「最终语言判断」到处新增使用。
 */
export function usesEnglishCopy(locale: Locale): boolean {
  return locale === "en" || locale === "ja" || locale === "ko";
}

export const zh: Dict = {
  // 通用
  "common.open": "打开",
  "common.copy": "复制",
  "common.copied": "已复制",
  "common.copyFailed": "复制失败，请手动选择复制",
  "common.download": "下载",
  "common.clear": "清空",
  "common.reset": "重置",
  "common.close": "关闭",
  "common.optional": "可选",
  "common.required": "必填",
  "common.free": "免费",
  "common.local": "本地运行",
  "common.community": "社区提交",
  "common.visit": "访问",
  "common.processing": "处理中…",
  "common.invalidInput": "输入无效，请检查后重试。",
  "common.comingSoon": "敬请期待",
  "common.demo": "演示",
  "common.by": "by",

  // 导航
  "nav.discover": "发现",
  "nav.launches": "产品",
  "nav.events": "活动",
  "nav.world": "世界",
  "nav.developers": "开发者",
  "nav.analyze": "助理",
  "nav.mcp": "MCP",
  "nav.sponsors": "赞助商",
  "nav.tools": "工具",
  "nav.about": "关于",
  "nav.mySubmissions": "我",
  "nav.account": "账号信息",
  "nav.login": "登录",
  "nav.search": "搜索网站、在线工具与关键词",
  "nav.searchPlaceholder": "搜索网站、工具或关键词…",
  "nav.submit": "提交产品",
  "nav.menuOpen": "打开菜单",
  "nav.menuClose": "关闭菜单",
  "nav.mobileNav": "移动端导航",
  "nav.mainNav": "主导航",
  "nav.homeAria": "SolHub 首页",

  // 搜索
  "search.aria": "全局搜索",
  "search.placeholder": "搜索网站、工具或关键词…",
  "search.clear": "清除搜索",
  "search.hint": "输入关键词，模糊搜索产品、标签与简介。",
  "search.hintTips": "提示：试试 “json”“二维码”“压缩”“文档” 或 “camsim”",
  "search.emptyTitle": "没有找到与「{q}」相关的内容。",
  "search.emptyHint": "可以换个关键词，或者去提交一个网站 / 工具。",
  "search.tools": "工具",
  "search.products": "产品",
  "search.shortcut": "↑↓ 选择 · Enter 打开 · Esc 关闭",
  "search.localNote": "所有数据在本地匹配，不发送搜索内容",

  // 首页
  "home.eyebrow": "SolHub · 发现 · 构建 · 分享",
  "home.title1": "值得被发现的产品，",
  "home.title2": "值得被使用的工具。",
  "home.subtitle1": "探索独立开发者正在创造的产品，使用简单、实用、免费的在线工具，",
  "home.subtitle2": "让每一个好想法更快落地。",
  "home.exploreProducts": "探索产品",
  "home.exploreTools": "探索工具",
  "home.weekEyebrow": "本周 · 亚太精选",
  "home.weekTitle": "本周精选产品",
  "home.weekDesc": "近期值得关注的产品。排序为核验优先 · 按点击量排名，完整规则见产品页。",
  "home.weekMore": "查看全部产品",
  "home.toolsEyebrow": "免费工具 · 本地运行",
  "home.toolsTitle": "热门在线工具",
  "home.toolsDesc": "全部工具免费、无需登录，数据处理在浏览器本地完成。",
  "home.toolsMore": "查看全部工具",
  "home.catsEyebrow": "分类",
  "home.catsTitle": "按用途找工具",
  "home.catsDesc": "分类数量根据工具注册表实时计算。",
  "home.catsCount": "{n} 个工具",
  "home.newEyebrow": "最近收录",
  "home.newTitle": "新收录的产品",
  "home.newDesc": "最近加入 SolHub 的产品，均为真实可访问的站点。",
  "home.newMore": "浏览全部",
  "home.communityTitle": "社区最新提交",
  "home.ctaTitle": "自己做了一款网站、软件或 AI 工具？",
  "home.ctaDesc": "把它提交到 SolHub，让更多独立开发者与使用者发现它。提交即自动公开到社区列表；也可以上传自包含 HTML，让工具直接在本站沙箱内运行。",
  "home.ctaButton": "提交产品",

  // 产品页
  "launches.eyebrow": "产品",
  "launches.title": "产品",
  "launches.desc": "发现独立开发者正在创造的产品。所有排名都有清晰的规则，核验状态以 SolHub 实际核验为准；社区提交自动公开但未经人工核验，会单独标注。",
  "launches.communityTitle": "社区提交的产品",
  "launches.communityNote": "由开发者直接提交，自动公开 · 未经人工核验，请自行判断",
  "launches.submitHint": "展示最近 {n} 条社区提交。想要上榜？去 {link}。",
  "launches.submitLink": "提交你的产品 / 工具",
  "launches.loading": "正在加载社区提交…",

  // 工具列表页
  "tools.eyebrow": "工具",
  "tools.title": "免费在线工具箱",
  "tools.desc": "简单、实用、免费。所有工具都直接可用，无需登录；你的输入只在浏览器本地处理，不会上传到任何服务器。",
  "tools.all": "全部",
  "tools.communityTitle": "社区工具",
  "tools.openTool": "打开工具",
  "tools.externalTool": "工具",
  "tools.hostedTool": "托管工具",
  "tools.noLink": "暂无链接",

  // 提交页
  "submit.eyebrow": "发布",
  "submit.title": "提交网站 / 在线工具",
  "submit.desc": "开发了网站或在线工具？欢迎提交到 SolHub。网站链接可访问即自动收录；自包含 HTML 工具可直接上传，在本站沙箱内运行。",
  "submit.noteTitle": "提交后会发生什么",
  "submit.noteNoReview": "提交内容会出现在 SolHub 社区列表（标注「社区提交」），不会伪造 Verified 核验状态；精选位仍由人工核验后收录。",
  "submit.typeProduct": "提交产品",
  "submit.typeProductDesc": "网站、SaaS、AI 工具等",
  "submit.typeToolHosted": "托管工具",
  "submit.typeToolHostedDesc": "上传 HTML，本站沙箱内运行",
  "submit.name": "产品名称",
  "submit.nameTool": "工具名称",
  "submit.namePlaceholder": "例如：SolHub",
  "submit.nameToolPlaceholder": "例如：Markdown 编辑器",
  "submit.url": "产品官网 URL",
  "submit.urlTool": "工具访问 URL",
  "submit.urlHosted": "工具主页 URL",
  "submit.urlPlaceholder": "https://example.com",
  "submit.urlOptional": "可选",
  "submit.file": "工具 HTML 文件",
  "submit.fileHint": "≤ 1MB，仅 HTML",
  "submit.fileChoose": "选择文件",
  "submit.fileNone": "未选择文件",
  "submit.fileNote": "托管工具在沙箱 iframe 中运行：脚本受限、无法访问主站数据或存储。请只上传自包含的 HTML 工具（样式与逻辑写在同一个文件里，无需外部资源）。",
  "submit.shortDesc": "一句话介绍",
  "submit.shortDescPlaceholder": "用一句话说明它解决什么问题。",
  "submit.detailDesc": "详细描述",
  "submit.detailDescPlaceholder": "详细介绍：它是什么、为谁解决什么问题、有什么特点。",
  "submit.category": "分类",
  "submit.tags": "标签",
  "submit.tagsHint": "用逗号分隔，最多 8 个",
  "submit.tagsPlaceholder": "video, ai, free",
  "submit.icon": "图标 URL",
  "submit.developer": "开发者 / 团队名称",
  "submit.developerPlaceholder": "你的名字或团队名",
  "submit.contact": "联系方式",
  "submit.contactHint": "可选",
  "submit.contactPlaceholder": "邮箱 / 微信 / X 账号",
  "submit.preview": "预览提交内容",
  "submit.submitProduct": "提交产品",
  "submit.submitTool": "提交工具",
  "submit.submitHosted": "上传并公开工具",
  "submit.submitting": "提交中…",
  "submit.previewTitle": "提交预览",
  "submit.successTitle": "提交已处理",
  "submit.successHosted": "托管工具已部署，访问者可在本站沙箱内直接使用。",
  "submit.successNormal": "访问者现在就能看到它。",
  "submit.viewCommunity": "查看社区产品",
  "submit.githubSubmit": "在 GitHub 上完成提交",
  "submit.exportJson": "导出 JSON",
  "submit.copyJson": "复制 JSON",
  "submit.draftNote": "草稿只保存在当前浏览器，不会出现在 SolHub 公共页面。请务必导出 JSON 备份。",
  "submit.errorName": "请输入名称。",
  "submit.errorNameLong": "名称请控制在 80 字以内。",
  "submit.errorUrl": "请输入产品官网 URL。",
  "submit.errorUrlTool": "请输入工具访问 URL。",
  "submit.errorUrlFormat": "URL 需以 http:// 或 https:// 开头。",
  "submit.errorShortDesc": "请输入一句话介绍。",
  "submit.errorShortDescLong": "一句话介绍请控制在 200 字以内。",
  "submit.errorDesc": "请输入详细描述。",
  "submit.errorDescLong": "详细描述请控制在 2000 字以内。",
  "submit.errorTags": "至少填写一个标签（用逗号分隔）。",
  "submit.errorTagsMax": "标签最多 8 个。",
  "submit.errorIcon": "图标 URL 需以 http:// 或 https:// 开头。",
  "submit.errorDeveloper": "请输入开发者或团队名称。",
  "submit.errorDeveloperLong": "开发者名称请控制在 80 字以内。",
  "submit.errorFile": "请选择要托管的 HTML 文件。",
  "submit.errorFileSize": "HTML 文件不能超过 1MB。",
  "submit.errorFileType": "仅支持 HTML 文件（自包含工具页面）。",
  "submit.errorUpload": "上传托管工具失败。",
  "submit.processTitle": "提交流程",
  "submit.process1": "填写信息并预览",
  "submit.process2": "选择类型：产品 / 工具外链 / 托管工具",
  "submit.process3": "提交即自动公开到社区列表",
  "submit.process4": "精选位由 SolHub 人工核验后收录",
  "submit.verifyTitle": "核验与安全",
  "submit.verifyDesc": "社区提交自动公开但不会伪造 Verified 状态；Verified 仅授予实际核验通过的产品。托管工具在沙箱 iframe 中运行：脚本受限、无法访问主站数据；上传仅限 1MB 以内的自包含 HTML 文件。",
  "submit.localDraft": "本地草稿",

  // 关于页
  "about.eyebrow": "关于",
  "about.title": "关于 SolHub",
  "about.subtitle": "发现 · 构建 · 分享 —— 一个来自中国、聚焦中国与亚太地区的产品发现平台与在线工具箱。",
  "about.whyTitle": "我们为什么做 SolHub",
  "about.why1": "独立开发者在产品发布后，常常缺少一个可信、克制的曝光渠道：大平台信息过载、排序规则不透明、工具站充斥着「只有卡片没有功能」的摆设。SolHub 想提供一个不一样的选择——排序规则透明可解释，核验状态真实，工具全部能实际使用。",
  "about.principlesTitle": "核心原则",
  "about.p1": "先把真实可用的功能做好，不追求空洞的功能数量。",
  "about.p2": "所有排名、核验状态和数据来源必须清晰，不使用虚构的访问量、用户数或投票数装饰页面。",
  "about.p3": "工具尽量在浏览器本地运行，不上传你的输入、图片或敏感数据。",
  "about.p4": "社区提交自动公开但绝不伪造核验：提交即公开到社区列表，但 Verified 状态只授予人工实际核验通过的产品。",
  "about.communityTitle": "社区提交",
  "about.verificationTitle": "核验机制",
  "about.verification1": "SolHub 使用三种核验状态：Verified（已通过实际核验）、Pending（等待核验）、Unverified（尚未核验）。",
  "about.v1": "当前核验方式为人工核验：编辑实际访问产品官网，核对名称、描述与站点可访问性，并记录核验时间。",
  "about.v2": "不允许仅凭用户填写的信息、图片上传或点击按钮自动显示 Verified。",
  "about.v3": "自动核验（Meta Tag、文件验证、DNS TXT）已预留接口说明，但功能尚未启用。",
  "about.rankingTitle": "产品排序规则",
  "about.roadmapTitle": "路线图与已知限制",
  "about.roadmap1": "以下能力需要外部服务或后端支持，当前尚未接入：",
  "about.r1": "自动域名核验：Meta Tag / DNS TXT 核验需要后端验证服务，当前为人工核验。",
  "about.r2": "全局投票 / 收藏 / 评论 / 账号系统：需要真实用户体系；本地收藏目前保存在当前浏览器。",
  "about.teamTitle": "关于我们",
  "about.team1": "SolHub 由 SolYoung（独立开发者宋杨）在中国构建与维护，与 SolYoung Studio 属于同一品牌体系。我们相信：真正有价值的产品和工具，值得被发现。",
  "about.submitCta": "提交你的产品",
  "about.verified": "已核验",
  "about.pending": "待核验",
  "about.unverified": "未核验",
  "about.verifiedText": "SolHub 编辑已实际访问该产品官网，核对产品名称、描述与站点可用性后标记为 Verified。核验不代表产品功能质量的保证，仅代表核验时点上的真实性与可访问性。",
  "about.pendingText": "该产品已进入 SolHub 核验队列，等待编辑实际核验。核验完成前不会显示 Verified 状态。",
  "about.unverifiedText": "该产品尚未通过 SolHub 核验。未核验不代表产品有问题，只是我们还没有实际确认过它的官网与描述。",

  // 页脚
  "footer.tagline": "发现好产品，使用好工具，让独立创作更高效。",
  "footer.products": "产品",
  "footer.discover": "发现",
  "footer.launches": "产品",
  "footer.tools": "免费在线工具箱",
  "footer.about": "关于 SolHub",
  "footer.privacy": "隐私说明",
  "footer.github": "GitHub 项目",
  "footer.copyright": "© {year} SolHub · 由 SolYoung 在中国构建",

  // 404
  "404.title": "页面不存在",
  "404.desc": "你访问的页面不存在或已被移动。",
  "404.backHome": "返回首页",

  // 产品详情
  "product.verification": "核验状态",
  "product.verifiedAt": "核验时间",
  "product.verificationMethod": "核验方式",
  "product.category": "分类",
  "product.tags": "标签",
  "product.developer": "开发者",
  "product.publishedAt": "收录时间",
  "product.batch": "发布批次",
  "product.visitSite": "访问官网",
  "product.related": "相关产品与工具",
  "product.relatedNone": "暂无相关条目",
  "product.submitCta": "想加入产品列表？提交你的产品，通过核验后将获得 Verified 状态。当前核验为人工核验，自动核验（Meta Tag / DNS TXT）功能尚未启用。",
  "product.back": "返回产品",

  // 工具详情页通用
  "toolui.freeNote": "免费使用 · 浏览器本地运行",
  "toolui.howTitle": "使用方法",
  "toolui.limitsTitle": "功能限制与隐私",
  "toolui.faqTitle": "常见问题",
  "toolui.relatedTitle": "相关工具",
  "toolui.backAll": "返回工具箱",
  "toolui.breadcrumbHome": "首页",
  "toolui.breadcrumbTools": "工具",
  "toolui.copyOutput": "复制结果",
  "toolui.downloadOutput": "下载文件",
  "toolui.clearInput": "清空输入",
  "toolui.resetAll": "重置",
  "toolui.emptyHint": "请在左侧输入内容，结果会显示在这里。",
  "toolui.privacyLocal": "本工具在浏览器本地运行，输入内容不会上传到任何服务器。",
};

export const en: Dict = {
  // Common
  "common.open": "Open",
  "common.copy": "Copy",
  "common.copied": "Copied",
  "common.copyFailed": "Copy failed — select and copy manually",
  "common.download": "Download",
  "common.clear": "Clear",
  "common.reset": "Reset",
  "common.close": "Close",
  "common.optional": "Optional",
  "common.required": "Required",
  "common.free": "Free",
  "common.local": "Runs locally",
  "common.community": "Community",
  "common.visit": "Visit",
  "common.processing": "Processing…",
  "common.invalidInput": "Invalid input. Please check and retry.",
  "common.comingSoon": "Coming soon",
  "common.demo": "Demo",
  "common.by": "by",

  // Nav
  "nav.discover": "Discover",
  "nav.launches": "Products",
  "nav.events": "Events",
  "nav.world": "World",
  "nav.developers": "Developers",
  "nav.analyze": "Assistant",
  "nav.mcp": "MCP",
  "nav.sponsors": "Sponsors",
  "nav.tools": "Tools",
  "nav.about": "About",
  "nav.mySubmissions": "Me",
  "nav.account": "Account",
  "nav.login": "Log in",
  "nav.search": "Search websites, tools & keywords",
  "nav.searchPlaceholder": "Search websites, tools or keywords…",
  "nav.submit": "Submit a Product",
  "nav.menuOpen": "Open menu",
  "nav.menuClose": "Close menu",
  "nav.mobileNav": "Mobile navigation",
  "nav.mainNav": "Main navigation",
  "nav.homeAria": "SolHub home",

  // Search
  "search.aria": "Global search",
  "search.placeholder": "Search websites, tools or keywords…",
  "search.clear": "Clear search",
  "search.hint": "Search products, tags and descriptions.",
  "search.hintTips": "Try “json”, “qr”, “compress”, “pdf” or “camsim”",
  "search.emptyTitle": "No results for “{q}”.",
  "search.emptyHint": "Try another keyword, or submit a website / tool.",
  "search.tools": "Tools",
  "search.products": "Products",
  "search.shortcut": "↑↓ navigate · Enter open · Esc close",
  "search.localNote": "Matching happens locally — your search never leaves the browser",

  // Home
  "home.eyebrow": "SolHub · Discover · Build · Share",
  "home.title1": "Products worth discovering,",
  "home.title2": "tools worth using.",
  "home.subtitle1": "Explore what independent developers are building, and use simple, practical, free online tools",
  "home.subtitle2": "to bring every good idea to life faster.",
  "home.exploreProducts": "Explore Products",
  "home.exploreTools": "Explore Tools",
  "home.weekEyebrow": "This Week · Asia-Pacific Picks",
  "home.weekTitle": "This Week's Products",
  "home.weekDesc": "Products worth watching. Ordered by verification first, then real clicks; full rules on the Products page.",
  "home.weekMore": "View all products",
  "home.toolsEyebrow": "Free Tools · In-browser",
  "home.toolsTitle": "Popular Online Tools",
  "home.toolsDesc": "All tools are free, no login required; data is processed locally in your browser.",
  "home.toolsMore": "View all tools",
  "home.catsEyebrow": "Categories",
  "home.catsTitle": "Find tools by purpose",
  "home.catsDesc": "Counts update live as tools are added.",
  "home.catsCount": "{n} tools",
  "home.newEyebrow": "Recently Added",
  "home.newTitle": "Recently Added Products",
  "home.newDesc": "Products recently added to SolHub — all real, reachable sites.",
  "home.newMore": "Browse all",
  "home.communityTitle": "Latest Community Submissions",
  "home.ctaTitle": "Built a website, app or AI tool?",
  "home.ctaDesc": "Submit it to SolHub so more developers and users can discover it. Submissions go public instantly; or upload a self-contained HTML tool to run right here in a sandbox.",
  "home.ctaButton": "Submit a Product",

  // Launches
  "launches.eyebrow": "Products",
  "launches.title": "Products",
  "launches.desc": "Discover what independent developers are building. Every ranking has clear rules; verification status reflects SolHub's actual review. Community submissions go public instantly but are not human-reviewed.",
  "launches.communityTitle": "Community Products",
  "launches.communityNote": "Submitted by developers, auto-published · not human-reviewed, judge for yourself",
  "launches.submitHint": "Showing the latest {n} community submissions. Want to be listed? {link}.",
  "launches.submitLink": "Submit your product / tool",
  "launches.loading": "Loading community submissions…",

  // Tools list
  "tools.eyebrow": "Tools",
  "tools.title": "Free Online Toolbox",
  "tools.desc": "Simple, practical, free. Every tool works immediately, no login needed; your input is processed locally in the browser and never uploaded.",
  "tools.all": "All",
  "tools.communityTitle": "Community Tools",
  "tools.openTool": "Open tool",
  "tools.externalTool": "Tool",
  "tools.hostedTool": "Hosted tool",
  "tools.noLink": "No link",

  // Submit
  "submit.eyebrow": "Launch",
  "submit.title": "Submit a Website or Online Tool",
  "submit.desc": "Built a website or an online tool? Submit it to SolHub. Website links go live once they open; self-contained HTML tools can be uploaded and run in our sandbox.",
  "submit.noteTitle": "What happens after submitting",
  "submit.noteNoReview": "Submissions appear in the community feed (marked “Community”), never faked as Verified; curated rankings stay human-verified.",
  "submit.typeProduct": "Submit product",
  "submit.typeProductDesc": "Website, SaaS, AI tool, etc.",
  "submit.typeToolHosted": "Hosted Tool",
  "submit.typeToolHostedDesc": "Upload HTML, run in sandbox here",
  "submit.name": "Product name",
  "submit.nameTool": "Tool name",
  "submit.namePlaceholder": "e.g. SolHub",
  "submit.nameToolPlaceholder": "e.g. Markdown editor",
  "submit.url": "Product website URL",
  "submit.urlTool": "Tool URL",
  "submit.urlHosted": "Tool homepage URL",
  "submit.urlPlaceholder": "https://example.com",
  "submit.urlOptional": "Optional",
  "submit.file": "Tool HTML file",
  "submit.fileHint": "≤ 1MB, HTML only",
  "submit.fileChoose": "Choose file",
  "submit.fileNone": "No file selected",
  "submit.fileNote": "Hosted tools run in a sandboxed iframe: scripts are restricted and cannot access SolHub data or storage. Upload a self-contained HTML tool only (styles and logic in one file, no external resources).",
  "submit.shortDesc": "One-line description",
  "submit.shortDescPlaceholder": "What problem does it solve, in one line?",
  "submit.detailDesc": "Detailed description",
  "submit.detailDescPlaceholder": "Describe it: what it is, who it's for, and what makes it special.",
  "submit.category": "Category",
  "submit.tags": "Tags",
  "submit.tagsHint": "Comma-separated, max 8",
  "submit.tagsPlaceholder": "video, ai, free",
  "submit.icon": "Icon URL",
  "submit.developer": "Developer / Team",
  "submit.developerPlaceholder": "Your name or team name",
  "submit.contact": "Contact",
  "submit.contactHint": "Optional",
  "submit.contactPlaceholder": "Email / WeChat / X handle",
  "submit.preview": "Preview submission",
  "submit.submitProduct": "Submit product",
  "submit.submitTool": "Submit tool",
  "submit.submitHosted": "Upload & publish tool",
  "submit.submitting": "Submitting…",
  "submit.previewTitle": "Submission preview",
  "submit.successTitle": "Submission processed",
  "submit.successHosted": "Your hosted tool is deployed and visitors can use it in the sandbox right here.",
  "submit.successNormal": "Visitors can see it now.",
  "submit.viewCommunity": "View community products",
  "submit.githubSubmit": "Complete on GitHub",
  "submit.exportJson": "Export JSON",
  "submit.copyJson": "Copy JSON",
  "submit.draftNote": "The draft stays only in this browser and never appears on SolHub's public pages. Export the JSON to keep a backup.",
  "submit.errorName": "Please enter a name.",
  "submit.errorNameLong": "Name must be 80 characters or fewer.",
  "submit.errorUrl": "Please enter the product website URL.",
  "submit.errorUrlTool": "Please enter the tool URL.",
  "submit.errorUrlFormat": "URL must start with http:// or https://.",
  "submit.errorShortDesc": "Please enter a one-line description.",
  "submit.errorShortDescLong": "Keep it to 200 characters or fewer.",
  "submit.errorDesc": "Please enter a detailed description.",
  "submit.errorDescLong": "Keep it to 2000 characters or fewer.",
  "submit.errorTags": "Add at least one tag (comma-separated).",
  "submit.errorTagsMax": "At most 8 tags.",
  "submit.errorIcon": "Icon URL must start with http:// or https://.",
  "submit.errorDeveloper": "Please enter the developer or team name.",
  "submit.errorDeveloperLong": "Developer name must be 80 characters or fewer.",
  "submit.errorFile": "Please choose the HTML file to host.",
  "submit.errorFileSize": "HTML file must not exceed 1MB.",
  "submit.errorFileType": "Only HTML files are supported (self-contained tool page).",
  "submit.errorUpload": "Uploading the hosted tool failed.",
  "submit.processTitle": "How submitting works",
  "submit.process1": "Fill in details and preview",
  "submit.process2": "Pick a type: Product / Tool (external) / Hosted tool",
  "submit.process3": "Published to the community feed instantly",
  "submit.process4": "Featured picks still go through human review",
  "submit.verifyTitle": "Verification and safety",
  "submit.verifyDesc": "Community submissions are auto-published but never faked as Verified; Verified is granted only after actual review. Hosted tools run in a sandboxed iframe: scripts restricted, no access to main-site data; uploads limited to 1MB self-contained HTML.",
  "submit.localDraft": "Local draft",

  // About
  "about.eyebrow": "About",
  "about.title": "About SolHub",
  "about.subtitle": "Discover. Build. Share. — a product-discovery platform and online toolbox built in China, focused on China and Asia-Pacific.",
  "about.whyTitle": "Why we built SolHub",
  "about.why1": "After shipping, indie developers often lack a trustworthy, restrained channel for exposure: big platforms are noisy, rankings are opaque, and tool directories are full of cards without actual functionality. SolHub is a different option — transparent ranking rules, honest verification, and tools that actually work.",
  "about.principlesTitle": "Core principles",
  "about.p1": "Build real, working features first — never empty feature counts.",
  "about.p2": "Every ranking, verification state and data source must be clear — no fabricated traffic, users or votes to decorate pages.",
  "about.p3": "Tools run locally in the browser whenever possible — your input, images and sensitive data are never uploaded.",
  "about.p4": "Community submissions go public instantly but are never faked as verified — Verified is granted only after actual human review.",
  "about.communityTitle": "Community submissions",
  "about.verificationTitle": "Verification",
  "about.verification1": "SolHub uses three verification states: Verified (actually reviewed), Pending (awaiting review), Unverified (not reviewed).",
  "about.v1": "Current method is manual review: an editor actually visits the site, checks the name, description and reachability, and records the timestamp.",
  "about.v2": "Verified is never granted automatically from form input, image uploads or button clicks.",
  "about.v3": "Automated verification (Meta Tag, file check, DNS TXT) is reserved but not enabled yet.",
  "about.rankingTitle": "Ranking rules",
  "about.roadmapTitle": "Roadmap & known limits",
  "about.roadmap1": "The following need external services or backend support and are not yet wired up:",
  "about.r1": "Automated domain verification: Meta Tag / DNS TXT needs a backend verification service; currently manual.",
  "about.r2": "Global voting / favorites / comments / accounts: needs a real user system; local favorites currently stay in this browser.",
  "about.teamTitle": "About us",
  "about.team1": "SolHub is built and maintained in China by SolYoung (independent developer Song Yang), part of the same brand family as SolYoung Studio. We believe: genuinely valuable products and tools deserve to be discovered.",
  "about.submitCta": "Submit your product",
  "about.verified": "Verified",
  "about.pending": "Pending",
  "about.unverified": "Unverified",
  "about.verifiedText": "A SolHub editor actually visited the product site, verified the name, description and reachability, then marked it Verified. Verification attests to authenticity and reachability at a point in time, not to feature quality.",
  "about.pendingText": "This product is in SolHub's review queue, awaiting actual verification. It won't show Verified until then.",
  "about.unverifiedText": "This product has not passed SolHub verification. Unverified doesn't mean something is wrong — we simply haven't confirmed its site and description yet.",

  // Footer
  "footer.tagline": "Discover great products, use useful tools, and build faster as an indie maker.",
  "footer.products": "Products",
  "footer.discover": "Discover",
  "footer.launches": "Product gallery",
  "footer.tools": "Free online toolbox",
  "footer.about": "About SolHub",
  "footer.privacy": "Privacy",
  "footer.github": "GitHub project",
  "footer.copyright": "© {year} SolHub · Built in China by SolYoung",

  // 404
  "404.title": "Page not found",
  "404.desc": "The page you're looking for doesn't exist or has moved.",
  "404.backHome": "Back to home",

  // Product detail
  "product.verification": "Verification",
  "product.verifiedAt": "Verified at",
  "product.verificationMethod": "Method",
  "product.category": "Category",
  "product.tags": "Tags",
  "product.developer": "Developer",
  "product.publishedAt": "Listed",
  "product.batch": "Batch",
  "product.visitSite": "Visit website",
  "product.related": "Related products & tools",
  "product.relatedNone": "No related products yet",
  "product.submitCta": "Want to be listed? Submit your product; it earns Verified after passing actual review. Review is currently manual; automated checks (Meta Tag / DNS TXT) are not enabled yet.",
  "product.back": "Back to launches",

  // Tool detail common
  "toolui.freeNote": "Free · runs locally in your browser",
  "toolui.howTitle": "How to use",
  "toolui.limitsTitle": "Limits & privacy",
  "toolui.faqTitle": "FAQ",
  "toolui.relatedTitle": "Related tools",
  "toolui.backAll": "Back to toolbox",
  "toolui.breadcrumbHome": "Home",
  "toolui.breadcrumbTools": "Tools",
  "toolui.copyOutput": "Copy result",
  "toolui.downloadOutput": "Download",
  "toolui.clearInput": "Clear input",
  "toolui.resetAll": "Reset",
  "toolui.emptyHint": "Type something on the left; the result appears here.",
  "toolui.privacyLocal": "This tool runs locally in your browser — input never leaves your device.",
};

/** 取词函数：dictionary[`${ns}.${key}`]，支持 {var} 插值。 */
import { toolsZh, toolsEn } from "./tools";
import { ja } from "./dicts/ja";
import { ko } from "./dicts/ko";
import { zhTw } from "./dicts/zh-tw";

/**
 * 取某个语言的完整字典（含工具的说明文案）。
 *
 * 关键设计：**逐层回退**，不是「有就用没有就算」。
 *   - ja / ko：本体字典 → 英文 → 中文兜底链中的英文（工具文案目前只有中英，日韩用户看英文
 *     也好过看原始 key 或中文）；
 *   - zh-tw：繁体 → 简体 → 英文（繁体读者看简体比看英文省力，所以简体在英文前面）；
 *   - zh / en：各自字典。
 *
 * 这样即便某条文案漏翻，页面也是「另一种语言」，不会出现 `submit.errorName` 这种裸键。
 */
export function getDict(locale: Locale): Dict {
  if (locale === "zh-tw") return { ...en, ...toolsEn, ...zh, ...toolsZh, ...zhTw };
  if (locale === "ja") return { ...en, ...toolsEn, ...ja };
  if (locale === "ko") return { ...en, ...toolsEn, ...ko };
  if (locale === "en") return { ...en, ...toolsEn };
  return { ...zh, ...toolsZh };
}

export function translate(dict: Dict, key: string, vars?: Record<string, string | number>): string {
  let text = dict[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

/**
 * 内联文案的五语取值（给 JSX 里那些 `en ? "A" : "B"` 用）。
 *
 * 为什么要这个函数：全站有一千多处内联三元，改成查字典要重排一千多个键，
 * 风险远大于收益。这里保持「就地写五种语言」的写法，一眼能看出缺哪个语言，
 * 也方便以后整段替换成 `t()`。
 *
 * 回退规则与 getDict 一致：日韩缺省→英文，繁体缺省→简体。
 */
export function tr(
  locale: Locale,
  zhText: string,
  enText: string,
  jaText?: string,
  koText?: string,
  twText?: string,
): string {
  switch (locale) {
    case "en":
      return enText;
    case "ja":
      return jaText ?? enText;
    case "ko":
      return koText ?? enText;
    case "zh-tw":
      return twText ?? zhText;
    default:
      return zhText;
  }
}
