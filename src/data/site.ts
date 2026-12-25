/**
 * SolHub 站点级配置
 * 部署时按实际情况修改。环境变量以 PUBLIC_ 开头会暴露给客户端。
 */
/**
 * 站长的唯一收信地址。
 *
 * 只在这里写一次：站内所有需要收信的入口（投稿、赞助、联系）都引用这个常量，
 * 改地址只需要改这一行。地址写错会导致邮件静默退回、投稿等于丢失，
 * 所以不要在任何组件里手写邮箱字符串。
 *
 * 2026-12-09 起改用 Agent Mail 邮箱：收录申请类邮件由每天中午的自动化读取、
 * 核验、收录并回信，人不必守着收件箱。
 */
export const ADMIN_EMAIL = "solhub@agent.qq.com";

export const siteConfig = {
  name: "SolHub",
  /** 中文副品牌名：只在中文站作为副标题出现，不改英文主名 */
  nameZh: "初创玩家",
  /** 中文站显示的品牌全名 */
  brandZh: "SolHub-初创玩家",
  brandZhTw: "SolHub-初創玩家",
  /** 品牌主张：只做次要位置的英文版，主 slogan 见 slogan */
  tagline: "Discover. Build. Share.",
  /** 主 slogan（品牌故事：玩家种下想法、产品长成果实、SolHub 是果园） */
  slogan: "想法，在这里长成果实。",
  sloganZhTw: "想法，在這裡長成果實。",
  sloganEn: "Ideas grow into fruit here.",
  sloganJa: "アイデアはここで実になる。",
  sloganKo: "아이디어가 여기서 열매가 됩니다.",
  /** 页脚一行品牌故事 */
  story: "发现种子，造出果实，分享收获。",
  storyZhTw: "發現種子，造出果實，分享收穫。",
  storyEn: "Discover the seed, grow the fruit, share the harvest.",
  storyJa: "種を見つけ、実を育て、収穫を分かち合う。",
  storyKo: "씨앗을 발견하고, 열매를 키우고, 수확을 나누세요.",
  taglineZh: "发现好产品，使用好工具，让独立创作更高效。",
  /** 仅用于结构化数据（JSON-LD）的来源/服务地区字段，不在页面文案中渲染 */
  origin: "China",
  originZh: "中国",
  region: "Asia-Pacific",
  regionZh: "亚太",
  description:
    "SolHub-初创玩家，独立产品的果园。想法，在这里长成果实。收录并人工核验独立产品与在线工具：不卖自然排名、不刷数据，付费助推全部标注。",
  descriptionEn:
    "SolHub-初创玩家, an orchard of independent products. Ideas grow into fruit here. We curate and manually verify indie products and online tools — no paid organic rankings, no inflated data; paid boosts are always labeled.",
  /** 生产环境站点地址（与 astro.config.mjs 的 ASTRO_SITE 保持一致） */
  defaultSite: "https://solyoung.top",
  /** GitHub 项目仓库地址；配置后页脚显示 GitHub 入口 */
  githubUrl: "https://github.com/SolYoung-Ai/solhub",
  /** 官方 X / Twitter 账号 */
  xUrl: "https://x.com/solhubwork",
  xHandle: "@solhubwork",
  /** 联系人邮箱 */
  contactEmail: ADMIN_EMAIL,
  /** 赞助合作专用邮箱：与账号/隐私的 contactEmail 分开，避免商务邮件混进注销请求 */
  sponsorEmail: ADMIN_EMAIL,
  copyrightYear: 2026,
  /** ICP 备案号（有就写，留空则页脚不展示） */
  icp: "",
};

/**
 * 提交系统配置（客户端可读，以 PUBLIC_ 开头，不能放置任何密钥）
 * - PUBLIC_SOLHUB_ISSUE_REPO: 例如 "SolYoung-work/solhub"。配置后提交页提供
 *   「在 GitHub 上提交 Issue」入口（生成预填链接，由用户自己点击提交）。
 * - PUBLIC_SOLHUB_SUBMIT_ENDPOINT: 远程提交接口 URL（需服务端实现并允许 CORS）。
 *   两者都未配置时，提交内容保存为本地草稿并提供 JSON 导出，并明确说明不会公开。
 */
export const submissionConfig = {
  githubIssueRepo: import.meta.env.PUBLIC_SOLHUB_ISSUE_REPO as string | undefined,
  remoteEndpoint: import.meta.env.PUBLIC_SOLHUB_SUBMIT_ENDPOINT as string | undefined,
};
