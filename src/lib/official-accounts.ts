/**
 * 站方自有账号的中英文案
 * =================
 *
 * 编辑部（@solhub_editor）与官方号（@solhub）的名字和简介存在 KV 里，
 * 只有中文一份 —— 英文站打开开发者名录时，满屏英文里突然蹦出两行中文，
 * 读者既看不懂、也认不出这是站方账号。
 *
 * 这里只给这两个账号配一份英文，展示时按当前语言挑一份；其余账号
 * 依旧用用户自己填的资料（不做机器翻译，翻错了是冒犯）。
 *
 * 文案改动请同时改 KV 里的中文原值（user:<sid> 的 displayName / bio），
 * 否则中英文会对不上。
 */

export interface Identity {
  name: string;
  bio: string;
}

const COPY: Record<string, { zh: Identity; en: Identity }> = {
  /* 编辑部：代收录中国与亚太值得一看的网站与开源项目，不代表作者身份 */
  solhub_editor: {
    zh: {
      name: "SolHub 编辑部",
      bio: "只做收录，不代表作者身份：这里放的是我们在中国与亚太找到、值得一看的网站与开源项目。",
    },
    en: {
      name: "SolHub Editorial",
      bio: "Curation only — not the makers. A hand-picked set of sites and open-source projects from China and Asia-Pacific that we think are worth a look.",
    },
  },
  /* 官方号：站方自己的产品与托管工具（工具已下线，账号保留） */
  solhub: {
    zh: {
      name: "SolHub 官方",
      bio: "SolHub 的官方账号：官方产品与在线工具都放在这里。",
    },
    en: {
      name: "SolHub Official",
      bio: "The official SolHub account: first-party products and hosted tools live here.",
    },
  },
};

/**
 * 按语言替换名字与简介。
 *
 * 传入的对象只取 name / bio 两个字段，其余字段（头像、站点、作品数…）原样保留，
 * 所以可以直接把接口返回的对象丢进来：
 *   const shown = localizeIdentity(c.login, c, en);
 */
export function localizeIdentity<T extends { name?: string; bio?: string }>(
  login: string | undefined | null,
  identity: T,
  en: boolean,
): T {
  const key = String(login || "").trim().toLowerCase();
  const copy = COPY[key];
  if (!copy) return identity;
  const picked = en ? copy.en : copy.zh;
  return { ...identity, name: picked.name, bio: picked.bio };
}
